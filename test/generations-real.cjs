'use strict';
// Explicit, read-only acceptance run. Test IDs label the operator's inventory.
// The production detector receives just the frames and their presentation times.
// node test/generations-real.cjs "D:\IIDX\适配" [--cache .verify/multi35] [--stress]
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const cp=require('node:child_process'),assert=require('node:assert/strict');
const {createTracker,refine}=require('../generations.cjs');
const ff=path.resolve(__dirname,'../ffmpeg.exe');
const probe=require('@ffprobe-installer/ffprobe').path;
const N=640*360;

// Visual review windows on the 60 Hz reference timeline. First black,
// last black (inclusive), visible covered wipe, latest safe frame.
// Leave a little headroom at the start of the wipe for animated variations.
const inventory=[
 [24,22,[22155,22189,31325,31354]],
 [25,22,[10993,11103,19694,19724]],
 [26,23,[22618,22657,30605,30634],[31644,31680,40261,40290]],
 [27,24,[26465,26553,34620,34650]],
 [28,24,[7928,7982,16664,16694]],
 [29,24,[6212,6302,15753,15783]],
 [30,24,[6977,7035,14951,14981]],
 [31,24,[6668,6717,15571,15601]],
 [32,24,[7550,7602,17135,17165]],
 [33,24,[8075,8151,16133,16163]],
 [34,25,[34128,34254,43795,43824]],
 [35,26,[30227,30347,41153,41182]],
 [36,27,[31371,31420,41508,41538]],
 [37,28,[29674,29706,39457,39487]],
 [38,29,[29096,29146,38018,38048]],
 [39,30,[24256,24318,33572,33604]],
 [40,31,[20357,20468,28763,28793]],
 [41,32,[14363,14482,23985,24016]],
 [42,33,[17629,17737,27210,27241]],
 [43,34,[16431,16589,25379,25410]]
];

function info(file){
 const data=JSON.parse(cp.execFileSync(probe,['-v','error','-select_streams','v:0','-show_entries',
  'stream=avg_frame_rate,width,height:format=duration','-of','json',file],{windowsHide:true}));
 const {width,height,avg_frame_rate:fps}=data.streams[0];
 return {width,height,fps,duration:+data.format.duration};
}
async function frames(file,cache,onFrame){
 let count=0;
 const emit=g=>onFrame(g,.25+.5*count++);
 if(cache){
  const data=zlib.zstdDecompressSync(fs.readFileSync(cache),{maxOutputLength:500e6});
  assert.equal(data.length%N,0);
  for(let i=0;i<data.length;i+=N)emit(data.subarray(i,i+N));
 }else{
  const child=cp.spawn(ff,['-nostdin','-v','error','-threads','4','-i',file,'-an','-filter_threads','2',
   '-vf','fps=2,scale=640:360:flags=bilinear,format=gray','-f','rawvideo','pipe:1'],
   {windowsHide:true,stdio:['ignore','pipe','inherit']});
  const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)});
  const buf=Buffer.allocUnsafe(N);
  let filled=0;
  for await(const chunk of child.stdout){
   for(let p=0;p<chunk.length;){
    const n=Math.min(N-filled,chunk.length-p);
    chunk.copy(buf,filled,p,p+n);p+=n;filled+=n;
    if(filled===N){emit(buf);filled=0}
   }
  }
  assert.equal(await done,0,'视频解码失败');assert.equal(filled,0,'解码末帧截断');
 }
 return count;
}
async function check(file,[id,version,...marks],cache,stress){
 const meta=info(file),base=createTracker(),shifted=createTracker(),masked=createTracker();
 const a=Buffer.alloc(N,20),b=Buffer.alloc(N);
 const count=await frames(file,cache,(g,t)=>{
  base.push(g,t);
  if(!stress)return;
  g.copy(a,641,0,N-641);shifted.push(a,t+14.75);
  g.copy(b);
  for(let y=220;y<360;y++)b.fill(146,y*640+380,y*640+640);
  masked.push(b,t);
 });
 assert.ok(Math.abs(count-meta.duration*2)<3,'时间与采样数不符');
 const hits=base.finish(meta.duration),delayed=shifted.finish(meta.duration+14.75),camera=masked.finish(meta.duration);
 assert.equal(hits.length,marks.length,'实录局数');
 if(stress){
  assert.equal(delayed.length,hits.length,'位移后局数');
  assert.equal(camera.length,hits.length,'遮挡后局数');
 }
 const out=[];
 for(const [i,h] of hits.entries()){
  const [first,final,covered,latest]=marks[i];
  assert.equal(h.version,version,'粗扫代数');assert.equal(h.side,'2P');
  assert.ok(h.gameStart>final/60&&h.gameLast<h.first&&h.first<h.resultLast);
  assert.ok(h.gameLast-h.gameStart>105,'实际打歌时段不足');
  if(stress){
   for(const [x,delta] of [[delayed[i],14.75],[camera[i],0]]){
    assert.equal(x.version,version,'改变前导或叠加摄像头后的代数');
    assert.ok(Math.abs(x.resultLast-h.resultLast-delta)<=1,'改变前导或遮挡后的结算');
    assert.ok(Math.abs(x.gameStart-h.gameStart-delta)<=2,'改变前导或遮挡后的起点');
   }
  }
  const clip=await refine(file,meta.duration,h);
  assert.ok(clip.ok,clip.edit.warning);
  assert.equal(clip.version,version,'细扫代数');
  const {blackStart,blackEnd,startFrame,lastFrame,wipeConfidence}=clip.edit;
  assert.ok(Math.abs(blackStart-first)<=2&&Math.abs(blackEnd-final-1)<=2,'进场黑屏');
  // Independent oracle: keep at least 12 black frames when possible.
  const deltaStart=startFrame-Math.max(first,Math.min(first+48,final+1-12));
  assert.ok(Math.abs(deltaStart)<=2&&startFrame>=first&&startFrame<=final,'静音进场');
  assert.ok(lastFrame>=covered&&lastFrame<=latest,'结算后完整遮盖区间');
  assert.ok(h.at>clip.start&&h.resultLast<clip.end&&clip.end<=meta.duration);
  assert.equal(Math.round(clip.start*60),startFrame);
  assert.equal(Math.round(clip.end*60),lastFrame+1);
  if(id===37)assert.ok(h.resultLast-h.first>25,'应保留统计页切回后的结算');
  out.push({start:clip.start,end:clip.end,blackStart,blackEnd,startFrame,deltaStart,
   result:h.first,resultLast:h.resultLast,lastFrame,safetyFrames:latest-lastFrame,wipeConfidence});
 }
 return {id,version,...meta,count,plays:out};
}
async function main(){
 const [, ,dir,...args]=process.argv;
 if(!dir)throw Error('请提供 20 份本地测试录像所在的目录');
 const pos=args.indexOf('--cache'),names=fs.readdirSync(dir),summary=[];
 for(const row of inventory){
  const id=row[0];
  const name=names.find(s=>s.startsWith(id+'.')&&s.toLowerCase().endsWith('.mp4'));
  assert.ok(name,'缺少样本 '+id);
  const cache=pos<0?null:path.resolve(args[pos+1],id+'.zst');
  try{
   const checked=await check(path.resolve(dir,name),row,cache,args.includes('--stress'));
   summary.push(checked);
   console.error(id,checked.version,checked.plays.map(r=>[r.start,r.end].join(' - ')).join(', '));
  }catch(error){
   console.error('样本 '+id+' 校验未通过');
   throw error;
  }
 }
 const files=summary.length,plays=summary.flatMap(r=>r.plays).length;
 assert.equal(files,20);assert.equal(plays,21);
 console.log(JSON.stringify({files,plays,stress:args.includes('--stress'),summary},null,2));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});
module.exports={frames,info};
