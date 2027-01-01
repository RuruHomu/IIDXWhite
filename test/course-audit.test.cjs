'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const zlib=require('node:zlib');
const {createTracker,confirmed}=require('../course.cjs');
const {combine}=require('../sessions.cjs');
const {complete,segmentId}=require('../player.cjs');
const {identify,gameOver}=require('../mode-select.cjs');

// Use the same .25/.75 timestamps as the streaming reader. Each test
// supplies the visual events, leaving the state machine under test intact.
const run=(...events)=>{
 const tracker=createTracker({
  menuFrame:s=>['class','other'].includes(s)?{version:34,selected:s==='class',score:1}:null,
  playing:s=>s==='play',
  result:s=>({kind:s==='fail'?'fail':s==='pass'||s==='left'?'pass':'',side:s==='left'?'1P':'2P'}),
  exitFrame:(s,v)=>s==='exit'&&v===34
 });
 let t=.25;
 for(const [event,seconds] of events)for(let n=0;n<seconds*2;n++){
  tracker.push(event,t);
  t+=.5;
 }
 return tracker.finish(t-.25);
};
const songs=[['blank',2],['play',60],['blank',8],['play',60],['blank',8]];
const entry=[['class',2],...songs];

test('段位 · 只接受离开菜单前最后一次连续的 CLASS 选择',()=>{
 assert.equal(run(...songs,['pass',3]).courses.length,0);
 assert.equal(run(['class',4],['other',1],...songs,['pass',3]).courses.length,0);
 const {courses}=run(['class',4],['other',1],...entry,['pass',3]);
 assert.equal(courses.length,1);
 assert.equal(courses[0].selectedAt,5.25);
 assert.equal(courses[0].pass,true);
});

test('段位 · 强匹配的 CLASS 只停半秒也进入候选，仍须通过精查',()=>{
 const {courses}=run(['class',.5],...songs,['pass',3]);
 assert.equal(courses.length,1);
 assert.equal(courses[0].selectedAt,.25);
});

test('段位 · 合格报告停留 1.5 秒或 5 分钟都只保留一条',()=>{
 for(const seconds of [1.5,300]){
  const {courses}=run(...entry,['pass',seconds],['exit',2]);
  assert.equal(courses.length,1);
  const [c]=courses;
  assert.equal(c.pass,true);
  assert.equal(c.resultLast,140+seconds-.25);
  assert.ok(c.exitAt>c.resultLast);
 }
});

test('段位 · 合格闪现、明确失败或两侧成绩相互矛盾均不得出片',()=>{
 for(const trace of [
  [['pass',1]],
  [['pass',2],['fail',.5]],
  [['pass',2],['left',2]],
  [['fail',1],['pass',3]]
 ]){
  const {courses}=run(...entry,...trace,['exit',3]);
  assert.equal(courses.length,1);
  assert.equal(courses[0].pass,false,JSON.stringify(trace));
 }
});

test('段位 · 合格后的奖励页允许延伸至本局 GAME OVER，单帧误检不延长视频',()=>{
 const withExit=run(...entry,['pass',3],['blank',65],['exit',3]).courses[0];
 assert.equal(withExit.pass,true);
 assert.ok(withExit.exitAt>=210&&withExit.end>=withExit.exitAt&&withExit.end<=211);
 const noExit=run(...entry,['pass',3],['blank',65],['exit',.5]).courses[0];
 assert.equal(noExit.pass,true);
 assert.equal(noExit.exitAt,undefined);
 assert.ok(noExit.end<=145);
});

test('段位 · 两局连续合格各保留一条，失败局也不能拆成普通单曲',()=>{
 for(const verdict of ['pass','fail']){
  const {courses,menus}=run(...entry,[verdict,3],['exit',3],['blank',5],...entry,['pass',3]);
  assert.deepEqual(courses.map(c=>c.pass),[verdict==='pass',true]);
  assert.ok(courses[0].end<=courses[1].start);
  const games=courses.map(c=>({first:c.gameLast+4,at:c.gameLast+5,gameStart:c.gameStart}));
  for(const all of [true,false])assert.deepEqual(combine(games,games,menus,courses,all),courses);
 }
});

test('段位 · 没有合格报告便已 GAME OVER 时，禁止串入下一局的游玩和报告',()=>{
 const {courses,menus}=run(...entry,['exit',3],['blank',20],['play',60],['blank',8],['pass',3]);
 assert.equal(courses.length,1);
 assert.equal(courses[0].pass,false);
 assert.ok(courses[0].gameLast<140);
 const next={first:228,gameStart:163.25,at:230};
 assert.deepEqual(combine([], [next],menus,courses,true).map(h=>!!h.multiScore),[false,true]);
});

test('段位 · 最后一曲结算晚几秒出现，缺少起点的成绩也归入段位',()=>{
 for(const verdict of ['pass','fail']){
  const {courses,menus}=run(...entry,[verdict,3],['exit',3]);
  const score={first:136.75,at:139.75,validRun:false,pass:false};
  assert.deepEqual(combine([score],[],menus,courses,false),courses);
 }
});

test('段位和跨代完整单曲 · 写入片段去重记录，不改变 34 代的个人最佳成绩',()=>{
 const state={history:{},personalBest:{},produced:{},processed:{}};
 const first=140.25;
 for(const kind of [{pass:true,dan:'段位认定'},{boundary:true}]){
  const segment=segmentId('sample',{first,...kind},'2P');
  complete({...kind,segment,key:'chart',sure:true,lamp:'HC',score:3000},state,{});
 }
 assert.equal(Object.keys(state.processed).length,2);
 for(const k of ['history','personalBest','produced'])assert.deepEqual(state[k],{});
});

// The optional private cache contains 2 Hz grayscale frames only. Do not
// enumerate recording drives or require these files in public CI.
const lab=path.join(__dirname,'..','.verify','multi35');
const local=name=>path.join(lab,name);
if(process.env.IIDX_COURSE_AUDIT==='1'){
 test('段位 · 22 至 34 代真实菜单的短暂停留、最终切换和 GAME OVER',()=>{
  const menus=JSON.parse(fs.readFileSync(local('menus-found.json'),'utf8'));
  const exits=JSON.parse(fs.readFileSync(local('exits.json'),'utf8'));
  assert.equal(menus.length,20);
  assert.equal(new Set(menus.map(m=>m.v)).size,13);
  assert.equal(menus.filter(m=>m.choices.length).length,19);
  const size=640*360;
  for(const {id,v,last,choices} of menus){
   const end=exits.find(e=>e.id===id&&e.v===v);
   assert.ok(end,'missing GAME OVER '+id);
   const raw=zlib.zstdDecompressSync(fs.readFileSync(local(id+'.zst')),{maxOutputLength:500e6});
   // All indicator rectangles lie inside the picture. Offset the read
   // window over the cache to simulate the 25 possible small translations.
   for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++){
    const label=id+' ('+x+','+y+')';
    const frame=t=>{
     const index=Math.floor(t*2)*size+x+640*y;
     return raw.subarray(index,index+size);
    };
    const selected=choices.find(t=>{
     const m=identify(frame(t));
     return m?.version===v&&m.selected;
    });
    if(choices.length)assert.ok(selected,'CLASS '+label);
    const final=identify(frame(last));
    assert.equal(final?.version,v,'menu '+label);
    assert.equal(final?.selected,false,'hover only '+label);
    assert.equal(gameOver(frame(last),v),false,'premature GAME OVER '+label);
    let hits=0;
    for(let t=end.first;t<=end.last;t+=.5)if(gameOver(frame(t),v))hits++;
    assert.ok(hits>=2,'GAME OVER '+label);
    if(selected&&x===0&&y===0){
     const sample=Array.from({length:6},(_,i)=>({g:frame(selected),t:(i+.5)/12}));
     assert.equal(confirmed(sample,v)?.count,6,'quick confirmation '+id);
     assert.equal(confirmed(sample.slice(0,3),v),null,'flash '+id);
     assert.equal(confirmed([...sample,{g:frame(last),t:6.5/12}],v),null,'last switch '+id);
    }
   }
  }
 });
}
