import {openEditorMenu,closeEditorMenu,backEditorMenu} from './editor-menu.js';
import {openInkParameters,closeInkParameters,swallowContact} from './ink-parameters.js';
import {WetContours} from './ink-path.js';
import {AudioInk} from './audio-ink.js';
import {copyPagesForMove} from './page-transfer.js';
import {InkHistory,addStrokes,removeStrokes,applyInkDelta,commandFromEdit,getInkRevision,newStrokeId,reorderLayers,strokePatch,updateStrokes} from './ink-history.js';
import {indexOfPageStroke,updatePageIndex,queryPageInk} from './draw.js';
import {showPageBrowser} from './page-browser.js';
import {clampPaperView} from './page-navigation.js';
import {StrokeEraser} from './stroke-eraser.js';
import {outlineRows,parentChoices} from './outline-tree.js';
import {shapeTools,recognizeShape} from './shapes.js';
import {samplePoint,realEvents,predictedPoints,WetSurface,penPriorityMs,detectPen,setPenOnlyPreference,palmContact,fingerNavigates,maskAt} from './pen-input.js';
import {detectPdfContents,destinationPage} from './pdf-outline.js';
import {handwritingAvailable} from './ink-recognition.js';
import {openHandwritingDialog} from './handwriting-dialog.js';
import {allLayers,inkLayerKeys,layerEditable,editableStroke,layerShown,strokeLayer,readLayers} from './layers.js';
import {favoriteLimit,isPicture} from './insert-presets.js';
import {circuitBounds,circuitDescription,circuitGroup,circuitGroups} from './circuits.js';
import {searchPage} from './document-search.js';
import {drafting,extras,waveform,gridTable,snapPoint,docChoices,objectForm,functionSettings,region,snapTerminal,connectedStroke,transformObject,guidePoint,graphColors,mapPoint} from './advanced.js';
import {animateIn,$ as query,esc,icon,btn,modal,close,toast,download,uid} from './ui.js';
import {state,paper,ensurePages,fileURL,visible,item,journal,failedInkWrites,unprotectedInk,loadLocalPreference,saveLocalPreference} from './data.js';
import {stroke,bounds,shift,warm,paperBg,imageOf,formulaImage,plot,drawPageInk,drawWarmedInk} from './draw.js';
import {thumbnailFor} from './thumbnail.js';
import {updatePdfPlaceholder,clearPdfPlaceholder,revealPageThumbnail} from './page-loading.js';
import {renderPdf,exportPdf,withPdf,pdfContentWidth,isPdfPage} from './pdf.js';
import {papers as paperNames,paperArt,objectArt,choice,paperPicker,wirePaper,drawPreviews,sheetOptions,wireSheetOptions,applySheetOptions,selectedImage} from './previews.js';
const readingViews=new Map(),tabs=[];
let clipboard=[];
let penPriorityUntil=-Infinity;
const penContacts=new Set(),palmHandlers=new Set(); // Shared by both panes.
const modeMenus={pens:'penSettings',marker:'markerSettings',eraser:'eraserSettings',shapes:'shapeOptions',insert:'insertOptions'};
const modeHint='长按选择，或按 Shift+Enter';
function hintModes(root){
 for(const button of root.querySelectorAll('button[data-act]'))if(Object.hasOwn(modeMenus,button.dataset.act)){
  button.title=button.getAttribute('aria-label')+' · '+modeHint;
  button.setAttribute('aria-haspopup','dialog');
 }
}
const penSettings={};
const emojiChoices=[['😀','笑脸'],['😂','笑哭'],['🥰','喜爱'],['👍','点赞'],['❤️','红心'],['⭐','星星'],['🎉','庆祝'],['✅','完成'],['❗','重点'],['❓','疑问'],['💡','灵感'],['📌','图钉'],['📚','书本'],['🔥','热门'],['👏','鼓掌']];
function editorFooter(counter){
 return '<div class="edFoot pageChip"><button type="button" data-act="pageNavigator" class="pageCounter" aria-label="页面导航" title="页面缩略图 · Ctrl/⌘+G" aria-haspopup="dialog" id="'+counter+'"></button></div>';
}
function dockIdentity(name,backAction,backLabel){
 return '<div class="edTop dockLeft" role="group" aria-label="文档导航">'+btn(backAction,backLabel,'back','',true)+
  '<button type="button" class="docTitleButton" data-act="toggleTabs" aria-expanded="false" title="打开文档标签"><strong class="sharedDocName">'+esc(name)+'</strong></button>'+
  btn('pageLibrary','页面缩略图与管理','pages','',true).replace('<button ','<button aria-haspopup="dialog" ')+'<span data-editor-saved class="dockSaveStatus" role="status">已保存到本机</span></div>';
}
function dockRight(shared=false){
 return '<div class="dockRight" role="group" aria-label="编辑器显示">'+(shared?btn('sharedClose','关闭分屏','close','',true):'')+
  '<button type="button" data-act="readingMode" class="iconbtn" aria-label="退出阅读模式" title="退出阅读模式" hidden>'+icon('book')+'</button>'+
  btn('audioInk','录音与笔迹回放','microphone','',true)+btn('editorMore','更多工具','more','',true)+btn('focusMode','专注书写','focus','',true)+'</div>';
}
const paneIds='desk editorSaved sheet ink wetInk magnifyInk pageCounter zoomPct noteSearchForm noteQuery noteFuzzy matchCount'.split(' ');
function editorTopline(name,backAction,backLabel,shared=false){
 return '<div class="editorTopline">'+dockIdentity(name,backAction,backLabel)+'<div class="bar inkDock" role="toolbar" aria-label="书写工具"></div>'+dockRight(shared)+'</div>';
}
function createEditor(root,{side=false,activate,focusReading,openSplit,showTab,closeSplit,other,refreshPeer}){
 const suffix=side?'Side':'';
 const scope=html=>suffix?html.replace(/\b(id|for)="([^"]+)"/g,(match,key,id)=>paneIds.includes(id)?key+'="'+id+suffix+'"':match):html;
 const $=selector=>{
  if(selector==='#app')return root;
  const id=selector.slice(1);
  if(selector[0]==='#'&&paneIds.includes(id))return root.querySelector('#'+id+suffix);
  return root.querySelector(selector)||query('#dialog')?.querySelector(selector)||(selector==='#dialog'?query(selector):null);
 };
 let reading=false,singlePageFocus=false,session=0;
 const previousPen=penSettings;
 let lastPenKind=previousPen.kind||'pen',lastWritingKind=previousPen.writingKind||(lastPenKind==='marker'?'pen':lastPenKind);
let lens=null,locateLens=false,lensLayer;
let stageWidth=0,stageHeight=0,paperTop=20,searchFocus=-1;
let zoomLocked=false,searchState=null,searchSeq=0,highlight=null;
let coverTimer,coverDoc,alpha=previousPen.alpha??null,smoothing=previousPen.smoothing??.5,guide=null,scrollAnimation=0;
const positionLocked=()=>!!n?.canvasPositionLocked;
let revealed=new Set(),beforeReview=null,reviewFromGrid=false;
let wetSurface=null,lensWet=null,holdTimer=0,predictionTimer=0,hoverRing=null,sheetBuffer=null;
let sheetKey='',inkCache=null,frames=[],pageAssets=new Map(),lastPageTimer;
const inkHistory=new InkHistory();
let lastInkWrite;
let lastShape='arrow',lastInsert='text';
let n,page=0,back,persist,tool='pen',color=previousPen.color??'#22252a',width=previousPen.width??3,z=1,ox=0,oy=0,observer,frame=0,curr,gesture,selected=[],pending;
const pointers=new Map(),pg=()=>n.pages[page],stage=()=>$('.stage'),colors=[['黑','#22252a'],['蓝','#295ea8'],['红','#bf3c42'],['绿','#2d8059'],['橙','#c06b2b'],['紫','#7955a0']];
function abortPalm(contact){
 if((contact||gesture?.mode==='ink')&&[...pointers.values()].some(p=>p.type==='touch')){
  resetWet();pointers.clear();gesture=null;curr=null;schedule();
 }
}
const audioInk=new AudioInk({getDoc:()=>n,getPage:()=>n&&pg(),persist:(...args)=>persist(...args),
 redraw:()=>{if(n){if(inkCache)inkCache.key='';schedule()}},notify:toast});
const pens={pen:'钢笔',ball:'圆珠笔',pencil:'铅笔',brush:'毛笔',marker:'荧光笔'};
function totalBounds(strokes){if(!strokes.length)return null;return strokes.map(bounds).reduce(([x,y,r,b],q)=>[Math.min(x,q[0]),Math.min(y,q[1]),Math.max(r,q[2]),Math.max(b,q[3])])}
function contains(b,p){return b&&p[0]>=b[0]&&p[0]<=b[2]&&p[1]>=b[1]&&p[1]<=b[3]}
function selectionBox(){return totalBounds(selected.map(i=>pg().strokes[i]).filter(Boolean))}
const pageDirection=()=>n.pageMode||state.defaultPageMode;
const savedViewSize=()=>n?.pagesPerView>=2?2:1;
const viewSize=()=>singlePageFocus?1:savedViewSize();
const groupStart=()=>Math.floor(page/viewSize())*viewSize();
const targetPage=offset=>viewSize()===1?page+offset:groupStart()+offset*viewSize();
const continuous=()=>viewSize()===1&&pageDirection()==='vertical'&&pg().type!=='infinite';
function frameFor(i){return frames[i-(frames[0]?.index??0)]}
function buildFrames(){
 let first=page,last=page;
 if(continuous()){
  while(first>0&&n.pages[first-1].type!=='infinite')first--;
  while(last+1<n.pages.length&&n.pages[last+1].type!=='infinite')last++;
 }
 frames=[];let y=0;
 for(let i=first;i<=last;i++){
  const paper=n.pages[i];frames.push({index:i,paper,x:-paper.w/2,y});y+=paper.h+12;
 }
}
function pos(pt){
 const f=frameFor(page);
 return [(pt.x-ox)/z-f.x,(pt.y-oy)/z-f.y,pt.pressure];
}
function setCurrent(i){
 if(i===page)return;
 if(curr){resetWet();curr=null;gesture=null;pointers.clear()}
 closeLens();
 guide=null;if(tool==='positionGuide')tool='pen';
 page=i;n.lastPage=i;selected=[];audioInk.refresh();
 clearTimeout(lastPageTimer);lastPageTimer=setTimeout(()=>{if(n)saveViewPosition()},250);
}
function updateCurrent(){
 if(!continuous())return;
 const y=(stage().clientHeight/2-oy)/z;
 const f=frames.find(f=>y<f.y+f.paper.h+6)||frames.at(-1);
 setCurrent(f.index);
}
function rememberView(){
 if(!n||!stage()||!frameFor(page))return;
 const f=frameFor(page);
 readingViews.set(n.id,{page:pg().id,z,locked:zoomLocked,x:(stage().clientWidth/2-ox)/z-f.x,y:(stage().clientHeight/2-oy)/z-f.y});
}
function restoreView(){
 const stored=readingViews.get(n.id),f=frameFor(page),st=stage();
 if(!stored||stored.page!==pg().id)return false;
 z=stored.z;zoomLocked=stored.locked;
 ox=st.clientWidth/2-(f.x+stored.x)*z;
 oy=st.clientHeight/2-(f.y+stored.y)*z;
 restrictScroll();schedule();return true;
}
function toolbarBottom(st){
 const host=shell?.classList.contains('isSplit')?shell.querySelector('.sharedEditor'):root;
 if(!host||shell?.hasAttribute('data-zen'))return 0;
 // offsetTop/offsetHeight use the layout coordinates even during entrance motion.
 const bars=host.querySelectorAll('.editorTopline,.docTabs');
 let bottom=0;
 for(const bar of bars){
  if(!bar.offsetHeight)continue;
  bottom=Math.max(bottom,bar.offsetTop+bar.offsetHeight);
 }
 if(host.classList.contains('sharedEditor'))bottom-=Math.max(0,st.getBoundingClientRect().top-shell.getBoundingClientRect().top);
 return bottom;
}
function measurePaperTop(){
 const st=stage();
 return st?Math.min(Math.ceil(st.clientHeight*.40),Math.max(16,toolbarBottom(st)+12)):16;
}
function restrictScroll(){
 const st=stage();
 if(st)[ox,oy]=clampPaperView(frames,z,ox,oy,st.clientWidth,st.clientHeight);
}

function local(e,rect){const b=rect||stage().getBoundingClientRect();return {x:e.clientX-b.x,y:e.clientY-b.y,pressure:e.pointerType==='pen'&&Number.isFinite(e.pressure)?e.pressure:.5,type:e.pointerType}}
function fit(force=false){
 if((zoomLocked||positionLocked())&&!force)return;
 paperTop=measurePaperTop();
 const p=pg(),st=stage();
 z=p.type==='infinite'?1:Math.min(1.35,Math.max(.12,(st.clientWidth-(st.clientWidth<=680?24:32))/p.w));
 ox=st.clientWidth/2;oy=p.type==='infinite'?st.clientHeight/2:paperTop-frameFor(page).y*z;
 restrictScroll();schedule();
}
function zoomAt(f,x=stage().clientWidth/2,y=stage().clientHeight/2){
 if(zoomLocked||positionLocked())return;
 const newZ=Math.max(.18,Math.min(5,z*f)),ratio=newZ/z;
 ox=x-(x-ox)*ratio;oy=y-(y-oy)*ratio;z=newZ;restrictScroll();schedule();
}
function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})}
function withPage(ctx,f,draw){
 const p=f.paper;
 ctx.save();ctx.translate(f.x,f.y);
 if(p.type!=='infinite'){ctx.beginPath();ctx.rect(0,0,p.w,p.h);ctx.clip()}
 draw(p);ctx.restore();
}
function releaseAsset(asset){
 clearPdfPlaceholder(asset);clearTimeout(asset.timer);asset.controller?.abort();
 if(asset.image){asset.image.width=1;asset.image.height=1}
}
function clearPageAssets(){
 for(const asset of pageAssets.values())releaseAsset(asset);
 pageAssets.clear();
}
function prepareImages(p,asset){
 const token=asset.imageRequest={};
 warm(p,{tolerant:true}).then(ready=>{
  if(pageAssets.get(p)!==asset||asset.imageRequest!==token)return;
  asset.ready=ready;sheetKey='';inkCache=null;schedule();
 }).catch(()=>{});
}
function preparePage(p,resolution){
 let asset=pageAssets.get(p);
 if(!asset){
  asset={resolution:0};pageAssets.set(p,asset);
  prepareImages(p,asset);
 }
 if(!Number.isInteger(p.source)||!layerShown(p,'pdf'))return asset;
 const target=Math.min(5,Math.ceil(resolution*2)/2);
 if(asset.target===target||asset.resolution>=target-.1)return asset;
 clearTimeout(asset.timer);asset.controller?.abort();asset.target=target;asset.failed=false;
 const doc=n,controller=new AbortController();asset.controller=controller;
 asset.timer=setTimeout(async()=>{
  try{
   const image=await renderPdf(doc,p,4800,target,{signal:controller.signal,pixelBudget:8500000});
   if(n!==doc||pageAssets.get(p)!==asset||controller.signal.aborted)return;
   if(asset.image){asset.image.width=1;asset.image.height=1}
   else if(!matchMedia('(prefers-reduced-motion: reduce)').matches)asset.fadeStart=performance.now();
   clearPdfPlaceholder(asset);asset.image=image;asset.resolution=target;
   sheetKey='';schedule();
  }catch(e){
   if(!controller.signal.aborted&&n===doc&&pageAssets.get(p)===asset){
    asset.failed=true;clearPdfPlaceholder(asset);toast('PDF 页面加载失败：'+e.message);
   }
  }
 },asset.image?150:0);
 return asset;
}
function trimPageAssets(visible){
 const onScreen=new Set(visible.map(f=>f.paper)),current=pg();
 let pixels=0;
 for(const asset of pageAssets.values())if(asset.image)pixels+=asset.image.width*asset.image.height;
 const away=[...pageAssets].filter(([p])=>!onScreen.has(p)).reverse();
 for(const [p,asset] of away){
  if(asset.placeholder)clearPdfPlaceholder(asset);
  if(p!==current&&(pixels>23000000||Math.abs(n.pages.indexOf(p)-page)>2||!asset.image)){
   if(asset.image)pixels-=asset.image.width*asset.image.height;
   releaseAsset(asset);pageAssets.delete(p);
  }
 }
}
function resizeViewport(){
 const st=stage();if(!st)return;
 const w=st.clientWidth,h=st.clientHeight;if(!w||!h)return;
 const nextTop=measurePaperTop(),atTop=Math.abs(oy-paperTop)<1;paperTop=nextTop;
 if(stageWidth&&stageHeight&&!gesture){
  ox+=(w-stageWidth)/2;oy=atTop&&continuous()?paperTop:oy+(h-stageHeight)/2;
  restrictScroll();
 }
 stageWidth=w;stageHeight=h;schedule();
}
function selectionFrame(){
 if(reading||tool!=='lasso'||!selected.length)return null;
 const box=gesture?.mode==='rotateSelection'?gesture.box:selectionBox();
 if(!box)return null;
 const dx=gesture?.dx||0,dy=gesture?.dy||0;
 return [box[0]+dx-4/z,box[1]+dy-4/z,box[2]+dx+4/z,box[3]+dy+4/z];
}
function selectionCenter(box){
 const [l,t,r,b]=box;
 return [(l+r)/2,(t+b)/2];
}
function transformedSelection(strokes,indices,center,scale,angle){
 return strokes.map((s,i)=>indices.has(i)?transformObject(s,...center,scale,angle):s);
}
function updateSelectionControls(box,visible){
 const controls=$('.selectionControls');
 if(!box||!visible){controls.hidden=true;return}
 const f=frameFor(page),[l,t,r,b]=box,st=stage();
 const left=ox+(f.x+l)*z,right=ox+(f.x+r)*z,top=oy+(f.y+t)*z,bottom=oy+(f.y+b)*z;
 controls.hidden=right<0||bottom<0||left>st.clientWidth||top>st.clientHeight;
 if(controls.hidden)return;
 const x=Math.max(6,Math.min(st.clientWidth-controls.offsetWidth-6,right+4));
 const minY=Math.max(6,toolbarBottom(st)+5),maxY=st.clientHeight-controls.offsetHeight-6;
 const above=top-controls.offsetHeight-5,below=bottom+5;
 const y=Math.min(maxY,Math.max(minY,above<minY&&below<=maxY?below:above));
 controls.style.transform='translate('+x+'px,'+y+'px)';
}
function paintSelection(ctx){
 ctx.lineWidth=1.3/z;ctx.setLineDash([5/z,4/z]);ctx.strokeStyle='#397bb3';
 if(['lasso','copySelectionImage'].includes(gesture?.mode)){
  const pts=gesture.path;ctx.beginPath();ctx.moveTo(pts[0][0],pts[0][1]);
  for(const p of pts.slice(1))ctx.lineTo(p[0],p[1]);
  ctx.closePath();ctx.stroke();ctx.fillStyle='#568fc222';ctx.fill();
 }else{
  const box=selectionFrame();if(!box)return;
  const [l,t,r,b]=box;
  ctx.save();
  if(gesture?.mode==='rotateSelection'){
   const [x,y]=gesture.center;
   ctx.translate(x,y);ctx.rotate(gesture.angle*Math.PI/180);ctx.translate(-x,-y);
  }
  ctx.strokeRect(l,t,r-l,b-t);ctx.restore();
 }
}
function closeLens(){
 lens=null;locateLens=false;lensLayer=null;lensWet?.canvas.remove();lensWet=null;
 const panel=$('.magnifyPanel');if(panel)panel.hidden=true;
 stage()?.classList.remove('locatingLens');
 $('.edTop [data-act="magnify"]')?.setAttribute('aria-pressed','false');
}
function lensView(){
 const w=$('#magnifyInk').clientWidth,h=$('#magnifyInk').clientHeight,scale=Math.max(2.4,w/(pg().w*.86));
 const width=w/scale,height=h/scale,p=pg();
 const x=p.type==='infinite'?lens.x-width/2:Math.max(0,Math.min(p.w-width,lens.x-width/2));
 const y=p.type==='infinite'?lens.y-height/2:Math.max(0,Math.min(p.h-height,lens.y-height/2));
 return {w,h,scale,x,y,width,height};
}
function excludedStrokes(p){return gesture?.mode==='wholeErase'&&p===pg()?gesture.eraser.removed:null}
function redrawInkRegions(p,rects){
 if(!inkCache||!rects?.length)return;
 const i=inkCache.pages.indexOf(p),rev=getInkRevision(p);
 if(i<0)return;
 if(inkCache.revisions[i]!==rev-1||rects.length>64){inkCache=null;return}
 inkCache.revisions[i]=rev;
 // Union close edits at preview time; preserve the viewport and page identities.
 const dirty=inkCache.dirty.get(p)||[];
 dirty.push(...rects);inkCache.dirty.set(p,dirty);
 if(dirty.length>64)inkCache=null;
}
function clearWet(){wetSurface?.clear();lensWet?.clear()}
function resetWet(){
 penContacts.delete(root);
 clearTimeout(holdTimer);clearTimeout(predictionTimer);holdTimer=0;
 clearWet();if(hoverRing)hoverRing.hidden=true;
}
function drawWet(){
 const c=$('#wetInk'),st=stage();
 if(!c||!n||!st||viewSize()>1)return;
 const dpr=Math.min(3,devicePixelRatio||1),w=st.clientWidth,h=st.clientHeight;
 const ww=Math.round(w*dpr),hh=Math.round(h*dpr);
 if(c.width!==ww||c.height!==hh){c.width=ww;c.height=hh;c.style.width=w+'px';c.style.height=h+'px';wetSurface=null}
 if(wetSurface?.canvas!==c)wetSurface=new WetSurface(c);
 if(!curr||curr.tool==='eraser'||!gesture||curr.page!==pg().id){clearWet();return}
 const f=frameFor(page),g=gesture,clip=f.paper.type==='infinite'?null:f.paper;
 if(g.lod&&!g.shape&&!g.preview){
  g.contour||=new WetContours(curr);g.preview=g.contour.update(curr.points,g.predictions);
 }
 function render(surface,unit,dx,dy){
  const view={unit,dx,dy,dpr,clip};
  if(g.lod&&!g.shape)surface.paintInk(g.contour,g.preview,view);
  else surface.paintShape(curr,bounds(curr),view,ctx=>stroke(ctx,curr));
 }
 render(wetSurface,dpr*z,(ox+f.x*z)*dpr,(oy+f.y*z)*dpr);
 if(lens){
  const target=$('#magnifyInk'),v=lensView();
  if(!lensWet||lensWet.canvas.parentElement!==target.parentElement){
   const overlay=document.createElement('canvas');overlay.setAttribute('aria-hidden','true');
   overlay.style.cssText='position:absolute;pointer-events:none;background:none;border:0;inset:auto;z-index:1';
   target.after(overlay);lensWet=new WetSurface(overlay);
  }
  const overlay=lensWet.canvas;
  overlay.style.left=(target.offsetLeft+target.clientLeft)+'px';overlay.style.top=(target.offsetTop+target.clientTop)+'px';
  overlay.style.width=v.w+'px';overlay.style.height=v.h+'px';
  const lw=Math.round(v.w*dpr),lh=Math.round(v.h*dpr);
  if(overlay.width!==lw||overlay.height!==lh){overlay.width=lw;overlay.height=lh}
  render(lensWet,v.scale*dpr,-v.x*v.scale*dpr,-v.y*v.scale*dpr);
 }
}
// Called directly from the pointer handler after all real and predicted samples
// are available. The dry surface is invalidated only for tools acting on dry ink.
function scheduleInput(){
 if(curr?.tool==='eraser')schedule();else drawWet();
}
function holdShape(g){
 if(gesture!==g||!curr||g.shape||g.guided||!g.lod)return;
 const pts=curr.points;
 if(g.travel*g.scale<26)return;
 const shape=recognizeShape(pts);
 if(!shape)return;
 g.anchor=pointsCenter(shape);g.holdAt=pts.at(-1);g.shape=shape;g.predictions=[];
 const inkTool=curr.tool;
 curr={...curr,inkTool,layer:strokeLayer(curr),alpha:curr.alpha??(inkTool==='marker'?.3:inkTool==='pencil'?.68:1),...shape};scheduleInput();
}
function pointsCenter(shape){
 if(shape.tool==='line'||shape.tool==='arrow')return shape.points[0];
 const [x,y]=shape.points[0],[r,b]=shape.points.at(-1);
 return mapPoint(shape.matrix,[(x+r)/2,(y+b)/2]);
}
function armHold(g,v){
 if(!g.lod||g.guided||g.shape)return;
 if(g.holdPos&&Math.hypot(v[0]-g.holdPos[0],v[1]-g.holdPos[1])*g.scale<4)return;
 clearTimeout(holdTimer);g.holdPos=v;
 holdTimer=setTimeout(()=>holdShape(g),350);
}
function resizeHeld(g,p){
 const shape=g.shape,[x,y]=g.anchor,start=g.holdAt;
 if(shape.tool==='line'||shape.tool==='arrow'){
  const [a,b]=shape.points;curr.points=[a,[b[0]+p[0]-start[0],b[1]+p[1]-start[1]]];
 }else{
  const sx=start[0]-x,sy=start[1]-y,n=sx*sx+sy*sy;
  const ratio=Math.max(.08,Math.min(16,1+((p[0]-start[0])*sx+(p[1]-start[1])*sy)/(n||1)));
  Object.assign(curr,transformObject(shape,x,y,ratio,0));
 }
}

function paintLens(ink,dpr){
 const p=pg(),{w,h,scale,x,y,width,height}=lensView(),c=$('#magnifyInk'),ctx=c.getContext('2d');
 if(w<1||h<1)return;
 const pixelW=Math.round(w*dpr),pixelH=Math.round(h*dpr);
 if(c.width!==pixelW||c.height!==pixelH){c.width=pixelW;c.height=pixelH}
 ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,pixelW,pixelH);
 ctx.setTransform(scale*dpr,0,0,scale*dpr,-x*scale*dpr,-y*scale*dpr);
 const bg=pageAssets.get(p)?.image,range=[x,y,x+width,y+height];
 paperBg(ctx,p,range,pageAssets.get(p)?.ready);
 if(bg&&layerShown(p,'pdf'))ctx.drawImage(bg,0,0,pdfContentWidth(p),p.h);
 lensLayer||=document.createElement('canvas');
 if(lensLayer.width!==pixelW||lensLayer.height!==pixelH){lensLayer.width=pixelW;lensLayer.height=pixelH}
 const layer=lensLayer.getContext('2d');
 layer.setTransform(1,0,0,1,0,0);layer.clearRect(0,0,pixelW,pixelH);
 layer.setTransform(scale*dpr,0,0,scale*dpr,-x*scale*dpr,-y*scale*dpr);
 const working=curr?.tool==='eraser'?curr:null;
 drawPageInk(layer,p,p.strokes,revealed,working,range,audioInk.playhead(),excludedStrokes(p),pageAssets.get(p)?.ready);
 ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(lensLayer,0,0);
 if(ink){
  ink.save();ink.strokeStyle='#3279b3';ink.lineWidth=1.5/z;ink.setLineDash([5/z,4/z]);
  ink.strokeRect(x,y,width,height);ink.restore();
 }
}
function openLensAt(point){
 lens={x:point[0],y:point[1]};
 locateLens=false;stage().classList.remove('locatingLens');
 $('.magnifyPanel').hidden=false;
 $('.edTop [data-act="magnify"]')?.setAttribute('aria-pressed','true');
 if(!Object.hasOwn(pens,tool)&&tool!=='eraser')setTool('pen');
 schedule();
}
function paint(){
 if(n&&viewSize()>1)return;
 if(!n||!stage())return;
 const st=stage(),w=st.clientWidth,h=st.clientHeight,dpr=Math.min(3,devicePixelRatio||1);
 if(!w||!h)return;
 const view=[-ox/z,-oy/z,(w-ox)/z,(h-oy)/z];
 const visible=frames.filter(f=>f.paper.type==='infinite'||f.y<=view[3]&&f.y+f.paper.h>=view[1]);
 const setWorld=ctx=>ctx.setTransform(dpr*z,0,0,dpr*z,ox*dpr,oy*dpr);
 const prep=c=>{
  const ww=Math.round(w*dpr),hh=Math.round(h*dpr);
  if(c.width!==ww||c.height!==hh){c.width=ww;c.height=hh;c.style.width=w+'px';c.style.height=h+'px'}
  const ctx=c.getContext('2d');ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,ww,hh);return ctx;
 };
 const backgroundKey=[w,h,dpr,z,ox,oy,...visible.map(f=>f.index)].join(',');
 const ink=prep($('#ink'));
 let fading=false;
 if(sheetKey!==backgroundKey){
 sheetBuffer||=document.createElement('canvas');const sheet=prep(sheetBuffer);setWorld(sheet);sheetKey=backgroundKey;
 for(const f of visible){
  const asset=preparePage(f.paper,z*dpr);
  if(isPdfPage(f.paper)&&layerShown(f.paper,'pdf')){
   updatePdfPlaceholder(asset,$('#wetInk'),{x:ox+f.x*z,y:oy+f.y*z,width:pdfContentWidth(f.paper)*z,height:f.paper.h*z},{width:w,height:h});
  }else if(asset.placeholder)clearPdfPlaceholder(asset);
  withPage(sheet,f,p=>{
   const b=[view[0]-f.x,view[1]-f.y,view[2]-f.x,view[3]-f.y];
   if(p.type!=='infinite'){b[0]=Math.max(0,b[0]);b[1]=Math.max(0,b[1]);b[2]=Math.min(p.w,b[2]);b[3]=Math.min(p.h,b[3])}
   if(b[2]>b[0]&&b[3]>b[1])paperBg(sheet,p,b,pageAssets.get(p)?.ready);
   if(asset.image&&layerShown(p,'pdf')){
    if(asset.fadeStart!==undefined){
     const progress=Math.min(1,(performance.now()-asset.fadeStart)/160);
     sheet.globalAlpha=1-(1-progress)**2;
     if(progress<1)fading=true;else delete asset.fadeStart;
    }
    sheet.drawImage(asset.image,0,0,pdfContentWidth(p),p.h);
   }
  });
 }
 }
 if(fading){sheetKey='';schedule()}
 trimPageAssets(visible);
 const moving=gesture?.mode==='move',rotating=gesture?.mode==='rotateSelection',canvas=ink.canvas;
 const key=[canvas.width,canvas.height,z,ox,oy,dpr,excludedStrokes(pg())?.size||0,...visible.map(f=>f.index)].join(',');
 if(moving||rotating||curr?.tool==='eraser'||inkCache?.key!==key||visible.some((f,i)=>inkCache.strokes[i]!==f.paper.strokes||inkCache.revisions[i]!==getInkRevision(f.paper))){
  const cached=inkCache?.canvas||document.createElement('canvas');
  cached.width=canvas.width;cached.height=canvas.height;
  const ctx=cached.getContext('2d');setWorld(ctx);
  for(const f of visible)withPage(ctx,f,p=>{
   let data=p.strokes;
   if(f.index===page){
    if(moving)data=data.map((s,i)=>selected.includes(i)?shift(s,gesture.dx,gesture.dy):s);
    else if(rotating)data=transformedSelection(data,gesture.indices,gesture.center,1,gesture.angle);
   }
   drawPageInk(ctx,p,data,revealed,f.index===page&&curr?.tool==='eraser'?curr:null,[view[0]-f.x,view[1]-f.y,view[2]-f.x,view[3]-f.y],audioInk.playhead(),excludedStrokes(p),pageAssets.get(p)?.ready);
  });
  inkCache={key:moving||rotating||curr?.tool==='eraser'?'':key,canvas:cached,strokes:visible.map(f=>f.paper.strokes),revisions:visible.map(f=>getInkRevision(f.paper)),pages:visible.map(f=>f.paper),dirty:new Map()};
 }
 if(inkCache.dirty.size){
  const ctx=inkCache.canvas.getContext('2d');setWorld(ctx);
  for(const [p,rects] of inkCache.dirty){
   const f=visible.find(f=>f.paper===p);if(!f)continue;
   withPage(ctx,f,()=>{for(const [l,t,r,b] of rects){
    // Align the clip to device pixels; adjacent edits cannot leave alpha seams.
    const unit=z*dpr,dx=(ox+f.x*z)*dpr,dy=(oy+f.y*z)*dpr;
    const x=(Math.floor(l*unit+dx)-2-dx)/unit,y=(Math.floor(t*unit+dy)-2-dy)/unit;
    const w=(Math.ceil(r*unit+dx)+2-dx)/unit-x,h=(Math.ceil(b*unit+dy)+2-dy)/unit-y;
    ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();ctx.clearRect(x,y,w,h);
    drawPageInk(ctx,p,p.strokes,revealed,null,[x,y,x+w,y+h],audioInk.playhead(),null,pageAssets.get(p)?.ready);ctx.restore();
   }});
  }
  inkCache.dirty.clear();
 }
 ink.drawImage(sheetBuffer,0,0);ink.drawImage(inkCache.canvas,0,0);setWorld(ink);
 const current=visible.find(f=>f.index===page);
 if(current)withPage(ink,current,()=>{
  if(!reading&&highlight?.page===pg().id){
   ink.fillStyle='#f7b83477';ink.strokeStyle='#c37b15';ink.lineWidth=1.4/z;
   for(const [l,t,r,b] of highlight.boxes){ink.fillRect(l,t,r-l,b-t);ink.strokeRect(l,t,r-l,b-t)}
  }

  if(guide&&!reading){ink.save();stroke(ink,{...guide,color:'#3d8ca7',alpha:.66,w:1.25});ink.restore()}
  if(gesture?.mode==='region'){
   const r=region(gesture.start,gesture.end);ink.strokeStyle='#3279b3';ink.setLineDash([4/z,3/z]);ink.strokeRect(r.x,r.y,r.width,r.height);
  }
  paintSelection(ink);
  if(lens)paintLens(ink,dpr);
 });
 if(lens&&!current)paintLens(null,dpr);
 drawWet();
 if(!rotating)updateSelectionControls(selectionFrame(),current);
 syncPageTools($('.edFoot'));
 if(active?.document()===n)updateSharedPageTools();
}
function change(next){
 executeInk(commandFromEdit(pg(),next));
}
function addInk(strokes){
 if(strokes.length)executeInk(addStrokes(strokes,pg().strokes.length));
}
function transformSelected(indices,transform){
 const patches=[];
 for(const index of indices){
  const before=pg().strokes[index];if(!before)continue;
  const after=transform(before);
  if(after===before)continue;
  const patch=strokePatch(before,after,index);if(patch)patches.push(patch);
 }
 if(patches.length)executeInk(updateStrokes(patches));
}
function removeInk(strokes){
 const page=pg(),entries=[];
 for(const stroke of strokes){const index=indexOfPageStroke(page,stroke);if(index>=0)entries.push({stroke,index})}
 if(entries.length)executeInk(removeStrokes(entries));
}
function executeInk(command){
 const delta=inkHistory.execute(pg(),command);
 if(delta)commitInk(delta);
}
function commitInk(delta){
 const doc=n,p=pg(),changes=applyInkDelta(p,delta);
 updatePageIndex(p,p.strokes,p.strokes,changes);
 const modified=[...changes.added.map(v=>v.stroke),...changes.removed.map(v=>v.stroke)];
 for(const patch of changes.updated)modified.push(patch.before,patch.after);
 if(modified.some(s=>s.src)&&pageAssets.has(p))prepareImages(p,pageAssets.get(p));
 const dirty=modified.map(bounds);
 if(p.ocr?.length&&dirty.length){
  p.ocr=p.ocr.filter(({box})=>!dirty.some(([l,t,r,b])=>box[2]>=l&&box[0]<=r&&box[3]>=t&&box[1]<=b));
 }
 selected=[];highlight=null;
 if(changes.layersChanged||modified.some(s=>s.objectId)){
  inkCache=null;sheetKey='';
 }else redrawInkRegions(p,dirty);
 const warned=unprotectedInk.has(p);
 journal(doc,p,changes);
 if(!warned&&unprotectedInk.has(p))toast('应急记录暂不可用，正在直接保存。请等到显示已保存后再退出');
 const write=persist(doc,false,{page:p,inkChanges:changes}).catch(()=>{});
 lastInkWrite=write;write.then(()=>{if(lastInkWrite===write)lastInkWrite=null});
 if(p===doc.pages[0]){
  clearTimeout(coverTimer);coverDoc=doc;
  coverTimer=setTimeout(()=>{coverDoc=null;refreshCover(doc,p)},420);
 }
 schedule();
}
async function refreshCover(doc,p){
 const snapshot=p.strokes,version=getInkRevision(p);
 try{
  const thumb=await thumbnailFor(doc,p);
  if(doc.pages[0]===p&&p.strokes===snapshot&&getInkRevision(p)===version){doc.thumb=thumb;await persist(doc,false,{metadata:true})}
 }catch{}
}

async function flushPageWrites(doc){
 await persist(doc,false,{metadata:true});
 await retryInk(doc);
}
async function retryInk(doc){
 // Another pen lift can arrive while an earlier transaction is being retried.
 let pending;
 do{
  pending=lastInkWrite;await pending;
  for(const [p,owner] of failedInkWrites){
   if(owner!==doc||!doc.pages.includes(p))continue;
   await persist(doc,false,{page:p});
  }
 }while(pending!==lastInkWrite);
}
function saveViewPosition(){return flushPageWrites(n).catch(()=>{})}
function storeInkStyle(t){
 if(!Object.hasOwn(pens,t))return;
 const style={color,width,alpha,smoothing};
 Object.assign(previousPen,{kind:t,...style});
 if(t==='marker')previousPen.markerStyle=style;
 else{lastWritingKind=t;previousPen.writingKind=t;previousPen.writingStyle=style}
}
function selectDockInk(t){
 if(Object.hasOwn(pens,tool))storeInkStyle(tool);
 const style=t==='marker'?(previousPen.markerStyle||{color:'#f5cb54',width:14,alpha:.3,smoothing:.5}):
  (previousPen.writingStyle||{color:'#22252a',width:3,alpha:null,smoothing:.5});
 ({color,width,alpha,smoothing}=style);setTool(t);
}
function setTool(t){
 resetWet();gesture=null;pointers.clear();
 if(Object.hasOwn(pens,t)){lastPenKind=t;storeInkStyle(t)}
 tool=t;if(Object.hasOwn(shapeTools,t))lastShape=t;
 pending=null;curr=null;selected=[];toolbar();schedule();
}
function widthSlider(id,value,label='粗细'){
 return '<label class="widthSlider" for="'+id+'"><span>'+label+' <output for="'+id+'">'+Math.max(.3,Math.min(30,value))+' px</output></span><input id="'+id+'" type="range" min=".3" max="30" step=".1" value="'+value+'"></label>';
}
function wireWidth(id){
 const input=query('#'+id),value=query('output[for="'+id+'"]');
 const sync=()=>{value.value=input.valueAsNumber+' px'};
 input.oninput=sync;sync();
}
const markerPalette=[['黄','#f5cb54'],['粉','#efa1b9'],['绿','#85d6ad'],['蓝','#8fc8ed']];
const dockColors=()=>tool==='marker'?markerPalette:colors.slice(0,4);
function toolbar(target=$('.bar')){
 if(!target)return;
 const part=(name,body)=>'<div class="toolGroup" role="group" aria-label="'+name+'">'+body+'</div>';
 const button=(action,label,glyph)=>btn(action,label,glyph,'',true);
 if(!target.childElementCount){
  target.innerHTML=part('历史记录',button('undo','撤销','undo')+button('redo','重做','redo'))+
   part('书写',button('pens','手写笔','pen')+button('marker','荧光笔','marker')+button('eraser','橡皮擦','eraser')+button('lasso','套索','lasso')+
    button('hand','拖动画布','hand')+button('penOnly','仅触控笔书写','lock')+button('mask','添加复习遮盖','mask'))+
   part('笔色',Array.from({length:4},(_,i)=>'<button type="button" class="inkSwatch" data-act="inkColor-'+i+'"></button>').join(''))+
   part('插入与图层',button('shapes','图形','shapes')+button('insert','插入','plus')+button('pageLayers','本页图层','layers'));
  hintModes(target);target.querySelector('[data-act="pageLayers"]').setAttribute('aria-haspopup','dialog');
 }
 const states={hand:tool==='hand',penOnly:!!state.penOnly,mask:tool==='maskRegion',pens:Object.hasOwn(pens,tool)&&tool!=='marker',marker:tool==='marker',eraser:tool==='eraser',lasso:tool==='lasso',shapes:Object.hasOwn(shapeTools,tool),insert:tool==='place'};
 for(const [action,on] of Object.entries(states)){
  const b=target.querySelector('[data-act="'+action+'"]');
  b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));
  if(['pens','marker','eraser'].includes(action)){
   b.title=b.getAttribute('aria-label')+(on?' · 再点一次调整设置':' · '+modeHint);
  }
 }
 const shape=target.querySelector('[data-act="shapes"]');
 shape.title='图形 · '+shapeTools[lastShape]+' · '+modeHint;
 dockColors().forEach(([name,value],i)=>{
  const b=target.querySelector('[data-act="inkColor-'+i+'"]'),label=name+'色';
  b.style.setProperty('--swatch',value);b.setAttribute('aria-label',label);b.title=label;
  b.setAttribute('aria-pressed',String(color.toLowerCase()===value));
 });
 syncHistoryButtons(target);
 if(target===$('.bar')&&active?.document()===n)updateSharedToolbar();
}
function syncHistoryButtons(target){
 if(!n||!target)return;
 const history=inkHistory.entry(pg());
 for(const action of ['undo','redo']){
  const button=target.querySelector('[data-act="'+action+'"]');
  if(button)button.disabled=!history[action].length;
 }
}
function setReading(value){
 reading=value;
 if(value){
  resetWet();curr=null;gesture=null;pending=null;selected=[];pointers.clear();closeLens();
 }
 root.classList.toggle('isReading',value);
 const button=$('.dockRight [data-act="readingMode"]');
 if(button){button.hidden=!value;button.setAttribute('aria-pressed',String(value))}
 focusReading(value);
 schedule();
}
async function openEditor(doc,onBack,onSave){palmHandlers.add(abortPalm);session++;reading=false;singlePageFocus=false;root.classList.remove('isReading');if(!tabs.includes(doc.id))tabs.push(doc.id);zoomLocked=false;searchState=null;highlight=null;n=doc;page=Math.min(Math.max(0,n.lastPage||0),doc.pages.length-1);back=onBack;persist=onSave;selected=[];pending=null;tool=lastPenKind;pageAssets=new Map();inkHistory.clear();await mount(1,{resume:true})}
function leaveEditor(){
 closeInkParameters();palmHandlers.delete(abortPalm);resetWet();sheetBuffer=null;hoverRing=null;wetSurface=null;audioInk.dispose();
 if(n)rememberView();
 session++;reading=false;root.classList.remove('isReading');cancelAnimationFrame(scrollAnimation);
 closeLens();observer?.disconnect();clearTimeout(lastPageTimer);if(frame)cancelAnimationFrame(frame);
 frame=0;inkCache=null;n=null;searchState=null;highlight=null;searchSeq++;clearPageAssets();inkHistory.clear();curr=null;gesture=null;selected=[];pointers.clear();
}
async function mount(direction=1,{resume=false}={}){
 closeInkParameters();resetWet();closeLens();guide=null;sheetKey='';cancelAnimationFrame(scrollAnimation);
 observer?.disconnect();pointers.clear();gesture=null;curr=null;pending=null;selected=[];inkCache=null;
 clearPageAssets();
 if(['place','positionGuide'].includes(tool))tool='pen';n.lastPage=page;buildFrames();
 const lockedZoom=z;revealed=new Set();
 root.innerHTML=scope('<section id="desk" tabindex="-1" class="editorDesk">'+editorTopline(n.name,'back',side?'关闭分屏':'返回文件')+'<div class="docTabs" hidden></div><div class="paneCaption" aria-hidden="true"></div><div class="workspacePanes"><div class="stage"><div class="pageGridView" hidden></div><canvas id="ink" aria-hidden="true"></canvas><canvas id="wetInk" aria-label="书写画布"></canvas><i class="penHoverRing" aria-hidden="true" hidden></i><div class="selectionControls" role="group" aria-label="选框工具" hidden><button type="button" class="iconbtn selectionRotate" aria-label="旋转选区" title="拖动旋转，轻点顺时针旋转 15°">'+icon('rotate')+'</button>' +btn('copyObjects','复制选区','copy','',true)+btn('selection','选区操作','more','',true)+'</div><section class="magnifyPanel" hidden><div class="magnifyHead"><strong>放大书写</strong>'+btn('magnifyLocate','重新定位','search')+btn('magnifyPrev','向左','back','',true)+btn('magnifyNext','向右','right','',true)+btn('magnifyClose','关闭放大书写','close','',true)+'</div><canvas id="magnifyInk" aria-label="放大书写画布"></canvas></section></div><aside class="noteSearchPane" hidden></aside></div>' + editorFooter('pageCounter','zoomPct') + '</section>');
 audioInk.mount($('#desk'));
 $('.paneCaption').textContent=n.name;
 renderTabs();setTabsOpen(shell?.hasAttribute('data-tabs-open'));renderSearchPane();toolbar();updateSharedToolbar();
 if(reading)setReading(true);
 $('#desk').toggleAttribute('data-page-grid',viewSize()>1);
 if(viewSize()>1){renderPageGrid();syncZoomButtons();return}
 paperTop=measurePaperTop();
 if(!(resume&&restoreView())){
  if(zoomLocked){z=lockedZoom;ox=stage().clientWidth/2;oy=paperTop-frameFor(page).y*z;restrictScroll();schedule()}
  else fit(true);
 }
 syncZoomButtons();bind();stageWidth=stage().clientWidth;stageHeight=stage().clientHeight;observer=new ResizeObserver(resizeViewport);observer.observe(stage());
}
function renderPageGrid(){
 const container=$('.pageGridView'),doc=n,size=viewSize(),start=groupStart(),vertical=pageDirection()==='vertical';
 container.hidden=false;
 container.dataset.layout=vertical?'stacked':'spread';
 const entries=doc.pages.slice(start,start+size);
 container.innerHTML=entries.map((p,i)=>'<button type="button" class="browsePage" data-act="inspectPage-'+(start+i)+'" aria-label="打开第 '+(start+i+1)+' 页"><span class="browsePageImage skeleton"></span><small>第 '+(start+i+1)+' 页</small></button>').join('');
 entries.forEach(async (p,i)=>{
  const holder=container.children[i].querySelector('.browsePageImage');
  const ratio=Math.min(2,850/p.w,1100/p.h);
  try{
   const src=await thumbnailFor(doc,p,{width:Math.max(1,Math.round(p.w*ratio)),height:Math.max(1,Math.round(p.h*ratio)),quality:.88});
   if(!holder.isConnected||n!==doc)return;
   await revealPageThumbnail(holder,src);
  }catch{if(holder.isConnected){holder.classList.remove('skeleton');holder.textContent='无法预览，点击打开'}}
 });
 let startPoint,skipClick=false,lastWheel=0;
 container.onpointerdown=event=>{skipClick=false;startPoint=event.button===0?[event.clientX,event.clientY,event.pointerId]:null};
 container.onpointercancel=()=>{startPoint=null};
 container.onpointerup=event=>{
  if(!startPoint||event.pointerId!==startPoint[2])return;
  const dx=event.clientX-startPoint[0],dy=event.clientY-startPoint[1];startPoint=null;
  const along=vertical?dy:dx,cross=vertical?dx:dy;
  if(Math.abs(along)<Math.max(45,Math.abs(cross)*1.2))return;
  skipClick=true;go(targetPage(along<0?1:-1));
 };
 container.addEventListener('click',event=>{if(skipClick){event.stopPropagation();event.preventDefault();skipClick=false}},true);
 container.addEventListener('wheel',event=>{
  if(event.ctrlKey||event.metaKey)return;
  const delta=vertical?event.deltaY:(Math.abs(event.deltaX)>10?event.deltaX:event.deltaY);
  if(Math.abs(delta)<12)return;
  event.preventDefault();const now=performance.now();
  if(now-lastWheel<420)return;
  lastWheel=now;go(targetPage(delta>0?1:-1));
 },{passive:false});
}
function renderTabs(){
 if(side)return;
 for(let i=tabs.length-1;i>=0;i--){const doc=item(tabs[i]);if(!doc||!visible(doc))tabs.splice(i,1)}
 $('.docTabs').innerHTML=tabs.map(id=>'<span class="docTab '+(id===n.id?'active':'')+'">'+btn('tab-'+encodeURIComponent(id),item(id).name,'book')+btn('closeTab-'+encodeURIComponent(id),'关闭 '+item(id).name,'close','',true)+'</span>').join('')+btn('openTab','打开文档','plus','',true);
 $('.docTabs').querySelectorAll('.docTab:not(.active) [data-act^="tab-"]').forEach(tab=>{tab.title+=' · 向下拖到屏幕中央分屏'});
 const shared=shell?.querySelector('.sharedEditor .docTabs');if(shared)shared.innerHTML=$('.docTabs').innerHTML;
}
async function switchDoc(doc,index=doc.lastPage||0){
 if(doc===n){if(index!==page)await go(index);return}
 closeEditorMenu(false,true);reviewFromGrid=false;beforeReview=null;
 const request=++session,previous=n;rememberView();clearTimeout(lastPageTimer);await audioInk.finish();
 if(request!==session)return;
 await flushPageWrites(previous);
 if(request!==session)return;
 await ensurePages(doc);
 if(request!==session)return;
 if(!tabs.includes(doc.id))tabs.push(doc.id);
 searchSeq++;searchState=null;highlight=null;n=doc;singlePageFocus=false;zoomLocked=false;page=Math.min(index,doc.pages.length-1);await mount(1,{resume:true});
}
function pointIn(pt,poly){let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [ax,ay]=poly[i],[bx,by]=poly[j];if((ay>pt[1])!==(by>pt[1])&&pt[0]<(bx-ax)*(pt[1]-ay)/(by-ay)+ax)hit=!hit}return hit}
function hitOne(p){const arr=pg().strokes;for(let i=arr.length-1;i>=0;i--){if(!editableStroke(pg(),arr[i]))continue;const b=bounds(arr[i]);if(contains([b[0]-5/z,b[1]-5/z,b[2]+5/z,b[3]+5/z],p))return i}return -1}
function pinch(){const [a,b]=[...pointers.values()];return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,length:Math.max(2,Math.hypot(a.x-b.x,a.y-b.y))}}
let lastWheelTurn=0;
function wheelPage(delta){
 const now=performance.now();if(now-lastWheelTurn<350)return;
 lastWheelTurn=now;go(page+(delta>0?1:-1));
}
function bindSelectionControls(){
 const handle=$('.selectionRotate');
 let rotation;
 const angleAt=e=>{
  const [x,y]=pos(local(e));
  return Math.atan2(y-rotation.center[1],x-rotation.center[0]);
 };
 const update=e=>{
  if(rotation?.pointer!==e.pointerId||gesture!==rotation)return;
  if(Math.hypot(e.clientX-rotation.startX,e.clientY-rotation.startY)<3&&!rotation.dragged)return;
  rotation.dragged=true;
  const delta=angleAt(e)-rotation.start;
  rotation.angle=Math.atan2(Math.sin(delta),Math.cos(delta))*180/Math.PI;
  schedule();
 };
 handle.onpointerdown=e=>{
  if(e.button!==0||pointers.size||gesture||!selectionBox()||tool!=='lasso')return;
  e.preventDefault();cancelAnimationFrame(scrollAnimation);
  const box=selectionBox();
  rotation={mode:'rotateSelection',box,center:selectionCenter(box),indices:new Set(selected),pointer:e.pointerId,angle:0,startX:e.clientX,startY:e.clientY,dragged:false};
  rotation.start=angleAt(e);gesture=rotation;handle.setPointerCapture(e.pointerId);
  handle.focus({preventScroll:true});
 };
 handle.onpointermove=update;
 const finish=(e,cancel=false)=>{
  if(rotation?.pointer!==e.pointerId)return;
  if(!cancel)update(e);
  const done=rotation;rotation=null;
  if(gesture!==done)return;
  gesture=null;
  if(!cancel)rotateSelection(done.dragged?done.angle:15,done.center,done.indices);
  schedule();
 };
 handle.onpointerup=finish;
 handle.onpointercancel=e=>finish(e,true);
 handle.onlostpointercapture=e=>finish(e,true);
 handle.onclick=e=>{if(e.detail===0)rotateSelection(15)};
}
function rotateSelection(angle,center,indices){
 const box=selectionBox();
 if(reading||tool!=='lasso'||!box||Math.abs(angle)<.15)return;
 const ids=indices||new Set(selected);
 const pivot=center||selectionCenter(box);transformSelected(ids,s=>transformObject(s,...pivot,1,angle));
 selected=[...ids];schedule();
}
function bind(){bindSelectionControls();const c=$('#wetInk'),lensCanvas=$('#magnifyInk');
 const localFor=(e,target,rect)=>{
  if(target!==lensCanvas)return local(e,rect);
  const v=local(e,rect||target.getBoundingClientRect()),f=frameFor(page),view=lensView();
  v.x=ox+(f.x+view.x+v.x/view.scale)*z;
  v.y=oy+(f.y+view.y+v.y/view.scale)*z;
  return v;
 };
 hoverRing=$('.penHoverRing');
 c.getContext('2d',{alpha:true,desynchronized:true});
 function penNearby(e,contact=false){
  if(e.pointerType!=='pen')return;
  const now=performance.now(),entering=now>=penPriorityUntil;
  penPriorityUntil=now+penPriorityMs;
  if(detectPen(state)){toolbar();persist().catch(err=>toast(err.message))}
  if(contact||entering)for(const abort of palmHandlers)abort(contact);
 }
 function hover(e){
  penNearby(e);
  if(e.pointerType!=='pen'||e.buttons!==0||reading||curr||(!Object.hasOwn(pens,tool)&&tool!=='eraser'))return;
  const rect=stage().getBoundingClientRect(),scale=e.currentTarget===lensCanvas&&lens?lensView().scale:z;
  const size=Math.max(2,scale*(tool==='eraser'?state.eraserWidth:width));
  hoverRing.style.width=hoverRing.style.height=size+'px';
  hoverRing.style.transform='translate('+(e.clientX-rect.left-size/2)+'px,'+(e.clientY-rect.top-size/2)+'px)';
  hoverRing.hidden=false;
 }
 function sample(e,target,g,up=false){
  g.preview=null;
  if(g.shape){resizeHeld(g,pos(localFor(e,target)));return}
  const rect=target.getBoundingClientRect();
  const convert=ev=>{
   const pt=pos(localFor(ev,target,rect));
   return g.guided?guidePoint(pt,guide):pt;
  };
  for(const event of realEvents(e)){
   if(event.timeStamp<g.lastEventTime)continue;
   const p=convert(event),prev=curr.points.at(-1);
   const dist=Math.hypot(p[0]-prev[0],p[1]-prev[1]);
   if(up&&p[2]===0)p[2]=g.pressure;
   const next=samplePoint([prev[0],prev[1],g.pressure,prev[3]],p,event.timeStamp,g.start,event);
   g.pressure=next[2];g.lastEventTime=event.timeStamp;
   if(dist<.035/g.scale&&Math.abs(next[2]-prev[2])<.008&&next[4]===prev[4]&&next[5]===prev[5])continue;
   g.travel+=dist;curr.points.push(next);
   if(!up)armHold(g,next);
  }
  g.predictions=!up&&g.lod&&!g.guided?predictedPoints(e,curr.points,g.start,convert,g.scale):[];
  clearTimeout(predictionTimer);
  if(g.predictions.length)predictionTimer=setTimeout(()=>{
   if(gesture===g&&!g.shape){g.predictions=[];g.preview=null;scheduleInput()}
  },36);
 }
 c.oncontextmenu=e=>e.preventDefault();
 c.onpointerenter=hover;c.onpointerleave=e=>{if(e.pointerType==='pen'){penPriorityUntil=performance.now()+penPriorityMs;if(hoverRing)hoverRing.hidden=true}};
 c.onwheel=e=>{e.preventDefault();if(gesture||positionLocked())return;const p=local(e);if(e.ctrlKey||e.metaKey)zoomAt(Math.exp(-Math.max(-80,Math.min(80,e.deltaY))*.0026),p.x,p.y);else if(!continuous()&&Math.abs(e.deltaX)>Math.max(35,Math.abs(e.deltaY)*1.4)&&pg().type!=='infinite'){wheelPage(e.deltaX)}else{ox-=e.deltaX;oy-=e.deltaY;restrictScroll();updateCurrent();schedule()}};c.addEventListener('wheel',c.onwheel,{passive:false});c.onwheel=null;
 c.onpointerdown=e=>{
  if(gesture?.mode==='rotateSelection')return;
  penNearby(e,true);hoverRing.hidden=true;
  if(palmContact(e)||e.pointerType==='touch'&&penContacts.size){
   // Rejected touches must not activate the other pane or focus its desk.
   e.preventDefault();e.stopPropagation();return;
  }
  if(e.pointerType==='mouse'&&e.button!==0&&e.button!==1)return;
  const target=e.currentTarget,detail=target===lensCanvas;
  if(detail&&(!lens||pointers.size||e.button===1))return;
  if(!detail&&[...pointers.values()].some(p=>p.detail))return;
  if(e.pointerType==='touch'&&[...pointers.values()].some(v=>v.type==='pen'))return;
  cancelAnimationFrame(scrollAnimation);
  if(e.pointerType==='pen'){
   if(pointers.size)return;
   penContacts.add(root);
  }
  const v=localFor(e,target);v.detail=detail;pointers.set(e.pointerId,v);target.setPointerCapture(e.pointerId);
  if(pointers.size===2){resetWet();curr=null;gesture={mode:'pinch',...pinch(),base:pinch().length,applied:0};schedule();return}
  if(pointers.size>2)return;
  const pan=()=>{gesture={mode:'pan',x:v.x,y:v.y,startX:v.x,startY:v.y,ox,oy}};
  const touchNav=e.pointerType==='touch'&&fingerNavigates(state,performance.now(),penPriorityUntil);
  const navigate=reading||touchNav||!locateLens&&tool==='hand';
  if(e.button===1){pan();return}
  const x=(v.x-ox)/z,y=(v.y-oy)/z;
  const hit=frames.find(f=>f.paper.type==='infinite'||contains([f.x,f.y,f.x+f.paper.w,f.y+f.paper.h],[x,y]));
  if(!hit){pan();return}
  const locating=locateLens;setCurrent(hit.index);
  const p=pos(v);
  const paper=pg();
  const mask=maskAt(paper,p,queryPageInk(paper,[p[0],p[1],p[0],p[1]]));
  if(mask){
   const press={mode:'maskPress',mask,startX:e.clientX,startY:e.clientY,begin:startTool};
   gesture=press;clearTimeout(holdTimer);
   holdTimer=setTimeout(()=>{
    if(gesture!==press||paper!==pg())return;
    press.mode='maskMenu';
    const editable=layerEditable(paper,strokeLayer(mask));
    const dlg=modal('复习遮盖','<button type="button" class="menu" data-mask-delete'+(editable?'':' disabled')+'>'+icon('trash',18)+' 删除遮盖</button>'+
     (editable?'':'<p class="detail">此图层已锁定</p>'));
    dlg.querySelector('[data-mask-delete]').onclick=()=>{
     if(n&&paper===pg()&&layerEditable(paper,strokeLayer(mask))){revealed.delete(mask);removeInk([mask])}
     close();
    };
   },550);
   return;
  }
  startTool();
  function startTool(){
   if(audioInk.inReplay()){if(!audioInk.tap(pg(),p,7/z))pan();return}
   if(navigate){pan();return}
   if(detail&&!Object.hasOwn(pens,tool)&&tool!=='eraser')return;
   if(locating&&!detail){openLensAt(p);return}
   if(tool==='positionGuide'&&guide){gesture={mode:'guide',start:p,original:guide.points};return}
   if(tool==='revealTool'){pan();return}
   if(['maskRegion','extract'].includes(tool)){
    if(tool==='extract'&&!layerShown(pg(),'pdf'))return toast('请先显示 PDF 原文图层');
    gesture={mode:'region',start:p,end:p};schedule();return;
   }
   if(tool==='copySelectionImage'){gesture={mode:'copySelectionImage',path:[p]};schedule();return}
   if(tool==='place'&&pending){
    // A second finger can still turn this contact into a pinch.
    if(e.pointerType==='touch')gesture={mode:'placeTap',paper,item:pending,p,startX:e.clientX,startY:e.clientY};
    else placeAt(p);
    return;
   }
   if(tool==='lasso'){if(contains(selectionBox(),p))gesture={mode:'move',start:p,dx:0,dy:0};else{selected=[];gesture={mode:'lasso',path:[p]}}schedule();return}
   const t=e.pointerType==='pen'&&(e.button===5||(e.buttons&32)!==0||e.button===2)?'eraser':tool;
   const keys=inkLayerKeys(pg()),custom=pg().activeLayer;
   const eraseLayers=t==='eraser'?(custom?[custom]:keys).filter(key=>layerEditable(pg(),key)):null;
   if(eraseLayers&&!eraseLayers.length||!eraseLayers&&!layerEditable(pg(),custom||strokeLayer({tool:t})))return toast('请先显示并解锁要编辑的图层');
   if(t==='eraser'&&state.eraserMode==='stroke'){
    const eraser=new StrokeEraser(pg(),state.eraserWidth);eraser.sweep(p,p);
    gesture={mode:'wholeErase',eraser,last:p};schedule();return;
   }
   const guided=guide&&Object.hasOwn(pens,t);
   const first=samplePoint(null,guided?guidePoint(p,guide):p,e.timeStamp,e.timeStamp,e);
   curr={tool:t,...(custom&&!eraseLayers?{layer:custom}:{}),...(eraseLayers&&eraseLayers.length<keys.length?{eraseLayers}:{}),color,page:pg().id,smoothing,...(Object.hasOwn(pens,t)&&alpha!==null?{alpha}:{}),w:t==='eraser'?state.eraserWidth:width,points:[t==='wireLink'?snapPoint(p,pg().strokes,20/z):first]};
   Object.assign(curr,audioInk.stamp(pg(),t));
   gesture={mode:'ink',guided,start:e.timeStamp,lastEventTime:e.timeStamp,pressure:first[2],scale:detail?lensView().scale:z,travel:0,predictions:[],
    lod:Object.hasOwn(pens,t)};
   armHold(gesture,first);scheduleInput()
  }
 };
 const movedFromPress=(e,g)=>realEvents(e).some(ev=>Math.hypot(ev.clientX-g.startX,ev.clientY-g.startY)>6);
 function beginMaskDrag(e){
  const g=gesture;
  if(g?.mode!=='maskPress')return false;
  if(!movedFromPress(e,g))return false;
  clearTimeout(holdTimer);gesture=null;g.begin();return true;
 }
 c.onpointermove=e=>{
  if(e.pointerType==='pen'){if(e.buttons===0&&!pointers.has(e.pointerId)){hover(e);return}penNearby(e)}
  if(!pointers.has(e.pointerId))return;
  if(palmContact(e)){finish(e,true);return}
  beginMaskDrag(e);
  if(!gesture||gesture.mode==='maskPress'||gesture.mode==='maskMenu')return;
  const target=e.currentTarget,v=localFor(e,target);v.detail=target===lensCanvas;pointers.set(e.pointerId,v);const p=pos(v),g=gesture;
  if(g.mode==='placeTap'){g.dragged||=movedFromPress(e,g);return}
  if(g.mode==='pinch'&&pointers.size>=2){if(positionLocked())return;const a=pinch();const gap=Math.log(a.length/g.base),desired=Math.sign(gap)*Math.max(0,Math.abs(gap)-.055)*.58;const delta=Math.max(-.055,Math.min(.055,desired-g.applied));zoomAt(Math.exp(delta),g.x,g.y);g.applied+=delta;ox+=a.x-g.x;oy+=a.y-g.y;Object.assign(g,a);restrictScroll()}
  else if(g.mode==='pan'){if(positionLocked())return;ox+=v.x-g.x;oy+=v.y-g.y;g.x=v.x;g.y=v.y;restrictScroll()}
  else if(g.mode==='guide'){guide.points=g.original.map(([x,y])=>[x+p[0]-g.start[0],y+p[1]-g.start[1]]);}
  else if(g.mode==='move'){g.dx=p[0]-g.start[0];g.dy=p[1]-g.start[1]}
  else if(g.mode==='wholeErase'){
   const rect=target.getBoundingClientRect();
   for(const sample of realEvents(e)){
    const next=pos(localFor(sample,target,rect));g.eraser.sweep(g.last,next);g.last=next;
   }
  }
  else if(g.mode==='lasso'||g.mode==='copySelectionImage')g.path.push(p);
  else if(g.mode==='region')g.end=p;
  else if(g.mode==='ink'&&curr){sample(e,target,g);scheduleInput();return}
  schedule()
 };
 const finish=(e,cancel=false)=>{
  if(!pointers.has(e.pointerId))return;
  cancel=cancel||palmContact(e);
  if(!cancel&&gesture?.mode==='maskPress'){
   if(beginMaskDrag(e)){if(gesture&&gesture.mode!=='ink')c.onpointermove(e)}
   else{
    const mask=gesture.mask;
    if(revealed.has(mask))revealed.delete(mask);else revealed.add(mask);
    inkCache=null;schedule();
   }
  }
  const g=gesture;pointers.delete(e.pointerId);
  if(e.pointerType==='pen'){penContacts.delete(root);penPriorityUntil=performance.now()+penPriorityMs}
  clearTimeout(holdTimer);if(cancel)resetWet();
  if(!cancel&&g?.mode==='placeTap'&&g.paper===pg()&&g.item===pending&&!g.dragged&&!movedFromPress(e,g))placeAt(g.p);
  if(g?.mode==='pinch'&&pointers.size){const v=[...pointers.values()][0];gesture={mode:'pan',x:v.x,y:v.y};return}
  if(g?.mode==='pan'||g?.mode==='pinch'){
   if(!cancel&&!positionLocked()&&g.mode==='pan'&&!continuous()&&pg().type!=='infinite'){
    const dx=g.x-g.startX,dy=g.y-g.startY;
    if(Math.abs(dx)>Math.max(64,Math.abs(dy)*1.5)&&pg().w*z<=stage().clientWidth+2){
     ox=g.ox;oy=g.oy;schedule();go(page+(dx<0?1:-1));gesture=null;return;
    }
   }
   restrictScroll();updateCurrent();
  }
  if(!cancel&&g?.mode==='region'){
   const r=region(g.start,pos(localFor(e,e.currentTarget)));
   if(r.width>4&&r.height>4){
    if(tool==='maskRegion'){
     const paper=pg(),add=addStrokes([{tool:'mask',color:'#334765',...r}],paper.strokes.length);
     if(layerEditable(paper,'masks'))executeInk(add);
     else{
      const layers=readLayers({...paper.layers,masks:{visible:true,locked:false}},paper);
      executeInk({type:'batch',commands:[{type:'updateLayers',before:{layers:paper.layers},after:{layers}},add]});
     }
    }
    else extractPdfRegion(n,pg(),r).catch(e=>toast(e.message));
   }
  }
  let finishedErase=false;
  if(!cancel&&g?.mode==='wholeErase'){
   const end=pos(localFor(e,e.currentTarget));g.eraser.sweep(g.last,end);
   if(g.eraser.removed.size)removeInk(g.eraser.removed);
   finishedErase=true;
  }
  if(!cancel&&g?.mode==='ink'&&curr){
   sample(e,e.currentTarget,g,true);
   if(g.lod)drawWet();
   finishedErase=curr.tool==='eraser';
   const s=curr;curr=null;
   if(s.tool==='wireLink'){
    s.points=[s.points[0],snapPoint(s.points.at(-1),pg().strokes,20/z)];
    s.links=s.points.map(p=>snapTerminal(p,pg().strokes,1/z));
   }
   delete s.page;addInk([s]);
  }
  if(!cancel&&g?.mode==='move'&&(Math.abs(g.dx)+Math.abs(g.dy)>.1)){const ids=[...selected];transformSelected(ids,s=>shift(s,g.dx,g.dy));selected=ids}
  if(!cancel&&g?.mode==='copySelectionImage'&&g.path.length>2)copyRegion(n,pg(),g.path).catch(e=>toast(e.message));
  if(!cancel&&g?.mode==='lasso'){const last=g.path[g.path.length-1],len=g.path.reduce((sum,v,i)=>sum+(i?Math.hypot(v[0]-g.path[i-1][0],v[1]-g.path[i-1][1]):0),0);if(len<8/z){const id=hitOne(last);selected=id<0?[]:[id]}else selected=pg().strokes.map((s,i)=>{if(!editableStroke(pg(),s))return -1;const b=bounds(s);return (s.points?.some(p=>pointIn(mapPoint(s.matrix,p),g.path))||pointIn([(b[0]+b[2])/2,(b[1]+b[3])/2],g.path))?i:-1}).filter(i=>i>=0);}
  curr=null;gesture=null;
  if(finishedErase&&tool==='eraser'&&state.eraserAutoPen)setTool(lastPenKind);
  schedule()
 };c.onpointerup=e=>finish(e);c.onpointercancel=c.onlostpointercapture=e=>finish(e,true);
 for(const event of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','pointerenter','pointerleave'])lensCanvas['on'+event]=c['on'+event];
}
function place(obj){pending=obj;tool='place';selected=[];close();toolbar();toast('轻点纸面选择插入位置')}
function placeAt(p){
 if(pending.objects)return pasteAt(p);
 const placed={...pending,x:p[0],y:p[1],...(pending.tool==='circuit'?{objectId:uid()}: {})};
 if(pg().activeLayer)placed.layer=pg().activeLayer;
 if(!layerEditable(pg(),strokeLayer(placed)))return toast('请先显示并解锁要编辑的图层');
 addInk([placed]);setTool('lasso');
}
function previewMenu(title,body){
 modal(title,'<div class="previewGrid">'+body+'</div>');drawPreviews($('#dialog'));
}
function shapeDialog(){
 previewMenu('图形',Object.entries(shapeTools).map(([k,v])=>choice('tool-'+k,v,objectArt(k),lastShape===k)).join(''));
}
function parameterAnchor(action){
 const selector='.bar [data-act="'+action+'"]';
 return [shell?.querySelector('.sharedEditor '+selector),root.querySelector(selector)].find(b=>b?.getClientRects().length);
}
function pensDialog(marker=false){
 const action=marker?'marker':'pens',anchor=parameterAnchor(action);
 if(!anchor)return;
 close();
 const kind=marker?'marker':lastWritingKind;
 if(tool!==kind)selectDockInk(kind);

 openInkParameters({anchor,mode:marker?'marker':'pen',title:marker?'荧光笔设置':'书写笔设置',
  initial:{kind,color,width,opacity:Math.round(100*(alpha??(kind==='marker'?.3:kind==='pencil'?.68:1))),penOnly:!!state.penOnly},
  kinds:pens,colors:marker?[...markerPalette,['橙','#efab68'],['紫','#bb9bd7']]:colors,
  onChange:v=>{
   if(v.kind!==tool)smoothing=.5;
   color=v.color;width=v.width;alpha=v.opacity/100;if(v.penOnly!==!!state.penOnly)changePenOnly(v.penOnly);setTool(v.kind);
  },
  onFavorite:()=>editorAction('pin').catch(e=>toast(e.message)),onFavorites:quickPens});
}
function eraserDialog(){
 const anchor=parameterAnchor('eraser');
 if(!anchor)return;
 close();if(tool!=='eraser')setTool('eraser');
 let saved=[state.eraserWidth,state.eraserMode,!!state.eraserAutoPen].join();
 openInkParameters({anchor,mode:'eraser',title:'橡皮设置',
  initial:{width:state.eraserWidth,eraseMode:state.eraserMode,autoPen:!!state.eraserAutoPen},
  onChange:v=>{state.eraserWidth=v.width;state.eraserMode=v.eraseMode;state.eraserAutoPen=v.autoPen},
  onCommit:v=>{const key=[v.width,v.eraseMode,v.autoPen].join();if(key!==saved){saved=key;persist().catch(()=>{})}}});
}
function insertDialog(){
 const entries=[['text','文字'],['formula','数学公式'],['graph','函数图像'],['circuit','电路元件'],['image','图片'],['stickers','表情'],...Object.entries(extras)];
 previewMenu('插入到页面',entries.map(([k,v])=>choice('insert-choice-'+k,v,objectArt(k,k==='circuit'?'R':''),lastInsert===k)).join(''));
}
function graphControls(){
 return '<div class="graphPresets">'+[['sin','正弦'],['step','阶跃'],['pulse','矩形脉冲'],['impulse','冲激示意'],['spectrum','矩形脉冲频谱']].map(([key,label])=>'<button type="button" class="secondary" data-wave="'+key+'">'+label+'</button>').join('')+'</div><div class="graphParams"><label>幅值 A<input id="waveA" type="number" value="1" step=".1"></label><label>频率 f<input id="waveF" type="number" value="1" min=".01" step=".01"></label><label>相位 φ<input id="waveP" type="number" value="0" step=".1"></label></div><label><input id="compareCos" type="checkbox"> 正弦／余弦对照</label><label><input id="graphMarks" type="checkbox"> 标出近似交点和极值</label><div class="graphLegend"></div>';
}
function configureWave(input,render,initial){
 const options=$('.graphPresets');let wave=null;
 const write=()=>{
  if(!wave)return;
  const a=$('#waveA').valueAsNumber,f=$('#waveF').valueAsNumber,p=$('#waveP').valueAsNumber;
  if(![a,f,p].every(Number.isFinite)||f<=0)return;
  const phase='2*pi*'+f+'*x+('+p+')';
  input.value=({
   sin:a+'*sin('+phase+')'+($('#compareCos').checked?'\n'+a+'*cos('+phase+')':''),
   step:a+'*step('+f+'*x+('+p+'))',
   pulse:a+'*pulse('+f+'*x+('+p+'))',
   impulse:a+'*impulse('+f+'*x+('+p+'))',
   spectrum:a+'*sinc('+f+'*x+('+p+'))'
  })[wave];render();
 };
 options.onclick=e=>{const b=e.target.closest('[data-wave]');if(b){wave=b.dataset.wave;write()}};
 for(const id of ['waveA','waveF','waveP'])$('#'+id).oninput=write;
 $('#compareCos').onchange=()=>{wave='sin';write()};
 $('#graphMarks').checked=Boolean(initial?.marks);$('#graphMarks').onchange=render;
 input.oninput=()=>{wave=null;render()};
}
function favoriteShelf(){
 return '<section class="insertFavorites" aria-label="常用选项"><div class="favoriteHead"><strong>常用</strong><span></span><button type="button" class="secondary" data-favorite-add>＋ 加入常用</button></div><div class="favoriteList"></div></section>';
}
async function updatePresets(next){
 const prior=state.insertPresets;state.insertPresets=next;
 try{await persist()}catch(e){if(state.insertPresets===next)state.insertPresets=prior;throw e}
}
function wireFavorites(kind,read,apply){
 const root=$('.insertFavorites'),list=root.querySelector('.favoriteList'),add=root.querySelector('[data-favorite-add]');
 function render(){
  const rows=state.insertPresets.favorites[kind]||[];
  root.querySelector('.favoriteHead span').textContent=rows.length+' / '+favoriteLimit;
  list.innerHTML=rows.map(({label},i)=>'<span class="favoritePill"><button type="button" data-favorite="'+i+'" title="'+esc(label)+'">'+esc(label)+'</button><button type="button" data-unfavorite="'+i+'" aria-label="移除常用 '+esc(label)+'">'+icon('close',12)+'</button></span>').join('');
 }
 add.onclick=async()=>{
  const presets=state.insertPresets,rows=presets.favorites[kind]||[];
  try{
   const entry=read();
   if(rows.some(x=>JSON.stringify(x.value)===JSON.stringify(entry.value)))return toast('已在常用选项中');
   if(rows.length>=favoriteLimit)return toast('常用选项已满，移除一项后即可添加');
   add.disabled=true;
   await updatePresets({...presets,favorites:{...presets.favorites,[kind]:[...rows,entry]}});
   render();
  }catch(e){toast(e.message)}finally{add.disabled=false}
 };
 list.onclick=async e=>{
  const remove=e.target.closest('[data-unfavorite]'),button=e.target.closest('[data-favorite]');
  const presets=state.insertPresets,rows=presets.favorites[kind]||[];
  if(button){const row=rows[+button.dataset.favorite];if(row)apply(row.value,row.label);return}
  if(!remove||remove.disabled)return;
  remove.disabled=true;
  try{await updatePresets({...presets,favorites:{...presets.favorites,[kind]:rows.filter((_,i)=>i!==+remove.dataset.unfavorite)}});render()}
  catch{remove.disabled=false}
 };
 render();
}
function entryLabel(s){return s.trim().replace(/\s+/g,' ').slice(0,60)}
async function loadInsertPicture(file,compact=false){
 if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('请选择 PNG、JPEG 或 WebP 图片');
 const bitmap=await createImageBitmap(file);
 try{
  const scale=Math.min(1,260/bitmap.width,280/bitmap.height),width=bitmap.width*scale,height=bitmap.height*scale;
  if(!compact)return {src:await fileURL(file),width,height};
  const preview=document.createElement('canvas'),ratio=Math.min(1,520/Math.max(bitmap.width,bitmap.height));
  preview.width=Math.max(1,Math.round(bitmap.width*ratio));preview.height=Math.max(1,Math.round(bitmap.height*ratio));
  preview.getContext('2d').drawImage(bitmap,0,0,preview.width,preview.height);
  return {src:preview.toDataURL('image/webp',.9),width:Math.min(1,165/width,140/height)*width,height:Math.min(1,165/width,140/height)*height};
 }finally{bitmap.close()}
}
function imageDialog(){
 modal('插入图片',btn('stickers','表情与贴图','face','secondary')+'<form id="imageInsert"><label for="insertPhoto">从本机选图</label><input id="insertPhoto" type="file" accept="image/png,image/jpeg,image/webp"><img class="presetPhoto" id="presetPhoto" alt="图片预览" hidden>'+favoriteShelf()+'<div class="foot"><button class="primary">选择放置位置</button></div></form>');
 const form=$('#imageInsert'),file=$('#insertPhoto'),preview=$('#presetPhoto');
 let value,label,sequence=0;
 function show(p,name){value=p;label=name;preview.src=p.src;preview.hidden=false}
 function current(){if(!value)throw Error('请先选择图片');return {value,label}}
 file.onchange=async()=>{
  const token=++sequence;
  try{const f=file.files[0];if(!f)return;const p=await loadInsertPicture(f);if(token===sequence)show(p,entryLabel(f.name)||'图片')}
  catch(e){toast(e.message)}
 };
 wireFavorites('image',current,(p,name)=>{sequence++;file.value='';show(p,name)});
 form.onsubmit=e=>{e.preventDefault();try{place({tool:'image',...current().value})}catch(err){toast(err.message)}};
}
async function stickersDialog(){
 modal('表情与贴图','<div class="emojiGrid">'+emojiChoices.map(([symbol,label],i)=>'<button type="button" data-emoji="'+i+'" aria-label="'+label+'">'+symbol+'</button>').join('')+'</div><div class="group stickerGroup"><h3>常驻表情</h3><div class="stickerGrid"></div><label for="stickerFile">导入表情图片</label><input id="stickerFile" type="file" accept="image/png,image/jpeg,image/webp"><div class="stickerImport" hidden><img class="presetPhoto" alt="待插入表情"><label><input type="checkbox" checked> 保存到常驻表情</label><button type="button" class="primary">选择放置位置</button></div></div>');
 const root=$('.stickerGroup'),shelf=root.querySelector('.stickerGrid'),file=root.querySelector('input[type=file]');
 const insert=root.querySelector('.stickerImport'),action=insert.querySelector('button'),pin=insert.querySelector('input');
 let rows=[],current=null,version=0;
 $('.emojiGrid').onclick=e=>{
  const choice=e.target.closest('[data-emoji]');
  if(choice)place({tool:'text',text:emojiChoices[+choice.dataset.emoji][0],fontSize:46,color:'#26364a'});
 };
 const render=()=>{shelf.innerHTML=rows.length?rows.map((row,i)=>'<div class="stickerTile"><button type="button" data-sticker="'+i+'" aria-label="插入 '+esc(row.name)+'"><img alt="" src="'+esc(row.src)+'"></button><button type="button" class="iconbtn" data-remove-sticker="'+i+'" aria-label="删除 '+esc(row.name)+'">'+icon('close',14)+'</button></div>').join(''):'<p class="detail">尚无常驻表情</p>'};
 file.disabled=true;
 try{rows=await loadLocalPreference('stickers')||[];if(!root.isConnected)return;render()}catch{if(root.isConnected)toast('无法读取常驻表情')}
 finally{file.disabled=false}
 async function update(next){await saveLocalPreference('stickers',next);rows=next;if(root.isConnected)render()}
 file.onchange=async()=>{
  const selected=file.files[0],seq=++version;
  current=null;insert.hidden=true;
  if(!selected)return;
  try{
   if(selected.size>15*1024*1024)throw Error('请选择小于 15 MB 的图片');
   const image=await loadInsertPicture(selected,true);if(seq!==version||!root.isConnected)return;
   current={...image,name:entryLabel(selected.name)||'自定义表情'};
   insert.querySelector('img').src=image.src;insert.hidden=false;
  }catch(err){if(seq===version&&root.isConnected)toast(err.message)}
 };
 action.onclick=async()=>{
  if(!current)return;
  const sticker=current;
  action.disabled=true;file.disabled=true;
  try{
   if(pin.checked&&!rows.some(row=>row.src===sticker.src)){
    if(rows.length>=30)throw Error('最多保存 30 个常驻表情，可取消常驻后直接插入');
    await update([...rows,sticker]);
   }
   if(root.isConnected)place({tool:'image',src:sticker.src,width:sticker.width,height:sticker.height});
  }catch(err){if(root.isConnected)toast(err.message)}
  finally{action.disabled=false;file.disabled=false}
 };
 shelf.onclick=async e=>{
  const add=e.target.closest('[data-sticker]'),remove=e.target.closest('[data-remove-sticker]');
  if(add){const {src,width,height}=rows[+add.dataset.sticker];place({tool:'image',src,width,height})}
  if(remove&&!remove.disabled){
   for(const b of shelf.querySelectorAll('button'))b.disabled=true;
   try{await update(rows.filter((_,i)=>i!==+remove.dataset.removeSticker))}
   catch{for(const b of shelf.querySelectorAll('button'))b.disabled=false;toast('移除表情失败')}
  }
 };
}
function customCircuitDialog(previous,backToPicker){
 const label=previous?'编辑自定义元件':'新建自定义元件';
 modal(label,'<form id="customCircuitForm"><label for="customCircuitName">元件名称</label><input id="customCircuitName" required maxlength="32" value="'+esc(previous?.name||'')+'" placeholder="例如 74HC595 模块"><label for="customCircuitImage">元件图片</label><input id="customCircuitImage" type="file" accept="image/png,image/jpeg,image/webp" '+(previous?'':'required')+'><img class="presetPhoto" id="customCircuitPreview" alt="元件图片预览" hidden><div class="foot"><button type="button" data-custom-back>返回</button><button class="primary">保存元件</button></div></form>');
 const form=$('#customCircuitForm'),file=$('#customCircuitImage'),preview=$('#customCircuitPreview');
 const show=src=>{preview.src=src;preview.hidden=false};
 let picture=previous,sequence=0,loading=false;
 if(picture)show(picture.src);
 form.querySelector('[data-custom-back]').onclick=()=>backToPicker();
 file.onchange=async()=>{
  const token=++sequence;loading=true;
  try{if(file.files[0]){const img=await loadInsertPicture(file.files[0],true);if(token===sequence){picture=img;show(img.src)}}}
  catch(e){if(token===sequence){file.value='';toast(e.message)}}finally{if(token===sequence)loading=false}
 };
 form.onsubmit=async e=>{
  e.preventDefault();
  const name=$('#customCircuitName').value.trim(),submit=form.querySelector('[type=submit], .primary');
  if(!name||!picture||!isPicture(picture.src)||loading)return toast('请填写名称并等待图片载入');
  const presets=state.insertPresets,kind=previous?.kind||'custom-'+uid(),{src,width,height}=picture;
  const record={kind,name,src,width,height};
  const custom=previous?presets.custom.map(p=>p.kind===kind?record:p):[...presets.custom,record];
  const circuit=presets.favorites.circuit?.map(row=>row.value.kind===kind?{...row,label:name}:row);
  submit.disabled=true;
  try{await updatePresets({...presets,custom,favorites:circuit?{...presets.favorites,circuit}:presets.favorites});if(form.isConnected)backToPicker({kind,angle:0})}
  catch{submit.disabled=false}
 };
 $('#customCircuitName').focus();
}
function circuitPicker(initial){
 return '<div class="circuitTabs" role="group" aria-label="元件分类">'+[['gates',circuitGroups.gates],['other',circuitGroups.other],['custom',['自定义']]].map(([key,[label]])=>
  '<button type="button" data-circuit-group="'+key+'">'+label+'</button>').join('')+'</div>'+
  '<div class="previewGrid circuitGrid" aria-label="可用元件"></div><div class="customCircuitActions" hidden></div><input type="hidden" id="input" value="'+esc(initial)+'">'+
  '<div class="circuitControls"><div><label for="angle">旋转角度</label><select id="angle">'+[0,90,180,270].map(deg=>'<option value="'+deg+'">'+deg+'°</option>').join('')+
  '</select><p class="detail" id="circuitInfo"></p></div><canvas width="340" height="260" id="anglePreview" aria-label="元件与旋转预览"></canvas></div>';
}
function configureCircuitPicker(input,older,initial,backToPicker){
 const dialog=$('#dialog'),angle=$('#angle'),c=$('#anglePreview'),ctx=c.getContext('2d');
 const grid=$('.circuitGrid'),tabs=[...dialog.querySelectorAll('[data-circuit-group]')],actions=$('.customCircuitActions');
 const customFor=k=>state.insertPresets.custom.find(part=>part.kind===k)||(older?.kind===k&&older.src?older:null);
 const groupOf=k=>k.startsWith('custom-')?'custom':circuitGroup(k);
 function choiceValue(){return {kind:input.value,angle:+angle.value}}
 const render=()=>{
  const kind=input.value,part=customFor(kind);
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,c.width,c.height);
  $('#circuitInfo').textContent=part?.name||circuitDescription(kind);
  if(!kind)return;
  const [w,h]=circuitBounds(kind,part),rotated=Number(angle.value)%180;
  const scale=Math.min(158/(rotated?h:w),119/(rotated?w:h)),key=kind+':'+angle.value;
  function paint(){
   if(!c.isConnected||key!==input.value+':'+angle.value)return;
   ctx.setTransform(scale,0,0,scale,c.width/2,c.height/2);
   stroke(ctx,{...part,tool:'circuit',kind,angle:+angle.value,color:older?.color||color,w:2,x:0,y:0});
  }
  if(part?.src)imageOf(part.src).done.then(paint).catch(()=>{});else paint();
 };
 const showGroup=group=>{
  for(const tab of tabs)tab.setAttribute('aria-pressed',String(tab.dataset.circuitGroup===group));
  const custom=state.insertPresets.custom,old=older?.src&&!custom.some(p=>p.kind===older.kind)?[older]:[];
  const entries=group==='custom'?[...custom,...old].map(p=>[p.kind,p.name]):group==='chips'?[[input.value,circuitGroups.chips[1][input.value]]]:Object.entries(circuitGroups[group][1]);
  if(!entries.some(([key])=>key===input.value))input.value=entries[0]?.[0]||'';
  grid.innerHTML=entries.map(([k,label])=>{
   const part=customFor(k),art=part?'<span class="sample customPartThumb"><img alt="" src="'+esc(part.src)+'"></span>':objectArt('circuit',k);
   return '<button type="button" class="previewChoice" aria-pressed="'+(k===input.value)+'" data-kind="'+esc(k)+'">'+art+'<span>'+esc(label)+'</span></button>';
  }).join('');
  actions.hidden=group!=='custom';
  actions.innerHTML=group==='custom'?'<button type="button" class="secondary" data-custom-new>＋ 新建自定义元件</button>'+ (custom.some(p=>p.kind===input.value)?'<button type="button" data-custom-edit>编辑此元件</button>':''):'';
  actions.querySelector('[data-custom-new]')?.addEventListener('click',()=>customCircuitDialog(null,v=>backToPicker(v||{kind:input.value||'custom-',angle:+angle.value})));
  actions.querySelector('[data-custom-edit]')?.addEventListener('click',()=>customCircuitDialog(customFor(input.value),v=>backToPicker(v||choiceValue())));
  drawPreviews(grid);render();
 };
 angle.value=initial?.angle??older?.angle??0;angle.onchange=render;
 tabs.forEach(tab=>tab.onclick=()=>showGroup(tab.dataset.circuitGroup));
 grid.onclick=e=>{
  const choice=e.target.closest('[data-kind]');if(!choice)return;
  input.value=choice.dataset.kind;showGroup(groupOf(input.value));
  grid.querySelector('[aria-pressed="true"]')?.focus();
 };
 dialog.querySelector('header').classList.add('circuitHeader');
 showGroup(groupOf(input.value));
 return {
  value:choiceValue,
  custom:()=>customFor(input.value),
  apply:v=>{input.value=v.kind;angle.value=v.angle;showGroup(groupOf(input.value))},
  label:()=>customFor(input.value)?.name||Object.values(circuitGroups).find(([,entries])=>Object.hasOwn(entries,input.value))?.[1][input.value]
 };
}
function editObject(kind,index=null,initial=null){
 const older=index===null?null:pg().strokes[index];
 const input=kind==='circuit'
  ?circuitPicker(initial?.kind||older?.kind||'and')
  :'<label for="input">'+({formula:'LaTeX 公式',text:'文字内容',graph:'函数 y = f(x)'})[kind]+'</label><textarea id="input" required maxlength="'+(kind==='graph'?1000:1000)+'"></textarea>';
 const previewMarkup=kind==='formula'?'<div class="formPreview" id="mathPreview"></div>':kind==='graph'?'<div class="formPreview"><canvas width="260" height="170" id="graphPreview" aria-label="函数图像预览"></canvas></div><label for="graphRange">坐标范围 xmin xmax ymin ymax</label><input id="graphRange" value="-5, 5, -3.75, 3.75"><p class="detail">支持 x、四则运算、幂、sin、cos、tan、exp、ln、sqrt。每行一个函数，最多五条。冲激以窄三角峰示意。</p>'+graphControls():kind==='text'?'<div class="formPreview" id="textPreview">Aa</div>':'';
 modal(({formula:'数学公式',text:'文字',graph:'函数图像',circuit:'电路元件'})[kind],'<form id="objForm">'+input+previewMarkup+favoriteShelf()+'<div class="foot"><button class="primary">'+(older?'保存修改':'选择放置位置')+'</button></div></form>');
 const inputEl=$('#input');
 let circuit;
 if(kind==='circuit'){
  circuit=configureCircuitPicker(inputEl,older,initial,v=>editObject(kind,index,v));
  wireFavorites(kind,()=>{
   const label=circuit.label();if(!label)throw Error('请先选择元件');
   return {label,value:circuit.value()};
  },circuit.apply);
 }
 else{
  inputEl.value=older?.tex??older?.text??older?.expressions?.join('\n')??older?.expr??({formula:'\\frac{a}{b}',graph:'sin(x)',text:''})[kind];
  const render=()=>{
   if(kind==='formula')window.katex.render(inputEl.value,$('#mathPreview'),{throwOnError:false,trust:false});
   else if(kind==='text')$('#textPreview').textContent=inputEl.value||'Aa';
   else{
    const c=$('#graphPreview'),ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);
    try{
     const config=functionSettings(inputEl.value,$('#graphRange').value,plot);
     stroke(ctx,{tool:'graph',...config,marks:$('#graphMarks').checked,color:older?.color||color,w:2,x:130,y:85});
     $('.graphLegend').innerHTML=config.expressions.map((f,i)=>'<span><i style="background:'+(config.expressions.length===1?(older?.color||color):graphColors[i])+'"></i>'+esc(f)+'</span>').join('');
    }catch{$('.graphLegend').textContent=''}
   }
  };
  if(kind==='graph'){const range=$('#graphRange');range.value=(older?.range||[-5,5,-3.75,3.75]).join(', ');range.oninput=render;configureWave(inputEl,render,older)}else inputEl.oninput=render;render();
  wireFavorites(kind,()=>{
   const text=inputEl.value.trim();if(!text)throw Error('请先输入内容');
   const value={text};
   if(kind==='graph'){
    const config=functionSettings(text,$('#graphRange').value,plot);
    value.text=config.expressions.join('\n');value.range=config.range;value.marks=$('#graphMarks').checked;
   }
   if(kind==='formula')window.katex.renderToString(text,{throwOnError:true,trust:false});
   return {label:entryLabel(value.text),value};
  },value=>{
   inputEl.value=value.text;
   if(kind==='graph'){$('#graphRange').value=value.range.join(', ');$('#graphMarks').checked=Boolean(value.marks)}
   inputEl.oninput();
  });
 }
 inputEl.focus();$('#objForm').onsubmit=async e=>{e.preventDefault();const val=inputEl.value.trim();if(!val)return toast('请先选择或输入内容');try{const c=older?.color||color;let obj={tool:kind,w:2,color:c};
  if(kind==='formula')Object.assign(obj,{tex:val},await formulaImage(val,c));else if(kind==='text')obj.text=val.replace(/\n/g,' ');else if(kind==='graph')Object.assign(obj,functionSettings(val,$('#graphRange').value,plot),{marks:$('#graphMarks').checked});else{
   const part=circuit.custom();Object.assign(obj,circuit.value());
   if(part){const {src,name,width,height}=part;Object.assign(obj,{src,name,width,height})}
  }
  if(obj.src)await imageOf(obj.src).done;
  if(older){
   const data=pg().strokes;
   const next=data.map((entry,i)=>{
    if(i===index){
     if(kind==='circuit'&&!obj.src){const {src,name,width,height,...rest}=entry;return {...rest,...obj}}
     return {...entry,...obj};
    }
    if(kind!=='circuit'||obj.kind===older.kind||!older.objectId||!entry.links?.some(link=>link?.id===older.objectId))return entry;
    return {...connectedStroke(entry,new Map(data.filter(o=>o.objectId).map(o=>[o.objectId,o]))),links:entry.links.map(link=>link?.id===older.objectId?null:link)};
   });
   change(next);close()
  }else place(obj)
 }catch(err){let el=$('#formError');if(!el){el=document.createElement('p');el.id='formError';el.className='danger';$('#objForm').append(el)}el.textContent=err.message}}
}
async function outputPage(p,original){
 const ready=await warm(p);let l=0,t=0,w=p.w,h=p.h;
 if(p.type==='infinite'){const b=totalBounds(p.strokes);if(b){l=b[0]-25;t=b[1]-25;w=Math.max(100,b[2]-l+25);h=Math.max(100,b[3]-t+25)}}
 const scale=Math.min(1.7,3200/Math.max(w,h)),c=document.createElement('canvas');c.width=Math.max(1,Math.ceil(w*scale));c.height=Math.max(1,Math.ceil(h*scale));const ctx=c.getContext('2d');ctx.setTransform(c.width/w,0,0,c.height/h,-l*c.width/w,-t*c.height/h);
 drawWarmedInk(ctx,p,ready);
 if(!original){const bg=document.createElement('canvas');bg.width=c.width;bg.height=c.height;const b=bg.getContext('2d');b.setTransform(c.width/w,0,0,c.height/h,-l*c.width/w,-t*c.height/h);paperBg(b,p,[l,t,l+w,t+h],ready);ctx.setTransform(1,0,0,1,0,0);ctx.globalCompositeOperation='destination-over';ctx.drawImage(bg,0,0)}
 return {canvas:c,w,h}
}
async function captureRegionCanvas(doc,p,selection=null){
 const ready=await warm(p);
 const b=selection?totalBounds([{points:selection,w:1}]):p.type==='infinite'&&totalBounds(p.strokes);
 const left=b?b[0]-4:0,top=b?b[1]-4:0,w=b?Math.max(8,b[2]-left+4):p.w,h=b?Math.max(8,b[3]-top+4):p.h;
 const scale=Math.min(selection?3:2.4,3600/Math.max(w,h)),c=document.createElement('canvas');
 c.width=Math.max(1,Math.ceil(w*scale));c.height=Math.max(1,Math.ceil(h*scale));
 const ctx=c.getContext('2d');
 ctx.setTransform(scale,0,0,scale,-left*scale,-top*scale);
 ctx.save();
 if(selection){
  ctx.beginPath();ctx.moveTo(...selection[0].slice(0,2));
  for(const [x,y] of selection.slice(1))ctx.lineTo(x,y);
  ctx.closePath();ctx.clip();
 }
 drawWarmedInk(ctx,p,ready);
 ctx.globalCompositeOperation='destination-over';
 if(isPdfPage(p)&&layerShown(p,'pdf')){
  const original=await renderPdf(doc,p,3600,scale);
  ctx.drawImage(original,0,0,pdfContentWidth(p),p.h);
 }else if(p.template)ctx.drawImage(ready.get(p.template),0,0,p.w-(p.paperMargin||0),p.h);
 else if(selection)paperBg(ctx,p,[left,top,left+w,top+h],ready);
 ctx.restore();ctx.globalCompositeOperation='destination-over';
 ctx.fillStyle='#fff';ctx.fillRect(left,top,w,h);
 return {canvas:c,scale,left,top,w,h};
}
let regionBusy=false;
async function copyRegion(doc,source,path){
 if(regionBusy)return toast('正在处理上一个选区');
 const [l,t,r,b]=totalBounds([{points:path,w:1}]);
 if(r-l<5||b-t<5)return toast('圈选范围太小，请重新圈选');
 const area=Math.abs(path.reduce((sum,[x,y],i)=>{const [u,v]=path[(i+1)%path.length];return sum+x*v-y*u},0))/2;
 const selection=area<(r-l)*(b-t)*.025?[[l,t],[r,t],[r,b],[l,b]]:path;
 regionBusy=true;
 const capture=captureRegionCanvas(doc,source,selection).then(async ({canvas,w,h})=>{
  try{
   const png=await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('无法生成选区图片')),'image/png'));
   return {png,w,h};
  }finally{canvas.width=canvas.height=1}
 });
 if(typeof ClipboardItem==='function'&&navigator.clipboard?.write){
  try{
   const png=capture.then(image=>image.png);
   png.catch(()=>{});
   navigator.clipboard.write([new ClipboardItem({'image/png':png})]).catch(()=>{});
  }catch{}
 }
 try{
  const {png,w,h}=await capture,src=await fileURL(png),scale=Math.min(1,550/Math.max(w,h));
  clipboard=[{tool:'image',src,x:0,y:0,width:w*scale,height:h*scale,origin:{doc:doc.id,page:source.id}}];
  first?.toolbar();second?.toolbar();
  toast('选区图片已复制，可在本页或其他笔记粘贴');
 }finally{regionBusy=false}
}

let chosenPages=new Set(),reorderingPages=false;
async function movePageTo(from,to){
 if(reorderingPages||from===to||!n.pages[from]||!n.pages[to])return;
 const doc=n,previous=doc.pages,current=pg(),oldPage=page,oldLast=doc.lastPage;
 const list=$('.thumbnailGrid'),previousScroll=list?.scrollTop??0;
 const reordered=[...previous], [moving]=reordered.splice(from,1);
 reordered.splice(to,0,moving);
 doc.pages=reordered;page=doc.lastPage=reordered.indexOf(current);
 reorderingPages=true;
 if(list)list.inert=true;
 try{await persist(doc)}
 catch(error){doc.pages=previous;doc.lastPage=oldLast;if(n===doc)page=oldPage;throw error}
 finally{reorderingPages=false;if(list)list.inert=false}
 if(previous[0]!==reordered[0])refreshCover(doc,reordered[0]);
 if(n!==doc)return;
 await mount();
 if(list?.isConnected&&query('#dialog').open){pagesDialog();$('.thumbnailGrid').scrollTop=previousScroll}
 toast('已将页面移到第 '+(to+1)+' 页');
}
function pageTargets(){
 const docs=state.items.filter(d=>d!==n&&d.type==='note'&&visible(d));
 if(!docs.length)return toast('请先新建用来接收页面的笔记');
 modal('移动选中页面',docChoices(docs,'moveToDoc-'));
}
function exportDialog(doc,suffix='笔记'){
 modal('导出 PDF','<div class="pdfExportChoices" role="group" aria-label="PDF 格式">'+
  '<button type="button" class="pdfExportChoice" data-pdf-mode="editable">'+icon('pen',22)+'<span><strong>可编辑 PDF</strong><small>保留矢量内容。再次导入墨序，可以编辑可见的笔迹、插图和图层。</small></span></button>'+
  '<button type="button" class="pdfExportChoice" data-pdf-mode="flat">'+icon('pdf',22)+'<span><strong>扁平 PDF</strong><small>将每页合成为一张图片，适合分享或打印。</small></span></button></div><p class="detail" role="status" data-pdf-status></p>');
 const choices=$('.pdfExportChoices'),status=$('[data-pdf-status]');
 choices.onclick=async event=>{
  const button=event.target.closest('[data-pdf-mode]');
  if(!button||button.disabled)return;
  const mode=button.dataset.pdfMode;
  choices.querySelectorAll('button').forEach(control=>{control.disabled=true});
  status.textContent='正在生成 PDF…';
  try{
   const blob=await exportPdf(doc,mode);
   await download(blob,doc.name.replace(/\.pdf$/i,'')+'-'+suffix+(mode==='editable'?'-可编辑':'-扁平')+'.pdf');
   if(choices.isConnected&&query('#dialog').open)close();
   toast('PDF 已生成');
  }catch(err){if(choices.isConnected)status.textContent=err.message;else toast(err.message)}
  finally{choices.querySelectorAll('button').forEach(control=>{control.disabled=false})}
 };
}
async function handlePageBatch(action){
 const doc=n,pages=doc.pages.filter(p=>chosenPages.has(p.id));
 if(!pages.length)return toast('请先勾选页面');
 if(action==='batchExport')return exportDialog({...doc,pages},'选中页');
 if(action==='batchDelete'){
  if(pages.length===doc.pages.length)return toast('笔记至少保留一页');
  modal('删除选中页','<p>删除已选的 '+pages.length+' 页？</p><div class="foot">'+btn('pages','取消')+btn('confirmBatchDelete','确认删除','trash','danger')+'</div>');
  return;
 }
 if(action==='batchMovePages'){
  if(pages.length===doc.pages.length)return toast('来源笔记至少保留一页');
  return pageTargets();
 }
 const moving=action.startsWith('moveToDoc-');
 const target=moving?item(decodeURIComponent(action.slice(10))):null;
 if(moving&&!target)return toast('目标笔记已移除');
 if(target)await ensurePages(target);
 if(doc!==n||target&&item(target.id)!==target)return;
 if(target&&(!visible(target)||target.type!=='note'||pages.length===doc.pages.length))return;
 const prior=doc.pages,priorIndex=page,priorTarget=target?.pages,priorAssets=target?.pdfAssets;
 if(target)Object.assign(target,copyPagesForMove(doc,pages,target));
 const sourceIds=new Set(pages.map(p=>p.id));
 doc.pages=prior.filter(p=>!sourceIds.has(p.id));
 const currentIndex=doc.pages.indexOf(prior[priorIndex]);
 page=currentIndex>=0?currentIndex:Math.min(priorIndex,doc.pages.length-1);doc.lastPage=page;
 try{await persist(target?[doc,target]:doc)}catch(e){doc.pages=prior;page=priorIndex;doc.lastPage=priorIndex;if(target){target.pages=priorTarget;target.pdfAssets=priorAssets}throw e}
 if(prior[0]!==doc.pages[0])refreshCover(doc,doc.pages[0]);
 if(target)refreshPeer(target);
 chosenPages.clear();close();await mount();toast(target?'页面已移至「'+target.name+'」':'已删除选中页');
}
let pageBrowserView={filter:'all'};
function jumpTo(i){return go(i)}
async function galleryAction(action,index){
 const doc=n,p=doc?.pages[index];if(!p||reading)return;
 if(action==='copy')return pageDuplicates(index);
 if(action==='delete'){
  chosenPages.clear();chosenPages.add(p.id);return handlePageBatch('batchDelete');
 }
 if(action==='bookmark'){
  const old=p.bookmark,oldParent=p.bookmarkParent;
  p.bookmark=old?'':'第 '+(index+1)+' 页';if(old)p.bookmarkParent='';
  try{await persist(doc,false,{page:p})}catch(e){p.bookmark=old;p.bookmarkParent=oldParent;throw e}
  if(n===doc&&query('#dialog .pageBrowser'))pagesDialog(false,true);
 }
}
function pagesDialog(reset=false,manage=!reading){
 if(reset){chosenPages.clear();pageBrowserView={filter:'all'}}
 const handle=action=>Promise.resolve(action).catch(e=>toast(e.message));
 showPageBrowser({doc:n,current:page,manage,view:pageBrowserView,chosen:chosenPages,
  go:i=>handle(jumpTo(i)),onPageAction:(action,i)=>handle(galleryAction(action,i)),
  reorder:(from,to)=>handle(movePageTo(from,to))});
}
function addPage(){
 modal('插入页面','<label>纸张模板</label>'+paperPicker('pt')+sheetOptions(pg())+'<div class="foot">'+btn('insertPage','插入到当前页之后',null,'primary')+'</div>');
 wirePaper('pt');wireSheetOptions();
}
async function go(i){
 if(!Number.isInteger(i)||i<0||i>=n.pages.length)return;
 close();
 if(lastInkWrite||failedInkWrites.size){
  const doc=n,request=session;
  try{await retryInk(doc)}catch{return}
  if(n!==doc||session!==request)return;
 }
 const distance=Math.abs(i-page);cancelAnimationFrame(scrollAnimation);
 if(continuous()&&frameFor(i)){
  setCurrent(i);
  const start=oy;oy=paperTop-frameFor(i).y*z;restrictScroll();const target=oy;
  if(distance>2||matchMedia('(prefers-reduced-motion: reduce)').matches){schedule();return}
  oy=start;cancelAnimationFrame(scrollAnimation);const at=performance.now();
  const slide=now=>{const t=Math.min(1,(now-at)/230);oy=start+(target-start)*(1-(1-t)**3);schedule();if(t<1)scrollAnimation=requestAnimationFrame(slide)};
  scrollAnimation=requestAnimationFrame(slide);return;
 }
 const direction=i>=page?1:-1,request=++session;page=i;n.lastPage=i;await saveViewPosition();if(request===session)await mount(direction);
}

function copySelection(offset){
 const source=new Map(pg().strokes.filter(s=>s.objectId).map(s=>[s.objectId,s]));
 return selected.map(i=>shift(structuredClone(connectedStroke(pg().strokes[i],source)),offset,offset));
}
function cloneObjects(objects){
 const ids=new Map(objects.filter(o=>o.objectId).map(o=>[o.objectId,uid()]));
 return objects.map(object=>{
  const copy=structuredClone(object);copy.id=newStrokeId();delete copy.updatedAt;copy.deleted=false;
  if(copy.objectId)copy.objectId=ids.get(copy.objectId);
  if(copy.links)copy.links=copy.links.map(link=>ids.has(link?.id)?{...link,id:ids.get(link.id)}:null);
  return copy;
 });
}
function pasteAt(point){
 const [l,t]=totalBounds(pending.objects);
 const p=pg(),objects=cloneObjects(pending.objects).map(s=>{
  if(p.activeLayer)s.layer=p.activeLayer;
  else if(!p.customLayers?.some(layer=>layer.id===s.layer))delete s.layer;
  return shift(s,point[0]-l,point[1]-t);
 });
 if(objects.some(s=>!layerEditable(p,strokeLayer(s))))return toast('请先显示并解锁目标图层');
 const start=p.strokes.length;
 addInk(objects);setTool('lasso');
 selected=objects.map((_,i)=>start+i);schedule();toast('已粘贴 '+objects.length+' 项');
}
function documentMenu(split){
 const docs=state.items.filter(doc=>doc!==n&&(!split||doc!==first?.document()&&doc!==second?.document())&&(!side||doc!==other())&&doc.type!=='folder'&&visible(doc));
 const choices=docs.length?docChoices(docs,split?'ref-':'tab-'):'<p class="detail">'+(split&&second?'当前已打开双文档分屏。':'先在文件空间新建另一份笔记或导入 PDF。')+'</p>';
 modal(split?'选择分屏编辑文档':'打开文档标签',choices+(split&&second?btn('endSplit','关闭分屏','panel','menu'):''));
}
function quickPens(){
 modal('收藏笔盒','<div class="penTray">'+state.pinnedPens.map((p,i)=>'<div class="penTile" draggable="true" data-pen-index="'+i+'" style="--pen:'+esc(p.color)+';--lineWidth:'+Number(p.w)+'px;--penAlpha:'+(p.alpha??(p.tool==='marker'?.3:1))+'"><button type="button" data-act="pinned-'+i+'">'+penArt(p)+'</button>'+btn('editPen-'+i,'编辑收藏笔','more','',true)+'</div>').join('')+'</div><div class="group">'+btn('pin','收藏当前笔具','star','menu')+'</div>');
 const tray=$('.penTray');let from=-1,timer;
 tray.onpointerdown=e=>{
  const tile=e.target.closest('.penTile');if(!tile||e.target.closest('.iconbtn'))return;
  const index=+tile.dataset.penIndex;timer=setTimeout(()=>penEditor(index),530);
 };
 for(const event of ['pointerup','pointercancel','pointerleave','pointermove'])tray.addEventListener(event,()=>clearTimeout(timer));
 tray.ondragstart=e=>{clearTimeout(timer);const tile=e.target.closest('.penTile');if(!tile)return;from=+tile.dataset.penIndex;e.dataTransfer.setData('text/plain',String(from));tile.classList.add('dragging')};
 tray.ondragend=()=>tray.querySelectorAll('.dragging,.dropReady').forEach(tile=>tile.classList.remove('dragging','dropReady'));
 tray.ondragover=e=>{if(from<0)return;e.preventDefault();tray.querySelector('.dropReady')?.classList.remove('dropReady');e.target.closest('.penTile')?.classList.add('dropReady')};
 tray.ondrop=e=>{e.preventDefault();const tile=e.target.closest('.penTile');if(tile&&from>=0)reorderPen(from,+tile.dataset.penIndex).catch(()=>{});from=-1};
}
function penEditor(index){
 const preset=state.pinnedPens[index];
 if(!preset)return;
 modal('编辑收藏笔','<form id="penForm"><div class="penFields"><label>笔型<select id="presetTool">'+Object.entries(pens).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select></label><label>颜色 <input id="presetColor" type="color" value="'+preset.color+'"></label>'+widthSlider('presetWidth',preset.w)+'<label>透明度 %<input id="presetAlpha" type="number" min="5" max="100" value="'+Math.round((preset.alpha??(preset.tool==='marker'?.3:1))*100)+'" required></label><label>平滑 %<input id="presetSmooth" type="number" min="0" max="100" value="'+Math.round((preset.smoothing??.5)*100)+'" required></label></div><div class="foot">'+btn('penEarlier-'+index,'向前移动',null,'secondary')+btn('unpin-'+index,'移除此笔','trash','danger')+'<button class="primary">保存</button></div></form>');
 $('#presetTool').value=preset.tool;wireWidth('presetWidth');
 $('#penForm').onsubmit=async e=>{
  e.preventDefault();
  state.pinnedPens[index]={tool:$('#presetTool').value,color:$('#presetColor').value,w:$('#presetWidth').valueAsNumber,alpha:$('#presetAlpha').valueAsNumber/100,smoothing:$('#presetSmooth').valueAsNumber/100};
  try{await persist();quickPens()}catch{}
 };
}
function penArt(p){
 return '<i class="penNib"></i><i class="penSample"></i><span>'+esc(pens[p.tool]||'笔具')+' · '+p.w+' px</span>';
}
async function reorderPen(from,to){
 if(from===to||!state.pinnedPens[from]||!state.pinnedPens[to])return;
 const [preset]=state.pinnedPens.splice(from,1);state.pinnedPens.splice(to,0,preset);
 await persist();quickPens();
}
function transformSelection(){
 const box=selectionBox();if(!box)return;
 modal('变换选区','<form id="selectionTransform"><label>缩放 %<input id="scaleSel" type="number" min="10" max="500" value="100" required></label><label>旋转角度 °<input id="rotateSel" type="number" min="-360" max="360" value="0" required></label><div class="foot"><button class="primary">应用变换</button></div></form>');
 $('#selectionTransform').onsubmit=e=>{
  e.preventDefault();const ids=new Set(selected),scale=$('#scaleSel').valueAsNumber/100,angle=$('#rotateSel').valueAsNumber;
  const pivot=selectionCenter(box);transformSelected(ids,s=>transformObject(s,...pivot,scale,angle));selected=[...ids];close();
 };
}
function addGuide(kind){
 const v=pos({x:stage().clientWidth/2,y:stage().clientHeight/2}),length=kind==='ruler'?170:95;
 guide={tool:kind,points:[[v[0]-length/2,v[1]],[v[0]+length/2,v[1]]]};
 close();setTool('positionGuide');toast('拖动尺规定位，选择笔具后沿边绘制');
}
function editAdvanced(kind,index=null){
 const obj=index===null?null:pg().strokes[index];
 const tip=kind==='table'?'每行对应表格的一行，用 | 分隔各列。':'每行填写信号名和对应采样值，例如 CLK: 0101。';
 modal(extras[kind],'<form id="advancedForm"><p class="detail">'+tip+'</p>'+objectForm(obj)+'<div class="formPreview"><canvas id="advancedPreview" width="330" height="105" aria-label="对象预览"></canvas></div>'+favoriteShelf()+'<div class="foot"><button class="primary">'+(obj?'保存修改':'选择放置位置')+'</button></div></form>');
 const preview=$('#advancedPreview'),ctx=preview.getContext('2d');
 const drawPreview=()=>{
  ctx.clearRect(0,0,preview.width,preview.height);
  try{
   const text=$('#advancedText').value||(kind==='table'?'A | B\n1 | 2':'CLK: 0101\nD: 0011');
   const rows=(kind==='table'?gridTable:waveform)(text),sample={tool:kind,rows,color,w:1,x:3,y:3};
   const box=bounds(sample),ratio=Math.min(1,322/(box[2]-3),97/(box[3]-3));
   ctx.save();ctx.scale(ratio,ratio);stroke(ctx,sample);ctx.restore();
  }catch{}
 };
 const input=$('#advancedText');input.oninput=drawPreview;drawPreview();
 wireFavorites(kind,()=>{
  const text=input.value.trim();(kind==='table'?gridTable:waveform)(text);
  return {label:entryLabel(text),value:{text}};
 },value=>{input.value=value.text;drawPreview()});
 $('#advancedForm').onsubmit=e=>{
  e.preventDefault();
  try{
   const rows=(kind==='table'?gridTable:waveform)($('#advancedText').value);
   const next={tool:kind,rows,color:obj?.color||color,w:1};
   if(obj){transformSelected([index],s=>({...s,...next}));close()}
   else place(next);
  }catch(err){toast(err.message)}
 };
}
function cropImage(index){
 const obj=pg().strokes[index];
 const edges=obj.crop||[0,0,100,100];
 modal('裁剪图片','<div class="cropSample"><img alt="裁剪范围预览" id="cropPreview"><div id="cropBox"></div></div><div class="cropFields">'+['左边','上边','右边','下边'].map((l,i)=>'<label>'+l+'（%）<input type="number" min="0" max="100" id="edge'+i+'" value="'+edges[i]+'"></label>').join('')+'</div><div class="foot">'+btn('applyCrop','应用裁剪',null,'primary')+'</div>');
 $('#cropPreview').src=obj.src;
 const update=()=>{
  const [l,t,r,b]=[0,1,2,3].map(i=>Number($('#edge'+i).value));
  $('#cropBox').style.inset=[t,100-r,100-b,l].map(n=>n+'%').join(' ');
 };
 $('.cropFields').oninput=update;update();
}
async function extractPdfRegion(doc,p,r){
 if(!Number.isInteger(p.source))throw Error('请选择 PDF 原始页上的区域');
 const x=Math.max(0,r.x),y=Math.max(0,r.y),w=Math.min(pdfContentWidth(p),r.x+r.width)-x,h=Math.min(p.h,r.y+r.height)-y;
 if(w<4||h<4)return;
 const [background,layer]=await Promise.all([renderPdf(doc,p),outputPage(p,true)]);
 const c=document.createElement('canvas');const scale=Math.min(2,1800/Math.max(w,h));
 c.width=Math.ceil(w*scale);c.height=Math.ceil(h*scale);
 const ctx=c.getContext('2d');
 for(const image of [background,layer.canvas]){
  const sx=image.width/(image===background?pdfContentWidth(p):p.w),sy=image.height/p.h;
  ctx.drawImage(image,x*sx,y*sy,w*sx,h*sy,0,0,c.width,c.height);
 }
 const src=c.toDataURL('image/png'),factor=Math.min(1,350/w,350/h);
 if(n!==doc)return;
 clipboard=[{tool:'image',src,origin:{doc:doc.id,page:p.id},x:25,y:25,width:w*factor,height:h*factor}];toolbar();
 modal('PDF 区域摘录','<img class="excerptPreview" alt="摘录预览" src="'+src+'"><div class="foot">'+btn('downloadExcerpt','下载 PNG','download','secondary')+btn('close','保留在摘录剪贴板',null,'primary')+'</div>');
}
let changingPages=false;
async function replacePages(pages,index){
 if(changingPages||!pages[index])return;
 const doc=n,previous=doc.pages,oldIndex=page,oldLast=doc.lastPage,oldUpdated=doc.updated;
 changingPages=true;clearTimeout(lastPageTimer);
 doc.pages=pages;page=doc.lastPage=index;
 try{await persist(doc)}
 catch(err){
  doc.pages=previous;doc.lastPage=oldLast;doc.updated=oldUpdated;
  if(n===doc)page=oldIndex;
  throw err;
 }finally{changingPages=false}
 if(previous[0]!==pages[0])refreshCover(doc,pages[0]);
 if(n===doc){close();await mount(index>=oldIndex?1:-1)}
}
function insertAfterCurrent(p){
 const pages=[...n.pages];pages.splice(page+1,0,p);
 return replacePages(pages,page+1);
}
function pageDuplicates(index=page){
 const copy=structuredClone(n.pages[index]);copy.id=paper().id;
 for(const key of ['inkToken','inkLayers','strokeTombstones','bookmark','bookmarkParent','chapter','chapterParent'])delete copy[key];
 const keys=new Map();
 for(const layer of copy.customLayers||[]){
  const uuid=newStrokeId(),id='layer-'+uuid;keys.set(layer.id,id);
  Object.assign(layer,{id,uuid,updatedAt:0,deleted:false});
 }
 const layerKey=key=>keys.get(key)||key;
 if(copy.layers)copy.layers=Object.fromEntries(Object.entries(copy.layers).map(([key,value])=>[layerKey(key),value]));
 if(copy.activeLayer)copy.activeLayer=layerKey(copy.activeLayer);
 if(copy.layerOrder)copy.layerOrder=copy.layerOrder.map(layerKey);
 copy.strokes=copy.strokes.filter(s=>!s.deleted);
 for(const stroke of copy.strokes){
  stroke.id=newStrokeId();stroke.updatedAt=0;stroke.deleted=false;
  if(stroke.layer)stroke.layer=layerKey(stroke.layer);
  if(stroke.eraseLayers)stroke.eraseLayers=stroke.eraseLayers.map(layerKey);
 }
 const pages=n.pages.slice();pages.splice(index+1,0,copy);
 return replacePages(pages,index+1);
}
async function showOutline(){
 const doc=n,links=[];
 if(n.pdf){
  await withPdf(doc,async pdf=>{
  const entries=await pdf.getOutline();
  if(!entries?.length){
   const detected=doc.detectedOutline??await detectPdfContents(pdf);
   for(const row of detected){const i=doc.pages.findIndex(p=>p.source===row.source&&!p.pdfAsset);if(i>=0)links.push([i,row.title])}
   return;
  }
  if(n!==doc)return;
  async function visit(rows,depth=0){
   for(const row of rows||[]){
    if(row.dest){
     try{
      const source=await destinationPage(pdf,row.dest);
      const i=doc.pages.findIndex(p=>p.source===source&&!p.pdfAsset);if(i>=0)links.push([i,row.title,depth])
     }catch{}
    }
    await visit(row.items,depth+1);
   }
  }
  await visit(entries);
  });
 }
 if(n!==doc)return;
 const render=rows=>rows.map(({index,label,depth=0})=>'<div class="outlineRow" style="--depth:'+Math.min(depth,8)+'">'+btn('page-'+index,label,null,'menu')+'<small>'+(depth+1)+' 级 · 第 '+(index+1)+' 页</small></div>').join('');
 const sections=[['chapter','目录章节','暂无自定义章节'],['bookmark','书签','暂无书签']];
 modal('目录与书签',(reading?'':btn('bookmark','编辑本页层级','pen','secondary'))+
  sections.map(([kind,title,empty])=>'<h3>'+title+'</h3><div class="outlineList">'+(render(outlineRows(doc.pages,kind))||'<p class="detail">'+empty+'</p>')+'</div>').join('')+
  '<div class="group"><h3>PDF 目录</h3><div class="outlineList">'+(render(links.map(([index,label,depth])=>({index,label,depth})))||'<p class="detail">没有找到内置目录或可识别的文字目录。</p>')+'</div></div>');
}
function outlineEditor(){
 const doc=n,p=pg();
 const fields=[['chapter','章节',100,p.chapter||''],['bookmark','书签',80,p.bookmark||'']];
 const field=([kind,label,length,value])=>'<label for="'+kind+'Title">'+label+'名称</label><input id="'+kind+'Title" maxlength="'+length+'" value="'+esc(value)+'" placeholder="留空移除本页'+label+'"><label for="'+kind+'Parent">上级'+label+'</label><select id="'+kind+'Parent"><option value="">无上级（一级）</option>'+parentChoices(doc.pages,kind,p.id).map(row=>'<option value="'+esc(row.id)+'">'+esc('　'.repeat(Math.min(row.depth,8))+row.label)+' · 第 '+(row.index+1)+' 页</option>').join('')+'</select>';
 modal('编辑目录与书签','<form id="outlineEditor">'+fields.map(field).join('')+'<p class="detail">选择上级后，本页将成为该条目的下一级。</p><div class="foot"><button class="primary">保存层级</button></div></form>');
 const form=$('#outlineEditor');
 for(const [kind] of fields){
  const menu=form.querySelector('#'+kind+'Parent');
  if(Array.from(menu.options).some(option=>option.value===p[kind+'Parent']))menu.value=p[kind+'Parent'];
 }
 form.onsubmit=async event=>{
  event.preventDefault();
  const previous={};
  for(const [kind] of fields){
   const key=kind+'Parent',title=form.querySelector('#'+kind+'Title').value.trim(),parent=form.querySelector('#'+key).value;
   previous[kind]=p[kind];previous[key]=p[key];
   p[kind]=title;p[key]=title&&parentChoices(doc.pages,kind,p.id).some(row=>row.id===parent)?parent:'';
  }
  try{await persist(doc,false,{page:p});syncZoomButtons();if(form.isConnected)return showOutline()}
  catch{Object.assign(p,previous)}
 };
}

function importPageTarget(){return n?{doc:n,page:pg().id,pageIndex:page}:null}
async function appendImportedPages(pages,target,pdfAssets={},onSaved){
 if(!n||n!==target?.doc)throw Error('阅读位置已切换，请回到目标笔记后重新导入');
 if(!pages.length)return;
 const request=session,doc=n,prior=n.pages,priorAssets=n.pdfAssets,at=prior.findIndex(p=>p.id===target.page);
 if(at<0)throw Error('目标页已删除，请重新选择导入位置');
 const priorUpdated=doc.updated,priorLastPage=doc.lastPage;
 if(Object.keys(pdfAssets).length)n.pdfAssets={...priorAssets,...pdfAssets};
 n.pages=[...prior.slice(0,at+1),...pages,...prior.slice(at+1)];
 n.lastPage=at+1;
 try{await persist(doc)}catch(e){
  doc.pages=prior;doc.pdfAssets=priorAssets;doc.lastPage=priorLastPage;doc.updated=priorUpdated;
  throw e;
 }
 onSaved?.();
 if(request===session){page=at+1;close();await mount()}
}
function renderSearchPane(){
 const pane=$('.noteSearchPane');if(!pane)return;
 pane.hidden=!searchState||searchState.collapsed;if(!searchState)return;
 pane.innerHTML=scope('<header><strong>搜索笔记内容</strong>'+btn('noteSearch','关闭搜索','close','',true)+'</header><form id="noteSearchForm"><label for="noteQuery">搜索词</label><div class="noteSearchControls"><input id="noteQuery" type="search" maxlength="160" placeholder="例如 你好" value="'+esc(searchState.query)+'"><button class="primary">搜索</button></div><label class="searchFuzzy"><input type="checkbox" id="noteFuzzy" '+(searchState.fuzzy?'checked':'')+'> 模糊搜索</label></form><div class="matchNav">'+btn('searchPrevious','上一个匹配','back','',true)+'<span id="matchCount" aria-live="polite"></span>'+btn('searchNext','下一个匹配','right','',true)+'</div><div class="searchResults"></div>');
 $('#noteSearchForm').onsubmit=e=>{e.preventDefault();runSearch()};
 $('#noteFuzzy').onchange=()=>{if($('#noteQuery').value.trim())runSearch()};
 drawSearchResults();
}
function drawSearchResults(){
 const output=$('.searchResults');if(!output||!searchState)return;
 const count=searchState.hits.length;
 $('#matchCount').textContent=searchFocus>=0?(searchFocus+1)+' / '+count:count+' 处匹配';
 for(const key of ['searchPrevious','searchNext'])$('.matchNav [data-act="'+key+'"]').disabled=!count;
 const groups=[];
 searchState.hits.forEach((hit,i)=>{
  let group=groups.at(-1);
  if(group?.page!==hit.page){group={page:hit.page,index:hit.index,items:[]};groups.push(group)}
  group.items.push({hit,i});
 });
 output.innerHTML='<p class="detail" role="status">'+esc(searchState.status||'可搜索整本文档的 PDF 文字、可编辑文字和已识别的手写或印刷内容。')+'</p>'+
 groups.map(({index,items})=>'<section class="matchGroup"><h3>第 '+(index+1)+' 页 <small>'+items.length+' 处</small></h3>'+items.map(({hit,i})=>'<button type="button" data-act="hit-'+i+'" aria-current="'+(i===searchFocus)+'">'+esc(hit.snippet||'定位匹配项')+'</button>').join('')+'</section>').join('');

}
async function runSearch(){
 const query=$('#noteQuery').value.trim(),fuzzy=$('#noteFuzzy').checked;
 const seq=++searchSeq,doc=n;
 highlight=null;searchFocus=-1;searchState={query,fuzzy,hits:[],status:query?'正在搜索…':'请输入搜索词'};
 drawSearchResults();schedule();if(!query)return;
 let errors=0;
 for(let i=0;i<doc.pages.length;i++){
  if(seq!==searchSeq||n!==doc)return;
  const page=doc.pages[i];
  try{
   const hits=await searchPage(doc,page,query,fuzzy);
   if(seq!==searchSeq||n!==doc)return;
   searchState.hits.push(...hits.map(hit=>({...hit,index:i,page:page.id})));
  }catch{errors++}
  if(searchState.hits.length>=400){searchState.hits=searchState.hits.slice(0,400);break}
  if(i%15===14){
   searchState.status='正在搜索 '+(i+1)+' / '+doc.pages.length+' 页…';drawSearchResults();
   await new Promise(resolve=>setTimeout(resolve,0));
  }
 }
 if(seq!==searchSeq||n!==doc)return;
 const count=searchState.hits.length;
 searchState.status=(count>=400?'已显示前 400 个结果':count?'找到 '+count+' 处':'未找到匹配内容')+(errors?' · '+errors+' 页无法读取':'');
 drawSearchResults();
}
async function openHit(i){
 const hit=searchState?.hits[i];if(!hit)return;
 searchFocus=i;drawSearchResults();$('.searchResults [aria-current=true]')?.scrollIntoView({block:'nearest'});
 const index=n.pages.findIndex(p=>p.id===hit.page);if(index===-1)return toast('这一页已移除');
 highlight=hit;
 if(innerWidth<=680){searchState.collapsed=true;renderSearchPane()}
 if(viewSize()>1){
  singlePageFocus=true;page=index;n.lastPage=index;await mount();
 }else if(continuous()&&frameFor(index))setCurrent(index);else await go(index);
 cancelAnimationFrame(scrollAnimation);
 if(!stage())return;stageWidth=stage().clientWidth;stageHeight=stage().clientHeight;
 const f=frameFor(index),[l,t,r,b]=hit.boxes[0],st=stage();
 ox=st.clientWidth/2-(f.x+(l+r)/2)*z;
 oy=st.clientHeight*.42-(f.y+(t+b)/2)*z;restrictScroll();schedule();
}
function syncPageTools(footer){
 if(!footer||!n)return;
 const grouped=viewSize()>1,start=groupStart(),end=Math.min(n.pages.length,start+viewSize());
 footer.toggleAttribute('data-preview-grid',grouped);
 const counter=footer.querySelector('[data-act="pageNavigator"]'),position=(grouped&&end>start+1?(start+1)+'–'+end:page+1)+' / '+n.pages.length;
 if(counter.textContent!==position){counter.textContent=position;counter.setAttribute('aria-label','页面导航，'+position)}
 const pane=footer.closest('.editorDesk');
 syncHistoryButtons(pane?pane.querySelector('.inkDock'):shell?.querySelector('.sharedEditor .inkDock'));

}
function syncZoomButtons(){
 syncPageTools($('.edFoot'));
 if(active?.document()===n)updateSharedPageTools();
}
function showPageLayers(){
 const p=pg(),layers=allLayers(p),order=inkLayerKeys(p);
 modal('本页图层','<form class="newLayerForm"><label for="newLayerName">新图层名称</label><div><input id="newLayerName" required maxlength="48" placeholder="例如 课堂补充"><button class="primary">新建图层</button></div></form><label for="activeLayer">当前书写图层</label><select id="activeLayer"><option value="">按笔具自动分层</option>'+(p.customLayers||[]).map(layer=>'<option value="'+esc(layer.id)+'">'+esc(layer.name)+'</option>').join('')+'</select><div class="pageLayerList">'+layers.map(({id,name})=>{
  const show=layerShown(p,id),locked=id==='pdf'||p.layers?.[id]?.locked===true;
  const rank=order.indexOf(id);
  const orderButtons=rank<0?'':'<span class="layerReorder"><button type="button" data-layer-step="-1" data-layer-key="'+id+'" aria-label="'+esc(name)+' 移向底层" '+(rank===0?'disabled':'')+'>下移</button><button type="button" data-layer-step="1" data-layer-key="'+id+'" aria-label="'+esc(name)+' 移向顶层" '+(rank===order.length-1?'disabled':'')+'>上移</button></span>';
  return '<div class="pageLayerRow"><strong>'+esc(name)+orderButtons+'</strong><label><input type="checkbox" data-layer-visible="'+id+'" '+(show?'checked':'')+'> 显示</label><label><input type="checkbox" data-layer-lock="'+id+'" '+(locked?'checked':'')+' '+(id==='pdf'?'disabled':'')+'> 锁定</label></div>';
 }).join('')+'</div><p class="detail">选中自建图层后，书写、插入、粘贴和擦除都作用于该层。图层按从底到顶排列，导出 PDF 仅包含可见图层。</p>');
 const list=$('.pageLayerList'),form=$('.newLayerForm'),picker=$('#activeLayer');
 picker.value=p.activeLayer||'';
 const apply=command=>{executeInk(command);showPageLayers()};
 const update=after=>{
  const before=Object.fromEntries(Object.keys(after).map(key=>[key,p[key]]));
  apply({type:'updateLayers',before,after});
 };
 list.onclick=event=>{
  const button=event.target.closest('[data-layer-step]');
  if(!button)return;
  const from=order.indexOf(button.dataset.layerKey),to=from+Number(button.dataset.layerStep);
  if(from<0||to<0||to>=order.length)return;
  const next=[...order];[next[from],next[to]]=[next[to],next[from]];
  apply(reorderLayers(p.layerOrder,next));
 };
 form.onsubmit=event=>{
  event.preventDefault();const name=form.querySelector('input').value.trim();
  if(!name)return toast('请输入图层名称');
  if(layers.some(layer=>layer.name===name))return toast('该名称已经使用');
  if((p.customLayers||[]).length>=24)return toast('本页最多 24 个自建图层');
  const id='layer-'+newStrokeId();
  update({customLayers:[...(p.customLayers||[]),{id,name}],activeLayer:id});
 };
 picker.onchange=()=>update({activeLayer:picker.value});
 list.onchange=event=>{
  const key=event.target.dataset.layerVisible||event.target.dataset.layerLock;
  if(!key)return;
  const row=event.target.closest('.pageLayerRow'),[show,lock]=row.querySelectorAll('input');
  update({layers:readLayers({...p.layers,[key]:{...p.layers?.[key],visible:show.checked,locked:lock.checked}},p)});
 };
}
function editorMore(initial='root'){
 if(query('#dialog')?.open)close();
 closeInkParameters();
 const doc=n;
 const getAnchor=()=>{
  if(n!==doc||!root.isConnected||active?.document()!==doc||shell?.hasAttribute('data-zen'))return null;
  const container=second?shell?.querySelector('.sharedEditor'):root;
  const button=container?.querySelector('.dockRight [data-act="editorMore"]');
  return button?.getClientRects().length?button:null;
 };
 const getState=()=>({compact:matchMedia('(max-width:680px)').matches,reading,review:tool==='revealTool',pages:savedViewSize(),direction:pageDirection(),
  penOnly:!!state.penOnly,canvasLocked:positionLocked(),infinite:pg().type==='infinite',grid:viewSize()>1,focusedPage:singlePageFocus&&savedViewSize()>1,
  split:!!second,canPaste:!!clipboard.length,canRecognizeHandwriting:handwritingAvailable(),lens:!!lens,prev:targetPage(-1)>=0,next:targetPage(1)<n.pages.length,
  zoom:Math.round(z*100),locked:zoomLocked,bookmarked:!!pg().bookmark});
 async function change(group,value){
  if(n!==doc)return;
  if(group==='reading'){setReading(!reading);return}
  if(group==='review'){
   if(tool==='revealTool'){
    setTool(beforeReview||lastPenKind);beforeReview=null;
    if(reviewFromGrid&&singlePageFocus&&savedViewSize()>1){singlePageFocus=false;await mount()}
    reviewFromGrid=false;
   }else{
    reviewFromGrid=viewSize()>1;
    if(reviewFromGrid){singlePageFocus=true;await mount()}
    beforeReview=Object.hasOwn(pens,tool)||['eraser','lasso','hand'].includes(tool)||Object.hasOwn(shapeTools,tool)?tool:lastPenKind;
    setTool('revealTool');
   }
   return;
  }
  if(group==='zoomLock'){zoomLocked=!zoomLocked;syncZoomButtons();return}
  if(group==='penOnly')return editorAction('penOnly');
  if(group==='canvasLock'){
   const previous=doc.canvasPositionLocked;
   doc.canvasPositionLocked=!previous;cancelAnimationFrame(scrollAnimation);
   try{await persist(doc)}catch(err){doc.canvasPositionLocked=previous;throw err}
   return;
  }
  if(group!=='pages'&&group!=='direction')return;
  const field=group==='pages'?'pagesPerView':'pageMode',old=doc[field],choice=group==='pages'?Number(value):value;
  if(group==='pages'?![1,2].includes(choice):!['vertical','horizontal'].includes(choice))return;
  if(old===choice&&!singlePageFocus)return;
  const requestedPage=pg().id,oldFocus=singlePageFocus;
  doc[field]=choice;
  try{await persist(doc)}catch(error){if(doc[field]===choice)doc[field]=old;throw error}
  if(n!==doc||!root.isConnected)return;
  singlePageFocus=group==='pages'?false:oldFocus;
  if(group==='pages'){
   reviewFromGrid=false;
   if(choice>1&&tool==='revealTool'){setTool(beforeReview||lastPenKind);beforeReview=null}
  }
  const idx=doc.pages.findIndex(p=>p.id===requestedPage);if(idx!==-1)page=idx;
  await mount();
 }
 async function run(action){
  if(n!==doc)return;
  if(action==='focusMode'){toggleFocusChrome(true);return}
  if(action==='endSplit')return closeSecond();
  if(action==='defaultView'){
   const prior=[state.defaultPagesPerView,state.defaultPageMode];
   state.defaultPagesPerView=savedViewSize();state.defaultPageMode=pageDirection();
   try{await persist();toast('已用于新笔记和新导入的文件')}catch(err){[state.defaultPagesPerView,state.defaultPageMode]=prior;throw err}
   return;
  }
  if(action==='split')return documentMenu(true);
  if(action==='noteSearch'&&searchState&&!searchState.collapsed){$('#noteQuery')?.focus();return}
  const writing=['draftingOptions','magnify','quickPens','revealOptions','recognizeHandwriting','copySelectionImage','pasteObjects'];
  if(writing.includes(action)){
   if(reading)setReading(false);
   if(viewSize()>1){singlePageFocus=true;await mount()}
  }
  if(['workspace','addPage'].includes(action)&&reading)setReading(false);
  return editorAction(action);
 }
 openEditorMenu({owner:root,getAnchor,getState,change,run,initial,onError:e=>toast(e?.message||String(e))});
}
function changePenOnly(value){
 if(setPenOnlyPreference(state,value)){toolbar();return persist().catch(err=>toast(err.message))}
}
async function saveBeforeLeaving(){
 const doc=n,request=++session;clearTimeout(lastPageTimer);
 await audioInk.finish();
 if(request!==session||!doc)return false;
 rememberView();
 if(coverDoc===doc||!doc.thumb){clearTimeout(coverTimer);coverDoc=null;await refreshCover(doc,doc.pages[0])}
 if(request!==session)return false;
 await flushPageWrites(doc);
 return request===session;
}
async function editorAction(a){
 if(!n)return;
 if(a==='penOnly')return changePenOnly(!state.penOnly);
 if(a.startsWith('more-')){close();return editorAction(a.slice(5))}
 if(a==='pageViewTools')return editorMore('pageTools');
 if(a==='audioInk')return audioInk.toggle();
 if(a==='pageNavigator'||a==='pageLibrary')return pagesDialog(true,!reading);
 if(a==='outline')return showOutline();
 if(a.startsWith('page-'))return jumpTo(Number(a.slice(5)));
 if(a==='readingMode'||reading&&a==='back'){setReading(!reading);return}
 if(a==='editorMore')return editorMore();
 if(a==='browseSettings')return editorMore('view');
 if(a==='returnPageGrid'){singlePageFocus=false;close();return mount()}
 if(a.startsWith('inspectPage-')){
  const index=Number(a.slice(12));if(!n.pages[index])return;
  singlePageFocus=true;page=index;n.lastPage=index;close();await saveViewPosition();return mount();
 }
 if(reading&&!['prev','next','expandMargins','exportPdf','noteSearch','searchPrevious','searchNext','zoomOptions','fit','plus','minus','quickBookmark','endSplit'].includes(a)&&!a.startsWith('hit-')&&!a.startsWith('zoomPreset-')&&!a.startsWith('ref-'))return;
 if(a==='endSplit'){close();return closeSecond()}
 if(a==='pageLayers')return showPageLayers();
 if(['batchExport','batchDelete','confirmBatchDelete','batchMovePages'].includes(a)||a.startsWith('moveToDoc-'))return handlePageBatch(a);
 if(a.startsWith('editPen-'))return penEditor(+a.slice(8));
 if(a.startsWith('penEarlier-')){const i=+a.slice(11);return reorderPen(i,i-1)}
 if(a==='transformSel')return transformSelection();
 if(a.startsWith('guide-'))return addGuide(a.slice(6));
 if(a==='guideMove'&&guide){close();return setTool('positionGuide')}
 if(a==='guideRotate'&&guide){
  const [a,b]=guide.points,dx=b[0]-a[0],dy=b[1]-a[1],t=Math.PI/12;
  guide.points=[a,[a[0]+dx*Math.cos(t)-dy*Math.sin(t),a[1]+dx*Math.sin(t)+dy*Math.cos(t)]];
  close();schedule();return;
 }
 if(a==='guideClear'){guide=null;close();setTool('pen');return}
 if(a==='workspace')return modal('文档工作区',btn('importIntoNote','导入文件到本笔记','pdf','menu')+btn('cloudBackup','网盘与备份','disk','menu')+btn('openTab','打开新标签','book','menu')+(!side?btn('split','双文档分屏','panel','menu'):'')+btn('outline','目录与书签','layers','menu')+btn('extract','PDF 区域摘录','grid','menu')+btn('pasteObjects','粘贴对象或摘录','plus','menu'));
 if(a==='openTab'||a==='split')return documentMenu(a==='split');
 if(a.startsWith('tab-')){setTabsOpen(false);const doc=item(decodeURIComponent(a.slice(4)));if(doc){close();if(!side&&doc===other())return showTab();activate();await switchDoc(doc);if(side)first?.renderTabs();return}}
 if(a.startsWith('closeTab-')){
  const id=decodeURIComponent(a.slice(9)),doc=item(tabs.filter(key=>key!==id).at(-1));
  if(item(id)===other()&&!await closeSplit())return;
  if(n.id===id){
   if(!doc){await editorAction('back');if(n)return}
   else{
    if(doc===other()&&!await closeSplit())return;
    await switchDoc(doc);if(n!==doc)return;
   }
  }
  const index=tabs.indexOf(id);if(index!==-1)tabs.splice(index,1);
  if(n)renderTabs();return;
 }
 if(a.startsWith('ref-')){const doc=item(decodeURIComponent(a.slice(4)));if(doc){close();await openSplit(doc)}return}
 if(a==='quickPens')return quickPens();
 if(a.startsWith('unpin-')){state.pinnedPens.splice(+a.slice(6),1);await persist();return quickPens()}
 if(a==='magnifyClose'||a==='magnify'&&lens){closeLens();schedule();return}
 if(a==='magnify'||a==='magnifyLocate'){
  close();if(!Object.hasOwn(pens,tool)&&tool!=='eraser')setTool('pen');
  locateLens=true;stage().classList.add('locatingLens');return toast('点按纸面选择要放大的位置');
 }
 if((a==='magnifyPrev'||a==='magnifyNext')&&lens){
  const v=lensView(),target=v.x+v.width/2+(a==='magnifyNext'?1:-1)*v.width*.82;
  lens.x=pg().type==='infinite'?target:Math.max(v.width/2,Math.min(pg().w-v.width/2,target));
  schedule();return;
 }
 if(a==='draftingOptions'){
  modal('绘图辅助','<div class="previewGrid">'+Object.entries(drafting).map(([k,v])=>choice('guide-'+k,v+'辅助',objectArt(k))+choice('tool-'+k,'绘制'+v,objectArt(k))).join('')+choice('tool-wireLink','吸附导线',objectArt('wireLink'))+'</div>'+(guide?'<div class="group actions">'+btn('guideMove','移动尺规')+btn('guideRotate','旋转 15°')+btn('guideClear','移除尺规')+'</div>':''));
  drawPreviews($('#dialog'));return;
 }
 if(a==='revealOptions')return modal('复习遮盖',btn('mask','框选并添加遮盖','plus','menu')+btn('revealStart','点按揭示或盖回','check','menu')+btn('resetMasks','全部盖回','layers','menu'));
 if(a==='revealStart'){close();setTool('revealTool');return toast('点一下遮盖切换显示状态')}
 if(a==='resetMasks'){revealed.clear();inkCache=null;close();schedule();return}
 if(a==='mask'||a==='extract'){
  if(a==='extract'&&!Number.isInteger(pg().source))return toast('请在 PDF 原始页上使用摘录');
  close();setTool(a==='mask'?'maskRegion':'extract');toast('在页面上拖出一个矩形区域');return;
 }
 if(a==='copySelectionImage'){close();setTool(a);return toast('圈出要复制的区域，松手后图片进入剪贴板')}
 if(a==='recognizeHandwriting')return openHandwritingDialog({doc:n,page:pg(),selected:selected.map(i=>pg().strokes[i]).filter(Boolean),persist});
 if(a==='table'||a==='timing')return editAdvanced(a);
 if(a==='copyObjects'){
  if(!selected.length)return toast('请先圈选要复制的内容');
  clipboard=copySelection(0);close();toolbar();toast('已复制 '+clipboard.length+' 项，可切换笔记后粘贴');return;
 }
 if(a==='pasteObjects'){
  if(!clipboard.length)return toast('还没有可粘贴的对象');
  const objects=clipboard,target=n;
  await warm({strokes:objects});
  if(n!==target)return;
  place({objects});return;
 }
 if(a==='duplicateObjects'){addInk(cloneObjects(copySelection(18)));close();return}
 if(a==='recolorObjects'){transformSelected(selected,s=>s.src?s:{...s,color});close();return}
 if(a==='cropImage')return cropImage(selected[0]);
 if(a==='applyCrop'){
  const crop=[0,1,2,3].map(i=>$('#edge'+i).valueAsNumber);
  if(crop.some(v=>!Number.isFinite(v)||v<0||v>100)||crop[0]>=crop[2]||crop[1]>=crop[3])return toast('裁剪范围无效');
  transformSelected(selected,s=>({...s,crop}));close();return;
 }
 if(a==='sourceObject'){
  const link=pg().strokes[selected[0]]?.origin,doc=link&&item(link.doc),i=doc?.pages?.findIndex(p=>p.id===link.page);
  if(!doc||!visible(doc)||!(i>=0))return toast('原文件或原页已移走或删除');
  close();return switchDoc(doc,i);
 }
 if(a==='downloadExcerpt'){if(clipboard[0]?.src)await download(await (await fetch(clipboard[0].src)).blob(),'PDF-摘录.png');return}
 if(a==='duplicatePage')return pageDuplicates();
 if(a==='quickBookmark'){
  const p=pg(),previous=p.bookmark;
  p.bookmark=previous?'':'第 '+(page+1)+' 页';
  syncZoomButtons();
  try{await persist(n,false,{page:p});toast(p.bookmark?'已添加书签':'已移除书签')}
  catch{p.bookmark=previous;syncZoomButtons()}
  return;
 }
 if(a==='bookmark')return outlineEditor();


 if(a==='noteSearch'){if(searchState?.collapsed){searchState.collapsed=false}else if(searchState){searchSeq++;searchState=null;highlight=null}else searchState={query:'',fuzzy:false,hits:[],status:''};searchFocus=-1;renderSearchPane();if(searchState)$('#noteQuery').focus();toolbar();schedule();return}
 if(a==='searchPrevious'||a==='searchNext'){
  const count=searchState?.hits.length||0;
  if(!count)return;
  const offset=a==='searchNext'?1:-1;
  return openHit(searchFocus<0?(offset>0?0:count-1):(searchFocus+offset+count)%count);
 }
 if(a.startsWith('hit-'))return openHit(+a.slice(4));
 if(a==='zoomOptions'){
  if(zoomLocked||positionLocked())return toast('当前缩放已锁定');
  return modal('缩放比例','<div class="previewGrid">'+[75,100,125,150,200,300].map(value=>btn('zoomPreset-'+value,value+'%',null,'secondary')).join('')+'</div>');
 }
 if(a.startsWith('zoomPreset-')){if(!zoomLocked){zoomAt(Number(a.slice(11))/100/z);close()}return}
 if(a==='zoomLock'){zoomLocked=!zoomLocked;syncZoomButtons();return}
 if(a==='eraserSettings')return eraserDialog();
 if(a==='markerSettings')return pensDialog(true);
 if(a==='back'){
  if(singlePageFocus&&savedViewSize()>1){singlePageFocus=false;return mount()}
  if(side)return closeSplit();
  const reference=second;
  if(reference&&!await reference.saveBeforeLeaving())return;
  if(await saveBeforeLeaving()&&reference===second)return back();
  return;
 }
 if(a==='prev'||a==='next')return go(targetPage(a==='next'?1:-1));if(a==='fit')return fit();if(a==='plus'||a==='minus')return zoomAt(a==='plus'?1.2:1/1.2);
 if(a==='undo'||a==='redo'){const delta=inkHistory[a](pg());if(delta)commitInk(delta);return}
 if(a==='penSettings')return pensDialog();
 if(a==='pens')return Object.hasOwn(pens,tool)&&tool!=='marker'?editorAction('penSettings'):selectDockInk(lastWritingKind);
 if(a==='marker')return tool==='marker'?editorAction('markerSettings'):selectDockInk('marker');
 if(a==='eraser')return tool==='eraser'?editorAction('eraserSettings'):setTool('eraser');
 if(a.startsWith('inkColor-')){
  const swatch=dockColors()[Number(a.slice(9))];if(!swatch)return;
  if(!Object.hasOwn(pens,tool)&&!Object.hasOwn(shapeTools,tool))selectDockInk(lastWritingKind);
  color=swatch[1];storeInkStyle(tool);toolbar();return;
 }
 if(a==='shapes')return Object.hasOwn(shapeTools,tool)?shapeDialog():setTool(lastShape);
 if(a==='shapeOptions')return shapeDialog();
 if(a==='insert'||a==='insertOptions')return insertDialog();
 if(a.startsWith('insert-choice-')){lastInsert=a.slice(14);return editorAction(lastInsert)}
 if(a==='pin'){if(!pens[tool]){tool='pen';alpha=null;smoothing=.5;}state.pinnedPens||=[];if(!state.pinnedPens.some(p=>p.tool===tool&&p.color===color&&p.w===width&&p.alpha===alpha&&(p.smoothing??.5)===smoothing))state.pinnedPens.push({tool,color,w:width,alpha,smoothing});await persist();quickPens();return}
 if(a.startsWith('pinned-')){const p=state.pinnedPens[+a.slice(7)];color=p.color;width=p.w;alpha=p.alpha??null;smoothing=p.smoothing??.5;close();setTool(p.tool);return}
 if(a.startsWith('tool-')){close();setTool(a.slice(5));return}
 if(['lasso','hand'].includes(a))return setTool(a);
 if(['formula','circuit','text','graph'].includes(a))return editObject(a);
 if(a==='image')return imageDialog();
 if(a==='stickers')return stickersDialog();
 if(a==='selection'){if(!selected.length){setTool('lasso');toast('轻点一个对象，或圈住多个对象');return}const st=pg().strokes[selected[0]];modal('选区操作','<p class="detail">已选 '+selected.length+' 项。拖动选区可移动位置。</p>'+((selected.length===1&&['text','formula','graph','circuit','table','timing'].includes(st.tool))?btn('editSel','编辑内容','pen','menu'):'')+btn('transformSel','缩放与旋转',null,'menu')+btn('copyObjects','复制选区',null,'menu')+btn('duplicateObjects','原页复制',null,'menu')+btn('recolorObjects','改为当前笔色',null,'menu')+(selected.length===1&&st.tool==='image'?btn('cropImage','裁剪图片',null,'menu')+(st.origin?btn('sourceObject','跳到摘录来源','right','menu'):''):'')+btn('deleteSel','删除选中内容','trash','menu'));return}
 if(a==='editSel'){const i=selected[0],type=pg().strokes[i].tool;return ['table','timing'].includes(type)?editAdvanced(type,i):editObject(type,i)}if(a==='deleteSel'){executeInk(removeStrokes(selected.map(index=>({stroke:pg().strokes[index],index}))));close();return}
 if(a==='expandMargins'||a==='pdfMargin'){
  const p=pg(),pdf=Number.isInteger(p.source);
  if(p.type==='infinite')return toast('无限画布可直接在页面四周继续书写');
  const original=pdf?pdfContentWidth(p):p.w-(p.paperMargin||0),value=Math.round(100*(p.w-original)/original);
  modal('扩展页面边距','<form id="expandMarginForm"><label for="marginWidth">右侧留白（占原宽度的百分比）</label><input id="marginWidth" type="number" min="0" max="100" step="1" required value="'+value+'"><p class="detail">设为 0 可收回留白，已有内容的位置和大小保持不变。</p><div class="foot"><button class="primary">应用到本页</button></div></form>');
  const doc=n,form=$('#expandMarginForm');
  form.onsubmit=async event=>{
   event.preventDefault();if(!form.reportValidity()||n!==doc||pg()!==p)return;
   const margin=original*form.querySelector('input').valueAsNumber/100,next=original+margin;
   if(next<p.w&&p.strokes.some(s=>!s.deleted&&bounds(s)[2]>next))return toast('请先移动超出新边距的笔迹或对象');
   const key=pdf?'pdfMargin':'paperMargin',previous=p[key],oldWidth=p.w,submit=form.querySelector('button');submit.disabled=true;
   const resume=viewSize()===1;if(resume)rememberView();
   p.w=next;p[key]=margin;
   try{await persist(doc,false,{page:p})}catch{p.w=oldWidth;if(previous===undefined)delete p[key];else p[key]=previous;submit.disabled=false;return}
   if(n!==doc||pg()!==p)return;
   close();await mount(1,{resume});if(page===0)refreshCover(doc,p);
  };
  return;
 }
 if(a==='newBlankPage'){
  const p=paper('blank'),source=pg();if(source.type!=='infinite'){p.w=source.w;p.h=source.h}
  return insertAfterCurrent(p);
 }
 if(a==='addPage')return addPage();if(a==='pages')return pagesDialog(true);
 if(a==='insertPage'){
  const current=pg(),p=applySheetOptions(paper($('#pt').value),current);
  if(p.type==='custom'){
   const input=$('#template'),file=input.files[0];if(!file)return toast('请选择模板图片');
   p.template=await selectedImage(input);
   if(!n||pg()!==current||file!==input.files[0]||!input.closest('#dialog[open]:not([data-motion-state=closing])'))return;
  }
  return insertAfterCurrent(p);
 }

 if(a==='deletePage'){if(n.pages.length===1)return toast('请至少保留一页');return modal('删除本页','<p>确认删除第 '+(page+1)+' 页及其笔迹？</p><div class="foot">'+btn('close','取消',null,'secondary')+btn('confirmDeletePage','删除',null,'danger')+'</div>')}
 if(a==='confirmDeletePage'){
  if(n.pages.length<2)return toast('请至少保留一页');
  const pages=n.pages.filter(p=>p!==pg());
  return replacePages(pages,Math.min(page,pages.length-1));
 }
 if(a==='exportPdf')return exportDialog(n);
}
function editorKey(e){const k=e.key.toLowerCase();
 if((e.ctrlKey||e.metaKey)&&k==='g'){e.preventDefault();pagesDialog(true,!reading);return}
 if(reading||viewSize()>1){
 const axis=pageDirection()==='vertical'?['arrowup','arrowdown']:['arrowleft','arrowright'];
 if(k==='escape'&&reading)setReading(false);
 else if(axis.includes(k)){e.preventDefault();editorAction(k===axis[0]?'prev':'next')}
 return;
 }if((e.ctrlKey||e.metaKey)&&k==='f'){e.preventDefault();if(!searchState||searchState.collapsed)editorAction('noteSearch');else $('#noteQuery').select();return}if((e.ctrlKey||e.metaKey)&&k==='z'){e.preventDefault();editorAction(e.shiftKey?'redo':'undo')}else if((e.ctrlKey||e.metaKey)&&k==='y'){e.preventDefault();editorAction('redo')}else if((e.ctrlKey||e.metaKey)&&k==='c'&&selected.length){e.preventDefault();editorAction('copyObjects')}else if((e.ctrlKey||e.metaKey)&&k==='v'&&clipboard.length){e.preventDefault();editorAction('pasteObjects')}else if(e.altKey&&/^[1-9]$/.test(k)&&state.pinnedPens[+k-1]){e.preventDefault();editorAction('pinned-'+(+k-1))}else if(k==='escape'){setTool('pen')}else if(k==='delete'&&selected.length){editorAction('deleteSel')}else if(k==='arrowright')editorAction('next');else if(k==='arrowleft')editorAction('prev')}

 root.onpointerdown=()=>activate();
 root.onfocusin=()=>activate();
 return {openEditor,leaveEditor,editorAction,editorKey,renderTabs,importPageTarget,appendImportedPages,
  writing:()=>penContacts.has(root)&&['ink','wholeErase','region'].includes(gesture?.mode),
  toolbar,syncPageTools,saveBeforeLeaving,retryInk:()=>retryInk(n),backToShelf:()=>back(),document:()=>n,audioState:()=>({open:audioInk.open,busy:!!(audioInk.recording||audioInk.requesting)}),
  focus:()=>{$('#desk')?.focus({preventScroll:true});activate()},
  refresh:()=>{if(n){rememberView();mount(1,{resume:true})}}
 };
}

let first,second,active,shell,secondaryRoot;
function sharedHeader(){
 return '<div class="sharedEditor">'+editorTopline('','sharedBack','返回文件',true)+'<div class="docTabs" hidden></div></div>';
}
function setTabsOpen(open){
 if(!shell)return;
 shell.toggleAttribute('data-tabs-open',!!open);
 for(const row of shell.querySelectorAll('.docTabs'))row.hidden=!open;
 for(const button of shell.querySelectorAll('[data-act="toggleTabs"]'))button.setAttribute('aria-expanded',String(!!open));
}
function toggleFocusChrome(on){
 const owner=shell;if(!owner)return;
 setFocusChrome(on);
 if(on&&document.fullscreenEnabled&&!document.fullscreenElement&&navigator.userActivation?.isActive){
  owner.requestFullscreen?.().then(()=>{
   if(!owner.hasAttribute('data-zen')&&document.fullscreenElement===owner)document.exitFullscreen().catch(()=>{});
  }).catch(()=>{});
 }else if(!on&&document.fullscreenElement===owner){
  document.exitFullscreen().catch(()=>{});
 }
}
function setFocusChrome(on){
 if(!shell)return;
 closeEditorMenu(false,true);closeInkParameters();
 setTabsOpen(false);shell.toggleAttribute('data-zen',on);
 const restore=shell.querySelector('.focusRestore');restore.hidden=!on;
 if(on)restore.focus({preventScroll:true});
 else{
  const host=second?shell.querySelector('.sharedEditor'):shell.querySelector('.primaryEditor');
  const focus=host.querySelector('[data-act="focusMode"]');
  (focus?.offsetWidth?focus:host.querySelector('[data-act="editorMore"]'))?.focus({preventScroll:true});
 }
}
function updateSharedToolbar(){
 const shared=shell?.querySelector('.sharedEditor');
 if(!shared||!second||!active?.document())return;
 shared.querySelector('.sharedDocName').textContent=active.document().name;
 active.toolbar(shared.querySelector('.bar'));updateSharedPageTools();
 const reading=Boolean(shell.dataset.reading),toggle=shared.querySelector('[data-act="readingMode"]');
 toggle.hidden=!reading;toggle.setAttribute('aria-pressed',String(reading));
 const mic=shared.querySelector('[data-act="audioInk"]'),audio=active.audioState();
 mic.setAttribute('aria-expanded',String(audio.open));mic.toggleAttribute('data-recording',audio.busy);
 for(const tab of shared.querySelectorAll('.docTab')){
  const button=tab.querySelector('[data-act^="tab-"]');
  tab.classList.toggle('active',button?.dataset.act==='tab-'+encodeURIComponent(active.document().id));
 }
}
function updateSharedPageTools(){
 if(second&&active){
  const footer=shell.querySelector('.sharedPageTools .edFoot');
  active.syncPageTools(footer);
  shell.toggleAttribute('data-preview-grid',footer.hasAttribute('data-preview-grid'));
 }
}
const fromTouch=e=>e.pointerType==='touch'||!e.pointerType&&e.sourceCapabilities?.firesTouchEvents;
function bindToolGestures(root){
 // On a narrow desktop pane a mouse only has a vertical wheel. Leave trackpad
 // horizontal scrolling, pinch zoom, and the canvas wheel handler untouched.
 root.addEventListener('wheel',e=>{
  const dock=e.target.closest('.inkDock');
  if(!dock||e.ctrlKey||e.metaKey||e.shiftKey||e.deltaX||!e.deltaY||dock.scrollWidth<=dock.clientWidth)return;
  e.preventDefault();
  const unit=e.deltaMode===1?16:e.deltaMode===2?dock.clientWidth:1;
  dock.scrollLeft+=e.deltaY*unit;
 },{passive:false});
 let press,suppressed,lastTouch,lastTouchSettings=0;
 const heldTouches=new Map();
 const cancel=()=>{clearTimeout(press?.timer);press=null};
 const writing=()=>first?.writing()||second?.writing();
 const blocked=e=>fromTouch(e)&&(palmContact(e)||writing());
 const forget=e=>heldTouches.delete(e.pointerId);
 const reject=e=>{
  forget(e);
  lastTouch=null;if(press?.id===e.pointerId)cancel();
  if(e.type==='pointerdown'||e.type==='pointermove')swallowContact(e);
  else{e.preventDefault();e.stopImmediatePropagation()}
 };
 // A small contact can grow into a palm or remain held across an entire stroke.
 const guardTouch=e=>{
  if(!fromTouch(e)||!e.target.closest('.editorTopline,.docTabs,.pageChip,.selectionControls,.magnifyHead,.focusRestore,.splitResize'))return;
  if(blocked(e))reject(e);
  else if(e.type==='pointerdown')heldTouches.set(e.pointerId,e);
 };
 for(const name of ['pointerdown','pointermove','click','contextmenu'])root.addEventListener(name,guardTouch,true);
 for(const name of ['pointerup','pointercancel','lostpointercapture'])root.addEventListener(name,forget,true);
 const toolButton=e=>{
  const button=e.target.closest('.bar button[data-act],.edTop button[data-act]');
  return button&&Object.hasOwn(modeMenus,button.dataset.act)?button:null;
 };
 const settings=button=>modeMenus[button.dataset.act];
 root.addEventListener('pointerdown',e=>{
  // The canvas has now classified the pen contact as writing or navigation.
  if(e.pointerType==='pen'&&writing())for(const touch of heldTouches.values())reject(touch);
  const button=toolButton(e);if(!button||e.button!==0)return;
  cancel();suppressed=null;
  const pending={id:e.pointerId,x:e.clientX,y:e.clientY,button};
  pending.timer=setTimeout(()=>{
   if(press!==pending||!button.isConnected||blocked(e))return;
   suppressed=button;lastTouch=null;editorAction(settings(button));
  },480);
  press=pending;
 });
 root.addEventListener('pointermove',e=>{
  if(press?.id===e.pointerId&&Math.hypot(press.x-e.clientX,press.y-e.clientY)>9)cancel();
 });
 for(const name of ['pointerup','pointercancel','pointerleave'])root.addEventListener(name,cancel);
 root.addEventListener('click',e=>{
  const button=toolButton(e);if(!button)return;
  if(button===suppressed){e.preventDefault();e.stopPropagation();suppressed=null;return}
  if(fromTouch(e)){
   const now=performance.now();
   if(lastTouch?.button===button&&now-lastTouch.time<350){
    lastTouch=null;lastTouchSettings=now;e.preventDefault();e.stopPropagation();editorAction(settings(button));return;
   }
   lastTouch={button,time:now};return;
  }
  if(e.detail>1){e.preventDefault();e.stopPropagation()}
 },true);
 root.addEventListener('dblclick',e=>{
  // Only accepted touch clicks count toward a double tap, even if the browser
  // sends a synthetic mouse double-click after two rejected palm contacts.
  if(fromTouch(e))return;
  const button=toolButton(e);if(button&&(!lastTouchSettings||performance.now()-lastTouchSettings>350)){e.preventDefault();editorAction(settings(button))}
 });
 root.addEventListener('contextmenu',e=>{
  const button=toolButton(e);if(!button)return;
  e.preventDefault();cancel();
  if(suppressed!==button){suppressed=button;editorAction(settings(button))}
 });
 root.addEventListener('keydown',e=>{
  const button=toolButton(e);
  if(button&&e.shiftKey&&e.key==='Enter'){e.preventDefault();editorAction(settings(button))}
 });
}

function bindSplitResize(root){
 const handle=root.querySelector('.splitResize'),container=handle.parentElement;
 const breakpoint=matchMedia('(max-width:740px)');
 let drag,ratio=50;
 const sync=()=>{
  handle.setAttribute('aria-orientation',breakpoint.matches?'horizontal':'vertical');
  handle.setAttribute('aria-valuenow',String(ratio));
  handle.setAttribute('aria-valuetext','主文档 '+ratio+'%，副文档 '+(100-ratio)+'%');
  root.style.setProperty('--split-primary',ratio+'%');
 };
 breakpoint.addEventListener('change',sync);
 root.splitCleanup=()=>breakpoint.removeEventListener('change',sync);
 const set=value=>{ratio=Math.max(25,Math.min(75,Math.round(value)));sync()};
 handle.onpointerdown=e=>{
  if(e.button!==0)return;
  drag=e.pointerId;handle.setPointerCapture(drag);e.preventDefault();handle.focus({preventScroll:true});
 };
 const move=e=>{
  if(drag!==e.pointerId)return;
  const box=container.getBoundingClientRect(),bar=handle.getBoundingClientRect(),vertical=breakpoint.matches;
  const span=vertical?box.height-bar.height:box.width-bar.width;
  const delta=vertical?e.clientY-box.top-bar.height/2:e.clientX-box.left-bar.width/2;
  if(span>0)set(100*delta/span);
 };
 handle.onpointermove=move;
 handle.onpointerup=e=>{move(e);drag=null};
 handle.onpointercancel=handle.onlostpointercapture=()=>{drag=null};
 // Chromium also emits a mouse dblclick after two rejected palm taps.
 let lastTap;
 handle.onclick=e=>{
  if(!fromTouch(e))return;
  const now=performance.now();
  if(now-lastTap<350){lastTap=undefined;set(50)}else lastTap=now;
 };
 handle.ondblclick=e=>{if(!fromTouch(e))set(50)};
 handle.onkeydown=e=>{
  const change=({ArrowLeft:-5,ArrowUp:-5,ArrowRight:5,ArrowDown:5})[e.key];
  if(change||e.key==='Home'||e.key==='End'){
   e.preventDefault();e.stopPropagation();set(change?ratio+change:e.key==='Home'?25:75);
  }
 };
 sync();
}
function focusPane(pane){
 if(!pane)return;
 if(active===pane)return;
 closeEditorMenu(false,true);
 active=pane;shell?.classList.toggle('secondaryActive',pane===second);updateSharedToolbar();
}
function readingPane(side,value){
 if(!shell)return;
 shell.dataset.reading=value?(side?'secondary':'primary'):'';updateSharedToolbar();
}
function disposeSecond(){
 if(!second)return;
 if(shell.dataset.reading==='secondary')shell.dataset.reading='';
 second.leaveEditor();secondaryRoot.replaceChildren();secondaryRoot.hidden=true;second=null;
 shell.classList.remove('isSplit');shell.removeAttribute('data-preview-grid');focusPane(first);
}
async function closeSecond(){
 const current=second;
 if(!current)return true;
 if(!await current.saveBeforeLeaving()||second!==current)return false;
 disposeSecond();return true;
}
async function openSecond(doc,onSave){
 if(!first||!doc||doc===first.document())return;
 const activeFirst=first;
 await ensurePages(doc);
 if(!first||activeFirst!==first||doc===first.document())return;
 if(doc===second?.document()){second.focus();return}
 if(second&&!await closeSecond())return;
 secondaryRoot.hidden=false;shell.classList.add('isSplit');
 second=createEditor(secondaryRoot,{side:true,activate:()=>focusPane(second),focusReading:v=>readingPane(true,v),
  openSplit:d=>openSecond(d,onSave),showTab:()=>first.focus(),closeSplit:closeSecond,other:()=>first.document(),
  refreshPeer:d=>{if(d===first.document())first.refresh()}});
 return second.openEditor(doc,closeSecond,onSave).then(()=>{second?.focus();first?.renderTabs()});
}
function bindTabDrop(root,overlay,open){
 let drag,suppressed;
 const hit=e=>{
  const r=shell.getBoundingClientRect();
  return e.clientX>=r.left+r.width*.18&&e.clientX<=r.right-r.width*.18&&e.clientY>=r.top+r.height*.2&&e.clientY<=r.bottom-r.height*.12;
 };
 root.addEventListener('pointerdown',e=>{
  if(drag||e.button!==0)return;
  suppressed=null;
  const tab=e.target.closest('.docTabs [data-act^="tab-"]');
  const doc=tab&&item(decodeURIComponent(tab.dataset.act.slice(4)));
  if(!doc||doc===first.document())return;
  drag={id:e.pointerId,y:e.clientY,x:e.clientX,tab,doc,started:false};
  tab.setPointerCapture(e.pointerId);
 });
 root.addEventListener('pointermove',e=>{
  if(drag?.id!==e.pointerId)return;
  if(!drag.started){
   if(e.clientY-drag.y<14||e.clientY-drag.y<Math.abs(e.clientX-drag.x)*.55)return;
   drag.started=true;overlay.hidden=false;
  }
  overlay.classList.toggle('dropReady',hit(e));
 });
 const end=(e,cancel=false)=>{
  if(drag?.id!==e.pointerId)return;
  const {tab,doc,started}=drag;drag=null;
  overlay.hidden=true;overlay.classList.remove('dropReady');
  if(!started)return;
  suppressed=tab;setTimeout(()=>{if(suppressed===tab)suppressed=null},450);
  if(!cancel&&hit(e))Promise.resolve(open(doc)).catch(err=>toast(err.message));
 };
 root.addEventListener('pointerup',end);
 root.addEventListener('pointercancel',e=>end(e,true));
 root.addEventListener('lostpointercapture',e=>end(e,true));
 root.addEventListener('click',e=>{
  if(suppressed?.contains(e.target)){e.preventDefault();e.stopPropagation();suppressed=null}
 },true);
}
export async function openEditor(doc,onBack,onSave){
 await ensurePages(doc);
 const app=query('#app');
 app.innerHTML='<div class="editorShell"><button type="button" class="iconbtn focusRestore" data-act="restoreTools" aria-label="恢复工具栏" title="恢复工具栏 · Esc" hidden>'+icon('restoreTools')+'</button>'+sharedHeader()+'<div class="editorPages"><div id="splitPrimary" class="editorHost primaryEditor"></div><div class="splitResize" role="separator" aria-label="调整双文档分屏比例" aria-controls="splitPrimary" aria-valuemin="25" aria-valuemax="75" tabindex="0"></div><div class="editorHost secondaryEditor" hidden></div></div><div class="sharedPageTools">'+editorFooter('sharedPageCounter','sharedZoomPct')+'</div><div class="splitDrop" hidden><strong>松手分屏编辑</strong></div></div>';
 shell=app.firstElementChild;
 shell.addEventListener('pointerdown',e=>{
  if(shell.hasAttribute('data-tabs-open')&&!e.target.closest('.docTabs,[data-act="toggleTabs"]'))setTabsOpen(false);
 });
 const root=shell.querySelector('.primaryEditor');secondaryRoot=shell.querySelector('.secondaryEditor');
 first=createEditor(root,{activate:()=>focusPane(first),focusReading:v=>readingPane(false,v),
  openSplit:d=>openSecond(d,onSave),showTab:()=>second?.focus(),closeSplit:closeSecond,other:()=>second?.document(),
  refreshPeer:d=>{if(d===second?.document())second.refresh()}});
 focusPane(first);bindTabDrop(shell,shell.querySelector('.splitDrop'),d=>openSecond(d,onSave));bindToolGestures(shell);bindSplitResize(shell);
 const opening=shell;
 return first.openEditor(doc,onBack,onSave).then(()=>{if(opening===shell)animateIn(shell)});
}
let fullscreenFocusShell=null;
if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{
 if(document.hidden)for(const pane of [first,second])pane?.retryInk().catch(()=>{});
});
if(typeof document!=='undefined')document.addEventListener('fullscreenchange',()=>{
 if(document.fullscreenElement&&shell){
  fullscreenFocusShell=shell;if(!shell.hasAttribute('data-zen'))setFocusChrome(true);
 }else if(!document.fullscreenElement){
  if(shell&&shell===fullscreenFocusShell&&shell.hasAttribute('data-zen'))setFocusChrome(false);
  fullscreenFocusShell=null;
 }
});
export function leaveEditor(){closeEditorMenu(false,true);fullscreenFocusShell=null;disposeSecond();first?.leaveEditor();shell?.splitCleanup?.();first=null;active=null;shell=null}
export function editorAction(a){
 if(a==='systemBack'){
  if(closeEditorMenu(true)||closeInkParameters(true))return;
  if(shell?.hasAttribute('data-tabs-open')){setTabsOpen(false);return}
  const audioPane=[active,first,second].find(p=>p?.audioState().open);
  if(audioPane){audioPane.editorAction('audioInk');return}
  if(shell?.hasAttribute('data-zen')){toggleFocusChrome(false);return}
  if(document.fullscreenElement)return document.exitFullscreen();
  const primary=first,reference=second;
  return (async()=>{
   if(!primary||reference&&!await reference.saveBeforeLeaving())return;
   if(await primary.saveBeforeLeaving()&&primary===first&&reference===second)await primary.backToShelf();
  })();
 }
 if(a==='back'&&backEditorMenu())return;
 if(a==='back'&&closeInkParameters(true))return;
 if(a==='back'&&shell?.hasAttribute('data-tabs-open')){setTabsOpen(false);return}
 if(a==='focusMode'||a==='restoreTools'){toggleFocusChrome(a==='focusMode');return}
 if(a==='back'&&shell?.hasAttribute('data-zen')){toggleFocusChrome(false);return}
 if(a==='toggleTabs'){setTabsOpen(!shell?.hasAttribute('data-tabs-open'));return}
 if(a==='sharedClose')return closeSecond();
 if(a==='sharedBack')return first?.editorAction('back');
 if(a==='openTab'||a.startsWith('tab-')||a.startsWith('closeTab-'))return first?.editorAction(a);
 return active?.editorAction(a);
}
export function editorKey(e){
 if(e.key==='Escape'&&shell?.hasAttribute('data-zen')){e.preventDefault();toggleFocusChrome(false);return}
 if(e.key==='Escape'&&shell?.hasAttribute('data-tabs-open')){e.preventDefault();setTabsOpen(false);return}
 return active?.editorKey(e);
}
export function importPageTarget(){return active?.importPageTarget()}
export function appendImportedPages(pages,target,assets,onSaved){
 const editor=[first,second].find(pane=>pane&&pane.document()===target?.doc);
 if(!editor)throw Error('目标笔记已关闭，请重新选择');
 return editor.appendImportedPages(pages,target,assets,onSaved);
}
