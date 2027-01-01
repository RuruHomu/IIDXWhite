'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {combine}=require('../sessions.cjs');
const {settings,segmentId,judge,complete}=require('../player.cjs');
const {meta}=require('../bili.cjs');
const {Batch}=require('../work.cjs');

const game=(first,version)=>({first,version,gameStart:first-100,at:first+2,family:version<28?1:version<30?2:3});
const score=g=>({gameStart:g.gameStart+.5,first:g.first+.5,at:g.at+.5});
const earlier=game(120,22),last=game(950,34),middle=game(530,33);
const games=[earlier,middle,last],scores=games.map(score);

test('跨代 · 默认所有代按成绩筛选，旧代和新版原生检测不重复',()=>{
 const hits=combine(scores,games,[],[],false);
 assert.ok(hits.every(r=>!r.boundary));
 assert.deepEqual(hits.map(r=>r.version),[22,33,34]);
 assert.deepEqual(hits.map(r=>!!r.multiScore),[true,true,false]);
 assert.equal(hits[2].first,scores[2].first);
 assert.deepEqual(hits.slice(0,2).map(r=>r.ordinal),[1,2]);
});
test('跨代 · 旧版全部剪辑输入也必须走成绩分支，迁移保留原条件',()=>{
 const hits=combine(scores,games,[],[],true);
 assert.deepEqual(hits.map(r=>r.version),[22,33,34]);
 assert.deepEqual(hits,combine(scores,games,[],[]));
 assert.ok(hits.every(r=>!r.boundary));
 const original=settings({mode:'DP',minGrade:'AAA',minLamp:2,levels:[10]});
 const all=settings({...original,capture:'all'});
 assert.deepEqual(all,original);
 assert.deepEqual(settings({...all,capture:'auto'}),original);
 assert.throws(()=>settings({capture:'invalid'}));
});
test('跨代 · 先用画面判断代数，缺确认时才参考之前的模式页',()=>{
 const menus=[{first:0,last:14,version:25},{first:620,last:640,version:34}];
 const missing={...earlier,version:0};
 assert.deepEqual(combine([], [missing,middle,last],menus,[],false).map(r=>r.version),[25,33,34]);
 const noMenu={...middle,version:0};
 assert.equal(combine([score(noMenu)], [noMenu],[],[],false)[0].boundary,undefined);
});
test('跨代 · 片名和投稿信息不虚构灯色或曲名，段位沿用实际代数',()=>{
 const base={gameVersion:27,date:'2026-12-29',posting:{}};
 const song=meta({...base,boundary:true,title:'单曲 01 · 2026-12-29'});
 assert.equal(song.title,'【IIDX27】单曲 01 · 2026-12-29');
 assert.match(song.desc,/IIDX 27/);
 assert.doesNotMatch(song.desc,/HARD CLEAR|曲名|SPA|灯色|undefined/);
 const pass=meta({...base,dan:'段位认定',pass:true});
 assert.equal(pass.title,'【IIDX27】段位认定 合格');
 assert.doesNotMatch(pass.desc,/段位认定.*段位认定|undefined/);
 assert.equal(pass.autoPublish,false);
});
test('跨代 · 记录段位和完整单曲的去重标识，重选站位也不会重复',()=>{
 const state={processed:{},history:{},produced:{},personalBest:{}};
 for(const kind of [{course:true,pass:true,dan:'段位认定'},{boundary:true}]){
  const hit={first:121.25,...kind};
  const segment=segmentId('src',hit,'SP-1P');
  assert.equal(segment,segmentId('src',hit,'SP-2P'));
  const r={...kind,ok:true,sure:true,edit:{version:'multi-1'},segment};
  if(r.boundary)assert.match(judge(r,state,settings()).reason,/成绩/);
  else assert.equal(judge(r,state,settings()).reason,'');
  complete(r,state,settings());
  assert.equal(judge(r,state,settings()).reason,'该片段已导出');
 }
 assert.equal(Object.keys(state.processed).length,2);
 assert.deepEqual(state.history,{});
 assert.deepEqual(state.produced,{});
});
test('跨代 · 扫描提示与跳过原因可显示完整单曲和段位，进度不回退',()=>{
 const b=new Batch();
 b.scan(45,100,'正在核对段位进程');
 assert.match(b.message,/45%.*正在核对段位进程/);
 const n=b.percent;
 b.scan(30,100,3);
 assert.equal(b.percent,n);
 b.detail('未合格',{dan:'段位认定'});
 b.detail('片头不完整',{boundary:true,title:'单曲 01'});
 assert.deepEqual(b.details.map(v=>v.title),['段位认定','单曲 01']);
});
