import {BackupDigest} from './backup-digest.js';

export const validSyncId=value=>typeof value==='string'&&value.length>0&&value.length<=240;
// Legacy backups may have been imported on several devices already. Give the
// same overlong ID the same replacement everywhere, including forward links.
export function portableId(value){
 if(typeof value!=='string'||value.length<=240)return value;
 const digest=new BackupDigest();digest.text(JSON.stringify(value));
 return 'moxu-legacy-'+digest.finish();
}
function fields(row,names){
 if(!row||typeof row!=='object')return;
 for(const key of names)if(typeof row[key]==='string'&&row[key].length>240)row[key]=portableId(row[key]);
}
export function normalizeStroke(stroke){
 fields(stroke,['id']);fields(stroke?.origin,['doc','page']);
}
export function normalizePage(page){
 if(!page||typeof page!=='object')return;
 fields(page,['id','bookmarkParent','chapterParent']);
 if(Array.isArray(page.strokes))for(const stroke of page.strokes)normalizeStroke(stroke);
 if(Array.isArray(page.ocr))for(const hit of page.ocr)if(Array.isArray(hit?.inkIds))hit.inkIds=hit.inkIds.map(portableId);
 for(const key of ['strokeTombstones','inkLayers','customLayers'])
  if(Array.isArray(page[key]))for(const entry of page[key])fields(entry,key==='customLayers'?['uuid']:['id']);
}
export function normalizeFile(file){
 fields(file,['id','parent','afterPurge']);
 if(Array.isArray(file?.pageIds))file.pageIds=file.pageIds.map(portableId);
}
export function normalizeOperation(op){
 fields(op,['docId','pageId','targetId','afterPurge']);
 const set=op.payload?.set;
 if(!set)return op;
 if(op.type.startsWith('document.'))normalizeFile(set);
 else if(op.type.startsWith('page.'))normalizePage(set);
 else normalizeStroke(set);
 return op;
}
export function normalizeMarker(marker){fields(marker,['docId','opId','baseOpId'])}
