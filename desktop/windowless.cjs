'use strict';
// Optional package check for use on the recording PC. Exercise the actual bundled
// Node, native pipe protocol, media stack, OCR and shipping defaults without a
// desktop window. The ordinary release path still uses the full UI smoke test.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const source=fs.realpathSync(process.argv[2]),lab=fs.realpathSync(process.argv[3]);
assert.equal(path.dirname(path.dirname(source)),fs.realpathSync(path.join(__dirname,'packages')));
assert.match(path.basename(path.dirname(source)),/^build-\d{8}-\d{6}-\d{3}$/);
assert.equal(path.basename(source),'app');
assert.equal(path.dirname(lab),fs.realpathSync(path.join(__dirname,'..','.verify')));
assert.match(path.basename(lab),/^release-[a-f0-9]{10}$/);
const dir=path.join(lab,'engine-check');
fs.mkdirSync(dir);
const env={...process.env};
for(const key of Object.keys(env))if(/^(?:IIDX_|NODE_OPTIONS$|NODE_PATH$|npm_config_(?:arch|platform)$)/i.test(key))delete env[key];
Object.assign(env,{IIDX_DESKTOP:'1',IIDX_DATA:dir,IIDX_NO_UPLOAD:'1',IIDX_HEADLESS:'1',IIDX_SELFTEST:'1',CUDA_VISIBLE_DEVICES:'-1'});
const html=fs.readFileSync(path.join(source,'web','workbench.html'),'utf8');
for(const id of ['uploadSelected','pickFiles','settingsPublish','upload','autoPublish'])
 assert.ok(html.includes('id="'+id+'"'),id);
const {meta}=require(path.join(source,'bili.cjs'));
const pref={join:true,group:'IIDX-11'};
for(let gameVersion=22;gameVersion<=34;gameVersion++){
 for(const level of [11,12,undefined]){
  const value=meta({gameVersion,boundary:true,title:'单曲 01',level},pref);
  assert.equal(value.group,'IIDX-11');assert.equal(value.declaration,'内容无需标注');assert.equal(value.autoPublish,false);
  assert.equal(value.title,'【IIDX'+gameVersion+'】单曲 01');
 }
}
const child=spawn(path.join(source,'node.exe'),['assistant.cjs'],{env,cwd:source,stdio:'pipe',windowsHide:true});
try{os.setPriority(child.pid,15)}catch{}
const closed=once(child,'close');
const lines=require('node:readline').createInterface({input:child.stdout,crlfDelay:Infinity});
const timer=setTimeout(()=>child.kill(),90000);
let errors='',success=false;
child.stderr.setEncoding('utf8').on('data',s=>errors+=s);
function ask(id,op,opts={}){child.stdin.write(JSON.stringify({t:'api',id,body:{op,...opts}})+'\n')}
(async()=>{
 try{
  for await(const line of lines){
   if(!line.startsWith('@iidx@'))continue;
   const {t,id,value:v,error}=JSON.parse(line.slice(6));
   if(t==='started'){ask(1,'view');continue}
   assert.equal(t,'reply','Unexpected native operation');
   assert.ok(!error,error);
   if(id===1){
    assert.ok(v.noUpload&&v.desktop&&v.count>=14186&&v.catalog.inf>=11000&&!v.catalog.manual&&!v.rows.length&&!v.owner);
    ask(2,'selfcheck',{software:true});
   }else if(id===2){
    assert.ok(v.ok&&v.ffmpeg&&v.ffprobe&&v.noUpload&&v.codec==='libx264');
    assert.deepEqual(v.ocr,['jpn','eng']);
    fs.writeFileSync(path.join(lab,'engine-verified.json'),JSON.stringify({...v,winFormsTest:false,editionRouteChecks:39},null,2));
    success=true;break;
   }else throw Error('Unexpected reply');
  }
 }finally{
  child.stdin.end();
  const [code]=await closed;clearTimeout(timer);
  assert.ok(success&&code===0,errors||'Engine did not complete');
 }
 console.log('Offline engine verified. 39 routing checks, media, charts and OCR. No WinForms window.');
})().catch(e=>{console.error(e);process.exitCode=1});
