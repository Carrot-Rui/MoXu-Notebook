import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {openWindowedPdf,saveWindowedPdf,attachWindowedOriginal} from '../dist/pdf-windowed.js';
const lib=createRequire(import.meta.url)('../dist/vendor/pdf-lib.min.js');
const key=lib.PDFName.of('LargeResource');
for(const useObjectStreams of [false,true]){
 test('referenced large streams survive copying, including xref streams='+useObjectStreams,async()=>{
  const src=await lib.PDFDocument.create(),page=src.addPage([220,310]),ctx=src.context;
  const bytes=new Uint8Array(26*1024*1024+13);
  for(let i=0;i<bytes.length;i+=131071)bytes[i]=1+(i%254);
  bytes[bytes.length-1]=0xff;
  page.node.set(key,ctx.register(ctx.stream(bytes)));
  page.drawText('vector content');
  const input=new Blob([await src.save({useObjectStreams})]);
  const opened=await openWindowedPdf(lib,input);
  const doc=await lib.PDFDocument.create();
  const [copy]=await doc.copyPages(opened,[0]);doc.addPage(copy);
  const background=await saveWindowedPdf(lib,doc);
  await attachWindowedOriginal(lib,doc,background,'source.pdf');
  const out=await saveWindowedPdf(lib,doc);
  assert.ok(out.size>52*1024*1024);
  const check=await lib.PDFDocument.load(await out.arrayBuffer());
  assert.deepEqual(check.getPage(0).node.lookup(key).getContents(),bytes);
  const original=check.context.enumerateIndirectObjects().map(([,v])=>v).find(v=>v instanceof lib.PDFRawStream&&v.dict.get(lib.PDFName.of('Type'))===lib.PDFName.of('EmbeddedFile'));
  assert.equal(original.getContentsSize(),background.size);
  const editable=await lib.PDFDocument.load(original.getContents());
  assert.deepEqual(editable.getPage(0).node.lookup(key).getContents(),bytes);
 });
}

test('a large stream can refer to a later length object without retaining all preceding blocks',async()=>{
 const dataSize=20*1024*1024+13,offsets=[],parts=[];
 let size=0;
 const append=data=>{parts.push(data);size+=typeof data==='string'?data.length:data.size};
 const object=(i,body)=>{offsets[i]=size;append(i+' 0 obj\n'+body+'\nendobj\n')};
 append('%PDF-1.7\n');
 object(1,'<< /Type /Catalog /Pages 2 0 R >>');
 object(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
 object(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /LargeResource 4 0 R >>');
 offsets[4]=size;append('4 0 obj\n<< /Length 5 0 R >>\nstream\n');
 const decoy='unrelated\nendstream\nendobj\n';
 append(decoy);append(new Blob([new Uint8Array(dataSize-decoy.length-4)]));append('tail');
 append('\nendstream\nendobj\n');object(5,String(dataSize));
 const start=size;append('xref\n0 6\n0000000000 65535 f \n');
 for(const at of offsets.slice(1))append(String(at).padStart(10,'0')+' 00000 n \n');
 append('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF');
 const input=new Blob(parts),slice=input.slice.bind(input);
 let read=0;input.slice=(a,b)=>{read+=b-a;return slice(a,b)};
 const src=await openWindowedPdf(lib,input);
 const target=await lib.PDFDocument.create();
 const [page]=await target.copyPages(src,[0]);target.addPage(page);
 const saved=await saveWindowedPdf(lib,target);
 assert.ok(read<input.size*2,'unbounded repeated scanning');
 const check=await lib.PDFDocument.load(await saved.arrayBuffer());
 const bytes=check.getPage(0).node.lookup(key).getContents();
 assert.equal(bytes.length,dataSize);assert.equal(new TextDecoder().decode(bytes.slice(-4)),'tail');
});
