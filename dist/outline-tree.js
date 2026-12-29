export function outlineRows(pages,kind){
 const nodes=new Map(pages.flatMap((p,index)=>p[kind]?[[p.id,{id:p.id,index,label:p[kind],parent:p[kind+'Parent']}]]:[]));
 const children=new Map();
 for(const row of nodes.values()){
  let parent=nodes.get(row.parent),cursor=parent;
  const seen=new Set([row.id]);
  while(cursor){
   if(seen.has(cursor.id)){parent=null;break}
   seen.add(cursor.id);cursor=nodes.get(cursor.parent);
  }
  const key=parent?.id??null;
  if(!children.has(key))children.set(key,[]);
  children.get(key).push(row);
 }
 const rows=[],stack=(children.get(null)||[]).map(row=>({...row,depth:0})).reverse();
 while(stack.length){
  const row=stack.pop();rows.push(row);
  for(const child of (children.get(row.id)||[]).slice().reverse())stack.push({...child,depth:row.depth+1});
 }
 return rows;
}

export function parentChoices(pages,kind,id){
 let excludedDepth=Infinity;
 return outlineRows(pages,kind).filter(row=>{
  if(row.id===id){excludedDepth=row.depth;return false}
  if(row.depth>excludedDepth)return false;
  excludedDepth=Infinity;return true;
 });
}
