import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareInk,prepareInkModel,recognizeInk} from '../dist/ink-recognition.js';
import {searchPage} from '../dist/document-search.js';

test('native bridge sends transformed real samples with ordered cross-stroke times and handles missing models',async()=>{
 const page={strokes:[{tool:'pen',matrix:[2,0,0,2,1,2],points:[[1,2,.5,0],[3,4,.6,10]]},{tool:'pencil',points:[[5,8,.5]]},{tool:'pen',deleted:true,points:[[100,100,.5]]}]};
 const {strokes,box}=prepareInk(page,[]);
 assert.deepEqual(strokes,[{points:[[3,6,0],[7,10,10]]},{points:[[5,8,40]]}]);assert.deepEqual(box,[3,6,7,10]);
 globalThis.MoxuInk={request:(id,action,lang,payload)=>{
  if(action==='download')return globalThis.moxuInkResult(id,{ok:true});
  assert.equal(lang,'math');assert.deepEqual(JSON.parse(payload),strokes);
  globalThis.moxuInkResult(id,{ok:false,code:'MODEL_MISSING',message:'下载模型'});
 }};
 try{await prepareInkModel('math');await assert.rejects(recognizeInk(page,[],'math'),{code:'MODEL_MISSING'})}
 finally{delete globalThis.MoxuInk;delete globalThis.moxuInkResult}
});
test('cross-page search locates indexed OCR in logical coordinates and omits deleted editable text',async()=>{
 const pages=[0,1,2].map(i=>({id:'p'+i,strokes:[{tool:'text',text:'gone',deleted:true}],ocr:i===1?[{text:'第 二 页',box:[20,30,120,60],breakAfter:true}]:[]}));
 const doc={pages};
 const hits=(await Promise.all(pages.map(async p=>(await searchPage(doc,p,'第二页',true)).map(h=>[p.id,h.boxes])))).flat();
 assert.deepEqual(hits,[['p1',[[20,30,120,60]]]]);
 assert.deepEqual(await searchPage(doc,pages[0],'gone',false),[]);
});

test('multiline handwriting is recognized line by line with separate searchable boxes',async()=>{
 const page={strokes:[{tool:'pen',points:[[10,50],[30,75]]},{tool:'pen',points:[[10,10],[25,29]]}]};
 let i=0;globalThis.MoxuInk={request:(id,action,lang,payload)=>globalThis.moxuInkResult(id,{ok:true,text:['第一行','第二行'][i++]})};
 try{
  const out=await recognizeInk(page,[],'zh-Hani-CN');
  assert.equal(out.text,'第一行\n第二行');assert.deepEqual(out.lines.map(v=>v.box),[[10,10,25,29],[10,50,30,75]]);
 }finally{delete globalThis.MoxuInk;delete globalThis.moxuInkResult}
});
