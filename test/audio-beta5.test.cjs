'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {audible,inspectSound,listAudio}=require('../audio-check.cjs');
const {encodePlan}=require('../export.cjs');
const song={title:'音轨测试',chart:'SPH',lamp:1,start:0,end:6,at:3};
const exec=promisify(execFile);
const run=async(cmd,args)=>(await exec(cmd,args,{windowsHide:true,encoding:'buffer',maxBuffer:1<<20,timeout:30000})).stdout;
test('Sound check ignores an isolated click and near silence, and never cancels out opposite channels',()=>{
 assert.equal(audible(null),null);
 assert.equal(audible(Buffer.alloc(20)),null);
 const b=Buffer.alloc(12800);
 b.writeInt16LE(32000,0);
 for(let i=2;i<b.length;i+=2)b.writeInt16LE(30,i);
 assert.equal(audible(b),false);
 for(let i=0;i<160;i+=4){b.writeInt16LE(1000,i);b.writeInt16LE(-1000,i+2)}
 assert.equal(audible(b),true);
});
test('No audio stream, partial read and total silence have distinct non-success results',async()=>{
 const req={file:'clip',duration:160,hasAudio:true,run:async()=>Buffer.alloc(3200)};
 assert.match(await inspectSound({...req,hasAudio:false,run:assert.fail}),/没有音轨/);
 assert.match(await inspectSound(req),/未听到声音/);
 assert.match(await inspectSound({...req,duration:NaN}),/未能核实/);
 let n=0;
 assert.match(await inspectSound({...req,run:async()=>{if(++n===2)throw Error();return Buffer.alloc(8000)}}),/未能核实/);
 assert.equal(n,3);
 const starts=[];
 const result=await inspectSound({...req,run:async(_,args)=>{
  starts.push(Number(args[args.indexOf('-ss')+1]));
  return Buffer.alloc(8000,starts.length===3?1:0);
 }});
 assert.equal(result,'');
 assert.deepEqual(starts,[78.5,40.1,116.9]);
});
test('Track picker numbers audio streams only, strips control characters and rejects invalid selectors',async()=>{
 const streams=[{index:2,codec_name:'aac',channels:2,tags:{title:'  游戏\n音频 '}},
  {index:5,codec_name:'opus',channels:1},...Array(40).fill({})];
 const tracks=await listAudio({file:'source',run:async()=>Buffer.from(JSON.stringify({streams}))});
 assert.equal(tracks.length,32);
 assert.deepEqual(tracks.slice(0,2),[{index:0,label:'音轨 1 · 游戏 音频 · AAC · 2 声道'},{index:1,label:'音轨 2 · OPUS · 1 声道'}]);
 for(const bad of [-1,32,NaN,1.2,'1','1;'])assert.throws(()=>encodePlan({...song,audioIndex:bad},'a','b'),/音轨/);
 assert.ok(encodePlan(song,'a','b').args.includes('0:a:0?'));
 const args=encodePlan({...song,audioIndex:1,edit:{omit:[4,5]}},'a','b').args;
 const filter=args[args.indexOf('-filter_complex')+1];
 assert.ok(filter.includes('[0:a:1]')&&filter.includes('[1:a:1]')&&!filter.includes(':a:0]'));
});
test('Real CPU export: silent first track is held, second track survives a straight cut and a splice',async t=>{
 const ff=require('@ffmpeg-installer/ffmpeg').path,probe=require('@ffprobe-installer/ffprobe').path;
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'iidx-track-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,'轨道 1+2.mkv');
 await run(ff,['-nostdin','-v','error','-f','lavfi','-i','color=c=black:s=128x72:r=12:d=6',
  '-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-f','lavfi','-i','anoisesrc=r=48000:seed=14:a=0.06',
  '-map','0:v','-map','1:a','-map','2:a','-t','6','-c:v','libx264','-threads','1','-c:a','pcm_s16le',
  '-metadata:s:a:0','title=Silent','-metadata:s:a:1','title=Game',file]);
 const options=await listAudio({file,probe,run});
 assert.equal(options.length,2);assert.match(options[1].label,/Game/);
 for(const [no,extra] of [{},{audioIndex:1},{audioIndex:1,edit:{omit:[4,5]}}].entries()){
  const out=path.join(root,'成片 '+no+'.mp4');
  const {args,duration}=encodePlan({...song,...extra},file,out,true,'libx264');
  args[args.indexOf('-threads')+1]='1';
  await run(ff,args);
  assert.equal((await listAudio({file:out,probe,run})).length,1);
  const warning=await inspectSound({file:out,duration,hasAudio:true,ff,run});
  if(no===0)assert.match(warning,/未听到声音/);
  else assert.equal(warning,'');
 }
});
