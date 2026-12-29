const contentsTitle=/^(?:目录|目錄|tableofcontents|contents|目次)$/i;
const heading=text=>text.normalize('NFKC').replace(/[\s\p{P}]+/gu,'').toLowerCase();
const tocRow=/^(.{2,180}?)(?:\s*[.·…．•]{2,}\s*|\s+)(\d{1,5})\s*$/u;

export async function destinationPage(pdf,destination){
 const ref=typeof destination==='string'?await pdf.getDestination(destination):destination;
 if(!ref?.length)return -1;
 return Number.isInteger(ref[0])?ref[0]:pdf.getPageIndex(ref[0]);
}
function textRows(content){
 const rows=[];
 for(const token of content.items){
  if(!token.str?.trim())continue;
  const y=token.transform[5],last=rows.at(-1);
  if(last&&Math.abs(last.y-y)<3)last.text+=' '+token.str;
  else rows.push({y,text:token.str});
 }
 return rows;
}
export async function detectPdfContents(pdf){
 if((await pdf.getOutline())?.length)return [];
 const labels=await pdf.getPageLabels(),candidates=[],links=[];
 let last=-2,scanned=0;
 for(let index=0;index<Math.min(pdf.numPages,20);index++){
  const page=await pdf.getPage(index+1);
  const rows=textRows(await page.getTextContent());
  const titled=rows.slice(0,12).some(row=>contentsTitle.test(heading(row.text)));
  if(!titled&&index!==last+1)continue;
  const entries=rows.flatMap(row=>{
   const match=row.text.match(tocRow);
   return match?[{title:match[1].trim(),label:match[2]}]:[];
  });
  const annotations=(await page.getAnnotations()).filter(a=>a.subtype==='Link'&&a.dest);
  if(!titled&&entries.length<2&&!annotations.length)continue;
  last=index;scanned++;
  for(const annotation of annotations){
   try{
    const to=await destinationPage(pdf,annotation.dest);
    const title=rows.filter(row=>row.y>=annotation.rect[1]-4&&row.y<=annotation.rect[3]+4).map(row=>row.text).join(' ').replace(tocRow,'$1').trim();
    if(to>index&&to<pdf.numPages&&title)links.push({source:to,title});
   }catch{}
  }
  if(!annotations.length)for(const entry of entries)candidates.push({...entry,contentsPage:index});
  if(scanned>=6)break;
 }
 const numeric=candidates.slice(0,300);
 // Page labels take precedence when the PDF defines them. Otherwise use physical pages
 // when plausible and look for a heading match to infer an unlabelled front-matter offset.
 let offset;
 if(!labels){
  const cache=new Map();
  async function firstRows(index){
   if(!cache.has(index))cache.set(index,textRows(await (await pdf.getPage(index+1)).getTextContent()).slice(0,14).map(row=>heading(row.text)).join(' '));
   return cache.get(index);
  }
  for(const {title,label,contentsPage} of numeric.slice(0,3)){
   const needle=heading(title);
   if(needle.length<3)continue;
   for(let delta=0;delta<=Math.min(16,contentsPage+5);delta++){
    const index=Number(label)-1+delta;
    if(index<=contentsPage||index>=pdf.numPages)continue;
    if((await firstRows(index)).includes(needle)){offset=delta;break}
   }
   if(offset!==undefined)break;
  }
 }
 for(const {title,label,contentsPage} of numeric){
  const index=labels?labels.indexOf(label):Number(label)-1+(offset??0);
  if(index>contentsPage&&index<pdf.numPages)links.push({source:index,title});
 }
 return links.filter((entry,index)=>links.findIndex(x=>x.title===entry.title&&x.source===entry.source)===index).slice(0,300);
}
