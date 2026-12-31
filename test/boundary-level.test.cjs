'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const levels=require('../boundary-level.cjs');
const bank=require('../boundary-level.json');
const sessions=require('../sessions.cjs');
const multi=require('../generations.cjs');
const player=require('../player.cjs');

// Deterministic colour fields, sparse registration points and hand-drawn
// digits. There is no dependency on a local capture, OBS or a user profile.
function strip(level,{decimal=false,cover=false,label=true,guide=true}={}){
 const im=Buffer.alloc(1920*64*3);
 function ink(x,y,w,h){
  for(let a=x;a<x+w;a++)for(let b=y;b<y+h;b++){
   const p=(b*1920+a)*3;
   im[p]=235;im[p+1]=68;im[p+2]=65;
  }
 }
 if(guide){
  const points=Buffer.from(bank.marks[3],'base64');
  let i=0;
  for(let y=23;y<=39;y+=2)for(let x=1108;x<=1190;x+=2){
   const p=(y*1920+x)*3;
   im[p]=im[p+1]=im[p+2]=points[i++]*15;
  }
 }
 if(label)ink(796,24,50,14);
 const x=decimal?858:870;
 if(!cover)ink(x,23,4,15);
 if(level===11)ink(x+15,23,4,15);
 if(level===12){
  ink(x+6,23,13,3); ink(x+16,23,4,9);
  ink(x+6,29,13,3); ink(x+6,29,4,9);
  ink(x+6,35,14,3);
 }
 if(decimal){
  ink(881,36,4,2);
  ink(890,23,13,3); ink(890,23,4,14);
  ink(890,29,13,3); ink(899,29,4,9); ink(890,35,13,3);
 }
 return im;
}
test('完整单曲 · 从谱面栏读取 11 和 12，忽略自定义小数后缀',()=>{
 for(const level of [11,12])for(const decimal of [false,true]){
  const im=strip(level,{decimal});
  for(const side of ['1P','2P','DP'])assert.equal(levels.resolveFrame(im,34,side)?.level,level);
 }
});
test('完整单曲 · 早期版式在左侧可按字段顺序移动，数字仍按原方向读取',()=>{
 const version=25,src=strip(12);
 for(const [side,noteX,digitX,labelX] of [['2P',1762,1650,1547],['1P',386,274,171],['1P',76,270,321]]){
  const im=Buffer.alloc(src.length);
  const points=Buffer.from(bank.marks[1],'base64');
  let i=0;
  for(let y=28;y<=44;y+=2)for(let x=noteX;x<=noteX+82;x+=2){
   const p=(y*1920+x)*3;
   im[p]=im[p+1]=im[p+2]=points[i++]*15;
  }
  for(let y=23;y<=38;y++){
   const d=1920*(y+5),s=1920*y;
   src.copy(im,(d+digitX-14)*3,(s+866)*3,(s+894)*3);
   src.copy(im,(d+labelX)*3,(s+796)*3,(s+846)*3);
  }
  assert.equal(levels.resolveFrame(im,version,side)?.level,12);
 }
});
test('完整单曲 · 定位失败、标签或十位被遮挡、错误版式均不猜测',()=>{
 const read=(im,v=34)=>levels.resolveFrame(im,v,'2P');
 for(const opts of [{cover:true},{label:false},{guide:false}])assert.equal(read(strip(12,opts)),undefined);
 for(const version of [0,21,23,35,'34'])assert.equal(read(strip(12),version),undefined);
 assert.equal(read(Buffer.alloc(1920*64*3)),undefined);
 assert.equal(read(Buffer.alloc(30)),undefined);
});
test('完整单曲 · 至少两帧一致且置信度足够，冲突则不分级',()=>{
 const vote={hue:3,level:11,q:.90,gap:.32};
 const weak={...vote,q:.68,gap:.06};
 const choose=(...items)=>levels.consensus(items);
 assert.equal(choose(vote,weak,undefined),11);
 assert.equal(choose(vote,undefined,undefined),undefined);
 assert.equal(choose(weak,weak,weak),undefined);
 for(const diff of [{level:12},{hue:2}])assert.equal(choose(vote,vote,{...vote,...diff}),undefined);
 for(const level of [0,13,1.5,'11',null])assert.equal(choose({...vote,level},{...vote,level}),undefined);
});
test('完整单曲 · 不接收段位、成绩分支、无有效结算区间或未知版本',async()=>{
 const hit={boundary:true,first:12,resultLast:16};
 for(const patch of [{course:true},{boundary:false},{first:16},{first:15.8},{first:NaN},{resultLast:undefined}]){
  assert.equal(await levels.readLevel('IIDX34 12.mp4',{...hit,...patch},34),undefined);
 }
 assert.equal(await levels.readLevel('IIDX34 12.mp4',hit,0),undefined);
});
test('完整单曲 · 等级只用于分流，读取失败仍出片且不计入灯表',async t=>{
 const input={id:1,f:'IIDX34 12.mp4',date:'2026-12-29',d:148,h:{boundary:true,version:0,ordinal:1},
  player:player.settings({levels:[10],capture:'all'})};
 const result={ok:true,version:31,edit:{version:'multi-1'},start:3,end:142};
 t.mock.method(multi,'refine',async()=>result);
 let failed=false;
 const read=t.mock.method(levels,'readLevel',async()=>{
  if(failed)throw Error('无法读取结算帧');
  return 11;
 });
 const row=await sessions.prepare(input);
 assert.equal(row.level,11);
 assert.equal(row.gameVersion,31);
 assert.equal(read.mock.calls[0].arguments[2],31);
 const state={history:{},personalBest:{},produced:{},processed:{}};
 assert.equal(player.judge(row,state,input.player).reason,'');
 player.complete(row,state,input.player);
 assert.deepEqual(state,{history:{},personalBest:{},produced:{},processed:{}});
 failed=true;
 const noLevel=await sessions.prepare(input);
 const {level,...rest}=row;
 assert.deepEqual(noLevel,rest);
 result.ok=false;
 assert.equal((await sessions.prepare(input)).ok,false);
 assert.equal(read.mock.calls.length,2);
 assert.equal((await sessions.prepare({...input,h:{course:true,pass:false}})).ok,false);
 assert.equal(read.mock.calls.length,2);
});
