'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createTracker,opening}=require('../inf-course.cjs');
const {combine}=require('../sessions.cjs');

// UI state transitions at the production 2 Hz cadence. Visual recognition
// gets a separate, local check against the actual recording, never bundled.
function session(){
 const tracker=createTracker({
  selection:g=>g==='list',loading:g=>g==='card',musicSelect:g=>g==='music',
  playing:g=>['1P','2P','DP'].includes(g)?g:'',
  report:g=>!!g?.kind,verdict:g=>g
 });
 let t=0;
 function show(g,n=1){
  while(n--){tracker.push(g,t+.25);t+=.5}
 }
 function choose(){
  show('list',7);show('options',8);show('list',4);
  show('transition',2);show('card',7);
 }
 function play(side='1P'){
  const gameStart=t+.25;
  show(side,102);show('spinner',4);
  const first=t+.25;
  show('song-result',10);show('grid',7);
  return {version:'INF',gameStart,first,at:first+2};
 }
 function report(kind='pass',side='1P',n=5){show({kind,side},n)}
 return {show,choose,play,report,finish:()=>tracker.finish(t),pending:tracker.pending};
}

test('INF · 选段页显示旧合格、仅闪过载入卡或返回选曲，都不能占用普通单曲',()=>{
 for(const count of [0,1,5]){
  const s=session();
  s.show('list',20);s.report();s.show('list',6);
  s.show('card',count);s.show('music',6);
  const ordinary=s.play();
  assert.equal(s.pending(),false);
  assert.deepEqual(s.finish(),[]);
  assert.equal(combine([], [ordinary], [], [])[0].first,ordinary.first);
 }
});

test('INF · 核对四首的轨道侧与合格侧，DP 的报告位置不能替代游玩模式',()=>{
 for(const [lanes,reportSide,style] of [
  [['1P','1P','1P','1P'],'1P','SP'],
  [['2P','2P','2P','2P'],'2P','SP'],
  [['DP','DP','DP','DP'],'1P','DP'],
  [['DP','DP','DP','DP'],'2P','DP'],
  [['1P','1P','1P','1P'],'2P',''],
  [['1P','2P','1P','1P'],'1P',''],
  [['DP','DP','1P','DP'],'1P','']
 ]){
  const s=session();s.choose();
  lanes.forEach(side=>s.play(side));
  s.report('pass',reportSide);
  const hits=s.finish();
  assert.equal(hits.length,1);
  assert.equal(hits[0].pass,Boolean(style),lanes.join('/'));
  if(style)assert.equal(hits[0].playStyle,style);
 }
});

test('INF · 结算瞬间的误读不能掩盖不合格、侧位矛盾或合格画面缺失',()=>{
 for(const ending of [
  s=>s.report('pass','1P',1),
  s=>{s.report();s.report('fail','1P',1)},
  s=>{s.report('fail','1P',1);s.report()},
  s=>{s.report();s.report('pass','2P',1)},
  s=>{for(let i=0;i<4;i++){s.report('pass','1P',1);s.show('blank')}},
  s=>s.show('blank',8)
 ]){
  const s=session();s.choose();
  for(let i=0;i<4;i++)s.play();
  ending(s);
  const hits=s.finish();
  assert.equal(hits.length,1);
  assert.equal(hits[0].pass,false);
  assert.ok(hits[0].warning);
 }
});

test('INF · 上一轮缺尾、下轮合格，只保留各自的整段记录和前后普通单曲',()=>{
 const s=session(),normal=s.play(),games=[normal];
 s.choose();
 for(let i=0;i<3;i++)games.push(s.play());
 s.choose();
 for(let i=0;i<4;i++)games.push(s.play());
 s.report();s.show('music',4);
 const after=s.play();games.push(after);
 const courses=s.finish();
 assert.equal(courses.length,2);
 assert.equal(courses[0].pass,false);
 assert.equal(courses[1].pass,true);
 assert.ok(courses[0].end<=courses[1].menuStart);
 const merged=combine(games,games,[],courses);
 assert.deepEqual(merged.map(x=>x.course?x.pass:x.first),[normal.first,false,true,after.first]);
});

test('INF · 长停留及选项遮罩后，从最后约三秒内可见的选段画面开始',()=>{
 const frames=Array.from({length:72},(_,i)=>({t:96+(i+.5)/12,g:i<21||i>=48&&i<60}));
 const head=opening(frames,101,g=>g);
 assert.ok(head&&head.start>100&&head.start<100.1);
 assert.ok(head.confirmedAt-head.start<3);
 assert.equal(opening(frames.slice(59),101,g=>g),null);
});
