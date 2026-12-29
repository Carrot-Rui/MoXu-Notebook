import {attachEditable,readEditable} from './pdf-editable.js';
import {drawWarmedInk,paperBg,warm} from './draw.js';
import {detectPdfContents} from './pdf-outline.js';
import {layerShown} from './layers.js';
import {managedPdfThreshold,pdfRangeSize,nativePdfURL,isManagedPdf,storeManagedPdf,discardPdf,localPdfFile,pdfWindow} from './managed-pdf.js';
import {pdfBlob} from './attachments.js';
import {drawVectorPage,pdfPageBox} from './pdf-vectors.js';
import {uid} from './ui.js';
let engine,libPromise;
const documents=new Map();
const sourceKey=source=>isManagedPdf(source)?source.kind+':'+source.fileId:source;
function trimDocuments(){
 for(const [key,entry] of documents){
  if(documents.size<=3)break;
  if(entry.readers)continue;
  documents.delete(key);entry.task?.destroy().catch(()=>{});
 }
}
export async function withPdf(n,read,{temporary=false}={}){
 const source=n.pdf,key=temporary?Symbol():sourceKey(source);
 let entry=documents.get(key);
 if(!entry){
  const blob=isManagedPdf(source)?source:pdfBlob(source);
  entry={readers:0};
  entry.promise=(async()=>{
   engine||=await import('./vendor/pdf/pdf.min.mjs');
   engine.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf/pdf.worker.min.mjs',import.meta.url).href;
   const root=new URL('./vendor/pdf/',import.meta.url).href;
   const options={cMapUrl:root+'cmaps/',cMapPacked:true,standardFontDataUrl:root+'standard_fonts/',wasmUrl:root+'wasm/',iccUrl:root+'iccs/',isEvalSupported:false};
   if(!isManagedPdf(blob)&&blob.size<24*1024*1024){
    entry.task=engine.getDocument({...options,data:new Uint8Array(await blob.arrayBuffer())});
   }else{
    const controller=new AbortController(),reader=blob.kind==='opfs-pdf'?await localPdfFile(blob):blob;
    const chunk=pdfRangeSize,initial=await pdfWindow(reader,0,Math.min(chunk,reader.size),controller.signal);
    const range=new engine.PDFDataRangeTransport(reader.size,initial);
    let rejectRange;
    const failure=new Promise((_,reject)=>{rejectRange=reject});
    entry.failure=failure;failure.catch(()=>{});
    range.requestDataRange=async(start,end)=>{
     try{
      // pdf.js may combine adjacent requests. Keep individual native requests bounded.
      const result=new Uint8Array(end-start);
      for(let at=start;at<end;at+=chunk){
       result.set(await pdfWindow(reader,at,Math.min(end,at+chunk),controller.signal),at-start);
      }
      if(!controller.signal.aborted)range.onDataRange(start,result);
     }catch(err){
      if(controller.signal.aborted)return;
      rejectRange(err);controller.abort();
      if(documents.get(key)===entry)documents.delete(key);
      entry.task?.destroy().catch(()=>{});
     }
    };
    range.abort=()=>controller.abort();
    entry.task=engine.getDocument({...options,...(blob.kind==='native-pdf'?{url:nativePdfURL(blob)}:{}),range,rangeChunkSize:chunk,disableStream:true,disableAutoFetch:true});
    return Promise.race([entry.task.promise,failure]);
   }
   return entry.task.promise;
  })().catch(error=>{
   if(documents.get(key)===entry)documents.delete(key);
   entry.task?.destroy().catch(()=>{});throw error;
  });
 }
 documents.delete(key);documents.set(key,entry);entry.readers++;
 trimDocuments();
 try{const pdf=await entry.promise,work=read(pdf);return await (entry.failure?Promise.race([work,entry.failure]):work)}
 finally{
  entry.readers--;
  if(temporary){documents.delete(key);await entry.task?.destroy().catch(()=>{})}
  trimDocuments();
 }
}
export async function verifyBackupPdfs(items,signal){
 const sources=new Map();
 for(const doc of items){
  function track(source){
   const key=sourceKey(source);
   if(!sources.has(key))sources.set(key,{source,name:doc.name,pages:new Set()});
   return sources.get(key);
  }
  if(doc.pdf)track(doc.pdf);
  for(const source of Object.values(doc.pdfAssets||{}))track(source);
  for(const p of doc.pages||[])if(Number.isInteger(p.source))track(pdfSource(doc,p).pdf).pages.add(p.source);
 }
 // Parse one source at a time. Large blobs use the same bounded range reader
 // as the editor. Never reuse a cached document to validate an old native URI.
 for(const {source,name,pages} of sources.values()){
  signal?.throwIfAborted();
  try{
   if(source.size<8)throw Error('文件不完整');
   await withPdf({pdf:source},async pdf=>{
    for(const index of pages){
     signal?.throwIfAborted();
     if(index>=pdf.numPages)throw Error('找不到原文第 '+(index+1)+' 页');
     await pdf.getPage(index+1);
    }
   },{temporary:true});
  }catch(e){
   signal?.throwIfAborted();
   throw Error('《'+name+'》的 PDF 无法恢复：'+e.message);
  }
 }
}
export async function importPdf(file,parent,{picked=false,onSource}={}){
 const original=isManagedPdf(file)?file:file.size>managedPdfThreshold?await storeManagedPdf(file):pdfBlob(file);
 const ownsSource=isManagedPdf(original)&&(!isManagedPdf(file)||picked);
 const n={id:uid(),name:file.name,type:'pdf',parent,pdf:original,pages:[],created:Date.now(),updated:Date.now()};
 try{
  const imported=await withPdf(n,async doc=>{
   const large=original.size>managedPdfThreshold;
   // getAttachments() decodes all embedded streams. Never run it automatically
   // for a large file. The visual pages, outline and original bytes stay intact.
   if(!large){
    let editable;try{editable=await readEditable(doc)}catch{}
    if(editable){
     if(ownsSource)await discardPdf(original).catch(()=>{});
     return editableCopy(editable,file.name,parent);
    }
   }
   // getPage fetches page dictionaries, without decoding page content, images,
   // attachments or fonts. Keep exact mixed sizes and rotations for ink coordinates.
   for(let i=0;i<doc.numPages;i++){
    const pg=await doc.getPage(i+1),v=pg.getViewport({scale:1});
    n.pages.push({id:uid(),w:v.width,h:v.height,type:'pdf',source:i,strokes:[]});
   }
   if(!large)try{n.detectedOutline=await detectPdfContents(doc)}catch{n.detectedOutline=[]}
   return n;
  });
  // The picker copy remains temporary during thumbnail and folder preparation.
  if(ownsSource&&imported.pdf===original)onSource?.(original);
  return imported;
 }catch(err){if(ownsSource)await discardPdf(original).catch(()=>{});throw err}
}
function editableCopy(source,name,parent){
 const ids=new Map(source.pages.map(page=>[page.id,uid()]));
 for(const page of source.pages){
  page.id=ids.get(page.id);
  for(const key of ['chapterParent','bookmarkParent'])page[key]=ids.get(page[key])||'';
 }
 return {...source,id:uid(),parent,name:name.replace(/\.pdf$/i,'')||source.name,created:Date.now(),updated:Date.now()};
}
export async function embeddedPdfCopy(n){
 const data=await withPdf(n,readEditable);
 if(!data)throw Error('原文件没有可还原的墨序可编辑数据');
 return editableCopy(data,n.name.replace(/\.pdf$/i,'')+' · 内嵌笔记',n.parent);
}
export const pdfContentWidth=p=>p.w-(p.pdfMargin||0);
export const isPdfPage=p=>Number.isInteger(p.source);
export const pdfSource=(doc,p)=>p.pdfAsset?{pdf:doc.pdfAssets?.[p.pdfAsset]}:doc;
export async function renderPdf(n,p,maxSize=2500,scale=1.8,{pixelBudget=12500000,signal}={}){
 return withPdf(pdfSource(n,p),async doc=>{
 const pg=await doc.getPage(p.source+1),v=pg.getViewport({scale:Math.min(scale,maxSize/Math.max(pdfContentWidth(p),p.h),Math.sqrt(pixelBudget/(pdfContentWidth(p)*p.h)))});
 signal?.throwIfAborted();
 const c=document.createElement('canvas');c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);
 const rendering=pg.render({canvasContext:c.getContext('2d'),viewport:v});
 const abort=()=>rendering.cancel();
 signal?.addEventListener('abort',abort,{once:true});
 try{await rendering.promise;return c}
 finally{signal?.removeEventListener('abort',abort)}
 });
}
function pdfLib(){return libPromise||=(new Promise((ok,no)=>{const s=document.createElement('script');s.src='./vendor/pdf-lib.min.js';s.onload=()=>ok(window.PDFLib);s.onerror=()=>{libPromise=null;no(Error('PDF 导出模块未能加载'))};document.head.append(s)}))}
export async function rasterPdf(frames){
 const {PDFDocument}=await pdfLib(),out=await PDFDocument.create();
 let count=0;
 for await(const {canvas,width,height} of frames){
  const bytes=await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob.arrayBuffer()):reject(Error('无法生成 PDF 页面')),'image/jpeg',.96));
  const image=await out.embedJpg(await bytes),page=out.addPage([width,height]);
  page.drawImage(image,{x:0,y:0,width,height});count++;
 }
 if(!count)throw Error('没有可转换的页面');
 return new Blob([await out.save()],{type:'application/pdf'});
}
async function* flatPages(doc){
 for(const p of doc.pages){
  const ready=await warm(p);
  const box=pdfPageBox(p),[left,top,right,bottom]=box,w=right-left,h=bottom-top;
  const scale=Math.min(3,3800/Math.max(w,h),Math.sqrt(12_000_000/(w*h)));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.ceil(w*scale));canvas.height=Math.max(1,Math.ceil(h*scale));
  const ctx=canvas.getContext('2d');
  ctx.setTransform(scale,0,0,scale,-left*scale,-top*scale);
  try{
   paperBg(ctx,p,box,ready);
   if(isPdfPage(p)&&layerShown(p,'pdf')){
    const original=await renderPdf(doc,p,3800,scale,{pixelBudget:12_000_000});
    try{ctx.drawImage(original,0,0,pdfContentWidth(p),p.h)}
    finally{original.width=original.height=1}
   }
   if(p.strokes.length){
    const ink=document.createElement('canvas');
    ink.width=canvas.width;ink.height=canvas.height;
    try{
     const overlay=ink.getContext('2d');
     overlay.setTransform(scale,0,0,scale,-left*scale,-top*scale);
     drawWarmedInk(overlay,p,ready);
     ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(ink,0,0);
    }finally{ink.width=ink.height=1}
   }
   yield {canvas,width:w,height:h};
  }finally{canvas.width=canvas.height=1}
 }
}
export async function exportPdf(n,mode='vector'){
 if(mode==='flat')return rasterPdf(flatPages(n));
 const lib=await pdfLib(),{PDFDocument,StandardFonts,rgb}=lib,out=await PDFDocument.create();
 const fonts={regular:await out.embedFont(StandardFonts.Helvetica),bold:await out.embedFont(StandardFonts.HelveticaBold),mono:await out.embedFont(StandardFonts.Courier)},images=new Map();
 const prepared=new Map();
 for(const p of n.pages.filter(p=>isPdfPage(p)&&layerShown(p,'pdf'))){
  const {pdf}=pdfSource(n,p);
  if(!prepared.has(pdf))prepared.set(pdf,{source:null,numbers:new Set(),copies:new Map()});
  prepared.get(pdf).numbers.add(p.source);
 }
 const windowed=[...prepared.keys()].reduce((n,pdf)=>n+(pdf.size??pdf.length),0)>=24*1024*1024?
  await import('./pdf-windowed.js'):null;
 for(const [pdf,batch] of prepared){
  const source=isManagedPdf(pdf)?pdf:pdfBlob(pdf);
  batch.source=windowed?await windowed.openWindowedPdf(lib,source):await PDFDocument.load(await (isManagedPdf(pdf)?await (await import('./managed-pdf.js')).pdfSourceBlob(pdf):source).arrayBuffer());
  const indices=[...batch.numbers];
  (await out.copyPages(batch.source,indices)).forEach((page,i)=>batch.copies.set(indices[i],page));
 }
 async function copyOriginal(p){
  const batch=prepared.get(pdfSource(n,p).pdf);
  const copy=batch.copies.get(p.source);
  if(copy){batch.copies.delete(p.source);return copy}
  return (await out.copyPages(batch.source,[p.source]))[0];
 }
 for(const p of n.pages){
  const original=isPdfPage(p)&&layerShown(p,'pdf');if(original&&!p.strokes.length&&!p.pdfMargin){const page=await copyOriginal(p);out.addPage(page);continue}
  const box=pdfPageBox(p),[l,t,r,b]=box;
  let page,matrix=[1,0,0,-1,-l,b];
  if(original){
   page=await copyOriginal(p);out.addPage(page);
   const {view,viewport}=await withPdf(pdfSource(n,p),async doc=>{
    const native=await doc.getPage(p.source+1);
    return {view:native.view,viewport:native.getViewport({scale:1})};
   });
   const [x0,y0,x1,y1]=view;
   const [a,b,c,d,e,f]=viewport.transform,det=a*d-b*c;
   const sx=viewport.width/pdfContentWidth(p),sy=viewport.height/p.h;
   matrix=[d*sx/det,-b*sx/det,-c*sy/det,a*sy/det,(c*f-d*e)/det,(b*e-a*f)/det];
   if(p.pdfMargin){
    const angle=(viewport.rotation%360+360)%360,m=p.pdfMargin*Math.hypot(matrix[0],matrix[1]);
    const [l,b,r,t]=angle===0?[x0,y0,x1+m,y1]:angle===90?[x0,y0,x1,y1+m]:angle===180?[x0-m,y0,x1,y1]:[x0,y0-m,x1,y1];
    const media=page.getMediaBox(),ml=Math.min(l,media.x),mb=Math.min(b,media.y);
    page.setMediaBox(ml,mb,Math.max(r,media.x+media.width)-ml,Math.max(t,media.y+media.height)-mb);
    page.setCropBox(l,b,r-l,t-b);
    const area=angle===0?{x:x1,y:y0,width:m,height:y1-y0}:angle===90?{x:x0,y:y1,width:x1-x0,height:m}:angle===180?{x:l,y:y0,width:m,height:y1-y0}:{x:x0,y:b,width:x1-x0,height:m};
    page.drawRectangle({...area,color:rgb(1,1,1)});
   }
  }else page=out.addPage([r-l,b-t]);
  await drawVectorPage(lib,out,page,fonts,images,p,box,matrix,original);
 }
 if(mode==='editable')await attachEditable(out,lib,n,prepared,p=>pdfSource(n,p).pdf,windowed);
 if(windowed)return windowed.saveWindowedPdf(lib,out);
 return new Blob([await out.save()],{type:'application/pdf'})
}
