import {uid} from './ui.js';
import {layerShown,strokeLayer} from './layers.js';

const requests=new Map();
const inkTools=new Set(['pen','fountain','ball','brush','pencil']);
export function handwritingAvailable(){return typeof globalThis.MoxuInk?.request==='function'}
function nativeRequest(action,language,strokes=[]){
 if(!handwritingAvailable())return Promise.reject(Error('手写识别需要带本地识别组件的安卓安装包'));
 globalThis.moxuInkResult=(id,response)=>{
  const job=requests.get(id);if(!job)return;
  clearTimeout(job.timer);requests.delete(id);
  if(response.ok)job.resolve(response);else job.reject(Object.assign(Error(response.message||'手写识别失败'),{code:response.code}));
 };
 const id=uid();
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{requests.delete(id);reject(Error('设备响应超时，请重试'))},action==='download'?180000:60000);
  requests.set(id,{resolve,reject,timer});
  try{globalThis.MoxuInk.request(id,action,language,JSON.stringify(strokes))}
  catch(err){clearTimeout(timer);requests.delete(id);reject(err)}
 });
}
export const prepareInkModel=language=>nativeRequest('download',language);
export function prepareInk(page,selection){
 let previousEnd=0,count=0,box=[Infinity,Infinity,-Infinity,-Infinity];
 const strokes=[];
 for(const s of selection?.length?selection:page.strokes){
  if(!inkTools.has(s.tool)||s.deleted||!s.points?.length||!layerShown(page,strokeLayer(s)))continue;
  if(strokes.length>=2048||count+s.points.length>65000)throw Error('笔迹较多，请用套索选取一行文字或一道公式');
  const [a,b,c,d,e,f]=s.matrix||[1,0,0,1,0,0],start=previousEnd;
  const points=s.points.map(([xx,yy,pressure,t],i)=>{
   const x=a*xx+c*yy+e,y=b*xx+d*yy+f;
   previousEnd=Math.max(previousEnd,start+(Number.isFinite(t)?t:i*8));
   box=[Math.min(box[0],x),Math.min(box[1],y),Math.max(box[2],x),Math.max(box[3],y)];
   return [x,y,Math.round(previousEnd)];
  });
  count+=points.length;previousEnd+=30;strokes.push({points});
 }
 if(!strokes.length)throw Error('请书写一行文字或用套索选取已有笔迹');
 return {strokes,box};
}
// Segment handwriting by horizontal writing lines only in text mode. Formula mode needs
// the untouched vertical relationship between the numerator, denominator and exponents.
function writingLines(strokes){
 const entries=strokes.map((s,order)=>{
  const box=s.points.reduce(([l,t,r,b],[x,y])=>[Math.min(l,x),Math.min(t,y),Math.max(r,x),Math.max(b,y)],[Infinity,Infinity,-Infinity,-Infinity]);
  return {s,box,order};
 });
 const heights=entries.map(({box})=>box[3]-box[1]).filter(h=>h>0).sort((a,b)=>a-b);
 const typical=Math.max(1,heights[Math.floor(heights.length*.65)]||1),lines=[];
 for(const entry of entries.sort((a,b)=>(a.box[1]+a.box[3])-(b.box[1]+b.box[3]))){
  const [l,t,r,b]=entry.box,last=lines.at(-1);
  if(last&&t<=last.box[3]+typical*.32){
   last.box=[Math.min(last.box[0],l),Math.min(last.box[1],t),Math.max(last.box[2],r),Math.max(last.box[3],b)];
   last.entries.push(entry);
  }else lines.push({entries:[entry],box:[l,t,r,b]});
 }
 return lines.map(({entries,box})=>({strokes:entries.sort((a,b)=>a.order-b.order).map(e=>e.s),box}));
}
export async function recognizeInk(page,selected,language){
 const ink=prepareInk(page,selected);
 const groups=language==='math'?[ink]:writingLines(ink.strokes);
 const lines=[];
 for(const {strokes,box} of groups){
  const {text}=await nativeRequest('recognize',language,strokes);
  if(text)lines.push({text,box,breakAfter:true});
 }
 return {text:lines.map(row=>row.text).join('\n'),lines};
}
