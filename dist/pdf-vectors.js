import {bounds,paperBg,stroke,warm} from './draw.js';
import {traceContour} from './ink-path.js';
import {connectedStroke,mapPoint} from './advanced.js';
import {inkLayerKeys,layerShown,strokeLayer} from './layers.js';

export function pdfPageBox(p){
 const live=p.strokes.filter(s=>!s.deleted);
 if(p.type!=='infinite'||!live.length)return [0,0,p.w,p.h];
 const b=live.map(bounds).reduce(([x,y,r,t],q)=>[Math.min(x,q[0]),Math.min(y,q[1]),Math.max(r,q[2]),Math.max(t,q[3])]);
 return [b[0]-25,b[1]-25,Math.max(b[0]+75,b[2]+25),Math.max(b[1]+75,b[3]+25)];
}
const tao=2*Math.PI;
const roundCoord=v=>Math.round(v*100)/100;
function color(value){
 const s=(typeof value==='string'?value:'#26364a').replace(/^#/,'');
 const hex=s.length===3?[...s].map(c=>c+c).join(''):s;
 if(!/^[a-f\d]{6}([a-f\d]{2})?$/i.test(hex))return [0,0,0,1];
 const bits=hex.match(/../g).map(c=>parseInt(c,16)/255);
 return [bits[0],bits[1],bits[2],bits[3]??1];
}

export class PdfDrawing {
 constructor(lib,pdf,page,font,fonts,images){
  this.lib=lib;this.pdf=pdf;this.page=page;this.fontKeys=font;this.fonts=fonts;this.images=images;
  this.ops=[];this.states=new Map();this.path=[];this.current=null;this.start=null;this.stack=[];
  this.style={strokeStyle:'#000',fillStyle:'#000',lineWidth:1,lineCap:'butt',lineJoin:'miter',globalAlpha:1,globalCompositeOperation:'source-over',font:'10px sans-serif',textAlign:'start',textBaseline:'alphabetic',dash:[]};
 }
 save(){this.stack.push({...this.style});this.ops.push(this.lib.pushGraphicsState())}
 restore(){this.style=this.stack.pop();this.ops.push(this.lib.popGraphicsState())}
 transform(...v){if(v.every(Number.isFinite))this.ops.push(this.lib.concatTransformationMatrix(...v))}
 translate(x,y){this.transform(1,0,0,1,x,y)}
 rotate(t){this.transform(Math.cos(t),Math.sin(t),-Math.sin(t),Math.cos(t),0,0)}
 scale(x,y){this.transform(x,0,0,y,0,0)}
 setLineDash(v){this.style.dash=v}
 beginPath(){this.path=[];this.current=null;this.start=null}
 moveTo(x,y){if(Number.isFinite(x)&&Number.isFinite(y)){this.path.push(this.lib.moveTo(roundCoord(x),roundCoord(y)));this.start=this.current=[x,y]}}
 lineTo(x,y){
  if(!Number.isFinite(x)||!Number.isFinite(y))return;
  if(!this.current){this.moveTo(x,y);return}
  this.path.push(this.lib.lineTo(roundCoord(x),roundCoord(y)));this.current=[x,y];
 }
 closePath(){if(this.current){this.path.push(this.lib.closePath());this.current=this.start}}
 rect(x,y,w,h){this.moveTo(x,y);this.lineTo(x+w,y);this.lineTo(x+w,y+h);this.lineTo(x,y+h);this.closePath()}
 roundRect(x,y,w,h,r){
  this.moveTo(x+r,y);this.lineTo(x+w-r,y);this.quadraticCurveTo(x+w,y,x+w,y+r);
  this.lineTo(x+w,y+h-r);this.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
  this.lineTo(x+r,y+h);this.quadraticCurveTo(x,y+h,x,y+h-r);
  this.lineTo(x,y+r);this.quadraticCurveTo(x,y,x+r,y);this.closePath();
 }
 bezierCurveTo(x1,y1,x2,y2,x,y){
  if(![x1,y1,x2,y2,x,y].every(Number.isFinite))return;
  if(!this.current)this.moveTo(x1,y1);
  this.path.push(this.lib.appendBezierCurve(...[x1,y1,x2,y2,x,y].map(roundCoord)));this.current=[x,y];
 }
 quadraticCurveTo(x1,y1,x,y){
  const [a,b]=this.current||[x1,y1];
  this.bezierCurveTo(a+(x1-a)*2/3,b+(y1-b)*2/3,x+(x1-x)*2/3,y+(y1-y)*2/3,x,y);
 }
 arc(x,y,r,a,b,ccw=false){this.ellipse(x,y,r,r,0,a,b,ccw)}
 ellipse(x,y,rx,ry,r,a,b,ccw=false){
  const raw=b-a,span=ccw?-(((-raw%tao)+tao)%tao):((raw%tao)+tao)%tao;
  const sweep=(!ccw&&raw>=tao)?tao:(ccw&&raw<=-tao)?-tao:span;
  const num=Math.max(1,Math.ceil(Math.abs(sweep)/(Math.PI/2))),step=sweep/num,cs=Math.cos(r),sn=Math.sin(r);
  const transform=(u,v)=>[x+u*cs-v*sn,y+u*sn+v*cs];
  const pt=t=>transform(rx*Math.cos(t),ry*Math.sin(t));
  this.lineTo(...pt(a));
  for(let i=0;i<num;i++){
   const start=a+step*i,end=start+step,k=4/3*Math.tan(step/4);
   this.bezierCurveTo(...transform(rx*(Math.cos(start)-k*Math.sin(start)),ry*(Math.sin(start)+k*Math.cos(start))),...transform(rx*(Math.cos(end)+k*Math.sin(end)),ry*(Math.sin(end)-k*Math.cos(end))),...pt(end));
  }
 }
 opacity(alpha,blendMode='normal'){
  const opacity=Math.max(0,Math.min(1,alpha)).toFixed(3);
  const mode=blendMode==='multiply'?'Multiply':'Normal',key=opacity+'/'+mode;
  if(!this.states.has(key)){
   const ref=this.pdf.context.register(this.pdf.context.obj({
    Type:'ExtGState',ca:Number(opacity),CA:Number(opacity),BM:this.lib.PDFName.of(mode)
   }));
   this.states.set(key,this.page.node.newExtGState('InkStyle',ref));
  }
  return this.lib.setGraphicsState(this.states.get(key));
 }
 fillContour(vertices){
  this.beginPath();traceContour(this,vertices);this.fill();
 }
 paint(path,isStroke){
  if(!path.length)return;
  const p=this.lib,[r,g,b,a]=color(isStroke?this.strokeStyle:this.fillStyle);
  this.ops.push(this.opacity(a*this.globalAlpha,this.globalCompositeOperation));
  if(isStroke){
   this.ops.push(p.setStrokingRgbColor(r,g,b),p.setLineWidth(this.lineWidth),p.setLineCap(({butt:0,round:1,square:2})[this.lineCap]),p.setLineJoin(({miter:0,round:1,bevel:2})[this.lineJoin]),p.setDashPattern(this.style.dash,0));
  }else this.ops.push(p.setFillingRgbColor(r,g,b));
  for(const op of path)this.ops.push(op);
  this.ops.push(isStroke?p.stroke():p.fill());
 }
 stroke(){this.paint(this.path,true)}
 fill(){this.paint(this.path,false)}
 box(x,y,w,h,isStroke){if([x,y,w,h].every(Number.isFinite))this.paint([this.lib.rectangle(x,y,w,h)],isStroke)}
 fillRect(...v){this.box(...v,false)}
 strokeRect(...v){this.box(...v,true)}
 clip(evenOdd=false){this.ops.push(...this.path,evenOdd?this.lib.clipEvenOdd():this.lib.clip(),this.lib.endPath())}
 image(source,sx,sy,sw,sh,x,y,w,h,alpha=this.globalAlpha){
  if(![sx,sy,sw,sh,x,y,w,h].every(Number.isFinite)||Math.min(sw,sh,w,h)<=0)return;
  this.ops.push(async()=>{
   const full=sx===0&&sy===0&&sw===source.naturalWidth&&sh===source.naturalHeight;
   const key=full&&source.src?.startsWith('data:')?source.src:null;
   let asset=key?this.images.get(key):null;
   if(!asset){
    if(key?.startsWith('data:image/jpeg'))asset=await this.pdf.embedJpg(key);
    else if(key?.startsWith('data:image/png'))asset=await this.pdf.embedPng(key);
    else{
     const bitmap=document.createElement('canvas'),factor=Math.min(1,3600/Math.max(sw,sh));
     bitmap.width=Math.max(1,Math.round(sw*factor));bitmap.height=Math.max(1,Math.round(sh*factor));
     bitmap.getContext('2d').drawImage(source,sx,sy,sw,sh,0,0,bitmap.width,bitmap.height);
     asset=await this.pdf.embedPng(bitmap.toDataURL('image/png'));
    }
    if(key)this.images.set(key,asset);
   }
   const p=this.lib,name=this.page.node.newXObject('InkImage',asset.ref);
   return [p.pushGraphicsState(),this.opacity(alpha),p.concatTransformationMatrix(w,0,0,-h,x,y+h),p.drawObject(name),p.popGraphicsState()];
  });
 }
 drawImage(img,...v){
  if(v.length===4)this.image(img,0,0,img.naturalWidth,img.naturalHeight,...v);
  else this.image(img,...v);
 }
 get textSize(){return Number(this.font.match(/([\d.]+)px/)?.[1])||10}
 get textFont(){return this.font.startsWith('bold')?this.fonts.bold:this.font.includes('monospace')?this.fonts.mono:this.fonts.regular}
 measureText(text){
  try{return {width:this.textFont.widthOfTextAtSize(String(text),this.textSize)}}
  catch{const ctx=document.createElement('canvas').getContext('2d');ctx.font=this.font;return ctx.measureText(String(text))}
 }
 fillText(text,x,y,maxWidth=Infinity){
  text=String(text);if(!text||!Number.isFinite(x)||!Number.isFinite(y))return;
  const p=this.lib,size=this.textSize,font=this.textFont,width=this.measureText(text).width;
  const w=Math.min(width,maxWidth);if(w<=0)return;
  const left=this.textAlign==='center'?x-w/2:this.textAlign==='right'?x-w:x;
  const yBase=y+({top:.82,middle:.34,bottom:-.17})[this.textBaseline]*size||y;
  const [r,g,b,a]=color(this.fillStyle);
  let encoded;
  try{encoded=font.encodeText(text)}catch{
   const img=document.createElement('canvas'),ratio=3;
   img.width=Math.max(1,Math.ceil((w+4)*ratio));img.height=Math.ceil((size*1.9+4)*ratio);
   const ctx=img.getContext('2d');ctx.scale(ratio,ratio);ctx.font=this.font;ctx.fillStyle=this.fillStyle;ctx.textBaseline='alphabetic';
   ctx.fillText(text,2,size*1.25,w);
   this.image(img,0,0,img.width,img.height,left-2,yBase-size*1.25,img.width/ratio,img.height/ratio);
   return;
  }
  this.ops.push(p.pushGraphicsState(),this.opacity(a*this.globalAlpha),p.setFillingRgbColor(r,g,b),p.beginText(),p.setFontAndSize(this.fontKeys.get(font),size),p.setTextMatrix(w/width,0,0,-1,left,yBase),p.showText(encoded),p.endText(),p.popGraphicsState());
 }
 async flush(){
  const batch=[];
  for(const op of this.ops){if(typeof op==='function')batch.push(...await op());else batch.push(op);if(batch.length>=1500)this.page.pushOperators(...batch.splice(0))}
  if(batch.length)this.page.pushOperators(...batch);
 }
}
for(const key of ['fillStyle','strokeStyle','lineWidth','lineCap','lineJoin','globalAlpha','globalCompositeOperation','font','textAlign','textBaseline']){
 Object.defineProperty(PdfDrawing.prototype,key,{get(){return this.style[key]},set(v){this.style[key]=v}});
}

function eraseClip(ctx,s,box){
 const points=(s.points||[]).map(p=>mapPoint(s.matrix,p));
 const r=(s.w||2)/2*(s.matrix?Math.hypot(s.matrix[0],s.matrix[1]):1),[l,t,right,b]=box;
 for(let i=points.length===1?0:1;i<points.length;i++){
  const [x,y]=points[i?i-1:0],[u,v]=points[i],theta=Math.atan2(v-y,u-x);
  ctx.beginPath();ctx.rect(l-1,t-1,right-l+2,b-t+2);
  ctx.moveTo(x+r*Math.cos(theta+Math.PI/2),y+r*Math.sin(theta+Math.PI/2));
  ctx.arc(x,y,r,theta+Math.PI/2,theta+3*Math.PI/2);
  ctx.arc(u,v,r,theta-Math.PI/2,theta+Math.PI/2);
  ctx.closePath();ctx.clip(true);
 }
}
const overlaps=(a,b)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];

export async function drawVectorPage(lib,pdf,page,fonts,images,p,box,matrix,original){
 const ready=await warm(p);
 const fontKeys=new Map(Object.values(fonts).map(font=>[font,page.node.newFontDictionary('InkFont',font.ref)]));
 const ctx=new PdfDrawing(lib,pdf,page,fontKeys,fonts,images);
 const [l,t,r,b]=box;
 ctx.save();ctx.transform(...matrix);ctx.beginPath();ctx.rect(l,t,r-l,b-t);ctx.clip();
 if(!original)paperBg(ctx,p,box,ready);
 const data=p.strokes.filter(s=>!s.deleted),linked=new Map(data.filter(s=>s.objectId).map(s=>[s.objectId,s]));
 const erasers=data.flatMap((s,i)=>s.tool==='eraser'?[{s,i,box:bounds(s)}]:[]);
 const visible=data.flatMap((s,i)=>s.tool!=='eraser'&&layerShown(p,strokeLayer(s))?[{s:connectedStroke(s,linked),i,key:strokeLayer(s)}]:[]);
 if(p.layerOrder?.length||p.customLayers?.length||erasers.some(e=>e.s.eraseLayers)){const keys=inkLayerKeys(p);visible.sort((a,b)=>keys.indexOf(a.key)-keys.indexOf(b.key)||a.i-b.i)}
 for(const {s,i,key} of visible){
  const relevant=erasers.filter(e=>e.i>i&&(!e.s.eraseLayers||e.s.eraseLayers.includes(key))&&overlaps(e.box,bounds(s)));
  if(relevant.length){ctx.save();for(const e of relevant)eraseClip(ctx,e.s,box)}
  stroke(ctx,s,false,null,null,ready);
  if(relevant.length)ctx.restore();
 }
 ctx.restore();await ctx.flush();
}
