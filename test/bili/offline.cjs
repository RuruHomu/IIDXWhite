'use strict';
// Usage: .\desktop\Build.ps1 -Fixture
// node test/bili/offline.cjs <that build's app directory> [--obs] [--late|--close|--pause|--off]
// This requires a fixture build: never point the host at a real login, process,
// password, OBS profile, recording directory or publishing endpoint.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {once}=require('node:events');
const {running}=require('../../recording.cjs');
const {sourceFor}=require('../media-source.cjs');
const project=path.resolve(__dirname,'../..'),obs=process.argv.includes('--obs');

function verifyStage(){
 const stage=fs.realpathSync(process.argv[2]||'.');
 const packages=fs.realpathSync(path.join(project,'desktop','packages'));
 assert.match(path.relative(packages,stage),/^build-\d{8}-\d{6}-\d{3}[\\/]app$/);
 assert.ok(fs.existsSync(path.join(stage,'mock.html')),'Need a fixture build');
 const binary=fs.readFileSync(path.join(stage,'IIDXStudio.exe'));
 for(const token of ['member.iidx.invalid','passport.iidx.invalid','fixture-passed.json','IIDX_FIXTURE_SCENARIO'])
  assert.ok(binary.includes(Buffer.from(token,'utf16le')),'Need the .invalid fixture binary');
 const engine=fs.readFileSync(path.join(stage,'assistant.cjs'),'utf8');
 assert.ok(engine.includes('const obsPort=44656;'),'Need isolated lab port');
 return stage;
}

function sample(stage){
 const file=path.join(stage,'fixture.mp4');
 if(!fs.existsSync(file)){
  const old=require('../v2/practice.json');
  const row=old.rows.find(r=>r.title==="Flash Back 90's"&&r.chart==='SPL'&&r.out);
  const video=sourceFor(row,old);
  const from=Math.floor(row.start-4),duration=Math.ceil(row.end+3-from);
  cp.execFileSync(path.join(stage,'ffmpeg.exe'),['-nostdin','-v','error','-n','-ss',String(from),
    '-i',video,'-t',String(duration),'-map','0:v:0','-map','0:a:0','-c','copy',file],{windowsHide:true});
 }
 assert.ok(fs.statSync(file).size>0);
 return file;
}

async function lab(stage,room,file){
 const {WebSocketServer}=require('ws'),{encode,decode}=require('@msgpack/msgpack');
 const marker=path.join(room,'IIDXReplay.exe');
 assert.ok(!await running(path.basename(marker)),'Another fixture is active');
 // This process only waits for six seconds. No video playback or device access.
 fs.linkSync(path.join(stage,'node.exe'),marker);
 const server=new WebSocketServer({host:'127.0.0.1',port:44656});
 await once(server,'listening'); // The app must never run if this port is in use.
 let game,exitedAt,stoppedAt,problem,active=false;
 const requests=[];
 server.on('connection',ws=>{
  const send=(op,d)=>ws.send(encode({op,d}));
  if(ws.protocol!=='obswebsocket.msgpack')return ws.close();
  ws.on('message',data=>{
   try{
    const {op,d}=decode(data);
    if(op===1)return send(2,{negotiatedRpcVersion:1});
    assert.equal(op,6);
    const {requestType,requestId}=d;requests.push(requestType);
    const reply=responseData=>send(7,{requestType,requestId,requestStatus:{result:true,code:100},responseData});
    switch(requestType){
     case 'GetVersion':return reply({obsVersion:'31.0.0-lab',obsWebSocketVersion:'5.5.0'});
     case 'GetRecordStatus':return reply({outputActive:active,outputPaused:false});
     case 'StartRecord':
      assert.ok(!active&&!game);active=true;
      game=cp.spawn(marker,['-e','setTimeout(()=>{},6000)'],{cwd:room,windowsHide:true,stdio:'ignore'});
      game.once('exit',()=>{exitedAt=performance.now()});
      return reply({});
     case 'StopRecord':
      stoppedAt=performance.now();assert.ok(active&&exitedAt,'Stop before exit');active=false;
      send(5,{eventType:'RecordStateChanged',eventIntent:64,eventData:{
        outputState:'OBS_WEBSOCKET_OUTPUT_STOPPED',outputActive:false,outputPath:file
      }});
      return reply({outputPath:file});
     default:throw Error('Unexpected request '+requestType);
    }
   }catch(e){problem=e;ws.close()}
  });
  send(0,{obsWebSocketVersion:'5.5.0',rpcVersion:1});
 });
 return {
  verify(){
   if(problem)throw problem;
   assert.equal(requests.filter(k=>k==='StartRecord').length,1);
   assert.equal(requests.filter(k=>k==='StopRecord').length,1);
   assert.ok(!active);
   const afterExitMs=Math.round(stoppedAt-exitedAt);
   assert.ok(afterExitMs>=11800&&afterExitMs<32000,'Auto-stop delay '+afterExitMs);
   return {requests,afterExitMs};
  },
  close(){
   for(const ws of server.clients)ws.terminate();
   server.close();
   if(game&&game.exitCode==null)game.kill();
   if(!game||game.exitCode!=null)fs.unlinkSync(marker);
  }
 };
}

async function main(){
 const stage=verifyStage();
 const args=process.argv.slice(3).filter(s=>s!=='--obs');
 assert.ok(args.length<=1&&args.every(s=>['--late','--close','--pause','--off'].includes(s)),'Invalid login scenario');
 const scenario=args[0]?.substring(2)||'',interrupted=['pause','close'].includes(scenario);
 assert.ok(!await running('IIDXStudio.exe'),'Close the existing test app first');
 const file=sample(stage);
 const folder=path.join(project,'.verify','auto29','finalcheck');fs.mkdirSync(folder,{recursive:true});
 const room=fs.mkdtempSync(path.join(folder,(obs?'obs-':'offline-')+(scenario?scenario+'-':'')));
 console.log('Isolated fixture',room);
 const server=obs?await lab(stage,room,file):null;
 try{
  const host=cp.spawn(path.join(stage,'IIDXStudio.exe'),[],{cwd:stage,windowsHide:true,stdio:'ignore',timeout:1080000,
   env:{...process.env,IIDX_HOME:room,IIDX_FIXTURE_SCENARIO:scenario,IIDX_FIXTURE_OBS:obs?'simulated-lab':'',IIDX_NO_UPLOAD:'',IIDX_DATA:'',IIDX_TEST:''}});
  const [code]=await once(host,'close');
  const home=path.join(room,fs.readdirSync(room).find(f=>/^fixture-[a-f0-9]{8}$/.test(f))||'');
  const err=path.join(home,'error.txt');
  if(fs.existsSync(err))throw Error(fs.readFileSync(err,'utf8'));
  assert.equal(code,0);
  const result=JSON.parse(fs.readFileSync(path.join(home,'fixture-passed.json'),'utf8'));
  assert.equal(result.host,'member.iidx.invalid');assert.equal(result.account,'simulated');
  assert.equal(result.progress.exported,1);assert.equal(result.progress.status,'done');
  if(scenario==='off')assert.equal(result.progress.delivery,undefined);
  else assert.deepEqual(result.progress.delivery,{total:1,ready:interrupted?0:1,waiting:interrupted?1:0,check:0,duplicate:0,handled:0});
  const expectedCount=interrupted||scenario==='off'?0:scenario?1:2;
  assert.equal(result.scenario,scenario);assert.equal(result.rows.length,3);
  assert.equal(result.rows.filter(r=>r.phase==='ready').length,expectedCount);
  const expectedPhase=scenario==='off'?'':scenario==='pause'?'queued':scenario==='close'?'blocked':'ready';
  assert.ok(result.rows.some(r=>r.title==="【IIDX34】Flash Back 90's SPL HC"&&r.phase===expectedPhase&&r.group==='IIDX-11'));
  assert.ok(result.rows.some(r=>r.title==='【IIDX34】12 级测试 SPH EXC'&&r.phase===(scenario?'queued':'ready')&&r.group==='IIDX-12'));
  assert.ok(result.rows.some(r=>r.title==='【IIDX34】Old SPA HC'&&r.phase===(scenario?'uncertain':'')));
  const db=JSON.parse(fs.readFileSync(path.join(home,'practice.json'),'utf8'));
  const exported=db.rows.find(r=>r.title==="Flash Back 90's");
  assert.equal(exported.lamp,1);assert.equal(exported.prev,0);assert.ok(exported.ok);
  assert.equal(path.basename(exported.out),"【IIDX34】Flash Back 90's SPL HC.mp4");
  assert.equal(fs.statSync(exported.out).size,exported.mediaBytes);
  assert.equal(Object.keys(result.checks).length,expectedCount);
  for(const row of db.rows){
   const phase=result.rows.find(r=>r.id===row.id).phase;
   assert.equal(row.bili?.phase||'',phase);
   const check=result.checks[row.id];
   if(phase!=='ready'){assert.ok(!check&&!row.uploaded);continue}
   assert.equal(row.uploaded,true);assert.equal(check.selections,1);assert.equal(check.forbidden,0);
   assert.equal(check.completed,true);assert.equal(check.editBeforeSuccess,0);
   assert.deepEqual(check.fileEvents.map(e=>e.type),['input','change']);
   for(const event of check.fileEvents){
    assert.equal(event.name,path.basename(row.out));assert.equal(event.size,fs.statSync(row.out).size);assert.equal(event.trusted,true);
   }
  }
  assert.ok(!JSON.stringify(result).includes('simulated-lab'));
  if(obs){
   assert.equal(path.resolve(result.recording.file),file);assert.equal(result.recording.exported,1);
   assert.equal(result.recording.failed,0);assert.equal(result.recording.skipped,0);
  }else assert.equal(result.recording,null);
  const check={host:result.host,scenario,stage:path.basename(path.dirname(stage)),sample:path.basename(exported.out),start:exported.start,end:exported.end,
   bytes:exported.mediaBytes,delivery:result.progress.delivery,rows:result.rows,obs:server?.verify()};
  fs.writeFileSync(path.join(room,'verified.json'),JSON.stringify(check,null,2));
  console.log(check);
 }finally{server?.close()}
}
module.exports={verifyStage};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});
