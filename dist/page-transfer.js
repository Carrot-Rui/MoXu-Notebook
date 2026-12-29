import {pdfSource} from './pdf.js';
import {uid} from './ui.js';

export function copyPagesForMove(source,pages,target){
 const assets={...target.pdfAssets};
 const keys=new Map(Object.entries(assets).map(([key,blob])=>[blob,key]));
 const movedIds=new Map(pages.map(page=>[page.id,uid()]));
 const copies=pages.map(page=>{
  const copy=structuredClone(page);copy.id=movedIds.get(page.id);delete copy.inkToken;
  for(const key of ['chapterParent','bookmarkParent']){
   if(copy[key])copy[key]=movedIds.get(copy[key])||'';
  }
  for(const stroke of copy.strokes){
   const origin=stroke.origin;
   if(origin?.doc===source.id&&movedIds.has(origin.page))stroke.origin={...origin,doc:target.id,page:movedIds.get(origin.page)};
  }
  if(Number.isInteger(page.source)){
   const {pdf}=pdfSource(source,page);
   if(!pdf)throw Error('找不到所选 PDF 页的原件');
   if(!keys.has(pdf)){const key=uid();keys.set(pdf,key);assets[key]=pdf}
   copy.pdfAsset=keys.get(pdf);
  }
  return copy;
 });
 return {pages:target.pages.concat(copies),pdfAssets:assets};
}
