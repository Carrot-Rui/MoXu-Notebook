import {withInkDatabase,state} from './data.js';
import {request,finished} from './idb.js';
import {validOperation} from './ink-sync.js';

const root='dav-inbox';
const range=(...path)=>IDBKeyRange.bound([root,...path],[root,...path,[]]);
// Staged rows are never authoritative. A process termination releases Web
// Locks automatically. Reclaim its scratch area only while holding this lock.
export async function withInbox(work){
 const process=async exclusive=>{
  const db=await withInkDatabase(({db})=>db);
  if(exclusive){
   const tx=db.transaction('journal','readwrite'),done=finished(tx);
   tx.objectStore('journal').delete(range());await done;
  }
  const inbox=createInbox(db);
  try{return await work(inbox)}finally{await inbox.close()}
 };
 if(!globalThis.navigator?.locks)return process(false);
 return navigator.locks.request('moxu-dav-inbox',{ifAvailable:true},lock=>{
  if(!lock)throw Error('另一窗口正在同步，请稍后重试');
  return process(true);
 });
}
// The directory order is a hash order, not a causal order. Spool operations
// first. Keep only their dependency and receipt counts in the renderer heap.
function createInbox(db){
 const run=crypto.randomUUID(),docs=new Map(),commits=new Map(),ready=new Set();
 const folders=new Set(state.items.filter(d=>d.type==='folder').map(d=>d.id));
 const removed=new Set(),children=new Map(state.items.map(d=>[d.id,d.parent]));
 const key=(...rest)=>[root,run,...rest];
 const journal=()=>db.transaction('journal').objectStore('journal');
 async function stage(id,pkg,size){
  const groups=new Map();
  for(const op of pkg.operations){
   if(!validOperation(op))throw Error('增量包格式或操作无效');
   const doc=op.docId;
   if(op.type==='document.add'&&op.payload.set?.type==='folder')folders.add(doc);
   if(op.type==='document.delete')removed.add(doc);
   if(!groups.has(doc))groups.set(doc,[]);
   groups.get(doc).push(op);
  }
  commits.set(id,groups.size);
  if(!groups.size)ready.add(id);
  const tx=db.transaction('journal','readwrite'),done=finished(tx),store=tx.objectStore('journal');
  try{
   for(const [doc,ops] of groups){
    let group=docs.get(doc);
    if(!group){group={doc,commits:[],count:0,bytes:0};docs.set(doc,group)}
    group.commits.push(id);group.count+=ops.length;
    // One serialized part can be much larger than the other documents in a commit.
    if(groups.size===1)group.bytes+=size;
    else for(const op of ops)group.bytes+=new Blob([JSON.stringify(op)]).size;
    store.put(ops,key('rows',doc,id));
   }
   store.put(pkg.operations.map(({opId,docId,type})=>({opId,docId,type})),key('ack',id));
   await done;
  }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error}
 }
 function* batches({batchOps,batchBytes}){
  // Folder changes and the children of removed folders must validate together.
  // A single document, including its purge and restore boundaries, is atomic.
  const tree=[],books=[];
  for(const group of docs.values()){
   if(folders.has(group.doc)||removed.has(children.get(group.doc)))tree.push(group);
   else books.push(group);
  }
  let batch=tree,count=tree.reduce((n,d)=>n+d.count,0),size=tree.reduce((n,d)=>n+d.bytes,0);
  for(const group of books){
   if(batch.length&&(count+group.count>batchOps||size+group.bytes>batchBytes)){
    yield batch;batch=[];count=size=0;
   }
   batch.push(group);count+=group.count;size+=group.bytes;
  }
  if(batch.length)yield batch;
 }
 async function read(batch){
  const ops=[];
  for(const {doc} of batch){
   const groups=await request(journal().getAll(range(run,'rows',doc)));
   for(const rows of groups)for(const op of rows)ops.push(op);
  }
  return ops;
 }
 async function confirm(batch,ack){
  for(const group of batch)for(const id of group.commits){
   const left=commits.get(id)-1;
   if(!left)ready.add(id);
   commits.set(id,left);
  }
  // Only touch the receipts that became complete in this batch.
  const completed=[...ready];
  for(let at=0;at<completed.length;at+=64){
   const ids=completed.slice(at,at+64),store=journal();
   const receipts=await Promise.all(ids.map(async id=>({id,ops:await request(store.get(key('ack',id)))})));
   if(receipts.some(r=>!r.ops))throw Error('同步回执暂存不完整，请稍后重试');
   await ack(receipts);
   for(const id of ids){commits.delete(id);ready.delete(id)}
  }
  const tx=db.transaction('journal','readwrite'),done=finished(tx),store=tx.objectStore('journal');
  for(const id of completed)store.delete(key('ack',id));
  for(const group of batch)store.delete(range(run,'rows',group.doc));
  await done;
 }
 async function close(){
  const tx=db.transaction('journal','readwrite'),done=finished(tx);
  tx.objectStore('journal').delete(range(run));await done;
 }
 return {stage,batches,read,confirm,close};
}
