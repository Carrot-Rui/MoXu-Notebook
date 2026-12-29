import {test} from 'node:test';
import assert from 'node:assert/strict';
import {materialize,recordPage,preparePage,validOperation} from '../dist/ink-sync.js';

const docId='d',pageId='p',s={id:'s',tool:'pen',points:[[0,0],[60,0]],color:'#102031'};
test('permanent deletion markers cannot carry previous content or ambiguously request a purge',()=>{
 const deletion={docId,pageId:'',targetId:docId,type:'document.delete',opId:'deleted',rev:4,payload:{purged:true}};
 const base={...deletion,opId:'base',rev:3,type:'document.add',payload:{purgeBase:true,set:{id:docId}}};
 assert.ok(validOperation(deletion));assert.ok(validOperation(base));
 for(const op of [
  {...deletion,payload:{purged:'false'}},
  {...deletion,payload:{purged:true,legacy:'private data'}},
  {...base,payload:{purgeBase:true,set:{id:docId,name:'private data'}}},
  {...base,payload:{purgeBase:true,set:{id:'different'}}},
  {...base,payload:{set:{id:docId}},afterPurge:[]},
 ])assert.ok(!validOperation(op));
});
function fixture(){
 let rev=0;const ops=[];
 function emit(pageId,type,targetId,payload){
  ops.push({docId,pageId,type,targetId,payload,opId:String(++rev).padStart(6,'0'),rev,synced:false});return rev;
 }
 const document=()=>emit('','document.add',docId,{set:{id:docId,type:'note',parent:null,name:'本地笔记',pageIds:[pageId]}});
 const page=(id=pageId)=>emit(id,'page.add',id,{set:{id,type:'blank',w:595,h:842}});
 document();page();
 return {ops,emit,document,page};
}
test('page recreation and document recreation each dispose of their previous descendant generations',()=>{
 for(const kind of ['page','document']){
  const f=fixture();
  f.emit(pageId,'stroke.add','s',{set:s,at:0});
  f.emit(pageId,'stroke.add','obsolete',{set:{...s,id:'obsolete'},at:1});
  if(kind==='document'){f.emit('','document.delete',docId,{});f.document()}
  else f.emit(pageId,'page.delete',pageId,{});
  f.page();f.emit(pageId,'stroke.add','s',{set:s,at:0});
  assert.deepEqual(materialize(f.ops.reverse()).pages[0].strokes.map(row=>row.id),['s']);
 }
});
test('full checkpoint seeds old tombstones and supersedes an overlapping older creation',()=>{
 const f=fixture();f.emit(pageId,'stroke.add','s',{set:s,at:0});
 const page={id:pageId,type:'blank',w:595,h:842,strokes:[],strokeTombstones:[{id:'s',deleted:true,updatedAt:3}]};
 preparePage(page);recordPage(null,page,f.emit);
 assert.equal(f.ops.filter(op=>op.type==='stroke.delete').length,1);
 const rebuilt=materialize(f.ops.reverse()).pages[0];
 assert.deepEqual(rebuilt.strokes,[]);assert.equal(rebuilt.strokeTombstones[0].id,'s');
});
test('removing a custom layer by full replacement leaves a layer tombstone',()=>{
 const f=fixture(),previous={id:pageId,type:'blank',w:595,h:842,strokes:[],customLayers:[{id:'layer-legacy',name:'图层'}]};
 preparePage(previous);recordPage(null,previous,f.emit);
 const next={...previous,customLayers:[],inkLayers:previous.inkLayers.filter(l=>!l.custom)};
 recordPage(previous,next,f.emit);
 assert.equal(f.ops.filter(op=>op.type==='layer.delete').length,1);
 assert.deepEqual(materialize(f.ops).pages[0].customLayers,[]);
 assert.equal(next.inkLayers.find(row=>row.custom).deleted,true);
});
test('restoring a removed stroke at its original position preserves z-order after out-of-order import',()=>{
 const f=fixture();
 for(const [at,id] of ['a','b','c'].entries())f.emit(pageId,'stroke.add',id,{set:{...s,id},at});
 f.emit(pageId,'stroke.delete','a',{});f.emit(pageId,'stroke.delete','b',{});
 f.emit(pageId,'stroke.add','a',{set:{...s,id:'a'},at:0});
 f.emit(pageId,'stroke.add','b',{set:{...s,id:'b'},at:1});
 assert.deepEqual(materialize(f.ops.reverse()).pages[0].strokes.map(s=>s.id),['a','b','c']);
});

test('a rect made with Draw & Hold retains its highlight layer through full backup validation',async()=>{
 const {validateBackup}=await import('../dist/data.js');
 const {strokeLayer}=await import('../dist/layers.js');
 const shape={tool:'rect',inkTool:'marker',layer:'highlight',points:[[0,0],[100,40]],w:6};
 const page={id:'p',w:595,h:842,strokes:[shape]},doc={id:'n',type:'note',name:'色标',pages:[page]};
 const restored=validateBackup({items:[doc]}).items[0].pages[0].strokes[0];
 assert.equal(restored.layer,'highlight');
 assert.equal(strokeLayer({...restored,layer:undefined}),'highlight');
});

test('inline legacy deletes compact once, emit one delete and never resurrect in a saved or new page',()=>{
 for(const existing of ['none','live','unrelated','inline']){
  const f=fixture(),live={...s,id:'keep'},dead={...s,id:'gone',deleted:true,updatedAt:12};
  const previous=existing==='none'?null:{id:pageId,type:'blank',strokes:[{...live}]};
  if(previous){
   if(existing==='live')previous.strokes.push({...s,id:'gone'});
   preparePage(previous);recordPage(null,previous,f.emit);
   if(existing==='inline')previous.strokes.push({...dead});
  }
  const page={...structuredClone(previous||{id:pageId,type:'blank'}),strokes:[{...dead},{...live},{...dead}]};
  const rows=page.strokes,kept=rows[1];
  preparePage(page);
  assert.equal(rows,page.strokes);assert.equal(page.strokes[0],kept);assert.deepEqual(rows.map(s=>s.id),['keep']);
  assert.deepEqual(page.strokeTombstones,[{id:'gone',deleted:true,updatedAt:12}]);
  const compact=page.strokeTombstones;
  preparePage(page);assert.equal(page.strokeTombstones,compact);
  recordPage(previous,page,f.emit);
  const deletion=f.ops.filter(op=>op.type==='stroke.delete'&&op.targetId==='gone');
  assert.equal(deletion.length,1,existing);assert.equal(page.strokeTombstones[0].updatedAt,deletion[0].rev);
  const saved=structuredClone(page),count=f.ops.length;preparePage(page);recordPage(saved,page,f.emit);
  assert.equal(f.ops.length,count);assert.equal(page.strokeTombstones[0].updatedAt,deletion[0].rev);
  const rebuilt=materialize(f.ops).pages[0];
  assert.deepEqual(rebuilt.strokes.map(s=>s.id),['keep']);assert.deepEqual(rebuilt.strokeTombstones,page.strokeTombstones);
 }
});

test('an unidentifiable legacy inline delete gains one stable ID and never emits a missing target',()=>{
 const f=fixture(),previous={id:pageId,type:'blank',strokes:[{tool:'pen',deleted:true}]};
 const page=structuredClone(previous);preparePage(page);recordPage(previous,page,f.emit);
 const id=page.strokeTombstones[0].id;
 assert.ok(id);assert.deepEqual(f.ops.filter(op=>op.type==='stroke.delete').map(op=>op.targetId),[id]);
 preparePage(page);assert.equal(page.strokeTombstones[0].id,id);
});
