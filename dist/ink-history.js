// Commands retain individual additions/removals and changed fields, never page snapshots.
// Revisions are local render tokens. Persistent LWW revisions belong to data.js.
const revisions = new WeakMap();
export const getInkRevision = page => revisions.get(page) || 0;
const freshDelta = () => ({ add: [], remove: [], update: [], pageFields: {} });

export function newStrokeId() {
 if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
 const bytes = crypto.getRandomValues(new Uint8Array(16));
 bytes[6] = (bytes[6] & 15) | 64;
 bytes[8] = (bytes[8] & 63) | 128;
 return Array.from(bytes, (b,i) => ([4,6,8,10].includes(i) ? '-' : '') + b.toString(16).padStart(2,'0')).join('');
}

function identify(stroke) {
 stroke.id ||= newStrokeId();
 return stroke;
}

export function addStrokes(strokes, start = 0) {
 return { type: 'addStrokes', entries: strokes.map((s,i) => ({stroke: identify(s), index: start + i})) };
}

export function removeStrokes(entries) {
 return { type: 'removeStrokes', entries: entries.map(({stroke,index}) => ({stroke: identify(stroke), index})) };
}

export function updateStrokes(patches) {
 return { type: 'updateStrokes', patches };
}

export function reorderLayers(before, after) {
 return { type: 'reorderLayers', before: {layerOrder:before}, after: {layerOrder:after} };
}

const recordKeys = (left,right) => new Set([...Object.keys(left), ...Object.keys(right)]);
export function strokePatch(previous, next, index) {
 const before = {}, after = {};
 for (const key of recordKeys(previous,next)) {
  if (['id','deleted','updatedAt'].includes(key) || Object.is(previous[key],next[key])) continue;
  before[key] = previous[key];
  after[key] = next[key];
 }
 return Object.keys(after).length ? {id:identify(previous).id,index,before,after} : null;
}

// Older editing tools construct a proposed array. Reduce it to object-level changes
// immediately; ordinary pen-up and whole-stroke erasing bypass this conversion.
export function commandFromEdit(page, next) {
 const previous = page.strokes;
 const old = new Map(previous.map((s,index) => [identify(s).id, {stroke:s,index}]));
 const add = [], patches = [];
 for (let index=0; index<next.length; index++) {
  const stroke = identify(next[index]), entry = old.get(stroke.id);
  if (!entry) { add.push({stroke,index}); continue; }
  old.delete(stroke.id);
  if (entry.stroke === stroke) continue;
  const patch = strokePatch(entry.stroke,stroke,entry.index);
  if (patch) patches.push(patch);
 }
 const commands = [];
 if (old.size) commands.push(removeStrokes([...old.values()]));
 if (add.length) commands.push({type:'addStrokes',entries:add});
 if (patches.length) commands.push(updateStrokes(patches));
 return commands.length ? {type:'batch',commands} : null;
}

function makeDelta(command, forward) {
 const delta = freshDelta();
 function visit(cmd) {
  if (cmd.type === 'batch') {
   for (const child of forward ? cmd.commands : [...cmd.commands].reverse()) visit(child);
  } else if (cmd.type === 'addStrokes' || cmd.type === 'removeStrokes') {
   const list = ((cmd.type === 'addStrokes') === forward) ? delta.add : delta.remove;
   for (const entry of cmd.entries) list.push(entry);
  } else if (cmd.type === 'updateStrokes') {
   for (const {id,index,before,after} of cmd.patches)
    delta.update.push({id,index,fields:forward ? after : before});
  } else if (cmd.type === 'reorderLayers' || cmd.type === 'updateLayers') {
   Object.assign(delta.pageFields,forward ? cmd.after : cmd.before);
  } else throw Error('未知笔迹命令 '+cmd.type);
 }
 visit(command);
 return delta;
}

function assignFields(target, fields) {
 for (const [key,value] of Object.entries(fields)) {
  if (value === undefined) delete target[key];
  else target[key] = value;
 }
}

// Apply to the existing array so subscribers receive precisely the affected objects.
// Remove from the end, then insert at final positions to retain original z-order.
export function applyInkDelta(page, delta) {
 const rows = page.strokes, added = [], removed = [], updated = [];
 let indexes;
 const locate = (id,hint) => {
  if (rows[hint]?.id === id) return hint;
  indexes ||= new Map(rows.map((s,i) => [s.id,i]));
  return indexes.get(id) ?? -1;
 };
 const removals = delta.remove.map(entry => locate(entry.stroke.id,entry.index)).filter(i=>i>=0).sort((a,b)=>b-a);
 for (const index of removals) {
  const [stroke] = rows.splice(index,1);
  removed.push({stroke,index});
 }
 for (const entry of [...delta.add].sort((a,b)=>a.index-b.index)) {
  const index = Math.min(rows.length,Math.max(0,entry.index));
  rows.splice(index,0,entry.stroke);
  added.push({stroke:entry.stroke,index});
 }
 indexes = null;
 for (const {id,index:hint,fields} of delta.update) {
  const index = locate(id,hint);
  if (index<0) continue;
  const before = rows[index], after = {...before};
  assignFields(after,fields);
  rows[index] = after;
  updated.push({before,after,index});
 }
 assignFields(page,delta.pageFields);
 revisions.set(page,getInkRevision(page)+1);
 return {added,removed,updated,layersChanged:Object.keys(delta.pageFields).length>0};
}

export class InkHistory {
 constructor(limit=256) {
  this.limit = Math.max(1,limit);
  this.pages = new WeakMap();
 }
 clear() { this.pages = new WeakMap(); }
 entry(page) {
  let value = this.pages.get(page);
  if (!value || value.strokes !== page.strokes || value.version !== getInkRevision(page)) {
   value = {strokes:page.strokes,version:getInkRevision(page),undo:[],redo:[]};
   this.pages.set(page,value);
  }
  return value;
 }
 execute(page,command) {
  if (!command) return null;
  const value = this.entry(page);
  value.undo.push(command);
  if (value.undo.length > this.limit) value.undo.shift();
  value.redo.length = 0;
  value.version++;
  return makeDelta(command,true);
 }
 undo(page) { return this.step(page,false); }
 redo(page) { return this.step(page,true); }
 step(page,forward) {
  const value = this.entry(page), from = forward ? value.redo : value.undo;
  const command = from.pop();
  if (!command) return null;
  (forward ? value.undo : value.redo).push(command);
  value.version++;
  return makeDelta(command,forward);
 }
}
