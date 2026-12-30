import Tesseract from './reader-v1/tesseract.esm.min.js'
const {createWorker,PSM}=Tesseract
import {parseReceipt} from './receipt.mjs'

// Estimate paper brightness locally with a summed-area table, so a shadow
// across the bottom of a receipt does not erase the printed totals.
function enhance(canvas, radius=21, threshold=12, gain=9) {
  const {width:w,height:h}=canvas
  const ctx=canvas.getContext('2d')
  const img=ctx.getImageData(0,0,w,h)
  const rgba=img.data
  const stride=w+1
  const integral=new Uint32Array(stride*(h+1))
  for(let y=0;y<h;y++){
    let row=0
    for(let x=0;x<w;x++){
      const k=y*stride+x+1
      row+=rgba[4*(y*w+x)+1]
      integral[k+stride]=integral[k]+row
    }
  }
  for(let y=0;y<h;y++){
    const top=Math.max(y-radius,0)*stride, bottom=Math.min(y+radius+1,h)*stride
    for(let x=0;x<w;x++){
      const left=Math.max(x-radius,0), right=Math.min(x+radius+1,w)
      const sum=integral[bottom+right]-integral[bottom+left]-integral[top+right]+integral[top+left]
      const avg=sum/((right-left)*(bottom-top)/stride)
      const index=4*(y*w+x)
      const level=128+(rgba[index+1]-avg+threshold)*gain
      rgba[index]=rgba[index+1]=rgba[index+2]=level
    }
  }
  ctx.putImageData(img,0,0)
}

function normalize(canvas,ctx){
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height)
  const data=pixels.data
  let sum=0
  for(let i=0;i<data.length;i+=16)sum+=data[i+1]
  const brightness=sum*16/data.length
  const dark=brightness<115
  const uneven=!dark && brightness<210
  for(let i=0;i<data.length;i+=4){
    const gray=(data[i]+2*data[i+1]+data[i+2])/4
    data[i]=data[i+1]=data[i+2]=((dark?255-gray:gray)-128)*1.25+128
  }
  if (uneven) enhance(canvas)
  else ctx.putImageData(pixels,0,0)
  return uneven
}

// Read from the original bitmap, one strip at a time. The overlap keeps
// lines at the seams intact; only the strip containing a line's centre owns it.
async function longReceipt(image,worker,canvas,report){
  const w=Math.min(1080,image.width*2)
  const h=Math.round(image.height*w/image.width)
  const count=Math.ceil(h/1640)
  const lines=[]
  canvas.width=w
  for (let i=0;i<count;i++) {
    const start=Math.round(h*i/count), end=Math.round(h*(i+1)/count)
    const top=Math.max(0,start-100), bottom=Math.min(h,end+100)
    canvas.height=bottom-top
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    ctx.fillStyle='white'
    ctx.fillRect(0,0,w,canvas.height)
    ctx.drawImage(image,0,-top,w,h)
    normalize(canvas,ctx)
    report(i+1,count)
    const {data}=await worker.recognize(canvas,{},{text:true,blocks:true})
    const rows=(data.blocks||[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines))
    if (!rows.length) {
      if (data.text.trim()) lines.push(data.text.trim())
      continue
    }
    for(const {bbox,text} of rows){
      const centre=top+(bbox.y0+bbox.y1)/2
      if(centre>=start && centre<end) lines.push(text.trim())
    }
  }
  const first=parseReceipt(lines.join('\n'))
  if (first.failed || (first.date && (first.amount || first.choices.length))) return first
  // Retry only the ends that are missing. Never use an isolated item price
  // as a total, or replace a date or amount already found in the full scan.
  report(0,count)
  await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT})
  const ends=[]
  const footerTop=Math.max(0,h-1500)
  for (const top of first.date || !footerTop ? [footerTop] : [0,footerTop]) {
    canvas.height=Math.min(h,1500)
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    ctx.fillStyle='white'
    ctx.fillRect(0,0,w,canvas.height)
    ctx.drawImage(image,0,-top,w,h)
    normalize(canvas,ctx)
    ends.push((await worker.recognize(canvas)).data.text)
  }
  return supplement(first,parseReceipt(ends.join('\n')))
}

function supplement(first,second) {
  if (second.failed) return second
  if (!first.detail && !first.isPurchase) return {...second,date:first.date||second.date,time:first.time||second.time}
  const useAmount = !first.amount && !first.choices.length && (!first.isPurchase || second.isPurchase)
  return {...first,amount:useAmount?second.amount:first.amount,choices:useAmount?second.choices:first.choices,
    date:first.date||second.date,time:first.time||second.time}
}

export async function readPhoto(file,progress){
  if(!file.size||file.size>22*1024*1024)throw Error('size')
  const image=new Image()
  const url=URL.createObjectURL(file)
  try{image.src=url;await image.decode()}finally{URL.revokeObjectURL(url)}
  const canvas=document.createElement('canvas')
  const long=image.height>1000 && image.height>image.width*2
  const longest=Math.max(image.width,image.height)
  const scale=Math.min(2,2000/longest)
  canvas.width=Math.round(image.width*scale)
  canvas.height=Math.round(image.height*scale)
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='white'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  if (!long) ctx.drawImage(image,0,0,canvas.width,canvas.height)
  const uneven=long ? false : normalize(canvas,ctx)
  let phase="Leyendo foto…"
  const base=new URL('./reader-v1',import.meta.url).href
  const worker=await createWorker('spa',1,{
    workerPath:base+'/worker.min.js',corePath:base,langPath:base,workerBlobURL:false,
    logger:m=>{if(m.status==='recognizing text')progress(phase+' '+Math.round(m.progress*100)+' %')}
  })
  try{
    await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_BLOCK})
    if (long) return await longReceipt(image,worker,canvas,(part,total)=>{
      phase=!part?'Verificando la fecha y el total…':'Leyendo parte '+part+' de '+total+'…'
      progress(phase)
    })
    const {data:{text}}=await worker.recognize(canvas)
    let result=parseReceipt(text)
    const discount = /\bdescuentos?\b/i.test(text)
    if (result.failed) return result
    const hasAmount=result.amount || result.choices.length
    const verifyDiscount=uneven && discount && !result.discountVerified
    if (hasAmount && !verifyDiscount && (result.date || !result.isPurchase)) return result
    if (verifyDiscount || (uneven && !hasAmount && (result.isPurchase || !result.detail))) {
      // A tighter second pass improves segmentation of wide totals and card charges.
      progress('Verificando el total y los descuentos…')
      const footer=document.createElement('canvas')
      footer.width=canvas.width
      footer.height=Math.round(canvas.height*0.45)
      footer.getContext('2d').drawImage(image,0,-Math.round(canvas.height*0.55),canvas.width,canvas.height)
      enhance(footer,24,9,10)
      const second=parseReceipt((await worker.recognize(footer)).data.text)
      if (second.failed) return second
      if (second.discountVerified || (!discount && second.isPurchase && second.amount)) {
        result={...result,amount:second.amount,choices:second.choices,discountVerified:second.discountVerified}
        if (result.date) return result
      } else if (discount) return {...result,amount:null}
    }
    // A second layout pass can recover the isolated right-hand totals on POS slips.
    progress('Verificando la fecha y el total…')
    await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT})
    const second=parseReceipt((await worker.recognize(canvas)).data.text)
    return supplement(result,second)
  }finally{await worker.terminate()}
}
