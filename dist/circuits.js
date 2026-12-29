const chips={
 LS191:['74LS191','4 位同步加减计数器',['B','QB','QA','/CTEN','D/U','QC','QD','GND','D','C','/LOAD','MAX/MIN','/RCO','CLK','A','VCC']],
 LS161:['74LS161A','4 位同步二进制计数器',['/CLR','CLK','A','B','C','D','ENP','GND','/LOAD','ENT','QD','QC','QB','QA','RCO','VCC']],
 LS138:['74LS138','3 线–8 线译码器',['A','B','C','/G2A','/G2B','G1','/Y7','GND','/Y6','/Y5','/Y4','/Y3','/Y2','/Y1','/Y0','VCC']],
 LS00:['74LS00','四路二输入与非门',['1A','1B','1Y','2A','2B','2Y','GND','3Y','3A','3B','4Y','4A','4B','VCC']]
};
const gates={and:'与门',or:'或门',not:'非门',nand:'与非门',nor:'或非门',xor:'异或门',xnor:'同或门',buffer:'缓冲器'};
const others={R:'电阻',C:'电容',L:'电感',D:'二极管',V:'电压源',I:'电流源',G:'接地',wire:'导线'};
export const circuitGroups={
 chips:['芯片封装',Object.fromEntries(Object.entries(chips).map(([k,[name]])=>[k,name]))],
 gates:['基础门电路',gates],
 other:['其他元件',others]
};
const isChip=kind=>Object.hasOwn(chips,kind);
const isGate=kind=>Object.hasOwn(gates,kind);
export const circuitGroup=kind=>isChip(kind)?'chips':isGate(kind)?'gates':'other';
export const circuitDescription=kind=>isChip(kind)?chips[kind][1]+' · DIP-'+chips[kind][2].length+' 顶视图':'';
export function circuitTerminals(kind){
 if(kind?.startsWith('custom-'))return [];
 if(isChip(kind)){
  const pins=chips[kind][2],rows=pins.length/2;
  return pins.map((_,i)=>[i<rows?-74:74,-44+12*(i<rows?i:pins.length-1-i)]);
 }
 if(isGate(kind))return ['not','buffer'].includes(kind)?[[-60,0],[60,0]]:[[-60,-10],[-60,10],[60,0]];
 return kind==='G'?[[0,-22]]:[[-60,0],[60,0]];
}
export function circuitBounds(kind,part){
 if(part?.src&&kind.startsWith('custom-'))return [Math.max(part.width/2,part.name.length*6)+4,part.height/2+21];
 return isChip(kind)?[77,64]:[63,27];
}
export function drawCircuit(ctx,kind){
 const path=(...p)=>{ctx.moveTo(...p[0]);p.slice(1).forEach(q=>ctx.lineTo(...q))};
 const line=(a,b,c,d)=>path([a,b],[c,d]);
 if(isChip(kind)){
  const [name,,pins]=chips[kind];
  const oldWidth=ctx.lineWidth;
  ctx.lineWidth=Math.min(oldWidth,1.45);
  ctx.moveTo(-52,-62);ctx.lineTo(-8,-62);ctx.bezierCurveTo(-8,-53,8,-53,8,-62);ctx.lineTo(52,-62);ctx.lineTo(52,49);ctx.lineTo(-52,49);ctx.closePath();
  ctx.textBaseline='middle';ctx.font='8px monospace';
  circuitTerminals(kind).forEach(([x,y],i)=>{
   const side=Math.sign(x);
   line(x,y,side*52,y);
   ctx.textAlign=side<0?'left':'right';
   const label=pins[i],at=side*48;
   ctx.fillText(label.replace('/',''),at,y);
   if(label.startsWith('/')){
    const w=ctx.measureText(label.slice(1)).width;
    line(side<0?at:at-w,y-5,side<0?at+w:at,y-5);
   }
   ctx.textAlign='center';ctx.fillText(String(i+1),side*63,y-4.5);
  });
  ctx.font='bold 10px monospace';ctx.textAlign='center';ctx.fillText(name,0,56);
  ctx.stroke();ctx.lineWidth=oldWidth;return;
 }
 if(isGate(kind)){
  const unary=['not','buffer'].includes(kind),inverted=['not','nand','nor','xnor'].includes(kind);
  const orLike=['or','nor','xor','xnor'].includes(kind),exclusive=['xor','xnor'].includes(kind);
  if(unary){
   line(-60,0,-25,0);path([-25,-20],[23,0],[-25,20],[-25,-20]);
  }else if(orLike){
   line(-60,-10,exclusive?-31:-24,-10);line(-60,10,exclusive?-31:-24,10);
   ctx.moveTo(-32,-22);ctx.bezierCurveTo(-5,-22,12,-17,23,0);
   ctx.bezierCurveTo(12,17,-5,22,-32,22);ctx.quadraticCurveTo(-13,0,-32,-22);
   if(exclusive){ctx.moveTo(-39,-22);ctx.quadraticCurveTo(-20,0,-39,22)}
  }else{
   line(-60,-10,-27,-10);line(-60,10,-27,10);
   path([-27,20],[-27,-20],[3,-20]);
   ctx.arc(3,0,20,-Math.PI/2,Math.PI/2);ctx.lineTo(-27,20);
  }
  if(inverted){ctx.moveTo(33,0);ctx.arc(28,0,5,0,Math.PI*2)}
  line(inverted?33:23,0,60,0);ctx.stroke();return;
 }
 if(kind==='R'){line(-60,0,-30,0);ctx.rect(-30,-10,60,20);line(30,0,60,0)}
 else if(kind==='C'){line(-60,0,-6,0);line(-6,-21,-6,21);line(6,-21,6,21);line(6,0,60,0)}
 else if(kind==='D'){line(-60,0,-18,0);path([-18,-18],[17,0],[-18,18],[-18,-18]);line(17,-18,17,18);line(17,0,60,0)}
 else if(kind==='L'){line(-60,0,-32,0);for(let k=0;k<4;k++)ctx.arc(-24+16*k,0,8,Math.PI,2*Math.PI);line(32,0,60,0)}
 else if(kind==='V'||kind==='I'){
  line(-60,0,-18,0);ctx.moveTo(18,0);ctx.arc(0,0,18,0,2*Math.PI);line(18,0,60,0);
  if(kind==='V'){line(-12,0,-4,0);line(-8,-4,-8,4);line(5,0,12,0)}
  else{line(-10,0,10,0);path([4,-5],[10,0],[4,5])}
 }else if(kind==='G'){line(0,-22,0,5);line(-18,5,18,5);line(-12,11,12,11);line(-6,17,6,17)}
 else if(kind==='wire')line(-60,0,60,0);
 ctx.stroke();
}
