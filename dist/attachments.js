import {isManagedPdf} from './managed-pdf.js';
import {uid} from './ui.js';

import {decodeBase64,fileURL} from './binary-attachments.js';
export {decodeBase64,fileURL};
export function pdfBlob(value){
 if(value instanceof Blob)return value;
 if(typeof value==='string'&&value)return new Blob([decodeBase64(value)],{type:'application/pdf'});
 throw Error('缺少原始 PDF 文件');
}
const imagePattern=/^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/i;
const chunkBytes=8*1024*1024;
const refId=v=>v&&typeof v==='object'&&typeof v.asset==='string'?v.asset:null;
const mapValues=(object,fn)=>Object.fromEntries(Object.entries(object).map(([k,v])=>[k,fn(v,k)]));

function mapPage(p,convert){
 const copy={...p,strokes:p.strokes.map(s=>s.src?{...s,src:convert(s.src,'image')}:s)};
 if(p.recordings)copy.recordings=p.recordings.map(r=>({...r,blob:convert(r.blob,'audio',r.mimeType)}));
 if(p.template)copy.template=convert(p.template,'image');
 return copy;
}
function mapDoc(doc,convert){
 const copy={...doc};
 for(const key of ['coverImage','thumb'])if(doc[key])copy[key]=convert(doc[key],'image');
 if(doc.pdf)copy.pdf=convert(doc.pdf,'pdf');
 if(doc.pdfAssets)copy.pdfAssets=mapValues(doc.pdfAssets,v=>convert(v,'pdf'));
 return copy;
}
function mapPresets(presets,convert){
 if(!presets)return presets;
 return {custom:(presets.custom||[]).map(p=>({...p,src:convert(p.src,'image')})),
  favorites:mapValues(presets.favorites||{},(rows,key)=>key==='image'?rows.map(r=>({...r,value:{...r.value,src:convert(r.value.src,'image')}})):rows)};
}
export function attachmentCodec(){
 const blobIds=new WeakMap(),imageIds=new Map(),managedIds=new Map();
 const known=new Set();
 function pack(referenced){
  const pending=new Map();
  // A bounded shelf preview lives in the file row. Replacing it is atomic
  // and never allocates a new global attachment for each autosave.
  function preview(value){
   if(typeof value==='string'&&value.length<=96*1024&&imagePattern.test(value))return value;
   return convert(value,'image');
  }
  const convert=(value,type,mimeType)=>{
   if(type==='pdf'&&isManagedPdf(value)){
    const id=managedIds.get(value.fileId)||value.fileId;referenced?.add(id);
    if(!known.has(id))pending.set(id,{id,managed:value});
    return {asset:id};
   }
   const prior=refId(value);if(prior){referenced?.add(prior);return value}
   const key=value instanceof Blob?blobIds:imageIds;
   let id=key.get(value);
   if(!id){id=uid();key.set(value,id);if(key===imageIds&&imageIds.size>4096)imageIds.delete(imageIds.keys().next().value)}
   referenced?.add(id);
   if(!known.has(id)&&!pending.has(id)){
    let blob;
    if(type==='pdf')blob=pdfBlob(value);
    else if(type==='audio'){
     blob=value instanceof Blob?value:new Blob([decodeBase64(value)],{type:mimeType||'audio/webm'});
     if(!blob.size)throw Error('录音附件为空');
    }
    else{
     const result=typeof value==='string'&&imagePattern.exec(value);
     if(!result)throw Error('图片附件无效');
     blob=new Blob([decodeBase64(result[2])],{type:result[1]});
    }
    pending.set(id,{id,blob});
   }
   return {asset:id};
  };
  return {
   document:d=>{
    const {thumb,...rest}=d,packed=mapDoc(rest,convert);
    if(thumb)packed.thumb=preview(thumb);
    return packed;
   },page:p=>mapPage(p,convert),presets:p=>mapPresets(p,convert),
   meta:d=>d.thumb?{...d,thumb:preview(d.thumb)}:d,
   write:store=>pending.forEach(asset=>{
    const {id,blob}=asset;
    if(asset.managed){store.put(asset);return}
    if(blob.size<=chunkBytes){store.put(asset);return}
    const chunks=Math.ceil(blob.size/chunkBytes);
    store.put({id,chunks,type:blob.type});
    for(let i=0;i<chunks;i++)store.put({id:id+'!'+i,blob:blob.slice(i*chunkBytes,(i+1)*chunkBytes)});
   }),
   committed:()=>{pending.forEach(({id})=>known.add(id));pending.clear()}
  };
 }
 function hydrate(rows){
  const assets=new Map(rows.map(r=>[r.id,r.managed||r.blob])),urls=new Map();
  for(const row of rows){
   if(row.id.includes('!'))continue;
   if(isManagedPdf(row.managed)){
    known.add(row.id);const key=row.managed.fileId;
    if(!managedIds.has(key)||row.id===key)managedIds.set(key,row.id);
    continue;
   }
   let blob=row.blob;
   if(row.chunks){
    const chunks=Array.from({length:row.chunks},(_,i)=>assets.get(row.id+'!'+i));
    if(chunks.some(part=>!(part instanceof Blob)))throw Error('附件分片缺失');
    blob=new Blob(chunks,{type:row.type});assets.set(row.id,blob);
   }
   if(!(blob instanceof Blob))throw Error('附件无法读取');
   known.add(row.id);blobIds.set(blob,row.id);
  }
  const image=(v)=>{
   const id=refId(v);
   if(!id)return Promise.resolve(v);
   if(!urls.has(id)){
    const blob=assets.get(id);
    if(!blob)return Promise.reject(Error('找不到图片附件 '+id));
    urls.set(id,fileURL(blob).then(url=>{imageIds.set(url,id);return url}));
   }
   return urls.get(id);
  };
  return {
   async document(d){
    const copy={...d};
    for(const k of ['thumb','coverImage'])if(d[k])copy[k]=await image(d[k]);
    const pdf=v=>{
     if(isManagedPdf(v))return v;
     const id=refId(v);if(!id)return pdfBlob(v);
     if(!assets.has(id))throw Error('找不到 PDF 附件 '+id);
     return assets.get(id);
    };
    if(d.pdf)copy.pdf=pdf(d.pdf);
    if(d.pdfAssets)copy.pdfAssets=mapValues(d.pdfAssets,pdf);
    return copy;
   },
   async page(p){
    const [template,strokes]=await Promise.all([image(p.template),Promise.all(p.strokes.map(async s=>s.src?{...s,src:await image(s.src)}:s))]);
    const page={...p,template,strokes};
    if(p.recordings)page.recordings=p.recordings.map(r=>{
     const id=refId(r.blob),blob=id?assets.get(id):r.blob;
     if(!(blob instanceof Blob))throw Error('找不到录音附件');
     return {...r,blob};
    });
    return page;
   },
   async presets(p){
    if(!p)return p;
    const custom=await Promise.all((p.custom||[]).map(async s=>({...s,src:await image(s.src)})));
    const favorites={...p.favorites};
    if(favorites.image)favorites.image=await Promise.all(favorites.image.map(async s=>({...s,value:{...s.value,src:await image(s.value.src)}})));
    return {custom,favorites};
   }
  };
 }
 return {pack,hydrate,forget(id){
  known.delete(id);
  for(const [url,key] of imageIds)if(key===id)imageIds.delete(url);
  for(const [file,key] of managedIds)if(key===id)managedIds.delete(file);
 }};
}
