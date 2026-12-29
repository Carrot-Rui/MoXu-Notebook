import test from 'node:test';
import assert from 'node:assert/strict';
import {samplePoint,predictedPoints,detectPen,setPenOnlyPreference,palmContact,fingerNavigates,penPriorityMs,maskAt} from '../dist/pen-input.js';
import {inkBounds,inkOutline} from '../dist/ink-path.js';

test('first contact locks once and an explicit choice survives subsequent pens and restored preferences',()=>{
 const prefs={finger:true,penOnly:false};
 assert.equal(detectPen(prefs),true);assert.equal(detectPen(prefs),false);
 assert.deepEqual(prefs,{finger:false,penOnly:true,penInputConfigured:true});
 assert.ok(setPenOnlyPreference(prefs,false));
 const saved=structuredClone(prefs);assert.equal(detectPen(saved),false);
 assert.ok(fingerNavigates(saved,2999,penPriorityMs));assert.equal(fingerNavigates(saved,3000,penPriorityMs),false);
 assert.ok(!palmContact({pointerType:'touch',width:20,height:20}));
 for(const [width,height] of [[21,1],[1,21]])assert.ok(palmContact({pointerType:'touch',width,height}));
 assert.ok(!palmContact({pointerType:'pen',width:33,height:33}));
});

test('near-zero noise is attenuated and stylus tilt survives native and fallback prediction',()=>{
 const pen={pointerType:'pen',tiltX:-67,tiltY:35};
 const p=samplePoint(null,[2,3,.001],20,20,pen),threshold=samplePoint(null,[2,3,.03],20,20,pen);
 assert.ok(p[2]>=0&&p[2]<.00001);assert.equal(threshold[2],.03);assert.deepEqual(p.slice(3),[0,-67,35]);
 const real=[p,samplePoint(p,[10,3,.7],28,20,pen)];
 const predictions=predictedPoints({},real,20,e=>e);assert.deepEqual(predictions.at(-1).slice(4),[-67,35]);
 const next={...pen,tiltX:41,clientX:12,clientY:3,timeStamp:31};
 assert.deepEqual(predictedPoints({getPredictedEvents:()=>[next]},real,20,e=>[e.clientX,e.clientY,.7])[0].slice(4),[41,35]);
});

test('pencil tilt widens the visible flank, with axis-sensitive contact and indexed bounds',()=>{
 const pen=tilt=>({tool:'pencil',w:10,points:Array.from({length:20},(_,i)=>[i*5,0,.8,i*6,...tilt])});
 const radius=s=>Math.max(...inkOutline(s).vertices.map(p=>Math.abs(p[1])));
 const legacy=pen([]),upright=pen([0,0]),longitudinal=pen([70,0]),side=pen([0,-70]);
 assert.equal(radius(legacy),radius(upright));assert.ok(radius(side)>radius(longitudinal));assert.ok(radius(longitudinal)>radius(legacy)*1.5);
 const [,top,,bottom]=inkBounds(side);assert.ok(top<=-radius(side)&&bottom>=radius(side));
 const quiet=pen([0,70]);quiet.points.forEach(p=>p[2]=.00001);assert.ok(radius(quiet)<.001);
});

test('mask hit testing respects transforms, visibility, true footprint and layer stacking',()=>{
 const lower={id:'lower',tool:'mask',x:0,y:0,width:40,height:40},upper={...lower,id:'upper',layer:'layer-extra',matrix:[0,1,-1,0,40,0]};
 const page={customLayers:[{id:'layer-extra'}],layerOrder:['layer-extra','masks']};
 assert.equal(maskAt(page,[20,20],[lower,upper]),lower);page.layers={masks:{visible:false}};
 assert.equal(maskAt(page,[20,20],[lower,upper]),upper);
 const skewed={...upper,matrix:[1,1,0,1,0,0]};
 assert.equal(maskAt(page,[39,1],[skewed]),null);
 assert.equal(maskAt(page,[15,20],[skewed]),skewed);assert.equal(maskAt(page,[15,20],[{...skewed,deleted:true}]),null);
});
