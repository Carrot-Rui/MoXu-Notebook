import {circuitTerminals} from './circuits.js';
import {btn,esc} from './ui.js';

export const drafting = {
 ruler:'直尺', triangle:'三角尺', compass:'圆规', protractor:'量角器',
};
export const extras={mask:'复习遮挡',table:'表格',timing:'数字时序图'};
export const graphColors=['#295ea8','#bf3c42','#2d8059','#7955a0','#c06b2b'];
export function waveform(text){
 const lines=text.trim().split(/\n+/).map(line=>{
  const match=line.match(/^([^:：]{1,24})[:：]\s*([01\s]+)$/);
  if(!match)throw Error('每行写成「CLK: 0101」');
  return {label:match[1].trim(),bits:match[2].replace(/\s/g,'')};
 });
 if(lines.length>12||lines.some(l=>!l.label||l.bits.length>32||l.bits.length!==lines[0].bits.length))throw Error('最多 12 路信号，每路须有相同数量的 1–32 个采样点');
 return lines;
}
export function gridTable(text){
 const rows=text.trim().split('\n').map(row=>row.split('|').map(cell=>cell.trim()));
 if(rows.length>20||rows.some(r=>r.length>10||r.some(c=>c.length>80)))throw Error('表格最多 20 行、10 列，每格最多 80 字');
 return rows;
}
export function extraSize(s){
 if(s.tool==='table')return [Math.max(...s.rows.map(r=>r.length))*84,s.rows.length*29];
 if(s.tool==='timing')return [78+s.rows[0].bits.length*20,s.rows.length*35+16];
 return [s.width||125,s.height||45];
}
export function drawExtra(ctx,s,reveal){
 const [w,h]=extraSize(s);
 ctx.translate(s.x,s.y);
 if(s.tool==='mask'){
  if(!reveal){ctx.fillStyle=s.color;ctx.fillRect(0,0,w,h)}
  else{ctx.setLineDash([4,3]);ctx.strokeRect(0,0,w,h)}
  return;
 }
 ctx.font='14px sans-serif';ctx.textBaseline='middle';
 if(s.tool==='table'){
  ctx.fillStyle='#ffffffdf';ctx.fillRect(0,0,w,h);ctx.fillStyle=s.color;
  ctx.strokeRect(0,0,w,h);
  for(let i=1;i<h/29;i++){ctx.moveTo(0,i*29);ctx.lineTo(w,i*29)}
  for(let i=1;i<w/84;i++){ctx.moveTo(i*84,0);ctx.lineTo(i*84,h)}
  ctx.stroke();
  s.rows.forEach((r,i)=>r.forEach((c,j)=>ctx.fillText(c,j*84+5,i*29+14,74)));
 }else{
  ctx.strokeStyle='#b8c8d8';ctx.lineWidth=1;ctx.beginPath();
  for(let j=0;j<=s.rows[0].bits.length;j++){ctx.moveTo(67+j*20,0);ctx.lineTo(67+j*20,h-12)}
  ctx.stroke();
  s.rows.forEach((row,i)=>{
   let y=i*35+23;ctx.fillText(row.label,2,y-7,60);ctx.strokeStyle=graphColors[i%graphColors.length];ctx.lineWidth=2;ctx.beginPath();
   for(let j=0;j<row.bits.length;j++){const x=67+j*20,yy=y-16*Number(row.bits[j]);if(j===0)ctx.moveTo(x,yy);else ctx.lineTo(x,yy);ctx.lineTo(x+20,yy)}
   ctx.stroke();
  });
 }
}
export function drawDraft(ctx,s){
 const a=s.points[0],b=s.points.at(-1),dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
 if(length<2)return;
 ctx.translate(a[0],a[1]);ctx.rotate(Math.atan2(dy,dx));ctx.beginPath();
 if(s.tool==='ruler'){ctx.moveTo(0,0);ctx.lineTo(length,0);for(let i=0;i<=length;i+=10){ctx.moveTo(i,0);ctx.lineTo(i,i%50===0?12:6)}}
 if(s.tool==='triangle'){ctx.moveTo(0,0);ctx.lineTo(length,0);ctx.lineTo(0,length/Math.sqrt(3));ctx.closePath()}
 if(s.tool==='compass')ctx.arc(0,0,length,0,2*Math.PI);
 if(s.tool==='protractor'){
  ctx.arc(0,0,length,Math.PI,2*Math.PI);ctx.closePath();
  ctx.font='10px sans-serif';ctx.textAlign='center';
  for(let d=0;d<=180;d+=10){
   const t=-d*Math.PI/180,c=Math.cos(t),v=Math.sin(t),inner=Math.max(0,length-(d%30===0?13:7));
   ctx.moveTo(inner*c,inner*v);ctx.lineTo(length*c,length*v);
   if(d%30===0&&length>32)ctx.fillText(String(d),(length-22)*c,(length-22)*v+3);
  }
 }
 ctx.stroke();
}
export function terminals(s){
 if(s.tool!=='circuit')return [];
 const t=(s.angle||0)*Math.PI/180;
 const nodes=circuitTerminals(s.kind);
 return nodes.map(([x,y])=>mapPoint(s.matrix,[s.x+x*Math.cos(t)-y*Math.sin(t),s.y+x*Math.sin(t)+y*Math.cos(t)]).slice(0,2));
}
export function snapPoint(point,strokes,threshold){
 let nearest=threshold,result=point;
 const objects=new Map(strokes.filter(s=>s.objectId&&!s.deleted).map(s=>[s.objectId,s]));
 for(const s of strokes){
  if(s.deleted)continue;
  const nodes=s.tool==='wireLink'?connectedStroke(s,objects).points.map(p=>mapPoint(s.matrix,p).slice(0,2)):terminals(s);
  for(const node of nodes){const distance=Math.hypot(point[0]-node[0],point[1]-node[1]);if(distance<nearest){nearest=distance;result=[...node,...point.slice(2)]}}
 }
 return result;
}
export function docChoices(docs,prefix){
 return '<div class="folderChoices">'+docs.map(doc=>btn(prefix+encodeURIComponent(doc.id),doc.name,doc.type==='pdf'?'pdf':'book','menu')).join('')+'</div>';
}
export function objectForm(s){
 const value=s?.tool==='timing'?s.rows.map(r=>r.label+': '+r.bits).join('\n'):s?.rows?.map(r=>r.join(' | ')).join('\n');
 return '<textarea id="advancedText" aria-label="对象内容" maxlength="6000" required>'+esc(value??'')+'</textarea>';
}

export function functionSettings(expressions,limits,compile){
 const lines=expressions.trim().split(/[\n;；]+/).map(s=>s.trim()).filter(Boolean);
 if(!lines.length||lines.length>5)throw Error('请输入 1–5 条表达式，每行一条');
 lines.forEach(compile);
 const range=limits.trim().split(/[\s,，]+/).map(Number);
 if(range.length!==4||range.some(n=>!Number.isFinite(n))||range[0]>=range[1]||range[2]>=range[3])throw Error('按 x 最小、x 最大、y 最小、y 最大输入坐标范围');
 return {expressions:lines,range};
}
export function region(a,b){
 return {x:Math.min(a[0],b[0]),y:Math.min(a[1],b[1]),width:Math.abs(b[0]-a[0]),height:Math.abs(b[1]-a[1])};
}

export function snapTerminal(point,strokes,threshold){
 let best,nearest=threshold;
 for(const s of strokes){
  if(!s.objectId)continue;
  terminals(s).forEach((node,index)=>{
   const distance=Math.hypot(point[0]-node[0],point[1]-node[1]);
   if(distance<nearest){nearest=distance;best={id:s.objectId,index}}
  });
 }
 return best||null;
}
export function connectedStroke(stroke,objects){
 if(stroke.tool!=='wireLink'||!stroke.links)return stroke;
 return {...stroke,points:stroke.points.map((point,i)=>{
  const link=stroke.links[i],component=link&&objects.get(link.id);
  const pin=component&&terminals(component)[link.index];
  if(!pin)return point;
  if(!stroke.matrix)return [...pin,...point.slice(2)];
  const [a,b,c,d,e,f]=stroke.matrix,det=a*d-b*c;
  if(Math.abs(det)<1e-12)return point;
  const x=pin[0]-e,y=pin[1]-f;
  return [(d*x-c*y)/det,(a*y-b*x)/det,...point.slice(2)];
 })};
}

export function mapPoint(matrix,point){
 if(!matrix)return point;
 const [a,b,c,d,e,f]=matrix,[x,y]=point;
 return [a*x+c*y+e,b*x+d*y+f,...point.slice(2)];
}
export function transformObject(s,x,y,scale,degrees){
 const t=degrees*Math.PI/180,a=scale*Math.cos(t),b=scale*Math.sin(t),c=-b,d=a;
 const e=x-a*x-c*y,f=y-b*x-d*y;
 const [j,k,l,m,n,o]=s.matrix||[1,0,0,1,0,0];
 return {...s,matrix:[a*j+c*k,b*j+d*k,a*l+c*m,b*l+d*m,a*n+c*o+e,b*n+d*o+f]};
}
export function guidePoint(point,guide){
 const [x,y]=guide.points[0],end=guide.points[1],dx=end[0]-x,dy=end[1]-y,r=Math.hypot(dx,dy);
 if(!r)return point;
 const u=dx/r,v=dy/r,px=point[0]-x,py=point[1]-y;
 if(guide.tool==='compass'||guide.tool==='protractor'){
  let angle=Math.atan2(py,px);
  if(guide.tool==='protractor'){
   const base=Math.atan2(dy,dx),relative=(angle-base+2*Math.PI)%(2*Math.PI);
   if(relative<Math.PI)angle=relative<Math.PI/2?base:base+Math.PI;
  }
  return [x+r*Math.cos(angle),y+r*Math.sin(angle),...point.slice(2)];
 }
 const b=[x+u*r,y+v*r],c=[x-v*r/Math.sqrt(3),y+u*r/Math.sqrt(3)],a=[x,y];
 const edges=guide.tool==='triangle'?[[a,b],[b,c],[c,a]]:[[a,b]];
 let closest=Infinity,best=point;
 for(const [start,end] of edges){
  const xx=end[0]-start[0],yy=end[1]-start[1];
  const q=Math.max(0,Math.min(1,((point[0]-start[0])*xx+(point[1]-start[1])*yy)/(xx*xx+yy*yy)));
  const candidate=[start[0]+q*xx,start[1]+q*yy,...point.slice(2)],distance=Math.hypot(candidate[0]-point[0],candidate[1]-point[1]);
  if(distance<closest){closest=distance;best=candidate}
 }
 return best;
}
