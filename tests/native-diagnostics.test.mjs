import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const code=fs.readFileSync(new URL('../dist/native-diagnostics.js',import.meta.url),'utf8');
test('early JS diagnostics strip credentials, URL parameters, foreign frames and freeform content',()=>{
 const calls=[],events={},base='https://appassets.androidplatform.net';
 const window={location:new URL(base+'/assets/web/index.html'),MoxuPrivacy:{noteJsError:(...a)=>calls.push(a)},addEventListener:(key,fn)=>events[key]=fn};
 vm.runInNewContext(code,{window,URL,Error});
 const error=new Error('SECRET_NOTE_TEXT');error.stack='Error: SECRET_NOTE_TEXT\n at save ('+base+'/assets/web/editor.js?token=SECRET:17:28)\n at https://other.example/a.js:1:2';
 events.error({error,filename:base+'/assets/web/editor.js?access=SECRET',lineno:17,colno:28});
 events.unhandledrejection({reason:error});events.unhandledrejection({reason:'PASSWORD'});
 assert.deepEqual(calls,[['error','editor.js@17:28'],['rejection','editor.js@17:28'],['rejection','']]);
});
