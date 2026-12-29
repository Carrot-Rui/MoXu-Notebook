import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateBackup} from '../dist/data.js';
import {preparePage,recordDoc,recordPage,validOperation} from '../dist/ink-sync.js';
const id=c=>c.repeat(241);
function historical(){
 const page={id:id('p'),w:595,h:842,type:'blank',strokes:[{id:id('s'),tool:'pen',w:2,points:[[1,2],[2,4]]}],
  ocr:[{text:'笔',box:[0,0,3,4],inkIds:[id('s')]}],strokeTombstones:[{id:id('t'),deleted:true,updatedAt:1}],
  inkLayers:[{id:id('l'),updatedAt:1,key:'ink'}]};
 return {items:[{type:'folder',name:'旧',id:id('f')},{type:'note',name:'稿',id:id('d'),parent:id('f'),
  pages:[page,{id:'page2',w:595,h:842,chapterParent:id('p'),bookmarkParent:id('p'),strokes:[
   {id:'stable',tool:'text',text:'source',origin:{doc:id('d'),page:id('p')}}]}]}]};
}
test('legacy identifiers are mapped consistently across devices, OCR, outlines, excerpts, tombstones and sync',()=>{
 const [folder,doc]=validateBackup(historical()).items;
 const restored=validateBackup(historical()).items[1],[p,q]=doc.pages;
 assert.equal(doc.parent,folder.id);assert.equal(q.chapterParent,p.id);assert.equal(q.bookmarkParent,p.id);
 assert.equal(q.strokes[0].origin.doc,doc.id);assert.equal(q.strokes[0].origin.page,p.id);
 assert.equal(q.strokes[0].id,'stable');assert.equal(p.ocr[0].inkIds[0],p.strokes[0].id);
 assert.equal(doc.id,restored.id);assert.equal(p.strokes[0].id,restored.pages[0].strokes[0].id);
 const emit=(pageId,type,targetId,payload)=>{
  const op={docId:doc.id,pageId,type,targetId,payload,rev:11,opId:'op'};
  assert.ok(validOperation(op),'invalid '+type+' / '+targetId.length);return 11;
 };
 const {pages,...meta}=doc;
 recordDoc(null,{...meta,pageIds:pages.map(p=>p.id)},emit);
 for(const page of pages){preparePage(page);recordPage(null,page,emit)}
});
test('ordinary identifiers remain stable including the 240-character boundary',()=>{
 const data=historical(),stroke=data.items[1].pages[0].strokes[0];
 stroke.id='笔'.repeat(240);validateBackup(data);
 assert.equal(stroke.id,'笔'.repeat(240));
});
