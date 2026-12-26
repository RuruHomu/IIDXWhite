'use strict';
// Launch only the dedicated offline test build. The official server is never
// contacted by this fixture; the developer harness maps an .invalid domain.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const lab=path.resolve(__dirname,'../obs');
const stage=fs.realpathSync(process.argv[2]);
assert.ok(stage.startsWith(path.resolve(__dirname,'../../desktop/packages')+path.sep));
assert.ok(fs.existsSync(path.join(stage,'mock.html')));
assert.ok(fs.readFileSync(path.join(stage,'assistant.cjs'),'utf8').includes('const obsPort=44656;'));
assert.ok(fs.readFileSync(path.join(stage,'IIDXStudio.exe')).includes(Buffer.from('member.iidx.invalid','utf16le')));
const {connect,prepare,server_password,ms}=require('../obs/lab.cjs');
const events=[];
function event(kind,extra={}){
 const v={time:new Date().toISOString(),event:kind,...extra};
 events.push(v);console.log(v.time,kind,JSON.stringify(extra));fs.writeFileSync(path.join(stage,'obs-run.json'),JSON.stringify(events,null,2));
}
async function wait(check,timeout){
 const end=Date.now()+timeout;
 do{if(await check())return;await ms(280)}while(Date.now()<end);
 throw Error('等待超时');
}
async function main(){
 const socket=await connect();
 let ownsBuffer=false,player,host,stopped;
 const request=cmd=>socket.call(cmd);
 const recording=async()=>(await request('GetRecordStatus')).outputActive;
 try{
  assert.ok(server_password&&server_password.length>=32);
  assert.ok(!await recording());assert.ok(!(await request('GetReplayBufferStatus')).outputActive);
  socket.on('RecordStateChanged',v=>{
   event(v.outputState);
   if(v.outputState==='OBS_WEBSOCKET_OUTPUT_STOPPED')stopped=Date.now();
  });
  const input=path.join(lab,'fixture-spl.mp4');
  await prepare(socket,input);
  await request('StartReplayBuffer');ownsBuffer=true;
  await wait(async()=>(await request('GetReplayBufferStatus')).outputActive,13000);
  event('OBS ready',{buffer:true,stream:false,profile:'IIDXLab'});
  host=spawn(path.join(stage,'IIDXStudio.exe'),[],{cwd:stage,windowsHide:true,stdio:'ignore',env:{...process.env,IIDX_FIXTURE_OBS:server_password}});
  const done=new Promise(r=>host.once('exit',r));
  await wait(async()=>{assert.equal(host.exitCode,null);return await recording()},42000);
  event('workbench started OBS');
  await ms(4200);
  assert.ok(await recording());
  player=spawn(path.join(lab,'IIDXReplay.exe'),['lab.cjs'],{cwd:lab,windowsHide:true,stdio:['ignore','inherit','inherit']});
  event('replay started');
  const code=await new Promise(r=>player.once('exit',r));
  const end=Date.now();
  assert.equal(code,0);assert.ok(await recording());event('replay ended');
  await wait(async()=>stopped&&!await recording(),32000);
  const delay=(stopped-end)/1000;
  assert.ok(delay>11.8&&delay<30);
  event('automatic recording stop',{delay});
  const buffer=(await request('GetReplayBufferStatus')).outputActive;
  assert.ok(buffer);assert.ok(!(await request('GetStreamStatus')).outputActive);
  await request('StopReplayBuffer');ownsBuffer=false;
  event('replay buffer preserved and lab buffer stopped');
  assert.equal(await done,0);
  const resultDir=fs.readdirSync(stage).find(v=>v.startsWith('fixture-'));
  const proof=JSON.parse(fs.readFileSync(path.join(stage,resultDir,'fixture-passed.json'),'utf8'));
  assert.equal(proof.host,'member.iidx.invalid');
  assert.equal(proof.recording.exported,1);
  assert.equal(proof.rows[0].phase,'ready');
  assert.equal(proof.rows[0].group,'IIDX-11');
  assert.equal(proof.rows[1].group,'IIDX-12');
  assert.equal(proof.rows[2].phase,'');
  event('passed',{folder:resultDir,uploadedToBilibili:0,verifiedInLocalMock:2});
 }finally{
  if(ownsBuffer&&!await recording())await request('StopReplayBuffer');
  await socket.disconnect();
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
