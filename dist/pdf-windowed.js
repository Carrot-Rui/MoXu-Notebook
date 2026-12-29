// Adapter for the bundled pdf-lib parser/writer. Parse dictionaries and object
// streams normally, but keep binary page resources as ranges until the writer
// actually needs a referenced page. Do not patch library prototypes.
import {pdfWindow,pdfRangeSize,localPdfFile} from './managed-pdf.js';

class SourceRange {
 constructor(source,start,end){this.source=source;this.start=start;this.length=end-start}
 // PDFRawStream.clone() copies the contents via slice(). Ranges are immutable.
 slice(){return this}
 async blob(){
  if(this.source instanceof Blob)return this.source.slice(this.start,this.start+this.length);
  // The visible and embedded copies can share immutable native slices. This
  // cache belongs only to the open document and dies with the export.
  if(this.cached)return this.cached;
  const parts=[],end=this.start+this.length;
  for(let at=this.start;at<end;at+=pdfRangeSize){
   const data=await pdfWindow(this.source,at,Math.min(end,at+pdfRangeSize));
   parts.push(new Blob([data]));
  }
  this.cached=new Blob(parts);
  return this.cached;
 }
}
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
const tooComplex=()=>Error('PDF 内部结构过大，无法安全生成矢量文件。请使用扁平导出或拆分原件。');

// A stream length may be an indirect reference stored *after* the bytes.
// Consult the last cross-reference table lazily. Searching for "endstream"
// inside binary data can truncate a real resource or reread it many times.
async function lengthIndex(lib,source){
 const tail=await pdfWindow(source,Math.max(0,source.size-65536),source.size);
 const footer=new TextDecoder('latin1').decode(tail);
 const start=Number(/startxref\s+(\d+)\s+%%EOF/.exec(footer.slice(footer.lastIndexOf('startxref')))?.[1]);
 const size=source.size-start;
 if(!Number.isSafeInteger(start)||start<0||size<=0||size>8*1024*1024)return new Map();
 const data=new Uint8Array(size);
 for(let at=start;at<source.size;at+=pdfRangeSize)
  data.set(await pdfWindow(source,at,Math.min(source.size,at+pdfRangeSize)),at-start);
 const parser=lib.PDFParser.forBytesWithOptions(data,100,true,false);
 const table=parser.maybeParseCrossRefSection();
 let rows;
 if(table)rows=table.subsections.flat();
 else{
  parser.parseIndirectObjectHeader();
  const xref=parser.parseObject();
  if(!(xref instanceof lib.PDFRawStream)||xref.dict.get(lib.PDFName.of('Type'))!==lib.PDFName.of('XRef'))return new Map();
  rows=lib.PDFXRefStreamParser.forStream(xref).parseIntoContext();
 }
 const offsets=new Map();
 for(const row of rows)if(!row.deleted&&!row.inObjectStream&&row.offset>0&&row.offset<source.size)
  offsets.set(row.ref,row.offset);
 return offsets;
}
async function readLength(lib,source,ref,offset){
 if(!offset)return null;
 const bytes=await pdfWindow(source,offset,Math.min(source.size,offset+1024));
 const parser=lib.PDFParser.forBytesWithOptions(bytes,100,true,false);
 if(parser.parseIndirectObjectHeader()!==ref)return null;
 const length=parser.parseObject();
 if(!(length instanceof lib.PDFNumber))return null;
 const n=length.asNumber();
 return Number.isSafeInteger(n)&&n>=0&&n<source.size?length:null;
}

export async function openWindowedPdf(lib,source){
 if(source.kind==='opfs-pdf')source=await localPdfFile(source);
 const parser=lib.PDFParser.forBytesWithOptions(new Uint8Array(),100,true,false);
 const bytes=parser.bytes,cache=new Map(),block=pdfRangeSize;
 const missing=Symbol('range');
 let request,lastDict,index;
 const lengths=new Map();
 bytes.length=source.size;
 function at(index){
  if(index<0||index>=source.size)return undefined;
  const start=Math.floor(index/block)*block,data=cache.get(start);
  if(!data){request=start;throw missing}
  return data[index-start];
 }
 bytes.peek=()=>at(bytes.idx);
 bytes.peekAhead=n=>at(bytes.idx+n);
 bytes.peekAt=at;
 bytes.next=()=>{const value=at(bytes.idx);bytes.idx++;return value};
 const dict=parser.parseDict.bind(parser);
 parser.parseDict=()=>{
  const result=dict(),ref=result.get(lib.PDFName.Length);
  if(ref instanceof lib.PDFRef){
   const known=parser.context.lookup(ref)||lengths.get(ref);
   if(known instanceof lib.PDFNumber)result.set(lib.PDFName.Length,known);
   else if(!lengths.has(ref)){request=ref;throw missing}
  }
  return lastDict=result;
 };
 bytes.slice=(start,end)=>{
  const type=lastDict?.get(lib.PDFName.of('Type'));
  if(end>source.size||end<start)throw Error('PDF 资源范围无效');
  if(type!==lib.PDFName.of('XRef')&&type!==lib.PDFName.of('ObjStm'))return new SourceRange(source,start,end);
  if(end-start>16*1024*1024)throw tooComplex();
  const result=new Uint8Array(end-start);
  for(let i=start;i<end;){
   const base=Math.floor(i/block)*block,n=Math.min(base+block,end)-i;
   at(i);result.set(cache.get(base).subarray(i-base,i-base+n),i-start);i+=n;
  }
  return result;
 };
 // Retry a single synchronous parser operation on a cache miss. A given
 // indirect object only commits its dictionary once all its bytes are present.
 async function read(fn){
  const start=bytes.offset();
  if(cache.size>6){
   const current=Math.floor(start/block)*block;
   for(const key of cache.keys())if(key!==current&&key!==current-block)cache.delete(key);
  }
  for(;;){
   request=null;bytes.moveTo(start);
   try{
    const value=await fn();
    if(request===null)return value;
   }catch(error){if(request===null)throw error}
   if(request instanceof lib.PDFRef){
    const ref=request;
    // Damaged or incremental tables can lack this entry. The normal parser
    // still handles small streams without a resolvable length.
    index??=await lengthIndex(lib,source).catch(()=>new Map());
    lengths.set(ref,await readLength(lib,source,ref,index.get(ref)).catch(()=>null));
    continue;
   }
   if(cache.size>72||cache.has(request))throw tooComplex();
   const pos=request;
   cache.set(pos,await pdfWindow(source,pos,Math.min(source.size,pos+block)));
  }
 }
 // A probe for an object header in pdf-lib treats parse errors as a negative
 // match. Propagate a missing byte so the probe can retry at the same offset.
 const probe=parser.matchIndirectObjectHeader.bind(parser);
 parser.matchIndirectObjectHeader=()=>{const yes=probe();if(request!==null)throw missing;return yes};
 parser.context.header=await read(()=>parser.parseHeader());
 let count=0;
 while(!bytes.done()){
  const start=bytes.offset();
  const digit=await read(()=>{parser.skipWhitespaceAndComments();const ch=bytes.peek();return ch>=48&&ch<=57});
  if(digit)await read(()=>parser.parseIndirectObject());
  else await read(()=>{parser.maybeParseCrossRefSection();parser.maybeParseTrailerDict();parser.maybeParseTrailer()});
  await read(()=>parser.skipJibberish());
  if(bytes.offset()<=start)throw Error('无法解析 PDF 文件结构');
  if(++count%200===0)await pause();
 }
 parser.maybeRecoverRoot();
 cache.clear();
 return new lib.PDFDocument(parser.context,false,false);
}

function encode(object){
 const data=new Uint8Array(object.sizeInBytes());
 if(object.copyBytesInto(data,0)!==data.length)throw Error('PDF 对象长度不一致');
 return data;
}
// pdf-lib calculates all offsets and the cross-reference table. Serialize
// those same objects straight to Blob parts instead of one full Uint8Array.
export async function saveWindowedPdf(lib,doc){
 await doc.flush();
 const writer=lib.PDFWriter.forContext(doc.context,150);
 const {size,header,indirectObjects,xref,trailerDict,trailer}=await writer.computeBufferSize();
 const blocks=[],parts=[encode(header),'\n\n'];
 for(const [ref,obj] of indirectObjects){
  parts.push(ref.objectNumber+' '+ref.generationNumber+' obj\n');
  if(obj instanceof lib.PDFRawStream&&obj.contents instanceof SourceRange){
   parts.push(encode(obj.dict),'\nstream\n',await obj.contents.blob(),'\nendstream');
  }else parts.push(encode(obj));
  parts.push('\nendobj\n\n');
  if(parts.length>=512){blocks.push(new Blob(parts));parts.length=0;await pause()}
 }
 parts.push(encode(xref),'\n',encode(trailerDict),'\n\n',encode(trailer));
 const blob=new Blob([...blocks,...parts],{type:'application/pdf'});
 if(blob.size!==size)throw Error('生成的 PDF 长度不完整');
 return blob;
}

export async function attachWindowedOriginal(lib,doc,file,name){
 // Use the normal file specification and catalog registration. Substitute a
 // non-compressed range stream for the placeholder before serialization.
 await doc.attach(new Uint8Array(0),name,{mimeType:'application/pdf'});
 const attachment=doc.embeddedFiles.at(-1);
 await attachment.embed();
 const ctx=doc.context,ef=ctx.lookup(attachment.ref).lookup(lib.PDFName.of('EF'));
 const ref=ef.get(lib.PDFName.of('F'));
 const dict=ctx.obj({Type:'EmbeddedFile',Subtype:'application/pdf',Params:{Size:file.size}});
 ctx.assign(ref,lib.PDFRawStream.of(dict,new SourceRange(file,0,file.size)));
}
