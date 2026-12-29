// This layer only exists while a visible source PDF is decoding. The shimmer
// runs on the compositor so waiting for PDF.js never schedules ink repaints.
export function updatePdfPlaceholder(asset, wetCanvas, pageRect, viewport) {
 const x=Math.max(0,pageRect.x), y=Math.max(0,pageRect.y);
 const width=Math.min(viewport.width,pageRect.x+pageRect.width)-x;
 const height=Math.min(viewport.height,pageRect.y+pageRect.height)-y;
 if (asset.image || asset.failed || width<=0 || height<=0) {
  clearPdfPlaceholder(asset);
  return;
 }
 let node=asset.placeholder;
 if (!node) {
  node=document.createElement('div');
  node.className='pdfPageSkeleton skeleton';
  node.setAttribute('aria-hidden','true');
  node.innerHTML='<span class="pdfLoadingLines"><i></i><i></i><i></i></span>';
  wetCanvas.before(node);
  asset.placeholder=node;
 }
 node.style.transform='translate('+x+'px,'+y+'px)';
 node.style.width=width+'px';
 node.style.height=height+'px';
}

export function clearPdfPlaceholder(asset) {
 asset.placeholder?.remove();
 asset.placeholder=null;
}

// Decode before replacing the existing paper preview. Cached images and error
// cases both settle the loading state.
export async function revealPageThumbnail(holder,src) {
 const image=new Image();
 image.alt='';image.draggable=false;
 if (image.decode) {
  image.src=src;
  await image.decode();
 } else {
  await new Promise((resolve,reject)=>{
   image.onload=resolve;image.onerror=reject;image.src=src;
  });
 }
 if (!holder.isConnected) return;
 image.className='pageImageReady';
 holder.replaceChildren(image);
 holder.classList.remove('skeleton');
}
