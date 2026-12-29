import {test} from 'node:test';
import assert from 'node:assert/strict';
import {access,readFile,readdir} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const dist=new URL('../dist/',import.meta.url);
const startup=await readFile(new URL('startup.js',dist),'utf8');
const shell=await readFile(new URL('../android/src/app/moxu/notebook/MainActivity.kt',import.meta.url),'utf8');
const backExpression=shell.match(/evaluateJavascript\("([^"]*moxuHandleBack[^"]*)"/)[1];

// Keep the real boot sequence, substituting only the module loader and the WebView DOM.
function launch(loadApp){
 const button={},root={innerHTML:'',querySelector:selector=>selector==='button'?button:null};
 const window={MoxuAndroid:{}};
 let reloads=0;
 const context={window,loadApp,location:{reload(){reloads++}},document:{getElementById:id=>id==='app'?root:null}};
 const script=startup.replaceAll('import.meta.url',JSON.stringify(dist.href)).replace("import('./app.js')",'loadApp(window)');
 const ready=runInNewContext('(async()=>{'+script+'})()',context);
 return {root,button,ready,back:()=>runInNewContext(backExpression,context),reloads:()=>reloads};
}

test('failed app import offers a manual retry and allows Android double Back to exit',async()=>{
 const failure=new Error('private diagnostic');
 const page=launch(async()=>{throw failure});
 await assert.rejects(page.ready,error=>error===failure);
 assert.equal(page.back(),false);
 assert.equal(page.back(),false);
 assert.match(page.root.innerHTML,/<button[^>]*>重试<\/button>/);
 assert.doesNotMatch(page.root.innerHTML,/private diagnostic/);
 assert.equal(page.reloads(),0);
 page.button.onclick();
 assert.equal(page.reloads(),1);
});

test('pending startup retains the Android loading guard and successful import owns Back',async()=>{
 let finish;
 const pending=new Promise(resolve=>{finish=resolve});
 const page=launch(async window=>{await pending;window.moxuHandleBack=()=>true});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(page.back(),null);
 assert.equal(page.root.innerHTML,'');
 finish();
 await page.ready;
 assert.equal(page.back(),true);
 assert.equal(page.reloads(),0);
});

test('Android shell entry and static web preview load locally without SW registration or OCR weights',async()=>{
 const html=await readFile(new URL('index.html',dist),'utf8');
 for(const match of html.matchAll(/(?:src|href)="([^"#]+)"/g)){
  const url=new URL(match[1],dist);
  assert.ok(url.href.startsWith(dist.href),match[1]+' is external at startup');
  await access(url);
 }
 assert.ok(html.indexOf('native-diagnostics.js')<html.indexOf('startup.js'));
 for(const retired of ['sw.js','ocr.js','ocr-dialog.js','vendor/ocr/']){
  await assert.rejects(access(new URL(retired,dist)),{code:'ENOENT'});
 }
 for(const js of (await readdir(dist)).filter(p=>p.endsWith('.js'))){
  const source=await readFile(new URL(js,dist),'utf8');
  assert.doesNotMatch(source,/serviceWorker\s*\.\s*register\s*\(/,js);
  for(const m of source.matchAll(/(?:from\s*|import\s*\(\s*)['"](\.\/[^'"]+\.m?js)['"]/g)){
   await access(new URL(m[1],dist));
  }
 }
});
