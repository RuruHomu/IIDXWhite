'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createTracker,isGame,gameSide,resultPanel,identifyWipe,entry,leave,alignedLast,checkOutput,VERSION}=require('../generations.cjs');
const bank=require('../generations.json');
const dims=640*360;
const flat=Buffer.alloc(dims,36);

// Schematic inputs deliberately omit scores, user IDs, music titles and
// background art. Real recording coverage is in generations-real.cjs.
function lanes(side,dx=0){
 const g=Buffer.alloc(dims,24);
 for(const cut of side==='DP'?['1P','2P']:[side]){
  for(const x of [488,502,520,534,552,566,584]){
   for(let y=58;y<=174;y++)g[y*640+(cut==='1P'?639-x:x)+dx]=93;
  }
 }
 return g;
}
function result(family,side,dy=0,one=false,shift=0){
 const g=Buffer.alloc(dims,87);
 const [right,left,y,gap,w]=[[556,20,131,52,64],[454,6,132,72,50],[461,10,137,68,50]][family-1];
 const x=(side==='2P'?right:left)+shift;
 for(const [index,v] of bank.captions[family-1].entries()){
  if(one&&index)break;
  const q=Buffer.from(v,'base64');
  let n=0;
  for(let r=0;r<10;r++)for(let c=0;c<w;c+=2)g[(y+dy+r+gap*index)*640+x+c]=q[n++];
 }
 return g;
}
function wipe(version,coarse=true,obscure=false){
 const q=Buffer.from(bank.wipes.find(([v])=>v===version)[1],'base64');
 const block=coarse?40:10,w=block*16,h=block*9,g=Buffer.alloc(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<16;x++){
  const p=obscure&&y>=block*5.6&&x>=10?240:q[Math.floor(y/block)*16+x];
  g.fill(p,y*w+x*block,y*w+(x+1)*block);
 }
 return g;
}
function scan(stages,offset=.25){
 const tracker=createTracker(),reusable=Buffer.alloc(dims);
 for(const [image,repeats] of stages){
  image.copy(reusable);
  for(let j=0;j<repeats;j++){tracker.push(reusable,offset);offset+=.5}
 }
 return tracker.finish(offset);
}
const run=lanes('2P'),score=result(1,'2P');

test('Multi · 判定数据只保存局部特征和 16 × 9 的转场亮度',()=>{
 assert.deepEqual(Object.keys(bank).sort(),['captions','keys','schema','wipes']);
 assert.equal(bank.schema,1);
 assert.equal(bank.captions.length,3);
 for(const value of bank.keys)assert.equal(Buffer.from(value,'base64').length,38*11);
 assert.deepEqual([...new Set(bank.wipes.map(w=>w[0]))],Array.from({length:13},(_,i)=>22+i));
 for(const [,data] of bank.wipes)assert.equal(Buffer.from(data,'base64').length,144);
});

test('Multi · 左右侧键道、双侧与画面偏移',()=>{
 for(const s of ['1P','2P','DP'])for(const dx of [-2,0,1]){
  const frame=lanes(s,dx);
  assert.equal(gameSide(frame),s);
  assert.equal(isGame(frame),true);
 }
 assert.equal(isGame(score),false);
 assert.equal(isGame(flat),false);
 assert.throws(()=>createTracker().push(Buffer.alloc(80),.25),/无效/);
 assert.throws(()=>createTracker().push(flat,NaN),/无效/);
});

test('Multi · 三组布局的通关与失误标签须成对出现，容忍轻微位移',()=>{
 for(const f of [1,2,3])for(const s of ['1P','2P']){
  const r=resultPanel(result(f,s,1));
  assert.equal(r?.family,f);assert.equal(r?.side,s);
  assert.equal(resultPanel(result(f,s,-1,true)),undefined);
 }
});

test('Multi · 早期左侧面板平移必须同时确认两行，DP 不变成 SP',()=>{
 const panel=result(1,'1P',1,false,108);
 assert.equal(resultPanel(panel)?.side,'1P');
 assert.equal(resultPanel(result(1,'1P',1,true,108)),undefined);
 for(const side of ['1P','DP']){
  const h=scan([[lanes(side),130],[flat,3],[panel,12],[wipe(23),3]]);
  assert.equal(h.length,1);assert.equal(h[0].side,side);
 }
});
test('Multi · 一首完成后仍有无结算长段时，保留该原片，段位内不重复报错',()=>{
 const t=createTracker();let n=0;
 for(const [buf,count] of [[run,140],[flat,4],[score,10],[wipe(23),14],[run,90],[flat,50]]){
  for(let i=0;i<count;i++)t.push(buf,.25+n++/2);
 }
 const found=t.finish(n/2);
 assert.equal(found.length,1);assert.equal(t.unresolved(found),true);
 assert.equal(t.unresolved([...found,{menuStart:80,first:83,end:n/2}]),false);
});
test('Multi · 演示、短暂经过、结算截屏和错侧不出片',()=>{
 for(const stages of [
  [[score,30]],
  [[run,120],[flat,50],[score,30]],
  [[run,30],[flat,4],[score,10]],
  [[run,120],[flat,5],[score,1]],
  [[run,120],[flat,5],[result(1,'1P'),15]],
  [[run,120],[flat,5],[result(1,'2P',0,true),15]],
  [[run,120],[flat,5],[wipe(23),2]]
 ])assert.deepEqual(scan(stages),[]);
});

test('Multi · 前导长度不参与判定，连续两局彼此独立',()=>{
 const stages=[[run,72],[flat,4],[score,7],[wipe(23),2],[flat,28],
  [run,62],[flat,3],[score,8],[wipe(23),2]];
 const a=scan(stages),b=scan(stages,97.75);
 assert.equal(a.length,2);assert.equal(b.length,2);
 for(let i=0;i<2;i++){
  for(const key of ['gameStart','gameLast','first','resultLast','at'])assert.ok(Math.abs(b[i][key]-a[i][key]-97.5)<1e-9);
  assert.equal(a[i].version,23);assert.equal(a[i].side,'2P');
  assert.ok(a[i].gameLast<a[i].first&&a[i].first<=a[i].at&&a[i].at<a[i].resultLast);
 }
 assert.ok(a[0].resultLast<a[1].gameStart);
});

test('Multi · 切换统计页再返回只保留一局，并取最后一次结算',()=>{
 const page=result(2,'1P');
 const a=scan([[lanes('DP'),80],[flat,8],[page,8],[flat,24],[page,8],[wipe(28),2]]);
 assert.equal(a.length,1);assert.equal(a[0].version,28);assert.equal(a[0].side,'DP');
 assert.equal(a[0].resultLast-a[0].first,19.5);assert.equal(a[0].n,16);
});

test('Multi · 静止、单帧和错误代数的片尾不能通过细扫',()=>{
 const q=wipe(24,false),m=Buffer.alloc(14400,63);
 const hit={resultLast:5,at:4,family:1};
 assert.equal(identifyWipe(m,1,false).version,0);
 assert.equal(leave({frames:[m,m,q,m,m],offset:300},hit),null);
 const source={offset:300,frames:[m,m,...Array(9).fill(q),m,m]};
 assert.equal(leave(source,{...hit,family:3}),null);
 assert.equal(leave(source,hit).last,310);
});

test('Multi · 各代遮挡模拟中仍然保留有效转场并排除下一页',()=>{
 for(let v=22;v<=34;v++){
  const family=v<28?1:v<30?2:3;
  const g=wipe(v,false,true);
  const win={frames:[Buffer.alloc(14400),...Array(12).fill(g),Buffer.alloc(14400,90)],offset:600};
  assert.equal(identifyWipe(g,family,false).version,v);
  const hit=leave(win,{family,resultLast:10,at:6});
  assert.equal(hit?.version,v);assert.equal(hit?.last,612);
 }
});

test('Multi · 选择临近游玩的完整黑屏，忽略片头闪黑和截断区间',()=>{
 const white=Buffer.alloc(14400,125),black=Buffer.alloc(14400);
 const lead=Array(22).fill(black),after=Array(30).fill(white);
 const win={offset:600,frames:[white,...lead,...after,...lead,...after]};
 const clip=entry(win,699);
 assert.deepEqual([clip.start,clip.exit],[653,675]);
 assert.equal(entry({offset:612,frames:[...lead,...after]},650),undefined);
 assert.equal(entry({offset:612,frames:[...after,...lead]},680),undefined);
 assert.equal(entry({offset:612,frames:[white,...lead.slice(0,6),...after]},642),undefined);
 const overlay=Buffer.from(black);
 for(let r=56;r<90;r++)overlay.fill(204,r*160+45,r*160+115);
 assert.equal(entry({offset:0,frames:[...Array(17).fill(overlay),...after]},39)?.mask,'center');
});

const local=path.resolve(__dirname,'../../需求文档/识别样本');
const ff=path.resolve(__dirname,'../ffmpeg.exe');
const real=fs.existsSync(local)?fs.readdirSync(local).filter(name=>/^IIDX34-(?:SP-2P|DP)-.*\.png$/.test(name)):[];
test('Multi · 本地 34 代 2P 和 DP 的真实结算截图', {skip:!real.length||!fs.existsSync(ff)},()=>{
 for(const name of real){
  const pic=execFileSync(ff,['-nostdin','-v','error','-i',path.join(local,name),'-vf',
   'scale=640:360:flags=bilinear,format=gray','-f','rawvideo','pipe:1'],{windowsHide:true});
  const score=resultPanel(pic);
  assert.equal(score?.family,3,name);assert.equal(score.side,name.startsWith('IIDX34-DP')?'1P':'2P',name);
  assert.equal(isGame(pic),false,name);
 }
});

test('Multi · 编码后实际解码，检查首帧、末帧及黑屏音轨', {skip:!fs.existsSync(ff)},async()=>{
 const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'iidx-check-output-'));
 const file=path.join(temp,'sample.mkv');
 const edit={version:VERSION,edition:24,startFrame:12,blackEnd:24};
 function make(open,noise){
  const pics=Buffer.concat([...Array(12).fill(Buffer.alloc(14400,open)),
   ...Array(12).fill(Buffer.alloc(14400,111)),...Array(24).fill(wipe(24,false))]);
  const source=noise?'aevalsrc=0.05|0.05:s=48000:d=0.8':'anullsrc=r=48000:cl=stereo:d=0.8';
  execFileSync(ff,['-nostdin','-v','error','-y','-f','rawvideo','-pixel_format','gray',
   '-video_size','160x90','-framerate','60','-i','pipe:0','-f','lavfi','-i',source,
   '-c:v','ffv1','-c:a','pcm_s16le',file],{input:pics,windowsHide:true});
 }
 try{
  make(0,false);
  assert.equal(await checkOutput(file,edit),undefined);
  assert.match(await checkOutput(file,{...edit,edition:30}),/末帧/);
  make(0,true);
  assert.match(await checkOutput(file,edit),/静音/);
  assert.equal(await checkOutput(file,edit,false),undefined);
  make(90,false);
  assert.match(await checkOutput(file,edit),/首帧/);
  assert.equal(await checkOutput(file,{...edit,manual:true}),undefined);
 }finally{
  if(fs.existsSync(file))fs.unlinkSync(file);
  fs.rmdirSync(temp);
 }
});

test('Multi · 12、30、29.97 fps 按原帧率取整，保留 60、59.94 fps 的原有边界',()=>{
 assert.equal(alignedLast(11118,19499,12),19497);
 assert.equal(alignedLast(15,119,30),118);
 assert.equal(alignedLast(18,119,30),119);
 assert.equal(alignedLast(15,119,30000/1001),118);
 for(const fps of [60,60000/1001,120,undefined])assert.equal(alignedLast(11118,19499,fps),19499);
});
test('Multi · 低帧率编码后的最后一帧仍在转场内', {skip:!fs.existsSync(ff)},async()=>{
 const {encodePlan}=require('../export.cjs');
 const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'iidx-low-rate-'));
 const src=path.join(temp,'source.mkv'),out=path.join(temp,'clip.mp4');
 try{
  for(const [rate,fps,frame] of [['12',12,18],['30',30,15],['30000/1001',30000/1001,15]]){
   const dark=Buffer.alloc(14400),menu=Buffer.alloc(14400,151),cover=wipe(24,false);
   const pics=Buffer.concat(Array.from({length:Math.round(fps*3)},(_,i)=>
    i<Math.round(fps*.6)?dark:i>=Math.round(fps)&&i<Math.round(fps*2)?cover:menu));
   execFileSync(ff,['-nostdin','-v','error','-y','-f','rawvideo','-pixel_format','gray',
    '-video_size','160x90','-framerate',rate,'-i','pipe:0','-c:v','ffv1',src],
    {input:pics,windowsHide:true});
   const last=alignedLast(frame,119,fps);
   const edit={version:VERSION,edition:24,startFrame:frame,lastFrame:last};
   const row={title:'case',boundary:true,gameVersion:24,start:frame/60,end:(last+1)/60,edit};
   const {args}=encodePlan(row,src,out,false,'libx264');
   execFileSync(ff,args,{windowsHide:true});
   assert.equal(await checkOutput(out,edit,false),undefined,rate);
   fs.unlinkSync(out);
  }
 }finally{
  for(const file of [out,src])if(fs.existsSync(file))fs.unlinkSync(file);
  fs.rmdirSync(temp);
 }
});
