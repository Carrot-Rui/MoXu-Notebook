import {isManagedPdf,managedPdfThreshold,storeManagedPdf,discardPdf,confirmPickedPdf,confirmCommittedPdfs} from './managed-pdf.js';
import {attachmentCodec,fileURL} from './attachments.js';
export {fileURL};
import {inkLayerKeys,readCustomLayers,readLayers} from './layers.js';
import {emptyPresets,readPresets,validCustom} from './insert-presets.js';
import {uid} from './ui.js';
import {inkEdit,replayEdits} from './ink-journal.js';
import {BackupDigest} from './backup-digest.js';
import {validSyncId,normalizePage,normalizeStroke,normalizeFile,normalizeMarker,normalizeOperation,portableId} from './identifiers.js';
import {preparePage,recordDoc,recordPage,recordOrder,recordAppended} from './ink-sync.js';
const defaults={theme:'#0867db',dark:false,finger:true,penOnly:false,penInputConfigured:false,sort:'updated',layout:'grid',defaultPageMode:'vertical',defaultPagesPerView:1,eraserWidth:18,eraserMode:'area',eraserAutoPen:false,pinnedPens:[]};
export let currentInkClock=0;
export const state={items:[],insertPresets:emptyPresets(),...defaults};
export const paper=(type='blank')=>({id:uid(),type,w:595,h:842,strokes:[]});
export const item=id=>state.items.find(x=>x.id===id);
export const children=id=>state.items.filter(x=>x.parent===id&&!x.deleted);
export function ancestors(x){const result=[];while(x){result.unshift(x);x=item(x.parent)}return result}
export const visible=x=>!ancestors(x).some(p=>p.deleted);
const storedIds=new Set(),storeNames=['files','prefs','pages','attachments','journal','oplog','pendingOps'];
let media=attachmentCodec();
let lastPresets,db,revision=0,chain=Promise.resolve(),locked=false;
const retryPages=new Set();
// Keep failed ink mutations separate from metadata and reversible page edits.
export const failedInkWrites=new Map();
export const unprotectedInk=new Set();
import {request,finished} from './idb.js';
import {expandHistory,isHistoryBlock,historyRange} from './history-blocks.js';
const rowsOf=id=>IDBKeyRange.bound([id],[id,[]]);

function storeDocument(record,files,pages,pack,replace){
 const {pages:sourcePages,...doc}=record;
 const index=pack.document(doc);
 if(sourcePages){
  index.pageIds=sourcePages.map(p=>p.id);
  if(!replace)pages.delete(rowsOf(doc.id));
  for(const p of sourcePages)pages.put({doc:doc.id,page:p.id,data:pack.page(p)});
 }
 files.put(index);
}
function migrate(op,version){
 const db=op.result,tx=op.transaction;
 const oplog=db.createObjectStore('oplog',{keyPath:'opId'});
 oplog.createIndex('rev','rev');oplog.createIndex('doc','docId');
 db.createObjectStore('pendingOps',{keyPath:'opId'}).createIndex('rev','rev');
 db.createObjectStore('syncReceipts');
 db.createObjectStore('assetHashes').createIndex('hash','hash');
 if(version===3)return;
 if(!version){db.createObjectStore('files',{keyPath:'id'});db.createObjectStore('prefs')}
 const pages=db.createObjectStore('pages',{keyPath:['doc','page']});
 const attachments=db.createObjectStore('attachments',{keyPath:'id'});
 db.createObjectStore('journal');
 if(!version)return;
 const files=tx.objectStore('files'),prefs=tx.objectStore('prefs'),oldEdits=db.objectStoreNames.contains('edits')?tx.objectStore('edits'):null;
 const pack=media.pack(),cursor=files.openCursor();
 cursor.onsuccess=()=>{
  const row=cursor.result;if(!row){oldEdits?.clear();return}
  const doc=row.value;
  const apply=edits=>{
   try{
    const byId=new Map((doc.pages||[]).map((p,i)=>{p.id||='legacy-'+i;return [p.id,p]}));
    for(const edit of edits){
     if(!edit.page)Object.assign(doc,edit.data);
     else if(byId.has(edit.page)){
      Object.assign(byId.get(edit.page),edit.data);doc.updated=Math.max(doc.updated||0,edit.updated||0);
     }
    }
    storeDocument(doc,files,pages,pack,true);pack.write(attachments);pack.committed();row.continue();
   }catch(e){console.error('旧版笔记迁移失败',e);tx.abort()}
  };
  if(oldEdits){const req=oldEdits.getAll(rowsOf(doc.id));req.onsuccess=()=>apply(req.result)}
  else apply([]);
 };
 const settings=prefs.get('insert-presets');
 settings.onsuccess=()=>{
  if(!settings.result)return;
  try{prefs.put(pack.presets(readPresets(settings.result)),'insert-presets');pack.write(attachments);pack.committed()}
  catch(e){console.error('旧版常用选项迁移失败',e);tx.abort()}
 };
}

// An append is durable in the same transaction as its sync event. Read the
// full page only at a checkpoint, on reopening or before non-append edits.
let tailsPending=false;
const tailKey=(doc,page)=>['ink-tail',doc,page];
async function checkpointTail(tx,tail){
 const pages=tx.objectStore('pages'),row=await request(pages.get([tail.doc,tail.page]));
 if(!row||row.data.strokes.length!==tail.start||(row.data.inkToken??null)!==tail.base)
  throw Error('待合并笔迹与页面版本不一致，已保留恢复记录');
 row.data.strokes.push(...tail.strokes);row.data.inkToken=tail.token;
 pages.put(row);tx.objectStore('journal').delete(tailKey(tail.doc,tail.page));
}
async function checkpointTails(tx){
 const range=IDBKeyRange.bound(['ink-tail'],['ink-tail',[]]);
 const tails=await request(tx.objectStore('journal').getAll(range));
 for(const tail of tails)await checkpointTail(tx,tail);
}
async function flushTails(){
 if(!tailsPending)return;
 const tx=db.transaction(['journal','pages'],'readwrite'),done=finished(tx);
 try{await checkpointTails(tx);await done;tailsPending=false}
 catch(err){try{tx.abort()}catch{}await done.catch(()=>{});throw err}
}
async function applyJournal(){
 const tx=db.transaction(['journal','pages'],'readwrite'),done=finished(tx);
 const log=tx.objectStore('journal'),get=log.get('pending');
 let applied=false;
 get.onsuccess=()=>{
  if(!get.result)return;
  tx.objectStore('pages').put(get.result);log.delete('pending');applied=true;
 };
 await done;tailsPending=true;await flushTails();return applied;
}
export function loadLocalPreference(key){
 return request(db.transaction('prefs','readonly').objectStore('prefs').get(key));
}
export async function saveLocalPreference(key,value){
 const tx=db.transaction('prefs','readwrite'),done=finished(tx);
 tx.objectStore('prefs').put(value,key);
 await done;
}
export const loadWallpaper=()=>loadLocalPreference('wallpaper');
export const saveWallpaper=value=>saveLocalPreference('wallpaper',value);
const databaseName='moxu-notebook-local';
const pendingIndexRepair='schema-pending-ops-v5';
const requiredStores=[...storeNames,'assetHashes','syncReceipts'];

function openDatabase(version,upgrade){
 const op=version===undefined?indexedDB.open(databaseName):indexedDB.open(databaseName,version);
 if(upgrade)op.onupgradeneeded=e=>upgrade(op,e.oldVersion);
 op.onblocked=()=>{
  const app=document.getElementById('app');
  if(app)app.textContent='请关闭其他打开墨序笔记的标签页，以便完成本地数据升级。';
 };
 return request(op);
}
function repairPendingIndex(op){
 const connection=op.result,tx=op.transaction;
 const pending=connection.createObjectStore('pendingOps',{keyPath:'opId'});
 pending.createIndex('rev','rev');
 const receipts=tx.objectStore('syncReceipts'),scan=tx.objectStore('oplog').openCursor();
 scan.onsuccess=()=>{
  const cursor=scan.result;
  if(!cursor){tx.objectStore('prefs').put(true,pendingIndexRepair);return}
  const {opId,rev,synced}=cursor.value;
  if(synced){cursor.continue();return}
  const ack=receipts.getKey('op:'+opId);
  ack.onsuccess=()=>{
   if(ack.result===undefined)pending.add({opId,rev});
   cursor.continue();
  };
 };
}
async function openLocalDatabase(){
 let connection;
 try{connection=await openDatabase(4,migrate)}catch(error){
  if(error.name!=='VersionError')throw error;
  connection=await openDatabase();
 }
 try{
  if(connection.version>4){
   const ours=connection.version===5&&connection.objectStoreNames.contains('prefs')&&
    await request(connection.transaction('prefs').objectStore('prefs').get(pendingIndexRepair));
   if(!ours)throw Error('本地笔记由更高版本创建，请更新墨序笔记后再打开。');
  }
  const missing=requiredStores.filter(name=>!connection.objectStoreNames.contains(name));
  if(!missing.length)return connection;
  // Early v4 builds tracked sent IDs in syncReceipts and had no pending index.
  // IndexedDB allows adding this derived store only in a versionchange transaction.
  if(connection.version===4&&missing.length===1&&missing[0]==='pendingOps'){
   connection.close();return await openDatabase(5,repairPendingIndex);
  }
  throw Error('本地数据库缺少存储表：'+missing.join('、')+'。');
 }catch(error){connection.close();throw error}
}
let shelfOnly=false;
const deferredPages=new WeakSet(),openingPages=new WeakMap();
export async function load(options={}){
 flushInkBatch();await chain.catch(()=>{});
 shelfOnly=!!options.shelfOnly;
 const connection=await openLocalDatabase();db=connection;
 connection.onversionchange=()=>{if(db===connection)locked=true;connection.close()};
 const recovered=await applyJournal();
 await seedInkLog();
 await cleanOldPreviews().catch(err=>console.warn('缩略图清理延后',err));
 await refreshState();await finishPurge([]);
 return recovered?1:0;
}
// Preserve legacy attachment IDs and oplog references while moving old PDF bytes
// outside IndexedDB. A failed copy leaves the previous source readable.
async function migratePdfFiles(files,assets){
 const byId=new Map(assets.map(row=>[row.id,row])),removed=new Set();
 const ids=new Set(files.flatMap(doc=>[doc.pdf,...Object.values(doc.pdfAssets||{})]).map(ref=>ref?.asset).filter(Boolean));
 for(const id of ids){
  const root=byId.get(id);if(!root||root.managed)continue;
  const chunks=root.chunks?Array.from({length:root.chunks},(_,i)=>byId.get(id+'!'+i)):[root];
  if(chunks.some(row=>!(row?.blob instanceof Blob)))continue;
  const size=chunks.reduce((n,row)=>n+row.blob.size,0);if(size<=managedPdfThreshold)continue;
  let managed;
  try{
   managed=await storeManagedPdf(new Blob(chunks.map(r=>r.blob),{type:'application/pdf'}));
   const tx=db.transaction('attachments','readwrite'),done=finished(tx),store=tx.objectStore('attachments'),current=await request(store.get(id));
   const chosen=current?.managed||managed;
   if(current&&!current.managed){
    store.put({id,managed});
    for(const chunk of chunks)if(chunk.id!==id)store.delete(chunk.id);
   }
   await done;
   if(!current||current.managed)await discardPdf(managed).catch(()=>{});
   else confirmCommittedPdfs([managed]);
   if(!current)continue;
   byId.set(id,{id,managed:chosen});for(const chunk of chunks)if(chunk.id!==id)removed.add(chunk.id);
  }catch(err){
   if(managed)await discardPdf(managed).catch(()=>{});
   console.warn('旧 PDF 保留原存储，稍后可重试迁移',err);
  }
 }
 return assets.filter(row=>!removed.has(row.id)).map(row=>byId.get(row.id));
}
// Get only the asset rows reachable from this view. All lookups, including
// chunk keys, are issued before yielding to non-IDB decoding work.
export async function assetsFor(tx,values,available){
 const store=tx.objectStore('attachments'),ids=new Set(),rows=[];
 eachAsset(values,key=>{if(!available||available.has(key))ids.add(key)});
 await Promise.all([...ids].map(async key=>{
  const root=await request(store.get(key));
  if(!root)return; // Legacy metadata may use "asset" as plain text. The codec checks each real reference.
  rows.push(root);
  if(root.chunks)await Promise.all(Array.from({length:root.chunks},async(_,i)=>{
   const part=await request(store.get(key+'!'+i));
   if(!part)throw Error('附件分片缺失');
   rows.push(part);
  }));
 }));
 return rows;
}
async function readPages(doc,index,codec,expected){
 const tx=db.transaction(['prefs','pages','attachments']);
 const [user,rows]=await Promise.all([request(tx.objectStore('prefs').get('user')),
  request(tx.objectStore('pages').getAll(rowsOf(doc.id)))]);
 if((user?.revision||0)!==expected)throw Error('笔记已在另一窗口修改，请刷新后再打开');
 const byId=new Map(rows.map(row=>[row.page,row.data]));
 const sorted=index.map(({id})=>{
  const row=byId.get(id);if(!row)throw Error('找不到笔记页面 '+id);
  normalizePage(row);return row;
 });
 const hydrate=codec.hydrate(await assetsFor(tx,sorted));
 return Promise.all(sorted.map(row=>hydrate.page(row)));
}
export async function ensurePages(doc){
 const index=doc?.pages;
 if(!deferredPages.has(index))return doc;
 if(!openingPages.has(index)){
  const job=withInkDatabase(async({revision})=>{
   if(item(doc.id)!==doc||doc.pages!==index)throw Error('笔记已更新，请重新打开');
   const pages=await readPages(doc,index,media,revision);
   for(const page of pages)rememberInk(page,page);
   doc.pages=pages;
   return doc;
  }).finally(()=>openingPages.delete(index));
  openingPages.set(index,job);
 }
 return openingPages.get(index);
}
function needsKeyRepair(doc){
 return [doc.id,doc.parent,...(doc.pageIds||[])].some(id=>portableId(id)!==id);
}
// Only an already inconsistent old library needs this pass. All key moves
// use add, so a collision aborts the transaction rather than overwriting data.
async function repairLegacyKeys(){
 const tx=db.transaction(['files','pages','oplog','prefs'],'readwrite'),done=finished(tx);
 const files=tx.objectStore('files'),pages=tx.objectStore('pages'),log=tx.objectStore('oplog');
 try{
  for(const file of await request(files.getAll())){
   if(!needsKeyRepair(file))continue;
   const previous=file.id;
   normalizeFile(file);
   if(new Set(file.pageIds).size!==(file.pageIds?.length||0))throw Error('旧版页面标识冲突');
   if(previous!==file.id){files.add(file);files.delete(previous)}else files.put(file);
   for(const row of await request(pages.getAll(rowsOf(previous)))){
    const page=portableId(row.page);
    normalizePage(row.data);
    if(previous!==file.id||row.page!==page){
     pages.add({doc:file.id,page,data:row.data});pages.delete([previous,row.page]);
    }else pages.put(row);
   }
   for(const op of await request(log.index('doc').getAll(previous)))log.put(normalizeOperation(op));
   if(previous!==file.id){
    const prefs=tx.objectStore('prefs'),range=IDBKeyRange.bound(['old-preview',previous],['old-preview',previous,[]]);
    for(const key of await request(prefs.getAll(range)))prefs.put(key,['old-preview',file.id,key]);
    prefs.delete(range);
   }
  }
  await done;
 }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error}
}
async function refreshState(){
 const tx=db.transaction(storeNames,'readonly'),opts=tx.objectStore('prefs');
 const [files,settings,pages,presets,clock]=await Promise.all([
  request(tx.objectStore('files').getAll()),request(opts.get('user')),shelfOnly?[]:request(tx.objectStore('pages').getAll()),
  request(opts.get('insert-presets')),request(opts.get('ink-clock'))
 ]);
 if(files.some(needsKeyRepair)){await repairLegacyKeys();return refreshState()}
 const assets=await assetsFor(tx,[files,presets,pages]);
 storedIds.clear();media=attachmentCodec();
 const hydrate=media.hydrate(await migratePdfFiles(files,assets)),byDoc=new Map();
 for(const {doc,page,data} of pages){
  if(!byDoc.has(doc))byDoc.set(doc,new Map());
  normalizePage(data);byDoc.get(doc).set(page,data);
 }
 const items=await Promise.all(files.map(async index=>{
  const {pageIds,...meta}=index,doc=await hydrate.document(meta);
  storedIds.add(doc.id);
  if(pageIds&&shelfOnly){
   doc.pages=pageIds.map(id=>({id}));
   deferredPages.add(doc.pages);
  }else if(pageIds)doc.pages=await Promise.all(pageIds.map(async id=>{
   const row=byDoc.get(doc.id)?.get(id);
   if(!row)throw Error('找不到笔记页面 '+id);
   const page=await hydrate.page(row);rememberInk(page,page);return page;
  }));
  return doc;
 }));
 const {editorLayout,laserSeconds,laserWidth,laserColor,...currentSettings}=settings||{};
 if(currentSettings.defaultPagesPerView===4)currentSettings.defaultPagesPerView=2;
 Object.assign(state,currentSettings, {items,insertPresets:readPresets(await hydrate.presets(presets))});
 lastPresets=state.insertPresets;revision=settings?.revision||0;currentInkClock=clock||0;
}

function localEmitter(tx,clock){
 const log=tx.objectStore('oplog'),pending=tx.objectStore('pendingOps');
 let rev=Math.max(clock||0,Date.now()*1024),sequence=0;
 return {
  forDoc:(docId,baseline,afterPurge)=>(pageId,type,targetId,payload)=>{
   const opId=baseline===undefined?uid():(++sequence).toString(16).padStart(8,'0')+'-'+uid();
   const stamp=baseline===undefined?++rev:baseline;
   rev=Math.max(rev,stamp);
   const row={docId,pageId,type,targetId,payload:baseline!==undefined&&type==='document.add'?{...payload,snapshot:true}:payload,rev:stamp,opId,synced:false};
   if(afterPurge)row.afterPurge=afterPurge;
   log.add(row);pending.add({opId,rev:stamp});return stamp;
  },
  finish:()=>{tx.objectStore('prefs').put(rev,'ink-clock');return rev}
 };
}
// A single transaction seeds old pages, IDs, and base operations. Interrupted upgrades
// retry on the next open. The v3 journal has already been replayed when this runs.
async function seedInkLog(){
 const tx=db.transaction(['files','pages','prefs','oplog','pendingOps'],'readwrite'),done=finished(tx);
 try{
  const prefs=tx.objectStore('prefs');
  if(await request(prefs.get('ink-v4-seeded'))){await done;return}
  const emit=localEmitter(tx,0),pageStore=tx.objectStore('pages');
  const [files,pages]=await Promise.all([request(tx.objectStore('files').getAll()),request(pageStore.getAll())]);
  for(const doc of files)recordDoc(null,doc,emit.forDoc(doc.id));
  for(const row of pages){
   preparePage(row.data);recordPage(null,row.data,emit.forDoc(row.doc));pageStore.put(row);
  }
  emit.finish();prefs.put(true,'ink-v4-seeded');await done;
 }catch(err){try{tx.abort()}catch{}await done.catch(()=>{});throw err}
}
async function cleanOldPreviews(){
 const range=IDBKeyRange.bound(['old-preview'],['old-preview',[]]);
 if(!await request(db.transaction('prefs').objectStore('prefs').getKey(range)))return;
 const tx=db.transaction(requiredStores,'readwrite'),done=finished(tx),prefs=tx.objectStore('prefs');
 try{
  const keys=new Set(await request(prefs.getAll(range)));
  await releaseUnreferenced(tx,keys);
  prefs.delete(range);await done;
 }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error}
}
function rememberPreview(garbage,previous,next){
 const key=previous?.thumb?.asset;
 if(key&&key!==next?.thumb?.asset)garbage.add(key);
}
function canAppend(delta,head){
 const p=delta.page,start=delta.appendStart;
 if(!head||start!==head.count||start<256||p.ocr||retryPages.has(p.id))return false;
 const added=p.strokes.slice(start),ids=new Set();
 if(!added.length||added.length>32||tooLarge(added))return false;
 for(const s of added){
  if(!validSyncId(s.id)||s.src||s.deleted||head.ids.has(s.id)||ids.has(s.id))return false;
  ids.add(s.id);
 }
 return true;
}
async function writeTransaction({rows,delta,replace,prefs,presets,changed,restoreBase,purgedDocuments,head}){
 const tx=db.transaction(requiredStores,'readwrite'),done=finished(tx),pack=media.pack();
 const files=tx.objectStore('files'),opts=tx.objectStore('prefs'),pages=tx.objectStore('pages'),assets=tx.objectStore('attachments');
 const stamped=[];
 try{
  const [before,clock]=await Promise.all([request(opts.get('user')),request(opts.get('ink-clock'))]);
  if((before?.revision||0)!==revision){locked=true;throw Error('另一窗口已修改笔记')}
  // Merge is the default on a new device. On an established library an
  // unrelated backup must never introduce deletions into the next sync.
  const importPurges=purgedDocuments?.length&&(replace||!await request(files.count())&&!await request(tx.objectStore('oplog').count()));
  const emitter=localEmitter(tx,Math.max(clock||0,importPurges?restoreBase:0));
  const append=delta?.page&&canAppend(delta,head);
  const checkpoint=tailsPending&&!append&&(rows.length||replace||delta?.page);
  if(checkpoint)await checkpointTails(tx);
  const garbage=new Set(),reset=new Set();
  if(importPurges)await restorePurges(tx,purgedDocuments,rows,replace,emitter,garbage,reset);
  async function writePage(docId,page,changedIds,baseline,afterPurge){
   const existing=await request(pages.get([docId,page.id])),packed=pack.page(page);
   if(existing)normalizePage(existing.data);
   const emit=emitter.forDoc(docId,baseline,afterPurge);
   recordPage(existing?.data,packed,(id,type,target,payload)=>{
    // An edit outside the journal must not keep an old pending ancestor's
    // identity. A later restart could otherwise overwrite this newer edit.
    if(packed.inkToken&&packed.inkToken===existing?.data.inkToken&&type.startsWith('stroke.'))packed.inkToken=uid();
    return emit(id,type,target,payload);
   },changedIds);
   pages.put({doc:docId,page:page.id,data:packed});stamped.push([docId,packed]);
  }
  for(const record of rows){
   const {pages:sourcePages,...meta}=record,next=pack.document(meta);
   if(sourcePages)next.pageIds=sourcePages.map(p=>p.id);
   const old=await request(files.get(record.id));
   if(!sourcePages&&next.pageIds){
    if(!old?.pageIds||old.pageIds.length!==next.pageIds.length||old.pageIds.some((id,i)=>id!==next.pageIds[i]))throw Error('笔记页面已更新，请刷新后重试');
    next.pageIds=old.pageIds;
   }
   if(old&&restoreBase===undefined&&old.afterPurge!==record.afterPurge)throw Error('文件已恢复，请重新打开后编辑');
   if(old?.afterPurge)next.afterPurge=old.afterPurge;
   else if(old&&restoreBase!==undefined){
    // A standalone backup without its deletion cannot change an existing
    // document's lifetime. Apply its content as edits to the local version.
    delete next.afterPurge;delete record.afterPurge;
   }
   let baseline=old?undefined:restoreBase;
   if(!old){
    const prior=await request(tx.objectStore('oplog').index('doc').getAll(record.id));
    // Explicitly restoring an old backup after a permanent deletion creates a new lifetime.
    const deletion=lastPurge(prior);
    if(deletion&&baseline===undefined)throw Error('文件已永久删除，请从备份中恢复');
    if(deletion&&(next.afterPurge!==deletion.opId||baseline<=deletion.rev)){baseline=undefined;next.afterPurge=deletion.opId}
   }
   if(next.afterPurge)record.afterPurge=next.afterPurge;
   const emit=emitter.forDoc(record.id,baseline,next.afterPurge);
   rememberPreview(garbage,old,next);
   recordDoc(old,next,emit);files.put(next);
   for(const p of sourcePages||[])await writePage(record.id,p,null,baseline,next.afterPurge);
   const ids=new Set(next.pageIds);
   for(const id of old?.pageIds||[])if(!ids.has(id)){emit(id,'page.delete',id,{});pages.delete([record.id,id])}
  }
  if(replace){
   const wanted=new Set(rows.map(row=>row.id));
   for(const id of await request(files.getAllKeys()))if(!wanted.has(id)){
    const prior=await request(files.get(id));rememberPreview(garbage,prior);
    emitter.forDoc(id,undefined,prior.afterPurge)('','document.delete',id,{});files.delete(id);pages.delete(rowsOf(id));
   }
  }
  if(delta){
   const old=await request(files.get(delta.doc));if(!old)throw Error('找不到笔记');
   if(old.afterPurge!==delta.afterPurge)throw Error('文件已恢复，请重新打开后编辑');
   const meta={...old,...pack.meta(delta.meta)};
   rememberPreview(garbage,old,meta);
   recordDoc(old,meta,emitter.forDoc(delta.doc,undefined,old.afterPurge));files.put(meta);
   if(append){
    const p=delta.page,store=tx.objectStore('journal'),key=tailKey(delta.doc,p.id);
    const tail=await request(store.get(key))||{doc:delta.doc,page:p.id,start:head.count,base:head.token,token:head.token,strokes:[]};
    if(tail.start+tail.strokes.length!==head.count||tail.token!==head.token)throw Error('笔迹版本已变化，请重试保存');
    const strokes=p.strokes.slice(head.count);
    recordAppended(p.id,strokes,head.count,emitter.forDoc(delta.doc,undefined,old.afterPurge));
    tail.token=p.inkToken&&p.inkToken!==head.token?p.inkToken:uid();
    tail.strokes.push(...strokes);
    if(tail.strokes.length>=32||tooLarge(tail.strokes))await checkpointTail(tx,tail);
    else store.put(tail,key);
    stamped.push([delta.doc,{id:p.id,inkToken:tail.token,strokes},true]);
   }else if(delta.page){
    if(delta.appendStart!==undefined)preparePage(delta.page);
    await writePage(delta.doc,delta.page,retryPages.has(delta.page.id)?null:changed,undefined,old.afterPurge);
   }
  }
  if(presets!==lastPresets)opts.put(pack.presets(presets),'insert-presets');
  pack.write(assets);const clockAfter=emitter.finish();opts.put({...prefs,revision:revision+1},'user');
  if(garbage.size)await releaseUnreferenced(tx,garbage);
  await done;pack.committed();currentInkClock=clockAfter;revision++;lastPresets=presets;
  if(append)tailsPending=true;else if(checkpoint)tailsPending=false;
  for(const id of reset)clearPurgeJournals(id);
  for(const key of garbage)media.forget(key);
  return stamped;
 }catch(err){try{tx.abort()}catch{}await done.catch(()=>{});throw err}
}

async function preparePdfSources(rows){
 const converted=new Map();
 async function convert(value,name){
  if(!(value instanceof Blob)||value.size<=managedPdfThreshold)return value;
  if(!converted.has(value))converted.set(value,await storeManagedPdf(value,name));
  return converted.get(value);
 }
 try{
  for(const row of rows){
   if(row.pdf)row.pdf=await convert(row.pdf,row.name);
   if(row.pdfAssets)for(const key of Object.keys(row.pdfAssets))row.pdfAssets[key]=await convert(row.pdfAssets[key],row.name);
  }
  return converted;
 }catch(err){await Promise.allSettled([...converted.values()].map(discardPdf));throw err}
}
let inkBatch;
function flushInkBatch(){
 if(!inkBatch)return;
 const batch=inkBatch;inkBatch=null;
 clearTimeout(batch.timer);batch.release();
}
if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{if(document.hidden)flushInkBatch()});
function consecutiveStart(page,changes){
 if(!changes?.added?.length||changes.removed?.length||changes.updated?.length||changes.layersChanged||!page.inkLayers)return;
 for(const {stroke} of changes.added)normalizeStroke(stroke);
 const start=page.strokes.length-changes.added.length;
 if(start>=0&&changes.added.every(({stroke,index},i)=>stroke.id&&index===start+i&&stroke===page.strokes[index]))return start;
}
export function save(x=null,replace=false,patch=null,source=state,expectedRevision){
 if(locked)return Promise.reject(Error('另一窗口已修改笔记，请导出当前备份后刷新。'));
 if(patch&&!storedIds.has(x.id))patch=null;
 const changes=patch?.inkChanges,appendStart=consecutiveStart(patch?.page,changes);
 const batchable=!!changes&&!unprotectedInk.has(patch.page)&&source===state&&!replace&&expectedRevision===undefined&&!globalThis.document?.hidden;
 if(!batchable||inkBatch?.doc!==x||inkBatch?.page!==patch.page)flushInkBatch();
 const {items,insertPresets:presets,syncBaseRev,purgedDocuments,...prefs}=source;
 const restoreBase=source!==state&&(replace||syncBaseRev)?syncBaseRev||1:undefined;
 // Blob references are immutable. Preserve them so page moves reuse attachments.
 const documents=replace?items:Array.isArray(x)?x:x?[x]:[];
 if(!patch)for(const doc of documents)normalizeFile(doc);
 if(appendStart===undefined)for(const p of patch?.page?[patch.page]:patch?[]:documents.flatMap(doc=>deferredPages.has(doc.pages)?[]:doc.pages||[]))preparePage(p);
 const changed=changes?new Set([...(changes.added||[]).map(a=>a.stroke?.id),...(changes.updated||[]).map(a=>a.after?.id)]):null;
 const capturePage=p=>{
  const {strokes,recordings,...meta}=p;
  return {...structuredClone(meta),strokes:changes?strokes.slice():structuredClone(strokes),
   ...(recordings?{recordings:recordings.map(r=>({...r}))}:{})};
 };
 const rows=patch?[]:documents.map(doc=>{
  const {pdf,pdfAssets,pages,...meta}=doc;
  return {...structuredClone(meta),...(deferredPages.has(pages)?{pageIds:pages.map(p=>p.id)}:pages?{pages:pages.map(capturePage)}:{}),...(pdf?{pdf}:{}),...(pdfAssets?{pdfAssets:{...pdfAssets}}:{})};
 });
 const delta=patch&&{doc:x.id,afterPurge:x.afterPurge,appendStart,page:patch.page&&capturePage(patch.page),meta:{updated:x.updated,recent:x.recent,lastPage:x.lastPage,thumb:x.thumb}};
 if(inkBatch){
  inkBatch.merge(delta,changed);
  const done=inkBatch.done;
  if(++inkBatch.count>=32)flushInkBatch();
  return done;
 }
 let ready;
 if(batchable){
  const batch=inkBatch={doc:x,page:patch.page,count:1,merge(next,ids){
   const start=next.appendStart===delta.page.strokes.length?delta.appendStart:undefined;
   Object.assign(delta,next,{appendStart:start});
   for(const id of ids)changed.add(id);
  }};
  ready=new Promise(resolve=>{batch.release=resolve});
  batch.timer=setTimeout(flushInkBatch,32);
 }
 const write=async()=>{
  if(ready)await ready;
  if(locked)throw Error('请刷新后继续编辑');
  let converted;
  try{
   if(expectedRevision!==undefined&&revision!==expectedRevision)throw Error('笔记已发生修改，请重新确认恢复');
   converted=await preparePdfSources(rows);
   for(const row of rows){
    confirmPickedPdf(row.pdf);
    if(row.pdfAssets)for(const pdf of Object.values(row.pdfAssets))confirmPickedPdf(pdf);
   }
   const stamped=await writeTransaction({rows,delta,replace,prefs,presets,changed,restoreBase,head:committedInk.get(patch?.page),purgedDocuments:source!==state&&purgedDocuments});
   for(const [i,row] of rows.entries())if(row.afterPurge)documents[i].afterPurge=row.afterPurge;
   if(converted.size)for(const live of documents){
    if(converted.has(live.pdf))live.pdf=converted.get(live.pdf);
    for(const k of Object.keys(live.pdfAssets||{}))if(converted.has(live.pdfAssets[k]))live.pdfAssets[k]=converted.get(live.pdfAssets[k]);
   }
   // The transaction now owns these managed sources.
   converted=null;
   for(const row of rows)confirmCommittedPdfs([row.pdf,...Object.values(row.pdfAssets||{})]);
   for(const [p,doc] of failedInkWrites){
    if(patch?.page===p||!patch&&documents.includes(doc))failedInkWrites.delete(p);
   }
   for(const [docId,packed,appended] of stamped){
    retryPages.delete(packed.id);
    const live=documents.find(d=>d.id===docId)?.pages?.find(p=>p.id===packed.id);if(!live)continue;
    if(appended){rememberInk(live,packed,true);continue}
    rememberInk(live,packed);
    const stamps=new Map(packed.strokes.map(s=>[s.id,s.updatedAt]));
    for(const s of live.strokes)if(stamps.has(s.id))s.updatedAt=Math.max(s.updatedAt||0,stamps.get(s.id));
    live.strokeTombstones=packed.strokeTombstones;
    const byKey=new Map(packed.inkLayers.map(l=>[l.id,l.updatedAt]));
    for(const l of live.inkLayers||[])if(byKey.has(l.id))l.updatedAt=byKey.get(l.id);
    for(const l of live.customLayers||[])if(byKey.has(l.uuid))l.updatedAt=byKey.get(l.uuid);
   }
   if(replace)storedIds.clear();
   rows.forEach(row=>storedIds.add(row.id));
   notifyMirrorChange(replace||source!==state||(!patch&&!documents.length));
   if(replace&&purgedDocuments?.length)await finishPurge([]).catch(()=>{});
  }catch(e){
   if(converted)await Promise.allSettled([...converted.values()].map(discardPdf));
   if(delta?.page)retryPages.add(delta.page.id);
   throw Error(locked?'另一窗口已保存修改，请导出本窗口备份后刷新。':(e?.name==='QuotaExceededError'?'本机存储空间不足，请导出备份。':'本地保存失败：'+(e?.message||'请检查设备存储并导出备份。')))
  }
 };
 chain=chain.catch(()=>{}).then(write);
 if(inkBatch)inkBatch.done=chain;
 return chain;
}
function lastPurge(ops){
 let deletion;
 for(const op of ops)if(op.type==='document.delete'&&op.payload.purged===true&&(!deletion||recordOrder(deletion,op)<0))deletion=op;
 return deletion;
}
// Enumerate document IDs without loading the stroke history of live notebooks.
// A backup needs only the IDs and revisions of the two content-free sync records.
async function snapshotPurges(log,items){
 const live=new Set(items.map(doc=>doc.id)),index=log.index('doc'),absent=[];
 await new Promise((resolve,reject)=>{
  const scan=index.openKeyCursor(null,'nextunique');
  scan.onerror=()=>reject(scan.error);
  scan.onsuccess=()=>{
   const cursor=scan.result;
   if(!cursor){resolve();return}
   if(!live.has(cursor.key))absent.push(cursor.key);
   cursor.continue();
  };
 });
 const purgedDocuments=[];
 function remember(deletion,ops){
  const {docId,rev,opId}=deletion,base=ops.find(op=>op.docId===docId&&op.type==='document.add'&&op.payload.purgeBase===true&&op.rev===rev-1);
  purgedDocuments.push({docId,rev,opId,...(base?{baseOpId:base.opId}:{})});
 }
 for(const docId of absent){
  const ops=await request(index.getAll(docId)),deletion=lastPurge(ops);
  if(deletion)remember(deletion,ops);
 }
 // A restored file can have older deletions still in transit. Retain its latest
 // boundary so that those packets cannot replace a more recent restoration.
 for(const doc of items)if(doc.afterPurge){
  const deletion=await request(log.get(doc.afterPurge));
  if(deletion?.docId===doc.id&&deletion.type==='document.delete'&&deletion.payload.purged===true)
   remember(deletion,await request(log.index('rev').getAll(deletion.rev-1)));
 }
 return purgedDocuments.length?{purgedDocuments}:{};
}
async function restorePurges(tx,markers,rows,replace,emitter,garbage,reset){
 const log=tx.objectStore('oplog'),pending=tx.objectStore('pendingOps'),files=tx.objectStore('files');
 const wanted=new Set(rows.map(row=>row.id));
 for(const marker of markers){
  const {docId,opId,rev,baseOpId}=marker;
  const old=await request(files.get(docId)),prior=await request(log.index('doc').getAll(docId));
  if(old||prior.length){
   if(!replace)continue;
   const latest=lastPurge(prior);
   if(latest&&recordOrder(latest,marker)>=0){
    // Preserve a newer local boundary. If a restored file is intentionally
    // absent from this replacement it needs a *new* deletion on peers too.
    if(!old||wanted.has(docId))continue;
    await prunePurgeHistory(tx,docId,new Set(),garbage);reset.add(docId);
    const emit=emitter.forDoc(docId);
    emit('','document.add',docId,{set:{id:docId},purgeBase:true});
    emit('','document.delete',docId,{purged:true});continue;
   }
   await prunePurgeHistory(tx,docId,new Set(),garbage);reset.add(docId);
  }
  const add=(id,stamp,type,payload)=>{
   log.add({docId,opId:id,rev:stamp,type,targetId:docId,pageId:'',payload,synced:false});
   pending.add({opId:id,rev:stamp});
  };
  if(baseOpId)add(baseOpId,rev-1,'document.add',{set:{id:docId},purgeBase:true});
  add(opId,rev,'document.delete',{purged:true});
 }
}
// Visit only packed attachment references. Coordinate arrays and binary payloads have no references.
function eachAsset(value,visit){
 if(!value||typeof value!=='object'||value instanceof Blob)return;
 if(typeof value.asset==='string')visit(value.asset);
 if(Array.isArray(value)&&typeof value[0]==='number')return;
 for(const child of Object.values(value))eachAsset(child,visit);
}
async function visitRows(store,visit){
 await new Promise((resolve,reject)=>{
  const cursor=store.openCursor();
  cursor.onerror=()=>reject(cursor.error);
  cursor.onsuccess=()=>{const row=cursor.result;if(!row){resolve();return}try{visit(row.value);row.continue()}catch(e){reject(e)}};
 });
}
// Delete only this document's unshared data. Other documents' history can still need an old attachment.
export async function prunePurgeHistory(tx,id,keepOps,defer,expanded=[]){
 const log=tx.objectStore('oplog'),files=tx.objectStore('files'),pages=tx.objectStore('pages');
 const candidates=new Set(),collect=value=>eachAsset(value,key=>candidates.add(key));
 const prefs=tx.objectStore('prefs'),previews=IDBKeyRange.bound(['old-preview',id],['old-preview',id,[]]);
 for(const key of await request(prefs.getAll(previews)))candidates.add(key);
 prefs.delete(previews);
 const previous=await request(files.get(id));
 if(previous?.type==='folder')throw Error('不能永久删除文件夹');
 collect(previous);
 for(const page of await request(pages.getAll(rowsOf(id))))collect(page.data);
 const journal=tx.objectStore('journal');
 journal.delete(historyRange(id));
 for(const kind of ['audio-draft','audio-part'])journal.delete(IDBKeyRange.bound([kind,id],[kind,id,[]]));
 const survivors=new Map(expanded.filter(op=>keepOps.has(op.opId)).map(op=>[op.opId,op]));
 for(const op of await request(log.index('doc').getAll(id))){
  if(keepOps.has(op.opId))continue;
  if(isHistoryBlock(op)){
   if(op.ids.every(key=>keepOps.has(key)))continue;
   const pending=tx.objectStore('pendingOps');
   for(const key of op.ids){
    if(!keepOps.has(key)){pending.delete(key);continue}
    const retained=survivors.get(key);if(!retained)throw Error('找不到要保留的笔迹');
    log.add(retained);
    if(await request(pending.get(key)))pending.put({opId:key,rev:retained.rev});
   }
  }
  collect(op.payload);log.delete(op.opId);tx.objectStore('pendingOps').delete(op.opId);
 }
 files.delete(id);pages.delete(rowsOf(id));
 if(defer){for(const key of candidates)defer.add(key);return}
 return releaseUnreferenced(tx,candidates);
}
// Check ownership after *all* replacement rows have been stored. A surviving
// page, a restored document or another history may share the same bytes.
async function releaseUnreferenced(tx,candidates){
 const files=tx.objectStore('files'),pages=tx.objectStore('pages'),log=tx.objectStore('oplog');
 const keep=value=>eachAsset(value,key=>candidates.delete(key));
 if(candidates.size)await Promise.all([visitRows(files,keep),visitRows(pages,keep),visitRows(log,keep),request(tx.objectStore('prefs').get('insert-presets')).then(keep)]);
 const assets=tx.objectStore('attachments'),managed=new Map();
 for(const key of candidates){
  const [asset,alias]=await Promise.all([request(assets.get(key)),request(tx.objectStore('assetHashes').get(key))]);
  if(asset?.managed)managed.set(asset.managed.fileId,asset.managed);
  if(alias?.hash)tx.objectStore('syncReceipts').delete('asset:'+alias.hash);
  assets.delete(key);tx.objectStore('assetHashes').delete(key);
  for(let i=0;i<(asset?.chunks||0);i++)assets.delete(key+'!'+i);
 }
 if(managed.size){
  await visitRows(assets,row=>{if(row.managed)managed.delete(row.managed.fileId)});
  for(const [key,source] of managed)tx.objectStore('prefs').put(source,'purge-source:'+key);
 }
 return candidates;
}
export function clearPurgeJournals(id){
 try{
  for(const key of Object.keys(localStorage)){
   if(!key.startsWith(journalPrefix))continue;
   try{if(JSON.parse(localStorage.getItem(key))?.doc===id)localStorage.removeItem(key)}
   catch{ /* An unreadable journal must not block the remaining entries. */ }
  }
 }catch{ /* Storage access can be disabled for the page. */ }
}
export function nativePdfReferences(){
 return withInkDatabase(async({db})=>{
  const refs=new Set();
  await visitRows(db.transaction('attachments').objectStore('attachments'),row=>{
   if(row.managed?.kind==='native-pdf')refs.add(row.managed.fileId);
  });
  return refs;
 },{checkpoint:false});
}
export async function finishPurge(keys,mirroredRevision){
 for(const key of keys)media.forget(key);
 const range=IDBKeyRange.bound('purge-source:','purge-source:\uffff');
 const sources=await request(db.transaction('prefs').objectStore('prefs').getAll(range));
 if(!sources.length)return;
 // A private mirror stores native locators. An older or interrupted mirror must
 // keep its sources until a snapshot of the current database commits.
 const safeNative=!globalThis.MoxuMirror||mirroredRevision!==undefined&&
  (await loadLocalPreference('user'))?.revision===mirroredRevision;
 const referenced=new Set();
 await visitRows(db.transaction('attachments').objectStore('attachments'),row=>{if(row.managed)referenced.add(row.managed.fileId)});
 for(const source of sources){
  try{
   if(!referenced.has(source.fileId)){
    if(source.kind==='native-pdf'){
     if(!safeNative||!globalThis.MoxuAndroid?.removeStoredPdf?.(source.fileId))continue;
    }else try{await discardPdf(source)}catch(e){if(e.name!=='NotFoundError')throw e}
   }
   const tx=db.transaction('prefs','readwrite'),done=finished(tx);
   tx.objectStore('prefs').delete('purge-source:'+source.fileId);await done;
  }catch{ /* Retry unfinished file cleanup on the next open. */ }
 }
}
export function purgeTrashedDocument(id){
 return withInkDatabase(async()=>{
  const tx=db.transaction([...storeNames,'assetHashes','syncReceipts'],'readwrite'),done=finished(tx);
  let removed,clock;
  try{
   const prefs=tx.objectStore('prefs'),record=await request(tx.objectStore('files').get(id));
   if(!record?.deleted||record.type==='folder')throw Error('只能永久删除回收站中的单篇文件');
   const user=await request(prefs.get('user'));
   if(user?.revision!==revision)throw Error('另一窗口已修改笔记，请刷新');
   removed=await prunePurgeHistory(tx,id,new Set());
   const emitter=localEmitter(tx,await request(prefs.get('ink-clock'))),emit=emitter.forDoc(id);
   // Older sync readers require a document.add base. This shell contains only the ID.
   emit('','document.add',id,{set:{id},purgeBase:true});emit('','document.delete',id,{purged:true});
   clock=emitter.finish();prefs.put({...user,revision:revision+1},'user');await done;
  }catch(err){try{tx.abort()}catch{}await done.catch(()=>{});throw err}
  revision++;currentInkClock=clock;storedIds.delete(id);state.items=state.items.filter(doc=>doc.id!==id);
  clearPurgeJournals(id);notifyMirrorChange(true);await finishPurge(removed);
 });
}
export function notifyMirrorChange(full=false){
 if(globalThis.MoxuMirror&&typeof window!=='undefined')window.dispatchEvent(new CustomEvent('moxu-db-commit',{detail:{full}}));
}
// Capture the exact committed database epoch even if the UI is concurrently editing a page.
export function committedMirrorState(cursor,{snapshot=false}={}){
 return withInkDatabase(async({db,revision})=>{
  const stores=snapshot?['prefs','oplog','files','pages','attachments']:['prefs','oplog','files'];
  const tx=db.transaction(stores),prefs=tx.objectStore('prefs'),log=tx.objectStore('oplog');
  const [clock,docCount,opCount,operations,...contents]=await Promise.all([
   request(prefs.get('ink-clock')),request(tx.objectStore('files').count()),request(log.count()),
   !snapshot&&cursor!=null?request(log.index('rev').getAll(IDBKeyRange.lowerBound(cursor,true))):[],
   ...(snapshot?[request(tx.objectStore('files').getAll()),request(tx.objectStore('pages').getAll()),request(tx.objectStore('attachments').getAll()),request(prefs.get('user')),request(prefs.get('insert-presets'))]:[])
  ]);
  const info={clock:clock||0,revision,docCount,opCount,operations:[]};
  if(operations.length)info.operations=(await expandHistory(operations)).filter(op=>op.rev>cursor);
  if(snapshot){
   const [files,pages,assets,user,presets]=contents,purges=await snapshotPurges(log,files);
   const codec=attachmentCodec().hydrate(assets),byDoc=new Map();
   for(const row of pages){normalizePage(row.data);if(!byDoc.has(row.doc))byDoc.set(row.doc,new Map());byDoc.get(row.doc).set(row.page,row.data)}
   const items=await Promise.all(files.map(async row=>{
    const {pageIds,...meta}=row,doc=await codec.document(meta);
    if(pageIds)doc.pages=await Promise.all(pageIds.map(id=>codec.page(byDoc.get(doc.id)?.get(id))));
    return doc;
   }));
   const {revision:ignored,...settings}=user||{};
   info.snapshot={...settings,items,insertPresets:readPresets(await codec.presets(presets)),syncBaseRev:info.clock,...purges};
  }
  return info;
 },{checkpoint:snapshot});
}
export async function snapshotForBackup(){
 // Wait for pending writes, then freeze the page lists for this export. Stroke
 // geometry and blobs are immutable; streaming the backup keeps them shared.
 flushInkBatch();await chain.catch(()=>{});
 const {revision:ignored,syncBaseRev,purgedDocuments,...prefs}=state;
 const deferred=[];
 const items=state.items.map(doc=>{
  const {pages,pdf,pdfAssets,...meta}=doc;
  const copy={...structuredClone(meta),...(pdf?{pdf}:{}),...(pdfAssets?{pdfAssets:{...pdfAssets}}:{})};
  if(deferredPages.has(pages))deferred.push([copy,pages]);
  else if(pages)copy.pages=pages.map(page=>{
   const {strokes,recordings,...options}=page;
   return {...structuredClone(options),strokes:strokes.map(s=>({...s})),...(recordings?{recordings:recordings.map(r=>({...r}))}:{})};
  });
  return copy;
 });
 const clock=currentInkClock,expected=revision;
 const purges=db?await snapshotPurges(db.transaction('oplog').objectStore('oplog'),items):{};
 for(const [doc,index] of deferred)doc.pages=await readPages(doc,index,attachmentCodec(),expected);
 return {...prefs,items,...(clock?{syncBaseRev:clock}:{}),...purges};
}
// All delta reads and imports share the save queue and the same optimistic tab epoch.
export function withInkDatabase(work,{checkpoint=true}={}){
 flushInkBatch();
 const run=async()=>{
  if(locked)throw Error('另一窗口已保存修改，请刷新');
  if(checkpoint)await flushTails();
  return work({db,revision,refresh:refreshState,hydrate:rows=>attachmentCodec().hydrate(rows)});
 };
 const job=chain.then(run,run);chain=job.catch(()=>{});return job;
}
const journalPrefix='moxu-ink-v3:';
const localSession=(()=>{try{const key='moxu-editor-session';let id=sessionStorage.getItem(key);if(!id){id=uid();sessionStorage.setItem(key,id)}return id}catch{return null}})();
// Duplicated tabs can share sessionStorage. Each live editor gets its own lock
// and log key, so a restart can distinguish abandoned logs from another writer.
const inkOwner=localSession&&uid(),lockName=owner=>'moxu-ink-owner:'+owner;
const locks=(()=>{try{return globalThis.navigator?.locks}catch{return null}})();
const committedInk=new WeakMap(),pendingInk=new WeakMap();
export const recordingOwner=inkOwner||uid();
export function recordingAbandoned(owner){
 if(owner===recordingOwner)return false;
 return locks?locks.request(lockName(owner),{ifAvailable:true},lock=>!!lock):true;
}
if(locks)locks.request(lockName(recordingOwner),()=>new Promise(()=>{})).catch(()=>{});
function legacyInkStamp(saved){
 const versions=rows=>rows?.map(s=>[s.id,s.updatedAt]);
 return JSON.stringify([versions(saved.inkLayers),versions(saved.strokes),versions(saved.strokeTombstones)]);
}
function rememberInk(page,saved,appended=false){
 const token=saved.inkToken??null;
 const head=appended?committedInk.get(page):{ids:new Set(),count:0};
 head.count+=saved.strokes.length;
 for(const stroke of saved.strokes)head.ids.add(stroke.id);
 head.token=token;
 if(token)head.stamp='token:'+token;
 else{
  const digest=new BackupDigest();digest.text(legacyInkStamp(saved));head.stamp=digest.finish();
 }
 committedInk.set(page,head);
 const pending=pendingInk.get(page);
 if(!pending){unprotectedInk.delete(page);if(saved.inkToken)page.inkToken=saved.inkToken;return}
 const at=pending.tokens.indexOf(saved.inkToken);
 if(at!==-1){pending.tokens.splice(0,at+1);pending.edits?.splice(0,at+1)}
 if(!pending.tokens.length){pending.clear();pendingInk.delete(page);unprotectedInk.delete(page)}
}
const tooLarge=rows=>rows.reduce((bytes,s)=>bytes+(s.src?.length||0)+(s.points?.length||0)*30,0)>350000;
export function journal(doc,page,changes){
 const head=committedInk.get(page);
 if(!inkOwner||!head){unprotectedInk.add(page);return ()=>{}}
 const pending=pendingInk.get(page),tokens=pending?.tokens||[];
 const token=uid(),key=journalPrefix+localSession+':'+inkOwner+':'+JSON.stringify([doc.id,page.id]);
 const checkpoint={owner:inkOwner,doc:doc.id,page:page.id,created:doc.created,afterPurge:doc.afterPurge,
  layer:page.inkLayers?.find(l=>l.key==='ink')?.id,token,base:head.token,stamp:head.stamp,ancestors:tokens};
 let edits,stored=false;
 try{
  if(changes&&(!pending||pending.edits)){
   edits=[...(pending?.edits||[]),inkEdit(page,changes,token)];
   checkpoint.edits=edits;
  }else{
   if(tooLarge(page.strokes))throw Error('应急区容量不足');
   checkpoint.strokes=page.strokes;
  }
  const text=JSON.stringify(checkpoint);
  if(text.length>2*1024*1024)throw Error('应急区容量不足');
  localStorage.setItem(key,text);stored=true;unprotectedInk.delete(page);
 }catch{unprotectedInk.add(page)}
 const clear=stored?()=>{
  try{if(JSON.parse(localStorage.getItem(key))?.token===token)localStorage.removeItem(key)}catch{}
 }:pending?.clear||(()=>{});
 tokens.push(token);pendingInk.set(page,{tokens,edits,clear});page.inkToken=token;
 return clear;
}
function matchesInk(record,doc,page,key){
 if(!record.owner){
  // The previous log format has no lifetime or page signature. An absent
  // token cannot distinguish an old blank page from a newer replacement.
  return key.startsWith(journalPrefix+localSession+':')&&!!page.inkToken&&
   (page.inkToken===record.base||page.inkToken===record.previous);
 }
 const head=committedInk.get(page);
 if(!head||doc.created!==record.created||doc.afterPurge!==record.afterPurge||
  !record.layer||record.layer!==page.inkLayers?.find(l=>l.key==='ink')?.id)return false;
 return (head.token===record.base&&(head.stamp===record.stamp||
   record.stamp?.startsWith?.('[')&&legacyInkStamp(page)===record.stamp))||
  (head.token!==null&&Array.isArray(record.ancestors)&&record.ancestors.includes(head.token));
}
export async function recoverInk(onError){
 if(!localSession)return 0;
 const recovered=new Set(),candidates=new Map(),owners=new Map();
 let expected=revision;
 try{
  for(const key of Object.keys(localStorage).filter(k=>k.startsWith(journalPrefix))){
   const text=localStorage.getItem(key);
   let record;try{record=JSON.parse(text)}catch{continue}
   if(!record||typeof record.token!=='string'||!Array.isArray(record.strokes)&&!Array.isArray(record.edits))continue;
   const doc=item(record.doc);
   if(doc&&!doc.deleted)await ensurePages(doc);
   const page=doc?.pages?.find(x=>x.id===record.page);
   if(!page||doc.deleted||pendingInk.has(page))continue;
   if(record.owner&&!owners.has(record.owner)){
    const available=locks?await locks.request(lockName(record.owner),{ifAvailable:true},lock=>!!lock):
     key.startsWith(journalPrefix+localSession+':');
    owners.set(record.owner,available);
   }
   const inactive=!record.owner||owners.get(record.owner);
   if(page.inkToken===record.token){
    if(inactive&&localStorage.getItem(key)===text)localStorage.removeItem(key);
    continue;
   }
   if(!matchesInk(record,doc,page,key))continue;
   // Never choose a winner between competing snapshots of the same page.
   candidates.set(page,!inactive||candidates.has(page)?null:{key,text,doc,record});
  }
  for(const [page,candidate] of candidates){
   if(!candidate||pendingInk.has(page))continue;
   const {key,text,doc,record}=candidate;
   if(localStorage.getItem(key)!==text||item(doc.id)!==doc||!doc.pages.includes(page))continue;
   const start=record.start,strokes=record.strokes;
   if(start!==undefined&&(!Number.isSafeInteger(start)||start<0||start>page.strokes.length||
    page.strokes.length-start>strokes.length||page.strokes.slice(start).some((s,i)=>s.id!==strokes[i].id)))continue;
   // Stage the replay away from the live editor. An abort must not roll
   // back edits made while the database transaction was pending.
   const draft=record.edits?replayEdits(page,record):{...page,inkToken:record.token,strokes:start===undefined?strokes:
    [...structuredClone(page.strokes),...strokes.slice(page.strokes.length-start)]};
   if(!draft)continue;
   if(draft.customLayers)draft.customLayers=structuredClone(draft.customLayers);
   const prior=page.inkToken;
   await save({...doc,pages:[draft]},false,{page:draft},state,expected++);
   if(page.inkToken===prior&&!pendingInk.has(page)){
    if(record.edits)for(const key of ['layers','layerOrder','customLayers','activeLayer'])if(!(key in draft))delete page[key];
    Object.assign(page,draft);rememberInk(page,draft);
   }
   recovered.add(doc);
   if(localStorage.getItem(key)===text)localStorage.removeItem(key);
  }
 }catch(err){onError?.(err)}
 return recovered.size;
}
// Compatibility entry for legacy unwrapped JSON strings. Use readBackup for
// backup files, including checksummed envelopes and streamed attachments.
export function parseBackup(s){return validateBackup(JSON.parse(s),{allowManagedPdfs:false})}
const isBackupImage=value=>typeof value==='string'&&/^data:image\/(png|jpeg|webp);base64,[\s\S]/i.test(value);

export function validateBackup(b,{allowManagedPdfs=true}={}){
 if(!Array.isArray(b?.items))throw Error('备份缺少文件列表');
 const ids=new Map(),audioTypes=new WeakMap();
 const isPdfAttachment=value=>(allowManagedPdfs&&isManagedPdf(value))||
  (value instanceof Blob?value.size>0:typeof value==='string'&&value.length>0);
 for(const x of b.items){
  normalizeFile(x);
  if(!x||typeof x.id!=='string'||!x.id||ids.has(x.id)||typeof x.name!=='string'||!['folder','pdf','note'].includes(x.type))throw Error('文件记录无效');
  if(x.afterPurge!==undefined&&!validSyncId(x.afterPurge))throw Error('文件恢复记录无效');
  ids.set(x.id,x);if(x.parent==null)x.parent=null;
  // IndexedDB attachment IDs and page indexes cannot be resolved in another library.
  if(x.coverImage&&!isBackupImage(x.coverImage)||x.thumb&&!isBackupImage(x.thumb))throw Error('封面或缩略图数据无效');
  if((x.type==='pdf'||x.pdf)&&!isPdfAttachment(x.pdf))throw Error('备份缺少 PDF 原文');
  if(x.pdfAssets&&(typeof x.pdfAssets!=='object'||Array.isArray(x.pdfAssets)||Object.values(x.pdfAssets).some(value=>!isPdfAttachment(value))))throw Error('PDF 附件无效');
  if(x.type==='folder'){
   for(const list of [x.pages,x.pageIds])if(list!=null&&(!Array.isArray(list)||list.length))throw Error('文件夹不能包含页面');
   delete x.pages;delete x.pageIds;continue;
  }
  if(!Array.isArray(x.pages)||!x.pages.length)throw Error('文件缺少页面');
  const pageIds=new Set();
  for(const p of x.pages){normalizePage(p);if(!p||!Number.isFinite(p.w)||p.w<=0||!Number.isFinite(p.h)||p.h<=0||!Array.isArray(p.strokes))throw Error('页面数据无效');p.id||=uid();if(typeof p.id!=='string'||pageIds.has(p.id))throw Error('页标识重复或无效');pageIds.add(p.id);
   if(p.source!==undefined&&(!Number.isInteger(p.source)||p.source<0||(!p.pdfAsset&&x.type!=='pdf')||(p.pdfAsset&&(!Object.hasOwn(x.pdfAssets||{},p.pdfAsset)||!isPdfAttachment(x.pdfAssets[p.pdfAsset])))))throw Error('PDF 页索引无效');
   if(p.paperMargin!==undefined&&(Number.isInteger(p.source)||!Number.isFinite(p.paperMargin)||p.paperMargin<0||p.paperMargin>p.w/2))throw Error('页面书写边距无效');
   if(p.pdfMargin!==undefined&&(!Number.isInteger(p.source)||!Number.isFinite(p.pdfMargin)||p.pdfMargin<0||p.pdfMargin>p.w/2))throw Error('PDF 书写边栏宽度无效');
   if(p.recordings!==undefined){
    if(!Array.isArray(p.recordings))throw Error('录音列表无效');
    for(const r of p.recordings){
     if(typeof r?.audioId!=='string'||!Number.isFinite(r.startTime)||!Number.isFinite(new Date(r.startTime).getTime())||r.durationMs!==undefined&&(!Number.isFinite(r.durationMs)||r.durationMs<0)||typeof r.mimeType!=='string'||!/^audio\/[a-z0-9.+-]+(?:;.*)?$/i.test(r.mimeType)||!(r.blob instanceof Blob)||!r.blob.size)throw Error('录音附件无效');
     if(r.blob.type!==r.mimeType){
      // Pages from one recording share a single decoded Blob. Retyping each
      // reference separately would store a full copy for every page.
      let types=audioTypes.get(r.blob);
      if(!types)audioTypes.set(r.blob,types=new Map());
      if(!types.has(r.mimeType))types.set(r.mimeType,r.blob.slice(0,r.blob.size,r.mimeType));
      r.blob=types.get(r.mimeType);
     }
    }
   }
   if(p.customLayers)p.customLayers=readCustomLayers(p.customLayers);
   if(p.activeLayer&&!p.customLayers?.some(layer=>layer.id===p.activeLayer))delete p.activeLayer;
   if(p.layers)p.layers=readLayers(p.layers,p);
   const layerKeys=inkLayerKeys(p);
   for(const kind of ['bookmark','chapter'])if(typeof p[kind+'Parent']!=='string'||p[kind+'Parent']===p.id)delete p[kind+'Parent'];
   if(p.ocr!==undefined){
    p.ocr=(Array.isArray(p.ocr)?p.ocr:[]).slice(0,1200).filter(row=>typeof row?.text==='string'&&Array.isArray(row.box)&&row.box.length===4&&row.box.every(Number.isFinite)).map(({text,box,source,inkIds})=>({text:text.slice(0,4000),box,breakAfter:true,...(['print','ink'].includes(source)?{source}:{}),...(Array.isArray(inkIds)?{inkIds:inkIds.filter(id=>typeof id==='string')}: {})}));
   }
   for(const o of p.strokes){if(!o||typeof o.tool!=='string'||o.points&&!o.points.every(q=>Array.isArray(q)&&Number.isFinite(q[0])&&Number.isFinite(q[1])))throw Error('笔迹无效');
    if(o.layer&&!layerKeys.includes(o.layer))delete o.layer;
    if(o.eraseLayers&&(!Array.isArray(o.eraseLayers)||o.eraseLayers.some(key=>!layerKeys.includes(key))))throw Error('橡皮擦图层无效');
    if(o.tool==='table'&&(!Array.isArray(o.rows)||!o.rows.length||o.rows.some(r=>!Array.isArray(r)||!r.length||r.some(c=>typeof c!=='string'))))throw Error('表格数据无效');
    if(o.tool==='timing'&&(!Array.isArray(o.rows)||!o.rows.length||o.rows.some(r=>typeof r?.label!=='string'||!(/^[01]+$/.test(r.bits))||r.bits.length!==o.rows[0].bits.length)))throw Error('时序图数据无效');
    if(o.expressions&&(!Array.isArray(o.expressions)||o.expressions.length>5||o.expressions.some(f=>typeof f!=='string')))throw Error('函数数据无效');
    if(o.matrix&&(!Array.isArray(o.matrix)||o.matrix.length!==6||o.matrix.some(v=>!Number.isFinite(v))))throw Error('对象变换无效');
    if(o.crop&&(!Array.isArray(o.crop)||o.crop.length!==4||o.crop.some(v=>!Number.isFinite(v)||v<0||v>100)||o.crop[0]>=o.crop[2]||o.crop[1]>=o.crop[3]))throw Error('图片裁剪无效');
    if(o.tool==='circuit'&&o.src&&!validCustom(o))throw Error('自定义元件数据无效');
    if(o.src&&!isBackupImage(o.src))throw Error('图片数据无效')}
   if(p.template&&!isBackupImage(p.template))throw Error('模板数据无效');
  }
 }
 for(const x of b.items){const seen=new Set([x.id]);let p=x.parent;while(p!==null){if(seen.has(p)||ids.get(p)?.type!=='folder')throw Error('文件夹层级无效');seen.add(p);p=ids.get(p).parent}}
 const prefs={...defaults};
 if(['vertical','horizontal'].includes(b.defaultPageMode))prefs.defaultPageMode=b.defaultPageMode;
 if([1,2,4].includes(b.defaultPagesPerView))prefs.defaultPagesPerView=Math.min(2,b.defaultPagesPerView);
 if(Number.isFinite(b.eraserWidth)&&b.eraserWidth>=.3&&b.eraserWidth<=32)prefs.eraserWidth=Math.min(30,b.eraserWidth);
 if(['area','stroke'].includes(b.eraserMode))prefs.eraserMode=b.eraserMode;
 for(const k of ['dark','finger','penOnly','penInputConfigured','eraserAutoPen'])if(typeof b[k]==='boolean')prefs[k]=b[k];
 if(/^#[a-f\d]{6}$/i.test(b.theme))prefs.theme=b.theme;
 if(['grid','rows'].includes(b.layout))prefs.layout=b.layout;
 if(['updated','name','created'].includes(b.sort))prefs.sort=b.sort;
 if(Array.isArray(b.pinnedPens))prefs.pinnedPens=b.pinnedPens.filter(p=>p&&/^#[a-f\d]{6}$/i.test(p.color)&&Number.isFinite(p.w)&&['pen','ball','pencil','brush','marker'].includes(p.tool));
 if(Number.isSafeInteger(b.syncBaseRev)&&b.syncBaseRev>0&&b.syncBaseRev<Number.MAX_SAFE_INTEGER-1000000)prefs.syncBaseRev=b.syncBaseRev;
 if(b.purgedDocuments!==undefined){
  if(!Array.isArray(b.purgedDocuments))throw Error('删除记录无效');
  const seen=new Set(),ops=new Set();
  prefs.purgedDocuments=b.purgedDocuments.map(marker=>{
   normalizeMarker(marker);
   const {docId,opId,rev,baseOpId}=marker||{};
   if(!validSyncId(docId)||ids.has(docId)&&ids.get(docId).afterPurge!==opId||seen.has(docId)||!validSyncId(opId)||ops.has(opId)||
      !Number.isSafeInteger(rev)||rev<1||!prefs.syncBaseRev||rev>prefs.syncBaseRev||
      baseOpId!==undefined&&(!validSyncId(baseOpId)||rev<2||baseOpId===opId||ops.has(baseOpId)))throw Error('删除记录无效');
   seen.add(docId);ops.add(opId);if(baseOpId)ops.add(baseOpId);
   return {docId,opId,rev,...(baseOpId?{baseOpId}:{})};
  });
 }
 return {...prefs,insertPresets:readPresets(b.insertPresets),items:b.items}
}
