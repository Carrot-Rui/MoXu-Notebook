import {getInkRevision} from './ink-history.js';
import {modal,$} from './ui.js';
import {handwritingAvailable,prepareInkModel,recognizeInk} from './ink-recognition.js';

export function openHandwritingDialog({doc,page,selected,persist}){
 if(!handwritingAvailable())return;
 modal('手写笔迹识别','<form id="handwritingForm"><label for="inkLanguage">识别语言</label><select id="inkLanguage"><option value="zh-Hani-CN">中文</option><option value="en-US">英文</option><option value="math">基础数学式</option></select><p class="detail" data-hint></p><div class="inkModelButtons"><button class="primary" type="submit" data-run></button><button class="secondary" type="button" data-download>下载离线模型</button></div><p role="status" data-status></p><label for="inkRecognized">识别结果</label><textarea id="inkRecognized" rows="6" spellcheck="false"></textarea><div class="foot"><button type="button" class="secondary" data-copy>复制文字</button></div></form>');
 const form=$('#handwritingForm'),field=q=>form.querySelector(q),language=field('select'),result=field('textarea'),status=field('[data-status]');
 const run=field('[data-run]'),download=field('[data-download]'),copy=field('[data-copy]');
 let busy=false;
 function refresh(){
  field('[data-hint]').textContent=language.value==='math'?'支持单行算式、独立分数和简单上标。可先用套索选择一道算式。':'可用套索选择一行文字。首次使用该语言需下载模型，之后可离线识别。';
  language.disabled=download.disabled=run.disabled=busy;copy.disabled=!result.value.trim();
 }
 run.textContent=selected.length?'识别选中笔迹':'识别当前页笔迹';
 result.value=(page.ocr||[]).filter(row=>row.source==='ink').map(row=>row.text).join('\n');refresh();
 language.onchange=()=>{status.textContent='';refresh()};result.oninput=refresh;
 form.onsubmit=async event=>{
  event.preventDefault();if(busy)return;
  busy=true;refresh();status.textContent='正在识别笔迹…';
  const source=page.strokes,revision=getInkRevision(page);
  try{
   const output=await recognizeInk(page,selected,language.value);
   if(!form.isConnected)return;
   result.value=output.text;
   if(!output.lines.length){status.textContent='没有识别到文字';return}
   if(revision!==getInkRevision(page)||source!==page.strokes||!doc.pages.includes(page)){status.textContent='页面已变化，请重新识别';return}
   const previous=page.ocr,retained=(previous||[]).filter(row=>row.source!=='ink'||(selected.length&&!output.lines.some(next=>row.box.every((v,i)=>Math.abs(next.box[i]-v)<.01))));
   if(retained.length+output.lines.length>1200){status.textContent='本页文字索引已满，可以复制本次识别结果';return}
   const rows=[...retained,...output.lines.map(row=>({...row,source:'ink'}))];
   page.ocr=rows;
   try{await persist(doc,false,{page});status.textContent='已加入本笔记跨页搜索'}
   catch(error){if(page.ocr===rows)page.ocr=previous;throw error}
  }catch(error){status.textContent=error.message||String(error)}
  finally{busy=false;refresh()}
 };
 download.onclick=async()=>{
  if(busy)return;
  busy=true;refresh();status.textContent='正在准备语言模型…';
  try{await prepareInkModel(language.value);status.textContent='离线模型已就绪'}
  catch(error){status.textContent=error.message}
  finally{busy=false;refresh()}
 };
 copy.onclick=async()=>{try{await navigator.clipboard.writeText(result.value);status.textContent='已复制文字'}catch{result.focus();result.select();status.textContent='请使用系统复制操作'}};
}
