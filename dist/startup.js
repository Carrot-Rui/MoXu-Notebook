// Earlier website builds installed a cache-first worker. Retire only that
// registration. Android assets have never needed an origin-level worker.
async function retireOldWebsiteCache(){
 if(window.MoxuAndroid||!('serviceWorker' in navigator))return false;
 const previous=new URL('./sw.js',import.meta.url).href;
 const registration=await navigator.serviceWorker.getRegistration(import.meta.url);
 const owned=registration&&[registration.installing,registration.waiting,registration.active].some(w=>w?.scriptURL===previous);
 if(!owned)return false;
 const controlled=navigator.serviceWorker.controller?.scriptURL===previous;
 if(!await registration.unregister())return false;
 if(controlled&&window.top===window){
  location.reload();return true;
 }
 return false;
}
try{
 if(!await retireOldWebsiteCache().catch(()=>false))await import('./app.js');
}catch(e){
 // Only a failed import should release Android's loading guard for double Back.
 window.moxuHandleBack=()=>false;
 const root=document.getElementById('app');
 if(root){
  root.innerHTML='<section class="empty" role="alert"><h2>墨序笔记未能启动</h2>'+
   '<p>请稍后重试。'+(window.MoxuAndroid?'连续按两次返回键可退出。':'')+'</p>'+
   '<button type="button" class="primary">重试</button></section>';
  root.querySelector('button').onclick=()=>location.reload();
 }
 throw e;
}
