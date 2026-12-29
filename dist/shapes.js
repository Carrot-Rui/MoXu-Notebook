export const shapeTools={arrow:'箭头',line:'直线',dashedLine:'虚线',doubleArrow:'双向箭头',waveLine:'波浪线'};
export const shapes={line:'直线',arrow:'箭头',rect:'矩形',roundRect:'圆角矩形',circle:'椭圆',triangleShape:'三角形',diamond:'菱形',pentagon:'五边形',hexagon:'六边形',starShape:'五角星'};
Object.assign(shapes,shapeTools);
const polygonSides={pentagon:5,hexagon:6,starShape:10};

export function drawShape(ctx,shape,a,b,fill){
 const [ax,ay]=a,[bx,by]=b;
 const left=Math.min(ax,bx),top=Math.min(ay,by),w=Math.abs(bx-ax),h=Math.abs(by-ay);
 if(Object.hasOwn(shapeTools,shape)){
  const length=Math.hypot(bx-ax,by-ay);
  ctx.moveTo(ax,ay);
  if(shape==='waveLine'&&length>0){
   const dx=bx-ax,dy=by-ay,cycles=Math.max(1,Math.round(length/32)),steps=cycles*16;
   const amplitude=Math.min(6,length/10);
   for(let i=1;i<=steps;i++){
    const t=i/steps,dyWave=Math.sin(2*Math.PI*cycles*t)*amplitude;
    ctx.lineTo(ax+dx*t-dy/length*dyWave,ay+dy*t+dx/length*dyWave);
   }
  }else ctx.lineTo(bx,by);
  if(shape==='dashedLine')ctx.setLineDash([Math.max(4,ctx.lineWidth*3),Math.max(3,ctx.lineWidth*2)]);
  if(length&&(shape==='arrow'||shape==='doubleArrow')){
   const angle=Math.atan2(by-ay,bx-ax),size=Math.min(19,length*.28);
   const head=(x,y,direction)=>{
    for(const sign of [-1,1]){
     ctx.moveTo(x,y);ctx.lineTo(x-Math.cos(direction+sign*.55)*size,y-Math.sin(direction+sign*.55)*size);
    }
   };
   head(bx,by,angle);if(shape==='doubleArrow')head(ax,ay,angle+Math.PI);
  }
 }else if(shape==='circle')ctx.ellipse(left+w/2,top+h/2,w/2,h/2,0,0,Math.PI*2);
 else if(shape==='rect')ctx.rect(left,top,w,h);
 else if(shape==='roundRect')ctx.roundRect(left,top,w,h,Math.min(16,w/4,h/4));
 else{
  let points=shape==='triangleShape'?[[.5,0],[1,1],[0,1]]:shape==='diamond'?[[.5,0],[1,.5],[.5,1],[0,.5]]:null;
  if(!points){
   const sides=polygonSides[shape];
   points=Array.from({length:sides},(_,i)=>{
    const angle=i*2*Math.PI/sides-Math.PI/2,r=shape==='starShape'&&i%2?.21:.5;
    return [.5+Math.cos(angle)*r,.5+Math.sin(angle)*r];
   });
  }
  points.forEach(([x,y],i)=>i?ctx.lineTo(left+x*w,top+y*h):ctx.moveTo(left+x*w,top+y*h));
  ctx.closePath();
 }
 if(fill&&!Object.hasOwn(shapeTools,shape)){ctx.fillStyle=fill;ctx.fill()}
 ctx.stroke();
}

// Recognition works in arc-length space, independent of pointer event frequency.
const gap=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const vector=(a,b)=>[b[0]-a[0],b[1]-a[1]];
function lineError(p,a,b){
 const ab=vector(a,b),ap=vector(a,p);
 const t=Math.max(0,Math.min(1,dot(ap,ab)/(dot(ab,ab)||1)));
 return Math.hypot(ap[0]-ab[0]*t,ap[1]-ab[1]*t);
}
function resample(points,count){
 const lengths=[0];
 for(let i=1;i<points.length;i++)lengths.push(lengths[i-1]+gap(points[i-1],points[i]));
 const total=lengths.at(-1);
 if(!total)return [];
 const out=[];let j=1;
 for(let i=0;i<count;i++){
  const s=total*i/(count-1);
  while(j<points.length-1&&lengths[j]<s)j++;
  const t=(s-lengths[j-1])/(lengths[j]-lengths[j-1]||1),a=points[j-1],b=points[j];
  out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
 }
 return out;
}
function simplify(pts,tolerance){
 let k=0,max=tolerance;
 for(let i=1;i<pts.length-1;i++){
  const d=lineError(pts[i],pts[0],pts.at(-1));if(d>max){k=i;max=d}
 }
 if(!k)return [pts[0],pts.at(-1)];
 return [...simplify(pts.slice(0,k+1),tolerance).slice(0,-1),...simplify(pts.slice(k),tolerance)];
}
function polygonCorners(pts,size){
 // Split the cycle at two distant points so starting midway along an edge adds no corner.
 const first=pts.reduce((a,b)=>a[0]<b[0]?a:b),start=pts.indexOf(first);
 const ring=[...pts.slice(start),...pts.slice(0,start),first];
 const far=ring.reduce((i,p,j)=>gap(first,p)>gap(first,ring[i])?j:i,0);
 const corners=[...simplify(ring.slice(0,far+1),size*.034).slice(0,-1),...simplify(ring.slice(far),size*.034).slice(0,-1)];
 for(let i=corners.length-1;i>=0&&corners.length>2;i--){
  const n=corners.length;
  if(lineError(corners[i],corners[(i+n-1)%n],corners[(i+1)%n])<size*.035)corners.splice(i,1);
 }
 return corners;
}
function polygonShape(c,size){
 const n=c.length;if(n!==3&&n!==4)return null;
 const edges=c.map((p,i)=>vector(p,c[(i+1)%n])),lengths=edges.map(e=>Math.hypot(...e));
 if(Math.min(...lengths)<size*.13)return null;
 const unit=edges.map((e,i)=>e.map(v=>v/lengths[i]));
 if(n===3){
  if(Math.abs(unit[0][0]*unit[1][1]-unit[0][1]*unit[1][0])<.25)return null;
  // Map the canonical triangle's apex and two base corners to all three measured vertices.
  const [apex,v1,v2]=c,base=vector(v2,v1),mid=[(v1[0]+v2[0])/2,(v1[1]+v2[1])/2],height=vector(apex,mid);
  const w=Math.hypot(...base),h=Math.hypot(...height);
  return {tool:'triangleShape',points:[[0,0],[w,h]],matrix:[base[0]/w,base[1]/w,height[0]/h,height[1]/h,apex[0]-base[0]/2,apex[1]-base[1]/2]};
 }
 if(dot(unit[0],unit[2])>-.94||dot(unit[1],unit[3])>-.94)return null;
 const squareCorner=Math.abs(dot(unit[0],unit[1]))<.25;
 const equal=Math.min(...lengths)/Math.max(...lengths)>.76;
 if(!squareCorner&&!equal)return null;
 const center=c.reduce(([x,y],p)=>[x+p[0]/4,y+p[1]/4],[0,0]);
 const diagonal=equal&&(!squareCorner||Math.min(Math.abs(unit[0][0]),Math.abs(unit[0][1]))>.46);
 let a,b;
 if(diagonal){
  a=vector(c[0],c[2]);b=vector(c[1],c[3]);
 }else{
  a=edges[0].map((v,i)=>(v-edges[2][i])/2);
  b=edges[1].map((v,i)=>(v-edges[3][i])/2);
 }
 const w=Math.hypot(...a),h=Math.hypot(...b);
 let ux=a[0]/w,uy=a[1]/w,vx=-uy,vy=ux;
 if(vx*b[0]+vy*b[1]<0){vx=-vx;vy=-vy}
 return {tool:diagonal?'diamond':'rect',points:[[-w/2,-h/2],[w/2,h/2]],matrix:[ux,uy,vx,vy,...center]};
}
function leastSquares(rows){
 const n=rows[0].length;
 const m=Array.from({length:n},(_,i)=>Array.from({length:n+1},(_,j)=>rows.reduce((sum,r)=>sum+r[i]*(j===n?1:r[j]),0)));
 for(let i=0;i<n;i++){
  let pivot=i;for(let j=i+1;j<n;j++)if(Math.abs(m[j][i])>Math.abs(m[pivot][i]))pivot=j;
  [m[i],m[pivot]]=[m[pivot],m[i]];const v=m[i][i];if(Math.abs(v)<1e-8)return null;
  for(let j=i;j<=n;j++)m[i][j]/=v;
  for(let k=0;k<n;k++)if(k!==i){const f=m[k][i];for(let j=i;j<=n;j++)m[k][j]-=f*m[i][j]}
 }
 return m.map(r=>r[n]);
}
function ellipseShape(pts,cx,cy,size){
 const xy=pts.map(([x,y])=>[(x-cx)/size,(y-cy)/size]);
 const q=leastSquares(xy.map(([x,y])=>[x*x,x*y,y*y,x,y]));if(!q)return null;
 const [a,b,c,d,e]=q,det=4*a*c-b*b;if(det<=0||a<=0)return null;
 const x0=(b*e-2*c*d)/det,y0=(b*d-2*a*e)/det,k=1-(d*x0+e*y0)/2;
 const split=Math.hypot(a-c,b),r1=Math.sqrt(2*k/(a+c+split)),r2=Math.sqrt(2*k/(a+c-split));
 if(!(r1>.045&&r2<1))return null;
 const angles=[];let err=0;
 const angle=Math.atan2(b,a-c)/2,co=Math.cos(angle),si=Math.sin(angle);
 for(const [x,y] of xy){
  const dx=x-x0,dy=y-y0,u=(co*dx+si*dy)/r1,v=(-si*dx+co*dy)/r2;
  const residual=Math.abs(Math.hypot(u,v)-1);if(residual>.16)return null;
  err+=residual*residual;angles.push(Math.atan2(v,u));
 }
 if(Math.sqrt(err/xy.length)>.059)return null;
 let sweep=0,total=0;
 for(let i=1;i<angles.length;i++){
  const d=angles[i]-angles[i-1],delta=Math.atan2(Math.sin(d),Math.cos(d));
  sweep+=delta;total+=Math.abs(delta);
 }
 if(Math.abs(sweep)<5.7||total>7.6)return null;
 const round=r1/r2>.91,rx=(round?(r1+r2)/2:r1)*size,ry=(round?(r1+r2)/2:r2)*size;
 return {tool:'circle',points:[[-rx,-ry],[rx,ry]],matrix:[co,si,-si,co,cx+x0*size,cy+y0*size]};
}

export function recognizeShape(points){
 if(!Array.isArray(points)||points.length<2)return null;
 const pts=resample(points,97);if(!pts.length)return null;
 const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);
 const size=Math.hypot(r-l,b-t);if(size<1e-3)return null;
 const a=pts[0],end=pts.at(-1),closed=gap(a,end)<size*.15;
 if(!closed){
  const corners=simplify(pts,size*.035);
  if(corners.length>=3&&corners.length<=6){
   const tip=corners[1],shaft=vector(a,tip),len=gap(a,tip);
   const hook=vector(tip,corners[2]),head=Math.hypot(...hook),angle=dot(shaft,hook)/(len*head);
   const nearTip=corners.slice(2).every(p=>gap(p,tip)<len*.46);
   if(len>.72*size&&head>len*.07&&nearTip&&angle<-.44&&angle>-.985)
    return {tool:'arrow',points:[a,tip]};
  }
  const length=pts.slice(1).reduce((s,p,i)=>s+gap(p,pts[i]),0);
  if(length<1.075*gap(a,end)&&pts.every(p=>lineError(p,a,end)<size*.048))return {tool:'line',points:[a,end]};
  return null;
 }
 const vertices=polygonCorners(pts,size);
 return polygonShape(vertices,size)||ellipseShape(pts,(l+r)/2,(t+b)/2,size);
}
