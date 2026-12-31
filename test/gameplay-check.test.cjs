'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {inflateSync}=require('node:zlib');
const {PNG}=require('pngjs');
const {readGameplay,checkGameplay}=require('../gameplay-check.cjs');
const bank=require('../gameplay-check.json');

function stamp(im,encoded,x,y,w,tint=[0,0,0]){
 const data=inflateSync(Buffer.from(encoded,'base64'));
 for(let i=0;i<data.length;i++)for(let u=0;u<2;u++)for(let v=0;v<2;v++){
  const p=4*((y+2*Math.floor(i/(w/2))+v)*1920+x+2*i%w+u);
  for(let j=0;j<3;j++)im.data[p+j]=Math.max(0,Math.min(255,data[i]+tint[j]));
  im.data[p+3]=255;
 }
}
const tint={N:[-65,4,58],H:[49,18,-56],A:[80,-12,-12]};
function hud(kind,points,{noYou=false,other=false,graphLeft=false,wrongGraph=false,colour=kind}={}){
 const im=new PNG({width:1920,height:1080});
 const x=graphLeft!==wrongGraph?0:960;
 stamp(im,bank.chart[7][kind],644+(graphLeft?418:0),114,124,tint[colour]);
 stamp(im,bank.score.graph,110+x,3,200);
 if(!noYou)stamp(im,bank.score.you,12+x,56,58);
 [...String(points).padStart(4,'0')].forEach((s,i)=>stamp(im,bank.score.digits[s],244+x+40*i,other?113:48,38));
 return im;
}
const bytes=im=>PNG.sync.write(im,{deflateLevel:1});
const row={chart:'SPH',mode:'SP',side:'2P',score:1500,gameVersion:32};
const hit={gameStart:5,first:108,side:'2P'};
async function probe(views,r=row,h=hit){
 let n=0;
 const result=await checkGameplay('anonymous.mp4',h,r,async(file,t)=>{
  assert.equal(file,'anonymous.mp4');
  assert.ok(t>h.gameStart&&t<h.first);
  return views[n++]||Buffer.alloc(0);
 });
 assert.ok(n<=4);
 return {...result,n};
}
test('HUD · two graph positions, all digit glyphs, YOU required and PACEMAKER ignored',()=>{
 for(const [kind,score,graphLeft] of [['N',1234,true],['H',5678,false],['A',909,true]]){
  assert.deepEqual(readGameplay(hud(kind,score,{graphLeft}),32,'2P'),{difficulty:kind,score});
 }
 for(const options of [{noYou:true},{other:true},{wrongGraph:true}])
  assert.equal(readGameplay(hud('A',4321,options),33,'2P').score,null);
 const contradict=hud('N',1912,{colour:'H'});
 assert.deepEqual(readGameplay(contradict,31,'2P'),{difficulty:'',score:null});
});
test('HUD · earlier gauge labels are distinct from the song header and carry no graph EX score',()=>{
 const im=new PNG({width:1920,height:1080});
 stamp(im,bank.chart[1].A,1675,951,94,tint.A);
 stamp(im,bank.chart[6].N,819,137,106,tint.N);
 assert.deepEqual(readGameplay(im,23,'2P'),{difficulty:'A',score:null});
 assert.deepEqual(readGameplay(im,29,'2P'),{difficulty:'N',score:null});
 assert.deepEqual(readGameplay(im,29,'1P'),{difficulty:'',score:null});
 stamp(im,bank.chart[6].H,1239,137,106,tint.H);
 assert.equal(readGameplay(im,29,'2P').difficulty,'');
});
test('HUD · only repeated chart contradictions can reject an edit',async()=>{
 const normal=bytes(hud('N',1198)),hyper=bytes(hud('H',1320)),blank=Buffer.alloc(0);
 const a=await probe([normal,normal]);
 assert.equal(a.conflict,true);assert.match(a.reason,/NORMAL.+HYPER/);
 assert.equal((await probe([hyper,normal,normal])).conflict,true);
 assert.equal((await probe([blank,hyper,normal,normal])).conflict,true);
 assert.equal((await probe([normal,hyper,hyper])).conflict,false);
 assert.equal((await probe([normal,blank,blank])).conflict,false);
 assert.equal((await probe([hyper,hyper])).n,2);
});
test('HUD · EX score must exceed the result in two monotone readings',async()=>{
 const low=bytes(hud('H',1431)),equal=bytes(hud('H',1500)),a=bytes(hud('H',1613)),b=bytes(hud('H',1634));
 const conflict=await probe([b,a]);
 assert.equal(conflict.conflict,true);assert.match(conflict.reason,/1634.+1500/);
 for(const pair of [[equal,low],[a,b],[b,low,low],[b,Buffer.from('broken'),low]])
  assert.equal((await probe(pair)).conflict,false);
 for(const extra of [{score:null},{scoreConflict:true}])
  assert.equal((await probe([b,a],{...row,...extra})).conflict,false);
});
test('HUD · unrelated modes and incomplete spans never trigger a decode; caller cancellation propagates',async()=>{
 for(const extra of [{side:'1P'},{side:'DP'},{first:14}])
  assert.equal((await probe([],row,{...hit,...extra})).n,0);
 for(const extra of [{mode:'DP'},{gameVersion:21},{gameVersion:35},{chart:'DPA'},{chart:''}])
  assert.equal((await probe([],{...row,...extra})).n,0);
 await assert.rejects(checkGameplay('file',hit,row,async()=>{throw Error('canceled')}),/canceled/);
});
