import {traceContour} from './ink-path.js';
import {inkLayerKeys,layerShown,strokeLayer} from './layers.js';

export const penPriorityMs=3000;
export function setPenOnlyPreference(prefs,enabled){
 const changed=prefs.penOnly!==enabled||prefs.finger===enabled||!prefs.penInputConfigured;
 prefs.penOnly=enabled;prefs.finger=!enabled;prefs.penInputConfigured=true;
 return changed;
}
export function detectPen(prefs){
 return !prefs.penInputConfigured&&setPenOnlyPreference(prefs,true);
}
export const palmContact=e=>e.pointerType==='touch'&&(e.width>20||e.height>20);
export function fingerNavigates(prefs,now,priorityUntil){
 return !!prefs.penOnly||!prefs.finger||now<priorityUntil;
}
// The touch target is the painted rectangle, even when a lasso has rotated or scaled it.
export function maskAt(page,point,candidates){
 let best=null,rank=-1;
 const layers=page.layerOrder?.length||page.customLayers?.length?inkLayerKeys(page):null;
 for(const mask of candidates){
  if(mask.deleted||mask.tool!=='mask')continue;
  const layer=strokeLayer(mask);if(!layerShown(page,layer))continue;
  let [x,y]=point;
  if(mask.matrix){
   const [a,b,c,d,e,f]=mask.matrix,det=a*d-b*c;
   if(Math.abs(det)<1e-10)continue;
   const u=x-e,v=y-f;x=(d*u-c*v)/det;y=(a*v-b*u)/det;
  }
  if(x<mask.x||x>mask.x+(mask.width||125)||y<mask.y||y>mask.y+(mask.height||45))continue;
  const z=layers?layers.indexOf(layer):0;
  if(z>=rank){rank=z;best=mask}
 }
 return best;
}

// All persisted timestamps are relative to the same pointerdown event.
export function realEvents(e){
 let samples;
 try{samples=e.getCoalescedEvents?.()}catch{}
 if(!samples?.length)return [e];
 const last=samples.at(-1);
 const same=last.timeStamp===e.timeStamp&&last.clientX===e.clientX&&last.clientY===e.clientY
  &&last.pressure===e.pressure&&last.tiltX===e.tiltX&&last.tiltY===e.tiltY;
 return same?samples:[...samples,e];
}
export function samplePoint(previous,p,eventTime,startTime,stylus){
 const raw=Number.isFinite(p[2])?Math.max(0,Math.min(1,p[2])):.5;
 const t=Math.min(1,raw/.03),pressure=raw*t*t*(3-2*t);
 const out=[p[0],p[1],previous?previous[2]+.35*(pressure-previous[2]):pressure,
  Math.max(previous?.[3]||0,Number.isFinite(eventTime-startTime)?eventTime-startTime:0)];
 if(stylus?.pointerType==='pen'){
  const tilt=v=>Number.isFinite(v)?Math.max(-90,Math.min(90,v)):0;
  out.push(tilt(stylus.tiltX),tilt(stylus.tiltY));
 }
 return out;
}
export function predictedPoints(e,points,startTime,convert,scale=1){
 const last=points.at(-1);if(!last||points.length<2)return [];
 let events;try{events=e.getPredictedEvents?.()}catch{}
 let previous=last;const out=[];
 for(const ev of events||[]){
  const time=ev.timeStamp-startTime;
  if(time<=previous[3]||time>last[3]+32)continue;
  const p=samplePoint(previous,convert(ev),ev.timeStamp,startTime,ev);
  if(Math.hypot(p[0]-last[0],p[1]-last[1])*scale>48)break;
  out.push(p);previous=p;if(out.length===3)break;
 }
 if(out.length)return out;
 const prev=points.at(-2),older=points.at(-3),dt=last[3]-prev[3];
 if(dt<.3||dt>60)return [];
 let vx=(last[0]-prev[0])/dt,vy=(last[1]-prev[1])/dt;
 if(older){
  const oldDt=prev[3]-older[3];
  if(oldDt>.3&&oldDt<50){
   const ux=(prev[0]-older[0])/oldDt,uy=(prev[1]-older[1])/oldDt;
   if(ux*vx+uy*vy<=0)return [];
   vx=vx*.75+ux*.25;vy=vy*.75+uy*.25;
  }
 }
 const speed=Math.hypot(vx,vy)*scale;if(speed<.03)return [];
 const limit=Math.min(1,24/(speed*12));
 return [6,12].map(dt=>[last[0]+vx*dt*limit,last[1]+vy*dt*limit,last[2],last[3]+dt,...last.slice(4)]);
}

function pixelRegion(bounds,unit,dx,dy,ww,hh,pad){
 const [l,t,r,b]=bounds;
 const x=Math.max(0,Math.min(ww,Math.floor(dx+unit*l-pad)));
 const y=Math.max(0,Math.min(hh,Math.floor(dy+unit*t-pad)));
 return [x,y,Math.max(0,Math.min(ww,Math.ceil(dx+unit*r+pad))-x),
  Math.max(0,Math.min(hh,Math.ceil(dy+unit*b+pad))-y)];
}
// A single opaque backing bitmap holds only confirmed ink. Opacity is applied
// by the compositor once to the visible wet layer, even where the pen doubles back.
export class WetSurface{
 constructor(canvas){
  this.canvas=canvas;this.ctx=canvas.getContext('2d',{alpha:true,desynchronized:true});
 }
 clear(){
  if(this.extent){
   for(const ctx of [this.ctx,this.bufferCtx])if(ctx){
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(...this.extent);
   }
  }
  this.extent=null;this.previous=null;
 }
 paintInk(contour,change,view){
  const {unit,dx,dy,dpr,clip}=view,{width,height}=this.canvas,prev=this.previous;
  const same=prev?.owner===contour&&prev.unit===unit&&prev.dx===dx&&prev.dy===dy&&prev.width===width&&prev.height===height;
  if(same&&prev.revision===change.revision)return;
  const incremental=same&&prev.revision===change.revision-1;
  if(!incremental)this.clear();
  const damage=incremental?change.damage:contour.bounds;
  if(!damage)return;
  const pad=12*dpr,area=pixelRegion(damage,unit,dx,dy,width,height,pad);
  this.extent=pixelRegion(contour.bounds,unit,dx,dy,width,height,pad);
  this.previous={owner:contour,unit,dx,dy,width,height,revision:change.revision};
  if(!area[2]||!area[3])return;

  const sealed=incremental?change.sealed:contour.sections.query([(-dx-1)/unit,(-dy-1)/unit,(width-dx+1)/unit,(height-dy+1)/unit]);
  const style=contour.stroke,color=style.color||'#26364a';
  const applyTransform=ctx=>{
   ctx.setTransform(unit,0,0,unit,dx,dy);
   if(clip){ctx.beginPath();ctx.rect(0,0,clip.w,clip.h);ctx.clip()}
   ctx.fillStyle=color;
  };
  if(sealed.length){
   if(!this.buffer){
    this.buffer=this.canvas.ownerDocument.createElement('canvas');this.bufferCtx=this.buffer.getContext('2d');
   }
   if(this.buffer.width!==width||this.buffer.height!==height){this.buffer.width=width;this.buffer.height=height}
   const ctx=this.bufferCtx;ctx.save();applyTransform(ctx);ctx.beginPath();
   for(const polygon of sealed)traceContour(ctx,polygon);
   ctx.fill();ctx.restore();
  }
  const ctx=this.ctx;
  ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.beginPath();ctx.rect(...area);ctx.clip();
  ctx.clearRect(...area);
  if(this.buffer&&this.buffer.width===width&&this.buffer.height===height)ctx.drawImage(this.buffer,...area,...area);
  applyTransform(ctx);ctx.beginPath();traceContour(ctx,contour.tail);ctx.fill();ctx.restore();
  this.canvas.style.opacity=String(style.alpha??(style.tool==='marker'?.30:style.tool==='pencil'?.68:1));
  this.canvas.style.mixBlendMode=style.tool==='marker'?'multiply':'normal';
 }
 paintShape(owner,bounds,view,render){
  const {unit,dx,dy,dpr,clip}=view;
  this.clear();this.canvas.style.opacity='1';
  this.canvas.style.mixBlendMode=(owner.inkTool||owner.tool)==='marker'?'multiply':'normal';
  const pad=12*dpr;
  this.extent=pixelRegion(bounds,unit,dx,dy,this.canvas.width,this.canvas.height,pad);
  this.ctx.save();this.ctx.setTransform(unit,0,0,unit,dx,dy);
  if(clip){this.ctx.beginPath();this.ctx.rect(0,0,clip.w,clip.h);this.ctx.clip()}
  render(this.ctx);this.ctx.restore();
 }
}
