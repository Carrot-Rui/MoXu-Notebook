import test from 'node:test';
import assert from 'node:assert/strict';
import {replayMirrorInk} from '../dist/native-mirror.js';
const op=(type,id,payload,rev)=>({opId:'o'+rev,docId:'d',pageId:'p',targetId:id,type:'stroke.'+type,payload,rev});
test('mirror replays ink geometry, order, transforms and tombstones without restoring deleted notes',()=>{
 const page={id:'p',strokes:[{id:'a',tool:'pen',points:[[1,2],[3,4]]}],strokeTombstones:[]},snapshot={items:[{id:'d',deleted:true,pages:[page]}]};
 const operations=[op('add','b',{set:{tool:'pen',points:[[0,0]]},at:0},8),op('update','a',{set:{matrix:[1,0,0,1,4,7]}},9),op('delete','b',{},10)];
 replayMirrorInk(snapshot,{format:'moxu-mirror-ink-1',toClock:10,operations});
 assert.deepEqual(page.strokes.map(s=>s.id),['a']);assert.equal(snapshot.items[0].deleted,true);
 assert.deepEqual(page.strokes[0].matrix,[1,0,0,1,4,7]);assert.deepEqual(page.strokeTombstones,[{id:'b',deleted:true,updatedAt:10}]);
 assert.equal(snapshot.syncBaseRev,10);
});
test('mirror rejects missing pages, missing updated ink and local attachment references',()=>{
 const snapshot={items:[{id:'d',pages:[{id:'p',strokes:[]}]}]};
 for(const x of [op('update','z',{set:{color:'#abc'}},1),op('add','z',{set:{src:{asset:'local-id'}}},1),{...op('add','z',{set:{tool:'pen'}},3),pageId:'no'}]){
  assert.throws(()=>replayMirrorInk(snapshot,{format:'moxu-mirror-ink-1',operations:[x]}));
 }
});
