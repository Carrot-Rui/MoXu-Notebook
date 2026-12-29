import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeBackup,readBackup,saveAndroidBackup} from '../dist/backup.js';
import {BackupDigest} from '../dist/backup-digest.js';
import {state} from '../dist/data.js';

const sha=value=>createHash('sha256').update(value).digest('hex');
const page={id:'p1',w:595,h:842,type:'pdf',source:0,strokes:[]};
// These byte codec fixtures intentionally contain arbitrary octets rather
// than PDF documents. Actual document acceptance is tested in pdf-preflight.
const inspectBytes=file=>readBackup(file,{verifyPdfs:false});
const rawPdf=Buffer.from('%PDF-1.4\n% synthetic binary test \x00\x80\xff\n','latin1');
const pdf=rawPdf.toString('base64');
const example=()=>({items:[{id:'book',parent:null,type:'pdf',name:'信号 📘 "笔记"\\n',pdf,pdfAssets:{copy:pdf},pages:[page]}]});
const v3=(payload,app)=>app?{format:'moxu-3',payload,checksum:sha(payload)}:{checksum:sha(payload),format:'moxu-3',payload};
const file=record=>new Blob([JSON.stringify(record)]);

test('incremental SHA-256 matches an independent implementation at block, padding and UTF-16 boundaries',()=>{
 for(const length of [0,1,55,56,63,64,65,128,65537]){
  const text='a'.repeat(length)+'\n😀最后\ud800',hash=new BackupDigest();
  for(let i=0;i<text.length;i+=7)hash.text(text.slice(i,i+7));
  assert.equal(hash.finish(),sha(text));
 }
});
test('v1, v2, unwrapped backups and both v3 envelope orders retain PDF bytes and reuse identical attachments',async()=>{
 const record=example(),text=JSON.stringify(record);
 for(const variant of [record,{...record,format:'moxu-1'},{...record,format:'moxu-2'},v3(text,false),v3(text,true)]){
  const {items:[book]}=await inspectBytes(file(variant));
  assert.deepEqual(Buffer.from(await book.pdf.arrayBuffer()),rawPdf);
  assert.equal(book.pdf,book.pdfAssets.copy);
  assert.equal(book.name,record.items[0].name);
 }
});
test('JSON escape sequences, UTF-8 characters and PDF quartets spanning file slices',async()=>{
 const name='😀中文\u0000\n\t"\\/\ud800';
 const bytes=Buffer.alloc(260000,0xff);bytes[12345]=12;
 for(let shift=0;shift<12;shift++){
  const record=example();record.items[0].name=name;record.items[0].pdf=bytes.toString('base64');
  const payload=JSON.stringify(record).replaceAll('中文','\\u4e2d\\u6587');
  const json=JSON.stringify(v3(payload,true)),at=json.indexOf('😀');
  const text=' '.repeat(192*1024-at-6+shift)+json;
  const {items:[book]}=await inspectBytes(new Blob([text]));
  assert.equal(book.name,name);assert.deepEqual(Buffer.from(await book.pdf.arrayBuffer()),bytes);
 }
});
test('tampering, truncated/invalid JSON, invalid base64 and broken folder links are rejected before import',async()=>{
 const payload=JSON.stringify(example()),record=example();
 for(const text of [JSON.stringify({...v3(payload,false),checksum:'0'.repeat(64)}),JSON.stringify(v3(payload,true)).slice(0,-1),
  '{"items":[,]}','{"items":[],}','{"items":[]}x','{"items":[] true}', '{"format":"moxu-3","checksum":"x","payload":[]}',
  JSON.stringify({...record,items:[{...record.items[0],pdf:'YQ==AAAA'}]}),
  JSON.stringify({...record,items:[{...record.items[0],parent:'missing'}]})])await assert.rejects(()=>readBackup(new Blob([text])));
 assert.equal(state.items.length,0);
});
test('cancel stops at the next file slice without changing live notes',async()=>{
 const controller=new AbortController(),name='x'.repeat(500000),before=state.items;
 let count=0;
 await assert.rejects(()=>readBackup(file({items:[{id:'x',type:'folder',name}]}),{
  signal:controller.signal,onProgress(){count++;controller.abort()}
 }),{name:'AbortError'});
 assert.equal(count,1);assert.equal(state.items,before);
});
test('Android backup reports encoded payload size and cancels staging before the file picker',async()=>{
 const old=state.items,controller=new AbortController();
 let released=0,finished=0;
 const progress=[],chunks=[];
 const bridge={beginBackup:()=>true,writeBackupText(text){chunks.push(text);return true},
  finishExport(){finished++;return true},cancelExport(){released++}};
 try{
  state.items=[{type:'folder',id:'reading',name:'资料📘'.repeat(22000)}];
  await assert.rejects(saveAndroidBackup(bridge,'test.json',{
   signal:controller.signal,onProgress:bytes=>{progress.push(bytes);controller.abort()}
  }),{name:'AbortError'});
  assert.equal(chunks.length,1);assert.deepEqual(progress,[Buffer.byteLength(chunks[0])]);
  assert.equal(finished,0);assert.equal(released,1);
  await assert.rejects(saveAndroidBackup(bridge,'test.json',{signal:controller.signal}),{name:'AbortError'});
  assert.equal(released,1);
  chunks.length=0;progress.length=0;let ready=false;
  await saveAndroidBackup(bridge,'retry.json',{onProgress:bytes=>progress.push(bytes),onReady:()=>{ready=true}});
  assert.ok(ready&&progress.length>1);assert.equal(finished,1);
  assert.equal(progress.at(-1),Buffer.byteLength(chunks.join('')));
 }finally{state.items=old}
});
for(const target of ['Android','mirror'])test(target+' processes queued cancellation during an attachment-free backup',async()=>{
 const old=state.items,controller=new AbortController();
 let timer,ready=false,picker=false,released=0,processed=0;
 const options={signal:controller.signal,onReady(){ready=true},onProgress(bytes){
  // A real click runs in a later task, outside the progress callback.
  if(!processed)timer=setTimeout(()=>controller.abort(),0);
  processed=bytes;
 }};
 const bridge={beginBackup:()=>true,writeBackupText:()=>true,
  finishExport(){picker=true;return true},cancelExport(){released++}};
 try{
  const points=Array.from({length:20},(_,i)=>[i,i*2,0.5]);
  const strokes=Array.from({length:10000},(_,i)=>({id:String(i),type:'pen',points}));
  state.items=[{id:'book',type:'note',name:'Ink',pages:[{id:'p',w:595,h:842,strokes}]}];
  const result=target==='Android'?saveAndroidBackup(bridge,'ink.json',options):makeBackup(undefined,options);
  await assert.rejects(result,{name:'AbortError'});
  assert.ok(processed>0&&processed<Buffer.byteLength(JSON.stringify(state.items)));
  assert.equal(ready,false);assert.equal(picker,false);assert.equal(released,target==='Android'?1:0);
 }finally{clearTimeout(timer);state.items=old}
});
test('browser and Android writers export the same v3 payload, including split images and PDF data',async()=>{
 const original=globalThis.FileReader,old=state.items,record=example();
 globalThis.FileReader=class {
  async readAsDataURL(blob){this.result='data:application/pdf;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onload()}
 };
 const bytes=Buffer.alloc(196608+2,202);
 state.items=[{...record.items[0],pdf:new Blob([bytes]),name:'a'.repeat(65535)+'📘',remarks:'"\\'.repeat(70000)}];
 try{
  const web=JSON.parse(await (await makeBackup()).text()),chunks=[];
  let canceled=0;
  const bridge={beginBackup:()=>true,writeBackupText(text){assert(text.length<=65536);chunks.push(text);return true},finishExport:()=>true,cancelExport(){canceled++}};
  await saveAndroidBackup(bridge,'example.json');
  assert.equal(web.payload,chunks.join(''));assert.equal(web.checksum,sha(web.payload));
  const previousReader=JSON.parse(web.payload);
  assert.deepEqual(Buffer.from(previousReader.items[0].pdf,'base64'),bytes);
  assert.equal(previousReader.items[0].name,state.items[0].name);
  assert.deepEqual(Buffer.from(await (await inspectBytes(file(web))).items[0].pdf.arrayBuffer()),bytes);
  await assert.rejects(()=>saveAndroidBackup({...bridge,writeBackupText:()=>false},'x'));
  assert.equal(canceled,2);
 }finally{state.items=old;globalThis.FileReader=original}
});
