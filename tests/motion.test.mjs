import {test} from 'node:test';
import assert from 'node:assert/strict';
import {animateIn,enterSurface,exitSurface,enterMenuLevel,modal,close} from '../dist/ui.js';

test('reversing a closing popup cannot run stale removal, and input cancels page transforms',async t=>{
 const doc=new EventTarget();doc.getElementById=()=>null;
 const pref=new EventTarget();pref.matches=false;
 t.mock.method(globalThis,'setTimeout',()=>0);
 for(const [key,value] of Object.entries({document:doc,matchMedia:()=>pref,getComputedStyle:()=>({opacity:'.5',transform:'none'})})){
  Object.defineProperty(globalThis,key,{value,configurable:true});
  t.after(()=>delete globalThis[key]);
 }
 const attrs=new Map(),runs=[];
 const el={dataset:{},inert:false,isConnected:true,getAttribute:k=>attrs.get(k)??null,
  setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),
  animate(frames,opts){const run={frames,opts,cancel(){}};runs.push(run);return run}};
 let removed=0;
 const first=enterSurface(el);assert.equal(runs.at(-1).opts.duration,180);
 const exit=exitSurface(el,()=>removed++);assert.equal(el.inert,true);
 const stale=runs.at(-1).onfinish;
 assert.equal(runs.at(-1).opts.duration,140);
 const reopened=enterSurface(el);stale();
 assert.equal(await first,false);assert.equal(await exit,false);assert.equal(removed,0);assert.equal(el.inert,false);
 runs.at(-1).onfinish();assert.equal(await reopened,true);assert.equal(el.dataset.motionState,undefined);
 const entering=animateIn(el);assert.equal(runs.at(-1).opts.duration,240);
 // A frame captured while opening must not change the canvas coordinate system.
 assert.ok(runs.at(-1).frames.every(f=>!f.transform||f.transform==='none'));
 doc.dispatchEvent(new Event('pointerdown'));
 assert.equal(await entering,true);assert.equal(el.dataset.motionState,undefined);
 const final=exitSurface(el,()=>removed++);
 assert.equal(exitSurface(el,()=>removed++),final);
 runs.at(-1).onfinish();assert.equal(await final,true);assert.equal(removed,1);
 pref.matches=true;
 const count=runs.length;
 await enterMenuLevel(el,-1);await enterSurface(el);await exitSurface(el,()=>removed++);
 assert.equal(removed,2);assert.equal(runs.length,count);
});

test('native dialog defers closing, honors cancel veto and accepts an immediate replacement',async t=>{
 class Target extends EventTarget {
  dataset={};inert=false;isConnected=true;attrs=new Map();runs=[];
  getAttribute(k){return this.attrs.get(k)??null}
  setAttribute(k,v){this.attrs.set(k,v)}
  removeAttribute(k){this.attrs.delete(k)}
  animate(){const a={cancel(){}};this.runs.push(a);return a}
 }
 class Dialog extends Target {
  open=false;nativeCloses=0;
  set innerHTML(html){this.markup=html;this.body=new Target()}
  querySelector(){return this.body}
  contains(el){return el===this||el===this.body}
  showModal(){this.open=true}
  close(){this.open=false;this.nativeCloses++;this.dispatchEvent(new Event('close'))}
  getBoundingClientRect(){return {left:20,top:20,right:120,bottom:120}}
 }
 const dlg=new Dialog(),doc=new EventTarget();
 doc.getElementById=doc.querySelector=()=>dlg;
 const media=new EventTarget();media.matches=false;
 for(const [k,v] of Object.entries({document:doc,matchMedia:()=>media,getComputedStyle:()=>({opacity:1,transform:'none'})})){
  Object.defineProperty(globalThis,k,{value:v,configurable:true});t.after(()=>delete globalThis[k]);
 }
 modal('一','A');const veto=e=>e.preventDefault();dlg.addEventListener('cancel',veto);
 dlg.dispatchEvent(new Event('cancel',{cancelable:true}));
 assert.equal(dlg.open,true);assert.equal(dlg.inert,false);
 dlg.removeEventListener('cancel',veto);
 dlg.dispatchEvent(new Event('cancel',{cancelable:true}));
 const oldFinish=dlg.runs.at(-1).onfinish;
 assert.equal(dlg.inert,true);assert.equal(dlg.open,true);
 modal('二','B');oldFinish();assert.equal(dlg.inert,false);assert.equal(dlg.open,true);assert.equal(dlg.nativeCloses,0);
 const outside=type=>Object.assign(new Event(type),{button:0,clientX:5,clientY:5});
 dlg.dispatchEvent(outside('pointerdown'));dlg.dispatchEvent(outside('click'));
 assert.equal(dlg.dataset.motionState,'closing');const done=close();dlg.runs.at(-1).onfinish();
 assert.equal(await done,true);assert.equal(dlg.open,false);assert.equal(dlg.nativeCloses,1);
 modal('三','C');
 dlg.addEventListener('moxu-dismiss',()=>modal('四','D'),{once:true});
 assert.equal(await close(),false);assert.equal(dlg.open,true);assert.ok(dlg.markup.includes('四'));
 media.matches=true;await close();assert.equal(dlg.open,false);
});
