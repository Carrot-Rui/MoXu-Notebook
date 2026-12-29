import {isManagedPdf,managedPdfThreshold,storeManagedPdf,discardPdf,confirmCommittedPdfs} from './managed-pdf.js';
import {readDeltaFile} from './backup-reader.js';
import {decodeBase64,contentHash,base64Parts} from './binary-attachments.js';
import {state,assetsFor,validateBackup,withInkDatabase,notifyMirrorChange,prunePurgeHistory,finishPurge,clearPurgeJournals} from './data.js';
import {materialize,recordOrder,validOperation} from './ink-sync.js';

import {request,finished} from './idb.js';
import {compactConfirmed,expandHistory} from './history-blocks.js';
const maintain=(db,ops)=>compactConfirmed(db,ops).catch(e=>console.warn('同步历史压缩延后',e));
const assetKey=hash=>'sha256-'+hash;
const hashPattern=/^[a-f0-9]{64}$/;
const read=(db,name,key)=>request(db.transaction(name).objectStore(name).get(key));
const format='moxu-delta-1';

function mapRefs(value,map){
 if(!value||typeof value!=='object')return value;
 if(typeof value.asset==='string'&&Object.keys(value).length===1)return {asset:map(value.asset)};
 if(Array.isArray(value)){
  // Most entries in a stroke are tiny numeric coordinate tuples.
  if(!value.length||typeof value[0]==='number')return value;
  return value.map(item=>mapRefs(item,map));
 }
 return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,mapRefs(item,map)]));
}
async function assetBlob(db,id){
 const row=await read(db,'attachments',id);
 if(isManagedPdf(row?.managed))return row.managed;
 if(row?.blob instanceof Blob)return row.blob;
 if(!Number.isInteger(row?.chunks)||row.chunks<=0)throw Error('找不到增量记录引用的附件');
 const tx=db.transaction('attachments'),store=tx.objectStore('attachments');
 const pieces=await Promise.all(Array.from({length:row.chunks},(_,i)=>request(store.get(id+'!'+i))));
 if(pieces.some(s=>!(s?.blob instanceof Blob)))throw Error('附件分片缺失');
 return new Blob(pieces.map(p=>p.blob),{type:row.type});
}
async function assetBase64(blob){
 const parts=[];
 for await(const part of base64Parts(blob))parts.push(part);
 return parts.join('');
}
// Page the sender by physical key. A compressed row is indivisible here;
// after expansion the writer enforces the actual encoded byte limit as well.
async function remoteSlice(db,remoteId,after,{batchOps,batchBytes}){
 const rows=[];
 let count=0,bytes=0,resumeKey;
 await new Promise((ok,no)=>{
  const range=after?IDBKeyRange.lowerBound(after,true):null;
  const scan=db.transaction('oplog').objectStore('oplog').openCursor(range);
  scan.onerror=()=>no(scan.error);
  scan.onsuccess=()=>{
   const cursor=scan.result;
   if(!cursor){ok();return}
   const op=cursor.value;
   rows.push(op);
   count+=op.ids?.length||1;
   bytes+=op.bytes?.size||new Blob([JSON.stringify(op)]).size;
   if(count>=batchOps||bytes>=batchBytes){resumeKey=cursor.primaryKey;ok();return}
   cursor.continue();
  };
 });
 const ids=rows.flatMap(op=>op.type==='history.block'?op.ids:[op.opId]);
 const store=db.transaction('syncReceipts').objectStore('syncReceipts'),prefix='dav:'+remoteId+':op:';
 const sent=await Promise.all(ids.map(id=>request(store.getKey(prefix+id))));
 const unseen=new Set(ids.filter((_,i)=>sent[i]===undefined));
 return {operations:await expandHistory(rows,id=>unseen.has(id)),resumeKey};
}
export function exportDelta(sinceRev=0,{binaryAssets=false,remoteId=null,after,limits}={}){
 if(remoteId!==null&&!hashPattern.test(remoteId))throw Error('无效的同步服务标识');
 if(!Number.isSafeInteger(sinceRev)||sinceRev<0)throw Error('增量起始版本无效');
 return withInkDatabase(async({db})=>{
  const tx=db.transaction(['oplog','pendingOps','syncReceipts']),log=tx.objectStore('oplog');
  let keys,include,operations,resumeKey;
  if(remoteId&&limits){
   ({operations,resumeKey}=await remoteSlice(db,remoteId,after,limits));
  }else if(remoteId){
   // Imported operations and manually backed-up operations must still reach a new server.
   // Tied or backdated baseline revisions make a numeric high-water mark insufficient.
   const prefix='dav:'+remoteId+':op:';
   const [ids,sent]=await Promise.all([request(log.getAllKeys()),request(tx.objectStore('syncReceipts').getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff')))]);
   const seen=new Set(sent.map(key=>key.slice(prefix.length)));include=id=>!seen.has(id);keys=ids.filter(include);
  }else{
   const pending=await request(tx.objectStore('pendingOps').index('rev').getAll(IDBKeyRange.lowerBound(sinceRev,true)));
   const needed=new Set(pending.map(op=>op.opId));include=id=>needed.has(id);
   keys=[...new Set(pending.map(op=>op.blockId||op.opId))];
  }
  if(!operations)operations=await expandHistory(await Promise.all(keys.map(key=>request(log.get(key)))),include);
  const ids=new Set(),resend=new Set();
  const restored=new Set(operations.filter(op=>op.type==='document.add'&&op.afterPurge).map(op=>op.docId));
  for(const op of operations)mapRefs(op.payload,id=>{ids.add(id);if(restored.has(op.docId))resend.add(id);return id});
  const mapped=new Map(),attachments={},hashUpdates=[];
  for(const id of ids){
   let hash=(await read(db,'assetHashes',id))?.hash,blob;
   if(!hash){blob=await assetBlob(db,id);hash=await contentHash(blob);hashUpdates.push([id,{hash}])}
   mapped.set(id,assetKey(hash));
   if(!attachments[hash]&&(remoteId||resend.has(id)||!await read(db,'syncReceipts','asset:'+hash))){
    blob||=await assetBlob(db,id);attachments[hash]={type:blob.type,data:binaryAssets?blob:await assetBase64(blob)};
   }
  }
  if(hashUpdates.length){
   const tx=db.transaction('assetHashes','readwrite'),done=finished(tx);
   for(const [id,row] of hashUpdates)tx.objectStore('assetHashes').put(row,id);
   await done;
  }
  return {format,sinceRev,...(resumeKey?{resumeKey}:{}),toRev:operations.at(-1)?.rev||sinceRev,operations:operations.map(op=>({...op,payload:mapRefs(op.payload,id=>mapped.get(id))})),attachments};
 });
}
// An OS save chooser can be cancelled after it opens. Only acknowledge the exact
// operation IDs and attachment hashes after the user confirms receipt of the file.
export function acknowledgeDelta(pkg){
 return withInkDatabase(async({db})=>{
  const tx=db.transaction(['syncReceipts','pendingOps','assetHashes'],'readwrite'),done=finished(tx),store=tx.objectStore('syncReceipts');
  for(const op of pkg.operations)tx.objectStore('pendingOps').delete(op.opId);
  const aliases=tx.objectStore('assetHashes').index('hash');
  for(const hash of Object.keys(pkg.attachments))if(await request(aliases.getKey(hash))!==undefined)store.put(true,'asset:'+hash);
  await done;await maintain(db,pkg.operations);
 });
}
async function decodeAssets(pkg){
 const blobs=new Map();
 for(const [hash,asset] of Object.entries(pkg.attachments)){
  if(!hashPattern.test(hash)||!(asset?.data instanceof Blob)&&typeof asset?.data!=='string'||typeof asset.type!=='string')throw Error('增量附件格式有误');
  const blob=asset.data instanceof Blob?asset.data.slice(0,asset.data.size,asset.type):new Blob([decodeBase64(asset.data)],{type:asset.type});
  if(await contentHash(blob)!==hash)throw Error('附件 SHA-256 校验失败');
  blobs.set(assetKey(hash),{id:assetKey(hash),blob});
 }
 return blobs;
}
export async function applyDelta(input,{canCommit=()=>true,fetchAttachment}={}){
 const pkg=input instanceof Blob?await readDeltaFile(input):input;
 if(pkg?.format!==format||!Array.isArray(pkg.operations)||!pkg.attachments||Array.isArray(pkg.attachments)||typeof pkg.attachments!=='object'||!pkg.operations.every(validOperation))throw Error('增量包格式或操作无效');

 const created=[];
 try{
 return await withInkDatabase(async({db,revision,refresh,hydrate})=>{
  const lookup=db.transaction(['oplog','files','attachments']),log=lookup.objectStore('oplog');
  const seen=new Set(),fresh=[],docs=new Set(pkg.operations.map(op=>op.docId));
  const [existing,assetKeys,history]=await Promise.all([
   Promise.all(pkg.operations.map(op=>request(log.getKey(op.opId)))),
   request(lookup.objectStore('attachments').getAllKeys()),
   Promise.all([...docs].map(async id=>[id,await request(log.index('doc').getAll(id))]))
  ]);
  const previous=new Map(),purges=new Map(),purgeDocs=new Map();
  for(const [id,rows] of history){
   const ops=await expandHistory(rows);previous.set(id,ops);
   for(const op of ops)seen.add(op.opId);
  }
  for(const ops of [...previous.values(),pkg.operations])for(const op of ops){
   if(op.type!=='document.delete'||!op.payload.purged)continue;
   purgeDocs.set(op.opId,op.docId);
   if(!purges.has(op.docId)||recordOrder(purges.get(op.docId),op)<0)purges.set(op.docId,op);
  }
  const restored=new Map();
  for(const ops of [...previous.values(),pkg.operations])for(const op of ops){
   const deletion=purges.get(op.docId);
   if(op.type!=='document.add'||op.payload.purgeBase)continue;
   if(!deletion&&!op.afterPurge)continue;
   if(deletion&&(recordOrder(op,deletion)<=0||op.afterPurge&&op.afterPurge!==deletion.opId||op.payload.snapshot&&!op.afterPurge))continue;
   const prior=restored.get(op.docId);
   // Older clients emitted an untagged add when explicitly restoring an old backup.
   // Prefer an identified lifetime when one is present, even if a stale device ran ahead.
   if(!prior||op.afterPurge&&!prior.afterPurge||op.afterPurge===prior.afterPurge&&recordOrder(op,prior)<0||
      op.afterPurge&&prior.afterPurge&&op.afterPurge!==prior.afterPurge&&recordOrder(op,prior)>0)restored.set(op.docId,op);
  }
  const missingRestore=()=>Error('缺少对应的删除或恢复记录，请先导入较早的增量包再重试，或稍后重新同步');
  for(const [id,creation] of restored){
   // A standalone restoration can seed an empty receiver. Replacing a different
   // local version requires the actual deletion that separated the two.
   if(purges.has(id))continue;
   const local=previous.get(id);
   if(local.length&&!local.some(op=>op.type==='document.add'&&op.afterPurge===creation.afterPurge))throw missingRestore();
  }
  const retained=op=>{
   const deletion=purges.get(op.docId),creation=restored.get(op.docId);
   if(op.payload.purgeBase)return deletion&&op.rev===deletion.rev-1;
   if(deletion&&op.opId===deletion.opId)return true;
   if(op.afterPurge&&op.afterPurge!==creation?.afterPurge){
    // A missing predecessor may arrive in a later WebDAV listing. Only discard
    // an operation we can place before the winning deletion. Throwing keeps
    // the entire batch unacknowledged and available for retry.
    if(deletion&&(recordOrder(op,deletion)<=0||
       op.afterPurge!==deletion.opId&&purgeDocs.get(op.afterPurge)===op.docId))return false;
    throw missingRestore();
   }
   if(!deletion&&!creation)return true;
   return creation&&op.afterPurge===creation.afterPurge&&recordOrder(op,creation)>=0;
  };
  pkg.operations.forEach((op,i)=>{
   if(!retained(op))return;
   if(existing[i]===undefined&&!seen.has(op.opId)){seen.add(op.opId);fresh.push({...op,synced:true})}
  });
  if(!fresh.length)return {applied:0};
  const wanted=new Set();
  for(const op of fresh)mapRefs(op.payload,id=>{wanted.add(id);return id});
  const included=!purges.size?pkg.attachments:Object.fromEntries(Object.entries(pkg.attachments).filter(([hash])=>wanted.has(assetKey(hash))));
  const blobs=await decodeAssets({...pkg,attachments:included});
  const localIds=new Set(assetKeys),needed=new Set();
  for(const op of fresh)mapRefs(op.payload,id=>{
   if(!id.startsWith('sha256-')||!hashPattern.test(id.slice(7)))throw Error('增量附件标识无效');
   if(!blobs.has(id)&&!localIds.has(id))needed.add(id);return id;
  });
  if(fetchAttachment)for(const id of needed){
   const hash=id.slice(7),asset=await fetchAttachment(hash);
   if(!asset)continue;
   const verified=await decodeAssets({attachments:{[hash]:asset}});
   blobs.set(id,verified.get(id));
  }
  const hashAliases=new Map();
  for(const id of needed){
   if(blobs.has(id))continue;
   const alias=await request(db.transaction('assetHashes').objectStore('assetHashes').index('hash').getKey(id.slice(7)));
   if(alias!==undefined&&localIds.has(alias))blobs.set(id,{id,blob:await assetBlob(db,alias)});
  }
  // A full backup imported on this device may already contain identical bytes under
  // pre-v4 UUIDs. Hash candidates lazily only when a required alias is unknown.
  const missing=new Set([...needed].filter(id=>!blobs.has(id)));
  for(const key of assetKeys){
   if(!missing.size)break;
   const row={id:key};
   if(row.id.includes('!')||row.id.startsWith('sha256-'))continue;
   let hash=(await read(db,'assetHashes',row.id))?.hash,blob;
   if(!hash){blob=await assetBlob(db,row.id);hash=await contentHash(blob);hashAliases.set(row.id,hash)}
   const id=assetKey(hash);
   if(missing.delete(id))blobs.set(id,{id,blob:blob||await assetBlob(db,row.id)});
  }
  if(missing.size)throw Error('缺少增量附件，请先导入包含该附件的较早增量包');
  const updates=new Map(),affected=new Set(fresh.map(op=>op.docId));
  const purgedNow=new Set(fresh.filter(op=>op.type==='document.delete'&&op.payload.purged).map(op=>op.docId));
  for(const op of fresh)previous.get(op.docId).push(op);
  for(const id of affected){
   const ops=previous.get(id).filter(retained);
   if(!ops.some(op=>op.type==='document.add'||op.type==='document.delete'&&op.payload.purged))throw Error('缺少笔记基础版本，请先导入较早的增量包');
   updates.set(id,materialize(ops));
  }
  for(const [id,row] of blobs){
   let managed=isManagedPdf(row.blob)?row.blob:null;
   if(!managed&&!localIds.has(id)&&row.blob?.type==='application/pdf'&&row.blob.size>managedPdfThreshold){
    managed=await storeManagedPdf(row.blob,'增量备份原文.pdf');created.push(managed);
   }
   if(managed)blobs.set(id,{id,managed});
  }
  const assets=await assetsFor(db.transaction('attachments'),[...updates.values()],localIds);
  const decode=hydrate([...assets,...blobs.values()]);
  const verified=[],unaffected=state.items.filter(doc=>!affected.has(doc.id));
  // Existing documents have already passed their own validation. Their identity
  // and parent/type are sufficient to validate the merged folder graph.
  const folderGraph=unaffected.map(({id,type,parent,name})=>({id,type,parent,name}));
  for(const [id,next] of updates){
   if(!next)continue;
   const {pageIds,...meta}=next.doc,doc=await decode.document(meta);
   if(pageIds)doc.pages=await Promise.all(next.pages.map(p=>decode.page(p)));
   if(doc.id!==id)throw Error('增量笔记标识无效');
   verified.push(doc);
  }
  // Validate the complete graph (including references to existing folders) before
  // replacing any local records. Importing truncated or corrupt data is atomic.
  validateBackup({items:[...folderGraph.filter(doc=>doc.type==='folder'),...verified]});
  const graph=new Map([...folderGraph,...verified].map(d=>[d.id,d]));
  for(const doc of unaffected){
   const parent=graph.get(doc.parent);
   if(doc.parent!=null&&parent?.type!=='folder')throw Error('增量包会产生无效文件夹引用');
  }
  if(!canCommit())throw Error('请返回书架后继续合并');
  const tx=db.transaction(['files','pages','prefs','oplog','attachments','assetHashes','syncReceipts','pendingOps','journal'],'readwrite'),done=finished(tx);
  const removed=new Set();
  try{
   const prefs=tx.objectStore('prefs'),[user,clock]=await Promise.all([request(prefs.get('user')),request(prefs.get('ink-clock'))]);
   if((user?.revision||0)!==revision)throw Error('另一窗口已保存修改，请刷新后再导入');
   let highest=clock||0;
   for(const op of fresh){tx.objectStore('oplog').add(op);highest=Math.max(highest,op.rev)}
   for(const row of blobs.values()){
    const {id}=row;if(!localIds.has(id))tx.objectStore('attachments').put(row);
    tx.objectStore('assetHashes').put({hash:id.slice(7)},id);
    tx.objectStore('syncReceipts').put(true,'asset:'+id.slice(7));
   }
   for(const [id,hash] of hashAliases)tx.objectStore('assetHashes').put({hash},id);
   const files=tx.objectStore('files'),pages=tx.objectStore('pages');
   for(const [id,next] of updates){
    if(purgedNow.has(id)){
     const keep=new Set(previous.get(id).filter(retained).map(op=>op.opId));
     for(const key of await prunePurgeHistory(tx,id,keep,null,previous.get(id)))removed.add(key);
    }
    if(next){
     const before=await request(files.get(id));
     // Device-specific previews/navigation stay local.
     for(const key of ['thumb','recent','lastPage'])if(before?.[key]!==undefined)next.doc[key]=before[key];
     if(before?.updated)next.doc.updated=Math.max(before.updated,next.doc.updated||0);
     files.put(next.doc);
    }else files.delete(id);
    pages.delete(IDBKeyRange.bound([id],[id,[]]));
    for(const p of next?.pages||[])pages.put({doc:id,page:p.id,data:p});
   }
   prefs.put(highest,'ink-clock');prefs.put({...user,revision:revision+1},'user');
   await done;
  }catch(err){try{tx.abort()}catch{}await done.catch(()=>{});throw err}
  confirmCommittedPdfs(created);created.length=0;
  if(purgedNow.size){
   for(const id of purgedNow)clearPurgeJournals(id);
   await finishPurge(removed);
  }
  await refresh();notifyMirrorChange(true);await maintain(db,fresh);return {applied:fresh.length};
 });
 }catch(err){await Promise.allSettled(created.map(discardPdf));throw err}
}

export function webDavReceipts(remoteId,commit,operations=[]){
 if(commit)return confirmWebDavCommits(remoteId,[{id:commit,ops:operations}]);
 if(!hashPattern.test(remoteId))throw Error('无效的同步标识');
 const prefix='dav:'+remoteId+':';
 return withInkDatabase(async({db})=>{
  const keys=await request(db.transaction('syncReceipts').objectStore('syncReceipts').getAllKeys(IDBKeyRange.bound(prefix+'commit:',prefix+'commit:\uffff')));
  return new Set(keys.map(key=>key.slice((prefix+'commit:').length)));
 });
}
export function confirmWebDavCommits(remoteId,commits){
 if(!hashPattern.test(remoteId)||commits.some(({id})=>!hashPattern.test(id)))throw Error('无效的同步标识');
 const prefix='dav:'+remoteId+':';
 return withInkDatabase(async({db})=>{
  const tx=db.transaction('syncReceipts','readwrite'),done=finished(tx),store=tx.objectStore('syncReceipts');
  for(const {id,ops} of commits){
   for(const op of ops)store.put(true,prefix+'op:'+op.opId);
   store.put(true,prefix+'commit:'+id);
  }
  await done;await maintain(db,commits.flatMap(entry=>entry.ops));
 });
}

export function resetWebDavReceipts(remoteId){
 if(!hashPattern.test(remoteId))throw Error('无效的同步标识');
 const prefix='dav:'+remoteId+':';
 return withInkDatabase(async({db})=>{
  const tx=db.transaction('syncReceipts','readwrite'),done=finished(tx);
  tx.objectStore('syncReceipts').delete(IDBKeyRange.bound(prefix,prefix+'\uffff'));await done;
 });
}
