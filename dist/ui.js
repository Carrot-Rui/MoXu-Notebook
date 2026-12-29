import {base64Parts} from './binary-attachments.js';
import {finishAndroidExport} from './android-export.js';
const paths = {
 cloud:'<path d="M7 18.5H6a4 4 0 0 1-.6-8A6.6 6.6 0 0 1 18 8.4a5.1 5.1 0 0 1 0 10.1h-1M12 21V11m-3.5 3.5L12 11l3.5 3.5"/>',
 moon:'<path d="M20.6 14a9 9 0 0 1-10.7-10.7A9 9 0 1 0 20.6 14Z"/>',
 text:'<path d="M3 8V5h18v3M12 5v14m-4 0h8"/>',
 select:'<circle cx="12" cy="12" r="9"/><path d="m8 12 2.8 2.8L16 9.6"/>',
 compose:'<path d="M11 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-5M9 15l.9-4 8.3-8.3a1.6 1.6 0 0 1 2.3 0l.8.8a1.6 1.6 0 0 1 0 2.3L13 14.1 9 15ZM17 4l3 3"/>',
 import:'<path d="M12 3v12m-4.5-4.5L12 15l4.5-4.5M3 14v4.5A2.5 2.5 0 0 0 5.5 21h13a2.5 2.5 0 0 0 2.5-2.5V14"/>',
 marker:'<path d="m5 13.3 8.7-8.7a1.7 1.7 0 0 1 2.4 0l3.3 3.3a1.7 1.7 0 0 1 0 2.4L10.7 19 5 13.3Z"/><path d="m5.9 14.2-2.5 4.4 2 2 4.5-2.5M11.9 6.4l5.7 5.7M13.2 20.5h7.1"/>',
 focus:'<path d="M8 3.7H5.5a1.8 1.8 0 0 0-1.8 1.8V8m12-4.3h2.8a1.8 1.8 0 0 1 1.8 1.8V8M3.7 16v2.5a1.8 1.8 0 0 0 1.8 1.8H8m8 0h2.5a1.8 1.8 0 0 0 1.8-1.8V16"/><circle cx="12" cy="12" r="2.35"/>',
 restoreTools:'<rect x="3.3" y="4.4" width="17.4" height="15.2" rx="3"/><path d="M4 9.5h16M7 7h.1m3.1 0h.1m3.2 0h.1"/>',
 pages:'<path d="M6.1 5.2V4.1a1.5 1.5 0 0 1 1.5-1.5h9.9a1.8 1.8 0 0 1 1.8 1.8v12.8"/><rect x="4" y="6.2" width="12.5" height="15" rx="2"/><path d="M7.3 10.2h5.8m-5.8 3.6h4"/>',
 shapes:'<circle cx="8" cy="8.4" r="4.7"/><rect x="10.4" y="10.9" width="10.3" height="10.3" rx="1.8"/>',
 microphone:'<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 10v1a6.5 6.5 0 0 0 13 0v-1M12 18v3m-3.5 0h7"/>',
 bookmark:'<path d="M6 4h12v17l-6-4-6 4z"/>',
 eraser:'<path d="m3.8 12.9 8.6-9a1.9 1.9 0 0 1 2.7 0l5 4.8a1.9 1.9 0 0 1 0 2.7L12 20H8.5l-4.6-4.4a1.9 1.9 0 0 1-.1-2.7Z"/><path d="m8.6 8 7.6 7.3M11.6 20h8.6"/>',
 shape:'<path d="m4 19 15-14m-6 0h6v6"/>',
 paste:'<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V3h6v2m-6 6h6m-6 4h6"/>',
 copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M15 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
 scan:'<path d="M8 4H4v4m12-4h4v4m-16 8v4h4m12-4v4h-4M8 9h8m-8 3h8m-8 3h5"/>',
 face:'<circle cx="12" cy="12" r="8.5"/><path d="M8 14.5q4 4 8 0M9 10h.01M15 10h.01"/>',
 image:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m3 17 5-4 4 3 4-5 5 5"/>',
 rotate:'<path d="M4 10a8 8 0 1 1 1.5 7M4 4v6h6"/>',
 hand:'<path d="M8 13V6a1.3 1.3 0 0 1 2.6 0v5-7a1.3 1.3 0 1 1 2.6 0v7-5a1.3 1.3 0 0 1 2.6 0v6-3a1.3 1.3 0 0 1 2.6 0v6a6 6 0 0 1-6 6h-1a5 5 0 0 1-4-2L4 14a1.5 1.5 0 0 1 2.3-1.9l1.7 2"/>',
 lasso:'<path d="M7.8 16c-2.9-1-4.7-3-4.7-5.5 0-3.6 4-6.4 9-6.4s8.8 2.7 8.8 6.4c0 3.3-3.4 6-7.9 6.4" stroke-dasharray="3 2.5"/><path d="M10.4 20.6c-1.6 0-2.9-1.2-2.9-2.8 0-1.9 2.3-3.3 3.6-2.3 1.1 1 .6 2.6-.5 2.9"/>',
 ruler:'<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 6v5m5-5v3m5-3v5"/>',
 mask:'<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 12h10" stroke-width="3"/>',
 lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
 book:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18m3-13h4"/>',
 folder:'<path d="M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/>',
 folders:'<path d="M2 8V5h7l2 2h8v2"/><rect x="4" y="9" width="17" height="11" rx="2"/>',
 newfolder:'<path d="M3 7V5h7l2 3h8v12H3Z"/><path d="M9 14h6m-3-3v6"/>',
 recent:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
 star:'<path d="m12 3 2.7 5.6 6.3.9-4.5 4.4 1.1 6.2L12 17l-5.6 3.1 1.1-6.2L3 9.5l6.3-.9z"/>',
 trash:'<path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7"/>',
 search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
 grid:'<rect x="3.5" y="3.5" width="6" height="6" rx="1"/><rect x="14.5" y="3.5" width="6" height="6" rx="1"/><rect x="3.5" y="14.5" width="6" height="6" rx="1"/><rect x="14.5" y="14.5" width="6" height="6" rx="1"/>',
 list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1"/>',
 sort:'<path d="M4 5h14M4 10h10M4 15h6m8-6v12m-3-3 3 3 3-3"/>',
 plus:'<path d="M12 4v16M4 12h16"/>',more:'<circle cx="4" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="20" cy="12" r="1"/>',
 settings:'<path d="m9 4 1-2h4l1 2 2 .9 2.4-.2 2 3.4-1.4 2v3.7l1.4 2-2 3.4-2.4-.2-2 .9-1 2h-4l-1-2-2-.9-2.4.2-2-3.4 1.4-2v-3.7l-1.4-2 2-3.4 2.4.2z" transform="translate(1.2 1.1) scale(.9)"/><circle cx="12" cy="12" r="3"/>',
 panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',right:'<path d="m9 5 7 7-7 7"/>',back:'<path d="m14 5-7 7 7 7"/>',
 pdf:'<path d="M6 2h8l5 5v15H6zM14 2v6h5"/><path d="M9 16h7m-7-3h4"/>',
 pen:'<path d="m3.5 20.5 2.2-9.1L14 4.9l5.1 5.1-6.6 8.4-9 2.1Z"/><path d="m14 5 1.8-1.8a1.2 1.2 0 0 1 1.7 0l3.3 3.3a1.2 1.2 0 0 1 0 1.7L19.1 10M4.2 19.8l5.3-5.3"/><circle cx="10.5" cy="13.4" r="1.35"/>',screen:'<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
 disk:'<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 4 16 4 16 0V6m0 6v6c0 4-16 4-16 0v-6"/>',
 check:'<path d="m4 12 5 5L20 6"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>',
 undo:'<path d="M4 10h9a6 6 0 0 1 0 12M8 5l-5 5 5 5"/>',redo:'<path d="M20 10h-9a6 6 0 0 0 0 12m5-17 5 5-5 5"/>',
 layers:'<path d="m2 8 10-5 10 5-10 5zM2 13l10 5 10-5M2 17l10 5 10-5"/>',
 zoomIn:'<path d="M12 4v16M4 12h16"/>',zoomOut:'<path d="M4 12h16"/>',
 download:'<path d="M12 2v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
};
export function icon(k,size=19){return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[k]||'')+'</svg>'}
export const $=s=>document.querySelector(s);
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function btn(act,label,ico,cls='',iconOnly=false){return '<button type="button" data-act="'+act+'" class="'+cls+(iconOnly?' iconbtn':'')+'" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+(ico?icon(ico):'')+(iconOnly?'':esc(label))+'</button>'}
let timer,notice;
export function toast(msg,{importError=false}={}){
 // A modal makes the rest of the document inert. Give a delayed import
 // failure its full reading time once the user has finished that dialog.
 const dialog=importError&&$('#dialog[open]:not([data-motion-state=closing])');
 if(dialog){
  dialog.addEventListener('close',()=>toast(msg,{importError}),{once:true});
  return;
 }
 const el=$('#toast'),header=$('#dialog[open]:not([data-motion-state=closing]) > header');
 // The native top layer covers the global status region while a form is open.
 notice?.remove();
 if(header){
  notice=document.createElement('p');notice.className='dialogNotice';
  notice.setAttribute('role','alert');header.append(notice);notice.textContent=msg;
 }
 el.textContent=msg;el.classList.toggle('importError',importError);el.classList.add('on');
 clearTimeout(timer);timer=setTimeout(()=>{el.classList.remove('on');notice?.remove();notice=null},importError?9000:4500);
}
// One animation owner per element. Reopening a surface invalidates even a previously
// queued onfinish; callers may follow the returned promise when a teardown must finish.
const motions=new WeakMap();
const reduceMotion=()=>globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const enterEase='cubic-bezier(.18,.9,.24,1)',exitEase='cubic-bezier(.35,0,.7,.38)';
const rest={opacity:1,transform:'none'};
function surfaceMotion(el){
 if(el?.id!=='dialog')return {folded:{opacity:0,transform:'translateY(-3px) scale(.94)'},show:180,hide:140};
 // CSS owns the breakpoint, including special full-size dialogs such as the gallery.
 const sheet=getComputedStyle(el).getPropertyValue('--bottom-sheet').trim()==='1';
 return sheet?{folded:{opacity:.15,transform:'translateY(64px)'},show:285,hide:165}:
  {folded:{opacity:0,transform:'translateY(8px) scale(.965)'},show:220,hide:140};
}

export function cancelSurfaceMotion(el){motions.get(el)?.settle(false)}

function performMotion(el,kind,keyframes,duration,easing,complete){
 if(!el)return Promise.resolve(false);
 const previous=motions.get(el),closing=kind==='closing';
 if(closing&&previous?.kind==='closing')return previous.done;
 if(previous){
  // A quick reverse starts at the currently displayed position.
  if(previous.kind==='closing'||closing){
   const style=getComputedStyle(el);
   keyframes=[{opacity:style.opacity,transform:style.transform},keyframes.at(-1)];
  }
  previous.settle(false);
 }
 const reduced=reduceMotion();
 if(reduced?.matches||typeof el.animate!=='function'||el.isConnected===false){
  complete?.();
  return Promise.resolve(true);
 }
 let finish,animation,timeout;
 const done=new Promise(resolve=>{finish=resolve}),events=new AbortController();
 const supportsInert='inert' in el,inert=el.inert,wasHidden=el.getAttribute('aria-hidden');
 function settle(success){
  if(motions.get(el)!==record)return;
  motions.delete(el);clearTimeout(timeout);events.abort();
  reduced?.removeEventListener?.('change',onPreference);
  if(animation){animation.onfinish=animation.oncancel=null;animation.cancel()}
  delete el.dataset.motionState;
  if(closing){
   if(supportsInert)el.inert=inert;
   else if(wasHidden===null)el.removeAttribute('aria-hidden');else el.setAttribute('aria-hidden',wasHidden);
  }
  try{if(success)complete?.()}finally{finish(success)}
 }
 const record={kind,done,settle};motions.set(el,record);
 const onPreference=event=>{if(event.matches)settle(true)};
 el.dataset.motionState=kind;
 if(closing){
  if(supportsInert)el.inert=true;
  else{
   el.setAttribute('aria-hidden','true');
   const block=e=>{e.preventDefault();e.stopImmediatePropagation()};
   for(const name of ['click','submit','keydown'])el.addEventListener(name,block,{capture:true,signal:events.signal});
  }
 }
 try{
  animation=el.animate(keyframes,{duration,easing,fill:'both'});
  animation.onfinish=()=>settle(true);animation.oncancel=()=>settle(false);
  // Timelines in a background WebView can be suspended.
  timeout=setTimeout(()=>settle(true),duration+70);
  reduced?.addEventListener?.('change',onPreference);
  if(kind==='page'){
   const finishInput=()=>settle(true),options={capture:true,passive:true,signal:events.signal};
   for(const name of ['pointerdown','wheel','keydown','touchstart'])document.addEventListener(name,finishInput,options);
   document.addEventListener('pointermove',e=>{if(e.buttons)finishInput()},options);
  }
 }catch{settle(true)}
 return done;
}
export function animateIn(el,direction=0){
 // Never transform the editor. Pointer coordinates and PDF overlays share its viewport.
 const frames=direction?[{opacity:.12,transform:'translateX('+18*direction+'px)'},rest]:[{opacity:.12},{opacity:1}];
 return performMotion(el,'page',frames,240,enterEase);
}
// The grid and list are both ordered from top to bottom. Skip rows outside
// the viewport rather than measuring or animating a large library.
export function visibleShelfCards(body){
 const cards=body.querySelectorAll('[data-file-id]'),view=body.getBoundingClientRect(),result=new Map();
 let low=0,high=cards.length;
 while(low<high){
  const mid=(low+high)>>>1;
  if(cards[mid].getBoundingClientRect().bottom<=view.top+6)low=mid+1;
  else high=mid;
 }
 for(let i=low;i<cards.length&&result.size<16;i++){
  const card=cards[i],box=card.getBoundingClientRect();
  if(box.top>=view.bottom)break;
  result.set(card.dataset.fileId,{card,x:box.left,y:box.top});
 }
 return result;
}
export function animateShelfLayout(body,previous){
 if(reduceMotion()?.matches)return;
 let order=0;
 for(const [id,{card,x,y}] of visibleShelfCards(body)){
  const old=previous.get(id);
  // Hint at the old position without sweeping large covers across other files.
  const dx=old?old.x-x:0,dy=old?old.y-y:16;
  const factor=Math.min(1,26/(Math.hypot(dx,dy)||1));
  const from={opacity:.12,transform:'translate('+dx*factor+'px,'+dy*factor+'px) scale(.978)'};
  performMotion(card,'page',[from,rest],205+Math.min(6,order++)*10,enterEase);
 }
}
export function enterSurface(el){
 // A caller may replace a closing native modal with an anchored popup immediately.
 const dlg=typeof document!=='undefined'&&document.getElementById('dialog');
 if(dlg&&dlg!==el&&!dlg.contains(el)&&motions.get(dlg)?.kind==='closing')motions.get(dlg).settle(true);
 const {folded,show}=surfaceMotion(el);
 return performMotion(el,'opening',[folded,rest],show,enterEase);
}
export function exitSurface(el,after){
 const {folded,hide}=surfaceMotion(el);
 return performMotion(el,'closing',[rest,folded],hide,exitEase,after);
}
export function enterMenuLevel(el,direction=1){
 const x=direction<0?-14:14;
 return performMotion(el,'level',[{opacity:.15,transform:'translateX('+x+'px)'},rest],180,'cubic-bezier(.19,.73,.23,1)');
}

const boundDialogs=new WeakSet(),dialogVersions=new WeakMap(),notifying=new WeakSet();
function notifyDismiss(dlg){
 if(notifying.has(dlg))return;
 notifying.add(dlg);try{dlg.dispatchEvent(new Event('moxu-dismiss'))}finally{notifying.delete(dlg)}
}
function attachDialogEvents(dlg){
 if(boundDialogs.has(dlg))return;
 boundDialogs.add(dlg);
 let checking=false,downOutside=false;
 const requestDismiss=()=>{
  if(!dlg.open||motions.get(dlg)?.kind==='closing')return;
  // Application-specific operations (for example a restore transaction) can veto.
  checking=true;
  let accepted;
  try{accepted=dlg.dispatchEvent(new Event('cancel',{cancelable:true}))}finally{checking=false}
  if(accepted)close();
 };
 dlg.addEventListener('cancel',event=>{
  if(checking)return;
  event.preventDefault();event.stopImmediatePropagation();requestDismiss();
 },true);
 const outside=e=>{
  if(e.target!==dlg)return false;
  const r=dlg.getBoundingClientRect();
  return e.clientX<r.left||e.clientX>=r.right||e.clientY<r.top||e.clientY>=r.bottom;
 };
 dlg.addEventListener('pointerdown',e=>{downOutside=e.button===0&&outside(e)});
 dlg.addEventListener('pointercancel',()=>{downOutside=false});
 dlg.addEventListener('click',e=>{
  const shouldClose=downOutside&&outside(e);downOutside=false;
  if(shouldClose)requestDismiss();
 });
 dlg.addEventListener('close',e=>{
  // Native close events are queued. An earlier close must not abort a new dialog.
  if(dlg.open){e.stopImmediatePropagation();return}
  cancelSurfaceMotion(dlg);
 },true);
}
export function modal(title,body){
 const dlg=$('#dialog');attachDialogEvents(dlg);
 const reversing=motions.get(dlg)?.kind==='closing',alreadyOpen=dlg.open;
 const version=(dialogVersions.get(dlg)||0)+1;dialogVersions.set(dlg,version);
 if(alreadyOpen&&!reversing){
  notifyDismiss(dlg);if(dialogVersions.get(dlg)!==version)return dlg;
  cancelSurfaceMotion(dlg);
 }
 const previousBody=dlg.querySelector('.dialogBody');if(previousBody)cancelSurfaceMotion(previousBody);
 dlg.setAttribute('aria-labelledby','dialogTitle');
 dlg.innerHTML='<header><h2 id="dialogTitle">'+esc(title)+'</h2>'+btn('close','关闭','close','',true)+'</header><div class="dialogBody">'+body+'</div>';
 dlg.scrollTop=0;
 if(!alreadyOpen)dlg.showModal();
 if(reversing||!alreadyOpen)enterSurface(dlg);else enterMenuLevel(dlg.querySelector('.dialogBody'));
 return dlg;
}
export function close(){
 const dlg=$('#dialog');if(!dlg?.open)return Promise.resolve(false);
 const closing=motions.get(dlg);if(closing?.kind==='closing')return closing.done;
 const version=dialogVersions.get(dlg);notifyDismiss(dlg);
 if(dialogVersions.get(dlg)!==version||!dlg.open)return Promise.resolve(false);
 const body=dlg.querySelector('.dialogBody');if(body)cancelSurfaceMotion(body);
 return exitSurface(dlg,()=>{if(dlg.open&&dialogVersions.get(dlg)===version)dlg.close()});
}
let exportingToAndroid=false;
export async function download(data,name){
 const bridge=window.MoxuAndroid;
 if(bridge){
  if(exportingToAndroid)throw Error('请先完成上一次导出');
  if(!bridge.beginExport)throw Error('请更新安卓安装包后再导出');
  if(!bridge.beginExport(data.size))throw Error('无法暂存导出文件，请检查剩余空间后重试');
  exportingToAndroid=true;
  let finishing=false;
  try{
   for await(const chunk of base64Parts(data,undefined,'无法读取导出文件')){
    if(!bridge.writeExportChunk(chunk)){
     throw Error('暂存导出文件失败，请检查剩余空间后重试');
    }
   }
   const result=finishAndroidExport(bridge,name,data.type);
   finishing=true;
   await result;
  }finally{if(!finishing||!bridge.finishExportConfirmed)bridge.cancelExport();exportingToAndroid=false}
  return;
 }
 const a=document.createElement('a');a.href=URL.createObjectURL(data);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
export const uid=()=>crypto.randomUUID?.()||('n'+Date.now().toString(36)+Math.random().toString(36).slice(2));
