'use strict';
const {ExitMonitor,Recording,running,waitForFile,checkWaitingScreen}=require('../recording.cjs');
const assert=require('node:assert/strict'),test=require('node:test');
const fs=require('node:fs'),path=require('node:path');
const {EventEmitter}=require('node:events');
function mockOBS(){
 const socket=Object.assign(new EventEmitter(),{
  calls:[],active:false,
  async connect(url){this.url=url;if(this.connectError)throw this.connectError},
  async disconnect(){this.disconnects=(this.disconnects||0)+1;this.emit('ConnectionClosed')},
  async call(name){
   this.calls.push(name);
   if(this.pending===name)return new Promise(()=>{});
   if(name==='GetVersion')return {obsVersion:'32.0.0'};
   if(name==='GetRecordStatus')return {outputActive:this.active};
   if(name==='StartRecord'){this.active=true;return {}}
   if(name==='StopRecord'){
    this.active=false;
    setTimeout(()=>this.emit('RecordStateChanged',{outputState:'OBS_WEBSOCKET_OUTPUT_STOPPED',outputPath:'D:/session.mp4'}),10);
    return {};
   }
   assert.fail(name);
  }
 });
 const logs=[];
 const rec=new Recording({port:44656,log:s=>logs.push(s),onExit:()=>assert.fail('unexpected exit'),createSocket:()=>socket,timeout:200});
 return {rec,socket,logs};
}
test('Do not stop while waiting for the first game, even for a long time',()=>{
 const watch=new ExitMonitor();
 for(const t of [0,2000,15000,900000])assert.equal(watch.observe(false,t),'waiting');
 assert.equal(watch.observe(true,900500),'seen');
 assert.equal(watch.observe(true,904000),'running');
});
test('A restart resets the grace period. Exactly 12 seconds of absence arms stop.',()=>{
 const w=new ExitMonitor();
 assert.equal(w.observe(true,0),'seen');
 assert.equal(w.observe(false,1000),'missing');
 assert.equal(w.observe(false,12999),'confirming');
 assert.equal(w.observe(true,13000),'returned');
 assert.equal(w.observe(false,20000),'missing');
 assert.equal(w.observe(false,31999),'confirming');
 assert.equal(w.observe(false,32000),'exit');
});
test('Manual stop cannot touch an unowned recording',async()=>{
 const rec=new Recording({port:44656,log:()=>{},onExit:()=>{}});
 assert.equal(rec.view(),null);
 await assert.rejects(rec.stop(),/没有可以结束/);
 await assert.rejects(rec.start({exe:'D:/spice64.exe'}),/只填进程名/);
 assert.equal(rec.active,false);
});
test('Process query uses a complete executable name',async()=>{
 assert.equal(await running('node.exe'),true);
 assert.equal(await running('ode.exe'),false);
 assert.equal(await running('IIDXMissingLab234599.exe'),false);
});
test('A temporarily unreadable recording is retried before analysis',async()=>{
 let attempts=0;
 const fakeInfo=async()=>{if(++attempts<2)throw Error('muxer pending');return 135};
 await waitForFile(path.resolve(__dirname,'recording.test.cjs'),fakeInfo);
 assert.equal(attempts,2);
});
test('A pending OBS call times out and releases the session without retrying StopRecord',async()=>{
 const {rec,socket}=mockOBS();
 await rec.start({});
 socket.pending='StopRecord';
 await assert.rejects(rec.stop(),/响应超时/);
 assert.equal(rec.active,false);
 await assert.rejects(rec.stop(),/没有可以结束/);
 assert.equal(socket.calls.filter(x=>x==='StopRecord').length,1);
});
test('A lost WebSocket wakes the outstanding stop check and releases the watcher',async()=>{
 const {rec,socket,logs}=mockOBS();
 await rec.start({});
 socket.pending='GetRecordStatus';
 const stop=rec.stop();
 socket.emit('ConnectionClosed');
 await assert.rejects(stop,/连接已断开/);
 assert.equal(rec.active,false);
 assert.ok(logs.some(x=>x.includes('已停止监测')));
 assert.ok(!socket.calls.includes('StopRecord'));
});
test('A stop event during status check cannot stop a new recording',async()=>{
 const {rec,socket}=mockOBS();
 await rec.start({});
 const stop=rec.stop();
 socket.emit('RecordStateChanged',{outputState:'OBS_WEBSOCKET_OUTPUT_STOPPED'});
 socket.emit('RecordStateChanged',{outputState:'OBS_WEBSOCKET_OUTPUT_STARTED'});
 await assert.rejects(stop,/原录制已结束/);
 assert.equal(rec.active,false);
 assert.ok(!socket.calls.includes('StopRecord'));
});
test('A second stop cannot race, and the final OBS event supplies the saved file',async()=>{
 const {rec,socket}=mockOBS();
 await rec.start({});
 assert.equal(rec.view().manual,true);
 const stop=rec.stop();
 await assert.rejects(rec.stop(),/没有可以结束/);
 assert.equal(await stop,'D:/session.mp4');
 assert.equal(rec.active,false);
 assert.deepEqual(socket.calls,['GetRecordStatus','StartRecord','GetRecordStatus','GetRecordStatus','StopRecord']);
});
test('A file that grows during the duration probe is checked again',async()=>{
 const file=path.join(__dirname,'obs','writing-'+process.pid+'.tmp');
 fs.writeFileSync(file,'start',{flag:'wx'});
 let tries=0;
 try{
  await waitForFile(file,async()=>{if(++tries===1)fs.appendFileSync(file,'flush');return 180});
  assert.equal(tries,2);
 }finally{fs.unlinkSync(file)}
});
test('OBS pre-launch black cannot be counted as the start of a partial song',()=>{
 const row={ok:true,start:.8,end:44.8,edit:{blackStart:0,warning:''}};
 const missing=structuredClone(row);
 checkWaitingScreen(missing,4.2);
 assert.equal(missing.ok,false);
 assert.match(missing.edit.warning,/早于游戏启动/);
 assert.equal(missing.start,row.start);
 assert.equal(missing.end,row.end);
 for(const [wait,start,black] of [[0,.8,0],[.6,.8,0],[4.2,7,372],[4.2,.8,1]]){
  const valid={...row,start,edit:{...row.edit,blackStart:black}};
  checkWaitingScreen(valid,wait);
  assert.equal(valid.ok,true);
  assert.equal(valid.edit.warning,'');
 }
});

test('U8 connection check is read-only, disconnects and never takes over a recording',async()=>{
 for(const active of [true,false]){
   const {rec,socket,logs}=mockOBS();
   socket.active=active;
   const secret='local-probe-only';
   assert.deepEqual(await rec.check({password:secret}),{ok:true,version:'32.0.0',active});
   assert.equal(socket.url,'ws://127.0.0.1:44656');
   assert.deepEqual(socket.calls,['GetVersion','GetRecordStatus']);
   assert.equal(socket.disconnects,1);
   assert.equal(socket.active,active);
   assert.equal(socket.listenerCount('ConnectionClosed'),0);
   assert.equal(rec.active,false);
   assert.equal(rec.session,null);
   assert.ok(!JSON.stringify(logs).includes(secret));
   if(active){
     await assert.rejects(rec.start({}),/已有录制/);
     assert.equal(socket.active,true);
     assert.deepEqual(socket.calls,['GetVersion','GetRecordStatus','GetRecordStatus']);
   }
 }
});
test('U8 password, refusal and timeout each yield localised guidance without leaking a secret',async()=>{
 for(const [error,pattern] of [
    [Object.assign(Error('bad authentication'),{code:4009}),/密码.*工具.*显示连接信息/],
    [Error('ECONNREFUSED'),/工具.*WebSocket.*44656/],
    [null,/工具.*WebSocket.*44656/]
 ]){
    const {rec,socket,logs}=mockOBS();
    const secret='sample-for-error-only';
    if(error)socket.connectError=error;else socket.pending='GetVersion';
    await assert.rejects(rec.check({password:secret}),err=>pattern.test(err.message)&&!err.message.includes(secret));
    assert.equal(socket.disconnects,1);
    assert.equal(rec.session,null);
    assert.ok(socket.calls.every(name=>name==='GetVersion'));
    assert.ok(!JSON.stringify(logs).includes(secret));
 }
});
test('U8 connection check during an owned recording is rejected without disrupting the session',async()=>{
 const {rec,socket}=mockOBS();
 await rec.start({});
 const before=[...socket.calls];
 await assert.rejects(rec.check({}),/正在录制/);
 assert.deepEqual(socket.calls,before);
 assert.equal(rec.active,true);
 assert.equal(socket.active,true);
 assert.equal(await rec.stop(),'D:/session.mp4');
});
