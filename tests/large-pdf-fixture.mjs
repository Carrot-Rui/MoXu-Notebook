// A valid PDF with an unused 251 MiB stream. A sparse write keeps creation cheap.
// The rotated second page, its drawing commands, bookmarks and xref are at EOF.
export async function makeLargeFixture(write,skip=251*1024*1024,shared=false){
 const resource=shared?' /LargeResource 5 0 R':'';
 let pos=0;const offsets=[];
 async function append(text){await write(pos,text);pos+=text.length}
 async function obj(i,body){offsets[i]=pos;await append(i+' 0 obj\n'+body+'\nendobj\n')}
 await append('%PDF-1.7\n');
 await obj(1,'<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R >>');
 await obj(2,'<< /Type /Pages /Count 2 /Kids [3 0 R 6 0 R] >>');
 await obj(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600]'+resource+' /Contents 4 0 R >>');
 await obj(4,'<< /Length 0 >>\nstream\n\nendstream');
 offsets[5]=pos;
 await append('5 0 obj\n<< /Length '+skip+' >>\nstream\n');pos+=skip;await append('\nendstream\nendobj\n');
 await obj(6,'<< /Type /Page /Parent 2 0 R /Rotate 90 /MediaBox [0 0 720 480]'+resource+' /Contents 7 0 R >>');
 const drawing='0 0 1 rg 0 0 30 40 re f';
 await obj(7,'<< /Length '+drawing.length+' >>\nstream\n'+drawing+'\nendstream');
 await obj(8,'<< /Type /Outlines /First 9 0 R /Last 9 0 R /Count 1 >>');
 await obj(9,'<< /Title (Final page) /Parent 8 0 R /Dest [6 0 R /Fit] >>');
 const xref=pos;await append('xref\n0 10\n0000000000 65535 f \n');
 for(let i=1;i<offsets.length;i++)await append(String(offsets[i]).padStart(10,'0')+' 00000 n \n');
 await append('trailer\n<< /Size 10 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
 return pos;
}
export async function externalPdfFixture(mib=251,shared=false){
 const parts=[],zero=new Blob([new Uint8Array(1024*1024)]);
 let end=0;
 await makeLargeFixture((at,text)=>{
  for(let gap=at-end;gap>0;gap-=zero.size)parts.push(gap>=zero.size?zero:zero.slice(0,gap));
  parts.push(text);end=at+text.length;
 },mib*1024*1024,shared);
 return new File(parts,'large-fixture.pdf',{type:'application/pdf'});
}
// Browser acceptance runs the WebView's file-ID ABI against file-backed Blobs.
// Only the bridge is simulated. IDB, range transport, rendering and backup are real.
export function testNativeFiles(){
 const files=new Map(),writes=new Map(),original=window.fetch,previous=window.MoxuAndroid,stats={requests:0,bytes:0,largest:0};
 window.fetch=(input,options)=>{
  const url=String(input),prefix='https://appassets.androidplatform.net/local-pdf/';
  if(!url.startsWith(prefix))return original(input,options);
  const source=files.get(url.slice(prefix.length));if(!source)return Promise.resolve(new Response(null,{status:410}));
  const range=/^bytes=(\d+)-(\d+)$/.exec(options?.headers?.Range);
  if(!range)throw Error('Unexpected native full-file fetch');
  const [,first,last]=range.map(Number),n=last-first+1;
  stats.requests++;stats.bytes+=n;stats.largest=Math.max(stats.largest,n);
  return Promise.resolve(new Response(source.slice(first,last+1),{status:206,headers:{'Content-Range':'bytes '+first+'-'+last+'/'+source.size}}));
 };
 window.MoxuAndroid={
  beginPdfImport(name,size){const id=crypto.randomUUID();writes.set(id,{parts:[],size});return id},
  writePdfImport(id,chunk){const bytes=Uint8Array.from(atob(chunk),c=>c.charCodeAt(0));writes.get(id).parts.push(new Blob([bytes]));return true},
  finishPdfImport(id){const w=writes.get(id),blob=new Blob(w.parts,{type:'application/pdf'});if(blob.size!==w.size)return false;writes.delete(id);files.set(id,blob);return true},
  cancelPdfImport(id){return writes.delete(id)},discardPdfImport(id){return files.delete(id)}
 };
 return {stats,add(file){const fileId=crypto.randomUUID();files.set(fileId,file);return {kind:'native-pdf',storage:'native',fileId,name:file.name,size:file.size,type:'application/pdf'}},
  restore(){window.fetch=original;window.MoxuAndroid=previous;files.clear();writes.clear()}};
}
