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

export async function readPhoto(file,progress){
  if(!file.size||file.size>22*1024*1024)throw Error('size')
  const image=new Image()
  const url=URL.createObjectURL(file)
  try{image.src=url;await image.decode()}finally{URL.revokeObjectURL(url)}
  const canvas=document.createElement('canvas')
  const longest=Math.max(image.width,image.height)
  const scale=Math.min(2,2000/longest)
  canvas.width=Math.round(image.width*scale)
  canvas.height=Math.round(image.height*scale)
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='white'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.drawImage(image,0,0,canvas.width,canvas.height)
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
  const base=new URL('./reader-v1',import.meta.url).href
  const worker=await createWorker('spa',1,{
    workerPath:base+'/worker.min.js',corePath:base,langPath:base,workerBlobURL:false,
    logger:m=>{if(m.status==='recognizing text')progress('Leyendo foto… '+Math.round(m.progress*100)+' %')}
  })
  try{
    await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_BLOCK})
    const {data:{text}}=await worker.recognize(canvas)
    const result=parseReceipt(text)
    const discount = /\bdescuentos?\b/i.test(text)
    if (result.failed || result.discountVerified) return result
    if ((result.amount || result.choices.length) && !(uneven && discount)) return result
    if (uneven && !dark && (result.isPurchase || discount || !result.detail)) {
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
        return {...result,amount:second.amount,choices:second.choices,discountVerified:second.discountVerified}
      }
      if (discount) return {...result,amount:null}
    }
    // A second layout pass can recover the isolated right-hand totals on POS slips.
    progress('Buscando el total…')
    await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT})
    const second=parseReceipt((await worker.recognize(canvas)).data.text)
    if(second.failed || !result.detail)return second
    // Do not let a sparse pass with only a detached item price override an invoice.
    const useAmount = !result.isPurchase || second.isPurchase
    return {...result,amount:useAmount?second.amount:null,choices:useAmount?second.choices:[],
      date:result.date||second.date,time:result.time||second.time}
  }finally{await worker.terminate()}
}
