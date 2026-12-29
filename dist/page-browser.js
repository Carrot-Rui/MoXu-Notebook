import {btn,esc,icon,modal} from './ui.js';
import {paperArt,papers} from './previews.js';
import {thumbnailFor} from './thumbnail.js';
import {revealPageThumbnail} from './page-loading.js';
import {bindPageReorder} from './page-reorder.js';
import {pageGroups,galleryWindow} from './page-navigation.js';

const filters={all:'全部',bookmarks:'书签',annotated:'已批注'};
let disposeGallery=()=>{};

// Only the viewport and one row on either side get thumbnail nodes. The full
// height is present from the outset so a 3,000-page PDF still scrolls naturally.
export function showPageBrowser({doc,current,manage,view,chosen,go,reorder,onPageAction}){
 disposeGallery();
 const groups=pageGroups(doc.pages);
 const bar='<nav class="pageFilters" aria-label="筛选页面">'+Object.entries(filters).map(([k,v])=>
  '<button type="button" data-filter="'+k+'" aria-pressed="false">'+v+'</button>').join('')+'</nav>';
 const footer='<footer class="pageGalleryFooter">'+(manage?btn('newBlankPage','添加空白页','plus','secondary'):'')+btn('outline','目录大纲','list','secondary')+'</footer>';
 const batch=manage?'<div class="pageBatchActions" hidden><span data-selected-count></span>'+btn('batchExport','导出','download')+btn('batchMovePages','移动','folder')+btn('batchDelete','删除','trash','danger')+'<button type="button" data-clear-choice>取消</button></div>':'';
 const dialog=modal('页面（'+doc.pages.length+'）','<section class="pageBrowser"><div tabindex="0" class="pageList thumbnailGrid" aria-label="页面缩略图"><div class="galleryTrack"></div></div>'+batch+footer+'</section>');
 const header=dialog.querySelector('header');
 header.querySelector('h2').insertAdjacentHTML('afterend',bar);
 const box=dialog.querySelector('.pageBrowser'),list=box.querySelector('.thumbnailGrid'),track=list.firstElementChild;
 const filterBar=header.querySelector('.pageFilters'),events=new AbortController(),opts={signal:events.signal};
 const cache=new Map(),tiles=new Map(),loading=new Set(),queued=new Map();
 let indices,rowHeight=1,frame=0,menu=null,menuButton=null,live=true;
 function updateChoice(){
  if(!manage)return;
  const batchBar=box.querySelector('.pageBatchActions');
  batchBar.hidden=!chosen.size;box.querySelector('.pageGalleryFooter').hidden=!!chosen.size;
  batchBar.querySelector('[data-selected-count]').textContent='已选 '+chosen.size+' 页';
  for(const [i,tile] of tiles){
   const on=chosen.has(doc.pages[i].id);
   tile.classList.toggle('isChosen',on);
   tile.querySelector('.pageTileMenu').hidden=!!chosen.size;
   const c=tile.querySelector('[data-page-check]');c.hidden=!chosen.size;c.checked=on;
  }
 }
 function choose(i){
  const id=doc.pages[i]?.id;if(!id)return;
  if(chosen.has(id))chosen.delete(id);else chosen.add(id);updateChoice();
 }
 function closeMenu(restore=false){
  menu?.remove();menu=null;
  if(menuButton){menuButton.setAttribute('aria-expanded','false');if(restore&&menuButton.isConnected)menuButton.focus({preventScroll:true});menuButton=null}
 }
 function openMenu(button,i){
  if(menuButton===button){closeMenu(true);return}
  closeMenu();menuButton=button;button.setAttribute('aria-expanded','true');
  const action=(key,label,ico,disabled=false)=>'<button type="button" data-tile-action="'+key+'" '+(disabled?'disabled':'')+'>'+icon(ico,16)+label+'</button>';
  menu=document.createElement('div');menu.className='pageTileActions';menu.setAttribute('role','group');menu.setAttribute('aria-label','第 '+(i+1)+' 页操作');
  menu.innerHTML=action('copy','复制页面','copy')+action('bookmark',doc.pages[i].bookmark?'移除书签':'添加书签','bookmark')+
    action('select','选择多页','check')+action('earlier','向前移一页','back',!i)+action('later','向后移一页','right',i===doc.pages.length-1)+action('delete','删除页面','trash',doc.pages.length===1);
  box.append(menu);
  const b=button.getBoundingClientRect(),d=box.getBoundingClientRect();
  menu.style.left=Math.max(0,Math.min(d.width-menu.offsetWidth,b.right-d.left-menu.offsetWidth))+'px';
  const below=b.bottom-d.top+4;
  menu.style.top=Math.max(0,Math.min(d.height-menu.offsetHeight,below+menu.offsetHeight<=d.height?below:b.top-d.top-menu.offsetHeight-4))+'px';
  menu.onclick=e=>{
   const key=e.target.closest('[data-tile-action]')?.dataset.tileAction;if(!key)return;closeMenu(true);
   if(key==='select')choose(i);
   else if(key==='earlier'||key==='later')reorder(i,i+(key==='earlier'?-1:1));
   else onPageAction(key,i);
  };
  menu.querySelector('button')?.focus({preventScroll:true});
 }
 function show(i,url){
  const sample=tiles.get(i)?.querySelector('.paperSample');
  if(sample&&sample.isConnected)revealPageThumbnail(sample,url).catch(()=>sample.classList.remove('skeleton'));
 }
 function pump(){
  while(live&&loading.size<2&&queued.size){
   const [i,p]=queued.entries().next().value;queued.delete(i);
   if(!tiles.has(i))continue;
   loading.add(i);
   const scale=Math.min(220/p.w,244/p.h);
   thumbnailFor(doc,p,{width:Math.max(1,Math.round(p.w*scale)),height:Math.max(1,Math.round(p.h*scale))}).then(src=>{
    if(!live)return;
    cache.set(i,src);if(cache.size>48)cache.delete(cache.keys().next().value);show(i,src);
   }).catch(()=>tiles.get(i)?.querySelector('.paperSample')?.classList.remove('skeleton')).finally(()=>{loading.delete(i);pump()});
  }
 }
 function appendTile(i,pos){
  const p=doc.pages[i],title=p.chapter||p.bookmark||papers[p.type]||'纸张';
  const tile=document.createElement('div');tile.className='pageTile';tile.dataset.pageIndex=i;
  tile.style.top=Math.floor(pos/4)*rowHeight+'px';tile.style.left=(pos%4)*25+'%';tile.style.height=rowHeight+'px';
  tile.innerHTML='<button class="previewChoice" type="button" data-browse-page="'+i+'" aria-label="'+esc('第 '+(i+1)+' 页 · '+title)+'"'+(i===current?' aria-current="page"':'')+'><span class="pageTileArt">'+paperArt(p.type)+'</span><span class="pageTileTitle">'+(i+1)+(p.bookmark?icon('bookmark',12):'')+'</span></button>'+
   (manage?'<button class="pageTileMenu" type="button" data-tile-menu aria-label="第 '+(i+1)+' 页操作" aria-expanded="false">'+icon('more',14)+'</button><input type="checkbox" data-page-check="'+i+'" aria-label="选中第 '+(i+1)+' 页" hidden>':'');
  const sample=tile.querySelector('.paperSample');sample.style.aspectRatio=p.w+' / '+p.h;sample.classList.add('skeleton');
  tiles.set(i,tile);track.append(tile);
  if(cache.has(i))show(i,cache.get(i));else if(!loading.has(i))queued.set(i,p);
 }
 function paint(){
  if(!live)return;
  const {start,end}=galleryWindow(indices.length,list.scrollTop,list.clientHeight,rowHeight);
  const visible=new Set(indices.slice(start,end));
  for(const [i,tile] of tiles)if(!visible.has(i)){if(tile.contains(menuButton))closeMenu();tile.remove();tiles.delete(i);queued.delete(i)}
  for(let pos=start;pos<end;pos++){
   const tile=tiles.get(indices[pos]);
   if(!tile)appendTile(indices[pos],pos);
   else{tile.style.top=Math.floor(pos/4)*rowHeight+'px';tile.style.height=rowHeight+'px'}
  }
  updateChoice();pump();
 }
 function layout(center=false){
  const height=Math.round(Math.min(197,Math.max(90,list.clientWidth*.24*1.15+20)));
  if(height===rowHeight&&!center)return;
  const old=rowHeight,first=Math.floor(list.scrollTop/old);
  rowHeight=height;track.style.height=Math.ceil(indices.length/4)*rowHeight+'px';
  const pos=indices.indexOf(current);
  list.scrollTop=center?(pos<0?0:Math.max(0,(Math.floor(pos/4)+.5)*rowHeight-list.clientHeight/2)):first*rowHeight;
  paint();
 }
 function filter(){
  closeMenu();tiles.clear();queued.clear();track.replaceChildren();
  indices=groups[view.filter]||groups.all;
  for(const b of filterBar.children)b.setAttribute('aria-pressed',String(b.dataset.filter===view.filter));
  list.dataset.reorder=String(manage&&view.filter==='all');
  if(!indices.length)track.innerHTML='<div class="pageFilterEmpty">'+icon(view.filter==='bookmarks'?'bookmark':'pen',24)+'<span>'+(view.filter==='bookmarks'?'本笔记还没有书签':'本笔记还没有批注页')+'</span></div>';
  layout(true);
 }
 filterBar.onclick=e=>{const b=e.target.closest('[data-filter]');if(b&&view.filter!==b.dataset.filter){view.filter=b.dataset.filter;filter()}};
 list.addEventListener('scroll',()=>{closeMenu();if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})},{...opts,passive:true});
 list.onclick=e=>{
  const tile=e.target.closest('.pageTile');if(!tile)return;
  const i=Number(tile.dataset.pageIndex);
  const button=e.target.closest('[data-tile-menu]');
  if(button){openMenu(button,i);return}
  if(e.target.closest('[data-page-check]')||chosen.size){choose(i);return}
  if(e.target.closest('[data-browse-page]'))go(i);
 };
 box.querySelector('[data-clear-choice]')?.addEventListener('click',()=>{chosen.clear();updateChoice()},opts);
 dialog.addEventListener('pointerdown',e=>{if(menu&&!menu.contains(e.target)&&!menuButton.contains(e.target))closeMenu()},opts);
 dialog.addEventListener('keydown',e=>{if(menu&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeMenu(true)}},{...opts,capture:true});
 if(manage)bindPageReorder(list,reorder);
 filter();
 const resize=new ResizeObserver(()=>{closeMenu();layout()});resize.observe(list);
 function dispose(){if(!live)return;live=false;cancelAnimationFrame(frame);events.abort();resize.disconnect();queued.clear();closeMenu()}
 disposeGallery=dispose;
 dialog.addEventListener('moxu-dismiss',dispose,{...opts,once:true});dialog.addEventListener('close',dispose,{...opts,once:true});
}
