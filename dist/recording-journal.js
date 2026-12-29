import {withInkDatabase,recordingOwner,recordingAbandoned,ensurePages,item,save,state,visible} from './data.js';
import {request,finished} from './idb.js';
import {seekableWebm} from './seekable-webm.js';

const draftKey=r=>['audio-draft',r.docId,r.audioId];
const partKey=r=>['audio-part',r.docId,r.audioId];
const parts=r=>IDBKeyRange.bound(partKey(r),[...partKey(r),[]]);
const checkpoint=false;
const sameDocument=(doc,r)=>doc&&doc.id===r.docId&&doc.created===r.created&&doc.afterPurge===r.afterPurge;

export function appendRecording(r,blob,notify){
 const index=r.chunks.push(blob)-1;
 if(!globalThis.indexedDB||!r.doc.id||r.failed)return;
 const meta={docId:r.doc.id,created:r.doc.created,afterPurge:r.doc.afterPurge,audioId:r.audioId,
  startTime:r.startTime,mimeType:r.recorder.mimeType||blob.type||'audio/webm',durationMs:r.clock.read(),
  pages:[...r.pages].map(p=>({id:p.id,layer:p.inkLayers?.find(l=>l.key==='ink')?.id})),
  owner:recordingOwner,count:index+1,updated:Date.now()};
 // Queue alongside page writes so a purge cannot be followed by a late chunk.
 r.writing=withInkDatabase(async({db})=>{
  if(r.failed)return;
  const tx=db.transaction(['files','journal'],'readwrite'),done=finished(tx);
  try{
   if(!sameDocument(await request(tx.objectStore('files').get(meta.docId)),meta))throw Error('笔记已变更');
   const store=tx.objectStore('journal');
   store.put(blob,[...partKey(meta),index]);store.put(meta,draftKey(meta));
   await done;
   r.draft=meta;r.chunks[index]=null;
  }catch(error){r.failed=true;try{tx.abort()}catch{}await done.catch(()=>{});throw error}
 },{checkpoint}).catch(()=>{
  r.failed=true;notify('录音分片保存失败，后续声音暂存在内存中，请尽快结束并保存录音');
 });
}
async function loadParts(draft){
 return withInkDatabase(async({db,revision})=>{
  const tx=db.transaction('journal'),store=tx.objectStore('journal');
  const [meta,blobs]=await Promise.all([request(store.get(draftKey(draft))),request(store.getAll(parts(draft)))]);
  if(!meta||meta.owner!==draft.owner||meta.count!==draft.count||blobs.length!==meta.count||
    blobs.some(blob=>!(blob instanceof Blob)||!blob.size))throw Error('临时录音已变更或分片缺失，已保留现有数据');
  return {meta,blobs,revision};
 },{checkpoint});
}
export async function recordedChunks(r){
 await r.writing;
 if(!r.draft)return r.chunks;
 const {blobs}=await loadParts(r.draft);
 return blobs.concat(r.chunks.slice(blobs.length));
}
export async function clearRecording(draft){
 if(!draft)return;
 return withInkDatabase(async({db})=>{
  const tx=db.transaction('journal','readwrite'),done=finished(tx),store=tx.objectStore('journal');
  const current=await request(store.get(draftKey(draft)));
  if(current?.owner===draft.owner&&current?.count===draft.count){
   store.delete(draftKey(draft));store.delete(parts(draft));
  }
  await done;
 },{checkpoint});
}
async function abandoned(draft){
 if(!globalThis.navigator?.locks&&Date.now()-draft.updated<60000)return false;
 return recordingAbandoned(draft.owner);
}
function matchingPages(doc,meta){
 return doc.pages.filter(p=>meta.pages.some(saved=>saved.id===p.id&&
  (!saved.layer||saved.layer===p.inkLayers?.find(l=>l.key==='ink')?.id)));
}
export async function interruptedRecordings(){
 const drafts=await withInkDatabase(({db})=>request(db.transaction('journal').objectStore('journal')
  .getAll(IDBKeyRange.bound(['audio-draft'],['audio-draft',[]]))),{checkpoint});
 const available=[];
 for(const draft of drafts){
  const doc=item(draft.docId);
  if(!sameDocument(doc,draft)||!visible(doc)||!await abandoned(draft))continue;
  await ensurePages(doc);
  if(doc.pages.some(p=>p.recordings?.some(c=>c.audioId===draft.audioId))){
   // Last process may have died between the notebook commit and draft cleanup.
   await clearRecording(draft);continue;
  }
  if(matchingPages(doc,draft).length)available.push(draft);
 }
 return available;
}
export async function restoreRecording(draft){
 const {meta,blobs,revision}=await loadParts(draft);
 const doc=item(meta.docId);
 if(!sameDocument(doc,meta)||!visible(doc)||!await abandoned(meta))throw Error('录音所属笔记已变更，无法直接恢复');
 await ensurePages(doc);
 const targets=matchingPages(doc,meta);
 if(!targets.length)throw Error('找不到录音对应的页面');
 if(doc.pages.some(p=>p.recordings?.some(c=>c.audioId===meta.audioId))){await clearRecording(meta);return}
 const {audioId,startTime,durationMs,mimeType}=meta;
 const blob=await seekableWebm(new Blob(blobs,{type:mimeType}),durationMs);
 const clip={audioId,startTime,durationMs,mimeType,blob};
 const pages=doc.pages.map(p=>targets.includes(p)?{...p,recordings:[...(p.recordings||[]),clip]}:p);
 const updated=Date.now();
 await save({...doc,pages,updated},false,null,state,revision);
 doc.updated=updated;
 for(const p of targets)p.recordings=pages[doc.pages.indexOf(p)].recordings;
 await clearRecording(meta);
}
