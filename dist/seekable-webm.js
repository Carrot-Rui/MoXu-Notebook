// MediaRecorder emits live WebM. Index the original Opus clusters without
// decoding audio or holding the entire recording in an ArrayBuffer.
const segment=0x18538067,info=0x1549a966,tracks=0x1654ae6b,cluster=0x1f43b675,cues=0x1c53bb6b,seekHead=0x114d9b74;
const topLevel=new Set([cluster,info,tracks,cues,seekHead,0x1254c367,0x1941a469,0x1043a770]);
function uint(value,length){
 if(!length)length=Math.max(1,Math.ceil(Math.log2(value+1)/8));
 const bytes=new Uint8Array(length);
 for(let i=length-1;i>=0;i--){bytes[i]=value%256;value=Math.floor(value/256)}
 return bytes;
}
function join(parts){
 const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
 let at=0;for(const part of parts){out.set(part,at);at+=part.length}
 return out;
}
function element(id,...parts){
 const body=join(parts),length=Math.max(1,Math.ceil(Math.log2(body.length+2)/7)),size=uint(body.length,length);
 size[0]|=1<<(8-length);
 return join([uint(id),size,body]);
}
function vint(bytes,at,asId=false){
 const first=bytes[at];if(!first)throw Error('WebM header');
 let mask=128,length=1;while(!(first&mask)){mask>>=1;length++}
 if(at+length>bytes.length||asId&&length>4)throw Error('WebM element');
 let value=asId?first:first-mask,unknown=!asId&&value===mask-1;
 for(let i=1;i<length;i++){unknown=unknown&&bytes[at+i]===255;value=value*256+bytes[at+i]}
 if(!unknown&&!Number.isSafeInteger(value))throw Error('WebM element too large');
 return {length,value:unknown?Infinity:value};
}
function header(bytes,at){
 const id=vint(bytes,at,true),size=vint(bytes,at+id.length);
 return {id:id.value,length:id.length+size.length,size:size.value};
}
function number(bytes){let n=0;for(const v of bytes)n=n*256+v;return n}
function indexedInfo(bytes,durationMs){
 let scale=1000000;const kept=[];
 for(let at=0;at<bytes.length;){
  const h=header(bytes,at),start=at+h.length,end=start+h.size;
  if(end>bytes.length)throw Error('WebM info');
  if(h.id===0x2ad7b1)scale=number(bytes.subarray(start,end));
  if(h.id!==0x4489&&h.id!==0xbf)kept.push(bytes.subarray(at,end));
  at=end;
 }
 const value=new Uint8Array(8);new DataView(value.buffer).setFloat64(0,durationMs*1000000/scale);
 return element(info,...kept,element(0x4489,value));
}

export async function seekableWebm(blob,durationMs){
 if(!blob.type.includes('webm')||blob.size<32||durationMs<=0)return blob;
 let start=-1,buffer;
 async function read(at,n=16){
  if(start<0||at<start||at+n>start+buffer.length){
   start=at;buffer=new Uint8Array(await blob.slice(at,at+Math.max(n,65536)).arrayBuffer());
  }
  return buffer.subarray(at-start,at-start+n);
 }
 try{
  const leading=header(await read(0),0);
  if(leading.id!==0x1a45dfa3)return blob;
  const segmentAt=leading.length+leading.size,seg=header(await read(segmentAt),0);
  if(seg.id!==segment)return blob;
  let at=segmentAt+seg.length,infoBytes,trackBytes,trackNo=1,foundTrack=false;
  const clusters=[];
  while(at<blob.size){
   const h=header(await read(at),0),body=at+h.length;
   const end=Math.min(blob.size,body+h.size);
   if(h.id===info&&h.size<1048576)infoBytes=indexedInfo(await read(body,h.size),durationMs);
   else if(h.id===tracks&&h.size<1048576)trackBytes=blob.slice(at,end);
   else if(h.id===cluster){
    let childAt=body,stamp=null;
    while(childAt<end){
     const child=header(await read(childAt),0);
     if(topLevel.has(child.id))break;
     const childBody=childAt+child.length;
     if(child.size===Infinity||childBody+child.size>end)return blob;
     if(child.id===0xe7)stamp=number(await read(childBody,child.size));
     if(child.id===0xa3&&!foundTrack){
      trackNo=vint(await read(childBody,Math.min(8,child.size)),0).value;foundTrack=true;
     }
     childAt=childBody+child.size;
     if(Number.isFinite(h.size)&&stamp!==null&&foundTrack){childAt=end;break}
    }
    if(stamp===null||childAt<=at)return blob;
    clusters.push({time:stamp,at,end:childAt});at=childAt;continue;
   }
   if(end<=at)return blob;
   at=end;
  }
  if(!clusters.length||!infoBytes||!trackBytes)return blob;
  function seekTable(infoOffset,tracksOffset,cuesOffset){
   return element(seekHead,...[[info,infoOffset],[tracks,tracksOffset],[cues,cuesOffset]].map(([id,pos])=>
    element(0x4dbb,element(0x53ab,uint(id)),element(0x53ac,uint(pos,6)))));
  }
  function cueTable(offset){
   const entries=clusters.map(c=>{
    const position=offset;offset+=c.end-c.at;
    return element(0xbb,element(0xb3,uint(c.time)),element(0xb7,element(0xf7,uint(trackNo)),element(0xf1,uint(position,6))));
   });
   // Avoid function argument count limits for unusually long recordings.
   return element(cues,join(entries));
  }
  const infoOffset=seekTable(0,0,0).length,tracksOffset=infoOffset+infoBytes.length,cuesOffset=tracksOffset+trackBytes.size;
  const head=seekTable(infoOffset,tracksOffset,cuesOffset),index=cueTable(cuesOffset+cueTable(0).length);
  return new Blob([blob.slice(0,segmentAt),uint(segment),Uint8Array.of(0xff),head,infoBytes,trackBytes,index,
   ...clusters.map(c=>blob.slice(c.at,c.end))],{type:blob.type});
 }catch{return blob} // Preserve a recorder's original bytes for unfamiliar containers.
}
