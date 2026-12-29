import {uid} from './ui.js';
import {paper,fileURL} from './data.js';
import {importPdf} from './pdf.js';
import {imageOf} from './draw.js';
import {wordPages,slidePages} from './office.js';
import {officeToPdf} from './office-pdf.js';

const contentTypes={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',pdf:'application/pdf'};
const supported=/\.(pdf|png|jpe?g|webp|txt|md|docx|pptx)$/i;
const maxFile=80*1024*1024,maxExpanded=280*1024*1024;
let zipLoader;
function zipEngine(){
 return zipLoader||=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src='./vendor/jszip.min.js';
  script.onload=()=>resolve(window.JSZip);
  script.onerror=()=>{zipLoader=null;reject(Error('ZIP 模块未能加载'))};
  document.head.append(script);
 });
}
function extension(name){return name.split('.').at(-1).toLowerCase()}
const fileLimit=name=>extension(name)==='pdf'?Infinity:maxFile;
function checkSize(file){const limit=fileLimit(file.name);if(file.size>limit)throw Error(file.name+' 超过 '+(limit/1024/1024)+' MiB')}
function zipMetadata(bytes,limit){
 const v=new DataView(bytes);let end=-1;
 for(let i=v.byteLength-22;i>=Math.max(0,v.byteLength-65557);i--){
  if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===v.byteLength){end=i;break}
 }
 if(end<0||v.getUint16(end+4,true)||v.getUint16(end+6,true))throw Error('压缩包损坏或使用分卷格式');
 const count=v.getUint16(end+10,true),size=v.getUint32(end+12,true);let offset=v.getUint32(end+16,true),total=0;
 const stop=offset+size;
 if(count>1200||stop>end)throw Error('压缩包目录无效或文件过多');
 for(let i=0;i<count;i++){
  if(offset+46>stop||v.getUint32(offset,true)!==0x02014b50)throw Error('压缩包目录损坏');
  if(v.getUint16(offset+8,true)&1)throw Error('请先解密压缩包');
  total+=v.getUint32(offset+24,true);
  if(total>limit)throw Error('压缩包解压体积超过限制');
  offset+=46+v.getUint16(offset+28,true)+v.getUint16(offset+30,true)+v.getUint16(offset+32,true);
 }
 if(offset!==stop)throw Error('压缩包目录长度不一致');
}
async function openZip(file,limit){
 checkSize(file);const bytes=await file.arrayBuffer();zipMetadata(bytes,limit);
 const Zip=await zipEngine();return Zip.loadAsync(bytes);
}
function unpackEntry(entry,limit,asBlob=false){
 return new Promise((resolve,reject)=>{
  const chunks=[];let size=0,failed=false;
  const stream=entry.internalStream('uint8array');
  stream.on('data',bytes=>{
   if(failed)return;
   size+=bytes.length;
   if(size>limit){failed=true;stream.pause();reject(Error('解压内容超过限制'));return}
   chunks.push(bytes);
  }).on('error',reject).on('end',()=>{
   if(failed)return;
   if(asBlob){resolve(new Blob(chunks));return}
   const result=new Uint8Array(size);let offset=0;
   for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length}
   resolve(result);
  }).resume();
 });
}
export async function expandFiles(files){
 const entries=[],ignored=[];let total=0;
 for(const file of files){
  checkSize(file);
  if(extension(file.name)!=='zip'){entries.push(file);if(extension(file.name)!=='pdf')total+=file.size;continue}
  const zip=await openZip(file,maxExpanded-total);
  for(const entry of Object.values(zip.files)){
   if(entry.dir||/(^|\/)__MACOSX\//.test(entry.name))continue;
   if(!supported.test(entry.name)){ignored.push(entry.name);continue}
   if(entries.length>=300)throw Error('每次最多导入 300 个文件');
   const blob=await unpackEntry(entry,Math.min(fileLimit(entry.name),maxExpanded-total),true);total+=blob.size;
   const name=entry.name.split('/').at(-1);
   const f=new File([blob],name,{type:contentTypes[extension(name)]||'application/octet-stream'});
   checkSize(f);entries.push(f);
  }
 }
 if(total>maxExpanded||entries.length>300)throw Error('本次导入过大，请分批处理');
 return {entries,ignored};
}
function textPages(text){
 if(!text.trim())throw Error('文档正文为空');
 if(text.length>720000)throw Error('文本过长，请拆分后导入');
 const context=document.createElement('canvas').getContext('2d');context.font='15px sans-serif';
 const chars=text.replace(/\r/g,'').replace(/\t/g,'    ').split('\n').flatMap(line=>{
  const chunks=[];let row='',width=0;
  for(const ch of line){
   const w=context.measureText(ch).width;
   if(width+w>535){chunks.push(row);row='';width=0}
   row+=ch;width+=w;
  }
  return [...chunks,row];
 });
 const pages=[];
 for(let i=0;i<chars.length;i+=33){
  const p=paper();p.strokes=chars.slice(i,i+33).map((text,j)=>({tool:'text',text,x:26,y:35+23*j,fontSize:15,color:'#26364a'}));pages.push(p);
 }
 return pages;
}
async function imagePage(file){
 const source=new File([file],file.name,{type:contentTypes[extension(file.name)]}),src=await fileURL(source),im=await imageOf(src).done;
 const p=paper(),scale=Math.min((p.w-44)/im.width,(p.h-44)/im.height,1);
 const width=im.width*scale,height=im.height*scale;
 p.strokes=[{tool:'image',src,x:(p.w-width)/2,y:(p.h-height)/2,width,height}];return p;
}
export async function readDocument(file,parent,{asPages=false,officeMode='pdf',onSource,onWarning}={}){
 const ext=extension(file.name);
 if(!supported.test(file.name))throw Error('不支持 '+file.name);
 const office=ext==='docx'||ext==='pptx';
 let zip;
 if(office){
  if(officeMode==='pdf'){
   checkSize(file);
   zipMetadata(await file.arrayBuffer(),160*1024*1024);
   await zipEngine();
  }else zip=await openZip(file,160*1024*1024);
 }
 const converted=office&&officeMode==='pdf'?await officeToPdf(file,ext,onWarning):null;
 if(ext==='pdf'||converted){
  const from=converted?new File([converted],file.name.replace(/\.[^.]+$/,'.pdf'),{type:'application/pdf'}):file;
  const doc=await importPdf(from,parent,{onSource});
  if(!asPages)return doc;
  const pdfAssets={},keys=new Map();
  for(const page of doc.pages.filter(page=>Number.isInteger(page.source))){
   const asset=page.pdfAsset?doc.pdfAssets?.[page.pdfAsset]:doc.pdf;
   if(!asset)continue;
   if(!keys.has(asset))keys.set(asset,uid());
   page.pdfAsset=keys.get(asset);pdfAssets[page.pdfAsset]=asset;
  }
  return {pages:doc.pages,pdfAssets};
 } let pages;
 if(ext==='docx'||ext==='pptx'){
  pages=await (ext==='docx'?wordPages:slidePages)(zip,unpackEntry,onWarning);
 }else pages=['png','jpg','jpeg','webp'].includes(ext)?[await imagePage(file)]:textPages(await file.text());
 return {id:uid(),name:file.name.replace(/\.[^.]+$/,''),type:'note',parent,pages,created:Date.now(),updated:Date.now()};
}
