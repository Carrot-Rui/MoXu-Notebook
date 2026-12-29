import {request,finished} from './idb.js';
import {uid} from './ui.js';
import {normalizeOperation} from './identifiers.js';
import {recordOrder,validOperation} from './ink-sync.js';

// Only acknowledged, self-contained updates enter a block. Lifetime markers,
// attachments, deletions and the latest unacknowledged edits stay addressable.
// The compression is lossless. A device can join years later and replay every
// operation in its original revision order, including intermediate edits.
const maxRows=128,minRows=48,maxBytes=2*1024*1024;
const prefix='history-ready';
export const historyRange=doc=>IDBKeyRange.bound([prefix,doc],[prefix,doc,[]]);
export const isHistoryBlock=row=>row?.type==='history.block';
const eligible=type=>['stroke.add','stroke.update','layer.add','layer.update','document.update','page.update'].includes(type);
function containsRef(value){
 if(!value||typeof value!=='object')return false;
 if(Array.isArray(value)&&typeof value[0]==='number')return false;
 if(typeof value.asset==='string'||value instanceof Blob)return true;
 return Object.values(value).some(containsRef);
}
async function transform(blob,stream){
 return new Response(blob.stream().pipeThrough(stream)).blob();
}
export async function expandHistory(rows,include=()=>true){
 const result=[];
 for(const row of rows){
  if(!isHistoryBlock(row)){if(include(row.opId))result.push(normalizeOperation(row));continue}
  if(!row.ids.some(include))continue;
  const bytes=row.gzip?await transform(row.bytes,new DecompressionStream('gzip')):row.bytes;
  const list=JSON.parse(await bytes.text());
  if(list.length!==row.ids.length||list.some((op,i)=>!validOperation(op)||op.opId!==row.ids[i]||op.docId!==row.docId))
   throw Error('历史记录块不完整，已停止同步');
  for(const op of list)if(include(op.opId))result.push(op);
 }
 return result.sort(recordOrder);
}

async function storeBlock(db,docId,rows){
 const input=new Blob(['[',rows.map(v=>v.json).join(','),']']);
 const gzip=typeof CompressionStream==='function'&&typeof DecompressionStream==='function';
 const bytes=gzip?await transform(input,new CompressionStream('gzip')):input;
 const block={opId:'block-'+uid(),type:'history.block',docId,rev:Math.max(...rows.map(v=>v.op.rev)),
  payload:{},ids:rows.map(v=>v.op.opId),bytes,gzip};
 const tx=db.transaction(['oplog','pendingOps','journal'],'readwrite'),done=finished(tx);
 const log=tx.objectStore('oplog'),pending=tx.objectStore('pendingOps'),queue=tx.objectStore('journal');
 try{
  // Compression yields across transactions. Another tab may have purged or
  // compacted this lifetime meanwhile. Never reinsert a disappeared operation.
  const current=await Promise.all(block.ids.map(id=>request(log.get(id))));
  if(current.every((op,i)=>op&&JSON.stringify(op)===rows[i].json)){
   log.add(block);
   const waiting=await Promise.all(block.ids.map(id=>request(pending.get(id))));
   for(const [i,id] of block.ids.entries()){
    if(waiting[i])pending.put({...waiting[i],blockId:block.opId});
    log.delete(id);
   }
  }
  for(const id of block.ids)queue.delete([prefix,docId,id]);
  await done;
 }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error}
}
async function compactDocument(db,docId){
 const range=historyRange(docId);
 for(;;){
  const read=db.transaction(['journal','oplog']),queue=read.objectStore('journal'),log=read.objectStore('oplog');
  const ids=await request(queue.getAll(range,maxRows));
  if(ids.length<minRows)return;
  const group=[],omit=[];
  let bytes=0;
  for(const id of ids){
   const op=await request(log.get(id));
   if(!op||!eligible(op.type)||!validOperation(op)||containsRef(op.payload)){omit.push(id);continue}
   const json=JSON.stringify(op),length=new Blob([json]).size;
   if(length>maxBytes){omit.push(id);continue}
   if(group.length&&bytes+length>maxBytes)break;
   bytes+=length;group.push({op,json});
  }
  if(omit.length){
   const tx=db.transaction('journal','readwrite'),done=finished(tx);
   for(const id of omit)tx.objectStore('journal').delete([prefix,docId,id]);
   await done;
  }
  if(group.length)await storeBlock(db,docId,group);
 }
}
export async function compactConfirmed(db,ops){
 const docs=new Set(),tx=db.transaction('journal','readwrite'),done=finished(tx);
 for(const op of ops)if(eligible(op.type)&&op.docId){
  docs.add(op.docId);tx.objectStore('journal').put(op.opId,[prefix,op.docId,op.opId]);
 }
 await done;
 for(const id of docs)await compactDocument(db,id);
}
