import {BackupDigest} from './backup-digest.js';
import {binaryString,binaryBlock as chunkSize} from './binary-attachments.js';
import {validateBackup} from './data.js';

const invalid=()=>Error('备份 JSON 不完整或格式有误');
const escapes={'"':'"','\\':'\\','/':'/',b:'\b',f:'\f',n:'\n',r:'\r',t:'\t'};

function textValue(){
 const pieces=[];
 return {write:s=>pieces.push(s),finish:()=>pieces.join('')};
}

// Build ordinary JSON values incrementally. Selected strings (the v3 envelope
// and binary attachments) have sinks instead of growing into whole-file JS strings.
class JsonReader {
 constructor(stringSink){
  this.stringSink=stringSink;this.stack=[];
  this.escapeTail='';this.literal='';this.rootSet=false;this.string=null;
 }
 get frame(){return this.stack.at(-1)}
 acceptsValue(){
  const frame=this.frame;
  return frame?frame.stage==='value'||frame.stage==='firstItem':!this.rootSet;
 }
 put(value){
  if(!this.acceptsValue())throw invalid();
  const frame=this.frame;
  if(!frame){this.root=value;this.rootSet=true;return}
  if(frame.array)frame.value.push(value);
  else Object.defineProperty(frame.value,frame.key,{value,enumerable:true,writable:true,configurable:true});
  frame.stage='end';
 }
 open(array){
  const parent=this.frame,at=parent?.array?parent.value.length:parent?.key;
  const value=array?[]:{};
  this.put(value);
  this.stack.push({at,value,array,stage:array?'firstItem':'firstKey'});
 }
 startString(){
  const frame=this.frame;
  this.keyString=frame?.stage==='key'||frame?.stage==='firstKey';
  if(!this.keyString&&!this.acceptsValue())throw invalid();
  this.string=(!this.keyString&&this.stringSink(this.stack,frame?.key))||textValue();
 }
 readString(text,start){
  const special=/["\\\x00-\x1f]/g,parts=[];
  let cursor=start;
  const flush=()=>{if(parts.length)this.string.write(parts.length===1?parts[0]:parts.join(''))};
  while(cursor<text.length){
   special.lastIndex=cursor;
   const match=special.exec(text);
   const end=match?match.index:text.length;
   if(end>cursor)parts.push(text.slice(cursor,end));
   if(!match){flush();return end}
   cursor=end+1;
   if(match[0]==='"'){
    flush();
    const value=this.string.finish();this.string=null;
    if(this.keyString){this.frame.key=value;this.frame.stage='colon'}else this.put(value);
    return cursor;
   }
   if(match[0]!=='\\')throw invalid();
   const escape=text[cursor];
   if(escape===undefined||escape==='u'&&cursor+5>text.length){
    this.escapeTail=text.slice(end);flush();return text.length;
   }
   if(escape==='u'){
    const digits=text.slice(cursor+1,cursor+5);
    if(!/^[0-9a-f]{4}$/i.test(digits))throw invalid();
    parts.push(String.fromCharCode(parseInt(digits,16)));cursor+=5;
   }else{
    if(!Object.hasOwn(escapes,escape))throw invalid();
    parts.push(escapes[escape]);cursor++;
   }
  }
  flush();return cursor;
 }
 finishLiteral(){
  if(!this.literal)return;
  let value;
  try{value=JSON.parse(this.literal)}catch{throw invalid()}
  this.literal='';this.put(value);
 }
 write(fragment){
  const text=this.escapeTail+fragment;this.escapeTail='';
  const token=/[^\x20\t\r\n{},:[\]"]+/y;
  let cursor=0;
  while(cursor<text.length){
   if(this.string){cursor=this.readString(text,cursor);continue}
   token.lastIndex=cursor;
   const literal=token.exec(text);
   if(literal){
    this.literal+=literal[0];cursor=token.lastIndex;
    continue;
   }
   this.finishLiteral();
   const ch=text[cursor++],frame=this.frame;
   if(ch==='"')this.startString();
   else if(ch==='{'||ch==='[')this.open(ch==='[');
   else if(ch==='}'||ch===']'){
    if(!frame||frame.array!==(ch===']')||!['end','firstItem','firstKey'].includes(frame.stage))throw invalid();
    this.stack.pop();
   }else if(ch===','){
    if(frame?.stage!=='end')throw invalid();
    frame.stage=frame.array?'value':'key';
   }else if(ch===':'){
    if(frame?.stage!=='colon')throw invalid();
    frame.stage='value';
   }
  }
 }
 finish(){
  this.finishLiteral();
  if(!this.rootSet||this.stack.length||this.string||this.escapeTail)throw invalid();
  return this.root;
 }
}

function attachmentString(frames,key,attachments){
 if(frames[1]?.at!=='items'||!frames[1].array||frames[2]?.array)return;
 if(key==='blob'&&frames.length===7&&frames[3]?.at==='pages'&&frames[5]?.at==='recordings')return binaryString(attachments,'录音');
 if(frames.length===3&&key==='pdf'||frames.length===4&&frames[3].at==='pdfAssets'&&!frames[3].array)return binaryString(attachments,'PDF');
}
function resolveRecordings(payload){
 if(!Array.isArray(payload?.items))return;
 const inline=[];
 for(const doc of payload.items)if(Array.isArray(doc?.pages))for(const page of doc.pages){
  if(!Array.isArray(page?.recordings))continue;
  for(const clip of page.recordings){
   const blob=clip?.blob;
   if(blob instanceof Blob){inline.push(clip);continue}
   const index=blob?.recordingIndex,original=inline[index];
   if(!Number.isSafeInteger(index)||index<0||index>=inline.length||!original||Object.keys(blob).length!==1||
      original.audioId!==clip.audioId||original.mimeType!==clip.mimeType)throw Error('备份中的录音引用无效');
   clip.blob=original.blob;inline.push(null);
  }
 }
}
export async function readDeltaFile(file){
 const attachments=new Map(),reader=new JsonReader((frames,key)=>
  key==='data'&&frames.length===3&&frames[1].at==='attachments'?binaryString(attachments,'增量'):null);
 await readBlocks(file,reader);
 return reader.finish();
}
async function readBlocks(input,reader,signal,onProgress){
 const file=input instanceof Blob,decoder=new TextDecoder('utf-8',{fatal:true});
 const total=file?input.size:input.length;
 for(let start=0;start<total;start+=chunkSize){
  signal?.throwIfAborted();
  const end=Math.min(start+chunkSize,total);
  const text=file?decoder.decode(await input.slice(start,end).arrayBuffer(),{stream:end<total}):input.slice(start,end);
  reader.write(start===0&&text.startsWith('\ufeff')?text.slice(1):text);
  onProgress?.(end,total);
 }
 signal?.throwIfAborted();
}

// Restores always preflight the original files by default. Only index inspection
// (e.g. checking private PDF ownership without restoring data) may opt out.
export async function readBackup(input,{onProgress,signal,allowManagedPdfs=false,verifyPdfs=true}={}){
 const validate=async record=>{
  const result=validateBackup(record,{allowManagedPdfs});
  if(verifyPdfs&&result.items.some(d=>d.pdf||d.pdfAssets)){
   const {verifyBackupPdfs}=await import('./pdf.js');
   await verifyBackupPdfs(result.items,signal);
  }
  return result;
 };
 const digest=new BackupDigest(),attachments=new Map();
 const readString=(frames,key)=>attachmentString(frames,key,attachments);
 let payloadReader,payload;
 const outer=new JsonReader((frames,key)=>{
  if(frames.length!==1||key!=='payload')return readString(frames,key);
  if(payloadReader)throw invalid();
  payloadReader=new JsonReader(readString);
  return {write(text){digest.text(text);payloadReader.write(text)},finish(){payload=payloadReader.finish();return null}};
 });
 await readBlocks(input,outer,signal,onProgress);
 const envelope=outer.finish();
 if(envelope?.format==='moxu-3'){
  if(!payloadReader||envelope.payload!==null||digest.finish()!==envelope.checksum)throw Error('备份完整性校验失败');
  resolveRecordings(payload);
  return validate(payload);
 }
 if(envelope?.format&&!['moxu-1','moxu-2'].includes(envelope.format))throw Error('暂不支持此备份版本');
 return validate(envelope);
}
