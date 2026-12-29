import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeBackup,readBackup} from '../dist/backup.js';
import {attachmentCodec} from '../dist/attachments.js';
import {parseBackup,validateBackup} from '../dist/data.js';

import {externalPdfFixture} from './large-pdf-fixture.mjs';
globalThis.DOMMatrix??=class DOMMatrix{};
const sample=Buffer.from(await (await externalPdfFixture(0)).arrayBuffer()).toString('base64');

const page={id:'p',w:595,h:842,strokes:[{tool:'pen',points:[[1,2,.3],[3,4,.8]]}]};
const note={id:'n',type:'note',name:'Note',pages:[page]};
const folder={id:'f',type:'folder',name:'Folder'};
const missing={asset:'not-in-backup'};
const ref={kind:'native-pdf',fileId:'12345678-1234-1234-1234-123456789012',size:19,type:'application/pdf'};
const pdfDoc={...note,type:'pdf',pages:[{...page,source:0}],pdf:ref};
const snapshot=doc=>({items:[doc]});
const json=doc=>JSON.stringify(snapshot(doc));

test('full backups reject dangling storage references before they can break library startup',async()=>{
 for(const doc of [{...note,coverImage:missing},{...note,thumb:missing},{...note,pdf:missing},
  {...folder,thumb:missing},{...folder,pdfAssets:{a:missing}},{...folder,pageIds:['lost']},
  {...folder,pages:[page]}]){
  await assert.rejects(readBackup(json(doc)),undefined,JSON.stringify(doc));
  await assert.rejects(readBackup(await makeBackup(snapshot(doc))),undefined,JSON.stringify(doc));
 }
});

test('portable readers require embedded PDF bytes for both main and secondary sources',async()=>{
 for(const kind of ['native-pdf','opfs-pdf']){
  const source={...ref,kind};
  for(const doc of [{...pdfDoc,pdf:source},{...note,pdfAssets:{secondary:source},pages:[{...page,source:0,pdfAsset:'secondary'}]}]){
   await assert.rejects(readBackup(json(doc)),/PDF/);
   assert.throws(()=>parseBackup(json(doc)),/PDF/);
   // Already hydrated delta records can still refer to managed local files.
   assert.equal(validateBackup(snapshot(doc)).items[0].id,doc.id);
  }
 }
 const baseline=await makeBackup(snapshot({...pdfDoc,pdfAssets:{alias:ref}}),{keepNativePdfs:true});
 await assert.rejects(readBackup(baseline),/PDF/);
 const {items:[restored]}=await readBackup(baseline,{allowManagedPdfs:true,verifyPdfs:false});
 assert.equal(restored.pdf.fileId,ref.fileId);
 assert.equal(restored.pdfAssets.alias.fileId,ref.fileId);
});

test('legacy inline images and shared PDF bytes survive portable restore with ink intact',async()=>{
 const image='data:image/png;base64,QQ==',pdf=sample;
 const doc={...pdfDoc,parent:folder.id,coverImage:image,thumb:image,pdf,pdfAssets:{alias:pdf}};
 for(const format of [undefined,'moxu-1','moxu-2']){
  const items=[doc,{...folder,pages:[],pageIds:[]}];
  const {items:[book,dir]}=await readBackup(JSON.stringify({format,items}));
  assert.equal(book.parent,dir.id);assert.ok(!dir.pages&&!dir.pageIds);
  assert.equal(book.coverImage,image);assert.equal(book.thumb,image);
  assert.equal(book.pdf,book.pdfAssets.alias);
  assert.deepEqual(book.pages[0].strokes,page.strokes);
 }
});

test('a recording shared by four pages is stored once after full restore, separately per MIME type',async()=>{
 const mimeType='audio/webm;codecs=opus',data='recording bytes';
 const clip={audioId:'clip',startTime:1,durationMs:10,mimeType,blob:btoa(data)};
 const pages=Array.from({length:4},(_,i)=>({...page,id:'p'+i,recordings:[clip]}));
 const other={...clip,audioId:'other',mimeType:'audio/ogg'};
 const {items:[book]}=await readBackup(await makeBackup(snapshot({...note,pages:[...pages,{...page,recordings:[other]}]})));
 const recording=p=>p.recordings[0].blob;
 const shared=recording(book.pages[0]),distinct=recording(book.pages[4]);
 assert.equal(await shared.text(),data);assert.equal(shared.type,mimeType);
 assert.equal(distinct.type,other.mimeType);assert.notEqual(shared,distinct);
 for(const p of book.pages.slice(1,4))assert.equal(recording(p),shared);
 const pack=attachmentCodec().pack(),assets=[];
 book.pages.forEach(p=>pack.page(p));pack.write({put:row=>assets.push(row)});
 assert.equal(assets.length,2);
});

test('new portable backups write a shared recording only once and reject dangling or mismatched references',async()=>{
 const payload=btoa('x'.repeat(131072)),clip={audioId:'clip',startTime:1,mimeType:'audio/webm',blob:payload};
 const pages=Array.from({length:8},(_,i)=>({...page,id:'p'+i,recordings:[{...clip}]}));
 const input=snapshot({...note,pages}),out=await makeBackup(input);
 assert.ok(out.size<payload.length+9000,'shared recording was written '+(out.size/payload.length).toFixed(1)+' times');
 assert.equal(pages.at(-1).recordings[0].blob,payload);
 const restored=await readBackup(out);
 const all=restored.items[0].pages.map(p=>p.recordings[0].blob);
 assert.ok(all.every(b=>b===all[0]&&b.size===131072));
 // Editing the payload and recalculating its checksum simulates a malformed writer.
 const {BackupDigest}=await import('../dist/backup-digest.js');
 for(const change of [r=>r.blob={recordingIndex:3},r=>r.mimeType='audio/ogg',r=>r.audioId='other']){
  const record=JSON.parse(await out.text()),source=JSON.parse(record.payload);
  change(source.items[0].pages[1].recordings[0]);record.payload=JSON.stringify(source);
  const digest=new BackupDigest();digest.text(record.payload);record.checksum=digest.finish();
  await assert.rejects(readBackup(JSON.stringify(record)),/录音/);
 }
});
test('same recording ID with different bytes is not merged',async()=>{
 const pages=['one','two'].map((s,i)=>({...page,id:'a'+i,recordings:[{audioId:'clip',startTime:1,mimeType:'audio/webm',blob:btoa(s)}]}));
 const restored=await readBackup(await makeBackup(snapshot({...note,pages})));
 assert.deepEqual(await Promise.all(restored.items[0].pages.map(p=>p.recordings[0].blob.text())),['one','two']);
});
test('malformed or missing binary data identifies the affected attachment',async()=>{
 const {readDeltaFile}=await import('../dist/backup-reader.js');
 for(const bytes of ['!bad!','']){
  const clip={audioId:'rec',startTime:1,mimeType:'audio/webm',blob:bytes};
  const doc={...note,pages:[{...page,recordings:[clip]}]};
  await assert.rejects(readBackup(json(doc)),/录音/);
  await assert.rejects(readBackup(json({...pdfDoc,pdf:bytes})),/PDF/);
  await assert.rejects(readDeltaFile(new Blob([JSON.stringify({attachments:{key:{type:'image/png',data:bytes}}})])),/增量/);
 }
});
test('binary readers keep native PDF, audio and delta media types separate',async()=>{
 const {readDeltaFile}=await import('../dist/backup-reader.js');
 const payload=sample;
 const delta=await readDeltaFile(new Blob([JSON.stringify({attachments:{key:{data:payload}}})]));
 assert.notEqual(delta.attachments.key.data.type,'application/pdf');
 const clip={audioId:'rec',startTime:1,mimeType:'audio/ogg',blob:payload};
 const doc={...pdfDoc,pdf:payload,pages:[{...page,source:0,recordings:[clip]}]};
 const [restored]=(await readBackup(json(doc))).items;
 assert.equal(restored.pdf.type,'application/pdf');
 assert.equal(restored.pages[0].recordings[0].blob.type,clip.mimeType);
});
