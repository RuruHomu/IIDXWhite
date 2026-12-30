'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const testCase=process.env.IIDX_OBS_CASE||'';
if(testCase&&!/^[a-z0-9_-]{1,32}$/i.test(testCase))throw Error('Invalid test name');
const base=testCase?path.join(__dirname,'cases',testCase):__dirname;
const isolated=process.argv.includes('--isolated');
if(isolated)assert.match(testCase,/^portable-[a-z0-9]{8,16}$/);
const lab=isolated?base:__dirname;
const {connect,ms,log,prepare,server_password}=require(path.join(lab,'lab.cjs'));
const project=path.resolve(__dirname,'../..');
fs.mkdirSync(base,{recursive:true});
if(!fs.existsSync(path.join(base,'areas.json')))fs.copyFileSync(path.join(project,'areas.json'),path.join(base,'areas.json'));
const stamp=Date.now();
const timeline=[];
function event(name,data={}){
 const row={time:new Date().toISOString(),name,...data};
 timeline.push(row);log(name,data);
 fs.writeFileSync(path.join(base,'flow-'+stamp+'.json'),JSON.stringify(timeline,null,2));
}
async function waitFor(fn,timeout,desc){
 const start=Date.now();
 while(Date.now()-start<timeout){if(await fn())return;await ms(350)}
 throw Error('timeout: '+desc);
}
async function run(){
 const o=await connect();
 const full=process.argv.includes('--full');
 const fixture=full?require('../media-source.cjs').fullRecording():path.join(lab,process.argv[2]||'fixture.mp4');
 let app,web,player,ownsRB=false,started=false,recStopped=false;
 const ws=q=>o.call(q);
 const requestState=async p=>p.evaluate(()=>api('view'));
 const rec=()=>ws('GetRecordStatus');
 o.on('RecordStateChanged',r=>{event('OBS '+r.outputState,{file:r.outputPath||''});if(r.outputState==='OBS_WEBSOCKET_OUTPUT_STOPPED')recStopped=true});
 try {
  assert.equal((await rec()).outputActive,false);
  assert.equal((await ws('GetReplayBufferStatus')).outputActive,false);
  const version=await ws('GetVersion');
  event('OBS ready',{version:version.obsVersion,websocket:version.obsWebSocketVersion,video:await ws('GetVideoSettings'),streaming:(await ws('GetStreamStatus')).outputActive});
  assert.ok(fs.existsSync(fixture));
  await prepare(o,fixture);
  if(isolated){
   const list=(await ws('GetInputList')).inputs;
   assert.equal(list.length,1);assert.equal(list[0].inputKind,'ffmpeg_source');
   const {inputSettings}=await o.call('GetInputSettings',{inputName:list[0].inputName});
   assert.equal(path.resolve(inputSettings.local_file),path.resolve(fixture));
   assert.equal((await ws('GetStreamStatus')).outputActive,false);
   assert.equal((await ws('GetVirtualCamStatus')).outputActive,false);
   assert.ok(Object.values((await ws('GetSpecialInputs'))||{}).every(x=>!x));
   event('Only local media input',{file:path.basename(fixture),count:list.length});
  }
  await ws('StartReplayBuffer');ownsRB=true;
  await waitFor(async()=> (await ws('GetReplayBufferStatus')).outputActive,10000,'buffer start');
  event('Buffer active',{seconds:(await o.call('GetProfileParameter',{parameterCategory:'AdvOut',parameterName:'RecRBTime'})).parameterValue});
  app=spawn(process.execPath,['assistant.cjs'],{cwd:project,windowsHide:true,env:{...process.env,IIDX_HEADLESS:'1',IIDX_TEST:'obs',IIDX_NO_UPLOAD:'1',IIDX_DRY_RUN:''}});
  app.stderr.on('data',b=>log('server error',b.toString()));
  const url=await new Promise((resolve,reject)=>{
   app.stdout.once('data',b=>resolve(b.toString().trim().split(/\r?\n/)[0]));
   app.once('exit',()=>reject(Error('Workbench failed to start')));
  });
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]+#practice$/.test(url));
  app.stdout.on('data',b=>event('Workbench',{log:b.toString().trim()}));
  web=await require('playwright-core').chromium.launch({channel:'msedge',headless:true});
  const p=await web.newPage({viewport:{width:1260,height:960}});
  await p.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await p.goto(url);
  await p.waitForFunction(()=>latest?.noUpload===true);
  const initial=await requestState(p);
  event('Before recording',{source:path.basename(fixture),total:initial.rows.length,exported:initial.rows.filter(r=>r.out).map(r=>r.key)});
  assert.ok(await p.isVisible('#begin'));
  assert.equal(await p.inputValue('#exe'),'spice64.exe');
  assert.equal(await p.isVisible('#publishing'),false);
  assert.equal(await p.isChecked('#auto'),false);
  await p.fill('#pw',server_password);await p.fill('#exe','IIDXReplay.exe');
  if(isolated){
   assert.equal(initial.noUpload,true);assert.equal(initial.obsPort,44656);
   await p.click('#obsCheck');
   await p.waitForFunction(()=>document.getElementById('obsFeedback').textContent.includes('已连接'),null,{timeout:15000});
   assert.equal((await rec()).outputActive,false);
   assert.equal((await requestState(p)).owner,false);
   event('Read-only OBS check confirmed');
  }
  event('Click Start',{process:'IIDXReplay.exe',upload:false});
  await p.click('#begin');
  await waitFor(async()=>{const v=await requestState(p);if(v.logs.at(-1)?.includes('未完成'))throw Error(v.logs.at(-1));return v.owner&&(await rec()).outputActive},16000,'record start');
  started=true;
  event('Recording confirmed',await rec());
  await ms(5200);
  assert.ok((await rec()).outputActive);
  const restart=process.argv.includes('--restart');
  if(restart){
    const {Recording}=require('../../recording.cjs');
    const other=new Recording({port:44656,log,onExit:()=>assert.fail('foreign recording')});
    await assert.rejects(other.start({password:server_password,exe:'IIDXReplay.exe'}),/已有录制/);
    assert.equal(other.active,false);
    assert.ok((await rec()).outputActive);
    event('Refused to take over existing recording');
    const pre=spawn(path.join(lab,'IIDXReplay.exe'),['-e','setTimeout(()=>{},4500)'],{cwd:lab,windowsHide:true});
    event('Brief first process',{pid:pre.pid});
    await new Promise(resolve=>pre.once('exit',resolve));
    event('Brief exit');
    await waitFor(async()=> (await requestState(p)).recording?.remaining!=null,6000,'begin grace period');
    await ms(1900);
    await p.screenshot({path:path.join(base,'grace-'+stamp+'.png')});
    await ms(2600);
    assert.ok((await rec()).outputActive);
    event('Still recording during grace period');
  }
  player=spawn(path.join(lab,'IIDXReplay.exe'),['lab.cjs'],{cwd:lab,windowsHide:true,stdio:['ignore','inherit','inherit']});
  event('Replay running',{pid:player.pid});
  const exit=new Promise(resolve=>player.once('exit',code=>{event('Replay exited',{code});resolve(code)}));
  await waitFor(async()=> (await requestState(p)).logs.some(s=>s.includes(restart?'游戏进程已恢复':'已检测到游戏进程')),18000,'process detected');
  await ms(2000);
  await p.screenshot({path:path.join(base,'recording-'+stamp+'.png')});
  const checkLive=async()=>{
    const live=await requestState(p),r=await rec(),stats=await ws('GetStats');
    event('During recording',{elapsed:r.outputDuration,frames:stats.outputTotalFrames,skipped:stats.outputSkippedFrames,renderSkipped:stats.renderSkippedFrames,recordActive:r.outputActive,replayBuffer:(await ws('GetReplayBufferStatus')).outputActive,streaming:(await ws('GetStreamStatus')).outputActive,processing:live.busy,rows:live.rows.length});
  };
  let checkpoint;
  if(full||isolated){
    await checkLive();
    checkpoint=setInterval(()=>checkLive().catch(e=>event('Check failed',{message:e.message})),60000);
  }
  let code;
  try{code=await exit}finally{clearInterval(checkpoint)}
  assert.equal(code,0);
  const active=await rec();event('Record status after process exit',active);
  assert.ok(active.outputActive);
  await waitFor(async()=>!(await rec()).outputActive,26000,'auto-stop after playback exit');
  if(isolated){
    const elapsed=Date.now()-Date.parse(timeline.findLast(e=>e.name==='Replay exited').time);
    assert.ok(elapsed>=11800&&elapsed<26000,'Unexpected auto-stop delay '+elapsed);
    event('Automatic stop confirmed',{afterExitMs:elapsed});
  }
  event('Recording inactive',{replayBuffer:(await ws('GetReplayBufferStatus')).outputActive});
  assert.equal((await ws('GetReplayBufferStatus')).outputActive,true);
  await waitFor(async()=>{const v=await requestState(p);return !v.owner&&!v.busy},full?1200000:720000,'automatic analysis');
  const v=await requestState(p);
  await p.evaluate(()=>refresh());await p.screenshot({path:path.join(base,'finished-'+stamp+'.png')});
  event('Processing ended',{noUpload:v.noUpload,rows:v.rows.map(r=>({title:r.title,chart:r.chart,status:r.status,out:r.out,uploaded:!!r.uploaded,warning:r.edit?.warning})),streaming:(await ws('GetStreamStatus')).outputActive});
  assert.ok(recStopped);assert.equal(v.owner,false);assert.ok(v.noUpload);
  assert.ok(v.rows.every(r=>!r.uploaded));assert.equal((await ws('GetStreamStatus')).outputActive,false);
  const recording=timeline.find(e=>e.name==='OBS OBS_WEBSOCKET_OUTPUT_STARTED').file;
  assert.ok(v.rows.some(r=>r.out&&fs.existsSync(r.out)&&path.resolve(r.f)===path.resolve(recording)),'No eligible export for this recording');
  assert.equal(path.resolve(v.lastRecording.file),path.resolve(recording));
  assert.ok(v.lastRecording.exported>0);
  assert.ok(await p.isVisible('#openRecording'));
  assert.match(await p.textContent('#recordState'),/本场处理完成/);
  if(isolated){
    const live=timeline.filter(e=>e.name==='During recording');
    assert.ok(live.length>=2&&live.every(e=>e.recordActive&&e.replayBuffer&&!e.streaming&&!e.processing&&e.rows===initial.rows.length));
    assert.ok(v.logs.some(line=>line.includes('游戏进程已恢复')));
    assert.equal(v.lastRecording.exported,1);assert.equal(v.lastRecording.failed,0);
    assert.equal(v.progress.status,'done');assert.equal(v.progress.percent,100);
    assert.equal(v.rows.length,1);
    assert.ok(!JSON.stringify(v).includes(server_password));
    assert.equal(path.basename(v.rows[0].out),"【IIDX34】Flash Back 90's SPL HC.mp4");
    // The original result reads CLEAR -> H-CLEAR, not the old aggregated "未白".
    assert.equal(v.rows[0].prev,-2);assert.equal(v.rows[0].prevKind,'CLEAR');
    assert.equal(v.rows[0].lamp,1);assert.equal(v.rows[0].lampKind,'H-CLEAR');
    const row=v.rows[0];
    assert.ok(+row.prevScore>0&&+row.score>+row.prevScore);
    const baseline=path.join(project,'test','v2','practice.json');
    if(fs.existsSync(baseline)){
      const original=JSON.parse(fs.readFileSync(baseline,'utf8')).rows.find(r=>r.title===row.title&&r.chart==='SPL'&&r.out);
      if(original)assert.deepEqual([+row.score,+row.bp,row.dj],[+original.score,+original.bp,original.dj]);
    }
    event('Portable media-only recording passed',{capture:recording,out:v.rows[0].out,edit:v.rows[0].edit});
  }
  if(path.basename(fixture)==='fixture-partial.mp4'){
    const current=v.rows.filter(r=>path.resolve(r.f)===path.resolve(recording));
    assert.equal(current.length,2);
    const incomplete=current.find(r=>r.title==='CODE -CRiMSON-');
    const whole=current.find(r=>r.title==='Cookie Bouquets');
    assert.ok(incomplete?.lamp===1&&incomplete.prev===0&&!incomplete.out&&!incomplete.ok);
    assert.notEqual(incomplete.status,'核对起止');
    assert.match(incomplete.reason,/早于游戏启动/);
    assert.match(incomplete.edit.warning,/早于游戏启动/);
    assert.ok(whole?.out&&fs.existsSync(whole.out));
    assert.equal(v.lastRecording.exported,1);
    assert.equal(v.lastRecording.skipped,1);
    assert.equal(v.lastRecording.failed,0);
    const results=JSON.parse(fs.readFileSync(path.join(base,'practice.json'),'utf8'));
    assert.equal(results.history[whole.key],1);
    assert.equal(results.produced[whole.key],true);
    assert.equal(!!results.produced[incomplete.key],false);
    event('Verified OBS waiting-screen protection',{skipped:incomplete.title,exported:whole.title});
  }
  if(full){
    const current=v.rows.filter(r=>path.resolve(r.f)===path.resolve(recording));
    const live=timeline.filter(e=>e.name==='During recording');
    assert.ok(live.length>=30&&live.every(e=>e.recordActive&&e.replayBuffer&&!e.streaming&&!e.processing&&e.rows===initial.rows.length));
    assert.equal(current.length,9);
    const eligible=require('../v3/practice.json').rows.filter(r=>r.out&&!initial.rows.some(a=>a.key===r.key&&a.out));
    assert.deepEqual(current.filter(r=>r.out).map(r=>r.key).sort(),eligible.map(r=>r.key).sort());
    event('Full session verified',{samples:live.length,results:current.length,exported:current.filter(r=>r.out).map(r=>r.title),repeated:current.filter(r=>r.status==='没有升灯').map(r=>r.title)});
  }
  assert.ok(!fs.existsSync(path.join(base,'bili-profile')));
 }finally{
  if(player&&player.exitCode===null)player.kill();
  if(started&&!recStopped&&(await rec()).outputActive){event('Safety stop of test recording');await ws('StopRecord')}
  if(ownsRB&&(await ws('GetReplayBufferStatus')).outputActive){await ws('StopReplayBuffer');event('Lab buffer cleanup')}
  if(web)await web.close();
  if(app)app.kill();
  await o.disconnect();
 }
}
run().catch(e=>{event('Failed',{message:e.message.replaceAll(server_password,'***')});process.exit(1)});
