import {esc,icon,enterSurface,exitSurface,enterMenuLevel,cancelSurfaceMotion} from './ui.js';
import {swallowContact} from './ink-parameters.js';

const labels={compact:'书写与文档工具',root:'更多工具',extensions:'扩展工具',view:'页面与视图设置',document:'文档与页面',pageTools:'翻页与缩放'};
let active,fading;
export function closeEditorMenu(restore=false,immediate=false){
 if(!active)return false;
 active.dismiss(restore,immediate);return true;
}
export function backEditorMenu(){
 if(!active)return false;
 active.back();return true;
}
function row(label,glyph,attributes,end=''){
 return '<button type="button" class="moreRow" '+attributes+'>'+icon(glyph,19)+'<span>'+esc(label)+'</span>'+end+'</button>';
}
const openRow=(key,glyph)=>row(labels[key],glyph,'data-menu-open="'+key+'"',icon('right',15));
const action=(key,label,glyph,disabled=false)=>row(label,glyph,'data-menu-action="'+key+'" data-act="more-'+key+'"'+(disabled?' disabled':''));
const toggle=(key,label,glyph,value,disabled=false)=>row(label,glyph,'role="switch" aria-checked="'+!!value+'" data-menu-toggle="'+key+'"'+(disabled?' disabled':''),'<i class="moreSwitch" aria-hidden="true"></i>');
const divider='<div class="moreDivider" role="separator"></div>';
function segment(group,label,choices,current){
 return '<div class="moreControl"><h3>'+label+'</h3><div class="moreSegments" role="group" aria-label="'+label+'">'+
 choices.map(([key,text])=>'<button type="button" data-menu-group="'+group+'" data-menu-choice="'+key+'" aria-pressed="'+(String(current)===key)+'">'+text+'</button>').join('')+'</div></div>';
}
function rows(level,s){
 switch(level){
 case 'root':
  return action('exportPdf','导出 PDF','download')+action('split','文档分屏','panel')+action('noteSearch','搜索笔记','search')+
   toggle('review','复习遮盖','mask',s.review)+divider+openRow('extensions','ruler')+openRow('view','pages')+(s.compact?divider+openRow('compact','pen'):'');
 case 'compact':
  return action('focusMode','专注书写','focus')+action('pageLibrary','页面管理','pages')+action('audioInk','录音与笔迹回放','microphone')+
   (s.reading||s.grid?'':divider+action('lasso','套索','lasso')+action('hand','拖动画布','hand')+action('mask','添加复习遮盖','mask')+
    action('shapes','图形','shapes')+action('insert','插入','plus')+action('pageLayers','本页图层','layers'));
 case 'view':
  return toggle('penOnly','仅触控笔书写','pen',s.penOnly)+toggle('canvasLock','锁定画布位置','lock',s.canvasLocked)+divider+
   segment('direction','翻页方向',[['vertical','上下'],['horizontal','左右']],s.direction)+
   segment('pages','页面布局',[['1','单页'],['2','双页']],s.pages)+divider+
   action('expandMargins',s.infinite?'无限画布 · 无边界':'扩展页面边距','panel',s.infinite);
 case 'extensions':
  return action('draftingOptions','绘图辅助','ruler')+
   action('magnify',s.lens?'关闭放大书写':'放大书写','zoomIn')+action('copySelectionImage','圈选并复制图片','scan')+
   (s.canRecognizeHandwriting?action('recognizeHandwriting','手写笔迹识别','text'):'')+
   action('quickPens','收藏笔盒','star')+action('revealOptions','设置复习遮盖','mask')+
   (s.canPaste?action('pasteObjects','粘贴对象或摘录','paste'):'')+divider+openRow('document','folders');
 case 'document':
  return action('workspace','文档工作区','folders') +
   action('outline','目录与书签','bookmark')+action('addPage','插入页面','plus')+openRow('pageTools','zoomIn')+(s.split?action('endSplit','关闭分屏','panel'):'');
 case 'pageTools':{
  const fixedZoom=s.canvasLocked||s.locked||s.grid;
  return action('prev','上一页','back',!s.prev)+action('next','下一页','right',!s.next)+action('quickBookmark',s.bookmarked?'移除本页书签':'添加本页书签','bookmark')+
   divider+action('zoomOptions','缩放比例 · '+s.zoom+'%','focus',fixedZoom)+action('plus','放大','zoomIn',fixedZoom)+
   action('minus','缩小','zoomOut',fixedZoom)+action('fit','适应宽度','screen',fixedZoom)+
   toggle('zoomLock','锁定缩放','lock',s.locked,s.grid||s.canvasLocked)+
   (s.focusedPage?action('returnPageGrid','返回多页浏览','grid'):'')+divider+
   action('defaultView','将浏览方式设为新笔记默认值','pages');
 }
 default:return '';
 }
}
export function menuPosition(anchor,width,height,v){
 const margin=8,gap=7,left=v.left+margin,right=v.left+v.width-margin,top=v.top+margin,bottom=v.top+v.height-margin;
 const below=bottom-anchor.bottom-gap,above=anchor.top-gap-top;
 const up=below<height&&above>below;
 return {left:Math.max(left,Math.min(right-width,anchor.right-width)),top:up?Math.max(top,anchor.top-gap-height):Math.max(top,Math.min(bottom-height,anchor.bottom+gap)),up};
}
export function openEditorMenu({owner,getAnchor,getState,change,run,initial='root',onError}){
 if(fading){cancelSurfaceMotion(fading);fading.remove();fading=null}
 if(active?.owner===owner){closeEditorMenu(true);return}
 closeEditorMenu(false,true);
 let anchor=getAnchor();if(!anchor)return;
 const panel=document.createElement('section'),events=new AbortController(),stack=['root'];
 if(initial==='pageTools')stack.push('extensions','document','pageTools');else if(initial==='view')stack.push('view');
 const opts={signal:events.signal},capture={...opts,capture:true};
 let alive=true,queue=Promise.resolve(),observer;
 panel.className='editorMorePopover';panel.id='editor-more-popover';panel.tabIndex=-1;
 panel.setAttribute('role','dialog');panel.setAttribute('aria-label','更多工具');
 (document.fullscreenElement||document.body).append(panel);
 function setAnchor(next){
  if(anchor&&anchor!==next){observer?.unobserve(anchor);anchor.removeAttribute('aria-controls');anchor.setAttribute('aria-expanded','false')}
  anchor=next;if(!anchor)return;
  anchor.setAttribute('aria-haspopup','dialog');anchor.setAttribute('aria-expanded','true');anchor.setAttribute('aria-controls',panel.id);
  observer?.observe(anchor);
 }
 function position(){
  if(!alive)return;
  const current=getAnchor();
  if(!current){dismiss(false,true);return}
  if(anchor!==current)setAnchor(current);
  const vp=window.visualViewport,v={left:vp?.offsetLeft||0,top:vp?.offsetTop||0,width:vp?.width||document.documentElement.clientWidth,height:vp?.height||document.documentElement.clientHeight};
  panel.style.maxWidth=Math.max(1,v.width-16)+'px';panel.style.maxHeight=Math.max(1,v.height-16)+'px';
  const a=anchor.getBoundingClientRect();
  const below=v.top+v.height-8-a.bottom-7,above=a.top-7-v.top-8;
  panel.style.maxHeight=Math.max(1,Math.min(v.height-16,Math.max(below,above)))+'px';
  const p=menuPosition(a,panel.offsetWidth,panel.offsetHeight,v);
  panel.style.left=p.left+'px';panel.style.top=p.top+'px';
  panel.style.transformOrigin=Math.max(4,Math.min(panel.offsetWidth-4,(a.left+a.right)/2-p.left))+'px '+(p.up?'bottom':'top');
 }
 function render(direction=0,focusKey=null){
  if(!alive)return;
  const level=stack.at(-1),old=panel.querySelector('.moreBody')?.scrollTop||0;
  panel.dataset.menuLevel=level;
  panel.innerHTML='<div class="moreCard">'+(level==='root'?'':'<header class="moreHeader"><button type="button" class="moreBack" data-menu-back aria-label="返回上一级">'+icon('back',16)+'<span>返回</span></button><h2>'+labels[level]+'</h2></header>')+
   '<div class="moreBody">'+rows(level,getState())+'</div></div>';
  position();if(!alive)return;
  if(direction)enterMenuLevel(panel.firstElementChild,direction);
  else panel.querySelector('.moreBody').scrollTop=old;
  const f=focusKey&&panel.querySelector(focusKey);
  (f||panel.querySelector('button:not(:disabled)')||panel).focus({preventScroll:true});
 }
 function dismiss(restore,immediate=false){
  if(!alive)return;
  alive=false;events.abort();observer?.disconnect();if(active?.panel===panel)active=null;
  if(anchor?.getAttribute('aria-controls')===panel.id){anchor.removeAttribute('aria-controls');anchor.setAttribute('aria-expanded','false')}
  panel.removeAttribute('id');panel.inert=true;panel.setAttribute('aria-hidden','true');
  if(restore&&anchor?.isConnected)anchor.focus({preventScroll:true});
  if(immediate){cancelSurfaceMotion(panel);panel.remove()}else{fading=panel;exitSurface(panel,()=>{panel.remove();if(fading===panel)fading=null})}
 }
 function back(){
  if(stack.length===1){dismiss(true);return}
  const level=stack.pop();render(-1,'[data-menu-open="'+level+'"]');
 }
 function choose(group,value,selector){
  queue=queue.then(async()=>{
   if(!alive)return;
   await change(group,value);
   if(alive)render(0,selector);
  }).catch(err=>{if(alive){onError(err);render(0,selector)}});
 }
 active={owner,panel,dismiss,back};
 panel.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||!panel.contains(b)||b.disabled)return;
  e.stopPropagation();
  if(b.hasAttribute('data-menu-back'))return back();
  const {menuOpen,menuToggle,menuChoice,menuGroup,menuAction}=b.dataset;
  if(menuOpen){stack.push(menuOpen);render(1);return}
  if(menuToggle){choose(menuToggle,null,'[data-menu-toggle="'+menuToggle+'"]');return}
  if(menuChoice){choose(menuGroup,menuChoice,'[data-menu-group="'+menuGroup+'"][data-menu-choice="'+menuChoice+'"]');return}
  if(menuAction){
   dismiss(false);
   try{Promise.resolve(run(menuAction)).catch(onError)}catch(err){onError(err)}
  }
 },opts);
 window.addEventListener('pointerdown',e=>{
  if(panel.contains(e.target))return;
  if(anchor?.contains(e.target)||e.target.closest?.('.stage,[data-ink-surface]')){swallowContact(e);dismiss(true)}else dismiss(false);
 },capture);
 window.addEventListener('keydown',e=>{
  if(e.key==='Escape'||e.key==='BrowserBack'){e.preventDefault();e.stopImmediatePropagation();back()}
 },capture);
 panel.addEventListener('keydown',e=>{
  e.stopPropagation();
  if(e.key==='Backspace'){e.preventDefault();back();return}
  if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
  e.preventDefault();
  const buttons=[...panel.querySelectorAll('button:not(:disabled)')],i=buttons.indexOf(document.activeElement);
  const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
  buttons[next]?.focus();
 },opts);
 document.addEventListener('focusin',e=>{if(!panel.contains(e.target)&&!anchor?.contains(e.target))dismiss(false)},opts);
 window.addEventListener('resize',position,opts);window.visualViewport?.addEventListener('resize',position,opts);
 window.visualViewport?.addEventListener('scroll',position,opts);
 document.addEventListener('scroll',position,{...capture,passive:true});
 observer=typeof ResizeObserver==='function'?new ResizeObserver(position):null;
 // ResizeObserver does not report a toolbar moving under a CSS translate transition.
 const strip=anchor.closest('.editorTopline');
 strip?.addEventListener('transitionend',position,opts);
 strip?.addEventListener('transitioncancel',position,opts);
 function trackSlide(){
  if(!alive)return;
  position();
  if(strip?.getAnimations().some(animation=>animation.playState==='running'))requestAnimationFrame(trackSlide);
 }
 requestAnimationFrame(trackSlide);
 setAnchor(anchor);render();if(alive){observer?.observe(panel);enterSurface(panel)}
}
