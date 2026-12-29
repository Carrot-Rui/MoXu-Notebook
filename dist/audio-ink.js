import {appendRecording,clearRecording,recordedChunks} from './recording-journal.js';
import {seekableWebm} from './seekable-webm.js';
import {RecordingClock} from './audio-timeline.js';
import {queryPageInk} from './draw.js';
import {hitStroke} from './stroke-eraser.js';
import {strokeLayer,layerShown} from './layers.js';
import {uid} from './ui.js';

const mimeChoices=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4','audio/webm'];
let microphoneOwner=null;
const timeLabel=ms=>{
 const seconds=Math.max(0,Math.floor(ms/1000));
 return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
};
const shortDate=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const release=stream=>stream?.getTracks().forEach(track=>track.stop());

export function makeRecorder(stream){
 if(typeof MediaRecorder.isTypeSupported==='function'){
  for(const mimeType of mimeChoices){
   if(!MediaRecorder.isTypeSupported(mimeType))continue;
   try{return new MediaRecorder(stream,{mimeType,audioBitsPerSecond:48000})}catch{}
  }
 }
 return new MediaRecorder(stream);
}

const controls='<button type="button" data-audio="record">开始录音</button><button type="button" data-audio="pause" hidden>暂停</button><button type="button" data-audio="stop" hidden>结束</button><output data-audio="status" role="status"></output><select data-audio="clip" aria-label="选择本页录音" hidden></select><button type="button" data-audio="replay" aria-pressed="false" hidden>笔迹回放</button><button type="button" data-audio="play" hidden>播放</button><input type="range" min="0" step="1" value="0" data-audio="seek" aria-label="录音播放进度" hidden><output data-audio="clock" aria-live="off" hidden></output>';

export class AudioInk {
 constructor({getDoc,getPage,persist,redraw,notify}){
  Object.assign(this,{getDoc,getPage,persist,redraw,notify});
  this.open=false;
  this.token=0;
  this.onInterrupted=()=>{if(this.recording){this.notify('安卓录音服务已中断，正在保存音频');this.end().catch(e=>this.notify(e.message))}};
  this.onHide=()=>{if(this.recording)this.end().catch(e=>this.notify(e.message))};
 }
 mount(host){
  this.host=host;
  this.bar=document.createElement('div');
  this.bar.className='audioInkBar';
  this.bar.setAttribute('role','group');
  this.bar.setAttribute('aria-label','录音与笔迹同步');
  this.bar.innerHTML=controls;
  host.querySelector('.edTop').after(this.bar);
  this.parts=Object.fromEntries([...this.bar.querySelectorAll('[data-audio]')].map(el=>[el.dataset.audio,el]));
  this.clipKey=null;
  this.bar.onclick=e=>{
   const action=e.target.closest('button')?.dataset.audio;
   if(!action)return;
   const actions={record:()=>this.unsaved?this.retry():this.start(),pause:()=>this.pauseOrResume(),stop:()=>this.end(),
    replay:()=>this.replay?this.exitReplay():this.select(this.currentClip()),play:()=>this.togglePlay()};
   Promise.resolve().then(actions[action]).catch(err=>this.notify(err.message));
  };
  this.parts.clip.onchange=()=>{
   this.selected=this.parts.clip.value;
   if(this.replay)this.select(this.currentClip());
   this.refresh();
  };
  this.parts.seek.oninput=()=>{this.seek(this.parts.seek.valueAsNumber);this.refresh()};
  this.refresh();
 }
 toggle(){
  this.open=!this.open;
  if(!this.open)this.exitReplay();
  this.refresh();
 }
 inReplay(){return Boolean(this.replay)}
 playhead(){
  if(!this.replay)return null;
  return {audioId:this.replay.clip.audioId,timeMs:this.replay.pendingMs??Math.round(this.replay.player.currentTime*1000)};
 }
 stamp(page,tool){
  const r=this.recording;
  if(!r||r.recorder.state!=='recording'||r.stopping||['laser','eraser'].includes(tool))return {};
  r.pages.add(page);
  return {audioId:r.audioId,audioOffsetMs:r.clock.read()};
 }
 async start(){
  if(this.recording||this.requesting)return;
  if(microphoneOwner&&microphoneOwner!==this)throw Error('另一编辑分屏正在录音');
  if(!globalThis.navigator?.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined')throw Error('此环境未提供录音接口，请在支持麦克风的浏览器或新版安卓应用中打开');
  if(this.unsaved)await this.retry();
  this.exitReplay();
  const doc=this.getDoc(),page=this.getPage(),ticket=++this.token;
  microphoneOwner=this;
  this.requesting=true;this.refresh();
  let stream,nativeService=false;
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
   if(ticket!==this.token||doc!==this.getDoc()){release(stream);return}
   const recorder=makeRecorder(stream),clock=new RecordingClock();
   const r={audioId:uid(),doc,pages:new Set([page]),stream,recorder,clock,chunks:[],startTime:Date.now()};
   let resolve,reject;
   r.done=new Promise((ok,no)=>{resolve=ok;reject=no});
   r.done.catch(()=>{});
   recorder.ondataavailable=e=>{if(e.data?.size)appendRecording(r,e.data,message=>this.notify(message))};
   recorder.onstop=()=>this.finalize(r).then(resolve,reject);
   recorder.onerror=e=>{
    if(r.stopping)return;
    this.notify('录音设备中断，正在保存已有音频');
    this.end().catch(err=>this.notify(err.message));
   };
   r.trackEnded=()=>{if(!r.stopping)this.end().catch(e=>this.notify(e.message))};
   for(const track of stream.getAudioTracks())track.addEventListener('ended',r.trackEnded);
   if(typeof globalThis.MoxuPrivacy?.beginRecording==='function'){
    nativeService=globalThis.MoxuPrivacy.beginRecording();
    if(!nativeService)throw Error('无法启动安卓前台录音服务，请返回笔记页面重试');
    r.nativeService=true;
   }
   recorder.start(1000);clock.resume();
   this.recording=r;
   this.timer=setInterval(()=>this.refresh(),500);
   globalThis.addEventListener?.('pagehide',this.onHide);
   globalThis.addEventListener?.('moxu-recording-interrupted',this.onInterrupted);
  }catch(err){
   if(nativeService)globalThis.MoxuPrivacy?.endRecording();
   if(ticket===this.token&&microphoneOwner===this)microphoneOwner=null;
   release(stream);
   if(err.name==='NotAllowedError')throw Error('未获得麦克风权限，请在浏览器或安卓应用设置中允许录音');
   throw err;
  }finally{if(ticket===this.token){this.requesting=false;this.refresh()}}
 }
 pauseOrResume(){
  const r=this.recording;if(!r||r.stopping)return;
  if(r.recorder.state==='recording'){r.recorder.pause();r.clock.pause()}
  else if(r.recorder.state==='paused'){r.recorder.resume();r.clock.resume()}
  this.refresh();
 }
 async end(){
  if(this.requesting&&!this.recording){
   this.requesting=false;this.token++;if(microphoneOwner===this)microphoneOwner=null;this.refresh();return;
  }
  const r=this.recording;if(!r)return;
  if(!r.stopping){
   r.stopping=true;r.clock.pause();this.refresh();
   if(r.recorder.state!=='inactive')r.recorder.stop();
  }
  return r.done;
 }
 async finalize(r){
  r.stopping=true;r.clock.pause();
  for(const track of r.stream.getAudioTracks())track.removeEventListener('ended',r.trackEnded);
  release(r.stream);
  if(r.nativeService){globalThis.MoxuPrivacy?.endRecording();r.nativeService=false}
  globalThis.removeEventListener?.('moxu-recording-interrupted',this.onInterrupted);
  clearInterval(this.timer);
  globalThis.removeEventListener?.('pagehide',this.onHide);
  try{
   if(!r.chunks.length)throw Error('录音设备没有返回可保存的声音');
   const chunks=await recordedChunks(r);
   const mimeType=r.recorder.mimeType||chunks[0].type||'audio/webm';
   const durationMs=r.clock.read();
   const blob=await seekableWebm(new Blob(chunks,{type:mimeType}),durationMs);
   const clip={audioId:r.audioId,startTime:r.startTime,durationMs,mimeType,blob};
   const pages=[...r.pages].filter(page=>r.doc.pages.includes(page));
   if(!pages.length&&r.doc.pages.length)pages.push(r.doc.pages[0]);
   for(const p of pages)p.recordings=[...(p.recordings||[]),clip];
   this.unsaved={doc:r.doc,pages,draft:r.draft};
   await this.retry();
   if(this.getDoc()===r.doc)this.selected=clip.audioId;
  }finally{
   r.chunks.length=0;
   if(this.recording===r)this.recording=null;
   if(microphoneOwner===this)microphoneOwner=null;
   this.refresh();
  }
 }
 async retry(){
  const pending=this.unsaved;if(!pending)return;
  // Cross-page references and the attachment are written together.
  if(pending.pages.length===1)await this.persist(pending.doc,false,{page:pending.pages[0]});
  else await this.persist(pending.doc);
  if(this.unsaved===pending)this.unsaved=null;
  await clearRecording(pending.draft).catch(()=>this.notify('录音已保存，临时分片将在下次启动时清理'));
  this.refresh();
 }
 clips(){return this.getPage()?.recordings||[]}
 currentClip(){
  const clips=this.clips();
  return clips.find(r=>r.audioId===this.selected)||clips.at(-1);
 }
 select(clip){
  if(!clip?.blob||!(clip.blob instanceof Blob))throw Error('没有找到本段录音的附件');
  this.exitReplay();
  const player=new Audio(),url=URL.createObjectURL(clip.blob);
  this.selected=clip.audioId;
  const replay={player,url,clip,pendingMs:null};
  this.replay=replay;
  const tick=()=>{if(this.replay===replay){this.redraw();this.refresh()}};
  player.preload='auto';
  player.onloadedmetadata=()=>{
   if(this.replay!==replay)return;
   if(replay.pendingMs!==null)this.seek(replay.pendingMs);
   tick();
  };
  for(const key of ['ontimeupdate','onseeked','onpause','onplay','onended'])player[key]=tick;
  player.onerror=()=>{if(this.replay===replay){this.exitReplay();this.notify('这段录音无法在当前设备播放')}};
  player.src=url;
  this.redraw();this.refresh();
 }
 seek(ms){
  const r=this.replay;if(!r||!Number.isFinite(ms))return;
  const target=Math.max(0,Math.min(r.clip.durationMs,ms));
  if(r.player.readyState<1){r.pendingMs=target;this.redraw();this.refresh();return}
  r.pendingMs=null;
  r.player.currentTime=target/1000;
  this.redraw();this.refresh();
 }
 async togglePlay(){
  if(!this.replay)this.select(this.currentClip());
  const player=this.replay.player;
  if(player.paused)await player.play();else player.pause();
 }
 tap(page,point,radius){
  if(!this.replay)return false;
  const [x,y]=point,rect=[x-radius,y-radius,x+radius,y+radius];
  const stroke=queryPageInk(page,rect).reverse().find(s=>s.audioId&&Number.isFinite(s.audioOffsetMs)&&!s.deleted&&
   layerShown(page,strokeLayer(s))&&hitStroke(s,point,point,radius));
  if(!stroke)return false;
  const clip=(page.recordings||[]).find(c=>c.audioId===stroke.audioId)||
   this.getDoc()?.pages.flatMap(p=>p.recordings||[]).find(c=>c.audioId===stroke.audioId);
  if(!clip){this.notify('这条笔迹的录音附件已缺失');return true}
  try{
   if(this.replay.clip.audioId!==clip.audioId)this.select(clip);
   this.seek(stroke.audioOffsetMs);
   this.replay.player.play().catch(()=>this.notify('请点击播放按钮继续回放'));
  }catch(e){this.notify(e.message)}
  return true;
 }
 exitReplay(){
  const r=this.replay;if(!r)return;
  this.replay=null;
  r.player.onerror=r.player.onloadedmetadata=null;
  r.player.pause();
  r.player.removeAttribute('src');r.player.load();
  URL.revokeObjectURL(r.url);
  this.redraw();this.refresh();
 }
 refresh(){
  if(!this.bar?.isConnected)return;
  const p=this.parts,r=this.recording,clip=this.replay?.clip||this.currentClip();
  const clips=this.clips(),busy=Boolean(r||this.requesting),replay=this.replay;
  this.bar.hidden=!this.open;
  const toggle=this.host?.querySelector('[data-act="audioInk"]');
  if(toggle){
   toggle.setAttribute('aria-expanded',String(this.open));
   toggle.toggleAttribute('data-recording',busy);
  }
  if(!this.open)return;
  const key=clips.map(c=>c.audioId).join(',');
  if(key!==this.clipKey){
   this.clipKey=key;
   p.clip.replaceChildren(...clips.map((c,i)=>new Option('录音 '+(i+1)+' · '+shortDate.format(c.startTime),c.audioId)));
  }
  p.record.hidden=!!r;
  p.record.disabled=!!this.requesting||!!r?.stopping;
  p.record.textContent=this.unsaved?'重试保存':'开始录音';
  p.pause.hidden=p.stop.hidden=!r;
  p.pause.disabled=p.stop.disabled=!!r?.stopping;
  p.pause.textContent=r?.recorder.state==='paused'?'继续':'暂停';
  p.status.textContent=this.requesting?'正在请求麦克风':r?(r.stopping?'正在保存':r.recorder.state==='paused'?'已暂停':'录音中'):this.unsaved?'保存失败':'';
  p.clip.hidden=busy||!clips.length;p.replay.hidden=p.play.hidden=busy||!clip;
  if(clips.some(c=>c.audioId===clip?.audioId))p.clip.value=clip.audioId;
  p.replay.setAttribute('aria-pressed',String(!!replay));
  p.replay.textContent=replay?'退出笔迹回放':'笔迹回放';
  p.play.textContent=replay&&!replay.player.paused?'暂停播放':'播放';
  p.seek.hidden=busy||!replay;
  if(replay){p.seek.max=String(clip.durationMs);p.seek.value=String(this.playhead().timeMs)}
  p.clock.hidden=!r&&!clip;
  p.clock.textContent=r?timeLabel(r.clock.read()):clip?timeLabel(replay?this.playhead().timeMs:0)+' / '+timeLabel(clip.durationMs):'';
 }
 async finish(){
  this.exitReplay();
  await this.end();
  if(this.unsaved)await this.retry();
 }
 dispose(){
  this.open=false;
  this.finish().catch(e=>this.notify(e.message));
  this.host=this.bar=this.parts=null;
 }
}
