import {finishAndroidExport} from './android-export.js';
import {isManagedPdf} from './managed-pdf.js';
import {base64Parts} from './binary-attachments.js';
import {snapshotForBackup} from './data.js';
import {BackupDigest} from './backup-digest.js';
export {readBackup} from './backup-reader.js';

const textBlock=65536;

function* quoted(text){
 yield '"';
 for(let start=0;start<text.length;){
  let end=Math.min(text.length,start+textBlock);
  const last=text.charCodeAt(end-1);
  if(end<text.length&&last>=0xd800&&last<=0xdbff)end--;
  yield JSON.stringify(text.slice(start,end)).slice(1,-1);
  start=end;
 }
 yield '"';
}
function* jsonParts(value,keepNativePdfs=false){
 if(value instanceof Blob||isManagedPdf(value)&&!(keepNativePdfs&&value.kind==='native-pdf')){yield '"';yield value;yield '"';return}
 if(typeof value==='string'){yield* quoted(value);return}
 if(Array.isArray(value)){
  if(value.length<=6&&value.every(Number.isFinite)){yield JSON.stringify(value);return}
  yield '[';
  for(let i=0;i<value.length;i++){if(i)yield ',';yield* jsonParts(value[i],keepNativePdfs)}
  yield ']';return;
 }
 if(value&&typeof value==='object'){
  yield '{';let comma=false;
  for(const key of Object.keys(value)){
   if(value[key]===undefined)continue;
   if(comma)yield ',';comma=true;
   yield JSON.stringify(key)+':';yield* jsonParts(value[key],keepNativePdfs);
  }
  yield '}';return;
 }
 yield JSON.stringify(value)??'null';
}

// Only the payload of a checksummed full backup uses recording references.
// Compare immutable bytes by Blob identity (or exact legacy Base64 value) as
// distinct recordings can legitimately have the same imported audioId.
function sharedRecordings(data){
 if(!Array.isArray(data?.items))return data;
 const seen=new Map();
 let index=0;
 const items=data.items.map(doc=>{
  if(!doc?.pages?.some?.(page=>Array.isArray(page?.recordings)))return doc;
  const pages=doc.pages.map(page=>{
   if(!Array.isArray(page?.recordings))return page;
   const recordings=page.recordings.map(clip=>{
    const at=index++,source=clip?.blob;
    if(!(source instanceof Blob)&&typeof source!=='string')return clip;
    const prior=seen.get(source);
    if(prior&&prior.audioId===clip.audioId&&prior.mimeType===clip.mimeType)
     return {...clip,blob:{recordingIndex:prior.at}};
    seen.set(source,{at,audioId:clip.audioId,mimeType:clip.mimeType});
    return clip;
   });
   return {...page,recordings};
  });
  return {...doc,pages};
 });
 return {...data,items};
}

async function* payloadParts(snapshot,keepNativePdfs=false,signal){
 yield* serializedParts(sharedRecordings(snapshot??await snapshotForBackup()),keepNativePdfs,signal);
}

async function* serializedParts(data,keepNativePdfs=false,signal){
 let nextYield=0;
 const batch=[];let length=0;
 for(const part of jsonParts(data,keepNativePdfs)){
  if(typeof part==='string'){
   batch.push(part);length+=part.length;
   if(length<textBlock)continue;
  }
  if(batch.length){
   yield batch.join('');signal?.throwIfAborted();
   // Async iteration alone only drains microtasks. Let input and paint run during long stretches of ink or text.
   if(length>=textBlock&&performance.now()>=nextYield){
    await new Promise(resolve=>setTimeout(resolve,0));
    signal?.throwIfAborted();
    nextYield=performance.now()+24;
   }
   batch.length=0;length=0;
  }
  if(typeof part!=='string')yield* base64Parts(part,signal);
 }
 if(batch.length)yield batch.join('');
}

export async function makeDeltaFile(pkg){
 const parts=[];
 for await(const text of serializedParts(pkg))parts.push(new Blob([text]));
 return new Blob(parts,{type:'application/json'});
}

export async function makeBackup(snapshot,{keepNativePdfs=false,signal,onProgress}={}){
 signal?.throwIfAborted();
 const digest=new BackupDigest(),parts=['{"format":"moxu-3","payload":"'];
 let bytes=0;
 for await(const text of payloadParts(snapshot,keepNativePdfs,signal)){
  digest.text(text);
  const part=new Blob([JSON.stringify(text).slice(1,-1)]);
  parts.push(part);bytes+=part.size;
  onProgress?.(bytes);signal?.throwIfAborted();
 }
 parts.push('","checksum":"'+digest.finish()+'"}');
 return new Blob(parts,{type:'application/json'});
}

export async function saveAndroidBackup(bridge,name,{signal,onProgress,onReady}={}){
 signal?.throwIfAborted();
 if(!bridge.beginBackup())throw Error('请先完成上一次保存，或检查设备剩余空间');
 let finishing=false,bytes=0;
 try{
  const encoder=onProgress&&new TextEncoder();
  for await(const text of payloadParts(undefined,false,signal)){
   for(let start=0;start<text.length;){
    signal?.throwIfAborted();
    let end=Math.min(start+textBlock,text.length);
    const last=text.charCodeAt(end-1);
    if(end<text.length&&last>=0xd800&&last<=0xdbff)end--;
    const chunk=text.slice(start,end);
    if(!bridge.writeBackupText(chunk))throw Error('写入备份失败，请检查设备剩余空间');
    if(onProgress){bytes+=encoder.encode(chunk).byteLength;onProgress(bytes)}
    start=end;
   }
  }
  signal?.throwIfAborted();onReady?.();
  const result=finishAndroidExport(bridge,name,'application/json');
  finishing=true;
  await result;
 }finally{if(!finishing||!bridge.finishExportConfirmed)bridge.cancelExport()}
}

export {exportDelta,applyDelta,acknowledgeDelta} from './delta-backup.js';
