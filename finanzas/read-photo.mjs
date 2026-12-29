import Tesseract from './reader-v1/tesseract.esm.min.js'
const {createWorker,PSM}=Tesseract
import {parseReceipt} from './receipt.mjs'

export async function readPhoto(file,progress){
  if(!file.size||file.size>22*1024*1024)throw Error('size')
  const image=new Image()
  const url=URL.createObjectURL(file)
  try{image.src=url;await image.decode()}finally{URL.revokeObjectURL(url)}
  const canvas=document.createElement('canvas')
  const longest=Math.max(image.width,image.height)
  const scale=Math.min(2,1800/longest)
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
  const dark=sum*16/data.length<115
  for(let i=0;i<data.length;i+=4){
    const gray=(data[i]+2*data[i+1]+data[i+2])/4
    data[i]=data[i+1]=data[i+2]=((dark?255-gray:gray)-128)*1.25+128
  }
  ctx.putImageData(pixels,0,0)
  const base=new URL('./reader-v1',import.meta.url).href
  const worker=await createWorker('spa',1,{
    workerPath:base+'/worker.min.js',corePath:base,langPath:base,workerBlobURL:false,
    logger:m=>{if(m.status==='recognizing text')progress('Leyendo foto… '+Math.round(m.progress*100)+' %')}
  })
  try{
    await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_BLOCK})
    const {data:{text}}=await worker.recognize(canvas)
    const result=parseReceipt(text)
    if(result.failed || result.amount || result.choices.length)return result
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
