import {rasterPdf} from './pdf.js';

const scripts=new Map();
function script(name,property){
 if(!scripts.has(name))scripts.set(name,new Promise((resolve,reject)=>{
  const node=document.createElement('script');node.src=new URL('./vendor/office/'+name,import.meta.url).href;
  node.onload=()=>window[property]?resolve(window[property]):reject(Error('无法初始化 Office 渲染器'));
  node.onerror=()=>reject(Error('无法加载 Office 渲染器'));document.head.append(node);
 }).catch(err=>{scripts.delete(name);throw err}));
 return scripts.get(name);
}
function safeFrame(){
 const frame=document.createElement('iframe');
 frame.title='Office 页面渲染';frame.setAttribute('sandbox','allow-same-origin');frame.setAttribute('aria-hidden','true');
 Object.assign(frame.style,{position:'fixed',left:'-10000px',top:'0',width:'1280px',height:'1100px',border:'0',pointerEvents:'none'});
 const ready=new Promise(resolve=>frame.onload=resolve);
 frame.srcdoc=`<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data:; font-src blob: data:; style-src 'unsafe-inline'; frame-src 'self' blob: data:"><body style="margin:0"><div id="render"></div></body>`;
 document.body.append(frame);
 return {frame,ready};
}
const fontsReady=doc=>Promise.race([doc.fonts.ready,new Promise(resolve=>setTimeout(resolve,2200))]);
async function* wordCanvases(file,warn){
 const [docx,paint]=await Promise.all([script('docx-preview.min.js','docx'),script('html2canvas.min.js','html2canvas')]);
 const {frame,ready}=safeFrame();
 try{
  await ready;
  const doc=frame.contentDocument,host=doc.getElementById('render');
  await docx.renderAsync(file,host,host,{
   className:'moxuDocx',inWrapper:false,breakPages:true,ignoreLastRenderedPageBreak:false,renderAltChunks:false,useBase64URL:true
  });
  const sections=Array.from(host.querySelectorAll('section.moxuDocx'));
  if(!sections.length)throw Error('Word 正文为空');
  await Promise.all(Array.from(host.querySelectorAll('img'),img=>{
   const src=img.getAttribute('src')||'';
   const prefix=src.match(/^data:(?:application\/octet-stream)?;base64,([^,]{4,12})/i);
   const types=[['iVBORw0KGgo','png'],['/9j/','jpeg'],['R0lG','gif'],['UklGR','webp']];
   const type=prefix&&types.find(([magic])=>prefix[1].startsWith(magic))?.[1];
   if(type)img.src=src.replace(/^data:[^;]*/,'data:image/'+type);
   return img.decode().catch(()=>warn('Word 页面中有一张图片无法解码'));
  }));
  await fontsReady(doc);
  let count=0;
  for(const section of sections){
   const bounds=section.getBoundingClientRect();
   const paperHeight=parseFloat(doc.defaultView.getComputedStyle(section).minHeight)||bounds.height;
   const naturalWidth=Math.round(bounds.width),naturalHeight=Math.round(bounds.height);
   if(naturalWidth<=0||naturalHeight<=0||paperHeight<=10)throw Error('Word 页面尺寸无效');
   const breaks=Array.from(section.querySelectorAll('p,tr,li,header,footer'),node=>{
    const box=node.getBoundingClientRect();return [box.top-bounds.top,box.bottom-bounds.top];
   });
   const nominal=Math.round(paperHeight);
   for(let top=0;top<naturalHeight;){
    if(++count>250)throw Error('转换超过 250 页，请拆分文档后导入');
    let bottom=Math.min(naturalHeight,top+nominal);
    if(bottom<naturalHeight){
     const crossings=breaks.filter(([start,end])=>end>bottom+1&&start<bottom-1&&start>top+nominal*.76);
     if(crossings.length)bottom=Math.round(Math.min(...crossings.map(([start])=>start)));
    }
    const scale=Math.min(2,2700/Math.max(naturalWidth,nominal));
    const draw=await paint(section,{scale,backgroundColor:'#ffffff',logging:false,allowTaint:false,useCORS:false,
     width:naturalWidth,height:bottom-top,y:top,windowWidth:1280,windowHeight:1100});
    const page=document.createElement('canvas');page.width=draw.width;page.height=Math.max(draw.height,Math.round(nominal*scale));
    const ctx=page.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,page.width,page.height);ctx.drawImage(draw,0,0);
    yield {canvas:page,width:naturalWidth*.75,height:nominal*.75};
    draw.width=page.width=1;draw.height=page.height=1;top=bottom;
   }
  }
 }finally{frame.remove()}
}
async function* slideCanvases(file,warn){
 const [{parseZipLazyMedia,buildPresentation,renderSlide,RECOMMENDED_ZIP_LIMITS},paint]=await Promise.all([
  import('./vendor/office/pptx-renderer.mjs'),script('html2canvas.min.js','html2canvas')
 ]);
 const presentation=buildPresentation(await parseZipLazyMedia(await file.arrayBuffer(),RECOMMENDED_ZIP_LIMITS),{lazySlides:true});
 if(presentation.slides.length>250)throw Error('转换超过 250 页，请拆分后导入');
 const {frame,ready}=safeFrame();
 try{
  await ready;const doc=frame.contentDocument,host=doc.getElementById('render');
  for(const [index,slide] of presentation.slides.entries()){
   const handle=renderSlide(presentation,slide,{externalMedia:'block',pdfjs:false});
   try{
    host.replaceChildren(handle.element);await handle.ready;
    await Promise.all(Array.from(host.querySelectorAll('img'),img=>img.decode().catch(()=>warn('第 '+(index+1)+' 张幻灯片中有一张图片无法解码'))));
    await fontsReady(doc);
    const size=handle.element.getBoundingClientRect();
    if(size.width<=0||size.height<=0)throw Error('幻灯片尺寸无效');
    const scale=Math.min(2,2700/Math.max(size.width,size.height));
    const canvas=await paint(handle.element,{scale,backgroundColor:'#ffffff',logging:false,allowTaint:false});
    yield {canvas,width:size.width*.75,height:size.height*.75};
    canvas.width=canvas.height=1;
   }finally{handle.dispose();host.replaceChildren()}
  }
 }finally{frame.remove()}
}
export async function officeToPdf(file,extension,warn=()=>{}){
 return rasterPdf(extension==='docx'?wordCanvases(file,warn):slideCanvases(file,warn));
}
