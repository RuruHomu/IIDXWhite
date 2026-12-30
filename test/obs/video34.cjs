'use strict';
// Call only from isolated.ps1 after confirming a fresh, silent OBS profile.
// No existing scenes, devices, streams, account or user profiles are opened.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const {chromium}=require('playwright-core');
const {beforeRecord,read,activeOutput,display}=require('../../obs-video.cjs');
const name=process.env.IIDX_OBS_CASE;
assert.match(name||'',/^portable-[a-z0-9]{8,16}$/);
const lab=path.join(__dirname,'cases',name);
const {connect,ms,server_password}=require(path.join(lab,'lab.cjs'));
const project=path.resolve(__dirname,'../..');
const ffprobe=require('@ffprobe-installer/ffprobe').path;
const video={outputWidth:1280,outputHeight:720,fpsNumerator:30,fpsDenominator:1};
const full={outputWidth:1920,outputHeight:1080,fpsNumerator:60,fpsDenominator:1};
async function main(){
 const ws=await connect(),call=(q,a)=>ws.call(q,a);
 let child,web,p,owned=false;
 async function confirm(){
  assert.equal((await call('GetProfileList')).currentProfileName,'IIDXLab');
  assert.equal(path.resolve((await call('GetRecordDirectory')).recordDirectory),path.join(lab,'capture'));
  assert.deepEqual((await call('GetInputList')).inputs,[]);
  assert.ok(Object.values(await call('GetSpecialInputs')).every(x=>!x));
 }
 async function size(target){
  await confirm();
  assert.equal(await activeOutput(call),'');
  await call('SetVideoSettings',target);await ms(380);
  const v=await read(call);assert.equal(display(v),display(target));return v;
 }
 async function begin(){
  await p.fill('#pw',server_password);await p.fill('#exe','');await p.click('#begin');
 }
 async function recording(target){
  await p.waitForFunction(()=>latest?.owner&&!latest?.busy,null,{timeout:15000});owned=true;
  assert.equal((await call('GetRecordStatus')).outputActive,true);
  assert.equal(display(await read(call)),display(target));
  await ms(1600);await p.click('#end');
  await p.waitForFunction(()=>!latest?.owner&&!latest?.busy&&latest?.lastRecording?.file,null,{timeout:30000});owned=false;
  const last=await p.evaluate(()=>latest.lastRecording);
  assert.equal(last.error,undefined);assert.ok(!last.warning,last.warning);
  assert.equal(path.dirname(path.resolve(last.file)),path.join(lab,'capture'));
  const info=JSON.parse(execFileSync(ffprobe,['-v','error','-select_streams','v:0','-show_entries','stream=width,height,r_frame_rate,avg_frame_rate','-of','json',last.file],{encoding:'utf8',windowsHide:true})).streams[0];
  assert.equal(info.width,target.outputWidth);assert.equal(info.height,target.outputHeight);
  const [n,d]=info.r_frame_rate.split('/').map(Number);
  assert.equal(n/d,target.fpsNumerator/target.fpsDenominator);
  console.log('Recording and FFprobe confirmed',JSON.stringify(info));
 }
 async function endApp(){
  if(p)await p.close().catch(()=>{});p=null;
  if(child&&child.exitCode===null&&child.signalCode===null){
   const exit=once(child,'exit');child.kill();await exit;
  }
 }
 async function launch(){
  const app=child=spawn(process.execPath,['assistant.cjs'],{cwd:project,windowsHide:true,
   env:{...process.env,IIDX_TEST:'obs',IIDX_NO_UPLOAD:'1',IIDX_HEADLESS:'1',IIDX_DESKTOP:'',IIDX_DRY_RUN:''}});
  app.stderr.on('data',d=>console.error(String(d).replaceAll(server_password,'***')));
  const url=await new Promise((resolve,reject)=>{
   app.stdout.once('data',d=>resolve(d.toString().trim()));
   app.once('exit',()=>reject(Error('Workbench quit')));
  });
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]+#practice$/);
  p=await web.newPage({viewport:{width:1152,height:840}});
  p.setDefaultTimeout(14000);
  p.on('pageerror',err=>console.error(err.message));
  await p.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await p.goto(url);await p.waitForFunction(()=>latest?.noUpload===true);
  assert.equal(await p.isVisible('#obsDialog'),false);
 }
 try{
  await confirm();
  fs.copyFileSync(path.join(project,'areas.json'),path.join(lab,'areas.json'),fs.constants.COPYFILE_EXCL);
  const base=await read(call);
  console.log('Before',display(base),JSON.stringify(base.scaling));
  const protectedKeys=[['AdvOut','RecFilePath'],['AdvOut','RecTracks'],['AdvOut','RecEncoder'],['AdvOut','Track1Bitrate'],['AdvOut','RecRescaleRes'],['Audio','SampleRate']];
  const parameters=()=>Promise.all(protectedKeys.map(([parameterCategory,parameterName])=>call('GetProfileParameter',{parameterCategory,parameterName})));
  const fixed=await parameters();
  const shown=await size(video);
  web=await chromium.launch({channel:'msedge',headless:true});
  await launch();
  await p.fill('#pw',server_password);
  await p.click('#obsCheck');await p.waitForFunction(()=>document.getElementById('obsFeedback').textContent.includes('已连接'));
  assert.equal(await p.isVisible('#obsDialog'),false);
  assert.equal((await read(call)).signature,shown.signature);
  await begin();await p.waitForSelector('#obsDialog[open]');
  assert.match(await p.innerText('#obsCurrent'),/1280 × 720、30 FPS/);
  assert.ok(await p.isVisible('#obsAdjust'),await p.innerText('#obsDialog'));
  await p.screenshot({path:path.join(lab,'prompt.png')});
  await p.keyboard.press('Escape');await p.waitForFunction(()=>!latest.busy&&!latest.owner&&!latest.obsPrompt);
  assert.equal((await call('GetRecordStatus')).outputActive,false);
  assert.equal((await read(call)).signature,shown.signature);
  console.log('Launch, probe and dismiss left settings untouched');
  await begin();await p.click('#obsKeep');await recording(video);
  assert.equal((await read(call)).signature,shown.signature);
  await endApp();await launch();
  await begin();await recording(video);
  console.log('Keep was remembered after restarting the assistant');
  const frac={...video,fpsNumerator:60000,fpsDenominator:1001};
  await size(frac);
  await begin();await p.waitForSelector('#obsDialog[open]');
  assert.match(await p.innerText('#obsCurrent'),/59\.94 FPS/);
  await p.click('#obsAdjust');await recording(full);
  const v=await read(call);
  assert.equal(v.baseWidth,base.baseWidth);assert.equal(v.baseHeight,base.baseHeight);
  assert.deepEqual(await parameters(),fixed);
  const data=fs.readFileSync(path.join(lab,'practice.json'),'utf8');
  assert.ok(!data.includes(server_password));assert.deepEqual(JSON.parse(data).obsBackup.original,frac);
  await begin();await recording(full);
  console.log('Changed profile video parameters triggered a new prompt; 1080p60 and protected options confirmed');
 }finally{
  if(owned&&(await call('GetRecordStatus')).outputActive){await confirm();await call('StopRecord');await ms(1600)}
  await endApp();await web?.close();await ws.disconnect();
 }
}
main().catch(e=>{console.error(e.stack.replaceAll(server_password,'***'));process.exitCode=1});
