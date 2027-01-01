'use strict';
// Human transcription of the first stable result page. Clip eligibility also
// needs the independent continuity checks on the underlying recordings.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');

// ID, game, song, chart, level, notes, previous/current lamp, DJ, EX, BP,
// independent first-export evidence (L=lamp, S=score). A dash is not a zero.
const rows=[
 ['24',22,'PENDUAL TALISMAN','SPH',8,820,'HC','FC','AA','AA',1420,1377,1,1,'L'],
 ['25',22,'CHRONO DIVER -NORNIR-','SPH',9,1124,'HC','C','A','A',1729,1731,11,16,'S'],
 ['26',23,'STARLIGHT DANCEHALL','SPH',9,939,'HC','EXC','AA','AA',1473,1469,15,8,'L'],
 ['26b',23,'Sephirot','SPN',5,485,'FC','FC','AA','AA',815,834,0,0,'S'],
 ['27',24,'Beat Juggling Mix','SPH',9,837,'C','C','B','A',1074,1190,33,22,'S'],
 ['28',24,'INVISIBLE STRIX','SPH',10,1074,'FAILED','C','C','A',1156,1514,89,29,'LS'],
 ['29',24,'Rave Cannon','SPN',5,538,'FAILED','FC','F','AA',169,847,null,1,'LS'],
 ['30',24,'RAIN','SPH',9,928,'C','C','B','A',1163,1359,18,12,'S'],
 ['31',24,'yamabiko (SINOBUZ Edition)','SPH',8,823,'HC','C','A','A',1199,1257,21,9,'S'],
 ['32',24,'Snakey Kung-fu','SPN',6,563,'NO PLAY','FC','F','AAA',0,1006,null,1,'LS'],
 ['33',24,'ECHIDNA','SPH',10,1111,'C','C','B','B',1415,1461,52,35,'S'],
 ['34',25,'Initiation','SPN',7,762,'NO PLAY','FC','F','AA',0,1261,null,0,'LS'],
 ['35',26,'R∞tAge','SPH',8,850,'EXC','EXC','AA','A',1377,1289,8,5,''],
 ['36',27,'VALKYRIAS -英雄誕生-','SPH',9,881,'EXC','FC','AA','AA',1501,1504,4,2,'LS'],
 ['37',28,'Sinus Iridum','SPN',7,651,'EXC','FC','AA','AA',1089,1069,7,6,'L'],
 ['38',29,'ハイテックトキオ','SPH',9,980,'EXC','EXC','A','AA',1518,1578,2,3,'S'],
 ['39',30,'≡+≡','SPH',10,1069,'C','C','A','AA',1633,1717,18,6,'S'],
 ['40',31,'Iris','SPA',10,1109,'NO PLAY','HC','F','AA',0,1866,null,7,'LS'],
 ['41',32,'Satellite Burst','SPH',10,1119,'HC','AC','AA','AA',1788,1887,11,6,'S'],
 ['42',33,'デラむぅのでらっくす☆どり～むぅ','SPA',10,997,'NO PLAY','HC','F','AA',0,1589,null,7,'LS'],
 ['43',34,'雷霆の如し','SPH',8,903,'HC','C','AA','AA',1420,1568,6,6,'S']
];
const lampNumber={'NO PLAY':0,FAILED:0,AC:-4,EC:-3,C:-2,HC:1,EXC:2,FC:3};
const label={'NO PLAY':'NO PLAY',FAILED:'FAILED',AC:'A-CLEAR',EC:'E-CLEAR',C:'CLEAR',HC:'H-CLEAR',EXC:'EXH-CLEAR',FC:'FULL COMBO'};
const description={AC:'ASSIST CLEAR',EC:'EASY CLEAR',C:'CLEAR',HC:'HARD CLEAR',EXC:'EX HARD CLEAR',FC:'FULLCOMBO CLEAR'};
const truth=rows.map(([id,gameVersion,title,chart,level,notes,old,now,prevDj,dj,prevScore,score,prevBp,bp,evidence])=>({
 id,gameVersion,title,chart,level,notes,side:'2P',mode:'SP',prev:lampNumber[old],lamp:lampNumber[now],
 prevKind:label[old],lampKind:label[now],prevDj,dj,prevScore,score,prevBp,bp,evidence,old,now,
 expectedTitle:'【IIDX'+gameVersion+'】'+title+' '+chart+' '+now,
 expectedGroup:level===10?'10级歌':'其他成片'
}));
const publish={join:true,groupMode:'level',group:'其他成片',autoPublish:false,groupRules:[
 {level:12,group:'12级歌'},{level:11,group:'LV11'},{level:10,group:'10级歌'}]};
const loose={side:'2P',mode:'SP',levels:[1,2,3,4,5,6,7,8,9,10,11,12],minLamp:-4,minGrade:''};
const descFor=(r,date)=>['曲名：'+r.title,'难度：'+r.chart+' '+r.level+' 级','通关：'+description[r.now],
 'DJ LEVEL：'+r.dj,'EX SCORE：'+r.score,'BP：'+r.bp,'日期：'+date].join('\n');
module.exports={truth,publish,loose,descFor};

if(require.main===module){
 const p=require('../player.cjs');
 const b=require('../bili.cjs');
 const out=require('../export.cjs');
 const {mergeFrames}=require('../result-reader.cjs');
 const rowFor=r=>({...r,key:r.title+'-'+r.chart,segment:'sample-'+r.id,ok:true,sure:true,date:'2026-12-30',posting:{}});
 function history(r,prior=false){
  const state={rows:[],history:{},done:{},pending:[]};
  if(prior)state.rows.push({...r,id:'prior',segment:'prior',lamp:r.prev,score:r.prevScore,out:'prior.mp4'});
  p.initialize(state);
  return state;
 }
 const options=(extra={})=>p.settings({...loose,...extra});
 const selected=(extra={},prior=false)=>truth.map(rowFor).filter(r=>!p.judge(r,history(r,prior),options(extra)).reason).map(r=>r.id);

 test('A01、A08 跨代成绩入口去重，段位整场优先，旧版参数不能绕过筛选',()=>{
  const {combine}=require('../sessions.cjs');
  const games=Array.from({length:13},(_,i)=>({
   version:22+i,side:'2P',gameStart:200*i+5,first:200*i+139,at:200*i+142,resultLast:200*i+157
  }));
  const scores=games.map(({first,gameStart,at})=>({first:first+.5,gameStart,at:at+.5}));
  const ordinary=combine(scores,games,[],[],false);
  assert.deepEqual(ordinary.map(x=>x.version),games.map(x=>x.version));
  assert.ok(ordinary.every(x=>!x.boundary));
  const full=combine(scores,games,[],[],true);
  assert.equal(full.length,13);
  assert.deepEqual(full,ordinary);
  for(const pass of [true,false]){
   const course={menuStart:200,stop:800,end:790,at:780,course:true,pass};
   for(const all of [false,true]){
    const hits=combine(scores,games,[],[course],all);
    assert.equal(hits.length,11);
    assert.equal(hits.filter(x=>x.course).length,1);
    assert.ok(hits.every(x=>x.course||x.first<200||x.first>=790));
   }
  }
 });

 test('A01、A02 无法确认代数或不同版式冲突时不能用默认代数补全',async t=>{
  const sessions=require('../sessions.cjs'),multi=require('../generations.cjs');
  t.mock.method(multi,'refine',async(_f,_d,h)=>({ok:true,version:h.version,start:5,end:150,edit:{lastFrame:8999}}));
  for(const [version,family] of [[0,1],[21,1],[35,3],[28,1],[22,3]]){
   const [h]=sessions.combine([],[{first:135,at:138,gameStart:10,version,family}],[],[],false);
   const r=await sessions.prepare({id:'probe',f:'IIDX34 旧歌.mp4',d:180,date:'2026-12-30',h,player:options(),
    inspect:async()=>assert.fail('无法确认布局时不得进入成绩识别')});
   assert.equal(r.ok,false);
   assert.ok(r.error);
   assert.ok(!r.boundary);
   assert.notEqual(r.gameVersion,34);
  }
 });

 test('A02–A05 逐局人工读数与放宽、默认、评分和侧位筛选',()=>{
  assert.equal(truth.length,21);
  const all=['24','25','26','26b','27','28','29','30','31','32','33','34','36','37','38','39','40','41','42','43'];
  assert.deepEqual(selected(),all);
  assert.deepEqual(selected({minLamp:-2}),all.filter(id=>id!=='41'));
  assert.deepEqual(selected({minGrade:'AA'}),['24','26','26b','29','32','34','36','37','38','39','40','41','42','43']);
  assert.deepEqual(selected({minGrade:'AAA'}),['32']);
  assert.deepEqual(selected({levels:[8,10],minLamp:-2,minGrade:'AA'}),['24','39','40','42','43']);
  assert.deepEqual(selected({side:'1P'}),[]);
  assert.deepEqual(selected({mode:'DP'}),[]);
  for(const r of truth.map(rowFor)){
   const result=p.judge(r,history(r),options());
   assert.deepEqual(result.changes,[...(r.evidence.includes('L')?['升灯']:[]),...(r.evidence.includes('S')?['升分']:[])],r.title);
   assert.match(p.judge(r,history(r),p.settings({side:'2P'})).reason,/等级/,r.title);
   if(r.id==='35')assert.match(result.reason,/未能确认|没有升灯/);
  }
 });

 test('A06 已出片时升灯与升分开关独立，双命中不重复，AA 提分不追加',()=>{
  const upgrade=['24','26','29','32','34','36','37','40','42'];
  assert.deepEqual(selected({upgrade:true,record:false},true),upgrade);
  assert.deepEqual(selected({upgrade:false,record:true},true),['32']);
  assert.deepEqual(selected({upgrade:true,record:true},true),upgrade);
  assert.deepEqual(selected({upgrade:false,record:false},true),[]);
  const r={...rowFor(truth[9]),prev:1,lamp:2,prevScore:1005};
  const state=history(r,true);
  const both=options({upgrade:true,record:true});
  assert.deepEqual(p.judge(r,state,both).changes,['升灯','升分']);
  p.complete(r,state,both);
  assert.match(p.judge(r,state,both).reason,/已导出/);
 });

 test('A04、A07 先严格跳过、重试、跨代命名与重启后去重',()=>{
  const r={...rowFor(truth[0]),gameVersion:28,key:'example-SPH',title:'示例曲',lamp:-2,lampKind:'CLEAR',
   prev:-3,prevKind:'E-CLEAR',prevScore:1377};
  const strict=p.settings({side:'2P'}),allowed=options({levels:[8],minLamp:-2});
  const state=history(r);
  assert.match(p.judge(r,state,strict).reason,/等级/);
  p.observe(r,state,strict);
  assert.deepEqual(b.newExports([r],new Set()),[]);
  for(let i=0;i<2;i++) {
   assert.deepEqual(p.judge(r,state,allowed).changes,['升灯']);
   p.observe(r,state,allowed);
  }
  assert.deepEqual(p.judge(r,history(r,true),allowed).changes,[]);
  assert.equal(out.clipTitle(r),'【IIDX28】示例曲 SPH C');
  assert.equal(b.meta(r).title,'【IIDX28】示例曲 SPH C');
  assert.match(b.meta(r).desc,/难度：SPH 8 级\n通关：CLEAR/);
  assert.equal(out.clipTitle({...r,gameVersion:34}),'【IIDX34】示例曲 SPH C');
  p.complete(r,state,allowed);
  state.rows=[];
  const restarted=JSON.parse(JSON.stringify(state));
  p.initialize(restarted);
  assert.match(p.judge({...r,f:'other-name.mp4'},restarted,allowed).reason,/已导出/);
 });

 test('A02、A03 同侧多帧才能佐证，BP 进步、错误行、未知和矛盾字段不冒充成绩',()=>{
  const r=rowFor(truth[12]);
  const merge=x=>mergeFrames([x,{...x}]);
  const judge=(x,extra={})=>p.judge(x,history(x),options(extra));
  assert.equal(mergeFrames([r,{...r,side:'1P'}]).sure,false);
  assert.equal(mergeFrames([r,{...r,key:'other-song'}]).sure,false);
  assert.equal(mergeFrames([r,{...r,lamp:1,lampKind:'H-CLEAR'}]).sure,false);
  assert.equal(mergeFrames([r]).sure,false);
  assert.ok(judge(merge({...r,stamp:true,scoreStamp:true,bp:0})).reason);
  assert.ok(judge(merge({...r,prevScore:null,prev:-1,prevKind:'UNKNOWN',bp:0})).reason);
  const up=merge({...r,prev:1,prevKind:'H-CLEAR',dj:'',prevScore:null,score:null});
  assert.deepEqual(judge(up).changes,['升灯']);
  assert.match(judge(up,{minGrade:'A'}).reason,/评分/);
  const better=merge({...r,prev:-1,prevKind:'UNKNOWN',prevScore:1288});
  assert.deepEqual(judge(better).changes,['升分']);
  assert.ok(judge({...better,scoreConflict:true}).reason);
  assert.ok(judge({...better,lamp:-1}).reason);
  assert.ok(judge({...better,score:2*r.notes+1}).reason);
 });

 test('A03、A08 1～12 级和 SP 两侧、DP 分开判断，整曲及段位不写灯表',()=>{
  for(let level=1;level<=12;level++)for(const [mode,side,chart] of [['SP','1P','SPB'],['SP','2P','SPL'],['DP','1P','DPL']]){
   const r={...rowFor(truth[1]),mode,side,chart,level};
   const state=history(r),opt=options({mode,side,levels:[level]});
   assert.deepEqual(p.judge(r,state,opt).changes,['升分']);
   assert.match(p.judge(r,state,options({mode,side,levels:[level%12+1]})).reason,/等级/);
  }
  for(const item of [{boundary:true,edit:{version:'multi-1'}},{dan:'十段',pass:true}]){
   const r={...rowFor(truth[12]),...item};
   const state=history(r),opt=options({capture:'all'});
   if(item.boundary)assert.match(p.judge(r,state,opt).reason,/成绩/);
   else assert.equal(p.judge(r,state,opt).reason,'');
   p.complete(r,state,opt);
   assert.deepEqual(state.history,{});
   assert.deepEqual(state.personalBest,{});
   assert.deepEqual(state.produced,{});
   assert.ok(p.judge({...r,pass:false,ok:false},history(r),opt).reason);
  }
 });

 test('A10、A11 逐局核对标题、简介、合集及 BP 0，禁自动发布',()=>{
  for(const r of truth.map(rowFor)){
   const m=b.meta(r,publish);
   assert.equal(m.title,r.expectedTitle);
   assert.equal(m.desc,descFor(r,r.date));
   assert.equal(m.group,r.expectedGroup);
   assert.equal(m.autoPublish,false);
   assert.equal(m.declaration,'内容无需标注');
  }
  const r={...rowFor(truth[0]),title:'示例? / 曲|名',chart:'DPA',posting:{device:'设备甲',style:'手法乙'}};
  for(const [lamp,code] of [[-4,'AC'],[-3,'EC'],[-2,'C'],[1,'HC'],[2,'EXC'],[3,'FC']]){
   const m=b.meta({...r,lamp,dj:'',score:null,bp:null},publish);
   assert.equal(m.title,'【IIDX22】示例? / 曲|名 DPA '+code);
   assert.equal(out.safeName(m.title),'【IIDX22】示例？ ／ 曲｜名 DPA '+code);
   assert.doesNotMatch(m.desc,/DJ LEVEL|EX SCORE|BP/);
   assert.match(m.desc,/设备：设备甲\n手法：手法乙/);
  }
  for(const [level,group] of [[12,'12级歌'],[11,'LV11'],[10,'10级歌'],[undefined,'其他成片']])
   assert.equal(b.meta({...r,boundary:true,level},publish).group,group);
  assert.equal(b.meta({...r,dan:'十段',level:12},publish).group,'其他成片');
 });

 test('A10 重名与待写入文件均避让，投稿标题保留编号',t=>{
  const r=rowFor(truth[0]);
  const folder=path.resolve(__dirname,'cross-acceptance-virtual');
  const base=path.join(folder,r.expectedTitle);
  const occupied=new Set([base+'.mp4',base+' (2).json',base+' (3).part.mp4']);
  const exists=fs.existsSync;
  t.mock.method(fs,'existsSync',f=>typeof f==='string'&&f.startsWith(folder)?occupied.has(f):exists(f));
  const next=out.nextOutput(folder,out.clipTitle(r));
  assert.equal(next.file,base+' (4).mp4');
  assert.equal(b.meta({...r,copyIndex:next.copyIndex}).title,r.expectedTitle+' (4)');
 });

 test('A11 仅取本批成片，拒绝原片、已发布和重复回执，不调用浏览器',async()=>{
  const r={...rowFor(truth[3]),out:'clip.mp4'};
  const old={...r,id:'old',out:'old.mp4'};
  const raw={...r,id:'raw',out:undefined,f:'source.mp4'};
  const sent={...r,id:'sent',bili:{phase:'submitted'},uploaded:true};
  const rows=[old,raw,sent,r];
  assert.deepEqual(b.newExports(rows,new Set(['old'])),[r]);
  let calls=0;
  const q=new b.DeliveryQueue({root:__dirname,state:{rows},save(){},log(){},meta:b.meta,
   receipts:[{key:b.fingerprint(r)}],host:async()=>{calls++;throw Error('禁止浏览器调用')}});
  await assert.rejects(q.dispatch([raw],{automatic:true,publish}),/成片/);
  await assert.rejects(q.dispatch([sent],{automatic:true,publish}),/上传记录/);
  await q.dispatch([r],{automatic:true,publish});
  assert.equal(b.phase(r),'duplicate');
  assert.equal(q.waiting.length,0);
  assert.equal(calls,0);
 });
}
