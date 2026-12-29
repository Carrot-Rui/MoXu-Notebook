import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {inkOutline,WetContours} from '../dist/ink-path.js';
import {bounds,drawPageInk,queryPageInk,shift,stroke,updatePageIndex} from '../dist/draw.js';
import {hitStroke} from '../dist/stroke-eraser.js';
import {SpatialIndex} from '../dist/spatial-index.js';
import {PdfDrawing} from '../dist/pdf-vectors.js';
const pdfLib=createRequire(import.meta.url)('../dist/vendor/pdf-lib.min.js');

function pen(tool='pen',dt=20){
 return {tool,w:6,points:Array.from({length:17},(_,i)=>[i*10,0,.75,i*dt])};
}
test('pressure/velocity, taper, stable ball width, resilient older and coincident samples',()=>{
 const radius=s=>Math.max(...inkOutline(s).vertices.map(p=>p[1]));
 for(const tool of ['pen','fountain','brush']){
  const slow=pen(tool,20),fast=pen(tool,2);
  assert.ok(radius(slow)>radius(fast));
  assert.deepEqual(inkOutline(fast).vertices[0],[0,0]);
  assert.equal(inkOutline(fast).vertices.filter(p=>p[0]===160&&p[1]===0).length,1);
  const light=pen(tool,20);light.points.forEach(p=>{p[2]=.1});assert.ok(radius(light)<radius(slow));
 }
 assert.equal(radius(pen('ball',2)),radius(pen('ball',20)));
 for(const points of [[[5,7]],[[0,0,.8],[0,0,0],[1,1,.4]],[[9,9,0,0],[9,9,0,0]]]){
  const s={tool:'pen',w:3,points};assert.ok(inkOutline(s).vertices.flat().every(Number.isFinite));
  assert.ok(hitStroke(s,points[0]));
 }
});
test('one cached closed fill for pencil and invalidation after real points append',()=>{
 class FakePath{moveTo(){} lineTo(){} closePath(){this.closed=true}}
 const oldPath=globalThis.Path2D;globalThis.Path2D=FakePath;
 try{
  const p=pen('pencil'),fills=[],ctx={save(){},restore(){},beginPath(){},fill(path){fills.push(path)}};
  stroke(ctx,p);stroke(ctx,p);assert.equal(fills.length,2);assert.equal(fills[0],fills[1]);
  assert.equal(fills[0].closed,true);assert.equal(ctx.globalAlpha,.68);
  p.points.push([180,3,.2,380]);stroke(ctx,p);assert.notEqual(fills[1],fills[2]);
 }finally{if(oldPath)globalThis.Path2D=oldPath;else delete globalThis.Path2D}
});
test('index culls offscreen objects; matrix-only movement, insertion, delete and paint order are incremental',()=>{
 const data=Array.from({length:4000},(_,i)=>({tool:'ball',w:2,points:[[i*200,0]]}));
 const p={strokes:data},a=data[0],b=data[1],slice=[-10,-10,10,10];
 assert.deepEqual(queryPageInk(p,slice),[a]);const moved=shift(b,-200,0);assert.equal(moved.points,b.points);
 data[1]=moved;updatePageIndex(p,data,data,{updated:[{before:b,after:moved,index:1}]});
 assert.deepEqual(queryPageInk(p,slice),[a,moved]);assert.ok(hitStroke(moved,[0,0]));
 const between={...a,id:'middle'};data.splice(1,0,between);
 updatePageIndex(p,data,data,{added:[{stroke:between,index:1}]});
 assert.deepEqual(queryPageInk(p,slice),[a,between,moved]);
 data.shift();updatePageIndex(p,data,data,{removed:[{stroke:a,index:0}]});
 const drawn=[];const ctx={save(){},restore(){},transform(){},beginPath(){},fillContour(v){drawn.push(v)}};
 drawPageInk(ctx,p,data,null,null,slice);assert.equal(drawn.length,2);
 const grid=new SpatialIndex(10);grid.insert(a,[-1e7,-1e7,1e7,1e7]);assert.deepEqual(grid.query([-999,-999,-995,-995]),[a]);
 grid.remove(a);assert.deepEqual(grid.query([-999,-999,-995,-995]),[]);
});
test('transform and overshoot bounds contain every outline vertex',()=>{
 for(const tool of ['pen','brush','ball','pencil','marker']){
  const s={tool,w:12,points:[[5,5,.2,0],[30,55,1,10],[45,180,.5,20],[-20,60,.3,30],[90,25,.7,33]],matrix:[.7,-.5,1.4,2,25,-30]};
  const [l,t,r,b]=bounds(s),[a,d,e,f,g,h]=s.matrix;
  for(const [x,y] of inkOutline(s).vertices){const xx=a*x+e*y+g,yy=d*x+f*y+h;assert.ok(xx>=l&&xx<=r&&yy>=t&&yy<=b)}
 }
});
test('real pdf-lib emits one continuous two-decimal filled outline, distinct Multiply and Normal states',async()=>{
 const pdf=await pdfLib.PDFDocument.create(),page=pdf.addPage([180,40]);
 const ctx=new PdfDrawing(pdfLib,pdf,page,new Map(),{},new Map());
 const marker=pen('marker');marker.alpha=.5;marker.points=marker.points.map(([x,y,p,t])=>[x+.1271,y+10.3591,p,t]);
 stroke(ctx,marker);const pencil={...marker,tool:'pencil'};stroke(ctx,pencil);await ctx.flush();
 const content=ctx.ops.map(String).join('\n'),lines=content.split('\n');
 assert.equal(lines.filter(x=>x==='f').length,2);assert.equal(lines.filter(x=>x==='h').length,2);
 assert.equal(lines.filter(x=>x.endsWith(' m')).length,2);assert.equal(lines.filter(x=>x.endsWith(' gs')).length,2);
 for(const row of lines.filter(x=>/ [mlc]$/.test(x)))for(const n of row.split(' ').slice(0,-1))assert.match(n,/^-?\d+(?:\.\d{1,2})?$/);
 const parsed=await pdfLib.PDFDocument.load(await pdf.save());
 const ext=parsed.getPages()[0].node.Resources().lookup(pdfLib.PDFName.of('ExtGState'));
 const names=ext.entries().map(([,ref])=>parsed.context.lookup(ref).get(pdfLib.PDFName.of('BM')).toString());
 assert.deepEqual(names.sort(),['/Multiply','/Normal']);
});
test('linked wire on a transformed selection follows its terminal after indexing a circuit move',async()=>{
 const {connectedStroke,mapPoint}=await import('../dist/advanced.js');
 const source={objectId:'chip',tool:'circuit',kind:'not',x:0,y:0},wire={
  tool:'wireLink',points:[[0,0],[25,0]],links:[{id:'chip',index:0},null],matrix:[1,0,0,1,40,0]
 };
 const strokes=[source,wire],page={strokes};
 assert.deepEqual(queryPageInk(page,[600,0,601,1]),[]);
 const moved=shift(source,750,0);strokes[0]=moved;
 updatePageIndex(page,strokes,strokes,{updated:[{before:source,after:moved,index:0}]});
 assert.deepEqual(queryPageInk(page,[600,0,601,1]),[wire]);
 const local=connectedStroke(wire,new Map([['chip',moved]])).points[0];
 assert.deepEqual(mapPoint(wire.matrix,local),[690,0]);
});
test('wet rendering seals only new real segments and restores stale predictions after a reversal',()=>{
 const real=[],wet=new WetContours(pen('pencil'));
 let earlier;
 for(let i=0;i<2000;i++){
  real.push([i,45,.7,i*5]);
  const edit=wet.update(real);
  assert.ok(edit.sealed.length<=1);
  if(i>15)assert.ok(edit.damage[2]-edit.damage[0]<12);
  if(i===120)earlier=wet.sections.query([110,44,112,46])[0];
 }
 assert.equal(wet.sections.query([110,44,112,46])[0],earlier);
 const count=wet.samples.length;
 const predicted=wet.update(real,[[2014,80,.7,10004]]);
 assert.equal(predicted.sealed.length,0);assert.equal(wet.samples.length,count);
 assert.ok(wet.tail.some(p=>p[0]===2014));
 const rollback=wet.update(real);
 assert.equal(rollback.sealed.length,0);assert.ok(rollback.damage[2]>=2014);
 assert.ok(rollback.damage[0]>1990);assert.ok(wet.tail.every(p=>p[0]<=1999));
 const near=wet.sections.query([60,41,62,49]);
 assert.ok(near.length>0&&near.every(part=>part.length<25));
});
