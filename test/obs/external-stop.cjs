'use strict';
const {Recording}=require('../../recording.cjs');
const {connect,log,ms,server_password}=require('./lab.cjs');
const path=require('node:path'),fs=require('node:fs');
const assert=require('node:assert/strict');
(async()=>{
 const o=await connect();
 const files=[];
 const rec=new Recording({port:44656,log,onExit(){throw Error('Unexpected callback')}});
 const active=async()=> (await o.call('GetRecordStatus')).outputActive;
 const stopTestFile=async()=>{
   const {outputPath}=await o.call('StopRecord');
   files.push(path.resolve(outputPath));await ms(1400);
 };
 try{
  assert.equal(await active(),false);
  assert.equal((await o.call('GetReplayBufferStatus')).outputActive,false);
  await rec.start({password:server_password,exe:'IIDXReplay.exe'});
  assert.ok(rec.active);
  await ms(1800);
  assert.equal(rec.view().seen,false);
  await stopTestFile();
  assert.equal(rec.active,false);
  await o.call('StartRecord');await ms(1700);
  await assert.rejects(rec.stop(),/没有可以结束/);
  assert.equal(await active(),true);
  await stopTestFile();
  assert.equal(await active(),false);
  log('PASS: OBS-side manual stop disarms the old session. New recording untouched.');
 }finally{
  await o.disconnect();
 }
 for(const f of files){
  if(path.dirname(f)!==path.join(__dirname,'capture') || !/^IIDX-\d+-\d+\.mp4$/.test(path.basename(f)))throw Error('unexpected test path');
  fs.unlinkSync(f);
 }
})().catch(e=>{console.error(e.message);process.exit(1)});