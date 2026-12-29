import {layerShown} from './layers.js';
import {drawWarmedInk,warm,paperBg,bounds} from './draw.js';
import {renderPdf,pdfContentWidth} from './pdf.js';

export async function thumbnailFor(doc,p=doc.pages[0],{width=240,height=320,quality=.80}={}){
 const ready=await warm(p);
 const bg=Number.isInteger(p.source)&&layerShown(p,'pdf')?await renderPdf(doc,p,Math.max(180,width,height)):null;
 const c=document.createElement('canvas');c.width=width;c.height=height;
 const ink=document.createElement('canvas');ink.width=c.width;ink.height=c.height;
 const ctx=c.getContext('2d'),k=ink.getContext('2d');
 let box=[0,0,p.w,p.h];
 const live=p.strokes.filter(s=>!s.deleted);
 if(p.type==='infinite'&&live.length)box=live.map(bounds).reduce(([x,y,r,b],q)=>[Math.min(x,q[0]-8),Math.min(y,q[1]-8),Math.max(r,q[2]+8),Math.max(b,q[3]+8)],[Infinity,Infinity,-Infinity,-Infinity]);
 const [l,t,r,b]=box,scale=Math.min(c.width/(r-l),c.height/(b-t));
 ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
 for(const target of [ctx,k])target.setTransform(scale,0,0,scale,(c.width-(r-l)*scale)/2-l*scale,(c.height-(b-t)*scale)/2-t*scale);
 paperBg(ctx,p,box,ready);
 if(bg)ctx.drawImage(bg,0,0,pdfContentWidth(p),p.h);
 drawWarmedInk(k,p,ready);
 ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(ink,0,0);
 return c.toDataURL('image/jpeg',quality);
}
