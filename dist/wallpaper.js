import {$,close,modal,toast} from './ui.js';
import {saveWallpaper} from './data.js';

const accept='image/png,image/jpeg,image/gif,image/webp,image/avif,image/apng,.apng';
const imageTypes=new Set(accept.split(',').filter(type=>type.startsWith('image/')));
const labels={shared:'共用背景',main:'主页背景',side:'侧栏背景'};
const defaultImage={file:null,name:'',opacity:35,rotation:0,fit:'cover'};
const number=(value,min,max,fallback)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;

function readSettings(value){
 const result={mode:value?.mode==='separate'?'separate':'shared'};
 for(const key of Object.keys(labels)){
  const entry=value?.[key];
  result[key]={
   file:entry?.file instanceof Blob?entry.file:null,
   name:typeof entry?.name==='string'?entry.name:'',
   opacity:number(entry?.opacity,0,100,35),
   rotation:number(entry?.rotation,-180,180,0),
   fit:entry?.fit==='contain'?'contain':'cover'
  };
 }
 return result;
}

function paint(host,entry){
 const previous=host.querySelector(':scope > .wallpaperLayer');
 if(!entry.file){previous?.remove();return}
 const layer=previous||document.createElement('div');
 let image=layer.firstElementChild;
 if(!image){
  layer.className='wallpaperLayer';
  layer.setAttribute('aria-hidden','true');
  image=new Image();
  image.alt='';
  image.draggable=false;
  layer.append(image);
  host.prepend(layer);
 }
 if(image.sourceBlob!==entry.file){
  image.sourceBlob=entry.file;
  const url=URL.createObjectURL(entry.file);
  const dispose=()=>URL.revokeObjectURL(url);
  image.src=url;
  image.decode().then(dispose,dispose);
 }
 const angle=entry.rotation*Math.PI/180;
 image.style.setProperty('--wallpaper-cos',Math.abs(Math.cos(angle)));
 image.style.setProperty('--wallpaper-sin',Math.abs(Math.sin(angle)));
 image.style.setProperty('--wallpaper-angle',entry.rotation+'deg');
 image.style.objectFit=entry.fit;
 image.style.opacity=entry.opacity/100;
}

let saved=readSettings();
export function setWallpaper(value){saved=readSettings(value)}
export function renderWallpaper(){
 const app=$('#app'),main=app.querySelector(':scope > main'),side=app.querySelector(':scope > aside');
 if(!main||!side)return;
 apply(app,main,side,saved);
}
function apply(root,main,side,settings){
 const shared=settings.mode==='shared';
 root.classList.toggle('wallpaperShared',shared&&Boolean(settings.shared.file));
 paint(root,shared?settings.shared:defaultImage);
 paint(main,shared?defaultImage:settings.main);
 paint(side,shared?defaultImage:settings.side);
}

export function wallpaperDialog(back){
 const draft=readSettings(saved);
 modal('主题背景',`
 <form class="wallpaperForm">
  <fieldset class="wallpaperModes">
   <legend>背景布局</legend>
   <label><input type="radio" name="wallpaperMode" value="shared"> 主界面与侧栏共用</label>
   <label><input type="radio" name="wallpaperMode" value="separate"> 主界面与侧栏分别设置</label>
  </fieldset>
  <div class="wallpaperPreview" role="img" aria-label="主题背景实时预览">
   <div class="wallpaperPreviewSide"><strong>文件空间</strong><i></i><i></i><i></i></div>
   <div class="wallpaperPreviewMain"><strong>全部文件</strong><div><i></i><i></i></div></div>
  </div>
  <div class="wallpaperControls"></div>
  <div class="foot"><button type="button" class="secondary wallpaperBack">返回设置</button><button class="primary" type="submit">应用背景</button></div>
 </form>`);
 const form=$('.wallpaperForm'),controls=form.querySelector('.wallpaperControls');
 const preview=form.querySelector('.wallpaperPreview'),main=preview.querySelector('.wallpaperPreviewMain'),side=preview.querySelector('.wallpaperPreviewSide');
 const refresh=()=>apply(preview,main,side,draft);
 const pending=new Set(),submit=form.querySelector('[type=submit]');
 form.querySelector('[value='+draft.mode+']').checked=true;
 form.querySelector('.wallpaperBack').onclick=back;
 form.querySelector('.wallpaperModes').onchange=event=>{draft.mode=event.target.value;show()};
 form.onsubmit=async event=>{
  event.preventDefault();submit.disabled=true;
  try{
   await saveWallpaper(draft);setWallpaper(draft);renderWallpaper();
   if(form.isConnected){close();toast('主题背景已保存')}
  }catch{if(form.isConnected)toast('背景保存失败，请检查设备剩余空间')}
  finally{submit.disabled=pending.size>0}
 };

 function show(){
  controls.replaceChildren();
  for(const key of draft.mode==='shared'?['shared']:['main','side'])addControls(key);
  refresh();
 }
 function addControls(key){
  const entry=draft[key],group=document.createElement('fieldset');
  group.className='wallpaperGroup';
  group.innerHTML=`
   <legend>${labels[key]}</legend>
   <div class="wallpaperFileRow">
    <input id="wallpaper-${key}" type="file" accept="${accept}" hidden>
    <button type="button" class="secondary wallpaperPick" aria-label="从图库选择${labels[key]}">从图库选择</button>
    <button type="button" class="wallpaperRemove" aria-label="移除${labels[key]}">移除</button>
   </div>
   <p class="detail wallpaperFilename" aria-live="polite"></p>
   <div class="wallpaperAdjust">
    <label for="opacity-${key}">图片不透明度 <output>${entry.opacity}%</output></label>
    <input id="opacity-${key}" type="range" min="0" max="100" value="${entry.opacity}">
    <label for="rotation-${key}">旋转角度 <output>${entry.rotation}°</output></label>
    <input id="rotation-${key}" type="range" min="-180" max="180" value="${entry.rotation}">
    <div class="wallpaperAngle">
     <button type="button" data-angle="-90" aria-label="向左旋转 90 度">↶ 90°</button>
     <button type="button" data-angle="0">回正</button>
     <button type="button" data-angle="90" aria-label="向右旋转 90 度">↷ 90°</button>
    </div>
    <label for="fit-${key}">图片填充</label>
    <select id="fit-${key}"><option value="cover">铺满区域</option><option value="contain">显示完整图片</option></select>
   </div>`;
  const file=group.querySelector('[type=file]'),pick=group.querySelector('.wallpaperPick'),remove=group.querySelector('.wallpaperRemove');
  const detail=group.querySelector('.wallpaperFilename'),adjust=group.querySelector('.wallpaperAdjust');
  const opacity=group.querySelector('#opacity-'+key),rotation=group.querySelector('#rotation-'+key),fit=group.querySelector('select');
  const [opacityText,rotationText]=group.querySelectorAll('output');
  const update=()=>{
   detail.textContent=entry.name||'未选图片。支持 GIF、动态 WebP 和 APNG。';
   remove.hidden=!entry.file;adjust.hidden=!entry.file;refresh();
  };
  fit.value=entry.fit;
  pick.onclick=()=>file.click();
  file.onchange=async()=>{
   const picked=file.files[0];file.value='';if(!picked||pending.has(key))return;
   if(!imageTypes.has(picked.type)&&!(/\.(png|jpe?g|gif|webp|avif|apng)$/i.test(picked.name)&&!picked.type)){
    toast('请选择 PNG、JPEG、GIF、WebP、AVIF 或 APNG 图片');return;
   }
   pending.add(key);submit.disabled=true;pick.disabled=true;
   form.querySelectorAll('[name=wallpaperMode]').forEach(input=>{input.disabled=true});
   const url=URL.createObjectURL(picked);
   try{
    const image=new Image();image.src=url;await image.decode();
    if(!form.isConnected)return;
    entry.file=picked;entry.name=picked.name;update();
   }catch{if(form.isConnected)toast('此图片无法在当前浏览器打开')}
   finally{
    URL.revokeObjectURL(url);pending.delete(key);submit.disabled=pending.size>0;pick.disabled=false;
    if(!pending.size)form.querySelectorAll('[name=wallpaperMode]').forEach(input=>{input.disabled=false});
   }
  };
  remove.onclick=()=>{entry.file=null;entry.name='';update();pick.focus()};
  opacity.oninput=()=>{entry.opacity=opacity.valueAsNumber;opacityText.value=entry.opacity+'%';refresh()};
  rotation.oninput=()=>{entry.rotation=rotation.valueAsNumber;rotationText.value=entry.rotation+'°';refresh()};
  group.querySelectorAll('[data-angle]').forEach(button=>{
   button.onclick=()=>{
    const step=Number(button.dataset.angle);
    const angle=entry.rotation+step;
    rotation.value=step===0?0:angle>180?angle-360:angle< -180?angle+360:angle;
    rotation.oninput();
   };
  });
  fit.onchange=()=>{entry.fit=fit.value;refresh()};
  controls.append(group);update();
 }
 show();
}
