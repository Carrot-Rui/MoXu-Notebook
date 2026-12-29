import {inkOutline,inkBounds,isInkTool,traceContour} from './ink-path.js';
import {SpatialIndex} from './spatial-index.js';
import {replayAppearance} from './audio-timeline.js';
import {shapes,drawShape} from './shapes.js';
import {inkLayerKeys,layerShown,strokeLayer} from './layers.js';
import {connectedStroke} from './advanced.js';
import {circuitBounds,drawCircuit} from './circuits.js';
import {drafting,extras,extraSize,drawExtra,drawDraft,graphColors,mapPoint} from './advanced.js';
const images=new Map(),maxImages=64,maxPixels=12*1024*1024;
let pixels=0;
function evict(src){
 const old=images.get(src);
 if(old){images.delete(src);pixels-=old.pixels}
}
function trimImages(){
 while(images.size>maxImages||pixels>maxPixels)evict(images.keys().next().value);
}
export function imageOf(src){
 const hit=images.get(src);
 if(hit){images.delete(src);images.set(src,hit);return hit}
 const i=new Image(),entry={i,pixels:0};
 entry.done=new Promise((ok,no)=>{
  i.onload=()=>{
   i.onload=i.onerror=null;
   if(images.get(src)===entry){
    entry.pixels=i.naturalWidth*i.naturalHeight;pixels+=entry.pixels;trimImages();
   }
   ok(i);
  };
  i.onerror=()=>{
   i.onload=i.onerror=null;
   if(images.get(src)===entry)evict(src);
   no(Error('图片无法解码'));
  };
 });
 // A synchronous paint can start decoding before its caller awaits warm().
 entry.done.catch(()=>{});
 images.set(src,entry);trimImages();i.src=src;
 return entry;
}
// A render owns only its own images until it finishes. Eviction elsewhere must
// not silently drop a template or a stroke from an export already in progress.
export async function warm(p,{tolerant=false}={}){
 const sources=new Set([p.template,...p.strokes.filter(s=>!s.deleted).map(s=>s.src)].filter(Boolean));
 return new Map(await Promise.all([...sources].map(async src=>{
  const entry=imageOf(src);
  try{return [src,await entry.done]}catch(error){if(!tolerant)throw error;return [src,entry.i]}
 })));
}
const decoded=(src,ready)=>ready?.get(src)||imageOf(src).i;
export function bounds(s){
 const [l,t,r,b]=localBounds(s);
 if(!s.matrix)return [l,t,r,b];
 const corners=[[l,t],[r,t],[r,b],[l,b]].map(p=>mapPoint(s.matrix,p));
 return [Math.min(...corners.map(p=>p[0])),Math.min(...corners.map(p=>p[1])),Math.max(...corners.map(p=>p[0])),Math.max(...corners.map(p=>p[1]))];
}
function localBounds(s){
 if(Object.hasOwn(extras,s.tool)){const [w,h]=extraSize(s);return [s.x,s.y,s.x+w,s.y+h]}
 if(Object.hasOwn(drafting,s.tool)&&s.points?.length){const [x,y]=s.points[0],b=s.points.at(-1),r=Math.hypot(b[0]-x,b[1]-y)+14;return [x-r,y-r,x+r,y+r]}
 if(['arrow','doubleArrow','waveLine'].includes(s.tool)&&s.points?.length){const [a,b]=[s.points[0],s.points.at(-1)],pad=Math.min(19,Math.hypot(b[0]-a[0],b[1]-a[1])*.28)+(s.w||2)/2;return [Math.min(a[0],b[0])-pad,Math.min(a[1],b[1])-pad,Math.max(a[0],b[0])+pad,Math.max(a[1],b[1])+pad]}
 if(s.points?.length){
  if(isInkTool(s.tool))return inkBounds(s);
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
  for(const [x,y] of s.points){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
  const pad=(s.w||2)/2;return [l-pad,t-pad,r+pad,b+pad];
 }
 const x=s.x||0,y=s.y||0;if(s.tool==='graph')return [x-106,y-81,x+106,y+81];if(s.tool==='circuit'){let [w,h]=circuitBounds(s.kind,s);if((s.angle||0)%180)[w,h]=[h,w];return [x-w,y-h,x+w,y+h]}if(s.src)return [x,y,x+s.width,y+s.height];return [x,y-(s.fontSize||22),x+Array.from(s.text||' ').length*(s.fontSize||22)*.8,y+(s.fontSize||22)*.25]
}
export function shift(s,dx,dy){
 const matrix=[...(s.matrix||[1,0,0,1,0,0])];
 matrix[4]+=dx;matrix[5]+=dy;
 return {...s,matrix};
}
export function plot(fn){const ops={sin:Math.sin,cos:Math.cos,tan:Math.tan,exp:Math.exp,ln:Math.log,log:Math.log10,sqrt:Math.sqrt,abs:Math.abs,step:x=>x>=0?1:0,pulse:x=>Math.abs(x)<=.5?1:0,impulse:x=>Math.max(0,1-20*Math.abs(x)),sinc:x=>x===0?1:Math.sin(Math.PI*x)/(Math.PI*x)};
 if(/[\d.]\s+[\d.]/.test(fn))throw Error('数字之间需要运算符');
 const raw=fn.toLowerCase().replace(/\s/g,'').replace(/π/g,'pi').replace(/×/g,'*').replace(/÷/g,'/').replace(/²/g,'^2').replace(/−/g,'-');
 const words=raw.match(/(?:\d+\.?\d*|\.\d+)|[a-z]+|[()+\-*/^]/g)||[];
 if(words.some((word,i)=>i&&/^[.\d]/.test(word)&&/^[.\d]/.test(words[i-1])))throw Error('小数格式无效');
 if(words.join('')!==raw||!raw||raw.length>200)throw Error('请输入有效的函数表达式');
 let i=0;
 function atom(){const t=words[i++];if(t==='+')return expr(3);if(t==='-'){const a=expr(3);return x=>-a(x)}
 if(t==='x')return x=>x;if(t==='pi')return ()=>Math.PI;if(t==='e')return ()=>Math.E;
 if(t==='('||Object.hasOwn(ops,t)){if(t!=='('&&words[i++]!=='(')throw Error('函数名后需要括号');const a=expr(0);if(words[i++]!==')')throw Error('括号不匹配');return t==='('?a:x=>ops[t](a(x))}
 if(t&&/^[.\d]/.test(t))return ()=>Number(t);throw Error('表达式需要 x、数字或函数')}
 function expr(min){let a=atom();for(;;){const t=words[i],implicit=t==='('||t&&/^[a-z.\d]/.test(t),op=implicit?'*':t,prec={'+':1,'-':1,'*':2,'/':2,'^':4}[op];if(!prec||prec<min)break;if(!implicit)i++;const b=expr(prec+(op==='^'?0:1)),left=a;a=x=>{const u=left(x),v=b(x);switch(op){case '+':return u+v;case '-':return u-v;case '*':return u*v;case '/':return u/v;default:return u**v}}}return a}
 const evalX=expr(0);if(i!==words.length)throw Error('表达式有多余符号');return evalX
}
const graphCache=new Map();
export function stroke(ctx,s,reveal=false,appearance=null,wetPath=null,ready=null){
 if(s.deleted)return;
 ctx.save();if(s.matrix)ctx.transform(...s.matrix);ctx.strokeStyle=ctx.fillStyle=appearance?.color||s.color||'#26364a';ctx.lineWidth=s.w||2;ctx.lineCap=ctx.lineJoin='round';ctx.globalAlpha=appearance?.alpha??s.alpha??(s.tool==='marker'?.30:s.tool==='pencil'?.68:1);
 ctx.globalCompositeOperation=s.tool==='eraser'?'destination-out':(s.inkTool||s.tool)==='marker'?'multiply':'source-over';
 const pts=s.points||[],a=pts[0],b=pts.at(-1);ctx.beginPath();
 if(Object.hasOwn(extras,s.tool))drawExtra(ctx,s,reveal);
 else if(a&&Object.hasOwn(drafting,s.tool))drawDraft(ctx,s);
 else if(s.src&&s.tool!=='circuit'){
  const im=decoded(s.src,ready);
  if(im.complete&&im.naturalWidth){
   const [l,t,r,b]=s.crop||[0,0,100,100],w=im.naturalWidth/100,h=im.naturalHeight/100;
   ctx.drawImage(im,l*w,t*h,(r-l)*w,(b-t)*h,s.x,s.y,s.width,s.height);
  }
 }
 else if(s.tool==='text'){ctx.font=(s.bold?'bold ':'')+(s.fontSize||22)+'px sans-serif';ctx.fillText(s.text||'',s.x,s.y)}
 else if(s.tool==='graph'){
  ctx.translate(s.x,s.y);ctx.lineWidth=1;ctx.save();ctx.strokeStyle='#a2aebd';ctx.strokeRect(-100,-75,200,150);
  const [left,right,bottom,top]=s.range||[-5,5,-3.75,3.75];
  const ax=-100+200*(0-left)/(right-left),ay=75-150*(0-bottom)/(top-bottom);
  if(ax>=-100&&ax<=100){ctx.moveTo(ax,-75);ctx.lineTo(ax,75)}
  if(ay>=-75&&ay<=75){ctx.moveTo(-100,ay);ctx.lineTo(100,ay)}
  ctx.stroke();
  ctx.fillStyle='#697d92';ctx.font='8px sans-serif';
  for(let i=0;i<=4;i++){
   const x=-100+i*50,y=-75+i*37.5;
   ctx.fillText(Number((left+(right-left)*i/4).toPrecision(3)),Math.min(84,x+2),72);
   if(i<4)ctx.fillText(Number((top-(top-bottom)*i/4).toPrecision(3)),-98,y+9);
  }
  ctx.restore();
  ctx.beginPath();ctx.rect(-100,-75,200,150);ctx.clip();
  const expressions=s.expressions||[s.expr||({sin:'sin(x)',cos:'cos(x)',linear:'x',quad:'x^2/4'})[s.fn]||'x'];
  const curves=[];
  expressions.forEach((fn,index)=>{
   if(!graphCache.has(fn)){try{graphCache.set(fn,plot(fn))}catch{graphCache.set(fn,()=>NaN)}}
   if(graphCache.size>160)graphCache.delete(graphCache.keys().next().value);
   const f=graphCache.get(fn),samples=[];let prev=null;
   ctx.beginPath();ctx.strokeStyle=expressions.length>1?graphColors[index]:s.color||'#26364a';
   const [xmin,xmax,ymin,ymax]=s.range||[-5,5,-3.75,3.75];
   for(let k=-100;k<=100;k++){
    const y=75-150*(f(xmin+(xmax-xmin)*(k+100)/200)-ymin)/(ymax-ymin);
    samples.push(y);
    if(!Number.isFinite(y)||Math.abs(y)>500){prev=null;continue}
    if(prev===null||Math.abs(prev-y)>130)ctx.moveTo(k,y);else ctx.lineTo(k,y);prev=y;
   }
   ctx.lineWidth=2;ctx.setLineDash(index%2?[5,3]:[]);ctx.stroke();curves.push(samples);
  });
  if(s.marks){
   const dots=[];
   for(const series of curves)for(let i=1;i<200;i++){
    if((series[i]-series[i-1])*(series[i+1]-series[i])<0)dots.push([i-100,series[i]]);
   }
   for(let a=0;a<curves.length;a++)for(let b=a+1;b<curves.length;b++)for(let i=1;i<=200;i++){
    const p=curves[a][i-1]-curves[b][i-1],q=curves[a][i]-curves[b][i];
    if(p*q<0&&Math.abs(p-q)<65)dots.push([i-100-Math.abs(q)/(Math.abs(p)+Math.abs(q)),(curves[a][i]+curves[b][i])/2]);
   }
   ctx.fillStyle='#bc7552';for(const [x,y] of dots.slice(0,50))if(Number.isFinite(y)&&Math.abs(y)<75){ctx.beginPath();ctx.arc(x,y,2.5,0,7);ctx.fill()}
  }
 }else if(s.tool==='circuit'){
  ctx.translate(s.x,s.y);ctx.rotate((s.angle||0)*Math.PI/180);
  if(s.src){
   const img=decoded(s.src,ready);
   if(img.complete&&img.naturalWidth)ctx.drawImage(img,-s.width/2,-s.height/2,s.width,s.height);
   ctx.font='12px sans-serif';ctx.textAlign='center';ctx.textBaseline='top';
   ctx.fillText(s.name,0,s.height/2+4,360);
  }else drawCircuit(ctx,s.kind);
 }else if(a){if(Object.hasOwn(shapes,s.tool))drawShape(ctx,s.tool,a,b,s.fill);
  else if(s.tool==='wireLink'){ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke()}
  else if(wetPath)ctx.fill(wetPath);
  else if(isInkTool(s.tool)){
   const {vertices,path}=inkOutline(s);
   if(ctx.fillContour)ctx.fillContour(vertices);
   else if(path)ctx.fill(path);
   else {traceContour(ctx,vertices);ctx.fill()}
  }
  else if(pts.length===1){ctx.arc(a[0],a[1],ctx.lineWidth/2,0,7);ctx.fill()}
  else{ctx.moveTo(a[0],a[1]);for(const pt of pts)ctx.lineTo(pt[0],pt[1]);ctx.stroke()}
 }
 ctx.restore()
}
const pageIndices=new WeakMap();
function addToIndex(record,s,order){
 const connected=connectedStroke(s,record.objects);
 record.grid.insert(s,bounds(connected),order);
 if(s.eraseLayers)record.scopedErasers.add(s);
 for(const link of s.links||[]){
  if(!link)continue;
  let related=record.wires.get(link.id);
  if(!related)record.wires.set(link.id,related=new Set());
  related.add(s);
 }
}
function buildIndex(data){
 const record={data,grid:new SpatialIndex(),objects:new Map(),wires:new Map(),scopedErasers:new Set()};
 for(const s of data)if(!s.deleted&&s.objectId)record.objects.set(s.objectId,s);
 data.forEach((s,i)=>{if(!s.deleted)addToIndex(record,s,i)});
 return record;
}
function pageIndex(page,data){
 if(data!==page.strokes)return buildIndex(data);
 let record=pageIndices.get(page);
 if(!record||record.data!==data){record=buildIndex(data);pageIndices.set(page,record)}
 return record;
}
export function queryPageInk(page,rect){
 return pageIndex(page,page.strokes).grid.query(rect);
}
// A grid entry keeps its drawing order across neighboring removals. Resolve the
// actual splice position without scanning thousands of offscreen strokes.
export function indexOfPageStroke(page,stroke){
 const rows=page.strokes,entries=pageIndex(page,rows).grid.entries;
 const rank=entries.get(stroke)?.order;
 if(rank===undefined)return -1;
 if(rows[rank]===stroke)return rank;
 let low=0,high=rows.length-1;
 while(low<=high){
  const mid=low+Math.floor((high-low)/2),row=rows[mid];
  if(row===stroke)return mid;
  const order=entries.get(row)?.order;
  if(order===undefined||order===rank)return rows.indexOf(stroke);
  if(order<rank)low=mid+1;else high=mid-1;
 }
 return -1;
}
// Call after a command is applied. Ordinary appends and erases touch only changed entries.
export function updatePageIndex(page,previous,next,changes){
 const record=pageIndices.get(page);
 if(!record||record.data!==previous||!changes){pageIndices.delete(page);return}
 record.data=next;
 const changedObjects=new Set(),orders=new Map();
 const {added=[],removed=[],updated=[]}=changes;
 for(const {before,after} of updated)orders.set(after,record.grid.entries.get(before)?.order);
 for(const s of [...removed.map(e=>e.stroke),...updated.map(e=>e.before)]){
  record.grid.remove(s);record.scopedErasers.delete(s);
  if(s.objectId){changedObjects.add(s.objectId);record.objects.delete(s.objectId)}
  for(const link of s.links||[])if(link)record.wires.get(link.id)?.delete(s);
 }
 const inserts=[...added,...updated.map(e=>({stroke:e.after,index:e.index}))];
 for(const {stroke:s} of inserts)if(!s.deleted&&s.objectId){record.objects.set(s.objectId,s);changedObjects.add(s.objectId)}
 let mustRenumber=false;
 for(const {stroke:s,index} of inserts){
  if(s.deleted)continue;
  let order=orders.get(s);
  if(order==null){
   // The common append path never renumbers existing entries.
   const before=record.grid.entries.get(next[index-1])?.order,after=record.grid.entries.get(next[index+1])?.order;
   order=before==null?(after==null?index:after-1):(after==null?before+1:(before+after)/2);
   if(index<next.length-1&&(after==null||order===before||order===after))mustRenumber=true;
  }
  addToIndex(record,s,order);
 }
 if(mustRenumber)next.forEach((s,i)=>{const e=record.grid.entries.get(s);if(e)e.order=i});
 for(const id of changedObjects)for(const wire of record.wires.get(id)||[]){
  const order=record.grid.entries.get(wire)?.order;
  if(order!=null)record.grid.insert(wire,bounds(connectedStroke(wire,record.objects)),order);
 }
}
const layerSurfaces=new WeakMap();
export function drawPageInk(ctx,page,data=page.strokes,revealed=null,inProgress=null,viewRect=null,playhead=null,excluded=null,ready=null){
 const record=pageIndex(page,data);
 let entries=viewRect?record.grid.query(viewRect):data;
 if(inProgress)entries=[...entries,inProgress];
 const keys=inkLayerKeys(page),hidden=keys.filter(key=>!layerShown(page,key));
 const draw=(target,s)=>{
  if(s.deleted||excluded?.has(s))return;
  stroke(target,connectedStroke(s,record.objects),revealed?.has(s),playhead?replayAppearance(s,playhead):null,null,ready);
 };
 if(!page.layerOrder?.length&&!page.customLayers?.length&&!record.scopedErasers.size&&!inProgress?.eraseLayers){
  for(const s of entries)if(s.tool==='eraser'||!hidden.includes(strokeLayer(s)))draw(ctx,s);
  return;
 }
 let scratch=layerSurfaces.get(ctx.canvas);
 if(!scratch){scratch=document.createElement('canvas');layerSurfaces.set(ctx.canvas,scratch)}
 const {width,height}=ctx.canvas;
 if(scratch.width!==width||scratch.height!==height){scratch.width=width;scratch.height=height}
 const layer=scratch.getContext('2d'),world=ctx.getTransform();
 ctx.save();ctx.setTransform(1,0,0,1,0,0);
 for(const key of keys){
  if(hidden.includes(key))continue;
  layer.setTransform(1,0,0,1,0,0);layer.clearRect(0,0,width,height);layer.setTransform(world);
  for(const s of entries)if(s.tool==='eraser'?(!s.eraseLayers||s.eraseLayers.includes(key)):strokeLayer(s)===key)draw(layer,s);
  ctx.drawImage(scratch,0,0);
 }
 ctx.restore();
}
export function drawWarmedInk(ctx,p,ready){drawPageInk(ctx,p,p.strokes,null,null,null,null,null,ready)}
export function paperBg(ctx,p,b,ready=null){
 const [l,t,r,d]=b;ctx.save();ctx.fillStyle=/^#[a-f0-9]{6}$/i.test(p.color||'')?p.color:({cream:'#fff5dc',blue:'#edf6ff',green:'#eff7e9',gray:'#eef0f5'})[p.tone]||'#fff';ctx.fillRect(l,t,r-l,d-t);
 if(p.template){const im=decoded(p.template,ready);if(im.complete&&im.naturalWidth)ctx.drawImage(im,0,0,p.w-(p.paperMargin||0),p.h)}
 const grid=p.type==='grid',dot=p.type==='dot'||p.type==='infinite';
 const step=20*Math.max(1,Math.ceil(Math.max(r-l,d-t)/12000));
 ctx.lineWidth=.65;ctx.strokeStyle=ctx.fillStyle='#cfdae4';ctx.beginPath();
 if(grid||p.type==='line')for(let y=Math.ceil(t/step)*step;y<d;y+=step){ctx.moveTo(l,y);ctx.lineTo(r,y)}
 if(grid)for(let x=Math.ceil(l/step)*step;x<r;x+=step){ctx.moveTo(x,t);ctx.lineTo(x,d)}
 if(dot)for(let y=Math.ceil(t/step)*step;y<d;y+=step)for(let x=Math.ceil(l/step)*step;x<r;x+=step)ctx.fillRect(x,y,1.2,1.2);
 ctx.stroke();ctx.restore()
}
export async function formulaImage(tex,color){
 const host=document.createElement('div');Object.assign(host.style,{position:'fixed',left:'-10000px',top:'0',fontSize:'23px',color,whiteSpace:'nowrap',background:'transparent',width:'max-content'});document.body.append(host);
 try{window.katex.render(tex,host,{output:'html',throwOnError:true,trust:false});host.getBoundingClientRect();await document.fonts.ready;
  const box=host.getBoundingClientRect(),w=Math.ceil(box.width)+8,h=Math.ceil(box.height)+8;if(w>3500||h>900)throw Error('公式太长，请分段插入');
  const c=document.createElement('canvas');c.width=w*2;c.height=h*2;const ctx=c.getContext('2d');ctx.scale(2,2);ctx.translate(4-box.x,4-box.y);ctx.fillStyle=color;
  const walker=document.createTreeWalker(host,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
  for(let n=walker.nextNode();n;n=walker.nextNode()){
   if(n.nodeType===1){if(n.namespaceURI==='http://www.w3.org/2000/svg')continue;
    const css=getComputedStyle(n),r=n.getBoundingClientRect();for(const edge of ['Top','Bottom']){let thick=parseFloat(css['border'+edge+'Width']);if(thick&&css['border'+edge+'Style']!=='none')ctx.fillRect(r.x,edge==='Top'?r.y:r.bottom-thick,r.width,thick)}
    if(n.tagName.toLowerCase()==='svg')continue
   }else if(n.textContent.trim()&&!n.parentElement.closest('svg')){
    const r=document.createRange();r.selectNodeContents(n);const b=r.getBoundingClientRect(),css=getComputedStyle(n.parentElement);ctx.font=css.fontStyle+' '+css.fontWeight+' '+css.fontSize+' '+css.fontFamily;const m=ctx.measureText(n.textContent),as=m.fontBoundingBoxAscent??parseFloat(css.fontSize)*.8,de=m.fontBoundingBoxDescent??parseFloat(css.fontSize)*.2;ctx.fillText(n.textContent,b.x,b.y+(b.height-as-de)/2+as)
   }
  }
  for(const svg of host.querySelectorAll('svg')){const r=svg.getBoundingClientRect(),v=svg.cloneNode(true);v.setAttribute('xmlns','http://www.w3.org/2000/svg');v.setAttribute('width',r.width);v.setAttribute('height',r.height);v.setAttribute('fill',color);const im=new Image();im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(v));await im.decode();ctx.drawImage(im,r.x,r.y,r.width,r.height)}
  return {src:c.toDataURL('image/png'),width:w,height:h};
 }finally{host.remove()}
}
