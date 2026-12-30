'use strict';
// node test/bili/acceptance.cjs <desktop/Build.ps1 -Fixture app> [scenarios...]
// Exercise the embedded WebView2: isolated profile, synthetic files, no OBS or remote service.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {once}=require('node:events');
const {running}=require('../../recording.cjs');
const {verifyStage}=require('./offline.cjs');
const output=path.resolve(__dirname,'../../.verify/auto29/finalcheck');
const all=['secondary','recovery','one','blocked','review','after','fail','silent','stall'];
async function check(stage,scenario){
 assert.ok(all.includes(scenario),'Unsupported scenario '+scenario);
 assert.ok(!await running('IIDXStudio.exe'),'An existing instance is running');
 fs.mkdirSync(output,{recursive:true});
 const room=fs.mkdtempSync(path.join(output,scenario+'-'));
 const sample=path.join(room,'synthetic.mp4');
 cp.execFileSync(path.join(stage,'ffmpeg.exe'),['-v','error','-nostdin','-f','lavfi','-i','color=c=black:s=320x180:r=24:d=2',
  '-f','lavfi','-i','anullsrc=r=48000:cl=stereo:d=2','-c:v','libx264','-c:a','aac','-shortest','-n',sample],{windowsHide:true});
 console.log('Isolated fixture',room);
 const start=performance.now();
 const host=cp.spawn(path.join(stage,'IIDXStudio.exe'),[],{cwd:stage,windowsHide:true,stdio:'ignore',timeout:390000,
  env:{...process.env,IIDX_HOME:room,IIDX_FIXTURE_SCENARIO:scenario,IIDX_FIXTURE_OBS:'',IIDX_NO_UPLOAD:'',IIDX_DATA:'',IIDX_TEST:''}});
 const [code]=await once(host,'close');
 const home=path.join(room,fs.readdirSync(room).find(f=>/^fixture-[a-f0-9]{8}$/.test(f))||'');
 const err=path.join(home,'error.txt');
 if(fs.existsSync(err))throw Error(fs.readFileSync(err,'utf8'));
 assert.equal(code,0);
 const result=JSON.parse(fs.readFileSync(path.join(home,'fixture-passed.json'),'utf8'));
 const state=JSON.parse(fs.readFileSync(path.join(home,'practice.json'),'utf8'));
 const {rows,checks}=result;
 const interrupted=['silent','fail','stall'].includes(scenario),legacy=['one','recovery'].includes(scenario);
 assert.equal(result.host,'member.iidx.invalid');assert.equal(result.account,'simulated');assert.equal(result.scenario,scenario);
 assert.equal(rows.length,legacy?9:3);assert.equal(state.rows.length,rows.length);
 const expected={
  one:['item4'],recovery:Array.from({length:7},(_,i)=>'item'+(i+1)),
  secondary:['item0','item1'],silent:['item0','item1'],fail:['item0','item1'],
  blocked:['item0'],review:['item0'],after:['item0'],stall:['item0','item1']
 }[scenario];
 assert.deepEqual(Object.keys(checks).sort(),expected);
 for(const {id,phase,uploaded} of rows){
  const row=state.rows.find(r=>r.id===id);
  assert.equal(phase,row.bili?.phase||'');
  if(id==='old'){assert.equal(phase,'');assert.equal(uploaded,false);continue}
  if((legacy||interrupted)&&id==='item0'){
   assert.equal(phase,'uncertain');assert.equal(!!row.uploaded,false);
  }else if(scenario==='one'&&id!=='item4'||['blocked','after','review'].includes(scenario)&&id==='item1'){
   assert.equal(phase,'queued');assert.equal(!!row.uploaded,false);
  }else if(scenario==='blocked'||scenario==='review'){
   assert.equal(phase,scenario);assert.equal(!!row.uploaded,phase==='review');
  }else{
   assert.equal(phase,'ready');assert.equal(row.uploaded,true);
  }
  if(!expected.includes(id))continue;
  const {fileEvents,forbidden,selections,editBeforeSuccess,completed}=checks[id];
  assert.equal(forbidden,0);assert.equal(editBeforeSuccess,0);
  if(phase==='blocked'){
   assert.deepEqual(fileEvents,[]);assert.equal(selections,0);assert.equal(completed,false);
   assert.match(row.note,/未选择文件/);continue;
  }
  assert.equal(selections,1);
  assert.equal(completed,phase==='ready'||phase==='review');
  if(phase==='review')assert.match(row.note,/IIDX-11/);
  if(phase==='uncertain')assert.match(row.note,scenario==='silent'?/未读到 B 站上传任务/:scenario==='stall'?/100%.*未确认/:/上传失败/);
  assert.deepEqual(fileEvents.map(e=>e.type),['input','change']);
  for(const event of fileEvents){
   assert.equal(event.name,path.basename(row.out));assert.equal(event.size,fs.statSync(sample).size);
   assert.equal(event.trusted,true);
  }
 }
 const report={scenario,stage:path.basename(path.dirname(stage)),ms:Math.round(performance.now()-start),
  selected:Object.values(checks).reduce((n,check)=>n+check.selections,0),ready:rows.filter(r=>r.phase==='ready').length,
  uncertain:rows.filter(r=>r.phase==='uncertain').length,queued:rows.filter(r=>r.phase==='queued').length,
  blocked:rows.filter(r=>r.phase==='blocked').length,review:rows.filter(r=>r.phase==='review').length,forbidden:0};
 fs.writeFileSync(path.join(room,'verified.json'),JSON.stringify(report,null,2));
 console.log(report);
}
async function main(){
 const stage=verifyStage(), requested=process.argv.slice(3);
 for(const scenario of requested.length?requested:all)await check(stage,scenario);
}
main().catch(e=>{console.error(e);process.exitCode=1});
