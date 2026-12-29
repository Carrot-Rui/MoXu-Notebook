import {readDeltaFile} from './backup-reader.js';
import {attachmentChunks} from './binary-attachments.js';

const MiB=1024*1024,hashPattern=/^[0-9a-f]{64}$/;
export const transferLimits={commitBytes:128*MiB,assetBytes:1024*MiB,chunkBytes:8*MiB,batchOps:1024,batchBytes:8*MiB};
const validSize=n=>Number.isSafeInteger(n)&&n>=0;
const partsFormat='moxu-delta-parts-1';
function checkParts(meta){
 if(!validSize(meta.size)||!Array.isArray(meta.parts)||!meta.parts.length||
  meta.parts.some(p=>!hashPattern.test(p?.hash)||!validSize(p.size)||!p.size||p.size>transferLimits.assetBytes)||
  meta.parts.reduce((size,part)=>size+part.size,0)!==meta.size)throw Error('分片清单无效');
}
export function checkCatalog(catalog){
 if(!catalog||typeof catalog!=='object'||Array.isArray(catalog))throw Error('附件索引无效');
 for(const [hash,meta] of Object.entries(catalog)){
  if(!hashPattern.test(hash)||typeof meta?.type!=='string'||!validSize(meta.size))throw Error('附件索引无效');
  if(meta.parts!==undefined)checkParts(meta);
  else if(meta.size>transferLimits.assetBytes)throw Error('远端单文件过大，请先在原设备使用分片同步');
 }
}
export function transfer({limits,hashFile,makeFile,read,put,publish,allowed}){
 async function uploadParts(source){
  const parts=[];
  for await(const data of attachmentChunks(source,Math.min(limits.assetBytes,limits.chunkBytes))){
   const hash=await hashFile(data);await put(hash,data);
   parts.push({hash,size:data.size});
  }
  return {size:source.size,parts};
 }
 async function assemble(meta){
  checkParts(meta);
  const pieces=[];
  for(const part of meta.parts){
   if(!allowed())throw Error('请返回书架后继续合并');
   const bytes=await read(part.hash);
   if(bytes?.size!==part.size||await hashFile(bytes)!==part.hash)throw Error('远端分片校验失败：'+part.hash.slice(0,12));
   pieces.push(bytes);
  }
  return new Blob(pieces);
 }
 async function parse(file){
  let pkg=await readDeltaFile(file),size=file.size;
  if(pkg?.format===partsFormat){
   const bytes=await assemble(pkg);
   if(await hashFile(bytes)!==pkg.hash)throw Error('分片增量文件校验失败');
   size=bytes.size;pkg=await readDeltaFile(bytes);
  }
  if(pkg?.format!=='moxu-delta-1'||!Array.isArray(pkg.operations))throw Error('无法读取同步包');
  checkCatalog(pkg.remoteAssets);
  return {pkg,size};
 }
 async function download(hash,meta){
  const blob=meta.parts?await assemble(meta):await read(hash);
  if(!blob||blob.size!==meta.size)throw Error('远端附件不完整：'+hash.slice(0,12));
  return {type:meta.type,data:blob};
 }
 async function upload(pkg){
  const catalog={};
  for(const [hash,{type,data}] of Object.entries(pkg.attachments)){
   if(!hashPattern.test(hash)||!validSize(data?.size))throw Error('本机附件索引无效');
   if(data.size>limits.assetBytes)catalog[hash]={type,...await uploadParts(data)};
   else{await put(hash,data);catalog[hash]={type,size:data.size}}
  }
  function refs(value,used){
   if(!value||typeof value!=='object'||Array.isArray(value)&&typeof value[0]==='number')return;
   if(typeof value.asset==='string'&&value.asset.startsWith('sha256-')){
    const hash=value.asset.slice(7);
    if(catalog[hash])used[hash]=catalog[hash];
   }
   for(const child of Object.values(value))refs(child,used);
  }
  async function send(operations){
   const remoteAssets={};
   for(const op of operations)refs(op.payload,remoteAssets);
   let file=await makeFile({format:'moxu-delta-1',sinceRev:0,toRev:operations.at(-1).rev,operations,attachments:{},remoteAssets});
   if(file.size>limits.commitBytes||operations.length>limits.batchOps){
    if(operations.length>1){
     const half=Math.ceil(operations.length/2);
     await send(operations.slice(0,half));await send(operations.slice(half));return;
    }
    // A single very long stroke cannot be split into independent mutations.
    // Store its bytes as immutable pieces and publish the descriptor last.
    const hash=await hashFile(file);
    file=await makeFile({format:partsFormat,hash,...await uploadParts(file)});
    if(file.size>limits.commitBytes)throw Error('操作分片索引过大，请拆分笔记后重试');
   }
   await publish(await hashFile(file),file,operations);
  }
  if(pkg.operations.length)await send(pkg.operations.map(op=>({...op,synced:false})));
 }
 return {parse,download,upload};
}
