import {test} from 'node:test';
import assert from 'node:assert/strict';
import {imageOf,warm,drawPageInk} from '../dist/draw.js';
class Picture{
 set src(value){
  this.naturalWidth=this.naturalHeight=value.startsWith('large')?2048:12;
  queueMicrotask(()=>{if(value==='invalid'&&!Picture.retried){Picture.retried=true;this.onerror()}else{this.complete=true;this.onload()}});
 }
}
globalThis.Image=Picture;
test('failed decode can be retried',async()=>{
 await assert.rejects(imageOf('invalid').done,/解码/);
 assert.ok((await imageOf('invalid').done).complete);
});
test('decoded image cache limits both pixels and entry count and reuses hot entries',async()=>{
 for(const [prefix,n] of [['large',10],['small',150]]){
  const first=await imageOf(prefix+0).done,hot=await imageOf(prefix+1).done;
  for(let i=2;i<n;i++){await imageOf(prefix+i).done;assert.equal(imageOf(prefix+1).i,hot)}
  assert.notEqual(imageOf(prefix+0).i,first);
 }
});
test('drawing a warmed page larger than the cache retains every image',async()=>{
 const page={strokes:Array.from({length:151},(_,i)=>({tool:'image',src:'img'+i,x:i,y:2,width:4,height:4}))};
 const ready=await warm(page);
 let count=0;
 const ctx={beginPath(){},save(){},restore(){},drawImage(){count++}};
 drawPageInk(ctx,page,page.strokes,null,null,null,null,null,ready);
 assert.equal(count,151);
});
