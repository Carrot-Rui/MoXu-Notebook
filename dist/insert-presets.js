import {circuitGroups} from './circuits.js';

export const favoriteLimit=5;
export const emptyPresets=()=>({custom:[],favorites:{}});
export const isPicture=src=>typeof src==='string'&&/^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/i.test(src);
const sizeValid=v=>Number.isFinite(v)&&v>0&&v<=4096;
const validImage=v=>isPicture(v?.src)&&sizeValid(v.width)&&sizeValid(v.height);
const validName=v=>typeof v==='string'&&v.trim()&&v.length<=60;
export const validCustom=v=>validImage(v)&&validName(v.name)&&/^custom-[\w-]{1,80}$/.test(v.kind);
const builtIn=new Set(Object.values(circuitGroups).flatMap(([,list])=>Object.keys(list)));
const validAngle=v=>[0,90,180,270].includes(v);
export function readPresets(data){
 const out=emptyPresets();
 if(Array.isArray(data?.custom))for(const row of data.custom){
  if(validCustom(row)&&!out.custom.some(s=>s.kind===row.kind))out.custom.push({kind:row.kind,src:row.src,name:row.name,width:row.width,height:row.height});
 }
 const customKeys=new Set(out.custom.map(o=>o.kind));
 const sections={
  graph:v=>typeof v.text==='string'&&v.text.length<=1000&&Array.isArray(v.range)&&v.range.length===4&&v.range.every(Number.isFinite)&&v.range[0]<v.range[1]&&v.range[2]<v.range[3],
  formula:v=>typeof v.text==='string'&&v.text.length<=1000,
  text:v=>typeof v.text==='string'&&v.text.length<=1000,
  table:v=>typeof v.text==='string'&&v.text.length<=6000,
  timing:v=>typeof v.text==='string'&&v.text.length<=6000,
  image:validImage,
  circuit:v=>(builtIn.has(v.kind)||customKeys.has(v.kind))&&validAngle(v.angle)
 };
 for(const [key,valid] of Object.entries(sections)){
  const rows=data?.favorites?.[key];
  if(Array.isArray(rows))out.favorites[key]=rows.filter(row=>validName(row?.label)&&row.value&&valid(row.value)).slice(0,favoriteLimit);
 }
 return out;
}
