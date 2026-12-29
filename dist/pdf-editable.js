import {validateBackup} from './data.js';
import {inkLayerKeys,layerShown,strokeLayer} from './layers.js';

const signature='Moxu editable PDF v1';
const manifestName='moxu-editable-v1.json',originalName='moxu-original-v1.pdf';
const archiveType='application/json';

function snapshotPage(page,source){
 const copy={...page},keys=inkLayerKeys(page).filter(key=>layerShown(page,key));
 copy.customLayers=(page.customLayers||[]).filter(layer=>keys.includes(layer.id));
 copy.layers=Object.fromEntries(Object.entries(page.layers||{}).filter(([key])=>keys.includes(key)));
 if(!keys.includes(copy.activeLayer))delete copy.activeLayer;
 copy.strokes=page.strokes.flatMap(stroke=>{
  if(stroke.deleted)return [];
  if(stroke.tool!=='eraser'){
   if(!keys.includes(strokeLayer(stroke)))return [];
   // Audio belongs to notebook backups. An editable PDF embeds only visible content.
   const {audioId,audioOffsetMs,...visible}=stroke;
   return [visible];
  }
  const affected=stroke.eraseLayers?.filter(key=>keys.includes(key));
  return affected&&!affected.length?[]:[affected?{...stroke,eraseLayers:affected}:stroke];
 });
 delete copy.inkLayers;
 delete copy.strokeTombstones;
 delete copy.recordings;
 delete copy.ocr;
 delete copy.inkToken;
 delete copy.pdfAsset;
 if(source===undefined){
  delete copy.source;delete copy.pdfMargin;
  if(copy.type==='pdf')copy.type='blank';
 }else copy.source=source;
 return copy;
}

export async function attachEditable(out,lib,doc,prepared,originalFor,windowed){
 const {PDFDocument}=lib;
 const pages=[],original=await PDFDocument.create(),indicesBySource=new Map(),outline=[];
 // copyPages shares the object graph within a batch. Copy each input once so
 // repeated fonts and images aren't embedded again on every original page.
 for(const [blob,batch] of prepared){
  const indices=[...batch.numbers],copies=await original.copyPages(batch.source,indices);
  const known=new Map();indicesBySource.set(blob,known);
  for(const [i,copy] of copies.entries()){
   known.set(indices[i],original.getPageCount());
   original.addPage(copy);
  }
 }
 for(const page of doc.pages){
  let source;
  if(Number.isInteger(page.source)&&layerShown(page,'pdf')){
   source=indicesBySource.get(originalFor(page)).get(page.source);
   if(!page.pdfAsset)for(const row of doc.detectedOutline||[])if(row.source===page.source)outline.push({...row,source});
  }
  pages.push(snapshotPage(page,source));
 }
 const record={id:'moxu-document',name:doc.name||'墨序笔记',type:original.getPageCount()?'pdf':'note',parent:null,pages,detectedOutline:outline};
 const json=new TextEncoder().encode(JSON.stringify(record));
 out.setSubject(signature);
 await out.attach(json,manifestName,{mimeType:archiveType});
 if(original.getPageCount()){
  if(windowed)await windowed.attachWindowedOriginal(lib,out,await windowed.saveWindowedPdf(lib,original),originalName);
  else await out.attach(await original.save(),originalName,{mimeType:'application/pdf'});
 }
}

export async function readEditable(pdf){
 const {info}=await pdf.getMetadata();
 if(info?.Subject!==signature)return null;
 const attachments=await pdf.getAttachments();
 const find=name=>Object.values(attachments||{}).find(file=>file.filename===name)?.content;
 const metadata=find(manifestName);
 if(!metadata||metadata.byteLength>128*1024*1024)return null;
 const record=JSON.parse(new TextDecoder().decode(metadata)),raw=find(originalName);
 if(!record||!['pdf','note'].includes(record.type)||record.type==='pdf'&&!raw)return null;
 const {items:[doc]}=validateBackup({items:[{...record,parent:null,pdf:raw?new Blob([raw],{type:'application/pdf'}):undefined,pdfAssets:undefined}]});
 if(doc.pages.length!==pdf.numPages)return null;
 doc.detectedOutline=(Array.isArray(doc.detectedOutline)?doc.detectedOutline:[]).slice(0,300).filter(row=>Number.isInteger(row?.source)&&row.source>=0&&typeof row.title==='string');
 return doc;
}
