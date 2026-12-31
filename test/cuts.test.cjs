'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {sourceFor}=require('./media-source.cjs');
const {clipTitle,safeName,nextOutput,segments,encodePlan}=require('../export.cjs');
const {reference,findBlack,findTransition,difference,windowAt,refine,checkOutput,quietStart,CUT_VERSION,seconds}=require('../boundaries.cjs');
const dir=path.join(__dirname,'v2'), source=path.join(process.env.IIDX_TEST_FIXTURES||__dirname,'v2','practice.json');
// Private fixtures can be kept outside the working tree. Test outputs always
// stay in our own temp directory. Limit decoding and encoding on a live rig.
function testPlan(row,input,out){
 if(!process.env.IIDX_TEST_CPU)return encodePlan(row,input,out);
 const plan=encodePlan(row,input,out,true,'libx264');
 const args=plan.args;
 args[args.indexOf('-threads')+1]='1';
 for(let i=args.length-1;i>=0;i--)if(args[i]==='-i')args.splice(i,0,'-threads','1');
 args.unshift('-filter_threads','1','-filter_complex_threads','1');
 return plan;
}
const temporary=name=>path.join(require('node:os').tmpdir(),'iidx-'+name+'-'+require('node:crypto').randomUUID()+'.mp4');
const prior=fs.existsSync(source)?JSON.parse(fs.readFileSync(source,'utf8')):null;
const mediaTest=(name,fn)=>test(name,{skip:prior?false:'Requires local test/v2 recordings'},fn);
const base={title:'曲名',chart:'SPA',lamp:1};
test('Chart and lamp come from each result, including EXC and FC',()=>{
  const charts=['SPB','SPN','SPH','SPA','SPL','DPN','DPH','DPA','DPL'];
  for(const chart of charts)for(const [i,code] of ['HC','EXC','FC'].entries()){
    const row={...base,chart,lamp:i+1};
    const expected='【IIDX34】曲名 '+chart+' '+code;
    assert.equal(clipTitle(row),expected);
    assert.equal(path.basename(nextOutput(dir,clipTitle(row)).file),expected+'.mp4');
    const plan=encodePlan({...row,start:1,end:20,at:16},'source.mp4','temp.mp4');
    assert.ok(plan.args.includes('title='+expected));
  }
  assert.equal(clipTitle({dan:'SP 十段'}),'【IIDX34】SP 十段 合格');
  assert.throws(()=>clipTitle({...base,lamp:0}));
  assert.throws(()=>clipTitle({...base,chart:'???'}));
  assert.equal(safeName('【IIDX34】Re:/try*? SPH EXC'),'【IIDX34】Re：／try＊？ SPH EXC');
});
test('An existing export is not overwritten',()=>{
  const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'iidx-output-'));
  const name=clipTitle(base),existing=path.join(tmp,name+'.mp4');
  fs.writeFileSync(existing,'sample');
  try{
    const next=nextOutput(tmp,name);
    assert.equal(path.basename(next.file),name+' (2).mp4');
  }finally{fs.unlinkSync(existing);fs.rmdirSync(tmp)}
});
test('Ignore persistent credits at the bottom, reject isolated flashes and older black intervals',()=>{
  const dark=Buffer.alloc(160*90),menu=Buffer.alloc(160*90,14);
  dark.fill(255,160*86);
  const frames=[...Array(50).fill(dark),...Array(110).fill(menu),...Array(2).fill(dark),menu,...Array(60).fill(dark),menu];
  assert.deepEqual(findBlack({frames,offset:0},238),{start:163,exit:223,complete:true});
  assert.equal(findBlack({frames:frames.slice(0,163),offset:0},230),undefined);
  assert.equal(findBlack({frames:Array(30).fill(dark),offset:0},40),undefined);
});
test('Reference requires a continuous matching transition and a strictly later frame',()=>{
  const ref=reference(), zero=Buffer.alloc(ref.length);
  assert.equal(findTransition({frames:[zero,ref,zero],offset:0},0),undefined);
  assert.equal(findTransition({frames:Array(10).fill(ref),offset:0},12),undefined);
  const near=Buffer.from(ref).map(v=>Math.min(255,v+2));
  const hit=findTransition({frames:[...Array(9).fill(near),ref,near],offset:100},98);
  assert.deepEqual(hit,{last:109,error:0,end:110});
});
mediaTest('Pre-trimmed recordings with incomplete boundaries are flagged. All 8 full starts and 9 result tails are aligned.',()=>{
  const full=prior.rows.filter(r=>r.f.endsWith('完整录像.mp4'));
  assert.equal(full.length,9);
  assert.equal(full.filter(r=>r.edit.blackStart!=null).length,8);
  for(const r of full){
    assert.ok(r.edit.matchError<.4);
    assert.equal(Math.round(60*r.end),r.edit.lastFrame+1);
    if(r.ok)assert.equal(Math.round(60*r.start),r.edit.blackStart);
  }
  assert.deepEqual(prior.rows.filter(r=>r.out).map(r=>r.chart),['SPA','SPA','SPL','SPA']);
  const short=prior.rows.find(r=>r.title.startsWith('爆ゼニ'));
  assert.equal(short.ok,false);assert.equal(short.end,short.d);
  assert.equal(prior.rows.find(r=>r.title==='switch').edit.matchError,0);
});
mediaTest('The reference tail is detected on a short capture beginning on a black frame',async()=>{
  const r=prior.rows.find(x=>x.out);
  const duration=r.end-r.start;
  const hit={start:.5,gameStart:1.25,first:duration-6,at:duration-3,resultLast:duration-2,end:duration-2,n:8,validRun:true,ok:false};
  const cut=await refine(r.out,duration,hit);
  assert.equal(cut.ok,true);
  assert.equal(cut.start,.8);
  assert.equal(cut.edit.blackStart,0);
  assert.equal(cut.edit.startFrame,48);
  assert.equal(Math.round(cut.end*60),Math.round(duration*60));
});
test('Quiet entry: move 48 frames later without losing the black lead on short loads',()=>{
  for (const [len,skip] of [[62,48],[61,48],[60,48],[52,40],[15,3],[12,0],[9,0]]) {
    const first=quietStart(100,100+len);
    assert.equal(first,100+skip);
    const edit={startFrame:first,blackStart:100,blackEnd:100+len};
    const sample={...base,edit,start:seconds(first),end:150,at:130};
    const audio=encodePlan(sample,'a.mp4','b.mp4');
    assert.match(audio.args[audio.args.indexOf('-af')+1],/^afade=t=in:st=/);
    const silent=encodePlan(sample,'a.mp4','b.mp4',false);
    assert.ok(!silent.args.includes('-af'));
    const split=encodePlan({...sample,edit:{...edit,omit:[134,145]}},'a.mp4','b.mp4');
    assert.match(split.args[split.args.indexOf('-filter_complex')+1],/\[0:a:0\]asetpts=PTS-STARTPTS,afade=t=in:st=/);
  }
});
mediaTest('Short real load with a residual sound: verify both channels before and after masking',async()=>{
  const original=prior.rows.find(x=>x.title==='EMERALDAS');
  const r={...original,f:sourceFor(original,prior)};
  const first=quietStart(r.edit.blackStart,r.edit.blackEnd);
  const edit={...r.edit,version:CUT_VERSION,startFrame:first,lastFrame:undefined};
  const sample={...r,edit,lamp:1,start:seconds(first),end:seconds(first)+1};
  const ff=path.join(__dirname,'../ffmpeg.exe');
  const tmp=temporary('lead');
  const pcm=(file,t)=>execFileSync(ff,['-v','error','-ss',String(t),'-i',file,'-vn','-t','0.2','-ar','48000','-ac','2','-f','s16le','pipe:1'],{windowsHide:true});
  assert.ok(pcm(r.f,sample.start).some(v=>v!==0));
  try {
    execFileSync(ff,testPlan(sample,r.f,tmp).args,{windowsHide:true});
    assert.equal(await checkOutput(tmp,edit),undefined);
    assert.deepEqual(pcm(tmp,0),Buffer.alloc(9600*4));
    const old=prior.rows.find(x=>x.out);
    assert.match(await checkOutput(old.out,edit),/静音/);
  } finally {
    if(fs.existsSync(tmp))fs.unlinkSync(tmp);
  }
});
mediaTest('Post-encode validation checks real output and rejects a clip lacking the opening',async()=>{
  const cuts=prior.rows.filter(r=>r.out);
  for (const r of cuts) assert.equal(await checkOutput(r.out,r.edit),undefined);
  const sample=prior.rows.find(r=>r.title==='switch');
  assert.match(await checkOutput(sample.f,cuts[0].edit),/首帧/);
  const truncated=prior.rows.find(r=>r.title.startsWith('爆ゼニ'));
  assert.match(await checkOutput(truncated.f,{...cuts[0].edit,blackStart:null}),/末帧/);
});
mediaTest('Real 443-second result hold: decode a short splice, validate audio and last picture',async()=>{
  const original=prior.rows.find(r=>r.title==='ChaserXX');
  const row={...original,f:sourceFor(original,prior)};
  assert.ok(row.edit.omit[1]-row.edit.omit[0]>430);
  // Only exercise the tail here. This test never saves a score or writes a lamp.
  const sample={...row,start:row.edit.resultFirst-1,lamp:1};
  const testPath=temporary('splice');
  const {args,duration}=testPlan(sample,sample.f,testPath);
  assert.equal(segments(sample).length,2);
  assert.equal(duration,11);
  try{
    execFileSync(path.join(__dirname,'../ffmpeg.exe'),args,{windowsHide:true});
    const info=JSON.parse(execFileSync(require('@ffprobe-installer/ffprobe').path,
      ['-v','error','-show_entries','stream=duration,nb_frames,codec_type','-of','json',testPath],{windowsHide:true}));
    assert.equal(+info.streams[0].nb_frames,660);
    assert.ok(Math.abs(+info.streams[1].duration-duration)<.025);
    const tail=await windowAt(testPath,duration-1,2);
    assert.ok(difference(tail.frames.at(-1),reference())<1);
  } finally {
    if(fs.existsSync(testPath))fs.unlinkSync(testPath);
  }
});
