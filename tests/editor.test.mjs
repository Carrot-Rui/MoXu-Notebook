import {test} from 'node:test';
import assert from 'node:assert/strict';
import {InkHistory,addStrokes,removeStrokes,updateStrokes,reorderLayers,strokePatch,commandFromEdit,applyInkDelta} from '../dist/ink-history.js';
import {inkLayerKeys} from '../dist/layers.js';
import {queryPageInk,updatePageIndex,indexOfPageStroke} from '../dist/draw.js';
import {copyPagesForMove} from '../dist/page-transfer.js';

test('undo/redo apply only changed objects and discard stale history after external replacement',()=>{
 const history=new InkHistory(),a={strokes:[]},b={strokes:[]},original=a.strokes;
 const add=(page,stroke)=>applyInkDelta(page,history.execute(page,addStrokes([stroke],page.strokes.length)));
 const s={tool:'pen',points:[[0,1],[3,7]]},t={tool:'ball'};
 add(a,s);add(b,t);
 let delta=history.undo(a);assert.equal(delta.remove.length,1);
 applyInkDelta(a,delta);assert.deepEqual(a.strokes,[]);assert.deepEqual(b.strokes,[t]);
 applyInkDelta(a,history.redo(a));assert.equal(a.strokes,original);assert.equal(a.strokes[0],s);
 b.strokes=[{tool:'pen'}];assert.equal(history.undo(b),null);
 applyInkDelta(a,history.undo(a));add(a,{tool:'brush'});assert.equal(history.redo(a),null);
});
test('220 matrix edits on a long stroke retain only field deltas and preserve sample identities',()=>{
 const history=new InkHistory(),s={id:'one',tool:'pen',points:Array.from({length:6000},(_,i)=>[i,0,.5,i])},page={strokes:[s]};
 for(let i=1;i<=220;i++){
  const previous=page.strokes[0],next={...previous,matrix:[1,0,0,1,i,-i]};
  const patch=strokePatch(previous,next,0);
  assert.deepEqual(Object.keys(patch.before),['matrix']);
  applyInkDelta(page,history.execute(page,updateStrokes([patch])));
 }
 for(let i=0;i<220;i++){
  const delta=history.undo(page);assert.deepEqual(Object.keys(delta.update[0].fields),['matrix']);
  applyInkDelta(page,delta);assert.equal(page.strokes[0].points,s.points);
 }
 assert.equal(page.strokes[0].matrix,undefined);assert.equal(history.undo(page),null);
 for(let i=0;i<220;i++)applyInkDelta(page,history.redo(page));
 assert.equal(page.strokes[0].matrix[4],220);
});
test('batch remove, add and patch restore original drawing order and untouched references',()=>{
 const history=new InkHistory(),strokes=['a','b','c','d','e'].map(id=>({id,tool:'pen'}));
 const [a,b,c,d,e]=strokes,page={strokes:[...strokes]},next=[a,{id:'f',tool:'ball'},{...c,color:'#123'},e];
 const command=commandFromEdit(page,next);
 const apply=delta=>applyInkDelta(page,delta);
 apply(history.execute(page,command));assert.deepEqual(page.strokes,next);
 const changes=apply(history.undo(page));assert.deepEqual(page.strokes,strokes);
 assert.deepEqual(changes.added.map(x=>x.stroke),[b,d]);assert.equal(page.strokes[4],e);
 apply(history.redo(page));assert.deepEqual(page.strokes,next);
});
test('undo of first layer reorder restores legacy implicit stacking',()=>{
 const history=new InkHistory(),page={strokes:[],customLayers:[{id:'layer-one',name:'第一层'}]};
 const implicit=inkLayerKeys(page),next=[...implicit].reverse();
 applyInkDelta(page,history.execute(page,reorderLayers(page.layerOrder,next)));
 assert.deepEqual(inkLayerKeys(page),next);
 applyInkDelta(page,history.undo(page));assert.equal(Object.hasOwn(page,'layerOrder'),false);assert.deepEqual(inkLayerKeys(page),implicit);
 applyInkDelta(page,history.redo(page));assert.deepEqual(inkLayerKeys(page),next);
});
test('whole-stroke erase resolves positions after surrounding deletes, inserts and undo',()=>{
 const history=new InkHistory(),page={strokes:[]};
 const original=['a','b','c','d','e'].map((id,i)=>({id,tool:'ball',points:[[i,0,.5,0]]}));
 const apply=delta=>{
  const changes=applyInkDelta(page,delta);updatePageIndex(page,page.strokes,page.strokes,changes);
  for(let i=0;i<page.strokes.length;i++)assert.equal(indexOfPageStroke(page,page.strokes[i]),i);
 };
 queryPageInk(page,[0,0,1,1]);
 apply(history.execute(page,addStrokes(original,0)));
 apply(history.execute(page,removeStrokes([{stroke:original[1],index:1},{stroke:original[2],index:2}])));
 apply(history.execute(page,addStrokes([{id:'f',tool:'ball',points:[[1,0]]}],1)));
 apply(history.undo(page));apply(history.undo(page));
 assert.deepEqual(page.strokes,original);
});
test('moving pages preserves chapter/bookmark relationships, excerpt targets and shared vector originals',()=>{
 const pdf=new Blob(['pdf']),target={id:'to',pages:[],pdfAssets:{existing:pdf}};
 const a={id:'a',chapter:'第一章',bookmark:'概览',bookmarkParent:'leftBehind',strokes:[],source:0};
 const b={id:'b',chapter:'例题',chapterParent:'a',bookmark:'习题',bookmarkParent:'a',source:1,
  strokes:[{tool:'image',origin:{doc:'from',page:'a'}},{tool:'image',origin:{doc:'from',page:'leftBehind'}}]};
 const result=copyPagesForMove({id:'from',pdf},[a,b],target);
 const [parent,child]=result.pages;
 assert.notEqual(parent.id,a.id);assert.equal(parent.bookmarkParent,'');
 assert.equal(child.chapterParent,parent.id);assert.equal(child.bookmarkParent,parent.id);
 assert.deepEqual(child.strokes[0].origin,{doc:'to',page:parent.id});
 assert.deepEqual(child.strokes[1].origin,{doc:'from',page:'leftBehind'});
 assert.equal(child.pdfAsset,'existing');assert.equal(result.pdfAssets.existing,pdf);
 assert.equal(target.pages.length,0);assert.equal(b.chapterParent,'a');
});
