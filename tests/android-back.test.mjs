import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

// Run the synchronous WebView entry point and its navigation code without booting IndexedDB.
const source=await readFile(new URL('../dist/app.js',import.meta.url),'utf8');
const handler=source.match(/function backAvailable\(\)[\s\S]*?window\.moxuHandleBack=[\s\S]*?\n};/)[0];
const cancelOpen=source.match(/function cancelOpening\(\)\{[\s\S]*?\n\}/)[0];
function screen(changes={}){
 const dialog=Object.assign(new EventTarget(),{open:false,dataset:{}});
 const messages=[],actions=[];
 const state={
  window:{MoxuAndroid:{}},document:{},Event,$:()=>dialog,toast:text=>messages.push(text),
  mode:'library',section:'all',side:false,multi:false,q:'',folder:null,opening:null,
  backing:false,restoringBackup:false,preparingBackup:false,importRunning:false,
  editorAction:action=>actions.push(action),...changes
 };
 runInNewContext(cancelOpen+'\n'+handler,state);
 return {back:state.window.moxuHandleBack,dialog,state,messages,actions};
}

for(const [busy,notice] of [['importRunning',/导入/],['preparingBackup',/备份/],['restoringBackup',/恢复/]]){
 test('root shelf consumes repeated Back and explains '+busy+' until completion',()=>{
  const {back,state,messages}=screen({[busy]:true});
  assert.equal(back(),true);
  assert.equal(back(),true);
  assert.match(messages.at(-1)||'',notice);
  state[busy]=false;
  assert.equal(back(),false);
 });
}

test('Back still requests dismissal of backup progress before guarding the root shelf',()=>{
 const {back,dialog,messages}=screen({preparingBackup:true});
 dialog.open=true;
 dialog.addEventListener('cancel',event=>{if(event.cancelable)dialog.open=false});
 assert.equal(back(),true);
 assert.equal(dialog.open,false);
 assert.deepEqual(messages,[]);
 assert.equal(back(),true);
 assert.match(messages[0],/备份/);
});

test('Back cannot cancel an ongoing restore transaction',()=>{
 const {back,dialog,messages}=screen({restoringBackup:true});
 dialog.open=true;
 dialog.addEventListener('cancel',()=>{dialog.open=false});
 assert.equal(back(),true);
 assert.equal(dialog.open,true);
 assert.match(messages[0]||'',/恢复/);
});

test('Back cancels an outstanding document read before leaving the shelf',()=>{
 const removed=[];
 const {back,state,actions}=screen({opening:{id:'slow',button:{removeAttribute:k=>removed.push(k)}}});
 assert.equal(back(),true);
 assert.equal(state.opening,null);
 assert.deepEqual(removed,['aria-busy']);
 assert.deepEqual(actions,[]);
 assert.equal(back(),false);
});

test('an import on the shelf does not intercept editor or drawer navigation',()=>{
 const editor=screen({mode:'editor',importRunning:true});
 assert.equal(editor.back(),true);
 assert.deepEqual(editor.actions,['systemBack']);
 assert.deepEqual(editor.messages,[]);
 const drawer=screen({side:true,narrowShelf:{matches:true},sideState(){},importRunning:true});
 assert.equal(drawer.back(),true);
 assert.equal(drawer.state.side,false);
 assert.deepEqual(drawer.messages,[]);
});
