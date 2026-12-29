export function pageGroups(pages){
 const groups={all:[],bookmarks:[],annotated:[]};
 pages.forEach((page,index)=>{
  groups.all.push(index);
  if(page.bookmark)groups.bookmarks.push(index);
  if(page.strokes.some(stroke=>!stroke.deleted&&stroke.tool!=='eraser'))groups.annotated.push(index);
 });
 return groups;
}

export function galleryWindow(count,scroll,height,rowHeight){
 const start=Math.max(0,Math.floor(scroll/rowHeight)-1)*4;
 const end=(Math.ceil((scroll+height)/rowHeight)+1)*4;
 return {start:Math.min(count,start),end:Math.min(count,end)};
}

// Page positions are in CSS pixels. Pages share a horizontal centre, while
// vertical continuous mode has independent first and last page heights.
export function clampPaperView(frames,z,x,y,width,height){
 if(!frames.length||frames[0].paper.type==='infinite'||!width||!height)return [x,y];
 const keep=(size,viewport)=>Math.min(140,size*.35,viewport);
 const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
 const first=frames[0],last=frames.at(-1);
 y=clamp(y,keep(last.paper.h*z,height)-(last.y+last.paper.h)*z,height-keep(first.paper.h*z,height)-first.y*z);
 // Locate the first page visible after vertical clamping without scanning a notebook.
 const top=-y/z,bottom=(height-y)/z;
 let lo=0,hi=frames.length-1;
 while(lo<hi){
  const mid=(lo+hi)>>1,f=frames[mid];
  if(f.y+f.paper.h<top)lo=mid+1;else hi=mid;
 }
 for(let i=lo;i<frames.length&&frames[i].y<=bottom;i++){
  const f=frames[i],w=f.paper.w*z,k=keep(w,width);
  x=clamp(x,k-(f.x*z+w),width-k-f.x*z);
 }
 return [x,y];
}
