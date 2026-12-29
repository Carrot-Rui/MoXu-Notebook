import test from 'node:test';
import assert from 'node:assert/strict';
import {finishAndroidExport} from '../dist/android-export.js';

test('Android file saves acknowledge exactly their own provider result',async()=>{
 const old=globalThis.window;
 const win=new EventTarget();
 globalThis.window=win;
 const event=detail=>win.dispatchEvent(Object.assign(new Event('moxu-export-result'),{detail}));
 try{
  let token;
  const bridge={finishExportConfirmed(name,mime,id){assert.equal(name,'test.pdf');token=id;return true},cancelExport(){}};
  let done=false;
  const result=finishAndroidExport(bridge,'test.pdf','application/pdf').then(()=>{done=true});
  event({requestId:'other',ok:true});await Promise.resolve();assert.equal(done,false);
  event({requestId:token,ok:true});await result;assert.equal(done,true);
  const canceled=finishAndroidExport(bridge,'test.pdf','application/pdf');
  event({requestId:token,ok:false,canceled:true});await assert.rejects(canceled,{name:'AbortError'});
  const failed=finishAndroidExport(bridge,'test.pdf','application/pdf');
  event({requestId:token,ok:false,error:'空间不足'});await assert.rejects(failed,/空间不足/);
  let count=0;
  await assert.rejects(finishAndroidExport({finishExportConfirmed:()=>false,cancelExport(){count++}},'x','text/plain'));
  assert.equal(count,1);
 }finally{if(old===undefined)delete globalThis.window;else globalThis.window=old}
});

test('a lost result event is recoverable from native state and a stale request times out',async()=>{
 const old=globalThis.window;globalThis.window=new EventTarget();
 let token,cleared;
 const bridge={finishExportConfirmed(name,mime,id){token=id;return true},cancelExport(){},
  exportState:()=>JSON.stringify({phase:'finished',requestId:token,ok:true}),acknowledgeExport:id=>{cleared=id}};
 try{
  const pending=finishAndroidExport(bridge,'x','text/plain',{pollMs:5,timeoutMs:75});
  await Promise.race([pending,new Promise((_,reject)=>setTimeout(()=>reject(Error('lost native result')),150))]);
  assert.equal(cleared,token);
  bridge.exportState=()=>JSON.stringify({requestId:'other',phase:'finished',ok:true});
  await assert.rejects(finishAndroidExport(bridge,'x','text/plain',{pollMs:5,timeoutMs:30}),/未收到|等待超时/);
 }finally{if(old===undefined)delete globalThis.window;else globalThis.window=old}
});
