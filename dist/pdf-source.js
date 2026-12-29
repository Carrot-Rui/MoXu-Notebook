// Read-only PDF locators and range access shared by viewing and attachment streaming.
export const pdfRangeSize=262144;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const validPdfId=id=>uuid.test(id);
const dirName='moxu-pdf-sources';
export const isManagedPdf=s=>!!s&&['native-pdf','opfs-pdf'].includes(s.kind)&&validPdfId(s.fileId)&&
 Number.isSafeInteger(s.size)&&s.size>0&&s.type==='application/pdf';
export const nativePdfURL=s=>'https://appassets.androidplatform.net/local-pdf/'+s.fileId;
export async function pdfDirectory(create=false){
 if(!globalThis.navigator?.storage?.getDirectory)throw Error('此环境无法保存大 PDF，请在支持本机文件存储的浏览器或新版安卓应用中打开');
 return (await navigator.storage.getDirectory()).getDirectoryHandle(dirName,{create});
}
export async function localPdfFile(ref){
 try{
  const file=await (await (await pdfDirectory()).getFileHandle(ref.fileId)).getFile();
  if(file.size!==ref.size)throw Error();
  return file;
 }catch{throw Error('本机 PDF 源文件缺失或已更改，请重新导入原文件或恢复备份')}
}
export async function pdfWindow(source,start,end,signal){
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>source.size)throw Error('PDF 分片范围无效');
 signal?.throwIfAborted();
 if(!isManagedPdf(source)||source.kind==='opfs-pdf'){
  const blob=isManagedPdf(source)?await localPdfFile(source):source;
  return new Uint8Array(await blob.slice(start,end).arrayBuffer());
 }
 const url=nativePdfURL(source),r=await fetch(url,{headers:{Range:'bytes='+start+'-'+(end-1)},cache:'no-store',signal});
 const expected='bytes '+start+'-'+(end-1)+'/'+source.size;
 if(r.status!==206||r.headers.get('Content-Range')!==expected){
  await r.body?.cancel().catch(()=>{});
  throw Error(r.status===404||r.status===410?'本机 PDF 授权失效或源文件已移除，请重新选择原文件':'安卓 PDF 分片读取失败，请更新应用并重新打开');
 }
 const bytes=new Uint8Array(await r.arrayBuffer());
 if(bytes.length!==end-start)throw Error('PDF 分片不完整');
 return bytes;
}
