import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageGroups,galleryWindow,clampPaperView} from '../dist/page-navigation.js';
import {StrokeEraser} from '../dist/stroke-eraser.js';
import {InkHistory,applyInkDelta,commandFromEdit} from '../dist/ink-history.js';
import {validateBackup} from '../dist/data.js';

test('3001 pages are reachable in bounded windows; filters preserve physical indices',()=>{
 const pages=Array.from({length:3001},(_,i)=>({id:String(i),strokes:[]}));
 pages[112].bookmark='复习';pages[2441].strokes=[{tool:'eraser'}];
 pages[3000].strokes=[{tool:'marker'}];pages[3000].bookmark='结论';
 const groups=pageGroups(pages);
 assert.deepEqual(groups.bookmarks,[112,3000]);assert.deepEqual(groups.annotated,[3000]);
 pages[234].strokes=[{tool:'pen',deleted:true}];assert.deepEqual(pageGroups(pages).annotated,[3000]);
 const found=new Set(),h=160;
 for(let y=0;y<Math.ceil(pages.length/4)*h;y+=325){
  const {start,end}=galleryWindow(pages.length,y,410,h);assert.ok(end-start<=24);
  for(let i=start;i<end;i++)found.add(i);
 }
 assert.equal(found.size,3001);assert.deepEqual(galleryWindow(0,0,300,80),{start:0,end:0});
});
const pen=(points,extra={})=>({tool:'ball',w:2,points,...extra});
test('one sweep removes several intersecting ink strokes in one undo; protects other objects, hidden and locked layers',()=>{
 const a=pen([[3,-20],[3,20]]),b=pen([[8,2],[8,-8]],{tool:'marker'}),near=pen([[2,10],[40,10]]),
  locked=pen([[5,0]],{layer:'layer-x'}),hidden=pen([[5,0]],{layer:'layer-y'}),shape=pen([[0,0],[10,0]],{tool:'arrow'}),text={tool:'text',text:'保留'};
 const page={strokes:[a,b,near,locked,hidden,shape,text],layers:{'layer-x':{locked:true},'layer-y':{visible:false}}};
 const original=page.strokes,eraser=new StrokeEraser(page,2);eraser.sweep([0,0],[12,0]);eraser.sweep([0,0],[12,0]);
 assert.deepEqual(eraser.remaining(),[near,locked,hidden,shape,text]);assert.equal(page.strokes,original);
 const history=new InkHistory();applyInkDelta(page,history.execute(page,commandFromEdit(page,eraser.remaining())));
 applyInkDelta(page,history.undo(page));assert.equal(page.strokes,original);assert.deepEqual(page.strokes,[a,b,near,locked,hidden,shape,text]);
});
test('strokedots, transformed ink, smoothed corners and active custom layers use page coordinates',()=>{
 const dot=pen([[0,0]],{matrix:[0,2,-2,0,50,40],layer:'layer-a'}),line=pen([[48,40],[53,40]]);
 let page={strokes:[dot,line],activeLayer:'layer-a'},eraser=new StrokeEraser(page,2);
 eraser.sweep([50,40],[50,40]);assert.deepEqual(eraser.remaining(),[line]);
 const curve=pen([[0,0],[10,10],[20,0]],{tool:'pen',w:.4,smoothing:.5});
 page={strokes:[curve]};eraser=new StrokeEraser(page,.4);
 // Catmull–Rom interpolates the middle sample and curves above the raw chord.
 eraser.sweep([10,6.7],[10,6.7]);eraser.sweep([5,5],[5,5]);
 assert.equal(eraser.remaining(),page.strokes);eraser.sweep([5,5.94],[5,5.94]);assert.deepEqual(eraser.remaining(),[]);
 eraser=new StrokeEraser(page,.4);eraser.sweep([10,10],[10,10]);assert.equal(eraser.removed.has(curve),true);
});
test('eraser preferences round-trip or use the original defaults in older backups',()=>{
 const saved=validateBackup({items:[],eraserMode:'stroke',eraserAutoPen:true,eraserWidth:12});
 assert.equal(saved.eraserMode,'stroke');assert.equal(saved.eraserAutoPen,true);assert.equal(saved.eraserWidth,12);
 const old=validateBackup({items:[]});assert.equal(old.eraserMode,'area');assert.equal(old.eraserAutoPen,false);
});

test('finite pan bounds preserve the required fraction of tiny, wide and mixed-size pages',()=>{
 const page=(w,h,y=0)=>({x:-w/2,y,paper:{w,h}});
 let f=[page(100,80)],z=.2;
 assert.deepEqual(clampPaperView(f,z,-1e8,-1e8,1000,800),[-3,-10.4]);
 assert.deepEqual(clampPaperView(f,z,1e8,1e8,1000,800),[1003,794.4]);
 f=[page(2000,4000)];
 assert.deepEqual(clampPaperView(f,1,-1e8,1e8,600,700),[-860,560]);
 assert.deepEqual(clampPaperView(f,1,1e8,-1e8,60,85),[1000,-3915]);
 // The narrower lower page remains reachable and retains its own visible area.
 f=[page(1200,800),page(180,300,812),page(900,560,1124)];
 const [x,y]=clampPaperView(f,1,1e8,-820,500,420);
 assert.equal(y,-820);assert.equal(x,500-63+90);
 assert.equal(clampPaperView(f,1,0,-1e9,500,420)[1],140-1684);
 assert.equal(clampPaperView(f,1,0,1e9,500,420)[1],280);
 assert.deepEqual(clampPaperView([{x:0,y:0,paper:{type:'infinite'}}],3,-1e12,8e12,500,700),[-1e12,8e12]);
});
