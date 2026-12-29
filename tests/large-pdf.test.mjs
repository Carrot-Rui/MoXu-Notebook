import test from 'node:test';
import assert from 'node:assert/strict';
import {openAsBlob,createWriteStream} from 'node:fs';
import {Writable} from 'node:stream';
import {mkdtemp,open,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeLargeFixture,externalPdfFixture} from './large-pdf-fixture.mjs';
import {attachmentCodec} from '../dist/attachments.js';
import {expandFiles} from '../dist/import.js';
import {pdfWindow,pdfRangeSize,isManagedPdf,localPdfFile,discardPdf,confirmPickedPdf} from '../dist/managed-pdf.js';
import {copyPagesForMove} from '../dist/page-transfer.js';

test('251 MiB PDF opens, restores descriptor, reads final drawing and keeps a linked page after transfer',async t=>{
 const temp=await mkdtemp(join(tmpdir(),'moxu-pdf-')),file=await open(join(temp,'source.pdf'),'w+');
 t.after(async()=>{await file.close();await rm(temp,{recursive:true,force:true})});
 const size=await makeLargeFixture((pos,s)=>file.write(s,pos,'ascii'));
 const source={kind:'native-pdf',storage:'native',name:'large.pdf',fileId:crypto.randomUUID(),size,type:'application/pdf'};
 assert.ok(size>250*1024*1024);
 assert.equal((await expandFiles([source])).entries[0],source);
 const reads=[],old=globalThis.fetch;
 globalThis.DOMMatrix??=class DOMMatrix{};
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(String(url)!=='https://appassets.androidplatform.net/local-pdf/'+source.fileId)return old(url,options);
  const match=/^bytes=(\d+)-(\d+)$/.exec(options.headers.Range);assert.ok(match,'all reads are ranged');
  const begin=Number(match[1]),end=Number(match[2]),length=end-begin+1;assert.ok(length<=pdfRangeSize);
  const bytes=Buffer.alloc(length);assert.equal((await file.read(bytes,0,length,begin)).bytesRead,length);
  reads.push({begin,end,length});
  return new Response(bytes,{status:206,headers:{'Content-Range':'bytes '+begin+'-'+end+'/'+size}});
 });
 const pdf=await import('../dist/pdf.js');
 const doc=await pdf.importPdf(source,null);
 assert.deepEqual(doc.pages.map(p=>[p.w,p.h]),[[400,600],[480,720]]);
 const store=new Map(),codec=attachmentCodec(),pack=codec.pack(),metadata=pack.document(doc);
 pack.write({put:r=>store.set(r.id,structuredClone(r))});pack.committed();
 assert.equal(store.size,1);
 assert.equal(store.get(source.fileId).blob,undefined);
 const restored=await attachmentCodec().hydrate([...store.values()]).document(structuredClone(metadata));
 const fresh=await import('../dist/pdf.js?test-fresh-range');
 const proof=await fresh.withPdf(restored,async pdf=>{
  const page=await pdf.getPage(2),operators=await page.getOperatorList();
  return [pdf.numPages,page.rotate,operators.fnArray.length,(await pdf.getOutline())[0].title];
 });
 assert.deepEqual(proof,[2,90,2,'Final page']);
 assert.ok(reads.some(r=>r.end===size-1));
 assert.ok(reads.reduce((n,r)=>n+r.length,0)<2*1024*1024);
 const moved=copyPagesForMove(restored,[restored.pages[1]],{pages:[],pdfAssets:{}});
 assert.ok(isManagedPdf(moved.pdfAssets[moved.pages[0].pdfAsset]));
 assert.equal(moved.pages[0].source,1);
});
test('picker files are promoted after PDF parsing, before a notebook can reference them',async t=>{
 const original=globalThis.MoxuAndroid,events=[];
 t.after(()=>{if(original===undefined)delete globalThis.MoxuAndroid;else globalThis.MoxuAndroid=original});
 globalThis.DOMMatrix??=class DOMMatrix{};
 const {importPdf}=await import('../dist/pdf.js'),file=await externalPdfFixture(0);
 const pick=()=>({kind:'native-pdf',fileId:crypto.randomUUID(),type:file.type,name:file.name,size:file.size,pendingImport:true});
 let failure='';
 globalThis.MoxuAndroid={
  confirmPickedPdf(id){events.push(['confirm',id]);return failure},
  discardPdfImport(id){events.push(['discard',id]);return true}
 };
 t.mock.method(globalThis,'fetch',async(url,{headers})=>{
  const [,first,last]=/^bytes=(\d+)-(\d+)$/.exec(headers.Range).map(Number);
  events.push(['read',String(url).split('/').at(-1)]);
  return new Response(file.slice(first,last+1),{status:206,headers:{'Content-Range':'bytes '+first+'-'+last+'/'+file.size}});
 });
 const first=pick(),opts={picked:true,onSource:item=>events.push(['track',item.fileId])};
 const doc=await importPdf(first,null,opts);
 assert.equal(doc.pages.length,2);
 assert.deepEqual(events[0],['read',first.fileId]);
 assert.equal(doc.pdf.pendingImport,true);
 assert.equal(events.filter(([type])=>type==='confirm').length,0);
 confirmPickedPdf(doc.pdf);confirmPickedPdf(doc.pdf);
 assert.deepEqual(events.slice(-2),[['track',first.fileId],['confirm',first.fileId]]);
 assert.ok(!('pendingImport' in doc.pdf));
 failure='本机空间不足';const second=pick();
 const rejected=await importPdf(second,null,opts);
 assert.throws(()=>confirmPickedPdf(rejected.pdf),/空间不足/);
 await discardPdf(rejected.pdf);
 assert.deepEqual(events.slice(-2),[['confirm',second.fileId],['discard',second.fileId]]);
 delete globalThis.MoxuAndroid.confirmPickedPdf;
 const third=pick();
 const unsupported=await importPdf(third,null,opts);
 assert.throws(()=>confirmPickedPdf(unsupported.pdf),/确认 PDF 副本/);
 await discardPdf(unsupported.pdf);
 assert.deepEqual(events.at(-1),['discard',third.fileId]);
});
test('native range checks reject stale grants, ignored ranges and truncated bodies',async t=>{
 const source={kind:'native-pdf',fileId:crypto.randomUUID(),size:100,type:'application/pdf'};
 const fetch=t.mock.method(globalThis,'fetch');
 for(const [response,error] of [
  [new Response(null,{status:410}),/重新选择/],
  [new Response('full response',{status:200}),/分片读取失败/],
  [new Response('short',{status:206,headers:{'Content-Range':'bytes 0-9/100'}}),/分片不完整/]
 ]){
  fetch.mock.mockImplementation(async()=>response);await assert.rejects(()=>pdfWindow(source,0,10),error);
 }
 await assert.rejects(()=>pdfWindow(source,-1,10),/范围无效/);
});

test('browser OPFS adapter saves a 251 MiB file, reopens its final page and reports a removed source',async t=>{
 const temp=await mkdtemp(join(tmpdir(),'moxu-opfs-')),src=join(temp,'source.pdf');
 t.after(()=>rm(temp,{recursive:true,force:true}));
 const file=await open(src,'w');
 try{await makeLargeFixture((pos,s)=>file.write(s,pos,'ascii'))}finally{await file.close()}
 const root={
  getDirectoryHandle:async()=>root,
  getFileHandle:async id=>({
   createWritable:async()=>Writable.toWeb(createWriteStream(join(temp,id))),
   getFile:async()=>openAsBlob(join(temp,id),{type:'application/pdf'})
  }),
  removeEntry:id=>rm(join(temp,id))
 };
 const initial=Object.getOwnPropertyDescriptor(navigator,'storage');
 Object.defineProperty(navigator,'storage',{configurable:true,value:{getDirectory:async()=>root}});
 t.after(()=>{if(initial)Object.defineProperty(navigator,'storage',initial);else delete navigator.storage});
 globalThis.DOMMatrix??=class DOMMatrix{};
 const source=await openAsBlob(src,{type:'application/pdf'});source.name='large.pdf';
 const doc=await (await import('../dist/pdf.js')).importPdf(source,null);
 assert.equal(doc.pdf.kind,'opfs-pdf');assert.equal((await localPdfFile(doc.pdf)).size,source.size);
 const codec=attachmentCodec(),pack=codec.pack(),meta=pack.document(doc),rows=[];
 pack.write({put:r=>rows.push(r)});pack.committed();assert.equal(rows.length,1);assert.equal(rows[0].blob,undefined);
 const reloaded=await attachmentCodec().hydrate(rows).document(structuredClone(meta));
 const renderer=await import('../dist/pdf.js?opfs-reopen');
 assert.deepEqual(await renderer.withPdf(reloaded,async pdf=>[(await pdf.getPage(2)).rotate,(await pdf.getOutline())[0].title]),[90,'Final page']);
 await discardPdf(reloaded.pdf);await assert.rejects(localPdfFile(reloaded.pdf),/重新导入/);
});
