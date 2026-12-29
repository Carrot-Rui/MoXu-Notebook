import {shapes,shapeTools} from './shapes.js';
import {circuitBounds} from './circuits.js';
import {drafting} from './advanced.js';
import {$,esc,icon,toast} from './ui.js';
import {fileURL} from './binary-attachments.js';
import {stroke} from './draw.js';

export const papers={blank:'空白纸',grid:'方格纸',line:'横线纸',dot:'点阵纸',infinite:'无限画布',custom:'自定义图片模板',pdf:'PDF'};
const objectSamples={
 text:'Aa',formula:'𝑥² + 𝑦²',image:'▧',stickers:'😊',place:'＋',mask:'▰',table:'▦',timing:'▁▔▁▔'
};
export function paperArt(type,src=''){
 const image=/^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/i.test(src);
 return '<span aria-hidden="true" class="sample paperSample '+(Object.hasOwn(papers,type)?type:'blank')+'">'+(image?'<img src="'+esc(src)+'" alt="">':type==='custom'?icon('plus',18):type==='pdf'?icon('pdf',19):type==='infinite'?'<b>∞</b>':'')+'</span>';
}
export function objectArt(tool,kind=''){
 return Object.hasOwn(objectSamples,tool)?'<span class="sample objectSample" aria-hidden="true">'+objectSamples[tool]+'</span>':
 '<canvas class="sample" width="140" height="80" aria-hidden="true" data-preview="'+esc(tool)+'" data-symbol="'+esc(kind)+'"></canvas>';
}
export function choice(action,label,art,active=false){
 return '<button type="button" class="previewChoice '+(active?'active':'')+'" data-act="'+esc(action)+'" aria-pressed="'+active+'">'+art+'<span>'+esc(label)+'</span></button>';
}
export function picker(id,entries,makeArt,initial=Object.keys(entries)[0]){
 return '<div class="previewGrid" data-picker="'+id+'" role="group" aria-label="'+(({input:'电路元件',paperTone:'纸张颜色',coverStyle:'封面款式'})[id]||'纸张模板')+'">'+
 Object.entries(entries).map(([k,label])=>'<button type="button" class="previewChoice '+(k===initial?'active':'')+'" data-value="'+k+'" aria-pressed="'+(k===initial)+'">'+makeArt(k)+'<span>'+label+'</span></button>').join('')+
 '</div><input type="hidden" id="'+id+'" value="'+initial+'">';
}
export function wirePicker(id,onChange){
 const input=$('#'+id);
 document.querySelector('[data-picker="'+id+'"]').onclick=e=>{
  const b=e.target.closest('[data-value]');if(!b)return;
  input.value=b.dataset.value;
  for(const choice of b.parentElement.querySelectorAll('button')){
   const active=choice===b;choice.classList.toggle('active',active);choice.setAttribute('aria-pressed',active);
  }
  onChange?.(input.value);
 }
}
export function paperPicker(id){
 return picker(id,Object.fromEntries(Object.entries(papers).filter(([k])=>k!=='pdf')),k=>paperArt(k))+
 '<input hidden type="file" id="template" aria-label="选择模板图片" accept="image/png,image/jpeg,image/webp"><img hidden class="templateSample" id="templateSample" alt="所选模板预览">';
}
export function wirePaper(id){
 const file=$('#template'),preview=$('#templateSample');
 wirePicker(id,k=>{file.hidden=k!=='custom';preview.hidden=file.hidden||!preview.getAttribute('src')});
 wireImageFile(file,preview);
}

// Preview and save share the same decoded file. Neither a stale FileReader nor
// a file extension alone should decide which bytes end up in the notebook.
const imageLoads=new WeakMap();
async function decodeFile(file,maxMB){
 if(file.size>maxMB*1024*1024)throw Error('封面图片请小于 '+maxMB+' MB');
 const src=await fileURL(file,'图片无法读取，请重新选择');
 if(!/^data:image\/(png|jpeg|webp);base64,/i.test(src))throw Error('请选择 PNG、JPEG 或 WebP 图片');
 const image=new Image();
 image.src=src;
 try{await image.decode()}catch{throw Error('无法显示这张图片，请重新选择')}
 return src;
}
export function wireImageFile(input,preview,maxMB=Infinity){
 input.onchange=async()=>{
  imageLoads.delete(input);
  preview.hidden=true;preview.removeAttribute('src');
  const file=input.files[0];if(!file)return;
  const ready=decodeFile(file,maxMB);
  imageLoads.set(input,{file,ready});
  const current=()=>imageLoads.get(input)?.ready===ready&&input.isConnected;
  try{
   const src=await ready;
   if(!current())return;
   preview.src=src;preview.hidden=input.hidden;
  }catch(err){
   if(!current())return;
   input.value='';imageLoads.delete(input);
   if(input.closest('#dialog[open]:not([data-motion-state=closing])'))toast(err.message);
  }
 };
}
export function selectedImage(input){
 const job=imageLoads.get(input);
 if(!job||job.file!==input.files[0])throw Error('请重新选择图片');
 return job.ready;
}
export function drawPreviews(root=document){
 for(const c of root.querySelectorAll('canvas[data-preview]')){
  const tool=c.dataset.preview,ctx=c.getContext('2d');
  ctx.clearRect(0,0,c.width,c.height);
  const base={tool,color:'#416c96',w:3,x:70,y:40};
  if(tool==='graph'){ctx.save();ctx.translate(70,40);ctx.scale(.48,.43);stroke(ctx,{...base,x:0,y:0,expr:'sin(x)*2'});ctx.restore();continue}
  if(tool==='circuit'){ctx.save();ctx.translate(70,40);const [w,h]=circuitBounds(c.dataset.symbol),scale=Math.min(61/w,37/h);ctx.scale(scale,scale);stroke(ctx,{...base,x:0,y:0,kind:c.dataset.symbol});ctx.restore();continue}
  let points=[[20,58],[119,19]];
  if(Object.hasOwn(drafting,tool))points=tool==='ruler'?[[23,30],[116,30]]:tool==='triangle'?[[42,53],[105,32]]:[[70,41],[101,41]];
  else if(tool==='wireLink')points=[[20,23],[119,61]];
  else if(Object.hasOwn(shapeTools,tool))points=[[21,40],[120,40]];
  else if(Object.hasOwn(shapes,tool))points=[[23,14],[117,66]];
  else if(!Object.hasOwn(shapes,tool))points=Array.from({length:26},(_,i)=>[15+4.2*i,50-12*Math.sin(i/5)-i/2,.15+.75*Math.sin(i/8)**2]);
  stroke(ctx,{...base,points,w:tool==='marker'?18:tool==='brush'?8:4});
 }
}

export const paperTones={white:['白色','#ffffff'],cream:['米黄','#fff5dc'],blue:['淡蓝','#edf6ff'],green:['浅绿','#eff7e9'],gray:['浅灰','#eef0f5']};
export function sheetOptions(current=null){
 return '<div class="sheetOptions"><label for="paperSize">纸张大小</label><select id="paperSize">'+(current?'<option value="same">与当前页相同 ('+Math.round(current.w)+' × '+Math.round(current.h)+')</option>':'')+'<option value="a4">A4 纵向</option><option value="a4land">A4 横向</option><option value="a5">A5 纵向</option><option value="letter">Letter</option><option value="custom">自定义尺寸</option></select><div hidden id="sizeCustom"><label>宽（毫米）<input id="sizeW" type="number" min="40" max="1500" value="210"></label><label>高（毫米）<input id="sizeH" type="number" min="40" max="1500" value="297"></label></div><label>纸张颜色</label>'+picker('paperTone',Object.fromEntries(Object.entries(paperTones).map(([k,v])=>[k,v[0]])),k=>'<span class="toneDot" style="--tone:'+paperTones[k][1]+'"></span>',current&&Object.hasOwn(paperTones,current.tone)?current.tone:'white')+'</div>';
}
export function wireSheetOptions(){
 const size=$('#paperSize'),custom=$('#sizeCustom');
 size.onchange=()=>{
  custom.hidden=size.value!=='custom';
  // Hidden but enabled number inputs still participate in native form validation.
  for(const field of custom.querySelectorAll('input')){
   field.disabled=custom.hidden;
   field.required=!custom.hidden;
  }
 };
 size.onchange();
 wirePicker('paperTone',tone=>{
  const picker=$('#dialog').querySelector('[data-picker="paper"],[data-picker="pt"]');
  if(picker)picker.style.setProperty('--paper-preview',paperTones[tone][1]);
 });
 const choice=$('#dialog').querySelector('[data-picker="paperTone"] [aria-pressed="true"]');
 choice?.click();
}
export function applySheetOptions(p,current=null){
 const size=$('#paperSize').value;
 const presets={a4:[595,842],a4land:[842,595],a5:[420,595],letter:[612,792]};
 let dims=presets[size];
 if(size==='same')dims=[current.w,current.h];
 if(size==='custom'){
  const mm=[$('#sizeW').valueAsNumber,$('#sizeH').valueAsNumber];
  if(mm.some(v=>!Number.isFinite(v)||v<40||v>1500))throw Error('请输入 40–1500 毫米的纸张尺寸');
  dims=mm.map(v=>v*72/25.4);
 }
 [p.w,p.h]=dims;p.tone=$('#paperTone').value;
 return p;
}
