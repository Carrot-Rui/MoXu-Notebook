// A sparse grid, including negative cells. Large objects occupy a separate bucket.
export const intersects=(a,b)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
export class SpatialIndex {
 constructor(cellSize=192){
  this.cellSize=cellSize;this.cells=new Map();this.large=new Set();this.entries=new Map();
 }
 grid(rect){
  const [l,t,r,b]=rect.map(x=>Math.floor(x/this.cellSize));
  return {l,t,r,b,count:(r-l+1)*(b-t+1)};
 }
 insert(stroke,rect,order=0){
  this.remove(stroke);
  if(stroke.deleted||!rect?.every(Number.isFinite))return;
  const g=this.grid(rect),keys=[];
  this.entries.set(stroke,{rect,keys,order});
  if(g.count>256||![g.l,g.r,g.t,g.b].every(Number.isSafeInteger)){this.large.add(stroke);return}
  for(let y=g.t;y<=g.b;y++)for(let x=g.l;x<=g.r;x++){
   const key=x+','+y;let bucket=this.cells.get(key);
   if(!bucket)this.cells.set(key,bucket=new Set());
   bucket.add(stroke);keys.push(key);
  }
 }
 remove(stroke){
  const entry=this.entries.get(stroke);if(!entry)return;
  for(const key of entry.keys){
   const bucket=this.cells.get(key);bucket.delete(stroke);if(!bucket.size)this.cells.delete(key);
  }
  this.large.delete(stroke);this.entries.delete(stroke);
 }
 query(rect){
  if(!rect?.every(Number.isFinite)||rect[2]<rect[0]||rect[3]<rect[1])return [];
  const g=this.grid(rect),found=new Set();
  const add=s=>{if(!s.deleted&&intersects(this.entries.get(s).rect,rect))found.add(s)};
  if(g.count>Math.max(256,this.cells.size*3)||![g.l,g.r,g.t,g.b].every(Number.isSafeInteger)){
   for(const s of this.entries.keys())add(s);
  }else{
   for(let y=g.t;y<=g.b;y++)for(let x=g.l;x<=g.r;x++){
    const bucket=this.cells.get(x+','+y);if(bucket)for(const s of bucket)add(s);
   }
   for(const s of this.large)add(s);
  }
  return [...found].sort((a,b)=>this.entries.get(a).order-this.entries.get(b).order);
 }
}
