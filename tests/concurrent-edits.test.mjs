import test from 'node:test';
import assert from 'node:assert/strict';
import {recordDoc,recordPage,materialize,validOperation} from '../dist/ink-sync.js';

const page=(id,recordings=[])=>({id,w:800,h:1000,strokes:[],inkLayers:[],recordings});
const clip=audioId=>({audioId,blob:{asset:'blob-'+audioId},startTime:1,mimeType:'audio/webm'});
function library(ids=['p'],recordings=[]){
 const ops=[],doc={id:'d',type:'note',name:'共享笔记',parent:null,pageIds:ids};
 function emit(pageId,type,targetId,payload){
  const rev=ops.length+1;
  ops.push({rev,opId:'op'+rev,docId:'d',targetId,pageId,type,payload});
  return rev;
 }
 recordDoc(null,doc,emit);
 for(const id of ids)recordPage(null,page(id,recordings),emit);
 function read(){
  assert.ok(ops.every(validOperation));
  const result=materialize(ops);
  assert.deepEqual(materialize([...ops].reverse()),result);
  return result;
 }
 return {ops,doc,emit,read};
}

test('concurrent page imports preserve both ordered runs, their PDF aliases and ink',()=>{
 const {doc,emit,read}=library(['p','q']);
 for(const id of ['a','b']){
  recordDoc(doc,{...doc,pageIds:['p',id,id+'2','q'],pdfAssets:{[id]:{asset:id}}},emit);
  recordPage(null,{...page(id),pdfAsset:id,source:0,strokes:[{id:'s'+id,tool:'pen',points:[[1,1]]}]},emit);
  recordPage(null,page(id+'2'),emit);
 }
 const result=read();
 assert.deepEqual(result.doc.pageIds,['p','a','a2','b','b2','q']);
 assert.deepEqual(result.pages.map(p=>p.id),result.doc.pageIds);
 assert.equal(result.pages[1].strokes[0].id,'sa');
 assert.deepEqual(result.doc.pdfAssets,{a:{asset:'a'},b:{asset:'b'}});
});
test('concurrent reorder cannot resurrect an explicitly deleted page',()=>{
 const {doc,emit,read}=library(['p','q','r']);
 recordDoc(doc,{...doc,pageIds:['p','r']},emit);emit('q','page.delete','q',{});
 recordDoc(doc,{...doc,pageIds:['q','r','p']},emit);
 assert.deepEqual(read().doc.pageIds,['r','p']);
 recordDoc({...doc,pageIds:['r','p']},{...doc,pageIds:['r','p','q']},emit);
 recordPage(null,page('q'),emit);
 assert.deepEqual(read().doc.pageIds,['r','p','q']);
});
test('older delta page arrays and concurrent insertions converge, snapshots replace the old set',()=>{
 const {doc,emit,read}=library();
 for(const id of ['a','b']){
  emit('','document.update','d',{set:{pageIds:['p',id]}});
  recordPage(null,page(id),emit);
 }
 assert.deepEqual(read().doc.pageIds,['p','a','b']);
 emit('','document.add','d',{snapshot:true,set:{...doc,pageIds:['new']}});recordPage(null,page('new'),emit);
 assert.deepEqual(read().pages.map(p=>p.id),['new']);
});
test('concurrent recordings survive without duplicating the shared clip, explicit removals win over stale references',()=>{
 const old=page('p',[clip('base')]),{emit,read}=library(['p'],old.recordings);
 for(const id of ['a','b'])recordPage(old,page('p',[clip('base'),clip(id)]),emit);
 assert.deepEqual(read().pages[0].recordings.map(r=>r.audioId),['base','a','b']);
 recordPage(page('p',[clip('base'),clip('a')]),page('p',[clip('a')]),emit);
 recordPage(old,page('p',[clip('base'),clip('c')]),emit);
 assert.deepEqual(read().pages[0].recordings.map(r=>r.audioId),['a','b','c']);
});
test('legacy arrays can be merged with a new recording and replaced by a full checkpoint',()=>{
 const {doc,emit,read}=library();
 for(const id of ['a','b'])emit('p','page.update','p',{set:{recordings:[clip(id)]}});
 assert.deepEqual(read().pages[0].recordings.map(r=>r.audioId),['a','b']);
 emit('','document.add','d',{set:doc,snapshot:true});recordPage(null,page('p',[clip('base')]),emit);
 assert.deepEqual(read().pages[0].recordings.map(r=>r.audioId),['base']);
});
