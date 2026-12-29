// Logical media time excludes every pause. Canvas timestamps and MediaRecorder
// timeslices can use different clocks, so neither is used as the elapsed time.
export class RecordingClock {
 constructor(now=()=>performance.now()){
  this.now=now;
  this.elapsed=0;
  this.since=null;
 }
 resume(){if(this.since===null)this.since=this.now()}
 pause(){if(this.since!==null){this.elapsed=this.read();this.since=null}}
 read(){return Math.max(0,Math.round(this.elapsed+(this.since===null?0:this.now()-this.since)))}
}

export function replayAppearance(stroke,playhead){
 if(!playhead||!stroke.audioId||stroke.audioId!==playhead.audioId||!Number.isFinite(stroke.audioOffsetMs))return null;
 const age=playhead.timeMs-stroke.audioOffsetMs;
 const alpha=stroke.alpha??(stroke.tool==='marker'?.30:stroke.tool==='pencil'?.68:1);
 if(age<0)return {alpha:alpha*.26};
 const duration=stroke.points?.at(-1)?.[3]||0;
 if(age>duration+1100)return null;
 const pulse=(1+Math.cos(age*Math.PI/360))*.5;
 return {alpha:Math.min(1,alpha*(.9+.1*pulse)),color:'rgb('+Math.round(27+20*pulse)+', '+Math.round(110+55*pulse)+', 221)'};
}
