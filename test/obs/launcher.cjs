'use strict';
// Smoke-test the Windows entry point, including its environment and default
// OBS port. Never send a "begin" operation or launch a user browser.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
if(require.main!==module){
 // Only preloaded into the dedicated child by this test. Close our copy of Node
 // on EOF, so cmd.exe can return without leaving a workbench behind.
 process.stdin.once('end',()=>process.exit(0));process.stdin.resume();
 setTimeout(()=>process.exit(2),15000).unref();
}else{
 (async()=>{
  const cwd=path.resolve(__dirname,'../..');
  assert.ok(!fs.existsSync(path.join(cwd,'practice.json')),'Skip launcher check when there is a live practice database');
  assert.ok(fs.existsSync(path.join(cwd,'node_modules','pngjs')));
  assert.ok(fs.existsSync(path.join(cwd,'songs.json')));
  const app=spawn(process.env.ComSpec,['/d','/q','/c','IIDX-Local.cmd'],{
   cwd,windowsHide:true,env:{...process.env,IIDX_HEADLESS:'1',IIDX_TEST:'',IIDX_NO_UPLOAD:'',IIDX_OBS_CASE:'',NODE_OPTIONS:'--require=./test/obs/launcher.cjs'}
  });
  let buf='';
  const closed=new Promise(resolve=>app.once('exit',resolve));
  try{
   const url=await new Promise((resolve,reject)=>{
    app.stdout.on('data',b=>{
     buf+=b.toString();
     const match=buf.match(/http:\/\/127\.0\.0\.1:37942\/[a-f0-9]+#practice/);
     if(match)resolve(match[0]);
    });
    app.once('error',reject);
    app.stderr.once('data',()=>reject(Error('Launcher error; check the default workbench port')));
    app.once('exit',()=>reject(Error('Missing practice URL')));
   });
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Origin:new URL(url).origin},body:JSON.stringify({op:'view'})});
   const {value:v}=await response.json();
   assert.equal(v.noUpload,true);
   assert.equal(v.obsPort,4455);
   assert.equal(v.owner,false);
   assert.equal(v.rows.length,0);
   assert.equal(v.known,0);
   assert.equal(v.count,12154);
   assert.ok((await (await fetch(url)).text()).includes('value="spice64.exe"'));
  }finally{app.stdin.end();await closed}
  assert.ok(!fs.existsSync(path.join(cwd,'practice.json')));
  console.log('IIDX-Local.cmd passed. Production mode, 4455, local only, no changes to history.');
 })().catch(e=>{console.error(e.message);process.exitCode=1});
}