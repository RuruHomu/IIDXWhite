'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createTracker,classOpening,VERSION}=require('../course.cjs');
const {readRank,courseName}=require('../course-rank.cjs');
const {clipTitle,encodePlan}=require('../export.cjs');
const {meta}=require('../bili.cjs');
const {menu}=require('../course-rank.json');
const ranks='七级 六级 五级 四级 三级 二级 一级 初段 二段 三段 四段 五段 六段 七段 八段 九段 十段 中传 皆传'.split(' ');
const blank=()=>Buffer.alloc(640*360,42);
function draw(g,rank,dx=0,dy=0){
 for(const [k,letter] of [...rank].entries()){
  const data=Buffer.from(menu[letter],'base64');
  for(let y=0;y<16;y++)for(let x=0;x<16;x++){
   const v=(data[y*8+(x>>1)]>>(x%2*4))&15;
   for(let j=y*38>>4;j<(y+1)*38>>4;j++)for(let i=x*38>>4;i<(x+1)*38>>4;i++)
    g[(154+dy+j)*640+417+39*k+dx+i]=12*v+22;
  }
 }
 return g;
}
const page=(name,dx=0,dy=0)=>draw(draw(draw(blank(),'十段',64,-60),'初段',16,60),name,dx,dy);
const frames=(...pictures)=>pictures.map((g,i)=>({g,t:20+(i+.5)/12}));
test('段位 · 仅识别 CLASS SELECT 当前行，区分级、段、中传、皆传和相邻行',()=>{
 for(const rank of ranks)for(const d of [-2,0,2])
  assert.equal(readRank(page(rank,d,-d),'menu'),rank);
 for(const gray of [null,Buffer.alloc(2),blank(),draw(blank(),'十级'),draw(blank(),'皆段')])
  assert.equal(readRank(gray,'menu'),'');
});

test('段位 · 片头只保留进入前约三秒，不足三秒从首次可见帧开始，不剪到历史合格和选项浮窗',()=>{
 const visible=g=>g==='class';
 const trace=(n,obscured=()=>false)=>Array.from({length:12*n+40},(_,i)=>({
  t:65+(i+.5)/12,g:i<12?'mode':i>=12*(n+1)?'card':obscured(i)?'options':'class'
 }));
 for(const seconds of [1,3,60,120]){
  const r=classOpening(trace(seconds),200,visible);
  assert.ok(Math.abs(r.confirmedAt-(66+seconds))<.001);
  assert.ok(Math.abs(r.start-(66+Math.max(0,seconds-3)))<.09);
  assert.ok(r.card.length>0&&r.card.every(f=>f.g==='card'));
 }
 const delayed=classOpening(trace(20,i=>i>=12*18&&i<12*19),200,visible);
 assert.ok(delayed.start>=84&&delayed.start<84.1);
 assert.equal(classOpening(trace(1),66,visible).start,undefined);
 assert.equal(classOpening(trace(1,i=>i!==12),200,visible).start,undefined);
 assert.notEqual(VERSION,'course-5');
});

test('段位 · 浏览超 35 秒后仍跟踪最后选段，双侧键盘与 SP 站位分开判断',()=>{
 for(const lanes of ['1P','2P','DP']){
  const tracker=createTracker({menuFrame:g=>g==='mode'?{version:34,selected:true,score:.99}:null,
   playing:g=>g==='play'?lanes:'',exitFrame:()=>false,classFrame:g=>g==='class',
   result:g=>({kind:g==='pass'?'pass':'',side:'1P'})});
  let t=.25;
  function add(g,seconds){for(let i=0;i<seconds*2;i++){tracker.push(g,t);t+=.5}}
  add('mode',2);add('class',45);add('options',4);add('class',15);
  add('card',3);add('play',60);add('blank',6);add('play',60);add('pass',4);
  const [r]=tracker.finish(t).courses;
  assert.ok(r.pass&&r.followedByClass);
  assert.equal(r.classLast,65.75);
  assert.equal(r.playStyle,lanes==='DP'?'DP':'SP');
 }
});

test('段位 · 以本局稳定证据命名，最后一帧不清或互相冲突时不借用光标路过的段位',()=>{
 const a=page('七段'),b=page('九段'),p={version:34,playStyle:'DP'};
 const name=f=>courseName(p,f,[],[]).dan;
 assert.equal(name(frames(a,a,a,a)),'DP七段');
 assert.equal(name(frames(a,a,blank())),'DP段位认定');
 assert.equal(name(frames(a,b,b)),'DP段位认定');
 assert.equal(name(frames(a)),'DP段位认定');
 assert.equal(name(frames(a,a,a,b,b,b,b,b,b)),'DP九段');
 assert.equal(courseName({version:34},[],[],[]).dan,'段位认定');
});

test('段位 · 文件名、视频标题和投稿信息共用代数、模式与段位，手动单曲由调用方命名',()=>{
 for(const mode of ['SP','DP'])for(const rank of ranks){
  const r={gameVersion:34,dan:mode+rank,pass:true,start:19,end:175};
  const title='【IIDX34】'+mode+rank+'通过';
  assert.equal(clipTitle(r),title);assert.equal(meta(r).title,title);
  assert.ok(encodePlan(r,'source','out').args.includes('title='+title));
 }
 assert.equal(clipTitle({dan:'DP 皆伝',gameVersion:33}),'【IIDX33】DP皆传通过');
 assert.equal(clipTitle({manualExport:true,manualTitle:'保留我的标题'}),'保留我的标题');
 assert.throws(()=>clipTitle({manualTitle:'未启用'}));
});

// Private calibration stills + held out variants, never bundled with the app.
const visual=path.resolve(__dirname,'..','.verify','goukaku35');
if(fs.existsSync(path.join(visual,'34a.gray')))test('段位 · 22–34 代 24 张实图的文字特征与合格结算相符',()=>{
 const groups={九段:'22a 29b',十段:'22b 29a',八段:'23a 24a 25b 27a 28a 28b 30a 31a',六段:'24b',
  中传:'31c 31d 32a 33a 33c',皆传:'23b 25a 26a 31b 34a'};
 for(const [rank,list] of Object.entries(groups))for(const name of list.split(' ')){
  const g=fs.readFileSync(path.join(visual,name+'.gray'));
  const edition=Number(name.slice(0,2));
  assert.equal(readRank(g,'report',edition),rank,name);
  assert.equal(readRank(g.map(v=>Math.round(v*.72+15)),'report',edition),rank,name+' lower contrast');
 }
});
