export const pageLayers={pdf:'PDF 原文',highlight:'荧光笔',ink:'手写与线条',objects:'插入对象',masks:'复习遮盖'};
const inkLayers=Object.keys(pageLayers).filter(key=>key!=='pdf');
const contentTools=new Set(['image','text','formula','graph','circuit','table','timing','wireLink']);
export const customLayerId=key=>typeof key==='string'&&/^layer-[a-z0-9-]{1,80}$/i.test(key);
export function inkLayerKeys(p){
 const keys=[...inkLayers,...(p.customLayers||[]).filter(layer=>!layer.deleted).map(layer=>layer.id)];
 if(!Array.isArray(p.layerOrder))return keys;
 const available=new Set(keys),ordered=[];
 for(const id of p.layerOrder)if(available.delete(id))ordered.push(id);
 return [...ordered,...available];
}
export function allLayers(p){
 const byId=new Map((p.customLayers||[]).map(layer=>[layer.id,layer]));
 const layers=inkLayerKeys(p).map(id=>byId.get(id)||{id,name:pageLayers[id]});
 if(Number.isInteger(p.source))layers.unshift({id:'pdf',name:pageLayers.pdf});
 return layers;
}
export function strokeLayer(stroke){
 if(stroke.layer)return stroke.layer;
 if((stroke.inkTool||stroke.tool)==='marker')return 'highlight';
 if(stroke.tool==='mask')return 'masks';
 return contentTools.has(stroke.tool)?'objects':'ink';
}
export const layerShown=(p,key)=>p.layers?.[key]?.visible!==false;
export const layerEditable=(p,key)=>key!=='pdf'&&layerShown(p,key)&&!p.layers?.[key]?.locked;
export const editableStroke=(p,s)=>s.tool!=='eraser'&&layerEditable(p,strokeLayer(s));
export function readCustomLayers(value){
 const entries=new Map();
 for(const layer of (Array.isArray(value)?value:[]).slice(0,24)){
  if(customLayerId(layer?.id)&&typeof layer.name==='string'&&layer.name.trim())entries.set(layer.id,{id:layer.id,name:layer.name.trim().slice(0,48)});
 }
 return [...entries.values()];
}
export function readLayers(value,p={}){
 const result={};
 for(const key of ['pdf',...inkLayerKeys(p)]){
  const v=value?.[key];
  if(v&&(v.visible===false||v.locked===true))result[key]={visible:v.visible!==false,locked:key==='pdf'||v.locked===true};
 }
 return result;
}
