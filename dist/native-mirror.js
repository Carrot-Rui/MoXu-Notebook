import {committedMirrorState,save,state,validateBackup,loadLocalPreference,saveLocalPreference,withInkDatabase,finishPurge,nativePdfReferences} from './data.js';
import {makeBackup,readBackup} from './backup.js';
import {BackupDigest} from './backup-digest.js';
import {binaryBlock as block,attachmentChunks,decodeBase64,encodeBase64} from './binary-attachments.js';
import {recordOrder,validOperation} from './ink-sync.js';

const compactAfter=128;
const native=()=>globalThis.MoxuMirror;
let started=false,timer,queue=Promise.resolve(),fullPending=false,dirty=false,error='',restoring=false;
const guardKey='native-mirror-restore-blocked';
let protectedMirror=false,initializing=false;
const paused='镜像恢复失败，已暂停自动覆盖。请先导出当前笔记，再重试恢复。';
async function guard(value){
 protectedMirror=value;
 const ok=native()?.protectMirror?.(value);
 await saveLocalPreference(guardKey,value).catch(e=>{if(ok!==true)throw e});
 if(ok===false)throw Error('无法更新镜像保护状态');
}
function serialize(fn){
 const task=queue.then(fn,fn);queue=task.catch(()=>{});return task;
}
function manifest(){
 const h=JSON.parse(native().listMirrorSnapshots());
 if(h.error||!Array.isArray(h.files))throw Error(h.error||'镜像目录格式有误');
 return h;
}
export function mirrorStatus(){
 if(!native())return {available:false,files:[],count:0,folder:'',updated:0};
 try{const h=manifest();return {...h,available:true,count:h.files.length,pending:dirty,error:protectedMirror?paused:error,protectedMirror}}
 catch(e){return {available:true,files:[],count:0,updated:0,error:e.message}}
}
function isInkChange(op){
 // Attachment references are local database IDs. A change introducing one needs
 // a portable baseline so the mirror never depends on an evictable IDB blob.
 return validOperation(op)&&op.type.startsWith('stroke.')&&
  !Object.values(op.payload.set||{}).some(v=>v&&typeof v==='object'&&typeof v.asset==='string');
}
export function replayMirrorInk(snapshot,event){
 if(event.format!=='moxu-mirror-ink-1'||!Array.isArray(event.operations)||!event.operations.every(isInkChange))throw Error('笔迹镜像增量格式有误');
 const docs=new Map(snapshot.items.map(d=>[d.id,d])),pages=new Map();
 for(const op of event.operations){
  const doc=docs.get(op.docId),key=JSON.stringify([op.docId,op.pageId]);
  let p=pages.get(key);
  if(!p){p=doc?.pages?.find(x=>x.id===op.pageId);if(!p)throw Error('镜像缺少笔迹所属页面');pages.set(key,p)}
  const index=p.strokes.findIndex(s=>s.id===op.targetId);
  const tombs=p.strokeTombstones||(p.strokeTombstones=[]),dead=tombs.findIndex(s=>s.id===op.targetId);
  if(dead>=0)tombs.splice(dead,1);
  if(op.type==='stroke.delete'){
   if(index>=0)p.strokes.splice(index,1);
   tombs.push({id:op.targetId,deleted:true,updatedAt:op.rev});continue;
  }
  if(op.type==='stroke.update'&&index<0)throw Error('镜像缺少被修改的笔迹');
  const next={...(op.type==='stroke.add'?{}:p.strokes[index]),...op.payload.set,id:op.targetId,deleted:false,updatedAt:op.rev};
  for(const k of op.payload.unset||[])delete next[k];
  if(op.type==='stroke.update')p.strokes[index]=next;
  else{
   if(index>=0)p.strokes.splice(index,1);
   p.strokes.splice(Math.min(op.payload.at??p.strokes.length,p.strokes.length),0,next);
  }
 }
 snapshot.syncBaseRev=event.toClock;
}
async function writeFile(blob,h,info,kind,{signal,onProgress}={}){
 signal?.throwIfAborted();
 const bridge=native(),name=kind+'-'+crypto.randomUUID()+'.moxu';
 const token=bridge.beginMirrorSnapshot(name,blob.size,h.head||'',info.revision,info.clock);
 if(!token)throw Error('无法开始写入镜像，请检查本机空间');
 const digest=new BackupDigest();
 try{
  let written=0;
  for await(const part of attachmentChunks(blob,block,signal)){
   const bytes=new Uint8Array(await part.arrayBuffer());digest.update(bytes);
   const encoded=bytes.toBase64?bytes.toBase64():await encodeBase64(part);
   signal?.throwIfAborted();
   if(!bridge.writeMirrorChunk(token,encoded))throw Error('镜像分片未保存');
   written+=part.size;onProgress?.(written,blob.size);
  }
  signal?.throwIfAborted();
  if(!bridge.commitMirrorSnapshot(token,digest.finish()))throw Error('镜像未能提交，原有镜像仍可恢复');
  return name;
 }catch(e){bridge.cancelMirrorSnapshot(token);throw e}
}
async function capture(force=false){
 const h=manifest(),lineage=await loadLocalPreference('native-mirror-base');
 force ||= Boolean(h.files.length&&lineage!==h.files[0].name);
 let info=await committedMirrorState(force||!h.files.length?null:h.clock);
 if(!force&&h.files.length&&info.revision===h.revision){
  await withInkDatabase(()=>finishPurge([],info.revision));return h.head;
 }
 if(!info.docCount&&!info.opCount&&!info.revision)return h.head;
 const ops=info.operations.sort(recordOrder);
 const full=force||!h.files.length||h.files.length>=compactAfter||ops.some(op=>!isInkChange(op))||info.clock<h.clock;
 if(full){
  info=await committedMirrorState(null,{snapshot:true});
  // The Android document store and SAF grants survive WebView storage eviction.
  // Private mirrors keep these native locators. Portable user exports embed the bytes.
  const name=await writeFile(await makeBackup(info.snapshot,{keepNativePdfs:true}),h,info,'base');
  await saveLocalPreference('native-mirror-base',name);
  await withInkDatabase(()=>finishPurge([],info.revision));return name;
 }
 // Metadata-only writes (cursor, thumbnail) never erase or resnapshot the last good mirror.
 if(!ops.length)return h.head;
 const payload={format:'moxu-mirror-ink-1',previous:h.head,fromClock:h.clock,toClock:info.clock,operations:ops};
 return writeFile(new Blob([JSON.stringify(payload)]),h,info,'delta');
}
function onChange(e){
 if(restoring)return;
 dirty=true;fullPending ||= Boolean(e.detail?.full);
 // Bound the first dirty write even during continuous handwriting.
 if(!timer)timer=setTimeout(()=>{timer=null;flushNativeMirror().catch(()=>{})},350);
}
export function flushNativeMirror({baseline=false}={}){
 if(!started||!native()||initializing)return Promise.resolve(null);
 if(protectedMirror)return Promise.reject(Error(paused));
 clearTimeout(timer);timer=null;
 return serialize(async()=>{
  const force=baseline||fullPending;fullPending=false;dirty=false;
  try{const result=await capture(force);error='';return result}
  catch(e){fullPending ||= force;dirty=true;error=e.message;throw e}
 });
}
async function readFile(row){
 const bridge=native(),hash=new BackupDigest(),parts=[];
 if(!Number.isSafeInteger(row.size)||row.size<=0||!/^[a-f0-9]{64}$/.test(row.sha256))throw Error('镜像文件索引无效');
 for(let at=0;at<row.size;at+=block){
  const length=Math.min(block,row.size-at),encoded=bridge.readMirrorChunk(row.name,at,length);
  if(!encoded)throw Error('镜像文件无法读取');
  const data=decodeBase64(encoded);if(data.length!==length)throw Error('镜像分片缺失');
  hash.update(data);parts.push(new Blob([data]));
 }
 if(hash.finish()!==row.sha256)throw Error('镜像文件校验失败');
 return new Blob(parts,{type:'application/json'});
}
async function restore({replace=false,expectedRevision,expectedHead}={}){
 const h=manifest();
 if(expectedHead!==undefined&&(h.head||'')!==expectedHead)throw Error('镜像已更新，请重新确认恢复');
 if(!h.files.length)return false;
 const current=await committedMirrorState();
 if(expectedRevision!==undefined&&current.revision!==expectedRevision)throw Error('本机笔记已修改，请重新确认恢复');
 if(!replace&&(current.docCount||current.opCount||current.revision))return false;
 // Validate and replay the entire chain before the one transactional database replacement.
 // A torn/corrupt last segment leaves the current notebook database untouched.
 let snapshot,previous='';
 for(const row of h.files){
  const file=await readFile(row);
  if(!snapshot){
   if(!row.name.startsWith('base-'))throw Error('镜像缺少基础备份');
   snapshot=await readBackup(file,{allowManagedPdfs:true,verifyPdfs:true});
  }else{
   const patch=JSON.parse(await file.text());
   if(patch.previous!==previous||patch.fromClock!==(snapshot.syncBaseRev||0)||!Number.isSafeInteger(patch.toClock)||patch.toClock<patch.fromClock)throw Error('镜像增量链不连续');
   replayMirrorInk(snapshot,patch);
  }
  previous=row.name;
 }
 if(native()&&manifest().head!==previous)throw Error('镜像已有新版本，请重新恢复');
 const checked=validateBackup(snapshot);
 restoring=true;
 try{await save(null,true,null,checked,current.revision);Object.assign(state,checked)}
 finally{restoring=false}
 if(protectedMirror||h.restoreBlocked)await guard(false);
 fullPending=true;dirty=true;error='';return true;
}
export function restoreNativeMirror(options){
 if(!native())return Promise.resolve(false);
 return serialize(()=>restore(options));
}
async function reconcilePdfImports(){
 const bridge=globalThis.MoxuAndroid;
 if(!bridge?.interruptedPdfImports||!bridge.settlePdfImport||protectedMirror)return;
 const ids=JSON.parse(bridge.interruptedPdfImports());
 if(!Array.isArray(ids)||!ids.length)return;
 const refs=await nativePdfReferences(),h=manifest();
 if(h.restoreBlocked)return;
 if(h.files.length&&ids.some(id=>!refs.has(id))){
  // Only the verified base can contain a locator. Incremental mirror entries
  // contain ink operations and can never introduce a native PDF.
  const first=h.files[0];
  if(!first.name.startsWith('base-'))throw Error('镜像缺少基础备份');
  const snapshot=await readBackup(await readFile(first),{allowManagedPdfs:true,verifyPdfs:false});
  for(const doc of snapshot.items)for(const source of [doc.pdf,...Object.values(doc.pdfAssets||{})])
   if(source?.kind==='native-pdf')refs.add(source.fileId);
 }
 if(manifest().head!==h.head)return;
 for(const id of ids)bridge.settlePdfImport(id,refs.has(id));
}
export async function startNativeMirror(){
 if(!native()||started)return {recovered:false};
 started=true;initializing=true;let recovered=false;
 const background=()=>flushNativeMirror().catch(()=>{});
 window.addEventListener('moxu-db-commit',onChange);
 window.addEventListener('pagehide',background);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)background()});
 try{
  const h=manifest(),current=await committedMirrorState();
  protectedMirror=!!h.restoreBlocked||!!await loadLocalPreference(guardKey);
  if(h.files.length&&!current.revision&&!current.docCount&&!current.opCount){
   await guard(true);recovered=await restoreNativeMirror();
  }else if(protectedMirror)throw Error(paused);
  await reconcilePdfImports();
  // On process restart, committed writes from shortly before termination may be newer
  // than the last mirror. A fresh full baseline also captures imported older revisions.
  if(current.docCount||current.opCount||recovered)onChange({detail:{full:!h.files.length||current.revision!==h.revision||recovered}});
 }catch(e){
  error=e.message;
  await guard(true).catch(()=>{});
  throw e;
 }finally{initializing=false}
 return {recovered};
}
let externalBusy=false;
async function nativeEvent(type,begin){
 if(externalBusy)throw Error('请先完成上一次文件操作');
 externalBusy=true;
 try{return await new Promise((resolve,reject)=>{
  const done=e=>{window.removeEventListener(type,done);if(e.detail?.error)reject(Error(e.detail.error));else resolve(!!e.detail?.ok)};
  window.addEventListener(type,done);
  try{if(!begin())throw Error('无法启动文件操作，请先选择可写入的系统文件夹')}
  catch(e){window.removeEventListener(type,done);reject(e)}
 })}finally{externalBusy=false}
}
export function selectMirrorDirectory(){return nativeEvent('moxu-mirror-directory',()=>native()?.chooseMirrorDirectory())}
export async function exportNativeMirror({signal,onProgress,onReady}={}){
 if(!mirrorStatus().folder)throw Error('请先选择系统文件夹');
 const file=await serialize(async()=>{
  signal?.throwIfAborted();
  const h=manifest(),info=await committedMirrorState(null,{snapshot:true});
  if(!info.docCount)throw Error('暂无可导出的笔记');
  const blob=await makeBackup(info.snapshot,{signal,onProgress});
  return writeFile(blob,h,info,'export',{signal,onProgress});
 });
 onReady?.();
 return nativeEvent('moxu-mirror-export',()=>native()?.exportMirrorFile(file));
}
