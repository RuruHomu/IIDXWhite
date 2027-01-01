'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const player=require('../player.cjs');
const {record}=require('../scan-report.cjs');
const p=player.settings({levels:[12,11,10],upgrade:false,record:false});
function state(rows=[]){
 const s={history:{},rows};
 player.initialize(s);
 return s;
}
function song(fields={}){
 return {key:'same-SPA',title:'same',chart:'SPA',side:'1P',level:12,gameVersion:'INF',notes:1834,
  lamp:2,lampKind:'EXH-CLEAR',prev:1,prevKind:'H-CLEAR',dj:'AA',score:3038,prevScore:2921,
  sure:true,ok:true,segment:'inf:1000:SP-1P',...fields};
}

test('INF 灯表 · 同谱面的街机高纪录不挡 INF 首次升灯，反向也独立，重启不串档',()=>{
 for(const [oldVersion,newVersion] of [[34,'INF'],[undefined,'INF'],['INF',22]]){
  const first=song({gameVersion:oldVersion,segment:'old',lamp:3,score:3500,out:'existing.mp4'});
  const next=song({gameVersion:newVersion,segment:'new'});
  const oldKey=oldVersion==='INF'?'INF:same-SPA':'same-SPA';
  const newKey=newVersion==='INF'?'INF:same-SPA':'same-SPA';
  const s=state([first]);
  assert.deepEqual(player.judge(next,s,p).changes,['升灯','升分']);
  player.complete(next,s,p);
  const restart=state([first,{...next,out:'second.mp4'}]);
  for(const current of [s,restart]){
   assert.deepEqual(current.history,{[oldKey]:3,[newKey]:2});
   assert.equal(current.personalBest[oldKey].score,3500);
   assert.equal(current.personalBest[newKey].score,3038);
   assert.deepEqual(current.produced,{[oldKey]:true,[newKey]:true});
   assert.ok(player.judge({...next,segment:'different'},current,p).reason);
   assert.equal(player.judge(next,current,p).reason,'该片段已导出');
  }
 }
});

test('INF 灯表 · 练习横杠与段位内本次 NO PLAY 不能借新纪录标记提升，单独导出后也不能',()=>{
 for(const fields of [{infPractice:true},{lampKind:'NO PLAY'}]){
  const r=song({prev:-1,prevKind:'',prevScore:null,scoreImproved:true,improved:true,...fields});
  const s=state();
  assert.ok(player.judge(r,s,p).reason);
  player.observe(r,s,p);
  for(const current of [s,state([{...r,out:'old-export.mp4'}]),state([{...r,out:'manual.mp4',manualExport:true}])]){
   assert.deepEqual(current.history,{});
   assert.deepEqual(current.personalBest,{});
   assert.deepEqual(current.produced,{});
   assert.deepEqual(player.judge(song({segment:'fresh'}),current,p).changes,['升灯','升分']);
  }
 }
});

test('INF 灯表 · 正常与变速混录时统计每一首跳过的歌，保留原片供单独导出',()=>{
 const s=state(),report={skipped:0,issue:'',outputs:[]};
 const reference=song({level:10,notes:1059,segment:'regular',prev:2,prevKind:'EXH-CLEAR',score:1751,prevScore:1758});
 reference.decision=player.judge(reference,s,p);
 assert.ok(reference.decision.reason);
 player.observe(reference,s,p);
 record(report,reference,p);
 assert.equal(s.personalBest['INF:same-SPA'].score,1758);
 assert.equal(report.skipped,1);
 assert.equal(report.issue,'');
 for(let k=0;k<9;k++){
  const practice=song({segment:'practice'+k,infPractice:true,prev:-1,prevKind:'',prevScore:null});
  practice.decision=player.judge(practice,s,p);
  player.observe(practice,s,p);
  record(report,practice,p);
 }
 assert.equal(report.skipped,10);
 assert.ok(report.issue);
 assert.deepEqual(report.outputs,[]);
 assert.equal(s.personalBest['INF:same-SPA'].score,1758);
 assert.deepEqual(s.produced,{});
});
