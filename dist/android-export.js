// A provider result is the only save acknowledgement. A timeout must not
// cancel a provider write or mark its delta/backup as delivered.
const waiting=new Set();
function state(bridge){
 try{return JSON.parse(bridge.exportState())}catch{return null}
}
function acknowledge(bridge,id){
 try{return bridge.acknowledgeExport?.(id)!==false}catch{return false}
}
const timedOut='等待超时，未收到保存结果。请先检查目标文件，勿重复导出。';
export function resumeAndroidExport(bridge,notify){
 if(!bridge?.exportState)return;
 const initial=state(bridge),id=initial?.requestId;
 if(!id||waiting.has(id))return;
 let timer;
 const stop=()=>{clearTimeout(timer);window.removeEventListener('pagehide',stop)};
 function check(){
  const current=state(bridge);
  if(current?.requestId!==id||waiting.has(id))return stop();
  if(current.phase==='finished'){
   stop();
   if(acknowledge(bridge,id))notify(current.ok?'文件已保存':current.canceled?'已取消保存':current.error||'上次导出未完成，请检查目标文件');
   return;
  }
  timer=setTimeout(check,1000);
 }
 window.addEventListener('pagehide',stop);
 if(initial.phase==='writing')notify('此前的文件仍在保存，请勿重复导出');
 check();
}
export function finishAndroidExport(bridge,name,mime,{pollMs=1000,timeoutMs=30*60*1000}={}){
 if(!bridge.finishExportConfirmed){
  if(!bridge.finishExport(name,mime))return Promise.reject(Error('导出文件写入失败，请重试'));
  return Promise.resolve();
 }
 const requestId=globalThis.crypto.randomUUID?.()||('export-'+Date.now()+'-'+Math.random().toString(36).slice(2));
 return new Promise((resolve,reject)=>{
  let timer,timeout;
  function cleanup(){
   clearInterval(timer);clearTimeout(timeout);waiting.delete(requestId);
   window.removeEventListener('moxu-export-result',done);
  }
  function finish(result){
   if(result?.requestId!==requestId||!waiting.has(requestId))return;
   cleanup();acknowledge(bridge,requestId);
   if(result.ok)resolve();
   else if(result.canceled)reject(new DOMException('已取消保存','AbortError'));
   else reject(Error(result.error||'文件保存失败，请重试'));
  }
  const done=e=>finish(e.detail);
  const check=()=>{
   const current=state(bridge);
   if(current?.phase==='finished')finish(current);
  };
  waiting.add(requestId);
  window.addEventListener('moxu-export-result',done);
  try{
   if(!bridge.finishExportConfirmed(name,mime,requestId))throw Error('导出文件未完整写入，请重试');
   if(!waiting.has(requestId))return;
   if(bridge.exportState)timer=setInterval(check,pollMs);
   timeout=setTimeout(()=>{
    if(bridge.exportState)check();
    if(waiting.has(requestId)){cleanup();reject(Error(timedOut))}
   },timeoutMs);
  }catch(error){
   cleanup();
   try{bridge.cancelExport()}catch{}
   reject(error);
  }
 });
}
