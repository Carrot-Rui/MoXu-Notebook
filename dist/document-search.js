import {layerShown,strokeLayer} from './layers.js';
import {withPdf,pdfSource,isPdfPage} from './pdf.js';
import {bounds} from './draw.js';

const textCache=new WeakMap();
export function matchText(text,query,fuzzy=false){
 if(!query)return [];
 const normalize=s=>s.normalize('NFKC').toLocaleLowerCase();
 if(!fuzzy){
  const out=[];for(let start=0;(start=text.indexOf(query,start))!==-1;start+=query.length)out.push([start,start+query.length]);
  return out;
 }
 const wanted=Array.from(normalize(query)).filter(c=>!/[\s\p{P}]/u.test(c)).join('');
 if(!wanted)return [];
 let flat='',offset=0;const starts=[],ends=[];
 for(const original of text){
  for(const c of normalize(original)){
   if(!/[\s\p{P}]/u.test(c)){
    flat+=c;
    for(let j=0;j<c.length;j++){starts.push(offset);ends.push(offset+original.length)}
   }
  }
  offset+=original.length;
 }
 const out=[];
 for(const [a,b] of matchText(flat,wanted))out.push([starts[a],ends[b-1]]);
 return out;
}
async function originalText(doc,p){
 if(!isPdfPage(p))return [];
 if(!textCache.has(p))textCache.set(p,withPdf(pdfSource(doc,p),async pdf=>{
  const source=await pdf.getPage(p.source+1);
  const viewport=source.getViewport({scale:1}),content=await source.getTextContent();
  return content.items.filter(item=>item.str).map(item=>{
   const t=item.transform,[x,y]=viewport.convertToViewportPoint(t[4],t[5]);
   const height=Math.max(2,item.height||Math.hypot(t[2],t[3]));
   const [endX,endY]=viewport.convertToViewportPoint(t[4]+(t[0]||0),t[5]+(t[1]||0)),horizontal=Math.abs(endX-x)>=Math.abs(endY-y);
   const extent=item.width||height*item.str.length;
   const box=horizontal?[Math.min(x,x+Math.sign(endX-x||1)*extent),y-height,Math.max(x,x+Math.sign(endX-x||1)*extent),y+height*.2]:[x-height,Math.min(y,y+Math.sign(endY-y||1)*extent),x+height*.2,Math.max(y,y+Math.sign(endY-y||1)*extent)];
   return {text:item.str,box,vertical:!horizontal,breakAfter:item.hasEOL};
  });
 }).catch(e=>{textCache.delete(p);throw e}));
 return textCache.get(p);
}
export async function searchPage(doc,p,query,fuzzy){
 const indexed=(p.ocr||[]).filter(row=>row.text&&Array.isArray(row.box)&&row.box.length===4);
 let printed=[];
 if(layerShown(p,'pdf')){
  try{printed=await originalText(doc,p)}
  catch(err){if(!indexed.length)throw err}
 }
 const editable=p.strokes.filter(s=>!s.deleted&&(s.tool==='text'||s.tool==='formula')&&layerShown(p,strokeLayer(s))).map(s=>({text:s.text||s.tex||'',box:bounds(s),breakAfter:true}));
 const hits=[printed,editable,indexed].flatMap(parts=>{
  const starts=[],text=parts.map(({text,breakAfter})=>text+(breakAfter?'\n':'')).join('');
  let start=0;
  for(const part of parts){starts.push(start);start+=part.text.length+(part.breakAfter?1:0)}
  return matchText(text,query,fuzzy).slice(0,100).map(([a,b])=>{
   const boxes=[];
   let lo=0,hi=starts.length;
   while(lo<hi){const mid=(lo+hi)>>1;if(starts[mid]+parts[mid].text.length<=a)lo=mid+1;else hi=mid}
   for(let i=lo;i<parts.length&&starts[i]<b;i++){
    const p=parts[i];
    const start=starts[i],from=Math.max(0,a-start),to=Math.min(p.text.length,b-start);
    if(to<=from)continue;
    const [l,t,r,d]=p.box,x=from/p.text.length,y=to/p.text.length;
    boxes.push(p.vertical?[l,t+(d-t)*x,r,t+(d-t)*y]:[l+(r-l)*x,t,l+(r-l)*y,d]);
   }
   return {boxes,matched:text.slice(a,b),snippet:text.slice(Math.max(0,a-14),b+14).replace(/\s+/g,' ')};
  }).filter(hit=>hit.boxes.length);
 });
 // A scan may contain both a PDF text layer and an OCR index of the same words.
 // Keep separate occurrences on the page and suppress the same match at the same location.
 const result=[];
 for(const hit of hits){
  const sameLocation=other=>{
   if(other.matched!==hit.matched)return false;
   const [l,t,r,b]=hit.boxes[0],[x,y,u,v]=other.boxes[0];
   const overlap=Math.max(0,Math.min(r,u)-Math.max(l,x))*Math.max(0,Math.min(b,v)-Math.max(t,y));
   const smaller=Math.min((r-l)*(b-t),(u-x)*(v-y));
   return smaller>0&&overlap/smaller>.8;
  };
  if(!result.some(sameLocation))result.push(hit);
 }
 return result;
}
