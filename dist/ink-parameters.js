import {esc,icon,enterSurface,exitSurface,cancelSurfaceMotion} from './ui.js';

let current,fading;
export function closeInkParameters(restoreFocus=false){if(!current)return false;current(restoreFocus);return true}

// Position in layout-viewport coordinates, including the offset of a zoomed visual viewport.
export function parameterPosition(anchor,panel,viewport){
 const gap=8,margin=8,left=viewport.left+margin,top=viewport.top+margin;
 const right=viewport.left+viewport.width-margin,bottom=viewport.top+viewport.height-margin;
 const width=Math.min(panel.width,right-left),height=Math.min(panel.height,bottom-top);
 const below=bottom-anchor.bottom-gap,above=anchor.top-gap-top;
 const y=below>=height||below>=above?anchor.bottom+gap:anchor.top-gap-height;
 return {left:Math.max(left,Math.min(right-width,anchor.left+(anchor.width-width)/2)),top:Math.max(top,Math.min(bottom-height,y))};
}

function range(label,name,min,max,step,value,unit){
 return '<label class="inkParamRange"><span>'+label+'</span><output data-'+name+'-label>'+value+' '+unit+'</output>'+
  '<input type="range" name="'+name+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+value+'"></label>';
}
function toggle(label,name,checked){
 return '<label class="inkParamCheck">'+label+'<input type="checkbox" name="'+name+'" '+(checked?'checked':'')+'></label>';
}
export function swallowContact(down){
 const events=new AbortController(),options={capture:true,signal:events.signal},id=down.pointerId,origin=down.target;
 const stop=e=>{e.preventDefault();e.stopImmediatePropagation()};
 const wait=setTimeout(()=>events.abort(),30000);
 events.signal.addEventListener('abort',()=>clearTimeout(wait),{once:true});
 stop(down);
 window.addEventListener('pointermove',e=>{if(e.pointerId===id)stop(e)},options);
 window.addEventListener('pointercancel',e=>{if(e.pointerId===id){stop(e);events.abort()}},options);
 window.addEventListener('pointerup',e=>{if(e.pointerId===id){stop(e);setTimeout(()=>events.abort(),450)}},options);
 // A second contact (including a pen) can start while this one is still held.
 // Only reuse of this pointer ID supersedes the unfinished interaction.
 window.addEventListener('pointerdown',e=>{if(e.pointerId===id)events.abort()},options);
 const matches=e=>e.pointerId===id||(!e.pointerType&&e.sourceCapabilities?.firesTouchEvents&&
  down.pointerType==='touch'&&(origin===e.target||origin.contains(e.target)));
 window.addEventListener('contextmenu',e=>{if(matches(e))stop(e)},options);
 window.addEventListener('click',e=>{if(matches(e)){stop(e);events.abort()}},options);
}
export function openInkParameters({anchor,mode,title,initial,kinds,colors,onChange,onCommit,onFavorite,onFavorites}){
 if(!anchor)return;
 closeInkParameters();
 if(fading){cancelSurfaceMotion(fading);fading.remove();fading=null}
 const panel=document.createElement('section'),events=new AbortController();
 const value={...initial},eraser=mode==='eraser';
 panel.id='ink-parameter-panel';panel.className='inkParamPopover';
 panel.dataset.inkParams=mode;panel.setAttribute('role','dialog');
 panel.setAttribute('aria-labelledby','ink-parameter-title');panel.tabIndex=-1;
 panel.innerHTML='<header><h2 id="ink-parameter-title">'+esc(title)+'</h2><button type="button" data-param-close aria-label="关闭设置">'+icon('close',16)+'</button></header>'+
  '<form>'+ (mode==='pen'?'<div class="inkParamKinds" role="group" aria-label="笔型">'+Object.entries(kinds).filter(([k])=>k!=='marker').map(([k,v])=>'<button type="button" data-kind="'+k+'">'+esc(v)+'</button>').join('')+'</div>':'')+
  (eraser?'<fieldset class="inkParamErase"><legend>擦除方式</legend><label><input type="radio" name="eraseMode" value="area">局部擦除</label><label><input type="radio" name="eraseMode" value="stroke">整笔擦除</label></fieldset>':
   '<div class="inkParamColors" role="group" aria-label="笔迹颜色">'+colors.map(([label,c])=>'<button type="button" data-ink-color="'+c+'" style="--chip:'+c+'" aria-label="'+esc(label)+'色"></button>').join('')+'<label title="自定义颜色"><input type="color" name="color" aria-label="自定义颜色" value="'+esc(value.color)+'"></label></div>')+
  '<div class="inkParamSize">'+range(eraser?'擦拭直径':'笔迹粗细','width',.3,30,.1,value.width,'px')+
  '<div class="inkParamPreview" aria-hidden="true"><i class="inkParamSample"></i></div></div>'+
  (eraser?toggle('擦完自动切回上一支笔','autoPen',value.autoPen):
   range('不透明度','opacity',5,100,1,value.opacity,'%')+toggle('纯笔模式','penOnly',value.penOnly))+
  (eraser?'':'<footer><button type="button" data-favorites>'+icon('star',16)+'收藏笔盒</button><button type="button" data-favorite>收藏当前设置</button></footer>')+'</form>';
 const host=document.fullscreenElement||document.body;
 host.append(panel);
 const form=panel.querySelector('form'),field=name=>form.elements.namedItem(name);
 const sample=panel.querySelector('.inkParamSample');
 function render(){
  for(const b of panel.querySelectorAll('[data-kind]'))b.setAttribute('aria-pressed',String(value.kind===b.dataset.kind));
  for(const b of panel.querySelectorAll('[data-ink-color]'))b.setAttribute('aria-pressed',String(value.color.toLowerCase()===b.dataset.inkColor.toLowerCase()));
  if(eraser)field('eraseMode').value=value.eraseMode;
  else {
   field('color').value=value.color;
   {field('opacity').value=value.opacity;panel.querySelector('[data-opacity-label]').value=value.opacity+' %'}
  }
  panel.querySelector('[data-width-label]').value=value.width+' px';
  sample.style.width=sample.style.height=value.width+'px';
  sample.style.background=eraser?'transparent':value.color;sample.style.opacity=eraser?1:value.opacity/100;
 }
 function apply(commit){
  render();onChange({...value});
  if(commit)onCommit?.({...value});
 }
 form.onsubmit=e=>e.preventDefault();
 panel.onclick=e=>{
  const kind=e.target.closest('[data-kind]'),swatch=e.target.closest('[data-ink-color]');
  if(kind){
   if(value.kind!==kind.dataset.kind){value.kind=kind.dataset.kind;value.opacity=value.kind==='pencil'?68:100;apply(true)}
  }else if(swatch){value.color=swatch.dataset.inkColor;apply(true)}
  else if(e.target.closest('[data-param-close]'))dismiss(true);
  else if(e.target.closest('[data-favorites]')){dismiss(true);onFavorites()}
  else if(e.target.closest('[data-favorite]')){dismiss(true);onFavorite()}
 };
 form.oninput=e=>{
  const input=e.target;
  if(input.type==='checkbox')value[input.name]=input.checked;
  else if(input.type==='range')value[input.name]=input.valueAsNumber;
  else value[input.name]=input.value;
  apply(false);
 };
 form.onchange=()=>onCommit?.({...value});
 function viewport(){
  const v=window.visualViewport;
  return {left:v?.offsetLeft||0,top:v?.offsetTop||0,width:v?.width||document.documentElement.clientWidth,height:v?.height||document.documentElement.clientHeight};
 }
 function position(){
  if(!panel.isConnected)return;
  if(!anchor.isConnected||!anchor.getClientRects().length){dismiss(false);return}
  const v=viewport();panel.style.maxWidth=Math.max(1,v.width-16)+'px';panel.style.maxHeight=Math.max(1,v.height-16)+'px';
  const rect=parameterPosition(anchor.getBoundingClientRect(),{width:panel.offsetWidth,height:panel.offsetHeight},v);
  panel.style.left=rect.left+'px';panel.style.top=rect.top+'px';
 }
 function dismiss(restore){
  if(events.signal.aborted)return;
  observer?.disconnect();events.abort();anchor.setAttribute('aria-expanded','false');anchor.removeAttribute('aria-controls');
  if(current===dismiss)current=null;
  if(restore&&anchor.isConnected)anchor.focus({preventScroll:true});
  // An exiting panel briefly coexists with a freshly opened one. Keep ID references unique.
  panel.removeAttribute('id');panel.removeAttribute('aria-labelledby');panel.querySelector('h2').removeAttribute('id');
  fading=panel;
  exitSurface(panel,()=>{panel.remove();if(fading===panel)fading=null});
 }
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(position):null;
 current=dismiss;
 anchor.setAttribute('aria-controls',panel.id);anchor.setAttribute('aria-expanded','true');
 render();position();observer?.observe(panel);observer?.observe(anchor);
 const opts={signal:events.signal};
 window.addEventListener('resize',position,opts);
 window.visualViewport?.addEventListener('resize',position,opts);window.visualViewport?.addEventListener('scroll',position,opts);
 document.addEventListener('scroll',position,{...opts,capture:true,passive:true});
 document.addEventListener('pointerdown',e=>{
  if(panel.contains(e.target))return;
  if(e.target.closest('.stage, [data-ink-surface]')||anchor.contains(e.target)){
   swallowContact(e);dismiss(true);
  }else dismiss(false);
 },{...opts,capture:true});
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();dismiss(true)}
 },{...opts,capture:true});
 // Leave native range arrows and Tab navigation intact, without sending them to the editor.
 panel.addEventListener('keydown',e=>e.stopPropagation(),opts);
 document.addEventListener('focusin',e=>{if(!panel.contains(e.target)&&!anchor.contains(e.target))dismiss(false)},opts);
 enterSurface(panel);panel.focus({preventScroll:true});
}
