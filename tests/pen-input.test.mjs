import test from 'node:test';
import assert from 'node:assert/strict';
import {realEvents,predictedPoints,samplePoint,WetSurface} from '../dist/pen-input.js';
import {recognizeShape} from '../dist/shapes.js';

test('coalesced samples retain terminal movement and pressure uses a fixed EMA',()=>{
 const earlier={clientX:3,clientY:5,timeStamp:106},event={clientX:5,clientY:5,timeStamp:110,getCoalescedEvents:()=>[earlier]};
 assert.deepEqual(realEvents(event),[earlier,event]);
 const p=samplePoint(null,[0,0,0.2],100,100);
 const q=samplePoint(p,[3,5,1],106,100);
 assert.deepEqual(p,[0,0,.2,0]);assert.equal(q[2],.48);assert.equal(q[3],6);
 assert.equal(samplePoint(q,[5,5,1],105,100)[3],6);
});
test('predictions use future native samples or a bounded 12 ms fallback without changing real history',()=>{
 const points=[[0,0,.5,0],[8,0,.5,8],[16,0,.5,16]],before=structuredClone(points);
 const convert=e=>[e.clientX,e.clientY,.5];
 const values=predictedPoints({getPredictedEvents:()=>[{timeStamp:1010,clientX:10,clientY:0},{timeStamp:1022,clientX:22,clientY:1}]},points,1000,convert);
 assert.deepEqual(values,[[22,1,.5,22]]);
 assert.deepEqual(predictedPoints({},points,1000,convert),[[22,0,.5,22],[28,0,.5,28]]);
 assert.deepEqual(points,before);
 const reverse=[[0,0,.2,0],[10,0,.2,5],[3,0,.2,10]];
 assert.deepEqual(predictedPoints({},reverse,0,convert),[]);
});
function walk(vertices){
 const p=[];
 for(let j=1;j<vertices.length;j++){
  const a=vertices[j-1],b=vertices[j],steps=j%2?3:42;
  for(let i=0;i<steps;i++)p.push(a.map((v,k)=>v+(b[k]-v)*i/steps));
 }
 return [...p,vertices.at(-1)];
}
test('hold recognition honors open/closed paths, corners, hooks and rotated ellipses',()=>{
 const cases=[
  ['line',[[0,0],[35,50],[70,101]]],
  ['arrow',[[0,0],[105,60],[80,60]]],
  ['rect',[[43,0],[100,0],[100,70],[0,70],[0,0],[43,1]]],
  ['diamond',[[0,70],[38,0],[76,70],[38,140],[1,71]]],
  ['triangleShape',[[3,5],[97,116],[-30,130],[4,6]]]
 ];
 for(const [expected,path] of cases)assert.equal(recognizeShape(walk(path))?.tool,expected);
 assert.equal(recognizeShape(walk([[0,0],[80,50],[35,105],[110,140]])),null);
 const rotated=Array.from({length:241},(_,i)=>{
  const t=i/240*Math.PI*2,c=Math.cos(.69),s=Math.sin(.69),x=88*Math.cos(t),y=36*Math.sin(t);
  return [43+c*x-s*y,65+s*x+c*y];
 });
 const shape=recognizeShape(rotated);assert.equal(shape.tool,'circle');
 const radii=shape.points[1].toSorted((a,b)=>a-b);assert.ok(Math.abs(radii[0]-36)<1&&Math.abs(radii[1]-88)<1);
 assert.ok(Math.abs(shape.matrix[4]-43)<1&&Math.abs(shape.matrix[5]-65)<1);
 assert.equal(recognizeShape([[7,8],[7,8]]),null);
});

test('wet damage restores opaque sealed pixels inside a 12 CSS px margin without retracing crossings',()=>{
 function context(){
  const log=[];return {log,...Object.fromEntries(['save','restore','setTransform','clearRect','beginPath','rect','clip','moveTo','lineTo','closePath','fill','drawImage'].map(k=>[k,(...a)=>log.push([k,...a])]))};
 }
 const visible=context(),cache=context(),buffer={width:0,height:0,getContext:()=>cache};
 const canvas={width:800,height:500,style:{},ownerDocument:{createElement:()=>buffer},getContext:()=>visible};
 const surface=new WetSurface(canvas),tail=[[0,0],[5,1],[8,3]],sealed=[[10,10],[12,10],[12,12]];
 let queries=0;
 const contour={stroke:{tool:'pencil'},bounds:[0,0,96,86],tail,sections:{query:()=>{queries++;return []}}};
 const view={unit:1.5,dx:10.25,dy:5.25,dpr:2};
 surface.paintInk(contour,{revision:1,damage:contour.bounds,sealed:[]},view);
 assert.equal(canvas.style.opacity,'0.68');visible.log.length=0;
 const edit={revision:2,damage:[34,34,42,40],sealed:[sealed]};
 surface.paintInk(contour,edit,view);
 const clip=visible.log.find(v=>v[0]==='rect').slice(1);
 assert.deepEqual(clip,[37,32,61,58]);
 assert.deepEqual(visible.log.find(v=>v[0]==='clearRect').slice(1),clip);
 assert.deepEqual(visible.log.find(v=>v[0]==='drawImage').slice(2),[...clip,...clip]);
 assert.equal(cache.log.filter(v=>v[0]==='fill').length,1);assert.equal(queries,1);
 visible.log.length=0;surface.paintInk(contour,edit,view);assert.equal(visible.log.length,0);
 surface.paintInk(contour,{...edit,revision:3,sealed:[]},view);
 assert.equal(cache.log.filter(v=>v[0]==='fill').length,1);assert.equal(queries,1);
 surface.paintInk(contour,edit,{...view,dx:42});assert.equal(queries,2);
 surface.clear();assert.deepEqual(visible.log.at(-1),['clearRect',18,0,192,159]);
});
