import {isManagedPdf,validPdfId,pdfDirectory,localPdfFile} from './pdf-source.js';
import {attachmentChunks,base64Parts} from './binary-attachments.js';
export {pdfRangeSize,isManagedPdf,localPdfFile,nativePdfURL,pdfWindow} from './pdf-source.js';

// Large sources keep only this locator in IndexedDB. OPFS and Android SAF have
// independent lifetimes; the original bytes are streamed when making backups.
export const managedPdfThreshold=50*1024*1024;
function newId(){
 if(crypto.randomUUID)return crypto.randomUUID();
 const bytes=crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const hex=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
function descriptor(storage,fileId,name,size){return {kind:storage+'-pdf',storage,fileId,name,size,type:'application/pdf'}}
export async function discardPdf(s){
 if(!isManagedPdf(s))return;
 if(s.kind==='native-pdf'){promoted.delete(s.fileId);globalThis.MoxuAndroid?.discardPdfImport?.(s.fileId)}
 else await (await pdfDirectory()).removeEntry(s.fileId);
}
// Promote only locally staged picks, after parsing and just before the database
// commit. A failed transaction is rolled back by its owning import session.
const promoted=new Set();
export function confirmCommittedPdfs(sources){
 const bridge=globalThis.MoxuAndroid;
 if(!bridge?.settlePdfImport)return;
 for(const source of sources)if(source?.kind==='native-pdf'&&promoted.has(source.fileId)){
  try{if(bridge.settlePdfImport(source.fileId,true))promoted.delete(source.fileId)}
  catch{ /* The next process checks the committed database before cleanup. */ }
 }
}
export function confirmPickedPdf(source){
 if(source?.kind!=='native-pdf'||source.pendingImport!==true)return;
 const error=globalThis.MoxuAndroid?.confirmPickedPdf?.(source.fileId);
 if(error!=='')throw Error(error||'无法确认 PDF 副本，请重新导入');
 if(globalThis.MoxuAndroid?.settlePdfImport)promoted.add(source.fileId);
 delete source.pendingImport;
}
export function pickNativePdf(){
 const bridge=globalThis.MoxuAndroid;
 if(!bridge?.choosePdf)return null;
 return new Promise((resolve,reject)=>{
  const requestId=newId();
  const done=e=>{
   if(e.detail?.requestId!==requestId)return;
   window.removeEventListener('moxu-pdf-picked',done);
   const {file,error}=e.detail;
   if(error)reject(Error(error));
   else if(!file)resolve(null);
   else if(!isManagedPdf(file))reject(Error('安卓未返回有效 PDF 文件标识'));
   else resolve(file);
  };
  window.addEventListener('moxu-pdf-picked',done);
  try{if(!bridge.choosePdf(requestId))throw Error('文件选择器正在使用，请稍后重试')}
  catch(err){window.removeEventListener('moxu-pdf-picked',done);reject(err)}
 });
}
export async function storeManagedPdf(blob,name=blob.name||'原文.pdf'){
 if(isManagedPdf(blob))return blob;
 if(!(blob instanceof Blob)||!blob.size)throw Error('PDF 文件为空');
 const bridge=globalThis.MoxuAndroid;
 if(bridge?.beginPdfImport&&bridge?.writePdfImport&&bridge?.finishPdfImport){
  const id=bridge.beginPdfImport(name,blob.size);
  if(!validPdfId(id))throw Error('无法创建本机 PDF 文件，请检查剩余空间');
  try{
   for await(const chunk of base64Parts(blob,undefined,'PDF 分片读取失败')){
    if(!bridge.writePdfImport(id,chunk))throw Error('无法写入本机 PDF 文件');
   }
   if(!bridge.finishPdfImport(id))throw Error('本机 PDF 保存未完成');
   if(bridge.settlePdfImport)promoted.add(id);
   return descriptor('native',id,name,blob.size);
  }catch(e){bridge.cancelPdfImport?.(id);throw e}
 }
 const folder=await pdfDirectory(true),id=newId(),handle=await folder.getFileHandle(id,{create:true});
 try{
  const writer=await handle.createWritable();await blob.stream().pipeTo(writer);
  if((await handle.getFile()).size!==blob.size)throw Error('保存的 PDF 大小不完整');
  return descriptor('opfs',id,name,blob.size);
 }catch(e){
  await folder.removeEntry(id).catch(()=>{});
  if(e.name==='QuotaExceededError'){
   throw Error('浏览器存储配额不足，保存此 PDF 需要约 '+Math.ceil(blob.size/1048576)+' MiB。请释放本站存储空间或使用安卓应用从文件管理器直接打开');
  }
  throw e;
 }
}
// Only explicitly requested PDF export and backup operations materialize the
// complete source. Normal viewing and search use pdfWindow instead.
export async function pdfSourceBlob(source){
 if(!isManagedPdf(source))return source;
 if(source.kind==='opfs-pdf')return localPdfFile(source);
 const parts=[];for await(const chunk of attachmentChunks(source,2*1024*1024))parts.push(chunk);
 return new Blob(parts,{type:'application/pdf'});
}
