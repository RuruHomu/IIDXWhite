'use strict';
// Manual on Windows: set IIDX_QA14_OBS=1 then node --test test/qa14-obs.test.cjs.
// No OBS instance or user configuration is opened. The actual desktop backend
// receives requests on stdin. Its only permitted network peer is our fake OBS.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const qa=path.join(root,'.verify','qa14b4');
const source=path.resolve(process.env.IIDX_QA14_SOURCE||root);
const appFile=path.join(source,'assistant.cjs');

if(process.env.QA14_CHILD==='obs'){
 const port=Number(process.env.QA14_PORT);
 assert.ok(port>1024&&port!==4455&&port!==44656);
 assert.equal(process.env.IIDX_DESKTOP,'1');
 assert.equal(process.env.IIDX_NO_UPLOAD,'1');
 assert.equal(path.dirname(fs.realpathSync(process.env.IIDX_DATA)),fs.realpathSync(qa));
 const net=require('node:net'),connect=net.Socket.prototype.connect;
 net.Socket.prototype.connect=function(...args){
  const o=Array.isArray(args[0])?args[0][0]:args[0];
  assert.equal(o.host,'127.0.0.1','only loopback is permitted');
  assert.equal(+o.port,port,'only the test peer is permitted');
  return connect.apply(this,args);
 };
 const mod=require(path.join(source,'recording.cjs'));
 mod.Recording=class extends mod.Recording {
  constructor(opts){super({...opts,port,timeout:1400})}
 };
 return;
}

if(process.env.IIDX_QA14_OBS!=='1')return;
const {test}=require('node:test'),cp=require('node:child_process');
const {once}=require('node:events'),{createInterface}=require('node:readline');
const {setTimeout:pause}=require('node:timers/promises');
const {WebSocketServer}=require('ws');
const {encode,decode}=require('@msgpack/msgpack');
const crypto=require('node:crypto');
const digest=s=>crypto.createHash('sha256').update(s).digest('base64');
const unique=()=>crypto.randomBytes(19).toString('hex');
const secrets=['中文 ! '+unique()+' ',unique(),unique()];
const authError=/OBS 密码已变更或填写有误，请重新填写/;
const noSecret=(raw,where)=>{
 const buf=Buffer.from(raw);
 for(const value of secrets){
  for(const enc of ['utf8','utf16le'])assert.equal(buf.includes(Buffer.from(value.trim(),enc)),false,'credential in '+where);
 }
};
const old=process.env.IIDX_QA14_BASELINE==='1';

async function fakeOBS(video){
 const web=new WebSocketServer({host:'127.0.0.1',port:0});
 await once(web,'listening');
 const state={port:web.address().port,password:secrets[0],mode:'normal',starts:0,stops:0,active:false,probes:[],issues:[]};
 assert.ok(state.port!==4455&&state.port!==44656);
 state.close=async()=>{
  if(state.closed)return;
  for(const s of web.clients)s.terminate();
  await new Promise(resolve=>web.close(resolve));
  state.closed=true;
 };
 web.on('connection',ws=>{
  const salt=unique(),challenge=unique(),challengeRequired=state.mode!=='noauth';
  const send=(op,d)=>ws.send(encode({op,d}));
  if(state.mode==='timeout')return;
  if(state.mode==='drop'){ws.close(1011,'network unavailable');return}
  send(0,{rpcVersion:1,obsWebSocketVersion:'5.2.0',...(challengeRequired&&{authentication:{salt,challenge}})});
  let ready=false;
  ws.on('message',message=>{
   const {op,d}=decode(message);
   if(op===1){
    const accepted=!challengeRequired||d.authentication===digest(digest(state.password+salt)+challenge);
    state.probes.push({supplied:!!d.authentication,accepted,challengeRequired});
    if(!accepted)return ws.close(4009,'Authentication failed.');
    ready=true;send(2,{negotiatedRpcVersion:1});return;
   }
   if(op!==6||!ready){state.issues.push('invalid RPC');return ws.close(1002)}
   const {requestId,requestType}=d;
   let responseData={};
   switch(requestType){
    case 'GetVersion':responseData={obsVersion:'31.0.0'};break;
    case 'GetRecordStatus':responseData={outputActive:state.active};break;
    case 'GetProfileList':responseData={currentProfileName:'QA14'};break;
    case 'GetVideoSettings':responseData={baseWidth:1920,baseHeight:1080,outputWidth:1920,outputHeight:1080,fpsNumerator:state.mode==='prompt'?30:60,fpsDenominator:1};break;
    case 'GetStreamStatus':case 'GetReplayBufferStatus':case 'GetVirtualCamStatus':responseData={outputActive:false};break;
    case 'GetOutputList':responseData={outputs:[]};break;
    case 'GetProfileParameter':responseData={parameterValue:'Simple'};break;
    case 'StartRecord':state.active=true;state.starts++;break;
    case 'StopRecord':{
     state.active=false;state.stops++;
     responseData={outputPath:video};
     send(5,{eventType:'RecordStateChanged',eventIntent:64,eventData:{outputState:'OBS_WEBSOCKET_OUTPUT_STOPPED',...responseData}});
     break;
    }
    default:state.issues.push(requestType);return ws.close(1002);
   }
   send(7,{requestType,requestId,requestStatus:{result:true,code:100},responseData});
  });
 });
 return state;
}

async function lab(t){
 fs.mkdirSync(qa,{recursive:true});
 const dir=fs.mkdtempSync(path.join(qa,'obs-'));
 const video=path.join(dir,'capture.mp4');
 const cred=path.join(dir,'obs-password.dpapi');
 cp.execFileSync(path.join(root,'ffmpeg.exe'),['-nostdin','-v','error','-n','-f','lavfi','-i','color=black:s=640x360:r=12:d=1','-threads','1',video],{windowsHide:true});
 const obs=await fakeOBS(video);
 let child,closed,serial=0,errors='',raw='',pending=new Map();
 const stop=async()=>{
  if(!child)return;
  if(child.exitCode===null&&child.signalCode===null){
   child.stdin.end();
   const timer=setTimeout(()=>child.kill(),3000);
   try{await closed}finally{clearTimeout(timer)}
  }
  child=null;
 };
 const check=()=>{
  noSecret(raw,'desktop replies');noSecret(errors,'diagnostics');
  for(const rel of fs.readdirSync(dir,{recursive:true})){
   const f=path.join(dir,rel);
   if(fs.lstatSync(f).isFile())noSecret(fs.readFileSync(f),'isolated files');
  }
  assert.deepEqual(obs.issues,[]);
 };
 t.after(async()=>{
  await stop();await obs.close();
  try{check()}finally{
   assert.equal(path.dirname(fs.realpathSync(dir)),fs.realpathSync(qa));
   assert.match(path.basename(dir),/^obs-[\w-]+$/);
   fs.rmSync(dir,{recursive:true,force:false,maxRetries:2});
  }
 });
 async function boot(){
  await stop();
  const env={...process.env};
  for(const k of Object.keys(env))if(/^(IIDX_|NODE_OPTIONS$|DEBUG$|QA14_)/i.test(k))delete env[k];
  Object.assign(env,{IIDX_DESKTOP:'1',IIDX_DATA:dir,IIDX_NO_UPLOAD:'1',IIDX_HEADLESS:'1',
   QA14_CHILD:'obs',QA14_PORT:String(obs.port),IIDX_QA14_SOURCE:source,NODE_PATH:path.join(root,'node_modules')});
  const runtime=fs.existsSync(path.join(source,'node.exe'))?path.join(source,'node.exe'):process.execPath;
  child=cp.spawn(runtime,['-r',__filename,appFile],{cwd:dir,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  closed=once(child,'close');
  child.stderr.on('data',b=>{errors+=b});
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
  await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('desktop startup timeout')),12000);
   child.once('close',code=>{
    clearTimeout(timeout);
    for(const done of pending.values())done({error:'desktop exited'});
    pending.clear();
    noSecret(errors,'stderr');
    reject(Error('desktop exit '+code+' '+errors.slice(-600)));
   });
   lines.on('line',s=>{
    raw+=s;
    if(!s.startsWith('@iidx@'))return;
    const msg=JSON.parse(s.slice(6));
    if(msg.t==='started'){clearTimeout(timeout);return resolve()}
    if(msg.t==='reply'){pending.get(msg.id)?.(msg);pending.delete(msg.id)}
    if(msg.t==='native'){
     obs.issues.push(msg.command);
     child.stdin.write(JSON.stringify({t:'answer',seq:msg.seq,error:'native disabled'})+'\n');
    }
   });
  });
 }
 function ask(op,params={}){
  assert.ok(['view','list','daily','begin','obsCheck','obsClear','obsChoose','finish','changelog'].includes(op),'unexpected op '+op);
  return new Promise((resolve,reject)=>{
   const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('timeout '+op))},15000);
   pending.set(id,msg=>{clearTimeout(timer);if(msg.error)reject(Error(msg.error));else resolve(msg.value)});
   child.stdin.write(JSON.stringify({t:'api',id,body:{...params,op}})+'\n');
  });
 }
 async function job(op,params={}){
  await ask(op,{...params,exe:'',upload:false});
  for(let i=0;i<400;i++){
   const v=await ask('view');
   if(!v.busy)return v;
   await pause(40);
  }
  throw Error('timeout '+op);
 }
 await boot();
 assert.equal((await ask('view')).noUpload,true);
 return {ask,job,boot,stop,check,obs,cred,dir};
}

if(old){
 test('beta.3 基线 · 连接成功后不带密码开练、重开助手均不能复用',async t=>{
  const {ask,job,boot,obs,cred}=await lab(t);
  assert.equal((await ask('obsCheck',{password:secrets[0],remember:true})).ok,true);
  const v=await job('begin');
  assert.equal(v.owner,false);
  assert.equal(obs.probes.at(-1).supplied,false);
  assert.equal(fs.existsSync(cred),false);
  assert.equal(v.obsCredential,undefined);
  await boot();
  await assert.rejects(ask('obsCheck'),/密码/);
  assert.equal(obs.probes.at(-1).supplied,false);
  assert.equal(obs.starts,0);
 });
 return;
}

test('OBS · 验证后开始、停止、再开练、进程重开、手动清除',async t=>{
 const {ask,job,boot,obs,cred,check}=await lab(t);
 assert.equal((await ask('view')).obsCredential.saved,false);
 assert.equal((await ask('obsCheck',{password:secrets[0],remember:true})).ok,true);
 assert.equal((await ask('view')).obsCredential.saved,true);
 assert.ok(fs.statSync(cred).size>32);
 check();
 for(let j=0;j<3;j++){
  if(j===2)await boot();
  assert.equal((await ask('view')).obsCredential.saved,true);
  assert.equal((await job('begin')).owner,true);
  assert.equal((await job('finish')).owner,false);
 }
 assert.equal(obs.starts,3);assert.equal(obs.stops,3);
 assert.equal(obs.probes.every(p=>p.supplied&&p.accepted),true);
 await ask('obsClear');
 assert.equal((await ask('view')).obsCredential.saved,false);
 assert.equal(fs.existsSync(cred),false);
 await boot();
 assert.equal((await ask('view')).obsCredential.saved,false);
 await assert.rejects(ask('obsCheck'),/密码/);
 assert.equal(obs.probes.at(-1).supplied,false);
});

test('OBS · 首次直接开练、拒绝认证、改密、损坏凭据',async t=>{
 const {ask,job,boot,stop,obs,cred}=await lab(t);
 const wrong=await job('begin',{password:secrets[2],remember:true});
 assert.equal(wrong.owner,false);assert.match(wrong.lastRecording.error,authError);
 assert.equal(fs.existsSync(cred),false);
 assert.equal((await job('begin',{password:secrets[0],remember:true})).owner,true);
 assert.equal((await job('finish')).owner,false);
 await boot();
 assert.equal((await ask('obsCheck')).ok,true);
 obs.password=secrets[1];
 await assert.rejects(ask('obsCheck'),authError);
 assert.equal((await ask('view')).obsCredential.needsInput,true);
 assert.equal((await ask('obsCheck',{password:secrets[1],remember:true})).ok,true);
 await boot();
 assert.equal((await ask('obsCheck')).ok,true);
 await stop();
 fs.writeFileSync(cred,crypto.randomBytes(97));
 await boot();
 const damaged=(await ask('view')).obsCredential;
 assert.equal(damaged.needsInput,true);
 assert.ok(damaged.warning);
 assert.equal((await ask('obsCheck',{password:secrets[1],remember:true})).ok,true);
 await boot();
 assert.equal((await ask('obsCheck')).ok,true);
});

test('OBS · 未勾选仅本次、未开启身份认证时不得保存',async t=>{
 const {ask,job,boot,obs,cred}=await lab(t);
 obs.mode='noauth';
 assert.equal((await ask('obsCheck',{password:secrets[2],remember:true})).ok,true);
 assert.equal(fs.existsSync(cred),false);
 obs.mode='normal';
 assert.equal((await ask('obsCheck',{password:secrets[0],remember:false})).ok,true);
 assert.equal((await job('begin')).owner,true);
 await job('finish');
 assert.equal(fs.existsSync(cred),false);
 await boot();
 await assert.rejects(ask('obsCheck'),/密码/);
 assert.equal(obs.probes.at(-1).supplied,false);
});

test('OBS · 短时断线、响应超时后保留保存值且不误报改密',async t=>{
 const {ask,boot,obs,cred}=await lab(t);
 assert.equal((await ask('obsCheck',{password:secrets[0],remember:true})).ok,true);
 const before=fs.readFileSync(cred);
 for(const mode of ['drop','timeout']){
  obs.mode=mode;
  await assert.rejects(ask('obsCheck'),err=>!/密码/.test(err.message));
  assert.ok(fs.readFileSync(cred).equals(before));
  assert.equal((await ask('view')).obsCredential.needsInput,false);
 }
 obs.mode='normal';
 await boot();
 assert.equal((await ask('obsCheck')).ok,true);
 await obs.close();
 await assert.rejects(ask('obsCheck'),err=>/连接不到/.test(err.message)&&!/密码/.test(err.message));
 assert.ok(fs.readFileSync(cred).equals(before));
 assert.equal((await ask('view')).obsCredential.saved,true);
});

test('OBS · 保存失败明确提示且本轮可用',async t=>{
 const {ask,job,cred}=await lab(t);
 fs.mkdirSync(cred);
 const reply=await ask('obsCheck',{password:secrets[0],remember:true});
 assert.equal(reply.ok,true);
 const state=(await ask('view')).obsCredential;
 assert.equal(state.saved,false);
 assert.match([reply.warning,state.warning].join(' '),/本次.*下次|本轮.*下次/);
 assert.equal((await job('begin')).owner,true);
 assert.equal((await job('finish')).owner,false);
});

test('OBS · 临时密码在取消视频确认、已有录制时保留，真正开练后才消耗',async t=>{
 const {ask,job,obs,cred}=await lab(t);
 obs.mode='prompt';
 await ask('begin',{password:secrets[0],remember:false,exe:''});
 let v;
 for(let i=0;i<120;i++){
  v=await ask('view');if(v.obsPrompt)break;
  await pause(35);
 }
 assert.ok(v.obsPrompt);
 await ask('obsChoose',{id:v.obsPrompt.id,choice:'cancel'});
 for(let i=0;i<120;i++){
  v=await ask('view');if(!v.busy)break;
  await pause(35);
 }
 assert.equal(v.obsCredential.temporary,true);
 assert.equal(obs.starts,0);
 obs.mode='normal';obs.active=true;
 const busy=await job('begin');
 assert.equal(busy.owner,false);
 assert.equal(busy.obsCredential.temporary,true);
 assert.equal(obs.stops,0);
 obs.active=false;
 assert.equal((await job('begin')).owner,true);
 assert.equal((await job('finish')).obsCredential.temporary,false);
 assert.equal(fs.existsSync(cred),false);
 await assert.rejects(ask('obsCheck'),authError);
 assert.equal(obs.probes.at(-1).supplied,false);
});

test('OBS · 更换时取消记住须等新密码通过后才清旧值，保存失败不得误报已记住',async t=>{
 const {ask,job,obs,cred,boot}=await lab(t);
 await ask('obsCheck',{password:secrets[0],remember:true});
 const before=fs.readFileSync(cred);
 await assert.rejects(ask('obsCheck',{password:secrets[2],remember:false}),authError);
 assert.ok(fs.readFileSync(cred).equals(before));
 await boot();
 assert.equal((await ask('obsCheck')).ok,true);
 obs.password=secrets[1];
 assert.equal((await ask('obsCheck',{password:secrets[1],remember:false})).ok,true);
 assert.equal(fs.existsSync(cred),false);
 assert.equal((await job('begin',{remember:false})).owner,true);
 await job('finish');
 await ask('obsCheck',{password:secrets[1],remember:true});
 assert.equal((await ask('view')).obsCredential.saved,true);
 fs.unlinkSync(cred);
 fs.mkdirSync(cred);
 obs.password=secrets[0];
 await ask('obsCheck',{password:secrets[0],remember:true});
 const v=await ask('view');
 assert.equal(v.obsCredential.saved,false);
 assert.equal(v.obsCredential.temporary,true);
 assert.match(v.obsCredential.warning,/保存失败/);
 assert.equal((await job('begin',{remember:true})).owner,true);
 const ended=await job('finish');
 assert.equal(ended.obsCredential.saved,false);
 assert.equal(ended.obsCredential.needsInput,true);
});

test('OBS · 窄窗口帮助、首次勾选、更换、无密码开练、清除与持久状态',async t=>{
 const {ask,boot,obs}=await lab(t);
 const browser=await require('./qa34/lab.cjs').browserOffline();
 const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:490,height:760}});
 const errors=[],calls=[];
 try{
  await context.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://iidx.local'||!['/workbench.html','/mascot.png'].includes(u.pathname)){
    errors.push('unexpected network request');return r.abort();
   }
   const web=fs.existsSync(path.join(source,'web','workbench.html'))?path.join(source,'web'):source;
   return r.fulfill({path:path.join(web,u.pathname.slice(1)),contentType:u.pathname.endsWith('html')?'text/html; charset=utf-8':'image/png'});
  });
  const page=await context.newPage();
  const el=id=>page.locator('#'+id);
  page.setDefaultTimeout(7000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.exposeFunction('qa14send',({op,...body})=>{
   if(['obsCheck','begin','obsClear'].includes(op))calls.push([op,!!body.password,body.remember]);
   return ask(op,body);
  });
  await page.addInitScript(()=>{
   let dispatch;
   window.chrome.webview={
    addEventListener(type,fn){if(type==='message')dispatch=fn},
    async postMessage({id,body}){
     const data={t:'reply',id};
     try{data.value=await window.qa14send(body)}catch(e){data.error=e.message}
     dispatch({data});
    }
   };
  });
  const open=async()=>{
   await page.goto('https://iidx.local/workbench.html');
   await page.waitForFunction(()=>typeof latest!=='undefined'&&latest?.desktop);
   await page.locator('#nav [data-tab="开练"]').click();
   await el('obsCheck').waitFor();
  };
  const clean=async()=>{
   assert.equal((await el('pw').inputValue()).length,0);
   const values=await page.evaluate(()=>[document.body.innerText,{...localStorage},{...sessionStorage},
    ...Array.from(document.querySelectorAll('input,textarea'),f=>f.value)]);
   noSecret(JSON.stringify(values),'UI or browser storage');
  };
  const fit=async(ids)=>{
   for(const id of ids){
    const where=await el(id).boundingBox();
    assert.ok(where&&where.x>=-1&&where.width>=12&&where.x+where.width<=page.viewportSize().width+1,'outside viewport '+id);
    assert.equal(await el(id).evaluate(e=>e.scrollWidth>e.clientWidth+1&&e.tagName!=='INPUT'),false,'clipped text '+id);
   }
  };
  const evidence=async name=>{
   await clean();
   if(process.env.IIDX_QA14_IMAGES==='1')await page.screenshot({path:path.join(qa,'obs-'+name+'.png')});
  };
  await open();
  assert.equal(await el('obsRemember').isChecked(),false);
  assert.equal(await el('pw').getAttribute('type'),'password');
  assert.equal(await el('pw').getAttribute('autocomplete'),'off');
  const label=await page.locator('label[for="pw"]').boundingBox(),help=await el('obsPasswordHelp').boundingBox();
  assert.ok(Math.abs(label.y-help.y)<18&&Math.abs(help.x-label.x-label.width)<28);
  await fit(['pw','obsCheck','obsRememberLabel','obsPasswordHelp']);
  await el('obsPasswordHelp').click();
  await el('helpDialog').waitFor();
  const text=(await el('helpDialog').innerText()).replace(/\s/g,'');
  for(const phrase of ['首次使用','OBSWebSocket服务器密码','记住OBS密码','以后开练无需再填','工具→WebSocket服务器设置→显示连接信息'])assert.ok(text.includes(phrase),phrase);
  await fit(['helpDialog']);
  await evidence('help');
  await page.keyboard.press('Escape');
  await el('obsRemember').check();
  await el('pw').fill(secrets[0]);
  await el('obsCheck').click();
  await el('obsSaved').waitFor();
  assert.equal(await el('pw').isVisible(),false);
  await fit(['obsSaved','obsCheck','obsChange','obsClear']);
  await evidence('saved');
  await el('obsChange').click();
  assert.equal(await el('obsRemember').isChecked(),true);
  await clean();
  await el('obsChange').click();
  await el('obsSaved').waitFor();
  await el('exe').fill('');
  await el('begin').click();
  await page.waitForFunction(()=>latest?.owner);
  assert.deepEqual(calls.slice(0,2),[['obsCheck',true,true],['begin',false,true]]);
  await el('end').click();
  await page.waitForFunction(()=>!latest?.busy&&!latest?.owner);
  await page.goto('about:blank');
  await boot();await open();
  await el('obsSaved').waitFor();
  obs.password=secrets[1];
  await el('obsCheck').click();
  await el('pw').waitFor();
  assert.match(await el('obsFeedback').innerText(),authError);
  assert.equal(await el('obsRemember').isChecked(),true);
  await clean();
  await el('pw').fill(secrets[1]);
  await el('obsCheck').click();await el('obsSaved').waitFor();
  for(const width of [390,620,860,1200]){
   await page.setViewportSize({width,height:780});
   await fit(['obsSaved','obsCheck','obsChange','obsClear']);
  }
  await el('obsClear').click();await el('confirmNo').click();
  assert.equal(await el('obsSaved').isVisible(),true);
  await el('obsClear').click();await el('confirmYes').click();
  await el('pw').waitFor();
  assert.equal(await el('obsRemember').isChecked(),false);
  await clean();
  assert.deepEqual(errors,[]);
 }finally{await context.close();await browser.close()}
});
