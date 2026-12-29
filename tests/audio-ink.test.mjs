import test from 'node:test';
import assert from 'node:assert/strict';
import {AudioInk} from '../dist/audio-ink.js';
import {RecordingClock,replayAppearance} from '../dist/audio-timeline.js';

function fakeStream(){
 const track=new EventTarget();
 track.stopped=false;
 track.stop=()=>{track.stopped=true};
 return {getTracks:()=>[track],getAudioTracks:()=>[track],track};
}
class Recorder {
 static isTypeSupported(type){return type==='audio/webm;codecs=opus'}
 constructor(stream,options){this.stream=stream;this.mimeType=options.mimeType;this.state='inactive'}
 start(){this.state='recording'}
 pause(){this.state='paused'}
 resume(){this.state='recording'}
 stop(){
  this.state='inactive';
  queueMicrotask(()=>{
   this.ondataavailable({data:new Blob(['voice'],{type:this.mimeType})});
   this.onstop();
  });
 }
}
class Player {
 constructor(){this.readyState=1;this.currentTime=0;this.paused=true}
 async play(){this.paused=false;this.onplay?.()}
 pause(){this.paused=true;this.onpause?.()}
 removeAttribute(key){delete this[key]}
 load(){}
}
function globals(t,stub){
 for(const [key,value] of Object.entries(stub)){
  const old=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{value,configurable:true});
  t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key]});
 }
}
function setup(doc){
 const writes=[],messages=[];
 let page=doc.pages[0],redraws=0;
 const controller=new AudioInk({getDoc:()=>doc,getPage:()=>page,persist:async(...args)=>{writes.push(args)},
  notify:m=>messages.push(m),redraw:()=>redraws++});
 return {controller,writes,messages,setPage:p=>{page=p},redraws:()=>redraws};
}
test('media clock excludes paused time, and replay styles respect stroke timing and marker alpha',()=>{
 let now=1000;
 const clock=new RecordingClock(()=>now);
 clock.resume();now=1350;clock.pause();now=9000;assert.equal(clock.read(),350);
 clock.resume();now=9100;assert.equal(clock.read(),450);
 const s={audioId:'r',audioOffsetMs:1000,tool:'marker',points:[[0,0,.5,0],[10,10,.5,1300]]};
 assert.deepEqual(replayAppearance(s,{audioId:'r',timeMs:500}),{alpha:.3*.26});
 assert.ok(replayAppearance(s,{audioId:'r',timeMs:2400}).color);
 assert.equal(replayAppearance(s,{audioId:'r',timeMs:4000}),null);
 assert.equal(replayAppearance(s,{audioId:'different',timeMs:1500}),null);
});
test('pause/resume, cross-page metadata, seek from transformed ink and resource cleanup',async t=>{
 const stream=fakeStream();
 globals(t,{navigator:{mediaDevices:{getUserMedia:async()=>stream}},MediaRecorder:Recorder,Audio:Player});
 const doc={id:'doc',pages:[{id:'p1',strokes:[]},{id:'p2',strokes:[]}]};
 const {controller:a,writes,messages,setPage}=setup(doc);
 await a.start();
 let now=1000;const clock=a.recording.clock;clock.now=()=>now;clock.since=0;
 const stamp=a.stamp(doc.pages[0],'pen');
 assert.ok(stamp.audioId);assert.equal(stamp.audioOffsetMs,1000);
 a.pauseOrResume();now+=60000;
 assert.deepEqual(a.stamp(doc.pages[0],'pen'),{});
 a.pauseOrResume();now+=1200;setPage(doc.pages[1]);
 const second=a.stamp(doc.pages[1],'ball');
 assert.equal(second.audioId,stamp.audioId);assert.equal(second.audioOffsetMs,2200);
 assert.deepEqual(a.stamp(doc.pages[1],'eraser'),{});
 const ink={tool:'ball',w:3,points:[[0,0,.5,0],[50,0,.5,80]],matrix:[1,0,0,1,90,100],...second};
 doc.pages[1].strokes=[ink];
 now+=300;
 await a.end();
 assert.equal(writes.length,1);assert.equal(writes[0].length,1);assert.equal(writes[0][0],doc);
 const rec=doc.pages[0].recordings[0];
 assert.ok(rec.startTime>0);assert.equal(rec.durationMs,2500);assert.equal(rec.mimeType,'audio/webm;codecs=opus');
 assert.equal(await rec.blob.text(),'voice');assert.equal(doc.pages[1].recordings[0].blob,rec.blob);
 assert.ok(stream.track.stopped);
 a.select(rec);assert.ok(a.inReplay());
 assert.equal(a.tap(doc.pages[1],[10,0],3),false);
 assert.equal(a.tap(doc.pages[1],[110,100],3),true);
 assert.equal(a.replay.player.paused,false);assert.equal(a.playhead().timeMs,2200);
 a.exitReplay();assert.equal(a.playhead(),null);assert.deepEqual(messages,[]);
});
test('closing while permission prompt is outstanding releases a late stream',async t=>{
 let grant;
 const stream=fakeStream(),doc={pages:[{id:'p',strokes:[]}]};
 globals(t,{navigator:{mediaDevices:{getUserMedia:()=>new Promise(ok=>grant=ok)}},MediaRecorder:Recorder});
 const {controller:a,writes}=setup(doc);
 const pending=a.start();a.dispose();grant(stream);await pending;
 assert.equal(a.recording,undefined);assert.equal(writes.length,0);assert.ok(stream.track.stopped);
});
test('an interrupted save can be retried without duplicating a recording',async t=>{
 const stream=fakeStream(),page={id:'p',strokes:[]},doc={pages:[page]};
 globals(t,{navigator:{mediaDevices:{getUserMedia:async()=>stream}},MediaRecorder:Recorder});
 const {controller:a}=setup(doc);let attempts=0;
 a.persist=async()=>{if(!attempts++)throw Error('disk full')};
 await a.start();await assert.rejects(a.end(),/disk full/);assert.ok(a.unsaved);
 await a.retry();assert.equal(attempts,2);assert.equal(page.recordings.length,1);assert.ok(!a.unsaved);
});

test('indexed Opus WebM preserves decoded audio and seeks across clusters',async t=>{
 const {spawnSync}=await import('node:child_process');
 const fs=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {seekableWebm}=await import('../dist/seekable-webm.js');
 if(['ffmpeg','ffprobe'].some(binary=>spawnSync(binary,['-version']).status!==0))return t.skip('FFmpeg unavailable');
 const temp=await fs.mkdtemp(join(tmpdir(),'moxu-opus-'));
 t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const raw=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=6',
  '-c:a','libopus','-b:a','32000','-cluster_time_limit','500','-f','webm','pipe:1']);
 if(raw.status!==0&&raw.stderr.toString().includes('Unknown encoder'))return t.skip('FFmpeg lacks Opus encoder');
 assert.equal(raw.status,0,raw.stderr.toString());
 const live=new Blob([raw.stdout],{type:'audio/webm;codecs=opus'}),indexed=await seekableWebm(live,6000);
 assert.notEqual(indexed,live);
 const path=join(temp,'indexed.webm');await fs.writeFile(path,new Uint8Array(await indexed.arrayBuffer()));
 const probe=(args)=>spawnSync('ffprobe',['-v','error',...args,path],{encoding:'utf8'}).stdout.trim();
 assert.equal(parseFloat(probe(['-show_entries','format=duration','-of','csv=p=0'])),6);
 const packet=parseFloat(probe(['-read_intervals','4%+0.025','-select_streams','a','-show_packets','-show_entries','packet=pts_time','-of','csv=p=0']));
 assert.ok(packet>=3&&packet<=4.1,'demuxer must seek to a cluster close to 4 s');
 const hash=(input,stdin)=>spawnSync('ffmpeg',['-v','error','-i',input,'-f','hash','-hash','SHA256','-'],{input:stdin}).stdout.toString();
 assert.equal(hash(path),hash('pipe:0',raw.stdout));
});
test('Android foreground notice spans recording and pause, closes on normal stop or recorder start failure',async t=>{
 const calls=[],doc={pages:[{strokes:[]}]},stream=fakeStream();
 const bridge={beginRecording(){calls.push('start');return true},endRecording(){calls.push('end')}};
 globals(t,{MoxuPrivacy:bridge,MediaRecorder:Recorder,navigator:{mediaDevices:{getUserMedia:async()=>stream}}});
 const {controller}=setup(doc);
 await controller.start();assert.deepEqual(calls,['start']);
 controller.pauseOrResume();controller.pauseOrResume();assert.deepEqual(calls,['start']);
 await controller.end();assert.deepEqual(calls,['start','end']);
 Object.defineProperty(globalThis,'MediaRecorder',{value:class extends Recorder {start(){throw Error('recorder failed')}},configurable:true});
 await assert.rejects(controller.start(),/recorder failed/);assert.deepEqual(calls,['start','end','start','end']);
 bridge.beginRecording=()=>false;
 await assert.rejects(controller.start(),/前台录音服务/);assert.equal(controller.recording,null);
});
