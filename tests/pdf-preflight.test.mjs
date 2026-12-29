import test from 'node:test';
import assert from 'node:assert/strict';
import {readBackup,makeBackup} from '../dist/backup.js';
import {externalPdfFixture} from './large-pdf-fixture.mjs';
globalThis.DOMMatrix??=class DOMMatrix{};
const opts={verifyPdfs:true};
const doc=(pdf,source=0)=>({id:'d',type:'pdf',name:'课堂笔记',pdf,pages:[{id:'p',w:420,h:640,source,strokes:[]}]});
const sample=await externalPdfFixture(0);
const data=Buffer.from(await sample.arrayBuffer()).toString('base64');
test('restore preflight rejects a checksummed one-byte original and a truncated PDF before replacement',async()=>{
 for(const b64 of ['YQ==',btoa('%PDF-1.7 broken data')]){
  const file=await makeBackup({items:[doc(b64)]});
  await assert.rejects(readBackup(file),/PDF/);
  await assert.rejects(readBackup(file,opts),/PDF/);
 }
});
test('restore preflight checks real page bounds for main and moved PDF pages, including legacy backups',async()=>{
 for(const format of [undefined,'moxu-1','moxu-2']){
  const input=items=>JSON.stringify({format,items});
  assert.equal((await readBackup(input([doc(data,1)]),opts)).items[0].pages[0].source,1);
  await assert.rejects(readBackup(input([doc(data,2)]),opts),/课堂笔记.*PDF/);
  const other=doc(data,2);other.type='note';delete other.pdf;other.pdfAssets={ref:data};other.pages[0].pdfAsset='ref';
  await assert.rejects(readBackup(input([other]),opts),/PDF/);
 }
});
