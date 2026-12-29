import {diff} from './ink-sync.js';
import {uid} from './ui.js';

// Only changed fields are copied. Repainting a 12,000-point stroke or moving a
// full-resolution image should never write the unchanged geometry to storage.
const layerFields=['layers','layerOrder','activeLayer','customLayers'];
export function inkEdit(page,changes,token){
 const remove=(changes.removed||[]).map(({stroke})=>stroke.id);
 const add=(changes.added||[]).map(({stroke,index})=>{
  stroke.id||=uid();
  return {stroke,index};
 });
 const update=[];
 for(const {before,after} of changes.updated||[]){
  const patch=diff(before,after);
  if(patch)update.push({id:after.id,...patch});
 }
 const fields={};
 if(changes.layersChanged)for(const key of layerFields)fields[key]=page[key]??null;
 if(page.ocr)fields.ocr=page.ocr;
 return {token,remove,add,update,fields};
}
const reserved=new Set(['id','updatedAt','deleted','__proto__','constructor','prototype']);
function validKey(key){return typeof key==='string'&&!reserved.has(key)}
export function replayEdits(page,record){
 const edits=record.edits;
 if(!Array.isArray(edits)||!edits.length||edits.at(-1).token!==record.token)return null;
 const start=page.inkToken==null||page.inkToken===record.base?0:edits.findIndex(edit=>edit.token===page.inkToken)+1;
 if(!start&&(page.inkToken??null)!==record.base)return null;
 const draft={...page,inkToken:record.token,strokes:structuredClone(page.strokes)};
 for(const {remove,add,update,fields} of edits.slice(start)){
  const dropped=new Set(remove);
  if(dropped.size){
   draft.strokes=draft.strokes.filter(s=>!dropped.delete(s.id));
   if(dropped.size)return null;
  }
  for(const {stroke,index} of [...add].sort((a,b)=>a.index-b.index)){
   if(!stroke?.id||!Number.isSafeInteger(index)||index<0||index>draft.strokes.length)return null;
   draft.strokes.splice(index,0,stroke);
  }
  const byId=new Map(draft.strokes.map(s=>[s.id,s]));
  if(byId.size!==draft.strokes.length)return null;
  for(const patch of update){
   const target=byId.get(patch.id);
   if(!target||!Object.keys(patch.set).every(validKey)||!((patch.unset||[]).every(validKey)))return null;
   Object.assign(target,patch.set);
   for(const key of patch.unset||[])delete target[key];
  }
  for(const [key,value] of Object.entries(fields)){
   if(!layerFields.includes(key)&&key!=='ocr')return null;
   if(value==null)delete draft[key];else draft[key]=value;
  }
 }
 return draft;
}
