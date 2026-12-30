'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lamps,settings,layout,filter,evaluate,judge,observe,complete,initialize,sourceId,segmentId}=require('../player.cjs');
const {clipTitle}=require('../export.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const base={key:'42-SPA',title:'样本',level:12,chart:'SPA',side:'1P',lamp:1,prev:0,prevKind:'NO PLAY',sure:true,segment:'old'};
const p=settings(),empty=()=>{const s={history:{},rows:[]};initialize(s);return s};
test('玩家信息 · 默认门槛和不相邻等级，拒绝空值与越界值',()=>{
 assert.deepEqual(p,{mode:'SP',side:'1P',levels:[12,11],minLamp:1,minGrade:'',upgrade:true,record:false});
 assert.deepEqual(settings({levels:[9,12,9]}).levels,[12,9]);
 for(const bad of [{mode:'A'},{side:''},{levels:[]},{levels:[1,13]},{levels:['12']},{minLamp:0},{minGrade:'B'},{record:1}]){
  assert.throws(()=>settings(bad));
 }
 assert.equal(layout(settings({mode:'DP',side:'2P'})),'DP');
 assert.match(filter({...base,lamp:3,level:10},p),/等级/);
 assert.equal(filter({...base,lamp:3,level:9},settings({levels:[9,12]})),'');
 assert.match(filter({...base,side:'2P'},p),/侧位/);
 assert.match(filter({...base,side:undefined},p),/未识别/);
 assert.match(filter({...base,chart:'DPA'},p),/模式/);
 assert.equal(filter({...base,chart:'DPA',side:'2P'},settings({mode:'DP'})),'');
});
test('六档灯色、四档评分与命名完整交叉',()=>{
 for(const [i,minLamp] of lamps.entries()){
  for(const [j,lamp] of lamps.entries()){
   assert.equal(!filter({...base,lamp},settings({minLamp})),j>=i);
   assert.ok(clipTitle({...base,lamp}).endsWith(' '+['AC','EC','C','HC','EXC','FC'][j]));
  }
  for(const lamp of [-1,0,undefined,4])assert.ok(filter({...base,lamp},settings({minLamp})));
 }
 const grades=['','A','AA','AAA'];
 for(const [i,minGrade] of grades.entries())for(const dj of [...grades,'B',undefined,'AAA +0023']){
  assert.equal(!filter({...base,dj},settings({minGrade})),!i||grades.indexOf(dj)>=i);
 }
 assert.match(filter(base,settings({minGrade:'A'})),/评分未识别/);
});
const scenarios=[
 ['Do it!! Do it!!','SPL',12,-4,1,'A',1894,1961,[true,true,false]],
 ['True Blue','SPA',12,1,3,'AA',2493,3068,[true,true,false]],
 ['Double Dribble','SPA',12,2,2,'AAA',2949,2998,[true,false,true]],
 ['雷霆の如し','DPA',11,2,2,'AAA',2469,2729,[true,false,true]],
 ['One More Lovely','DPA',12,1,2,'AA',2678,2575,[true,true,false]],
 ['Flashes','DPA',12,1,1,'A',3426,2977,[false,false,false]],
 ['AAA +1','SPA',11,1,1,'AAA',2800,2801,[true,false,true]],
 ['只减少 BP','SPA',11,2,2,'AAA',2800,2800,[false,false,false]],
 ['绿灯升蓝灯','DPA',12,-3,-2,'AA',2400,2500,[true,false,false]],
 ['两项同时命中','SPA',12,1,2,'AAA',2400,2900,[true,true,true]]
];
for(const [title,chart,level,prev,lamp,dj,prevScore,score,want] of scenarios)test(title+' · 首次、升灯、升分、双开和双关',()=>{
 const r={...base,key:'42-'+chart,title,chart,side:'2P',level,prev,prevKind:'',lamp,dj,prevScore,score,bp:4,prevBp:8};
 const opts=settings({mode:chart.slice(0,2),side:'2P',minLamp:-4});
 for(let i=0;i<5;i++){
  const produced=i>0;
  const cfg={...opts,upgrade:i===1||i===3,record:i===2||i===3};
  const result=evaluate(r,cfg,{}, {},produced);
  assert.equal(!result.reason,[...want,want[1]||want[2],false][i],String(i));
  if(i===3&&want[1]&&want[2])assert.deepEqual(result.changes,['升灯','升分']);
 }
});
test('进步证据必须来自对应行，可拒绝未知、局部冲突、分数越界与历史倒退',()=>{
 const r={...base,prev:-1,prevKind:'UNKNOWN',score:2600,dj:'AAA'};
 for(const mods of [{},{prevScore:null},{prevScore:''},{prevScore:'0x0'},{prevScore:2600},{prevScore:2601,scoreImproved:true},
  {score:3000,prevScore:1,notes:1200},{prevScore:1,scoreConflict:true},{prev:1,improved:true}]){
  assert.ok(evaluate({...r,...mods}).reason);
 }
 for(const mods of [{improved:true},{prevScore:2599},{scoreImproved:true},{scoreConflict:true,prev:-2}]){
  assert.equal(evaluate({...r,...mods}).reason,'');
 }
 assert.ok(evaluate({...base,lamp:-2,prev:0,prevKind:''},{...p,minLamp:-4}).reason);
 assert.equal(evaluate({...base,lamp:-2},{...p,minLamp:-4}).reason,'');
 assert.ok(evaluate({...base,lamp:2,prev:1,score:2900,prevScore:2600},p,{[base.key]:3},{score:3000}).reason);
 assert.equal(evaluate({dan:'段位',pass:true},p).reason,'');
 assert.ok(evaluate({dan:'段位',pass:false},p).reason);
});
test('重新筛选、失败重试、清空、重启、另一个侧位与谱面、同分去重',()=>{
 const s=empty(),r={...base,prev:-3,lamp:-2,score:2545,prevScore:2540};
 const all=settings({minLamp:-4,record:true});
 assert.ok(judge(r,s,p).reason);observe(r,s,p);
 assert.equal(judge(r,s,all).reason,'');
 observe(r,s,all);assert.equal(judge(r,s,all).reason,'');
 complete(r,s,all);
 assert.ok(judge(r,s,all).reason);
 const later=JSON.parse(JSON.stringify(s));initialize(later);
 assert.ok(judge(r,later,all).reason);
 assert.ok(judge({...r,segment:'different'},later,all).reason);
 const repeat={...r,prev:-2,lamp:1,score:2700,prevScore:2545,dj:'AAA',side:'2P',segment:'different'};
 assert.deepEqual(judge(repeat,later,{...all,side:'2P'}).changes,['升灯','升分']);
 assert.ok(judge(repeat,later,{...p,side:'2P',upgrade:false}).reason);
 assert.equal(judge({...r,key:'42-SPL',chart:'SPL',segment:'other'},later,all).reason,'');
 assert.equal(judge({...r,key:'42-DPA',chart:'DPA',segment:'double'},later,{...all,mode:'DP'}).reason,'');
});
test('录像改名或复制不重置片段身份，新的录制不继承同一路径记录',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iidx-move-'));
 const a=path.join(dir,'甲.mkv'),b=path.join(dir,'乙.mkv');
 t.after(()=>{for(const file of [a,b])if(fs.existsSync(file))fs.unlinkSync(file);fs.rmdirSync(dir)});
 fs.writeFileSync(a,'iidx34-media');fs.copyFileSync(a,b);
 const id=f=>segmentId(sourceId(f),{first:60},'SP-1P');
 assert.equal(id(a),id(b));
 fs.writeFileSync(a,'iidx34-video');assert.notEqual(id(a),id(b));
});
