import {SpatialIndex} from './spatial-index.js';
// Coordinates, radii and taper lengths are in page units; time is in milliseconds.
const cache = new WeakMap();
const profiles = {
 pen:      {gamma:.85, min:.28, pressure:1.28, speed:.19, taper:2.5},
 fountain: {gamma:.85, min:.28, pressure:1.28, speed:.19, taper:2.5},
 brush:    {gamma:1.25,min:.14, pressure:2.00, speed:.38, taper:4.5},
 pencil:   {side:1.5,gamma:.75, min:.55, pressure:.68, speed:0, taper:1.1},
 ball:     {gamma:1, min:1, pressure:0, speed:0, taper:0},
 marker:   {gamma:1, min:1, pressure:0, speed:0, taper:0}
};
export const isInkTool = tool => Object.hasOwn(profiles,tool);
const clamp = (v,lo,hi) => Math.min(hi,Math.max(lo,v));
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

function appendKnot(samples,p,profile,width,time){
 if(!Number.isFinite(p?.[0])||!Number.isFinite(p?.[1]))return time;
 const prev=samples.at(-1),d=prev?distance(prev,p):0;
 // A missing legacy timestamp uses a neutral velocity, independent of point spacing.
 const timed=Number.isFinite(p[3]);
 const next=timed?Math.max(time,p[3]):time+Math.max(1,d/.65);
 if(prev&&d<.015)return next;
 const pressure=Number.isFinite(p[2])?clamp(p[2],0,1):.5;
 const velocity=prev&&timed?Math.min(8,d/Math.max(1,next-time)):.65;
 let factor=profile.min+profile.pressure*Math.pow(pressure,profile.gamma)/(1+profile.speed*velocity);
 // Tilt describes the projected axis of a physical pencil. The widest contact
 // occurs when the shaft lies low and the stroke crosses that axis.
 if(profile.side&&(p[4]||p[5])){
  const radians=Math.PI/180,tx=Math.tan(clamp(p[4]||0,-89.9,89.9)*radians),ty=Math.tan(clamp(p[5]||0,-89.9,89.9)*radians);
  const projection=Math.hypot(tx,ty),sine=projection/Math.hypot(1,projection);
  const cross=prev&&d&&projection?Math.abs((p[0]-prev[0])*ty-(p[1]-prev[1])*tx)/(d*projection):1;
  factor*=1+profile.side*sine*sine*(.55+.45*cross);
 }
 // Old records do not carry stylus metadata. Keep their established contours.
 if(p.length>=6&&profile.pressure&&pressure<.03){
  const u=pressure/.03;factor*=u*u*(3-2*u);
 }
 samples.push([p[0],p[1],width*factor*.5,(prev?.[3]||0)+d]);
 if(samples.length===2&&profile.speed)samples[0][2]=samples[1][2];
 return next;
}

// Chord-weighted Catmull–Rom tangents temper overshoot around irregularly spaced input.
function tangent(a,b,c,len,smoothing){
 const u=distance(a,b),v=distance(b,c),sum=u+v;
 if(!sum)return [0,0];
 let x=(c[0]-a[0])*len/sum*smoothing,y=(c[1]-a[1])*len/sum*smoothing;
 const mag=Math.hypot(x,y);
 if(mag>len){x*=len/mag;y*=len/mag}
 return [x,y];
}
// A Hermite segment lies inside the convex hull of its four Bézier controls.
// Index the hull without building or tessellating contours for offscreen ink.
export function inkBounds(stroke){
 const pts=stroke.points,tension=.5+.5*clamp(Number(stroke.smoothing??.5),0,1);
 let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
 function include(x,y){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
 // Ignore coincident samples exactly as in appendKnot(), to keep the control polygon consistent.
 const clean=[];
 for(const point of pts)if(Number.isFinite(point?.[0])&&Number.isFinite(point?.[1])&&(!clean.length||distance(point,clean.at(-1))>=.015))clean.push(point);
 if(!clean.length)return [0,0,0,0];
 include(clean[0][0],clean[0][1]);
 for(let i=1;i<clean.length;i++){
  const a=clean[i-1],z=clean[i],len=distance(a,z);
  const m=tangent(clean[Math.max(0,i-2)],a,z,len,tension),n=tangent(a,z,clean[Math.min(i+1,clean.length-1)],len,tension);
  include(z[0],z[1]);include(a[0]+m[0]/3,a[1]+m[1]/3);include(z[0]-n[0]/3,z[1]-n[1]/3);
 }
 const profile=profiles[stroke.tool],side=profile.side&&clean.some(p=>p[4]||p[5])?1+profile.side:1;
 const pad=side*Math.max(.05,Number(stroke.w)||2)*(profile.min+profile.pressure)/2;
 return [l-pad,t-pad,r+pad,b+pad];
}
function centers(samples,smoothing,width,first,last,offsets){
 const [x,y,r]=samples[first],out=[[x,y,r,0]],spacing=clamp(width*.52,1.4,3.2);
 offsets.push(0);
 for(let i=first+1;i<=last;i++){
  const a=samples[i-1],b=samples[i],len=distance(a,b);
  const m=tangent(samples[Math.max(0,i-2)],a,b,len,smoothing);
  const n=tangent(a,b,samples[Math.min(samples.length-1,i+1)],len,smoothing);
  const count=Math.max(samples.length===2?6:2,Math.min(64,Math.ceil(len/spacing)));
  for(let k=1;k<=count;k++){
   const t=k/count,t2=t*t,t3=t2*t,h=3*t2-2*t3,h0=t3-2*t2+t,h1=t3-t2;
   const x=a[0]+(b[0]-a[0])*h+m[0]*h0+n[0]*h1;
   const y=a[1]+(b[1]-a[1])*h+m[1]*h0+n[1]*h1;
   const prev=out.at(-1),step=Math.hypot(x-prev[0],y-prev[1]);
   if(step>1e-8)out.push([x,y,a[2]+(b[2]-a[2])*t,prev[3]+step]);
  }
  offsets.push(out.length-1);
 }
 return out;
}
function pointSegmentDistanceSq(p,a,b){
 const dx=b[0]-a[0],dy=b[1]-a[1];
 const t=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
 return (p[0]-a[0]-t*dx)**2+(p[1]-a[1]-t*dy)**2;
}
// Simplify each flank independently; never simplify across a tip or a round cap.
// Bounded blocks avoid quadratic costs on highly oscillatory long input.
function simplify(points,tolerance){
 if(points.length<=2)return points;
 const keep=new Uint8Array(points.length),stack=[],limit=tolerance*tolerance;
 for(let i=0;i<points.length-1;i+=96)stack.push([i,Math.min(i+96,points.length-1)]);
 while(stack.length){
  const [i,j]=stack.pop();keep[i]=keep[j]=1;
  let far=limit,pos=-1;
  for(let k=i+1;k<j;k++){
   const d=pointSegmentDistanceSq(points[k],points[i],points[j]);
   if(d>far){far=d;pos=k}
  }
  if(pos!==-1)stack.push([i,pos],[pos,j]);
 }
 return points.filter((_,i)=>keep[i]);
}
function arcPoints(center,r,angle,span,count){
 return Array.from({length:count-1},(_,i)=>{
  const a=angle+span*(i+1)/count;
  return [center[0]+r*Math.cos(a),center[1]+r*Math.sin(a)];
 });
}
function contourSection(samples,stroke,first,last,distanceBefore,finalTip,wetCut=null){
 const profile=profiles[stroke.tool],w=Math.max(.05,Number(stroke.w)||2);
 if(!samples.length)return {points:[],length:0};
 if(samples.length===1){
  const [x,y,r]=samples[0];
  return {points:[[x+r,y],...arcPoints([x,y],r,0,Math.PI*2,24)],length:0};
 }
 // A segment on each side supplies the exact same join normal to both sections.
 const start=Math.max(0,first-1),end=Math.min(samples.length-1,last+1),offsets=[];
 const line=centers(samples,.5+.5*clamp(Number(stroke.smoothing??.5),0,1),w,start,end,offsets);
 const lo=offsets[first-start],hi=offsets[last-start],length=line[hi][3]-line[lo][3];
 const taper=wetCut===null?Math.min(finalTip?(distanceBefore+length)*.34:Infinity,w*profile.taper):w*profile.taper;
 const endTaper=wetCut===null?taper:Math.min(taper,line[hi][3]-line[offsets[Math.max(first,wetCut)-start]][3]);
 const left=[],right=[],caps=[];
 for(let i=lo;i<=hi;i++){
  const center=line[i],before=line[Math.max(0,i-1)],after=line[Math.min(line.length-1,i+1)];
  let dx=after[0]-before[0],dy=after[1]-before[1],d=Math.hypot(dx,dy);
  if(d<1e-8){dx=center[0]-before[0];dy=center[1]-before[1];d=Math.hypot(dx,dy)||1}
  const local=center[3]-line[lo][3];
  const t=Math.min(1,taper?(distanceBefore+local)/taper:1,finalTip&&endTaper?(length-local)/endTaper:1);
  const r=center[2]*t*(2-t),nx=-dy/d,ny=dx/d;
  left.push([center[0]+nx*r,center[1]+ny*r]);
  right.push([center[0]-nx*r,center[1]-ny*r]);
  if(i===lo||i===hi)caps.push({center,r,angle:Math.atan2(ny,nx)});
 }
 const tolerance=clamp(w*.018,.025,.13);
 const head=caps[0],tail=caps[1],rim=simplify(left,tolerance);
 if(tail.r&&finalTip)rim.push(...arcPoints(tail.center,tail.r,tail.angle,-Math.PI,10));
 const other=simplify(right,tolerance).reverse();
 for(let i=tail.r?0:1;i<other.length-(head.r?0:1);i++)rim.push(other[i]);
 if(head.r&&first===0)rim.push(...arcPoints(head.center,head.r,head.angle+Math.PI,-Math.PI,10));
 return {points:rim,length};
}
function polygon(stroke){
 const samples=[],w=Math.max(.05,Number(stroke.w)||2);
 let time=0;
 for(const p of stroke.points||[])time=appendKnot(samples,p,profiles[stroke.tool],w,time);
 return contourSection(samples,stroke,0,samples.length-1,0,true).points;
}

function polygonBounds(points){
 if(!points.length)return null;
 let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
 for(const [x,y] of points){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
 return [l,t,r,b];
}
function united(a,b){
 if(!a)return b;
 if(!b)return a;
 return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
}

// The last two real knots still depend on a future Catmull–Rom tangent. Once
// stable, a section is rasterized exactly once by each wet canvas. Predictions
// are appended temporarily and cannot change an already sealed section.
export class WetContours {
 constructor(stroke){
  this.stroke=stroke;this.samples=[];this.sections=new SpatialIndex(96);
  this.read=0;this.time=0;this.cut=0;this.revision=0;this.tailBounds=null;this.bounds=null;
 }
 update(raw,predictions=[]){
  const knots=this.samples,profile=profiles[this.stroke.tool],w=Math.max(.05,Number(this.stroke.w)||2);
  for(;this.read<raw.length;this.read++)this.time=appendKnot(knots,raw[this.read],profile,w,this.time);
  const count=knots.length,sealed=[];let damage=this.tailBounds;
  // At every cut the two outlines share one short segment. Opaque raster work
  // at that join avoids antialias pinholes. The stroke's opacity is applied once.
  while(this.cut<count-3){
   const end=Math.min(count-3,this.cut+32),start=Math.max(0,this.cut-1);
   const part=contourSection(knots,this.stroke,start,end,knots[start][3],false,this.cut).points;
   const box=polygonBounds(part);this.sections.insert(part,box,this.cut);
   sealed.push(part);damage=united(damage,box);this.cut=end;
  }
  const firstRadius=knots[0]?.[2];let time=this.time;
  for(const p of predictions)time=appendKnot(knots,p,profile,w,time);
  const start=Math.max(0,this.cut-1);
  this.tail=contourSection(knots,this.stroke,start,knots.length-1,knots[start]?.[3]||0,true,this.cut).points;
  this.tailBounds=polygonBounds(this.tail);damage=united(damage,this.tailBounds);
  this.bounds=united(this.bounds,damage);
  knots.length=count;if(count===1)knots[0][2]=firstRadius;
  this.revision++;
  return {sealed,damage,revision:this.revision};
 }
}
export function traceContour(target,points){
 if(!points.length)return;
 target.moveTo(...points[0]);
 for(let i=1;i<points.length;i++)target.lineTo(...points[i]);
 target.closePath();
}
export function inkOutline(stroke){
 const pts=stroke.points||[],last=pts.at(-1);
 const key=[stroke.tool,stroke.w,stroke.smoothing,stroke.geometryRevision,pts.length,last?.[0],last?.[1],last?.[2],last?.[3],last?.[4],last?.[5]];
 const old=cache.get(stroke);
 if(old&&old.input===pts&&key.every((v,i)=>v===old.key[i]))return old;
 const vertices=polygon(stroke);
 let path=null;
 if(typeof Path2D==='function'){path=new Path2D();traceContour(path,vertices)}
 const value={input:pts,key,vertices,path};
 cache.set(stroke,value);
 return value;
}
