'use strict';
const {OBSWebSocket}=require('obs-websocket-js');
const {rejected}=require('./obs-credential.cjs');
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const task=promisify(execFile);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// In obs-websocket-js a disconnect may discard a pending request's listener
// without settling the promise. Never leave the whole workbench busy forever.
async function bounded(ws,operation,timeout){
 let timer,closed;
 const guard=new Promise((_,reject)=>{
  timer=setTimeout(()=>reject(Error('OBS 响应超时，请在 OBS 中检查录制状态')),timeout);
  closed=e=>reject(e?.code===4009?e:Error('OBS 连接已断开，请在 OBS 中检查录制状态'));
  ws.once('ConnectionClosed',closed);
 });
 try{return await Promise.race([operation,guard])}
 finally{clearTimeout(timer);ws.off('ConnectionClosed',closed)}
}

async function running(exe){
 const {stdout}=await task('tasklist.exe',['/FI','IMAGENAME eq '+exe,'/FO','CSV','/NH'],
  {windowsHide:true,timeout:4500});
 return stdout.split(/\r?\n/).some(line=>line.toLowerCase().startsWith('"'+exe.toLowerCase()+'",'));
}

// The timer starts only after a previously observed process disappears.
// Missing samples during a failed OS query must not count as a game exit.
class ExitMonitor{
 constructor(graceMs=12000){this.graceMs=graceMs;this.seen=false;this.absent=null}
 observe(present,now){
  if(present){
   const event=!this.seen?'seen':this.absent!=null?'returned':'running';
   this.absent=null;this.seen=true;return event;
  }
  if(!this.seen)return 'waiting';
  if(this.absent==null){this.absent=now;return 'missing'}
  return now-this.absent>=this.graceMs?'exit':'confirming';
 }
}

// Only the session whose StartRecord succeeded is permitted to call StopRecord.
// OBS replay buffer and streaming are independent; this class never starts or stops them.
class Recording{
 constructor({port,log,onExit,onInterrupted,createSocket=()=>new OBSWebSocket(),timeout=10000}){
  Object.assign(this,{port,log,onExit,onInterrupted,createSocket,timeout});this.session=null;
 }
 call(s,name,args){
  if(s.released)throw Error('OBS 连接已断开，请检查 OBS 输出设置');
  return bounded(s.ws,s.ws.call(name,args),this.timeout)
 }
 async connect(ws,password,onConnected){
  // obs-websocket-js omits authentication from connect()'s result. Only
  // Hello with a challenge followed by Identified verifies a supplied secret.
  let challenge=false;
  const hello=({authentication:a}={})=>{challenge=!!(a?.challenge&&a?.salt)};
  ws.once('Hello',hello);
  try{
   await bounded(ws,ws.connect('ws://127.0.0.1:'+this.port,password||undefined),this.timeout);
  }catch(e){
   // Never forward raw handshake/close text from a server on the wrong port.
   if(e?.code===4009)throw Object.assign(Error(rejected),{code:4009});
   throw Error('OBS 连接已断开');
  }finally{ws.off('Hello',hello)}
  await onConnected?.(!!password&&challenge);
 }
 connectionError(err){
  if(err.code===4009)
   return Object.assign(Error(rejected+'请在「工具 → WebSocket 服务器设置 → 显示连接信息」复制服务器密码。'),{code:4009});
  if(/ECONNREFUSED|connect failed|closed before|OBS 连接已断开|timeout|响应超时/i.test(err.message))
   return Error('连接不到本机 OBS。请打开 OBS，在顶部「工具 → WebSocket 服务器设置」开启服务器，确认端口为 '+this.port+' 后应用。');
  return err;
 }
 async explain(err){
  const translated=this.connectionError(err);
  if(this.port!==4455||!/^连接不到本机 OBS/.test(translated.message))return translated;
  try{
   const active=await running('obs64.exe');
   const status=active?'已检测到 OBS 正在运行，但本机 WebSocket 端口没有响应。':'未检测到正在运行的 OBS，请先启动它。若尚未安装，请点「下载 OBS」。';
   return Error(status+'在 OBS 顶部「工具 → WebSocket 服务器设置」开启服务器，确认端口为 '+this.port+' 后点「应用」。');
  }catch{return translated}
 }
 // A probe has no ownership of recording or replay buffer state.
 async check({password,onConnected}={}){
  if(this.session)throw Error('当前正在录制或连接 OBS');
  const ws=this.createSocket();
  try{
   await this.connect(ws,password,onConnected);
   const v=await this.call({ws},'GetVersion');
   const r=await this.call({ws},'GetRecordStatus');
   return {ok:true,version:v.obsVersion||'',active:!!r.outputActive};
  }catch(err){throw await this.explain(err)}
  finally{await ws.disconnect().catch(()=>{})}
 }
 get active(){return !!this.session?.owns}
 get waitedForGame(){
  const s=this.session;
  return s?.monitor.seen?s.waitingThrough||0:0;
 }
 view(){
  const s=this.session;if(!s?.owns)return null;
  return {exe:s.exe,seen:s.monitor.seen,manual:!s.timer,elapsed:Math.floor((performance.now()-s.started)/1000),
   ...(s.split?{split:true}:{}),
   remaining:s.monitor.absent==null?null:Math.max(0,Math.ceil((s.monitor.graceMs-performance.now()+s.monitor.absent)/1000))};
 }
 release(s){
  if(s.released)return;
  s.released=true;
  if(this.session===s)this.session=null;
  s.owns=false;clearInterval(s.timer);s.timer=null;
  s.ws.disconnect().catch(()=>{});
 }
 async start({password,onConnected,exe,beforeRecord}){
  if(this.session)throw Error('已有 OBS 会话');
  exe=String(exe||'').trim();
  if(exe&&!/^[\w .()-]+\.exe$/i.test(exe))throw Error('只填进程名，例如 spice64.exe，留空时手动结束');
  const ws=this.createSocket();
  const s=this.session={ws,exe,monitor:new ExitMonitor(),owns:false,stopping:false};
  ws.on('ConnectionClosed',()=>{
   if(this.session!==s)return;
   if(s.owns){
    const error='OBS 连接已断开，已停止监测。请在 OBS 核对录制状态，必要时手动停止后离线导入。';
    this.log(error);this.onInterrupted?.({error});
   }
   this.release(s);
  });
  // A file-change event only names the *next* part. StopRecord may then
  // return the last part twice, which is not proof we have the whole session.
  ws.on('RecordFileChanged',()=>{
   if(this.session!==s||!s.startSent||s.released||s.split)return;
   s.split=true;
   this.log('检测到 OBS 录制分段。本场保留所有原片，请停录后按顺序离线导入全部分段。');
  });
  ws.on('RecordStateChanged',e=>{
   if(this.session!==s||!s.startSent)return;
   const beginning=['OBS_WEBSOCKET_OUTPUT_STARTING','OBS_WEBSOCKET_OUTPUT_STARTED'].includes(e.outputState);
   if(s.stopSent){
    if(beginning)s.ambiguous=true;
    if(e.outputState==='OBS_WEBSOCKET_OUTPUT_STOPPED'){
     if(s.stopped)s.ambiguous=true;
     else s.stopped={outputPath:e.outputPath};
    }
    return;
   }
   // An OBS event can overtake the StartRecord reply. Once an unmatched
   // stop arrives, GetRecordStatus could refer to somebody else's capture.
   if(e.outputState==='OBS_WEBSOCKET_OUTPUT_STOPPED'||beginning&&s.seenStart){
    this.release(s);
    const error='录制已在 OBS 端结束，已解除进程监测。可离线导入原录像。';
    this.log(error+' '+(e.outputPath||''));this.onInterrupted?.(s.split?{
     split:true,error:'OBS 已分段并停止录制，请按顺序离线选择所有分段。',file:e.outputPath
    }:{error,file:e.outputPath});
   }else if(e.outputState==='OBS_WEBSOCKET_OUTPUT_STARTED')s.seenStart=true;
  });
  try{
   await this.connect(ws,password,onConnected);
   if((await this.call(s,'GetRecordStatus')).outputActive)throw Error('OBS 已有录制，本程序不会停止它。请结束后离线导入。');
   if(this.session!==s)throw Error('OBS 连接已断开');
   if(beforeRecord){
    const call=(name,args)=>this.call(s,name,args);
    const options=await beforeRecord(call,s.ws);
    if(!options){this.release(s);this.log('取消本次开练，未开始录制。');return false}
    if(this.session!==s)throw Error('OBS 连接已断开');
    if((await call('GetRecordStatus')).outputActive)throw Error('OBS 已有录制，本程序不会停止它。');
    if(options.name&&(await call('GetProfileList')).currentProfileName!==options.name)throw Error('OBS 配置已变化，未开始录制。');
    s.video=options;
   }
   s.startSent=true;s.startedAt=Date.now();
   await this.call(s,'StartRecord');
   if(this.session!==s)throw Error('OBS 连接丢失，请检查录制状态');
   s.owns=true;s.started=performance.now();
   for(let i=0;i<30;i++){
    if(this.session!==s)throw Error('录制意外结束');
    if((await this.call(s,'GetRecordStatus')).outputActive)break;
    if(i===29)throw Error('OBS 未确认录制启动，请检查输出路径和编码器');
    await sleep(150);
   }
   if(this.session!==s)throw Error('录制意外结束');
   this.log('OBS 已开始整场录制，保留原有回放缓存设置');
   if(!exe){this.log('进程名为空，打完请点击结束并处理');return}
   this.log('等待游戏启动 · '+exe);
   s.timer=setInterval(()=>this.poll(s),2000);
   void this.poll(s);
  }catch(e){
   this.release(s);
   throw s.started||/^OBS 调整未完成/.test(e.message)?e:await this.explain(e);
  }
 }
 async poll(s){
  if(this.session!==s||s.busy||s.stopping||!s.owns)return;
  s.busy=true;
  try{
   const sampledAt=performance.now();
   const present=await running(s.exe);
   if(this.session!==s||s.stopping)return;
   s.failures=0;
   switch(s.monitor.observe(present,performance.now())){
    case 'waiting':s.waitingThrough=(sampledAt-s.started)/1000;break;
    case 'seen':this.log('已检测到游戏进程 · '+s.exe);break;
    case 'missing':this.log('进程已退出，连续 12 秒未恢复后自动停录');break;
    case 'returned':this.log('游戏进程已恢复，继续录制');break;
    case 'exit':this.onExit();break;
   }
  }catch(e){
   if(this.session!==s)return;
   s.monitor.absent=null;
   s.failures=(s.failures||0)+1;
   if(s.failures>=3){
    clearInterval(s.timer);s.timer=null;
    this.log('进程查询失败，录制继续，请打完后手动结束 · '+e.message);
   }
  }finally{s.busy=false}
 }
 async stop(){
  const s=this.session;
  if(!s?.owns||s.stopping)throw Error('本工具当前没有可以结束的录制');
  s.stopping=true;
  clearInterval(s.timer);s.timer=null;
  try{
   const state=await this.call(s,'GetRecordStatus');
   if(!state.outputActive||!s.owns||this.session!==s)throw Error('原录制已结束，请手动导入录像');
   s.stopSent=true;
   const reply=await this.call(s,'StopRecord');
   // The path usually arrives before OBS finishes flushing the muxer.
   // waitForFile also checks for a stable, readable file on disk.
   for(let i=0;!s.stopped&&s.owns&&i<30;i++)await sleep(100);
   const outputPath=s.stopped?.outputPath||reply.outputPath;
   // An event-only or reply-only path can be edited, never recycled.
   // Disagreement, an interleaved start or an extra stop also blocks upload.
   const both=!!(s.stopped?.outputPath&&reply.outputPath);
   if(s.ambiguous||both&&path.normalize(s.stopped.outputPath).toLowerCase()!==path.normalize(reply.outputPath).toLowerCase()){
    s.sourceConfirmed=false;
    throw Error('OBS 返回的录制信息存在冲突，已保留原录像。请核对后离线导入');
   }
   s.sourceConfirmed=!!(s.owns&&both&&!s.split);
   if(!outputPath)throw Error('OBS 未返回文件路径，请在 OBS 录制目录核对');
   return outputPath;
  }catch(e){
   if(this.session===s)this.log('自动停录未成功，请核对 OBS 的录制状态，必要时手动结束');
   throw e;
  }finally{this.release(s)}
 }
}

// A blank OBS scene before the game exists is not a song-loading screen.
// Keep the candidate's edit points for review. Offline imports and recordings
// begun with the game already running have no such evidence and stay unchanged.
function checkWaitingScreen(row,waitedForGame){
 if(row.edit?.blackStart===0&&row.start<waitedForGame){
  row.ok=false;
  row.edit.warning=['开头黑屏早于游戏启动，请核对首曲是否录全',row.edit.warning].filter(Boolean).join('，');
 }
}

async function waitForFile(file,info){
 let previous=0,lastError='';
 for(let i=0;i<40;i++){
  try{
   const {size,mtimeMs}=fs.statSync(file);
   if(size>0&&previous===size&&await info(file)>0){
    const after=fs.statSync(file);
    if(after.size===size&&after.mtimeMs===mtimeMs)return;
   }
   previous=size;
  }catch(e){lastError=e.message;previous=0}
  await sleep(500);
 }
 throw Error('OBS 文件尚未写完或不可读，请稍后离线导入 '+file+' '+lastError);
}
module.exports={Recording,ExitMonitor,waitForFile,running,checkWaitingScreen};
