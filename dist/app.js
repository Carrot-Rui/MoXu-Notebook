import {emptyArt,folderArt} from './shelf-art.js';
import {resumeAndroidExport} from './android-export.js';
import {interruptedRecordings,restoreRecording} from './recording-journal.js';
import {startNativeMirror,flushNativeMirror,selectMirrorDirectory,exportNativeMirror,restoreNativeMirror,mirrorStatus} from './native-mirror.js';
import {openWebDavSettings,startWebDavSync,webDavAvailable,isWebDavApplying} from './webdav-sync.js';
import {setPenOnlyPreference} from './pen-input.js';
import {expandFiles,readDocument} from './import.js';
import {makeDeltaFile,makeBackup,readBackup,saveAndroidBackup,exportDelta,applyDelta,acknowledgeDelta} from './backup.js';
import {thumbnailFor} from './thumbnail.js';
import {animateIn,animateShelfLayout,visibleShelfCards,enterMenuLevel,$,btn,icon,esc,modal,close,toast,uid,download} from './ui.js';
import {state,load,save,failedInkWrites,unprotectedInk,withInkDatabase,purgeTrashedDocument,item,paper,ancestors,children,visible,recoverInk,loadWallpaper,ensurePages} from './data.js';
import {pickNativePdf,isManagedPdf,discardPdf,managedPdfThreshold} from './managed-pdf.js';
import {importPdf,renderPdf,embeddedPdfCopy} from './pdf.js';
import {paperPicker,wirePaper,picker,wirePicker,sheetOptions,wireSheetOptions,applySheetOptions,wireImageFile,selectedImage} from './previews.js';
import {bindFileGestures} from './file-gestures.js';
import {openEditor,appendImportedPages,importPageTarget,editorAction,leaveEditor,editorKey} from './editor.js';
import {renderWallpaper,setWallpaper,wallpaperDialog} from './wallpaper.js';
let multi=false,shelfReturn=null;const picked=new Set();
const labels={all:'全部文件',recent:'最近打开',star:'收藏',trash:'回收站'};
const narrowShelf=matchMedia('(max-width:680px)');
let section='all',folder=null,side=!narrowShelf.matches,desktopSide=true,q='',selected=null,mode='library';
const decodedCovers=new WeakMap();
const date=t=>t?new Date(t).toLocaleDateString('zh-CN',{month:'short',day:'numeric'}):'';
const cover=x=>/^#[a-f0-9]{6}$/i.test(x.color)?x.color:x.type==='pdf'?'#ab7967':state.theme;
// Keep saved colors untouched. Adapt only the UI tones so that even a custom
// white / black accent has contrast on filled buttons and plain surfaces.
function uiTone(hex,lighten,limit=lighten ? .4 : .15){
 const rgb=hex.slice(1).match(/../g).map(pair=>parseInt(pair,16));
 const linear=value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4;
 for(let i=0;i<=20;i++){
  const result=rgb.map(c=>Math.round(c+((lighten?255:0)-c)*i/20));
  const [r,g,b]=result.map(c=>linear(c/255)),luma=r*.2126+g*.7152+b*.0722;
  if(lighten?luma>=limit:luma<=limit)return 'rgb('+result.join(',')+')';
 }
}
export function theme(){
 const root=document.documentElement,accent=/^#[a-f0-9]{6}$/i.test(state.theme)?state.theme:'#0867db';
 const solid=uiTone(accent,false);
 root.style.setProperty('--solid',solid);
 root.style.setProperty('--accent',state.dark?uiTone(accent,true):solid);
 root.style.setProperty('--emphasis',uiTone(accent,state.dark,state.dark ? .48 : .108));
 root.classList.toggle('dark',state.dark);
 const chrome=document.querySelector('meta[name="theme-color"]');
 if(chrome)chrome.content=state.dark?'#14161A':'#ffffff';
}
let pendingWrites=0;
const writeFailures=new Map();
// A successful write acknowledges its own scope. A whole-document retry also
// covers its pages, but saving a thumbnail does not acknowledge a failed page.
function trackWrite(x,replace,patch,failed){
 if(replace&&!failed){writeFailures.clear();return}
 if(patch?.inkChanges)return;
 const scope=patch?.page?'page:'+patch.page.id:patch?.metadata?'metadata':'document';
 for(const doc of replace?state.items:Array.isArray(x)?x:[x]){
  const key=doc?.id??null,errors=writeFailures.get(key);
  if(failed){
   // Uncommitted imports and detached shelf drafts are discarded on rollback.
   if(doc&&item(key)!==doc)continue;
   if(!errors)writeFailures.set(key,new Set([scope]));else errors.add(scope);
  }else if(errors){
   errors.delete(scope);
   if(!errors.size||scope==='document')writeFailures.delete(key);
  }
 }
}
export async function persist(x=null,replace=false,patch=null){
 if(x&&!patch?.metadata)for(const doc of Array.isArray(x)?x:[x])doc.updated=Date.now();
 pendingWrites++;status();
 try{await save(x,replace,patch);trackWrite(x,replace,patch,false)}
 catch(e){
  if(patch?.inkChanges)failedInkWrites.set(patch.page,x);
  else trackWrite(x,replace,patch,true);
  toast(e.message);throw e;
 }finally{pendingWrites--;status()}
}
function status(){
 const failed=writeFailures.size>0||failedInkWrites.size>0;
 for(const el of document.querySelectorAll('#saved,[data-editor-saved]')){
  el.toggleAttribute('data-error',failed);
  el.textContent=failed?'保存失败，请导出备份':unprotectedInk.size?'应急记录不可用，正在保存…':pendingWrites?'正在保存…':'已保存到本机';
 }
}
function folderTree(){
 const groups=new Map(),result=[];
 for(const x of state.items)if(x.type==='folder'&&!x.deleted){
  if(!groups.has(x.parent))groups.set(x.parent,[]);
  groups.get(x.parent).push(x);
 }
 const sorted=id=>(groups.get(id)||[]).sort((a,b)=>b.name.localeCompare(a.name,'zh'));
 const stack=sorted(null).map(x=>[x,0]);
 while(stack.length){
  const [x,depth]=stack.pop(),id=esc(x.id);
  result.push('<button data-drop-id="'+id+'" data-folder="'+id+'" '+(folder===x.id?'class="active" aria-current="page" ':'')+
   'style="--depth:'+Math.min(depth,5)+';--folder-color:'+cover(x)+'" title="'+esc(x.name)+'">'+icon('folder',18)+'<span>'+esc(x.name)+'</span></button>');
  for(const child of sorted(x.id))stack.push([child,depth+1]);
 }
 return result.join('');
}
function navigate(s,id=null){
 cancelOpening();
 const direction=folder&&(!id||item(folder)?.parent===id)?-1:id?1:0;
 section=s;folder=id;q='';picked.clear();multi=false;if(narrowShelf.matches)side=false;library(true,direction);
}
function clearSearch(){
 q='';picked.clear();library();$('.bodyArea').scrollTop=0;$('#search').focus({preventScroll:true});
}
function items(){
 let a=state.items.filter(x=>section==='trash'?x.deleted:visible(x)&&(section==='star'?x.star:section==='recent'?x.recent: q?(folder?ancestors(x).slice(0,-1).some(p=>p.id===folder):true):x.parent===folder));
 a=a.filter(x=>x.name.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()));
 a.sort((a,b)=>section==='recent'?Number(b.recent)-Number(a.recent):(b.type==='folder')-(a.type==='folder')||(state.sort==='name'?a.name.localeCompare(b.name,'zh'):Number(b[state.sort]||0)-Number(a[state.sort]||0)));return a
}
const emptyMessages={
 all:['创建你的第一本笔记','也可以导入 PDF、Word 或图片，在上面直接批注。'],
 star:['还没有收藏','从文件菜单选择「收藏」，即可在这里找到它。'],
 recent:['还没有最近打开的文件','打开过的笔记和 PDF 会按时间排列在这里。'],
 trash:['回收站是空的','移入回收站的文件可以在这里恢复。']
};
function fileCard(x){
 const id=esc(x.id),name=esc(x.name),isFolder=x.type==='folder';
 const stamp=date(section==='recent'?x.recent:x.updated);
 const meta=(isFolder?children(x.id).length+' 项':(x.pages?.length||0)+' 页')+(stamp?'<span class="shelfDate">'+stamp+'</span>':'');
 const sel=picked.has(x.id),checked=sel?'checked':'';
 return `<article class="card shelfCard${isFolder?' folderCard':''}${sel?' picked':''}" data-file-id="${id}" data-trashed="${!!x.deleted}" ${isFolder&&!x.deleted?'data-drop-id="'+id+'"':''}>
  ${multi?'<label class="selectCard"><input type="checkbox" data-pick="'+id+'" aria-label="选择 '+name+'" '+checked+'></label>':''}
  <button type="button" draggable="${!x.deleted&&!multi}" class="cardOpen" data-open="${id}" ${multi?'aria-pressed="'+sel+'"':''}>
   <span class="shelfCover cover-${x.type}" style="--cover:${cover(x)}">${coverGraphic(x)}</span>
   <span class="shelfDetails"><span class="shelfName"><strong title="${name}">${name}</strong>${x.star?'<span class="shelfStar" aria-label="已收藏">'+icon('star',13)+'</span>':''}</span><small>${meta}</small></span>
  </button>
  <button type="button" class="iconbtn more" data-options="${id}" aria-haspopup="dialog" aria-label="${name}的文件操作">${icon('more',17)}</button>
 </article>`;
}
function renderBody(){
 const list=items(),body=$('.bodyArea'),focused=document.activeElement;
 const visibleIds=new Set(list.map(x=>x.id));
 for(const id of picked)if(!visibleIds.has(id))picked.delete(id);
 const tools=$('#batchTools');
 const selection=picked.size===list.length&&list.length>0;
 tools.innerHTML=multi?'<span>已选 '+picked.size+' 项</span>'+btn('selectVisible',selection?'取消全选':'全选',null)+
  (section==='trash'?btn('batchTrash','恢复','undo'):btn('batchMove','移动','folder')+btn('batchTrash','移至回收站','trash','danger')):'';
 for(const b of tools.querySelectorAll('button'))b.disabled=b.dataset.act==='selectVisible'?!list.length:!picked.size;
 const focusKey=body.contains(focused)&&['pick','open','options'].find(key=>focused.dataset[key]);
 $('#total').textContent=list.length?list.length+' 项':'';
 $('.shelfTools').hidden=!list.length&&!multi;
 if(list.length){
  const group=(docs,cls,title='')=>'<section class="shelfGroup">'+(title?'<h2>'+title+'</h2>':'')+
   '<div class="cards shelfCards '+cls+'">'+docs.map(fileCard).join('')+'</div></section>';
  if(state.layout==='rows')body.innerHTML=group(list,'rows');
  else{
   const folders=list.filter(x=>x.type==='folder'),files=list.filter(x=>x.type!=='folder');
   body.innerHTML=(folders.length?group(folders,'folderGrid',files.length?'文件夹':''):'')+
    (files.length?group(files,'bookGrid',folders.length?'文档':''):'');
  }
  for(const image of body.querySelectorAll('[data-cover-state="loading"] img'))if(image.complete)finishCover(image);
  if(focusKey)body.querySelector('[data-'+focusKey+'="'+CSS.escape(focused.dataset[focusKey])+'"]')?.focus({preventScroll:true});
  return;
 }
 const [title,detail]=q?['没有找到相关文件','试试其他文件名，或清除搜索。']:folder?['文件夹为空','新建笔记，或导入已有文件。']:emptyMessages[section];
 const actions=q?btn('clear','清除搜索',null,'secondary'):section==='all'?btn('note','新建笔记','compose','primary')+btn('importFiles','导入文件','import','secondary'):'';
 body.innerHTML='<div class="empty shelfEmpty">'+emptyArt(q?'search':folder?'folder':section)+'<h2>'+title+'</h2><p>'+detail+'</p>'+(actions?'<div class="actions">'+actions+'</div>':'')+'</div>';
}
function finishCover(image){
 const cover=image.closest('.shelfBook[data-cover-state="loading"]');
 if(!cover||image.dataset.decoding)return;
 image.dataset.decoding='true';
 const show=()=>{
  if(!image.isConnected)return;
  cover.classList.remove('skeleton');
  if(image.naturalWidth){
   const doc=item(cover.closest('[data-file-id]').dataset.fileId);
   if(doc)decodedCovers.set(doc,image.getAttribute('src'));
   cover.dataset.coverState='ready';
  }else{
   cover.dataset.coverState='error';cover.classList.replace('firstPage','dyedCover');image.hidden=true;
  }
 };
 if(image.naturalWidth&&image.decode)image.decode().then(show,show);else show();
}
function sideState(moveFocus=false){
 syncBrowserHistory();
 const app=$('#app'),drawer=app.querySelector('.shelfSide'),main=app.querySelector('.shelfMain');
 if(!drawer||!main)return;
 const toggle=main.querySelector('[data-act="side"]'),veil=app.querySelector('.veil');
 const modal=side&&narrowShelf.matches,active=document.activeElement,wasOpen=drawer.dataset.open==='true';
 app.classList.toggle('sideClosed',!side);
 drawer.dataset.open=String(side);veil.dataset.open=String(modal);
 toggle.setAttribute('aria-controls',drawer.id);toggle.setAttribute('aria-expanded',String(side));
 drawer.inert=!side;
 if(!modal)main.inert=false;
 if(!side&&(drawer.contains(active)||active===veil))toggle.focus({preventScroll:true});
 drawer.setAttribute('aria-hidden',String(!side));
 if(modal){
  drawer.setAttribute('role','dialog');drawer.setAttribute('aria-modal','true');
  if(!wasOpen||moveFocus)drawer.querySelector('.shelfDismiss').focus({preventScroll:true});
 }else{
  drawer.removeAttribute('role');drawer.removeAttribute('aria-modal');
  if(side&&active.classList?.contains('shelfDismiss'))drawer.querySelector('[aria-current="page"],.shelfNav button')?.focus({preventScroll:true});
 }
 main.inert=modal;veil.inert=!modal;
}
function toggleSide(){
 side=!side;
 if(!narrowShelf.matches)desktopSide=side;
 sideState(true);
}
narrowShelf.addEventListener('change',()=>{
 side=narrowShelf.matches?false:desktopSide;
 sideState();
});
const coverStyles={preview:'首页预览',linen:'布纹',bamboo:'竹青',sand:'暖砂',plum:'暮紫',photo:'相册图片'};
function coverGraphic(x){
 if(x.type==='folder')return folderArt;
 const photo=x.coverStyle==='photo'&&x.coverImage;
 const first=x.pages?.[0],blank=first?.type==='blank'&&!first.template&&!first.color&&!first.tone&&!Number.isInteger(first.source)&&!first.strokes.some(s=>!s.deleted);
 const image=photo||(!blank&&(!x.coverStyle||x.coverStyle==='preview'||x.type==='pdf')&&x.thumb);
 if(image&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)){
  const ready=decodedCovers.get(x)===image;
  return '<span class="shelfBook firstPage'+(ready?'':' skeleton')+'" data-cover-state="'+(ready?'ready':'loading')+'"><img loading="lazy" decoding="async" draggable="false" alt="" src="'+esc(image)+'"></span>';
 }
 return dyedCover(Object.hasOwn(coverStyles,x.coverStyle)?x.coverStyle:'linen');
}
function dyedCover(skin){
 return '<span class="shelfBook dyedCover skin-'+skin+'" aria-hidden="true"><span class="bindingLines"></span></span>';
}
function coverPicker(){
 const sample=k=>k==='photo'?'<span class="coverSample photoChoice">'+icon('plus',21)+'</span>':
  k==='preview'?'<span class="coverSample coverPreview">'+icon('book',23)+'</span>':'<span class="coverSample">'+dyedCover(k)+'</span>';
 return '<label>封面款式</label>'+picker('coverStyle',coverStyles,sample)+'<input id="coverPhoto" type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="从相册选择封面"><img id="coverPhotoPreview" hidden alt="相册封面预览">';
}
function wireCover(){
 const photo=$('#coverPhoto'),preview=$('#coverPhotoPreview');
 wirePicker('coverStyle',k=>{photo.hidden=k!=='photo';preview.hidden=photo.hidden||!preview.getAttribute('src')});
 wireImageFile(photo,preview,12);
}
let backing=false,restoringBackup=false,importRunning=false,preparingBackup=false;
let syncBrowserHistory=()=>{};
const currentRevision=()=>withInkDatabase(({revision})=>revision);
const isAndroid=Boolean(window.MoxuAndroid);
function backAvailable(){
 const dlg=$('#dialog');
 return Boolean(backing||restoringBackup||opening||dlg.open&&dlg.dataset.motionState!=='closing'||mode==='editor'||document.fullscreenElement||
  multi||folder||q||section!=='all'||side&&narrowShelf.matches);
}
async function goBack(){
 if(backing||restoringBackup)return;
 const dlg=$('#dialog');
 if(dlg.open&&dlg.dataset.motionState!=='closing'){dlg.dispatchEvent(new Event('cancel',{cancelable:true}));return}
 if(opening){cancelOpening();return}
 if(mode==='editor'){
  backing=true;
  try{await editorAction('systemBack')}finally{backing=false}
  return;
 }
 if(document.fullscreenElement){await document.exitFullscreen();return}
 if(side&&narrowShelf.matches){side=false;sideState();return}
 if(multi){multi=false;picked.clear();library();return}
 if(q){clearSearch();return}
 if(folder){navigate('all',item(folder)?.parent||null);return}
 if(section!=='all')navigate('all');
}
window.moxuHandleBack=()=>{
 if(restoringBackup){toast('正在恢复备份，请稍候');return true}
 if(!backAvailable()){
  if(!importRunning&&!preparingBackup)return false;
  toast(importRunning?'正在导入文件，请稍候':'正在备份，请稍候');return true;
 }
 goBack().catch(e=>toast(e.message)).finally(()=>{if(!window.MoxuAndroid)syncBrowserHistory()});return true;
};
// The system dispatches edge gestures in the Android host. Browser navigation
// uses a single same-document history entry on the separately served website.
if(!isAndroid){
 // Keep exactly one extra entry while an in-app Back action exists. A UI
 // close removes it too, without dispatching a second action on popstate.
 let removing=false,navigating=false;
 syncBrowserHistory=()=>{
  if(removing||navigating||backing)return;
  const needed=backAvailable()||importRunning||preparingBackup;
  if(needed&&!history.state?.moxuBack)history.pushState({moxuBack:true},'');
  else if(!needed&&history.state?.moxuBack){removing=true;history.back()}
 };
 window.addEventListener('popstate',async()=>{
  if(removing){removing=false;syncBrowserHistory();return}
  if(history.state?.moxuBack||navigating)return;
  navigating=true;
  try{
   if(restoringBackup||!backAvailable())window.moxuHandleBack();
   else await goBack();
  }catch(err){toast(err.message)}
  finally{navigating=false;syncBrowserHistory()}
 });
 new MutationObserver(syncBrowserHistory).observe($('#dialog'),{attributes:true,attributeFilter:['open','data-motion-state']});
 document.addEventListener('fullscreenchange',syncBrowserHistory);
 window.addEventListener('pageshow',syncBrowserHistory);
 let edgeTouch=null;
 document.addEventListener('touchstart',event=>{
  const t=event.touches[0];
  edgeTouch=event.touches.length===1&&t&&backAvailable()&&(t.clientX<=26||t.clientX>=innerWidth-26)?{x:t.clientX,y:t.clientY}:null;
 },{passive:true,capture:true});
 document.addEventListener('touchcancel',()=>{edgeTouch=null},{passive:true,capture:true});
 document.addEventListener('touchend',event=>{
  const start=edgeTouch;edgeTouch=null;if(!start||event.touches.length)return;
  const t=event.changedTouches[0],dx=t.clientX-start.x,dy=t.clientY-start.y;
  if(Math.abs(dx)>=65&&Math.abs(dx)>Math.abs(dy)*1.55&&((start.x<=26&&dx>0)||(start.x>=innerWidth-26&&dx<0))){
   event.stopPropagation();if(event.cancelable)event.preventDefault();window.moxuHandleBack();
  }
 },{passive:false,capture:true});
}
function mountShelf(app){
 const nav=Object.keys(labels).map((key,i)=>'<button '+(key==='all'?'data-drop-id="" ':'')+'data-nav="'+key+'">'+icon(['folders','recent','star','trash'][i])+labels[key]+'</button>').join('');
 app.innerHTML=`
  <button class="veil" data-act="side" tabindex="-1" aria-hidden="true" aria-label="收起侧栏"></button>
  <aside id="shelf-sidebar" class="shelfSide" aria-label="文件导航">
   <div class="brand shelfBrand"><img src="./icon.svg" alt="" width="36" height="36"><strong>墨序笔记</strong>${btn('side','收起侧栏','close','shelfDismiss',true)}</div>
   <nav class="nav shelfNav">${nav}</nav>
   <div class="sideFolders"><div class="secTitle"><span>我的文件夹</span>${btn('rootFolder','新建文件夹','plus','',true)}</div><div class="tree"></div></div>
   <div class="sideFoot shelfFoot">${btn('cloudBackup','网盘与备份','cloud')}${btn('settings','设置','settings')}</div>
  </aside>
  <main class="shelfMain">
   <div class="shelfUtility">${btn('side','切换侧栏','panel','',true)}
    <label class="searchBox">${icon('search',18)}<input type="search" id="search" aria-label="搜索文件" placeholder="搜索文件" enterkeyhint="search" autocomplete="off"></label>
    <span class="push"></span>${btn('full','切换全屏','screen','',true)}${btn('new','新建','plus','primary shelfCreate')}
   </div>
   <header class="shelfHeading">
    <div class="shelfHeadingRow"><h1></h1><span id="total" aria-live="polite"></span>
     <div class="shelfTools">
      ${btn('multi','多选','select')}${btn('sort','排序','sort','sortButton')}
      <div class="seg" role="group" aria-label="显示方式">${btn('grid','网格视图','grid','',true)}${btn('rows','列表视图','list','',true)}</div>
     </div>
    </div>
    <div id="batchTools"></div>
   </header>
   <div class="bodyArea"></div>
  </main>`;
 $('#search').oninput=e=>{cancelOpening();q=e.target.value.trim();picked.clear();syncBrowserHistory();renderBody();$('.bodyArea').scrollTop=0};
 const drawer=app.querySelector('.shelfSide');
 drawer.addEventListener('keydown',event=>{
  if(!side||!narrowShelf.matches||$('#dialog').open)return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();toggleSide();return}
  if(event.key!=='Tab')return;
  const buttons=[...drawer.querySelectorAll('button:not(:disabled)')];
  const next=event.shiftKey?buttons.at(-1):buttons[0],edge=event.shiftKey?buttons[0]:buttons.at(-1);
  if(document.activeElement===edge){event.preventDefault();next.focus()}
 });
 const body=app.querySelector('.bodyArea');
 for(const type of ['load','error'])body.addEventListener(type,e=>{
  if(e.target.matches?.('.shelfBook[data-cover-state="loading"] img'))finishCover(e.target);
 },true);
 body.addEventListener('keydown',e=>{
  if(e.key!=='ContextMenu'&&!(e.shiftKey&&e.key==='F10'))return;
  const card=e.target.closest('[data-file-id]');if(!card)return;
  e.preventDefault();options(card.dataset.fileId);
 });
}
function library(animate=false,direction=0){
 const returning=mode==='editor'&&shelfReturn;
 if(mode==='editor')leaveEditor();
 shelfReturn=null;
 mode='library';theme();
 const app=$('#app');
 if(!app.querySelector('.shelfMain'))mountShelf(app);
 sideState();
 const tree=app.querySelector('.shelfSide .tree'),treeMarkup=folderTree();
 if(tree.renderedFolders!==treeMarkup){tree.innerHTML=treeMarkup;tree.renderedFolders=treeMarkup}
 for(const button of app.querySelectorAll('.shelfNav [data-nav]')){
  const current=section===button.dataset.nav&&!folder;button.classList.toggle('active',current);
  if(current)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
 }
 const heading=app.querySelector('.shelfHeading'),oldPath=heading.querySelector('.shelfCrumb');
 oldPath?.remove();
 if(folder){
  const links=ancestors(item(folder)).slice(0,-1).map(x=>icon('right',12)+'<button data-folder="'+esc(x.id)+'" data-drop-id="'+esc(x.id)+'">'+esc(x.name)+'</button>');
  heading.insertAdjacentHTML('afterbegin','<nav class="shelfCrumb" aria-label="文件路径"><button data-nav="all" data-drop-id="">全部文件</button>'+links.join('')+'</nav>');
 }
 heading.querySelector('h1').textContent=folder?item(folder)?.name:labels[section];
 app.querySelector('.shelfCreate').hidden=section!=='all';
 const crumbs=heading.querySelector('.shelfCrumb');
 if(crumbs)crumbs.scrollLeft=crumbs.scrollWidth;
 const check=app.querySelector('[data-act="multi"]'),label=multi?'完成':'多选';
 check.classList.toggle('active',multi);check.setAttribute('aria-pressed',String(multi));
 check.setAttribute('aria-label',label);check.title=label;check.lastChild.textContent=label;
 for(const button of app.querySelectorAll('.shelfTools .seg button')){
  const active=button.dataset.act===state.layout;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
 }
 const search=$('#search');if(search.value!==q)search.value=q;
 renderBody();renderWallpaper();
 const body=$('.bodyArea');
 if(animate)body.scrollTop=0;
 if(returning&&section===returning.section&&folder===returning.folder&&q===returning.q){
  body.scrollTop=returning.top;tree.scrollTop=returning.tree;
  const button=body.querySelector('[data-open="'+CSS.escape(returning.id)+'"]');
  if(button){
   button.focus({preventScroll:true});
   const view=body.getBoundingClientRect(),card=button.getBoundingClientRect();
   if(card.bottom<=view.top||card.top>=view.bottom)button.scrollIntoView({block:'nearest',behavior:'instant'});
  }
 }
 if(animate)animateIn(body,returning?-1:direction);
}
const palette=['#0867db','#416c96','#188462','#d78c24','#8561bf','#d05465'];
function colorPicker(id,label,value){
 const swatches=palette.map(c=>'<button type="button" aria-label="'+label+' '+c+'" data-swatch="'+c+'" '+
  (id==='themeColor'?'data-theme="'+c+'" ':'')+'aria-pressed="'+(value.toLowerCase()===c)+'" style="--chip:'+c+'"></button>');
 return '<div class="colorPicker" role="group" aria-label="'+label+'">'+swatches.join('')+
  '<input type="color" id="'+id+'" aria-label="自定义'+label+'" value="'+esc(value)+'"></div>';
}
function updateColorPicker(input,color){
 input.value=color;
 for(const b of input.parentElement.querySelectorAll('[data-swatch]'))b.setAttribute('aria-pressed',String(b.dataset.swatch===input.value));
}
function wireName(input){
 input.oninput=()=>input.setCustomValidity('');
 return ()=>{
  const name=input.value.trim();
  input.setCustomValidity(name?'':'名称不能只包含空格');
  if(!name)input.reportValidity();
  return name;
 };
}
function create(k,root=false){
 const parent=root?null:folder,note=k==='note',title=note?'新建笔记':'新建文件夹';
 const color='<label for="cover">'+(note?'布纹颜色':'文件夹颜色')+'</label>'+colorPicker('cover',note?'布纹颜色':'文件夹颜色',state.theme);
 const options=note?`<div class="seg createTabs" role="group" aria-label="笔记选项">
  <button type="button" data-customize="paper" aria-controls="paperOptions" aria-pressed="true">纸张</button>
  <button type="button" data-customize="cover" aria-controls="coverOptions" aria-pressed="false">封面</button></div>
  <div class="createPanels">
   <div id="paperOptions"><label>纸张模板</label>${paperPicker('paper')}${sheetOptions()}</div>
   <div id="coverOptions" hidden>${coverPicker()}${color}</div>
  </div>`:color;
 modal(title,`<form id="createForm">
  <div class="createFields"><label for="name">名称</label><input id="name" maxlength="160" required autocomplete="off" placeholder="${note?'笔记名称':'文件夹名称'}">${options}</div>
  <div class="foot"><button class="primary" type="submit">创建</button></div></form>`);
 const form=$('#createForm'),submit=form.querySelector('[type=submit]'),coverInput=$('#cover'),readName=wireName($('#name'));
 const ownsDialog=()=>mode==='library'&&!!form.closest('#dialog[open]:not([data-motion-state=closing])');
 function customize(page,animate=true){
  if(!note)return;
  const isCover=page==='cover',shown=isCover?$('#coverOptions'):$('#paperOptions');
  if(!shown.hidden)return;
  for(const b of form.querySelectorAll('[data-customize]'))b.setAttribute('aria-pressed',String(b.dataset.customize===page));
  $('#coverOptions').hidden=!isCover;$('#paperOptions').hidden=isCover;
  if(animate)enterMenuLevel(shown,isCover?1:-1);
 }
 if(note){
  wirePaper('paper');wireCover();wireSheetOptions();
  for(const b of form.querySelectorAll('[data-customize]'))b.onclick=()=>customize(b.dataset.customize);
  form.addEventListener('invalid',e=>{if(e.target.closest('#paperOptions'))customize('paper',false)},true);
 }
 form.style.setProperty('--cover',coverInput.value);
 const choose=color=>{
  updateColorPicker(coverInput,color);
  form.style.setProperty('--cover',color);
  if(note)form.querySelector('[data-picker="coverStyle"] [data-value="linen"]').click();
 };
 for(const b of form.querySelectorAll('[data-swatch]'))b.onclick=()=>choose(b.dataset.swatch);
 coverInput.oninput=()=>choose(coverInput.value);
 $('#name').focus({preventScroll:true});
 form.onsubmit=async e=>{
  e.preventDefault();if(submit.disabled)return;
  const name=readName();if(!name)return;
  submit.disabled=true;form.setAttribute('aria-busy','true');
  try{
   const now=Date.now(),x={id:uid(),parent,name,type:k,color:$('#cover').value,created:now,updated:now};
   if(k==='note'){
    const p=applySheetOptions(paper($('#paper').value));
    x.pageMode=state.defaultPageMode;x.pagesPerView=state.defaultPagesPerView;x.coverStyle=$('#coverStyle').value;
    // Capture both files before yielding. A replacement dialog can reuse the same IDs.
    const photo=x.coverStyle==='photo'&&$('#coverPhoto'),template=p.type==='custom'&&$('#template');
    if(photo&&!photo.files.length){customize('cover');return toast('请先选择封面图片')}
    if(template&&!template.files.length){customize('paper');return toast('请选择模板图片')}
    if(photo||template){
     const [jacket,sheet]=await Promise.all([photo&&selectedImage(photo),template&&selectedImage(template)]);
     if(jacket)x.coverImage=jacket;
     if(sheet)p.template=sheet;
    }
    x.pages=[p];
   }
   if(note)await addAndOpen(x,{shouldOpen:ownsDialog});
   else{
    await saveNewFiles(x,parent);state.items.push(x);
    if(ownsDialog()){close();navigate('all',parent)}
    else if(mode==='library')library();
   }
  }catch(err){toast(err.message)}finally{submit.disabled=false;form.removeAttribute('aria-busy')}
 };
}
async function returnToShelf(){
 if(isAndroid)try{await flushNativeMirror()}catch{
  modal('本机镜像暂未更新','<p>笔记已保存到本机数据库。请检查剩余空间，再重试镜像。</p><div class="foot">'+btn('close','留在笔记',null,'secondary')+'<button id="leaveSavedNote">返回书架</button></div>');
  $('#leaveSavedNote').onclick=()=>{close();library(true)};
  return;
 }
 library(true);
}
async function showDocument(x){
 cancelOpening();
 shelfReturn={section,folder,q,id:x.id,top:$('.bodyArea')?.scrollTop||0,tree:$('.shelfSide .tree')?.scrollTop||0};
 mode='editor';syncBrowserHistory();
 try{await openEditor(x,returnToShelf,persist);status()}catch(err){library();throw err}
}
const pendingFolderWrites=new Set();
async function saveNewFiles(files,parent){
 if(parent!=null){
  // A queued move to trash changes the visible shelf only after its write commits.
  while(pendingFolderWrites.size)await Promise.allSettled(pendingFolderWrites);
  const target=item(parent);
  if(target?.type!=='folder'||!visible(target))throw Error('原文件夹已不可用，请重新选择保存位置');
 }
 return persist(files);
}
async function addAndOpen(x,{onSaved,shouldOpen}={}){
 try{x.thumb=await thumbnailFor(x)}catch{}
 x.recent=Date.now();
 await saveNewFiles(x,x.parent);state.items.push(x);onSaved?.();
 if(shouldOpen&&!shouldOpen()){
  if(mode==='library')renderBody();
  return false;
 }
 multi=false;picked.clear();close();await showDocument(x);
 return true;
}
function syncBusy(){
 if(!isWebDavApplying())return false;
 toast('同步正在合并，请稍后重试');return true;
}
// File reads can outlive the picker and are not yet reflected in the database revision.
function importOrRestoreBusy(dialog){
 if(importRunning){
  const message='正在导入文件，请稍后再试';
  if(!dialog)toast(message);
  else if(!dialog.querySelector('.importWait')){
   const status=document.createElement('p');status.className='detail importWait';status.role='status';
   status.textContent=message;dialog.querySelector('.foot').before(status);
  }
  return true;
 }
 if(restoringBackup){toast('正在恢复备份，请稍后再试');return true}
 return syncBusy();
}
function finishImport(){
 importRunning=false;syncBrowserHistory();
 $('#dialog .importWait')?.remove();
}
// Lazy page reads can finish after another tap, Back, or a change of folder.
// Keep the shelf interactive and only let the last live request mount the editor.
let opening=null;
function cancelOpening(){
 opening?.button?.removeAttribute('aria-busy');
 opening=null;
}
async function open(id){
 if(mode!=='library'||opening?.id===id||syncBusy())return;
 if(multi){togglePick(id);return}
 const x=item(id);if(!x)return;
 if(x.deleted)return options(id);if(x.type==='folder')return navigate('all',id);
 cancelOpening();
 const request=opening={id,button:$('.bodyArea')?.querySelector('[data-open="'+CSS.escape(id)+'"]')};
 request.button?.setAttribute('aria-busy','true');syncBrowserHistory();
 const current=()=>opening===request&&mode==='library'&&item(id)===x&&visible(x)&&!$('#dialog[open]:not([data-motion-state=closing])');
 try{
  await ensurePages(x);
  if(!current())return;
  const previous=x.recent;x.recent=Date.now();
  try{await persist(x,false,{metadata:true})}catch(err){x.recent=previous;throw err}
  if(current())await showDocument(x);
 }finally{
  if(opening===request)cancelOpening();
  syncBrowserHistory();
 }
}
function options(id){
 const x=item(id);if(!x)return;
 cancelOpening();selected=id;
 const actions=x.deleted?[['recover','恢复文件','undo'],...(x.type==='folder'?[]:[['purge','永久删除','trash']])]:
  [['rename','重命名','pen'],['star',x.star?'取消收藏':'收藏','star'],['move','移动到…','folder'],['delete','移至回收站','trash']];
 if(!x.deleted&&isManagedPdf(x.pdf)&&x.pdf.size>managedPdfThreshold)actions.push(['embeddedPdf','从 PDF 内嵌数据还原副本','copy']);
 modal(x.name,actions.map(a=>btn(...a,'menu')).join(''));
}
function settings(){
 const toggle=(id,name,glyph,on)=>'<label class="settingToggle" for="'+id+'">'+icon(glyph)+'<span>'+name+'</span>'+
  '<input type="checkbox" role="switch" id="'+id+'" '+(on?'checked':'')+'></label>';
 const item=(key,label,ico)=>btn(key,label,ico,'menu');
 const storage=item('exportBackup','导出完整备份','download')+item('restore','恢复备份','undo')+item('recordingDrafts','查找未完成的录音','microphone');
 const native=window.MoxuMirror?item('mirrorSettings','本机镜像与恢复','disk'):'';
 const remote=webDavAvailable()?item('webdavSettings','WebDAV 同步','cloud'):'';
 const privacy=window.MoxuPrivacy?item('privacySettings','隐私与授权管理','lock')+item('exportDiagnostics','导出诊断日志','download'):'';
 modal('设置',`<div class="settingsList">
  <section><h3>外观与书写</h3><div class="settingsGroup">
   ${item('wallpaper','主题背景','image')}
   <div class="settingColor"><label for="themeColor">主题颜色</label>${colorPicker('themeColor','主题颜色',state.theme)}</div>
   ${toggle('dark','深色模式','moon',state.dark)}${toggle('finger','允许手指书写','hand',state.finger&&!state.penOnly)}
  </div></section>
  <section><h3>存储与同步</h3><div class="settingsGroup">${storage}${native}${remote}${isAndroid?'':item('protect','申请浏览器持久存储','disk')}</div></section>
  <section><h3>隐私与支持</h3><div class="settingsGroup">${privacy||'<a href="./privacy.html" target="_blank" rel="noopener">'+icon('lock')+'隐私政策</a>'}</div></section>
  <p class="detail">墨序笔记 1.4.0 · ${isAndroid?'Android 本地版':'网页版'}</p>
 </div>`);
 $('#themeColor').onchange=e=>setTheme(e.target.value);
 $('#dark').onchange=e=>{state.dark=e.target.checked;theme();persist().catch(()=>{})};
 $('#finger').onchange=e=>{setPenOnlyPreference(state,e.target.checked===false);persist().catch(()=>{})};
}
async function mirrorDialog(){
 const s=await mirrorStatus();
 const time=s.updated?new Date(s.updated).toLocaleString('zh-CN'):'尚未生成';
 const msg=s.error||('最近镜像：'+time);
 modal('本机镜像与恢复','<p>'+esc(msg)+'</p><p class="detail">镜像保存在应用私有目录。导出到自己选择的文件夹，可在卸载或更换设备后恢复。</p>'+
 btn('mirrorFolder','选择导出目录','folder','menu')+btn('mirrorExport','导出到已授权目录','download','menu')+btn('mirrorRecover','从本机镜像恢复','undo','menu'));
}
function setTheme(c){
 state.theme=c;theme();updateColorPicker($('#themeColor'),c);persist().catch(()=>{});
}
export async function fullscreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else toast('当前浏览器未提供全屏模式')}catch{toast('当前窗口无法进入全屏')}}
function togglePick(id){
 if(picked.has(id))picked.delete(id);else picked.add(id);
 renderBody();
}
// save() captures its input before queuing. Recheck the tree and build drafts
// only after the previous shelf change has committed to both IndexedDB and memory.
let pendingShelfWrite;
function changeShelf(docs,changes){
 async function apply(){
  if(syncBusy())return 0;
  if(docs.some(doc=>item(doc.id)!==doc))throw Error('文件已发生修改，请重新打开菜单');
  const edits=[];
  for(const doc of docs){
   const patch=changes(doc);
   if(!patch)continue;
   if(patch.deleted!==false&&!visible(doc))throw Error('文件已移至回收站，请重新打开菜单');
   edits.push({doc,patch,draft:{...doc,...patch}});
  }
  if(!edits.length)return 0;
  await persist(edits.map(edit=>edit.draft));
  for(const {doc,patch,draft} of edits)Object.assign(doc,patch,{updated:draft.updated});
  return edits.length;
 }
 const write=pendingShelfWrite?pendingShelfWrite.then(apply,apply):apply();
 pendingShelfWrite=write;
 if(docs.some(doc=>doc.type==='folder'))pendingFolderWrites.add(write);
 return write.finally(()=>{
  pendingFolderWrites.delete(write);
  if(pendingShelfWrite===write)pendingShelfWrite=null;
 });
}
function refreshShelf(owner){
 if(owner?.isConnected)close();
 if(mode==='library')library();
}
function trashChange(doc,restore,restoring){
 if(!!doc.deleted!==restore)return null;
 if(!restore)return {deleted:true};
 // A restored ancestor brings its subtree with it, even if it moves to the root.
 const parent=item(doc.parent),nearest=ancestors(parent).reverse().find(x=>x.deleted);
 return {deleted:false,parent:parent&&(!nearest||restoring?.has(nearest.id))?doc.parent:null};
}
function moveChange(doc,parent){
 if(doc.parent===parent)return null;
 if(!canMove(doc.id,parent))throw Error('文件夹位置已变化，无法移动，请重新选择');
 return {parent};
}
async function batchAction(a){
 const docs=items().filter(x=>picked.has(x.id));
 if(!docs.length)return toast('请先选中文件');
 if(a==='batchMove'){
  if(section==='trash')return toast('请先恢复文件');
  const parents=[null,...state.items.filter(x=>x.type==='folder'&&visible(x)).map(x=>x.id)];
  const eligible=parents.filter(parent=>docs.every(x=>x.parent===parent||canMove(x.id,parent))&&docs.some(x=>canMove(x.id,parent)));
  modal('批量移动',eligible.length?'<div class="folderChoices">'+eligible.map(id=>btn('bulk-'+encodeURIComponent(id||''),id?ancestors(item(id)).map(x=>x.name).join(' / '):'全部文件（根目录）','folder','menu')).join('')+'</div>':'<p>没有可用的目标文件夹。</p>');
  return;
 }
 const restore=section==='trash',moving=a.startsWith('bulk-'),parent=moving?decodeURIComponent(a.slice(5))||null:null;
 const owner=moving?$('#dialog[open] .dialogBody'):null,restoring=restore?new Set(docs.map(x=>x.id)):null;
 const count=await changeShelf(docs,x=>moving?moveChange(x,parent):trashChange(x,restore,restoring));
 if(!count)return;
 for(const doc of docs)picked.delete(doc.id);
 refreshShelf(owner);toast((moving?'已移动 ':restore?'已恢复 ':'已移至回收站 ')+count+' 项');
}
async function act(a){
 if(opening)cancelOpening();
 if(a==='close')return close();if(a==='full'){close();return fullscreen()}
 if(a==='wallpaper')return wallpaperDialog(settings);
 if(a==='privacySettings')return window.MoxuPrivacy?.openPrivacySettings();
 if(a==='exportDiagnostics')return window.MoxuPrivacy?.exportDiagnostics();
 if(a==='webdavSettings')return openWebDavSettings();
 if(a==='mirrorSettings')return mirrorDialog();
 if(a==='mirrorFolder'){await selectMirrorDirectory();return mirrorDialog()}
 if(a==='mirrorExport')return exportCurrentBackup(true);
 if(a==='mirrorRecover'){
  if(syncBusy())return;
  const previous=$('#dialog .dialogBody'),revision=await currentRevision();
  if(!previous?.isConnected||!$('#dialog').open||$('#dialog').dataset.motionState==='closing')return;
  const {head,updated}=mirrorStatus();
  const time=updated?'<p class="detail">镜像时间 · '+esc(new Date(updated).toLocaleString('zh-CN'))+'</p>':'';
  const dlg=modal('恢复本机镜像','<p>将以最近一次完整镜像及后续增量替换本机的 '+state.items.length+' 个项目。</p>'+time+'<div class="foot">'+btn('close','取消',null,'secondary')+btn('confirmMirrorRestore','确认恢复',null,'primary')+'</div>');
  const button=dlg.querySelector('[data-act=confirmMirrorRestore]');
  button.dataset.revision=String(revision);button.dataset.head=head||'';
  return;
 }
 if(a==='confirmMirrorRestore'){
  const dialog=$('#dialog'),button=$('#dialog[open] [data-act=confirmMirrorRestore]');
  if(!button||importOrRestoreBusy(dialog))return;
  const preventClose=e=>e.preventDefault();
  restoringBackup=true;syncBrowserHistory();dialog.addEventListener('cancel',preventClose);
  const controls=[...dialog.querySelectorAll('button')];controls.forEach(b=>{b.disabled=true});
  try{
   const restored=await restoreNativeMirror({replace:true,expectedRevision:Number(button.dataset.revision),expectedHead:button.dataset.head});
   if(restored)writeFailures.clear();
   close();navigate('all');toast(restored?'本机镜像已恢复':'没有可恢复的镜像');
  }catch(err){
   modal('本机镜像尚未恢复','<p>'+esc(err.message)+'</p><div class="foot">'+btn('close','取消',null,'secondary')+btn('mirrorRecover','重新检查镜像',null,'primary')+'</div>');
  }finally{dialog.removeEventListener('cancel',preventClose);restoringBackup=false;syncBrowserHistory()}
  return;
 }
 if(['note','folder','rootFolder','new','restore','cloudRestore'].includes(a)&&syncBusy())return;
 if(['importDelta','pdf','importFiles','importIntoNote','importEditableOffice','embeddedPdf'].includes(a)&&importOrRestoreBusy())return;
 if(['importFiles','importIntoNote','importEditableOffice'].includes(a)){
  importTarget=a==='importIntoNote'?importPageTarget():null;officeImportMode=a==='importEditableOffice'?'editable':'pdf';close();$('#documentFile').click();return;
 }
 if(a==='cloudBackup')return cloudDialog();
 if(a==='quarkOpen'){if(window.MoxuAndroid?.openQuark){window.MoxuAndroid.openQuark();return}window.open('https://pan.quark.cn/','_blank','noopener,noreferrer');return}
 if(a==='exportDelta')return exportChanges();
 if(a==='importDelta')return $('#deltaFile').click();
 if(a==='cloudExport'||a==='exportBackup'){await exportCurrentBackup();return}
 if(a==='cloudRestore'||a==='restore')return $('#backupFile').click();
 if(mode==='editor')return editorAction(a);
 if(a==='multi'){multi=!multi;picked.clear();return library()}
 if(a==='selectVisible'){const list=items();if(list.every(x=>picked.has(x.id)))picked.clear();else for(const x of list)picked.add(x.id);return renderBody()}
 if(a==='batchMove'||a==='batchTrash'||a.startsWith('bulk-'))return batchAction(a);
 if(a==='side')return toggleSide();
 if(['note','folder','rootFolder'].includes(a))return create(a==='note'?'note':'folder',a==='rootFolder');
 if(a==='new'){
  const hint=window.MoxuAndroid?.choosePdf?'<p id="pdfCopyHint" class="detail">将保存独立副本，大小与原件相近。</p>':'';
  const dlg=modal('新建',btn('note','新建笔记','compose','menu')+btn('folder','新建文件夹','newfolder','menu')+btn('pdf','导入 PDF','pdf','menu')+hint+btn('importFiles','导入 Word、PPT 或其他文件','import','menu')+btn('importEditableOffice','Word / PPT 导入为可编辑对象','pen','menu'));
  if(hint)dlg.querySelector('[data-act=pdf]').setAttribute('aria-describedby','pdfCopyHint');
  return dlg;
 }
 if(a==='recordingDrafts')return offerRecordings(true);
 if(a==='pdf'){close();return importSinglePdf()}if(a==='settings')return settings();
 if(a==='clear')return clearSearch();
 if(['grid','rows'].includes(a)){
  if(state.layout===a)return;
  state.layout=a;
  const body=$('.bodyArea');
  const top=body.getBoundingClientRect().top,scrolled=body.scrollTop>0;
  const previous=visibleShelfCards(body),first=previous.keys().next().value;
  library();
  if(first&&scrolled){
   const card=body.querySelector('[data-file-id="'+CSS.escape(first)+'"]');
   if(card)body.scrollTop+=card.getBoundingClientRect().top-top-8;
  }
  animateShelfLayout(body,previous);await persist();return;
 }
 if(a==='sort')return modal('文件排序',section==='recent'?'<p class="detail">最近打开按打开时间排列。</p>':[['updated','最近修改'],['name','名称'],['created','创建时间']].map(([k,l])=>btn('sort-'+k,l,state.sort===k?'check':null,'menu')).join(''));
 if(a.startsWith('sort-')){state.sort=a.slice(5);close();await persist();return library()}
 if(a==='protect'){const ok=await navigator.storage?.persist?.();return toast(ok?'此浏览器已启用持久存储':'浏览器暂未授予持久存储，请保留备份')}
 const x=item(selected);if(!x)return;
 if(a==='purge'&&section==='trash'&&x.deleted&&x.type!=='folder'){
  modal('永久删除这篇文件？','<p>《'+esc(x.name)+'》的正文、笔迹和专用附件将从资料库移除。其他笔记共用的附件会保留。</p><p class="detail">以后生成的备份将排除这篇文件，删除操作会随下次同步发送。此前导出的备份仍可恢复。</p><div class="foot">'+btn('close','取消',null,'secondary')+'<button id="purgeFile" class="danger">永久删除</button></div>');
  const confirm=$('#purgeFile');confirm.onclick=async()=>{
   if(syncBusy())return;
   confirm.disabled=true;
   try{
    if(item(x.id)!==x)throw Error('文件已发生修改，请重新确认永久删除');
    await purgeTrashedDocument(x.id);writeFailures.delete(x.id);refreshShelf(confirm);
    try{await flushNativeMirror();toast('已永久删除')}
    catch{toast('已从资料库删除，本机镜像更新失败，请重试镜像备份')}
   }
   catch(e){confirm.disabled=false;toast(e.message)}
  };
  return;
 }
 if(a==='embeddedPdf'){
  importRunning=true;syncBrowserHistory();
  try{return await addAndOpen(await embeddedPdfCopy(x))}finally{finishImport()}
 }
 if(a==='rename'){
  modal('重命名','<form id="renameForm"><label for="name">名称</label><input id="name" required maxlength="160" value="'+esc(x.name)+'"><div class="foot"><button class="primary">保存</button></div></form>');
  const form=$('#renameForm'),input=$('#name'),submit=form.querySelector('button'),readName=wireName(input);input.select();
  form.onsubmit=async e=>{
   e.preventDefault();const name=readName();if(submit.disabled||!name)return;
   input.readOnly=submit.disabled=true;
   try{
    if(!await changeShelf([x],()=>({name})))return;
    refreshShelf(form);
   }catch(err){toast(err.message)}finally{input.readOnly=submit.disabled=false}
  };
  return;
 }
 if(a==='move'){
  const targets=state.items.filter(y=>canMove(x.id,y.id));
  const rows=[...((x.parent!==null)?[[null,'全部文件（根目录）']]:[]),...targets.map(y=>[y.id,ancestors(y).map(p=>p.name).join(' / ')])];
  modal('移动到',rows.length?'<div class="folderChoices">'+rows.map(([id,label])=>'<button type="button" data-move-target="'+esc(id||'')+'" class="menu">'+icon(id?'folder':'folders')+esc(label)+'</button>').join('')+'</div>':'<p class="detail">没有其他可移动到的文件夹。</p>');
  return;
 }
 if(!['star','delete','recover'].includes(a))return;
 const owner=$('#dialog[open] .dialogBody'),star=!x.star;
 if(!await changeShelf([x],doc=>a==='star'?(doc.star===star?null:{star}):trashChange(doc,a==='recover')))return;
 refreshShelf(owner);
}

function canMove(id,parent){
 const source=item(id),target=item(parent);
 return Boolean(source&&visible(source)&&source.parent!==parent&&(parent===null||
  target?.type==='folder'&&visible(target)&&!ancestors(target).some(ancestor=>ancestor.id===id)));
}
async function moveFile(id,parent){
 const doc=item(id),owner=$('#dialog[open] [data-move-target]');
 if(!doc)return;
 try{if(!await changeShelf([doc],x=>moveChange(x,parent)))return}catch(err){toast(err.message);return}
 refreshShelf(owner);toast('已移至「'+(item(parent)?.name||'全部文件')+'」');
}
bindFileGestures($('#app'),{canMove:(id,parent)=>!multi&&canMove(id,parent),move:moveFile,menu:options});
$('#app').addEventListener('change',e=>{if(e.target.dataset.pick)togglePick(e.target.dataset.pick)});

document.addEventListener('click',e=>{const el=e.target.closest('button');if(!el)return;const d=el.dataset;let result;if(d.act)result=act(d.act);else if(d.nav)navigate(d.nav);else if(d.folder)navigate('all',d.folder);else if(d.open)result=open(d.open);else if(d.options)options(d.options);else if(d.theme)setTheme(d.theme);else if(Object.hasOwn(d,'moveTarget'))result=moveFile(selected,d.moveTarget||null);if(result?.catch)result.catch(e=>toast(e.message))});
$('#pdfFile').onchange=e=>{const file=e.target.files[0];e.target.value='';if(file)return importSinglePdf(file)};
// File storage and IndexedDB are independent. Release only files created by this
// import, and transfer ownership as soon as saving succeeds, before rendering.
function importSession(){
 const pending=new Set();
 let saved=false;
 return {
  track:source=>pending.add(source),
  commit:()=>{saved=true;pending.clear()},
  async fail(err){
   await Promise.allSettled([...pending].map(discardPdf));
   toast((saved?'文件已保存，请从书架重新打开：':'导入失败：')+err.message,{importError:true});
  }
 };
}
async function importSinglePdf(file){
 if(importOrRestoreBusy())return;
 const session=importSession(),picked=!file,parent=folder,origin=section,search=q;
 // A large copy can finish after the user opens a different note or form.
 const shouldOpen=()=>mode==='library'&&!opening&&folder===parent&&section===origin&&q===search&&!multi&&
  (!$('#dialog').open||$('#dialog').dataset.motionState==='closing');
 importRunning=true;syncBrowserHistory();
 try{
  if(picked){
   const picking=pickNativePdf();if(!picking)return $('#pdfFile').click();
   file=await picking;if(!file)return;
  }
  toast('正在读取 PDF…');
  const x=await importPdf(file,parent,{picked,onSource:session.track});
  x.pageMode=state.defaultPageMode;x.pagesPerView=state.defaultPagesPerView;
  const opened=await addAndOpen(x,{onSaved:session.commit,shouldOpen});
  toast(opened?'PDF 已导入':'PDF 已保存到书架');
 }catch(err){await session.fail(err)}finally{finishImport()}
}
function cloudDialog(){
 modal('网盘与备份',(webDavAvailable()?btn('webdavSettings','WebDAV 同步','folder','menu'):'')+btn('exportDelta','导出增量包','download','menu')+btn('importDelta','合并增量包','undo','menu')+'<p class="detail">首次导出包含现有笔记，之后仅带上变更和新附件。请在另一台设备上按导出顺序导入。</p>'+btn('cloudExport','保存完整备份到本机','download','menu')+btn('cloudRestore','恢复完整备份','undo','menu')+btn('quarkOpen','打开夸克网盘','folder','menu'));
}
async function exportChanges(){
 if(preparingBackup)return;
 preparingBackup=true;syncBrowserHistory();
 try{
  const pkg=await exportDelta(0,{binaryAssets:true});
  if(!pkg.operations.length)return toast('暂无待导出的变更');
  const blob=await makeDeltaFile(pkg);
  const name='墨序增量-'+pkg.toRev+'.json';
  await download(blob,name);
  modal('确认增量包已保存','<p>'+pkg.operations.length+' 条变更 · '+Object.keys(pkg.attachments).length+' 个新附件 · '+(blob.size/1024).toFixed(1)+' KiB</p><p class="detail">文件保存成功后确认，下次会跳过这些变更。取消后仍可重新导出。</p><div class="foot">'+btn('close','暂不确认',null,'secondary')+'<button class="primary" id="confirmDeltaReceipt">已保存</button></div>');
  const confirm=$('#confirmDeltaReceipt');
  confirm.onclick=async()=>{confirm.disabled=true;try{await acknowledgeDelta(pkg);close();toast('已记录本次导出')}catch(e){confirm.disabled=false;toast(e.message)}};
 }finally{preparingBackup=false;syncBrowserHistory()}
}
$('#deltaFile').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file||importOrRestoreBusy())return;
 restoringBackup=true;syncBrowserHistory();
 try{
  const {applied}=await applyDelta(file);
  close();navigate('all');toast(applied?'已合并 '+applied+' 条变更':'增量包已合并，无重复写入');
 }catch(err){toast('增量导入失败：'+err.message)}finally{restoringBackup=false;syncBrowserHistory()}
};
async function exportCurrentBackup(mirror=false){
 if(preparingBackup)return toast('正在生成备份，请稍候');
 if(mirror&&!mirrorStatus().folder)return toast('请先选择系统文件夹');
 const name='墨序备份-'+new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)+'.json';
 preparingBackup=true;syncBrowserHistory();
 try{
  if(!mirror&&!window.MoxuAndroid?.beginBackup){
   toast('正在生成备份…');await download(await makeBackup(),name);return;
  }
  const controller=new AbortController();
  const dialog=modal(mirror?'导出本机镜像':'导出完整备份',
   '<progress class="backupProgress" aria-label="导出进度"></progress><p class="detail" id="backupWriteStatus" role="status">正在整理笔记和附件…</p><div class="foot">'+btn('close','取消导出',null,'secondary')+'</div>');
  const progress=$('.backupProgress'),status=$('#backupWriteStatus'),button=dialog.querySelector('.foot button');
  let lastUpdate=-Infinity,handedOff=false,message;
  const cancel=()=>{if(!handedOff)controller.abort()};
  dialog.addEventListener('moxu-dismiss',cancel);
  const options={
   signal:controller.signal,
   onProgress(bytes,total){
    if(!status.isConnected||controller.signal.aborted)return;
    const now=performance.now();if(now-lastUpdate<150&&bytes!==total)return;lastUpdate=now;
    if(total){progress.max=total;progress.value=bytes}
    status.textContent=total?'正在暂存镜像 · '+Math.floor(bytes*100/total)+'%':
     '正在生成备份 · 已处理 '+(bytes/1048576).toFixed(1)+' MiB';
   },
   onReady(){
    handedOff=true;
    progress.removeAttribute('value');button.textContent='隐藏进度';
    button.setAttribute('aria-label',button.textContent);button.title=button.textContent;
    status.textContent=mirror?'正在写入已授权的文件夹…':'请选择保存位置，等待系统完成写入。';
   }
  };
  try{
   if(mirror)message=await exportNativeMirror(options)?'已导出本机镜像':'已取消导出';
   else{
    await saveAndroidBackup(window.MoxuAndroid,name,options);
    message=window.MoxuAndroid.finishExportConfirmed?'完整备份已保存':'已将备份交给系统保存';
   }
  }catch(err){message=err.name==='AbortError'?'已取消导出':'导出失败：'+err.message}
  finally{dialog.removeEventListener('moxu-dismiss',cancel)}
  if(status.isConnected&&dialog.open)await close();
  toast(message);
 }finally{preparingBackup=false;syncBrowserHistory()}
}
function mergedBackup(data){
 const occupied=new Set(state.items.map(x=>x.id)),mapping=new Map();
 for(const doc of data.items){
  let id=doc.id;if(occupied.has(id))id=uid();
  occupied.add(id);mapping.set(doc.id,id);
 }
 return data.items.map(original=>{
  const x={...original,id:mapping.get(original.id),parent:original.parent?mapping.get(original.parent):null};
  if(x.pages)x.pages=x.pages.map(page=>({...page,strokes:page.strokes.map(stroke=>{
   if(!stroke.origin||!mapping.has(stroke.origin.doc))return stroke;
   return {...stroke,origin:{...stroke.origin,doc:mapping.get(stroke.origin.doc)}};
  })}));
  return x;
 });
}
$('#backupFile').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file||restoringBackup)return;
 const dialog=$('#dialog'),controller=new AbortController();
 modal('正在检查备份','<p class="backupName">'+esc(file.name)+'</p><progress class="backupProgress" aria-label="读取备份进度" max="100" value="0"></progress><p class="detail" id="backupReadStatus">正在读取…</p><div class="foot">'+btn('close','取消读取',null,'secondary')+'</div>');
 const progress=$('.backupProgress'),status=$('#backupReadStatus');
 const cancel=()=>controller.abort();
 dialog.addEventListener('close',cancel);dialog.addEventListener('moxu-dismiss',cancel);
 let data,reviewedRevision;
 try{
  data=await readBackup(file,{verifyPdfs:true,signal:controller.signal,onProgress(read,total){
   if(!dialog.open||!progress.isConnected){cancel();return}
   const percent=Math.floor(read*100/total);
   if(progress.value!==percent){progress.value=percent;status.textContent=percent+'% · '+(read/1048576).toFixed(1)+' / '+(total/1048576).toFixed(1)+' MiB'}
  }});
  reviewedRevision=await currentRevision();
 }catch(err){
  if(!controller.signal.aborted){if(progress.isConnected)close();toast('无法恢复：'+err.message)}
  return;
 }finally{dialog.removeEventListener('close',cancel);dialog.removeEventListener('moxu-dismiss',cancel)}
 if(controller.signal.aborted||!dialog.open||!progress.isConnected)return;
 const folders=data.items.filter(x=>x.type==='folder').length;
 const pdfs=data.items.filter(x=>x.type==='pdf').length;
 const pages=data.items.reduce((count,x)=>count+(x.pages?.length||0),0);
 function preview(changed=false){
  const notice=changed?'<p role="status">本机笔记已修改。内容已保留，请重新确认恢复方式。</p>':'';
  modal('恢复完整备份',notice+'<p class="backupName">'+esc(file.name)+'</p><p>'+folders+' 个文件夹 · '+(data.items.length-folders-pdfs)+' 本笔记 · '+pdfs+' 份 PDF · 共 '+pages+' 页</p><p class="detail">本机现有 '+state.items.length+' 个项目。合并时保留本机内容，同一项目会作为副本导入。</p><div class="foot"><button id="mergeRestore" class="primary">合并导入</button><button id="confirmRestore" class="danger">覆盖恢复</button></div>');
  $('#mergeRestore').onclick=()=>restore(true);
  $('#confirmRestore').onclick=()=>{
   modal('确认覆盖','<p>将用此备份替换本机的 '+state.items.length+' 个项目。</p><div class="foot">'+btn('close','取消',null,'secondary')+'<button id="restoreNow" class="danger">确认覆盖</button></div>');
   $('#restoreNow').onclick=()=>restore(false);
  };
 }
 async function restore(merge){
  if(importOrRestoreBusy(dialog))return;
  restoringBackup=true;syncBrowserHistory();
  const controls=[...dialog.querySelectorAll('button')];
  controls.forEach(button=>{button.disabled=true});
  const status=dialog.querySelector('#restoreStatus')||document.createElement('p');
  status.id='restoreStatus';status.role='status';status.className='detail';
  status.textContent='正在保存到本机…';dialog.querySelector('.dialogBody').append(status);
  const preventClose=event=>event.preventDefault();
  dialog.addEventListener('cancel',preventClose);
  try{
   if(merge){
    const added=mergedBackup(data);
    await save(added,false,null,{...state,syncBaseRev:data.syncBaseRev||1,purgedDocuments:data.purgedDocuments});
    state.items=state.items.concat(added);
   }else{
    await save(null,true,null,data,reviewedRevision);Object.assign(state,data);writeFailures.clear();
   }
   close();navigate('all');toast(merge?'备份已合并':'备份已恢复');
  }catch(err){
   const latest=merge?null:await currentRevision().catch(()=>null);
   if(latest!==null&&latest!==reviewedRevision){reviewedRevision=latest;preview(true);return}
   status.textContent=err.message;controls.forEach(button=>{button.disabled=false});
  }
  finally{dialog.removeEventListener('cancel',preventClose);restoringBackup=false;syncBrowserHistory()}
 }
 preview();
};
let importTarget=null,officeImportMode='pdf';
$('#documentFile').onchange=e=>{
 const files=[...e.target.files],target=importTarget,officeMode=officeImportMode;
 e.target.value='';importTarget=null;
 return importDocuments(files,{target,parent:folder,officeMode});
};
async function importDocuments(files,{target=null,parent=null,fromDrop=false,officeMode='pdf'}={}){
 if(!files.length||importOrRestoreBusy())return;
 const intoNote=Boolean(target),session=importSession();importRunning=true;syncBrowserHistory();
 try{
  toast('正在读取导入文件…');
  const {entries,ignored}=await expandFiles(files),docs=[],failed=[],warnings=[],retry=[];
  for(const f of entries){
   const issues=[];
   let source,ok=false;
   try{
    const doc=await readDocument(f,parent,{asPages:intoNote,officeMode,onWarning:reason=>issues.push(reason),onSource:value=>{source=value}});
    if(!intoNote){doc.pageMode=state.defaultPageMode;doc.pagesPerView=state.defaultPagesPerView}
    if(!intoNote)try{doc.thumb=await thumbnailFor(doc)}catch{}
    if(source)session.track(source);
    docs.push(doc);ok=true;
   }catch(err){
    if(source)await discardPdf(source).catch(()=>{});
    failed.push(f.name+'：'+err.message+(officeMode==='pdf'&&/\.(docx|pptx)$/i.test(f.name)?'。可用 Word 或 PPT 导出 PDF 后重试':''));
   }
   if(issues.length)warnings.push({name:f.name,issues});
   if(officeMode==='editable'&&(!ok||issues.length)&&/\.(docx|pptx)$/i.test(f.name))retry.push(f);
  }
  if(docs.length){
   if(intoNote)await appendImportedPages(docs.flatMap(x=>x.pages),target,Object.assign({},...docs.map(x=>x.pdfAssets||{})),session.commit);
   else{
    await saveNewFiles(docs,parent);state.items.push(...docs);session.commit();
    if(mode==='library'){renderBody();animateIn($('.bodyArea'))}
   }
  }
  const title='已导入 '+docs.length+' 份'+(intoNote?' · '+docs.reduce((sum,x)=>sum+x.pages.length,0)+' 页':'');
  if(ignored.length||failed.length||warnings.length){
   const incomplete=warnings.map(({name,issues})=>{
    const counts=new Map();
    for(const issue of issues)counts.set(issue,(counts.get(issue)||0)+1);
    return '<details open><summary>'+esc(name)+' · '+issues.length+' 项未转换</summary><ul>'+
     [...counts].map(([reason,n])=>'<li>'+esc(reason)+(n>1?' × '+n:'')+'</li>').join('')+'</ul></details>';
   }).join('');
   const errors=[...failed,...ignored.map(x=>x+'：格式不支持')];
   const retryButton=retry.length?'<p class="detail">保留已导入的内容，按 PDF 模式另存有问题的文件。请对照原文件检查版式。</p><button id="retryOfficePdf" type="button">按 PDF 模式重新导入（'+retry.length+' 份）</button>':'';
   const dlg=modal(title,'<p class="detail">跳过 '+ignored.length+' 项，失败 '+failed.length+' 项。'+(warnings.length?'部分内容未能导入，请核对原文件。':'')+'</p>'+
    (errors.length?'<ul>'+errors.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'')+incomplete+retryButton);
   const button=dlg.querySelector('#retryOfficePdf');
   if(button){
    button.onclick=async()=>{
     const selected=retry.slice();button.disabled=true;
     await close();await importDocuments(selected,{parent,target,officeMode:'pdf'});
    };
    dlg.addEventListener('moxu-dismiss',()=>{retry.length=0;button.onclick=null},{once:true});
   }
  }else toast(fromDrop?title+' 到「'+(item(parent)?.name||'全部文件')+'」':title);
 }catch(err){await session.fail(err)}finally{finishImport()}
}
const externalFiles=e=>e.dataTransfer?.types.includes('Files');
const overWorkspace=e=>!$('#dialog').open&&$('#app').firstElementChild&&$('#app').contains(e.target);
function dropParent(target){
 const destination=mode==='library'?target.closest('[data-drop-id]'):null;
 return destination?destination.dataset.dropId||null:folder;
}
let dropHint;
function clearDropHint(){dropHint?.remove();dropHint=null}
document.addEventListener('dragover',e=>{
 if(!externalFiles(e))return;
 e.preventDefault();
 const allowed=overWorkspace(e)&&!importRunning&&!restoringBackup;
 e.dataTransfer.dropEffect=allowed?'copy':'none';
 if(!allowed){clearDropHint();return}
 if(!dropHint){
  dropHint=document.createElement('div');
  dropHint.className='pdfDropHint';
  dropHint.setAttribute('aria-hidden','true');
  dropHint.innerHTML='<span>'+icon('pdf',23)+'<b></b></span>';
  document.body.append(dropHint);
 }
 const label=dropHint.querySelector('b'),message='松开以导入文件到「'+(item(dropParent(e.target))?.name||'全部文件')+'」';
 if(label.textContent!==message)label.textContent=message;
},true);
document.addEventListener('dragleave',e=>{
 if(!e.relatedTarget&&(e.target===document.documentElement||e.clientX<=0||e.clientY<=0||e.clientX>=innerWidth||e.clientY>=innerHeight))clearDropHint();
});
window.addEventListener('blur',clearDropHint);
document.addEventListener('dragend',clearDropHint);
document.addEventListener('drop',e=>{
 if(!externalFiles(e))return;
 e.preventDefault();e.stopPropagation();clearDropHint();
 if(!overWorkspace(e))return;
 const files=Array.from(e.dataTransfer.files).filter(file=>/\.(pdf|docx|pptx)$/i.test(file.name));
 if(!files.length){toast('请拖入 PDF、DOCX 或 PPTX 文件');return}
 return importDocuments(files,{parent:dropParent(e.target),fromDrop:true});
},true);
document.addEventListener('keydown',e=>{if($('#dialog').open||e.target.closest('input,textarea,select'))return;if(mode==='editor')return editorKey(e);if(narrowShelf.matches&&side)return;if(e.key==='/'){e.preventDefault();$('#search').focus()}if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();$('#search').focus()}});
async function offerRecordings(requested=false){
 const drafts=await interruptedRecordings();
 if(!drafts.length){if(requested)toast('暂未发现可恢复的录音');return}
 if(mode!=='library'||!requested&&$('#dialog').open)return;
 const html=drafts.map((draft,index)=>{
  const doc=item(draft.docId),time=new Date(draft.startTime).toLocaleString();
  return '<button class="menu" data-audio-draft="'+index+'">恢复《'+esc(doc?.name||'笔记')+'》 · '+esc(time)+' · 约 '+Math.ceil(draft.durationMs/1000)+' 秒</button>';
 }).join('');
 const dlg=modal('发现未完成的录音','<p class="detail">可恢复已经写入本机的分片。中断前的最后一段可能不完整。关闭后可在设置中重新查找。</p>'+html+'<p role="status" id="audioRecoveryStatus"></p>');
 const status=dlg.querySelector('#audioRecoveryStatus');
 for(const button of dlg.querySelectorAll('[data-audio-draft]'))button.onclick=async()=>{
  if(importOrRestoreBusy())return;
  restoringBackup=true;syncBrowserHistory();button.disabled=true;status.textContent='正在恢复录音…';
  try{
   await restoreRecording(drafts[Number(button.dataset.audioDraft)]);
   button.remove();status.textContent='录音已恢复到对应页面';renderBody();
   if(status.isConnected&&!dlg.querySelector('[data-audio-draft]')){await close();toast('录音已恢复到对应页面')}
  }catch(e){button.disabled=false;status.textContent='恢复未完成：'+e.message}
  finally{restoringBackup=false;syncBrowserHistory()}
 };
}
load({shelfOnly:true}).then(async migrated=>{
 const count=await recoverInk(()=>toast('笔迹恢复暂未完成，下次打开时会重试'));
 if(isAndroid){const mirror=await startNativeMirror().catch(e=>{toast('本机镜像暂时不可用：'+e.message)});if(mirror?.recovered)toast('已从本机镜像恢复笔记')}
 await loadWallpaper().then(setWallpaper).catch(()=>toast('无法读取已保存的主题背景'));
 library();
 resumeAndroidExport(window.MoxuAndroid,toast);
 await offerRecordings().catch(()=>toast('暂时无法读取未完成的录音，可稍后在设置中重试'));
 if(webDavAvailable())startWebDavSync({
  canApply:()=>mode==='library'&&!backing&&!restoringBackup&&!pendingWrites&&!importRunning&&!preparingBackup,
  onApplied:()=>{if(mode==='library'){if(folder&&!item(folder))folder=null;library()}}
 });
 if(migrated+count)toast('已恢复 '+(migrated+count)+' 份笔记的未提交笔迹');
}).catch(e=>{$('#app').textContent='无法打开本地笔记空间。请允许浏览器使用本地存储后刷新。 '+e.message});
