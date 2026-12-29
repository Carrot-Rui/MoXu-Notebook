import {exportDelta,applyDelta,webDavReceipts,confirmWebDavCommits,resetWebDavReceipts} from './delta-backup.js';
import {withInbox} from './dav-batches.js';
import {transfer,transferLimits} from './dav-transfer.js';
import {makeDeltaFile} from './backup.js';
import {binaryBlock as block,decodeBase64,encodeBase64,base64Parts,contentHash as hashFile} from './binary-attachments.js';
import {loadLocalPreference,saveLocalPreference} from './data.js';
import {modal,esc} from './ui.js';

const sha=/^[0-9a-f]{64}$/;
const pending=new Map(),settingsKey='webdav-auto-v1';
let running=null,applying=false,interval,options={},status='尚未同步',lastSync=0,stopEvents;
const bridge=()=>globalThis.MoxuSyncBridge;
export const webDavAvailable=()=>typeof bridge()?.httpRequest==='function';
export const isWebDavApplying=()=>applying;
function config(){
 if(!webDavAvailable())return null;
 const info=JSON.parse(bridge().configuration());if(info.error)throw Error(info.error);
 if(!info.remoteId)return null;
 const u=new URL(info.url);
 if(!sha.test(info.remoteId)||u.protocol!=='https:'||u.username||u.password||u.search||u.hash||!u.pathname.endsWith('/'))throw Error('WebDAV 配置无效');
 return info;
}
function callback(start,timeout){
 const id=crypto.randomUUID();
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(id);reject(Error('请求超时，稍后可重试'))},timeout);
  pending.set(id,{resolve,reject,timer});
  try{start(id)}catch{clearTimeout(timer);pending.delete(id);reject(Error('无法调用本机 WebDAV 服务'))}
 });
}
function receive(id,json){
 const p=pending.get(id);
 if(!p){try{const file=JSON.parse(json).file;if(file)bridge()?.dropFile(file)}catch{}return}
 pending.delete(id);clearTimeout(p.timer);
 try{const response=JSON.parse(json);if(response.error)throw Error(response.error);p.resolve(response)}catch(err){p.reject(err)}
}
if(typeof window!=='undefined')window.moxuDavResponse=receive;
async function nativeRequest(method,url,{depth='0',body}={}){
 let upload,download;
 try{
  let base64='',headers={};
  if(method==='PROPFIND')headers.Depth=depth;
  if(body){
   if(body instanceof Blob&&body.size<=block)base64=await encodeBase64(body);
   else{
    upload=bridge().beginFile();if(!upload)throw Error('无法创建同步临时文件');
    for await(const chunk of base64Parts(body)){
     if(!bridge().appendFile(upload,chunk))throw Error('同步文件写入失败，请检查设备空间');
    }
    headers['X-Moxu-File']=upload;
   }
  }
  const response=await callback(id=>bridge().httpRequest(id,method,url,JSON.stringify(headers),base64),500000);
  download=response.file;if(!download)return {status:response.status,blob:null};
  const size=response.size;
  if(!Number.isSafeInteger(size)||size<0||size>1024**3)throw Error('服务器文件过大');
  const parts=[];
  for(let offset=0;offset<size;offset+=block){
   const length=Math.min(size-offset,block),bytes=decodeBase64(bridge().readFile(download,offset,length));
   if(bytes.length!==length)throw Error('同步文件传输不完整');
   parts.push(new Blob([bytes]));
  }
  return {status:response.status,blob:new Blob(parts),commitIndex:response.commitIndex===true};
 }finally{if(upload)bridge().dropFile(upload);if(download)bridge().dropFile(download)}
}
function statusError(code){
 const reason=({401:'凭据无效，请检查用户名或应用密码',403:'服务器拒绝访问，请检查目录权限',404:'目录或文件不存在',409:'请先在服务器创建配置中的父目录',429:'服务器请求次数受限，请稍后重试',507:'服务器存储空间不足'})[code]||
  (code>=300&&code<400?'服务地址发生重定向，请填写最终 HTTPS 地址':'服务器未完成请求');
 return Error(reason+'（HTTP '+code+'）');
}
function expect(result,codes){if(!codes.includes(result.status))throw statusError(result.status);return result.blob}
function listedObjects(xml,base){
 const doc=new DOMParser().parseFromString(xml,'application/xml');
 if(doc.querySelector('parsererror')||doc.documentElement.localName!=='multistatus')throw Error('服务器返回的 WebDAV 目录格式无效');
 const found=new Set();
 for(const row of doc.getElementsByTagNameNS('DAV:','response')){
  const href=row.getElementsByTagNameNS('DAV:','href')[0]?.textContent;if(!href)continue;
  const u=new URL(href,base),name=u.pathname.slice(base.pathname.length);
  if(u.origin===base.origin&&u.pathname.startsWith(base.pathname)&&/^[0-9a-f]{64}\.json$/.test(name))found.add(name.slice(0,-5));
 }
 return [...found].sort();
}

// Android filters large XML directories as they arrive. Check whole records
// before comparing receipts: a truncated index must never look like a reset.
async function compactCommits(file){
 const found=new Set(),width=65,stride=width*4096;
 if(file.size%width)throw Error('WebDAV 目录索引不完整');
 for(let start=0;start<file.size;start+=stride){
  const block=file.slice(start,start+stride),text=await block.text();
  if(text.length!==block.size)throw Error('WebDAV 目录索引编码无效');
  for(let at=0;at<text.length;at+=width){
   const id=text.slice(at,at+64);
   if(text[at+64]!=='\n'||!sha.test(id))throw Error('WebDAV 目录条目无效');
   found.add(id);
  }
 }
 return [...found].sort();
}

export async function reconcileWebDav({endpoint,remoteId,request=nativeRequest,list=listedObjects,receipts=webDavReceipts,resetReceipts=resetWebDavReceipts,pack=exportDelta,
 merge=applyDelta,makeFile=makeDeltaFile,limits={},canApply=()=>true,onApplied=()=>{},onMerging=()=>{}}){
 const root=new URL('MoxuSync-v1/',endpoint),commits=new URL('commits/',root),assets=new URL('assets/',root);
 const call=(method,url,opts)=>request(method,url.href,opts);
 for(const dir of [root,commits,assets]){
  const result=await call('MKCOL',dir);
  if(result.status===405||result.status===409)expect(await call('PROPFIND',dir,{depth:'0'}),[207]);
  else expect(result,[200,201,204]);
 }
 const result=await call('PROPFIND',commits,{depth:'1'}),listing=expect(result,[207]);
 if(!listing)throw Error('未收到 WebDAV 目录');
 const available=result.commitIndex?await compactCommits(listing):await list(await listing.text(),commits);
 const seen=await receipts(remoteId);
 // A NAS restore or a cleared remote directory must be able to rebuild from
 // local history. Start with a new receipt set if known remote commits disappeared.
 const present=new Set(available);
 if([...seen].some(id=>!present.has(id))){await resetReceipts(remoteId);seen.clear()}
 const unseen=available.filter(id=>!seen.has(id)),catalog=new Map();
 limits={...transferLimits,...limits};
 if(Object.keys(transferLimits).some(k=>!Number.isSafeInteger(limits[k])||limits[k]<=0||limits[k]>transferLimits[k]))throw Error('同步分批参数无效');
 let pulled=0,pushed=0;
 const io=transfer({limits,hashFile,makeFile,allowed:canApply,
  async read(hash){
   const result=await call('GET',new URL(hash,assets));
   if(result.status===404)throw Error('远端附件缺失（HTTP 404）：'+hash.slice(0,12)+'，请在保有原件的设备上补传');
   return expect(result,[200]);
  },
  async put(hash,body){
   const url=new URL(hash,assets),probe=await call('PROPFIND',url,{depth:'0'});
   if(probe.status===404)expect(await call('PUT',url,{body}),[200,201,204,412]);
   else expect(probe,[207]);
  },
  async publish(id,body,ops){
   expect(await call('PUT',new URL(id+'.json',commits),{body}),[200,201,204,412]);
   await receipts(remoteId,id,ops);pushed+=ops.length;
  }
 });
 if(unseen.length){
  if(!canApply())throw Error('请返回书架后继续合并');
  await withInbox(async inbox=>{
   for(const id of unseen){
    if(!sha.test(id))throw Error('增量文件名无效');
    const file=expect(await call('GET',new URL(id+'.json',commits)),[200]);
    if(!file||file.size>transferLimits.commitBytes||await hashFile(file)!==id)throw Error('增量文件校验失败');
    const {pkg,size}=await io.parse(file);
    for(const [hash,meta] of Object.entries(pkg.remoteAssets))if(!catalog.has(hash))catalog.set(hash,meta);
    await inbox.stage(id,pkg,size);
   }
   if(!canApply())throw Error('请返回书架后继续合并');
   onMerging(true);
   // Purged documents are discarded by applyDelta before any asset request.
   async function fetchAttachment(hash){
    const meta=catalog.get(hash);if(!meta)return null;
    if(!canApply())throw Error('请返回书架后继续合并');
    return io.download(hash,meta);
   }
   const ack=async batch=>{
    if(receipts===webDavReceipts)return confirmWebDavCommits(remoteId,batch);
    for(const {id,ops} of batch)await receipts(remoteId,id,ops);
   };
   for(const batch of inbox.batches(limits)){
    if(!canApply())throw Error('请返回书架后继续合并');
    const operations=await inbox.read(batch);
    const result=await merge({format:'moxu-delta-1',operations,attachments:{}},{canCommit:canApply,fetchAttachment});
    pulled+=result.applied;if(result.applied)await onApplied(result);
    await inbox.confirm(batch,ack);
   }
   await inbox.confirm([],ack);
  }).finally(()=>onMerging(false));
 }
 let after;
 do{
  const pkg=await pack(0,{binaryAssets:true,remoteId,after,limits});
  await io.upload(pkg);after=pkg.resumeKey;
 }while(after);
 return {pushed,pulled};
}

function showStatus(){
 const line=document.querySelector('#webDavStatus');if(line)line.textContent=status+(lastSync?' · '+new Date(lastSync).toLocaleString():'');
 const button=document.querySelector('#webDavNow');if(button)button.disabled=!!running||button.dataset.configured!=='true';
 const account=document.querySelector('#webDavAccount');if(account)account.disabled=!!running;
}
export function syncWebDavNow(){
 if(running)return running;
 running=(async()=>{
  const c=config();if(!c)throw Error('请先配置 WebDAV 账户');
  const ready=()=>config()?.remoteId===c.remoteId&&(options.canApply?.()??true);
  if(!ready())throw Error('请返回书架后再同步');
  status='正在同步';showStatus();
  const request=(...args)=>{if(config()?.remoteId!==c.remoteId)throw Error('同步账户已更改');return nativeRequest(...args)};
  const result=await reconcileWebDav({endpoint:c.url,remoteId:c.remoteId,request,canApply:ready,onApplied:options.onApplied,
   onMerging:value=>{applying=value}});
  lastSync=Date.now();status='已上传 '+result.pushed+' 条，合并 '+result.pulled+' 条';return result;
 })().catch(err=>{status=err.message||'同步失败';throw err}).finally(()=>{running=null;showStatus()});
 showStatus();return running;
}
async function automatic(){
 if(document.hidden||running||!webDavAvailable()||options.canApply?.()===false)return;
 try{if(config()&&await loadLocalPreference(settingsKey)===true)await syncWebDavNow()}catch{}
}
export function startWebDavSync(settings={}){
 stopEvents?.();options=settings;
 const wake=()=>{void automatic()};
 if(webDavAvailable()){
  interval=setInterval(wake,5*60*1000);window.addEventListener('online',wake);document.addEventListener('visibilitychange',wake);wake();
 }
 stopEvents=()=>{clearInterval(interval);window.removeEventListener('online',wake);document.removeEventListener('visibilitychange',wake)};
 return stopEvents;
}
export async function openWebDavSettings(){
 if(!webDavAvailable())throw Error('WebDAV 同步需要 Android 应用');
 let c;
 try{c=config()}catch(err){status=err.message}
 const enabled=await loadLocalPreference(settingsKey)===true;
 const dlg=modal('WebDAV 同步','<p class="detail">'+(c?esc(c.url):'连接坚果云或 NAS 的 WebDAV 目录。')+'</p>'+
  '<button id="webDavAccount" type="button" class="secondary">'+(c?'更改账户':'配置账户')+'</button> '+
  '<label><input id="webDavAuto" type="checkbox" '+(enabled?'checked ':'')+(!c?'disabled':'')+'> 在书架中每 5 分钟自动同步</label>'+
  '<p id="webDavStatus" role="status"></p><div class="foot"><button type="button" class="primary" id="webDavNow" '+(!c?'disabled':'')+'>立即同步</button></div>');
 const account=dlg.querySelector('#webDavAccount'),auto=dlg.querySelector('#webDavAuto'),now=dlg.querySelector('#webDavNow');
 now.dataset.configured=String(!!c);account.disabled=!!running;
 account.onclick=async()=>{
  account.disabled=true;
  try{await callback(id=>bridge().configure(id),20*60*1000);if(dlg.open)await openWebDavSettings()}
  catch(err){status=err.message;showStatus()}finally{account.disabled=false}
 };
 auto.onchange=async()=>{try{await saveLocalPreference(settingsKey,auto.checked);if(auto.checked)void automatic()}catch{auto.checked=!auto.checked;status='本机同步设置保存失败';showStatus()}};
 now.onclick=()=>syncWebDavNow().catch(()=>{});showStatus();now.disabled=!c||!!running;
}
