import {bounds,queryPageInk} from './draw.js';
import {mapPoint} from './advanced.js';
import {editableStroke,strokeLayer} from './layers.js';
import {inkOutline,isInkTool} from './ink-path.js';
import {shapes,drawShape} from './shapes.js';

function pointDistanceSq(p,a,b){
 const x=b[0]-a[0],y=b[1]-a[1],length=x*x+y*y;
 const t=length?Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[1]-a[1])*y)/length)):0;
 return (p[0]-a[0]-t*x)**2+(p[1]-a[1]-t*y)**2;
}
const cross=(ax,ay,bx,by)=>ax*by-ay*bx;
function touches(a,b,c,d,radius){
 if(Math.max(a[0],b[0])+radius<Math.min(c[0],d[0])||Math.min(a[0],b[0])-radius>Math.max(c[0],d[0])||
    Math.max(a[1],b[1])+radius<Math.min(c[1],d[1])||Math.min(a[1],b[1])-radius>Math.max(c[1],d[1]))return false;
 const x=b[0]-a[0],y=b[1]-a[1],u=d[0]-c[0],v=d[1]-c[1],det=cross(x,y,u,v);
 if(det){
  const dx=c[0]-a[0],dy=c[1]-a[1],t=cross(dx,dy,u,v)/det,s=cross(dx,dy,x,y)/det;
  if(t>=0&&t<=1&&s>=0&&s<=1)return true;
 }
 return Math.min(pointDistanceSq(a,c,d),pointDistanceSq(b,c,d),pointDistanceSq(c,a,b),pointDistanceSq(d,a,b))<=radius*radius;
}
// Match the nonzero winding rule of Canvas/PDF, including self-overlapping loops.
function inside(p,vertices){
 let count=0;
 for(let i=0,j=vertices.length-1;i<vertices.length;j=i++){
  const a=vertices[j],b=vertices[i],side=cross(b[0]-a[0],b[1]-a[1],p[0]-a[0],p[1]-a[1]);
  if(a[1]<=p[1]&&b[1]>p[1]&&side>0)count++;
  if(a[1]>p[1]&&b[1]<=p[1]&&side<0)count--;
 }
 return count!==0;
}
const transformed=new WeakMap();
function inkVertices(stroke){
 const source=inkOutline(stroke).vertices,m=stroke.matrix;
 if(!m)return source;
 const prev=transformed.get(stroke);
 if(prev?.source===source&&m.every((v,i)=>prev.matrix[i]===v))return prev.vertices;
 const vertices=source.map(p=>mapPoint(m,p));
 transformed.set(stroke,{source,matrix:[...m],vertices});
 return vertices;
}
function hitShape(stroke,from,to,radius){
 const parts=[];
 let part=[];
 const ctx={
  lineWidth:stroke.w||2,setLineDash(){},fill(){},stroke(){},
  moveTo(x,y){part=[[x,y]];parts.push(part)},
  lineTo(x,y){part.push([x,y])},
  closePath(){if(part.length)part.push(part[0])},
  rect(x,y,w,h){this.moveTo(x,y);this.lineTo(x+w,y);this.lineTo(x+w,y+h);this.lineTo(x,y+h);this.closePath()},
  roundRect(x,y,w,h,r){
   this.moveTo(x+r,y);
   for(const [cx,cy,start] of [[x+w-r,y+r,-Math.PI/2],[x+w-r,y+h-r,0],[x+r,y+h-r,Math.PI/2],[x+r,y+r,Math.PI]]){
    for(let j=0;j<=5;j++){const a=start+j*Math.PI/10;this.lineTo(cx+r*Math.cos(a),cy+r*Math.sin(a))}
   }
   this.closePath();
  },
  ellipse(x,y,rx,ry){
   const count=Math.min(512,Math.max(32,Math.ceil(Math.sqrt(Math.max(rx,ry))*5)));
   this.moveTo(x+rx,y);
   for(let i=1;i<=count;i++){const a=i*2*Math.PI/count;this.lineTo(x+rx*Math.cos(a),y+ry*Math.sin(a))}
  }
 };
 const points=stroke.points;drawShape(ctx,stroke.tool,points[0],points.at(-1),stroke.fill);
 const m=stroke.matrix,scale=m?Math.max(Math.hypot(m[0],m[1]),Math.hypot(m[2],m[3])):1;
 return parts.some(part=>{
  const pts=part.map(p=>mapPoint(m,p));
  return stroke.fill&&(inside(from,pts)||inside(to,pts))||
   pts.some((p,i)=>i>0&&touches(from,to,pts[i-1],p,radius+ctx.lineWidth*scale/2));
 });
}
export function hitStroke(stroke,from,to=from,radius=0){
 if(stroke.deleted)return false;
 if(isInkTool(stroke.tool)&&stroke.points?.length){
  const rim=inkVertices(stroke);
  if(inside(from,rim)||inside(to,rim))return true;
  for(let i=0;i<rim.length;i++)if(touches(from,to,rim[i],rim[(i+1)%rim.length],radius))return true;
  return false;
 }
 if(Object.hasOwn(shapes,stroke.tool)&&stroke.points?.length)return hitShape(stroke,from,to,radius);
 const [l,t,r,b]=bounds(stroke);
 return from[0]>=l-radius&&from[0]<=r+radius&&from[1]>=t-radius&&from[1]<=b+radius;
}
export class StrokeEraser {
 constructor(page,diameter){
  this.page=page;this.original=page.strokes;this.preview=page.strokes;this.removed=new Set();
  this.radius=Math.max(0,diameter/2);
 }
 sweep(from,to){
  const r=this.radius;
  const rect=[Math.min(from[0],to[0])-r,Math.min(from[1],to[1])-r,Math.max(from[0],to[0])+r,Math.max(from[1],to[1])+r];
  for(const s of queryPageInk(this.page,rect)){
   if(this.removed.has(s)||!isInkTool(s.tool)||!s.points?.length||!editableStroke(this.page,s)||
      this.page.activeLayer&&strokeLayer(s)!==this.page.activeLayer)continue;
   if(hitStroke(s,from,to,r)){this.removed.add(s);this.preview=null}
  }
 }
 remaining(){return this.preview??=this.original.filter(s=>!this.removed.has(s))}
}
