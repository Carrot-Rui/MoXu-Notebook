import {paper,fileURL} from './data.js';
import {imageOf} from './draw.js';

const all=(node,name)=>Array.from(node?.getElementsByTagNameNS('*',name)||[]);
const child=(node,name)=>Array.from(node?.children||[]).find(n=>n.localName===name);
const attr=(node,name)=>node?.getAttribute(name)??Array.from(node?.attributes||[]).find(a=>a.localName===name)?.value;
const number=(node,name,fallback)=>Number(attr(node,name)??fallback);
const imageTypes={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'};
const textOf=node=>all(node,'t').map(t=>t.textContent).join('');
const textColor=(node,fallback='#26364a')=>{
 const rgb=attr(child(child(node,'solidFill'),'srgbClr'),'val');
 return /^[a-f\d]{6}$/i.test(rgb||'')?'#'+rgb:fallback;
};

function localPath(base,target){
 if(!target||/^[a-z][\w+.-]*:/i.test(target))return null;
 const baseUrl=new URL(base,'https://office.invalid/');
 const url=new URL(target,baseUrl);
 return url.origin===baseUrl.origin?decodeURIComponent(url.pathname.slice(1)):null;
}
function reader(zip,unpack,warn){
 const parser=new DOMParser(),images=new Map();
 let mediaBytes=0;
 const xml=async path=>{
  const entry=zip.file(path);
  if(!entry)return null;
  const text=new TextDecoder().decode(await unpack(entry,12*1024*1024));
  const doc=parser.parseFromString(text,'application/xml');
  if(doc.querySelector('parsererror'))throw Error('Office 文档 XML 无法读取');
  return doc.documentElement;
 };
 const rels=async path=>{
  const i=path.lastIndexOf('/');
  const part=await xml(path.slice(0,i+1)+'_rels/'+path.slice(i+1)+'.rels');
  return new Map(all(part,'Relationship').filter(rel=>attr(rel,'TargetMode')!=='External').map(rel=>[attr(rel,'Id'),localPath(path,attr(rel,'Target'))]));
 };
 const image=async(path,position)=>{
  if(!path){warn(position+'：图片关系缺失或指向外部文件');return null}
  if(!images.has(path))images.set(path,(async()=>{
   const entry=zip.file(path),type=imageTypes[path.split('.').at(-1)?.toLowerCase()];
   if(!entry)return {error:'图片文件缺失'};
   if(!type)return {error:'不支持这种图片格式'};
   const remaining=64*1024*1024-mediaBytes;
   if(remaining<=0)return {error:'累计图片超过 64 MiB 限制'};
   let bytes;
   try{bytes=await unpack(entry,Math.min(16*1024*1024,remaining))}
   catch(e){return {error:/限制/.test(e.message)?remaining<16*1024*1024?'累计图片超过 64 MiB 限制':'单张图片超过 16 MiB 限制':'图片解压失败'}}
   mediaBytes+=bytes.length;
   try{
    const src=await fileURL(new Blob([bytes],{type})),img=await imageOf(src).done;
    return {src,width:img.naturalWidth,height:img.naturalHeight};
   }catch{return {error:'图片解码失败'}}
  })());
  const result=await images.get(path);
  if(result.error){warn(position+' · '+path+'：'+result.error);return null}
  return result;
 };
 return {xml,rels,image};
}
function wrap(text,ctx,width){
 return text.split(/\r?\n/).flatMap(line=>{
  const parts=line.match(/\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)||[];
  let row='';
  const out=[];
  for(const part of parts){
   if(row&&ctx.measureText(row+part).width>width){out.push(row.trimEnd());row=''}
   if(!row&&!part.trim())continue;
   if(ctx.measureText(part).width>width){
    for(const char of part){
     if(row&&ctx.measureText(row+char).width>width){out.push(row);row=''}
     row+=char;
    }
   }else row+=part;
  }
  return [...out,row.trimEnd()];
 });
}
function wordText(run){
 return ['t','tab','br','cr'].includes(run.localName)?
  ({tab:'   ',br:'\n',cr:'\n'})[run.localName]??run.textContent:
  Array.from(run.children).map(wordText).join('');
}
export async function wordPages(zip,unpack,warn=()=>{}){
 const {xml,rels,image}=reader(zip,unpack,warn),path='word/document.xml';
 const body=child(await xml(path),'body');
 if(!body)throw Error('DOCX 缺少正文');
 const links=await rels(path),ctx=document.createElement('canvas').getContext('2d');
 const pages=[paper()];let current=pages[0],y=42,charCount=0;
 const next=()=>{if(!current.strokes.length)return;current=paper();pages.push(current);y=42};
 const room=h=>{if(y+h>current.h-34)next()};
 function add(text,fontSize=15,color='#26364a',bold=false){
  charCount+=text.length;
  if(charCount>720000)throw Error('Word 正文过长，请拆分后导入');
  if(!text.trim()){y+=12;return}
  ctx.font=(bold?'bold ':'')+fontSize+'px sans-serif';
  for(const row of wrap(text,ctx,519)){
   room(fontSize+8);
   if(row)current.strokes.push({tool:'text',text:row,x:38,y:y+fontSize,fontSize,color,bold});
   y+=fontSize+7;
  }
 }
 for(const node of body.children){
  if(node.localName==='tbl'){
   for(const _ of [...all(node,'blip'),...all(node,'imagedata')])warn('第 '+pages.length+' 页：表格中的图片未转换');
   for(const row of all(node,'tr'))add(Array.from(row.children).filter(cell=>cell.localName==='tc').map(cell=>all(cell,'p').map(wordText).join(' ')).join('   │   '));
   y+=8;continue;
  }
  if(node.localName!=='p'){
   if(node.localName!=='sectPr'&&(textOf(node)||node.children.length||node.localName==='altChunk'))warn('第 '+pages.length+' 页：无法转换 '+node.localName+' 对象');
   continue;
  }
  const options=child(node,'pPr'),style=attr(child(options,'pStyle'),'val')||'';
  if(child(options,'pageBreakBefore'))next();
  const title=/^(?:heading[1-9]|title|标题\s*\d*)$/i.test(style);
  const runs=all(node,'r'),first=child(runs[0],'rPr');
  const explicit=number(child(first,'sz'),'val',30)/2;
  const size=title?23:Math.max(10,Math.min(32,explicit));
  const rgb=attr(child(first,'color'),'val');
  const color=/^[a-f\d]{6}$/i.test(rgb||'')?'#'+rgb:'#26364a';
  let segment='',list=Boolean(child(options,'numPr'));
  const flush=()=>{if(segment){add((list?'• ':'')+segment,size,color,title||Boolean(child(first,'b')));segment='';list=false}};
  for(const run of runs){
   for(const part of run.children){
    if(part.localName==='br'&&attr(part,'type')==='page'){flush();next();continue}
    if(part.localName==='drawing'||part.localName==='pict'){
     flush();
     const pictures=[...all(part,'blip'),...all(part,'imagedata')];
     if(!pictures.length)warn('第 '+pages.length+' 页：无法转换绘图对象');
     for(const file of pictures){
      const picture=await image(links.get(attr(file,'embed')||attr(file,'id')),'第 '+pages.length+' 页');if(!picture)continue;
      const scale=Math.min(1,519/picture.width,680/picture.height),width=picture.width*scale,height=picture.height*scale;
      room(height);current.strokes.push({tool:'image',src:picture.src,width,height,x:38,y});y+=height+10;
     }
    }else segment+=wordText(part);
   }
  }
  flush();y+=6;
 }
 if(!current.strokes.length&&pages.length>1)pages.pop();
 if(!pages.some(p=>p.strokes.length))throw Error('DOCX 没有可导入的正文或图片');
 return pages;
}

export async function slidePages(zip,unpack,warn=()=>{}){
 const {xml,rels,image}=reader(zip,unpack,warn),path='ppt/presentation.xml';
 const presentation=await xml(path);
 if(!presentation)throw Error('PPTX 缺少演示文稿');
 const links=await rels(path),ids=child(presentation,'sldIdLst'),size=child(presentation,'sldSz');
 const nativeW=number(size,'cx',12192000)||12192000,nativeH=number(size,'cy',6858000)||6858000;
 const scale=960/Math.max(nativeW,nativeH),pt=12700*scale;
 const pages=[],ctx=document.createElement('canvas').getContext('2d');
 const parts=Array.from(ids?.children||[]);
 if(parts.length>500)throw Error('PPTX 超过 500 张幻灯片，请拆分后导入');
 for(const [index,id] of parts.entries()){
  const label='第 '+(index+1)+' 张幻灯片';
  const rel=Array.from(id.attributes).find(a=>a.localName==='id'&&a.namespaceURI)?.value;
  const path=links.get(rel);if(!path){warn(label+'：页面关系缺失');continue}
  const slide=await xml(path),relsForSlide=await rels(path);
  const stream=child(slide,'cSld'),tree=child(stream,'spTree');
  if(!tree){warn(label+'：内容缺失或结构无效');continue}
  const p=paper();p.w=nativeW*scale;p.h=nativeH*scale;
  p.color=textColor(child(child(stream,'bg'),'bgPr'),'#ffffff');
  for(const object of Array.from(tree?.children||[])){
   const sp=child(object,'spPr'),form=child(sp,'xfrm'),pos=child(form,'off'),size=child(form,'ext'),body=child(object,'txBody');
   const x=number(pos,'x',nativeW*.075)*scale,y=number(pos,'y',p.strokes.length?nativeH*.28:nativeH*.09)*scale;
   const w=number(size,'cx',nativeW*.85)*scale,h=number(size,'cy',nativeH*.5)*scale;
   if(![x,y,w,h].every(Number.isFinite)||w<=0||h<=0){warn(label+'：对象尺寸无效');continue}
   if(object.localName==='pic'){
    const graphic=await image(relsForSlide.get(attr(all(object,'blip')[0],'embed')),label);
    if(graphic)p.strokes.push({tool:'image',src:graphic.src,x,y,width:w,height:h});
    continue;
   }
   if(object.localName==='graphicFrame'){
    if(!all(object,'tr').length)warn(label+'：图表或嵌入对象未转换');
    const transform=child(object,'xfrm'),offset=child(transform,'off');
    const X=number(offset,'x',nativeW*.075)*scale,Y=number(offset,'y',nativeH*.35)*scale;
    for(const [i,row] of all(object,'tr').entries()){
     const text=Array.from(row.children).map(textOf).join('   │   ');
     if(text)p.strokes.push({tool:'text',text,x:X,y:Y+(i+1)*17,fontSize:13,color:'#26364a'});
    }
    continue;
   }
   const geometry=attr(child(sp,'prstGeom'),'prst');
   const fill=textColor(sp,'');
   if(fill&&['rect','roundRect','ellipse'].includes(geometry)){
    p.strokes.push({tool:geometry==='ellipse'?'circle':'rect',color:fill,fill,points:[[x,y],[x+w,y+h]],w:0.3});
   }
   if(!body){
    if(!['nvGrpSpPr','grpSpPr','extLst'].includes(object.localName)&&!(fill&&['rect','roundRect','ellipse'].includes(geometry)))warn(label+'：未转换 '+object.localName+' 对象');
    continue;
   }
   const placeholder=attr(all(object,'ph')[0],'type'),isTitle=placeholder==='title'||placeholder==='ctrTitle';
   let baseline=y+5;
   for(const paragraph of Array.from(body.children).filter(node=>node.localName==='p')){
    const props=all(paragraph,'rPr')[0],value=textOf(paragraph);
    const fontSize=Math.max(9,Math.min(86,number(props,'sz',isTitle?3400:1800)/100*pt));
    const bold=isTitle||attr(props,'b')==='1';
    ctx.font=(bold?'bold ':'')+fontSize+'px sans-serif';
    for(const row of wrap(value,ctx,Math.max(1,w-12))){
     baseline+=fontSize*1.15;
     if(row&&baseline>p.h)warn(label+'：文字超出页面，已跳过一行');
     if(row&&baseline<=p.h)p.strokes.push({tool:'text',text:row,x:x+6,y:baseline,fontSize,bold,color:textColor(props)});
    }
   }
  }
  pages.push(p);
 }
 if(!pages.length)throw Error('PPTX 没有可导入的幻灯片');
 return pages;
}
