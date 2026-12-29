export function bindFileGestures(root,{canMove,move,menu}){
 let hold,drag,suppressUntil=0;
 const stopHold=()=>{clearTimeout(hold?.timer);hold=null};
 const cardAt=(x,y)=>document.elementFromPoint(x,y)?.closest('[data-drop-id]');
 const targetAt=(x,y)=>{const target=cardAt(x,y);return target&&canMove(drag.id,target.dataset.dropId||null)?target:null};
 function highlight(target){
  drag.target?.classList.remove('dropReady');
  drag.target=target;
  target?.classList.add('dropReady');
 }
 function finish(){
  if(!drag)return;
  highlight(null);drag.source.classList.remove('dragging');drag.ghost?.remove();drag=null;
 }
 function blockClick(){suppressUntil=performance.now()+400}
 root.addEventListener('click',e=>{
  if(performance.now()<suppressUntil&&e.target.closest('[data-open],[data-folder],[data-nav]')){
   e.preventDefault();e.stopPropagation();
  }
 },true);
 root.addEventListener('contextmenu',e=>{
  const card=e.target.closest('[data-file-id]');if(!card)return;
  e.preventDefault();stopHold();menu(card.dataset.fileId);
 });
 root.addEventListener('pointerdown',e=>{
  const card=e.target.closest('[data-file-id]');
  if(!card||e.button!==0||e.target.closest('[data-options],.selectCard'))return;
  if(drag?.pointer!==undefined&&drag.pointer!==e.pointerId){stopHold();finish();return}
  stopHold();
  const handle=e.pointerType==='touch'&&card.dataset.trashed!=='true'?e.target.closest('[draggable=true]'):null;
  if(handle){
   drag={id:card.dataset.fileId,source:card,pointer:e.pointerId,x:e.clientX,y:e.clientY,began:performance.now()};
   handle.setPointerCapture(e.pointerId);
  }
  const id=card.dataset.fileId;
  hold={x:e.clientX,y:e.clientY,pointer:e.pointerId,timer:setTimeout(()=>{
   finish();stopHold();blockClick();menu(id);
  },520)};
 });
 // Let an immediate vertical swipe scroll. A sideways motion or a brief hold
 // before moving picks up the book; a stationary long press opens its menu.
 function wantsTouchDrag(x,y){
  if(!drag||drag.pointer===undefined)return false;
  if(drag.ghost)return true;
  const dx=x-drag.x,dy=y-drag.y;
  return Math.hypot(dx,dy)>=8&&(Math.abs(dx)>Math.abs(dy)||performance.now()-drag.began>=180);
 }
 root.addEventListener('touchmove',e=>{
  const finger=e.touches[0];
  if(e.touches.length===1&&e.cancelable&&wantsTouchDrag(finger.clientX,finger.clientY))e.preventDefault();
 },{passive:false});
 root.addEventListener('pointermove',e=>{
  if(hold?.pointer===e.pointerId&&Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>8)stopHold();
  if(drag?.pointer!==e.pointerId)return;
  if(!drag.ghost&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<8)return;
  if(!drag.ghost){
   if(!wantsTouchDrag(e.clientX,e.clientY)){finish();return}
   drag.ghost=document.createElement('div');drag.ghost.className='fileGhost';
   drag.ghost.textContent=drag.source.querySelector('strong').textContent;
   root.append(drag.ghost);drag.source.classList.add('dragging');
  }
  drag.ghost.style.transform='translate('+(e.clientX+12)+'px,'+(e.clientY+12)+'px)';
  highlight(targetAt(e.clientX,e.clientY));
  const area=document.elementFromPoint(e.clientX,e.clientY)?.closest('.bodyArea,.tree');
  if(area){
   const b=area.getBoundingClientRect();
   if(e.clientY>b.bottom-28)area.scrollTop+=16;
   if(e.clientY<b.top+28)area.scrollTop-=16;
  }
 });
 root.addEventListener('pointerup',e=>{
  stopHold();if(drag?.pointer!==e.pointerId)return;
  const id=drag.id,target=drag.ghost&&targetAt(e.clientX,e.clientY);
  if(drag.ghost)blockClick();
  finish();if(target)move(id,target.dataset.dropId||null);
 });
 root.addEventListener('pointercancel',()=>{stopHold();finish()});
 root.addEventListener('dragstart',e=>{
  const source=e.target.closest('[data-file-id]');if(!source||source.dataset.trashed==='true')return;
  stopHold();finish();drag={id:source.dataset.fileId,source};source.classList.add('dragging');
  e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',drag.id);
 });
 root.addEventListener('dragover',e=>{
  if(!drag||drag.pointer!==undefined)return;
  const target=targetAt(e.clientX,e.clientY);highlight(target);
  if(target){e.preventDefault();e.dataTransfer.dropEffect='move'}
 });
 root.addEventListener('drop',e=>{
  if(!drag||drag.pointer!==undefined)return;
  const target=targetAt(e.clientX,e.clientY),id=drag.id;
  e.preventDefault();finish();if(target)move(id,target.dataset.dropId||null);
 });
 root.addEventListener('dragend',finish);
}
