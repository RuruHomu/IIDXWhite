'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const inf=require('../inf-reader.cjs'),signals=require('../inf-signals.cjs');
const {visibleRibbon,speedBadge}=require('../inf-result.cjs');
const bank=require('../inf-signals.json');

// Only the quantised caption samples are expanded. These test frames do
// not contain titles, grades, IDs or other parts of anyone's recordings.
function label(name,small=false){
 const [x,y,w,h,step,raw]=bank[name],ref=Buffer.from(raw,'base64');
 const g=Buffer.alloc(small?14400:640*360);
 let k=0;
 for(let j=y;j<y+h;j+=step)for(let i=x;i<x+w;i+=step){
  g[small?(j>>2)*160+(i>>2):j*640+i]=75*((ref[k>>2]>>((k&3)*2))&3);k++;
 }
 return g;
}
const play={side:'1P',version:0,family:3,gameStart:14.25,gameLast:76.75,validRun:true,
 first:80.25,resultLast:91.75,at:83.25,start:13.25,end:91.75,n:24};
function classify(tags,overrides={},offset=0){
 const tr=inf.createTracker(),buf=Buffer.alloc(640*360);
 const times={select:5.25,intro:11.75,orbit:12.75,spinner:78.25,extra:82.25,speed:86.25,grid:92.25};
 for(const [name,t] of Object.entries(times))if(tags.includes(name)){
  label(name).copy(buf);tr.push(buf,t+offset);tr.push(buf,t+offset+.5);buf.fill(0);
 }
 const record={...play,...overrides};
 for(const key of ['gameStart','gameLast','first','resultLast','at','start','end'])record[key]+=offset;
 return tr.finish(99+offset,[record]);
}
test('INF · 独立标记不依赖可变标题，空白画面不触发',()=>{
 const pairs={select:inf.isMusicSelect,grid:inf.isGrid,extra:signals.isExtra,
  spinner:inf.isSpinner,intro:inf.isIntro,orbit:inf.isIntro,speed:signals.isPractice};
 for(const [kind,fn] of Object.entries(pairs)){
  assert.equal(fn(label(kind)),true,kind);
  assert.equal(fn(Buffer.alloc(640*360,100)),false);
  assert.equal(fn(Buffer.alloc(12)),false);
 }
 assert.throws(()=>inf.createTracker().push(Buffer.alloc(32),0),/画面/);
 assert.throws(()=>inf.createTracker().push(Buffer.alloc(640*360),NaN),/时间/);
});
test('INF · 单曲附加版本与变速标记，不复制段位内四曲或 34 代结算',()=>{
 const normal=['select','intro','spinner','extra'];
 for(const side of ['1P','2P','DP']){
  const [h]=classify(normal,{side});
  assert.equal(h.version,'INF');assert.equal(h.side,side);assert.equal(h.inf,true);
  assert.equal(h.infPractice,false);assert.equal(h.multiScore,true);
  assert.equal(h.gameStart,play.gameStart);assert.equal(h.first,play.first);
  assert.ok(h.at>h.first&&h.at<h.resultLast);
 }
 const [practice]=classify(['select','intro','extra','speed','grid'],{},1070);
 assert.equal(practice.infPractice,true);assert.equal(practice.at,play.at+1070);
 for(const wrong of [{version:34},{family:1},{n:1},{pass:true},{course:true},{validRun:false},{gameStart:90}])
  assert.deepEqual(classify(normal,wrong),[]);
 for(const incomplete of [[],['extra'],['spinner'],['spinner','grid'],['speed','grid'],
  ['select','intro'],['extra','intro','select'],['select','spinner','grid']])
  assert.deepEqual(classify(incomplete),[]);
});
test('INF · 无 EXTRA 字样时仍需普通选曲、独立载入动画和结算转场',()=>{
 for(const transition of ['spinner','grid']){
  const [h]=classify(['select','orbit',transition]);
  assert.equal(h.version,'INF');
  assert.equal(h.infSignals.extra,false);
  assert.deepEqual(classify(['orbit',transition]),[]);
  assert.deepEqual(classify(['select',transition]),[]);
 }
 assert.deepEqual(classify(['select','orbit']),[]);
});
test('INF · 前局的选曲、载入与转圈不能证明后局；重用帧缓冲不会改变证据',()=>{
 const tr=inf.createTracker();
 for(const [name,t] of [['select',5],['intro',12],['spinner',78],['extra',84]]){
  const g=label(name);tr.push(g,t);tr.push(g,t+.5);g.fill(0);
 }
 const next={...play,gameStart:115,gameLast:185,first:189,resultLast:193};
 assert.deepEqual(tr.finish(194,[play,next]).map(h=>h.gameStart),[14.25]);
});
test('INF · 片头忽略顶部水印和下方手元，不能把一闪而过的黑屏当成进场',()=>{
 const hand=Buffer.alloc(14400),lit=Buffer.alloc(14400,130);
 hand.fill(220,6*160,9*160);hand.fill(212,75*160);
 assert.equal(inf.dark(hand),true);
 const lane=Buffer.from(hand);lane.fill(96,42*160,48*160);
 assert.equal(inf.dark(lane),false);
 const head=n=>inf.entry({frames:[lit,...Array(n).fill(hand),lit],offset:600},720);
 assert.equal(head(7),undefined);
 assert.deepEqual(head(95),{blackStart:601,blackEnd:696,startFrame:649});
 assert.equal(inf.entry({frames:[...Array(120).fill(hand)],offset:580},720),undefined);
});
test('INF · 网格需连续确认，帧尾停在转场内',()=>{
 const grid=label('grid',true),other=Buffer.alloc(14400,70);
 const tail=n=>inf.leave({offset:570,frames:[...Array(31).fill(other),...Array(n).fill(grid),other]},10);
 assert.equal(tail(8),undefined);
 const end=tail(32);assert.ok(end>601&&end<633);
 assert.equal(inf.leave({offset:60,frames:Array(32).fill(grid)},10),undefined);
});
test('INF · 变速或本次 NO PLAY 要抑制新纪录，不抹去实际分数',async()=>{
 const im={width:1920,height:1080,data:Buffer.alloc(1920*1080*4)};
 const normal=()=>({key:'test-SPA',score:2080,lampKind:'EXH-CLEAR',scoreStamp:true,stamp:true});
 const read=reader=>inf.readResult(im,{mode:'SP',side:'1P'},[],null,reader);
 const ranked=await read(normal);
 assert.equal(ranked.scoreStamp,true);assert.equal(speedBadge(im),false);
 const course=await read(()=>({...normal(),lampKind:'NO PLAY'}));
 assert.equal(course.infPractice,undefined);assert.equal(course.scoreStamp,false);
 for(let y=914;y<935;y++)for(let x=839;x<978;x++){
  const p=(y*1920+x)*4;
  im.data[p]=(x%4===1?255:0);im.data[p+1]=188;im.data[p+2]=242;
 }
 assert.equal(speedBadge(im),true);
 const practice=await read(normal);
 assert.equal(practice.infPractice,true);assert.equal(practice.stamp,false);
 assert.equal(practice.scoreStamp,false);assert.equal(practice.score,2080);
});
test('INF · 亮底增强仅处理谱面条带，不修改原图或上方成绩',()=>{
 const im={width:1920,height:1080,data:Buffer.alloc(1920*1080*4,180)};
 const copy=visibleRibbon(im),pixel=(x,y)=>4*(x+y*1920);
 assert.equal(copy.data[pixel(270,426)],180);
 assert.equal(copy.data[pixel(910,975)],180);
 assert.equal(copy.data[pixel(945,1045)],180);
 assert.notEqual(copy.data[pixel(830,1045)],180);
 assert.equal(im.data[pixel(830,1045)],180);
});
test('INF · 缩放兜底只增强底部，不能覆盖既有成绩、未知数字或谱面冲突',async()=>{
 const im={width:1920,height:1080,data:Buffer.alloc(1920*1080*4,180)};
 const partial={notes:895,score:1247,prevScore:1111,prev:0,lamp:2,bp:0,chart:'SPA'};
 const full={...partial,key:'only-after-footer-check',level:11};
 async function read(change={}){
  let calls=0;
  const result=await inf.readResult(im,{side:'1P',mode:'SP'},[],null,frame=>{
   if(++calls<3)return {...partial};
   assert.ok(frame.data.subarray(0,953*1920*4).equals(im.data.subarray(0,953*1920*4)));
   assert.notEqual(frame.data[(1000*1920+900)*4],180);
   return {...full,...change};
  });
  assert.equal(calls,3);return result;
 }
 assert.deepEqual(await read(),full);
 for(const conflict of [{notes:899},{chart:'DPA'},{bp:1},{score:1450},{lamp:1},{prev:-1},{prevScore:null}])
  assert.deepEqual(await read(conflict),partial);
 assert.equal(im.data[(1000*1920+900)*4],180);
});
test('INF · 蓝底数字框没有 PLAY SPEED 字样时不推断变速',()=>{
 const im={width:1920,height:1080,data:Buffer.alloc(1920*1080*4)};
 for(let y=914;y<935;y++)for(let x=839;x<978;x++){
  const k=(y*1920+x)*4;
  im.data[k+1]=166;im.data[k+2]=250;
 }
 assert.equal(speedBadge(im),false);
});
