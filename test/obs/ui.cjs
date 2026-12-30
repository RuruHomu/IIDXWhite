'use strict';
// Exercise the real local-only browser UI. An isolated test root and ephemeral
// port keep this check independent of the workbench doing the long recording.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const lab=process.argv.includes('--recording')?require('./lab.cjs'):null;
const project=path.resolve(__dirname,'../..');
const caseName='ui-'+process.pid+'-'+Date.now();
const folder=path.resolve(__dirname,'cases',caseName);
fs.mkdirSync(folder,{recursive:true});
async function main(){
 let app,web,socket;
 try{
  if(lab){
   socket=await lab.connect();
   assert.equal((await socket.call('GetRecordStatus')).outputActive,true);
  }
  app=spawn(process.execPath,['assistant.cjs'],{cwd:project,windowsHide:true,env:{...process.env,IIDX_HEADLESS:'1',IIDX_TEST:'obs',IIDX_OBS_CASE:caseName,IIDX_NO_UPLOAD:'1'}});
  app.stderr.pipe(process.stderr);
  const url=await new Promise((resolve,reject)=>{
   app.stdout.once('data',m=>resolve(m.toString().trim().split(/\r?\n/)[0]));
   app.once('exit',()=>reject(Error('App exited early')));
  });
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]+#practice$/.test(url));
  web=await chromium.launch({channel:'msedge',headless:true});
  const p=await web.newPage({viewport:{width:1260,height:955}});
  const external=[],errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',r=>{
   const host=new URL(r.request().url()).hostname;
   if(host==='127.0.0.1')return r.continue();
   external.push(host);return r.abort();
  });
  await p.goto(url);
  await p.waitForFunction(()=>latest?.noUpload&&catalog?.length>12000);
  assert.equal(await p.isVisible('#begin'),true);
  assert.equal(await p.inputValue('#exe'),'spice64.exe');
  assert.equal(await p.isDisabled('#end'),true);
  assert.equal(await p.isVisible('#publishing'),false);
  assert.equal(await p.isVisible('#localOnly'),true);
  assert.equal(await p.isVisible('#auto'),false);
  assert.equal(await p.isChecked('#auto'),false);
  assert.equal(await p.isVisible('#openRecording'),true);
  assert.equal(await p.isEnabled('#openRecording'),true);
  assert.equal(await p.isVisible('#importRecording'),false);
  assert.equal(await p.evaluate(()=>latest.rows.length),0);
  // This test profile is empty; the guard must reject before checking the row.
  for(const op of ['upload','retry']){
    const message=await p.evaluate(async op=>{try{await api(op,{id:'absent'})}catch(e){return e.message}},op);
    assert.match(message,/仅本地模式/);
  }
  await p.evaluate(async()=>{document.querySelector('#auto').checked=true;await refresh()});
  assert.equal(await p.isChecked('#auto'),false);
  await p.screenshot({path:path.join(folder,'本地开练.png')});
  await p.fill('#exe','D:/spice64.exe');await p.click('#begin');
  await p.waitForFunction(()=>document.getElementById('recordState').textContent.includes('只填进程名'));
  assert.equal(await p.isDisabled('#begin'),false);
  assert.equal(await p.isDisabled('#end'),true);
  if(socket){
    const before=await socket.call('GetRecordStatus');
    assert.ok(before.outputActive);
    await p.fill('#exe','IIDXReplay.exe');await p.fill('#pw',lab.server_password);
    await p.click('#begin');
    await p.waitForFunction(()=>document.getElementById('recordState').textContent.includes('已有录制'));
    assert.equal(await p.inputValue('#pw'),'');
    assert.equal(await p.isDisabled('#end'),true);
    assert.equal(await p.evaluate(()=>latest.owner),false);
    assert.ok(!JSON.stringify(await p.evaluate(()=>latest)).includes(lab.server_password));
    await p.screenshot({path:path.join(folder,'已有录制保护.png')});
    const after=await socket.call('GetRecordStatus');
    assert.ok(after.outputActive&&after.outputDuration>=before.outputDuration);
    console.log('Existing OBS recording preserved, credentials cleared, stop disabled');
  }
  assert.equal(fs.existsSync(path.join(folder,'bili-profile')),false);
  assert.ok(!fs.existsSync(path.join(folder,'practice.json')));
  assert.deepEqual(external,[]);
  assert.deepEqual(errors,[]);
  console.log('Local start tab, default executable, validation, local-only UI/API and browser requests passed');
 }finally{
  if(web)await web.close();
  if(app)app.kill();
  if(socket)await socket.disconnect();
 }
}
main().catch(e=>{console.error(e.message);process.exit(1)});