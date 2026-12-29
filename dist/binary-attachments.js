import {BackupDigest} from './backup-digest.js';
import {isManagedPdf,localPdfFile,pdfWindow,pdfRangeSize} from './pdf-source.js';

// Whole Base64 triplets except for the final block. Also bounded for Android bridge calls.
export const binaryBlock=192*1024;
export function decodeBase64(base64){
 const source=base64.replace(/\s/g,'');
 if(Uint8Array.fromBase64)return Uint8Array.fromBase64(source);
 const bytes=atob(source),out=new Uint8Array(bytes.length);
 for(let i=0;i<out.length;i++)out[i]=bytes.charCodeAt(i);
 return out;
}
export function fileURL(blob,error='附件无法读取'){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();reader.onload=()=>resolve(reader.result);
  reader.onerror=reader.onabort=()=>reject(Error(error));reader.readAsDataURL(blob);
 });
}
export async function* attachmentChunks(source,chunkSize=pdfRangeSize,signal){
 if(!Number.isSafeInteger(chunkSize)||chunkSize<=0)throw RangeError('附件分片大小无效');
 if(!isManagedPdf(source)&&!(source instanceof Blob))throw Error('附件不可读取');
 signal?.throwIfAborted();
 if(isManagedPdf(source)&&source.kind==='opfs-pdf')source=await localPdfFile(source);
 for(let at=0;at<source.size;at+=chunkSize){
  const end=Math.min(source.size,at+chunkSize);
  signal?.throwIfAborted();
  yield isManagedPdf(source)?new Blob([await pdfWindow(source,at,end,signal)],{type:source.type}):source.slice(at,end);
 }
}

export async function encodeBase64(blob,error){
 const url=await fileURL(blob,error);
 return url.slice(url.indexOf(',')+1);
}
export async function* base64Parts(source,signal,error){
 for await(const chunk of attachmentChunks(source,binaryBlock,signal)){
  const part=await encodeBase64(chunk,error);
  signal?.throwIfAborted();
  yield part;
 }
}
export async function contentHash(source,chunkSize=1024*1024,signal){
 const digest=new BackupDigest();
 for await(const chunk of attachmentChunks(source,chunkSize,signal)){
  digest.update(new Uint8Array(await chunk.arrayBuffer()));
 }
 signal?.throwIfAborted();
 return digest.finish();
}

export function binaryString(attachments,kind){
 const type=kind==='PDF'?'application/pdf':'application/octet-stream';
 const invalid=()=>Error('备份中的 '+kind+' 附件编码无效');
 const blobs=[],pieces=[],digest=new BackupDigest();
 let size=0;
 let carry='',buffered=0,padded=false;
 function flush(final){
  const data=carry+pieces.join('');pieces.length=0;buffered=0;
  const end=final?data.length:data.length-data.length%4;
  const block=data.slice(0,end);carry=data.slice(end);
  if(!block)return;
  if(padded||!/^[A-Za-z\d+/]*={0,2}$/.test(block))throw invalid();
  let bytes;
  try{bytes=decodeBase64(block)}catch{throw invalid()}
  digest.update(bytes);size+=bytes.length;blobs.push(new Blob([bytes]));
  padded=block.endsWith('=');
 }
 return {
  write(text){
   const data=text.replace(/\s/g,'');pieces.push(data);buffered+=data.length;
   if(buffered>=65536)flush(false);
  },
  finish(){
   flush(true);if(!size)throw Error(kind==='PDF'?'备份缺少 PDF 原文':'备份缺少'+kind+'附件');
   const key=kind+'-'+size+'-'+digest.finish();
   if(!attachments.has(key))attachments.set(key,new Blob(blobs,{type}));
   return attachments.get(key);
  }
 };
}
