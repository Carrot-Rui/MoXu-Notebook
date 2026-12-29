// The packaged Android app exposes this local-only sink after consent. Error
// messages may contain note text or credentials; send only known script locations.
(() => {
 const sink=window.MoxuPrivacy;
 if(typeof sink?.noteJsError!=='function')return;
 function report(kind,stack,file,line,col){
  try{
   const where=[];
   const location=(url,l,c)=>{
    try{
     const u=new URL(url,window.location.href);
     if(u.origin!==window.location.origin)return;
     const path=u.pathname.replace(/^\/assets\/web\//,'/').slice(1);
     if(!/^[a-z][a-z0-9-]{0,48}\.(?:m?js|html)$/.test(path))return;
     const row=path+'@'+Math.max(0,Math.trunc(l)||0)+':'+Math.max(0,Math.trunc(c)||0);
     if(!where.includes(row))where.push(row);
    }catch{}
   };
   if(file)location(file,line,col);
   for(const match of (typeof stack==='string'?stack.slice(0,12000):'').matchAll(/(https:\/\/[^\s()]{1,500}?):(\d{1,9}):(\d{1,9})(?=\)|\s|$)/g)){
    location(match[1],Number(match[2]),Number(match[3]));if(where.length>=12)break;
   }
   sink.noteJsError(kind,where.join('\n'));
  }catch{}
 }
 window.addEventListener('error',e=>report('error',e.error?.stack,e.filename,e.lineno,e.colno));
 window.addEventListener('unhandledrejection',e=>report('rejection',e.reason instanceof Error?e.reason.stack:''));
})();
