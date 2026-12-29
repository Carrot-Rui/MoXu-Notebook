export function bindPageReorder(list,move){
 let press,frame=0,suppressClickUntil=0;
 const tileAt=(x,y)=>{
  const tile=document.elementFromPoint(x,y)?.closest('.pageTile');
  return list.contains(tile)?tile:null;
 };
 const available=()=>list.isConnected&&list.closest('dialog')?.open;
 function highlight(tile){
  if(press.target===tile)return;
  press.target?.classList.remove('reorderTarget');
  press.target=tile;
  tile?.classList.add('reorderTarget');
 }
 function reset(suppress=false){
  if(!press)return;
  const p=press;press=null;
  clearTimeout(p.timer);cancelAnimationFrame(frame);frame=0;
  p.source.classList.remove('reorderSource');p.target?.classList.remove('reorderTarget');
  if(suppress)suppressClickUntil=performance.now()+400;
 }
 function scrollWhileDragging(){
  frame=0;
  if(!press||press.mode!=='drag')return;
  if(!available()){reset();return}
  const {x,y}=press,box=list.getBoundingClientRect(),edge=30;
  if(x>=box.left&&x<=box.right&&y>=box.top-edge&&y<=box.bottom+edge){
   const delta=y<box.top+edge?-8:y>box.bottom-edge?8:0;
   if(delta)list.scrollTop+=delta;
  }
  highlight(tileAt(x,y));
  frame=requestAnimationFrame(scrollWhileDragging);
 }
 list.addEventListener('pointerdown',event=>{
  const source=event.target.closest('.pageTile');
  if(press||list.dataset.reorder!=='true'||!source||event.target.closest('input,[data-tile-menu]')||event.button!==0)return;
  // A finger swipe uses native kinetic scrolling. Touch users can reorder
  // through each thumbnail's menu; mouse and pen retain hold-to-drag.
  if(event.pointerType==='touch')return;
  suppressClickUntil=0;
  const candidate={source,id:event.pointerId,x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,lastY:event.clientY,type:event.pointerType,mode:'hold'};
  candidate.timer=setTimeout(()=>{
   if(press!==candidate||!available())return reset();
   candidate.mode='drag';source.classList.add('reorderSource');
   if(list.hasPointerCapture(candidate.id)===false&&event.isTrusted)list.setPointerCapture(candidate.id);
   scrollWhileDragging();
  },480);
  press=candidate;
 });
 list.addEventListener('pointermove',event=>{
  if(press?.id!==event.pointerId)return;
  const {clientX:x,clientY:y}=event;
  const deltaY=y-press.lastY;
  press.x=x;press.y=y;press.lastY=y;
  if(press.mode==='hold'&&Math.hypot(x-press.startX,y-press.startY)>9){
   clearTimeout(press.timer);press.mode='pan';
  }
  if(press.mode==='drag')highlight(tileAt(x,y));
  if(press.mode==='pan'&&(press.type==='touch'||press.type==='pen')){
   event.preventDefault();list.scrollTop-=deltaY;
  }
 });
 list.addEventListener('pointerup',event=>{
  if(press?.id!==event.pointerId)return;
  const p=press,target=p.mode==='drag'&&tileAt(event.clientX,event.clientY);
  reset(p.mode!=='hold');
  if(target&&target!==p.source)move(Number(p.source.dataset.pageIndex),Number(target.dataset.pageIndex));
 });
 for(const name of ['pointercancel','lostpointercapture'])list.addEventListener(name,event=>{
  if(press?.id===event.pointerId)reset(press.mode!=='hold');
 });
 list.addEventListener('pointerleave',()=>{
  if(press?.mode==='hold')reset();
 });
 list.addEventListener('contextmenu',event=>{if(event.target.closest('.pageTile'))event.preventDefault()});
 list.addEventListener('click',event=>{
  if(performance.now()<suppressClickUntil&&event.detail){
   event.preventDefault();event.stopPropagation();
  }
 },true);
}
