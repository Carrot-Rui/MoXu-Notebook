import {allLayers} from './layers.js';
import {uid} from './ui.js';
import {validSyncId,normalizePage} from './identifiers.js';

const internal=new Set(['updatedAt','deleted']);
const pageFields=new Set(['strokes','strokeTombstones','inkLayers','layers','customLayers','inkToken']);
const omit=(value,keys)=>Object.fromEntries(Object.entries(value||{}).filter(([key,item])=>!keys.has(key)&&item!==undefined));
const same=(a,b)=>a===b||(a&&b&&typeof a==='object'&&typeof b==='object'&&JSON.stringify(a)===JSON.stringify(b));
export const recordOrder=(a,b)=>a.rev-b.rev||(a.opId<b.opId?-1:a.opId>b.opId?1:0);
const keyPattern=/^(?:__proto__|prototype|constructor)$/;
export function diff(before={},after={}){
 const set={},unset=[];
 for(const [key,value] of Object.entries(after))if(!keyPattern.test(key)&&value!==undefined&&!same(before[key],value))set[key]=value;
 for(const key of Object.keys(before))if(!keyPattern.test(key)&&before[key]!==undefined&&after[key]===undefined)unset.push(key);
 return Object.keys(set).length||unset.length?{set,...(unset.length?{unset}:{})}:null;
}

export function preparePage(page){
 normalizePage(page);
 const seen=new Set(),rows=page.strokes;
 let dead,write=0;
 for(const s of rows){
  if(s.deleted===true){
   // Old backups can store a whole deleted stroke inline. Keep only its
   // identity/revision and never send its old geometry as a new stroke.
   s.id||=uid();
   dead||=new Map((page.strokeTombstones||[]).map(row=>[row.id,row]));
   const prior=dead.get(s.id);
   if(!prior||(s.updatedAt||0)>(prior.updatedAt||0))dead.set(s.id,{id:s.id,updatedAt:s.updatedAt||0,deleted:true});
   continue;
  }
  if(!validSyncId(s.id)||seen.has(s.id))s.id=uid();
  s.updatedAt||=0;s.deleted=false;seen.add(s.id);
  if(dead)rows[write]=s;
  write++;
 }
 if(dead){
  rows.length=write;
  page.strokeTombstones=[...dead.values()];
 }
 const known=new Map((page.inkLayers||[]).map(row=>[row.key,row]));
 page.inkLayers=allLayers(page).map(({id:key,name})=>{
  const old=known.get(key),custom=page.customLayers?.find(layer=>layer.id===key);
  const uuid=old?.id||custom?.uuid||(/^layer-[0-9a-f-]{36}$/i.test(key)?key.slice(6):uid());
  const row={id:uuid,key,name,updatedAt:old?.updatedAt||custom?.updatedAt||0,deleted:false,
   visible:page.layers?.[key]?.visible!==false,locked:key==='pdf'||Boolean(page.layers?.[key]?.locked),custom:Boolean(custom)};
  if(custom)Object.assign(custom,{uuid,updatedAt:row.updatedAt,deleted:false});
  known.delete(key);return row;
 }).concat([...known.values()].map(row=>({...row,deleted:true})));
}
// Keep the full arrays for legacy readers. A newer reader only applies changes
// the writer observed, so an offline edit cannot erase a concurrent insertion.
function changesById(before,after){
 const put=[],remove=[];
 for(const [id,value] of after)if(!before.has(id)||!same(before.get(id),value))put.push(id);
 for(const id of before.keys())if(!after.has(id))remove.push(id);
 return {put,remove};
}
const clipsById=clips=>new Map((clips||[]).map(clip=>[clip.audioId,clip]));
const assetsById=assets=>new Map(Object.entries(assets||{}));
function mergeEntries(current,incoming,changes){
 if(!changes){for(const [id,value] of incoming)current.set(id,value);return current}
 for(const id of changes.remove)current.delete(id);
 for(const id of changes.put){
  if(!incoming.has(id))throw Error('增量附件更新缺少内容');
  current.set(id,incoming.get(id));
 }
 return current;
}
// The incoming sequence orders the pages the author knew. Insert runs unknown
// to them immediately after their previous anchor. Only page.delete removes a
// page, including for historical deltas that carry no extra metadata.
function mergeOrder(current,incoming){
 const incomingIds=new Set(incoming),runs=new Map();
 let anchor=null;
 for(const id of current){
  if(incomingIds.has(id)){anchor=id;continue}
  if(!runs.has(anchor))runs.set(anchor,[]);
  runs.get(anchor).push(id);
 }
 if(!runs.size)return incoming;
 const result=runs.get(null)||[];
 for(const id of incoming){
  result.push(id);
  for(const other of runs.get(id)||[])result.push(other);
 }
 return result;
}
export function recordDoc(previous,next,emit){
 const ignored=new Set(['thumb','recent','lastPage','updated']);
 if(!previous){
  emit('','document.add',next.id,{set:omit(next,new Set(['thumb']))});return;
 }
 const patch=diff(omit(previous,ignored),omit(next,ignored));
 if(patch&&(patch.set.pdfAssets||patch.unset?.includes('pdfAssets')))
  patch.pdfChanges=changesById(assetsById(previous.pdfAssets),assetsById(next.pdfAssets));
 if(patch){if(next.updated!==undefined)patch.set.updated=next.updated;emit('','document.update',next.id,patch)}
}
export function recordAppended(pageId,strokes,start,emit){
 for(const [i,stroke] of strokes.entries()){
  stroke.updatedAt=emit(pageId,'stroke.add',stroke.id,{set:omit(stroke,internal),at:start+i});
  stroke.deleted=false;
 }
}
export function recordPage(previous,page,emit,changed){
 const meta=omit(page,pageFields);
 const patch=previous?diff(omit(previous,pageFields),meta):{set:meta};
 if(previous&&patch&&(patch.set.recordings||patch.unset?.includes('recordings')))
  patch.audioChanges=changesById(clipsById(previous.recordings),clipsById(page.recordings));
 if(patch)emit(page.id,previous?'page.update':'page.add',page.id,patch);
 const oldStrokes=new Map();
 for(const s of previous?.strokes||[])if(s.id)oldStrokes.set(s.id,s);
 // Previous canonical tombstones already have a logged deletion. Include
 // newly imported tombstones too, even when the stored page already exists.
 const savedTombs=new Map((previous?.strokeTombstones||[]).map(s=>[s.id,s]));
 const tombstones=new Map(savedTombs);
 for(const s of page.strokeTombstones||[])if(!tombstones.has(s.id))tombstones.set(s.id,s);
 for(const [at,s] of page.strokes.entries()){
  const stored=oldStrokes.get(s.id),old=stored?.deleted?null:stored;
  oldStrokes.delete(s.id);tombstones.delete(s.id);
  if(old&&changed&&!changed.has(s.id)){s.updatedAt=old.updatedAt;continue}
  const fields=omit(s,internal),patch=old?diff(omit(old,internal),fields):{set:fields,at};
  s.updatedAt=patch?emit(page.id,old?'stroke.update':'stroke.add',s.id,patch):old.updatedAt;
  s.deleted=false;
 }
 for(const [id,s] of oldStrokes)if(!tombstones.has(id))tombstones.set(id,s);
 for(const [id] of tombstones){
  const old=oldStrokes.get(id);
  if(savedTombs.has(id)&&(!old||old.deleted))continue;
  tombstones.set(id,{id,updatedAt:emit(page.id,'stroke.delete',id,{}),deleted:true});
 }
 page.strokeTombstones=[...tombstones.values()];
 const older=new Map((previous?.inkLayers||[]).map(l=>[l.id,l]));
 const retained=new Set(page.inkLayers.map(layer=>layer.id));
 for(const [id,layer] of older)if(!retained.has(id))page.inkLayers.push({...layer,deleted:true});
 for(const layer of page.inkLayers){
  const old=older.get(layer.id);
  if(layer.deleted){
   layer.updatedAt=old?.deleted?old.updatedAt:emit(page.id,'layer.delete',layer.id,{});
  }else{
   const fields=omit(layer,internal);
   const patch=old&&!old.deleted?diff(omit(old,internal),fields):{set:fields};
   layer.updatedAt=patch?emit(page.id,old&&!old.deleted?'layer.update':'layer.add',layer.id,patch):old.updatedAt;
   const custom=page.customLayers?.find(row=>row.id===layer.key);
   if(custom)Object.assign(custom,{uuid:layer.id,updatedAt:layer.updatedAt,deleted:false});
  }
 }
}
export function validOperation(op){
 if(!op||!Number.isSafeInteger(op.rev)||op.rev<1||op.rev>=Number.MAX_SAFE_INTEGER-1000000||!['opId','targetId','docId'].every(key=>validSyncId(op[key]))||op.pageId!==''&&!validSyncId(op.pageId))return false;
 if(op.afterPurge!==undefined&&!validSyncId(op.afterPurge))return false;
 if(!/^(document|page|stroke|layer)\.(add|update|delete)$/.test(op.type)||!op.payload||typeof op.payload!=='object'||Array.isArray(op.payload))return false;
 const [kind,action]=op.type.split('.');
 if(kind==='document'?(op.pageId||op.targetId!==op.docId):(!op.pageId||kind==='page'&&op.targetId!==op.pageId))return false;
 if(op.payload.purged!==undefined)return op.type==='document.delete'&&op.payload.purged===true&&Object.keys(op.payload).length===1;
 if(op.payload.purgeBase!==undefined)return op.type==='document.add'&&op.payload.purgeBase===true&&Object.keys(op.payload).length===2&&
  op.payload.set?.id===op.docId&&Object.keys(op.payload.set).length===1;
 const validChanges=c=>c&&[c.put,c.remove].every(list=>Array.isArray(list)&&list.every(id=>typeof id==='string'));
 if(op.payload.audioChanges!==undefined&&(op.type!=='page.update'||!validChanges(op.payload.audioChanges)))return false;
 if(op.payload.pdfChanges!==undefined&&(op.type!=='document.update'||!validChanges(op.payload.pdfChanges)))return false;
 if(action==='delete')return true;
 const {set,unset,at}=op.payload;
 return set&&typeof set==='object'&&!Array.isArray(set)&&Object.keys(set).every(k=>!keyPattern.test(k))&&(!unset||Array.isArray(unset)&&unset.every(k=>typeof k==='string'&&!keyPattern.test(k)))&&(at===undefined||Number.isSafeInteger(at)&&at>=0);
}

// Replaying only touched documents in a total (revision, operation UUID) order lets a
// late-arriving creation supply the base for earlier-imported field patches.
export function materialize(records){
 let doc=null;const pages=new Map(),deletedPages=new Set();
 const patch=(row,op)=>{
  if(op.type.endsWith('.delete'))return null;
  if(!row&&!op.type.endsWith('.add'))return null;
  const next={...(op.type.endsWith('.add')?{}:row),...op.payload.set};
  for(const key of op.payload.unset||[])delete next[key];
  const {set,pdfChanges,audioChanges}=op.payload;
  if(op.type==='document.update'){
   if(set.pageIds)next.pageIds=mergeOrder(row.pageIds||[],set.pageIds);
   if(set.pdfAssets||pdfChanges){
    const assets=mergeEntries(assetsById(row.pdfAssets),assetsById(set.pdfAssets),pdfChanges);
    if(assets.size||set.pdfAssets)next.pdfAssets=Object.fromEntries(assets);
   }
  }
  if(op.type==='page.update'&&(set.recordings||audioChanges)){
   const clips=mergeEntries(clipsById(row.recordings),clipsById(set.recordings),audioChanges);
   if(clips.size||set.recordings)next.recordings=[...clips.values()];
  }
  return next;
 };
 for(const op of [...records].sort(recordOrder)){
  const {pageId,targetId,type,rev}=op;
  if(type.startsWith('document.')){
   doc=patch(doc,op);
   if(type==='document.delete'||type==='document.add'&&op.payload.snapshot){pages.clear();deletedPages.clear()}
   continue;
  }
  let p=pages.get(pageId);
  if(!p){p={meta:null,strokes:new Map(),layers:new Map(),tombs:new Map()};pages.set(pageId,p)}
  if(type.startsWith('page.')){
   if(type==='page.delete'){pages.delete(pageId);deletedPages.add(pageId)}
   else{if(type==='page.add')deletedPages.delete(pageId);p.meta=patch(p.meta,op)}
   continue;
  }
  const ink=type.startsWith('stroke.'),rows=ink?p.strokes:p.layers,prev=rows.get(targetId);
  const value=patch(prev,op);
  if(!value){
   if(type.endsWith('.delete')){
    if(ink){rows.set(targetId,{...prev,id:targetId,updatedAt:rev,deleted:true});p.tombs.set(targetId,{id:targetId,updatedAt:rev,deleted:true})}
    else rows.set(targetId,{...prev,id:targetId,updatedAt:rev,deleted:true});
   }
   continue;
  }
  Object.assign(value,{id:targetId,deleted:false,updatedAt:rev});
  if(ink){
   p.tombs.delete(targetId);
   if(type==='stroke.add'&&op.payload.at!==undefined&&(prev||op.payload.at<rows.size)){
    rows.delete(targetId);
    const entries=[...rows];
    let visible=0,index=entries.findIndex(([,r])=>!r.deleted&&visible++===op.payload.at);
    entries.splice(index<0?entries.length:index,0,[targetId,value]);p.strokes=new Map(entries);continue;
   }
  }
  rows.set(targetId,value);
 }
 if(!doc)return null;
 if(deletedPages.size&&doc.pageIds)doc.pageIds=doc.pageIds.filter(id=>!deletedPages.has(id));
 const pageRows=(doc.pageIds||[]).map(pageId=>{
  const p=pages.get(pageId);if(!p?.meta)throw Error('缺少基础页面，请先导入较早的增量包');
  const layers={},customLayers=[],inkLayers=[...p.layers.values()];
  for(const layer of inkLayers.filter(l=>!l.deleted)){
   if(layer.custom)customLayers.push({id:layer.key,uuid:layer.id,name:layer.name,updatedAt:layer.updatedAt,deleted:false});
   if(!layer.visible||layer.locked)layers[layer.key]={visible:layer.visible,locked:layer.locked};
  }
  return {...p.meta,id:pageId,strokes:[...p.strokes.values()].filter(s=>!s.deleted),strokeTombstones:[...p.tombs.values()],inkLayers,customLayers,layers};
 });
 return {doc,pages:pageRows};
}
