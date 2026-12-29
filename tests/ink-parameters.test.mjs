import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parameterPosition,swallowContact} from '../dist/ink-parameters.js';

const anchor=(x,y,w=36,h=40)=>({left:x,top:y,width:w,bottom:y+h});
const panel={width:286,height:296};

test('a blocked palm survives a separate pen stroke but does not block other clicks on the same control',()=>{
 const previous=globalThis.window,host=globalThis.window=new EventTarget();
 const send=(type,pointerType,pointerId)=>{
  const event=Object.assign(new Event(type,{cancelable:true}),{pointerId,pointerType});
  host.dispatchEvent(event);return event;
 };
 try{
  swallowContact(send('pointerdown','touch',5));
  assert.equal(send('pointerdown','pen',9).defaultPrevented,false);
  assert.equal(send('pointerup','pen',9).defaultPrevented,false);
  assert.equal(send('click','pen',9).defaultPrevented,false);
  assert.equal(send('click','',-1).defaultPrevented,false);
  assert.equal(send('click','mouse',1).defaultPrevented,false);
  assert.equal(send('pointerup','touch',5).defaultPrevented,true);
  assert.equal(send('click','touch',5).defaultPrevented,true);
  assert.equal(send('click','touch',6).defaultPrevented,false);
 }finally{
  send('pointercancel','touch',5);
  if(previous===undefined)delete globalThis.window;else globalThis.window=previous;
 }
});

test('a pen panel centers under the toolbar and flips above bottom-edge tools',()=>{
 const viewport={left:0,top:0,width:900,height:620};
 assert.deepEqual(parameterPosition(anchor(400,20),panel,viewport),{left:275,top:68});
 assert.deepEqual(parameterPosition(anchor(400,530),panel,viewport),{left:275,top:226});
});
test('panel position stays on a narrow, zoomed screen and clamps near split-pane edges',()=>{
 const viewport={left:58,top:70,width:249,height:264};
 assert.deepEqual(parameterPosition(anchor(278,110),panel,viewport),{left:66,top:78});
 const split={left:0,top:0,width:780,height:590};
 assert.deepEqual(parameterPosition(anchor(754,26),panel,split),{left:486,top:74});
});
