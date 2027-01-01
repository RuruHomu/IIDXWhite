'use strict';
// Supply the 22 PENDUAL TALISMAN and 32 Satellite Burst captures, in order.
// Exercise a legacy preset, scored export, mark and undo in isolation.
// No UI, network, OBS client, user data or real submission.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const cp=require('node:child_process'),os=require('node:os'),{promisify}=require('node:util');
const sleep=promisify(setTimeout);
assert.equal(process.argv.length,5,'Supply the packaged app directory and the 22 and 32 videos');
const appDir=fs.realpathSync(process.argv[2]);
const workspace=path.resolve(__dirname,'../..');
assert.ok(appDir.startsWith(path.join(workspace,'desktop','packages','build-'))&&path.basename(appDir)==='app');
const files=process.argv.slice(3).map(f=>fs.realpathSync(f));
for(const file of files)assert.equal(path.extname(file).toLowerCase(),'.mp4');
const sources=files.map(f=>fs.statSync(f));
const parent=path.join(workspace,'.verify');
fs.mkdirSync(parent,{recursive:true});
const lab=fs.mkdtempSync(path.join(parent,'two-songs-'));
console.log('Temporary evidence '+path.basename(lab));
for(const key of Object.keys(process.env))if(key.startsWith('IIDX_'))delete process.env[key];
Object.assign(process.env,{CUDA_VISIBLE_DEVICES:'-1',IIDX_DESKTOP:'1',IIDX_DATA:lab,IIDX_HEADLESS:'1',IIDX_NO_UPLOAD:'0'});
os.setPriority(0,19);
const deny=()=>{throw Error('Off-device calls are disabled in media QA')};
require('node:net').Socket.prototype.connect=deny;
globalThis.fetch=deny;
globalThis.WebSocket=class{constructor(){deny()}};
const tools=new Set(['ffmpeg.exe','ffprobe.exe']);
const adjust=(program,args)=>{
 assert.ok(path.resolve(program).startsWith(appDir+path.sep));
 const exe=path.basename(program).toLowerCase();
 assert.ok(tools.has(exe));
 if(exe==='ffprobe.exe')return args;
 if(args.includes('h264_nvenc'))throw Error('No GPU encoder in local QA');
 const copy=[...args];
 for(let i=copy.length-1;i>=0;i--){
  if(copy[i]==='-threads')copy[i+1]='1';
  if(copy[i]==='-i'&&!copy.includes('lavfi'))copy.splice(i,0,'-hwaccel','none','-threads','1');
 }
 copy.unshift('-filter_threads','1','-filter_complex_threads','1');
 if(copy.includes('libx264'))copy.splice(-1,0,'-threads','1');
 return copy;
};
const quiet=child=>{try{if(child.pid)os.setPriority(child.pid,19)}catch{}return child};
const {spawn,execFile}=cp;
cp.spawn=(program,args,opts)=>quiet(spawn(program,adjust(program,args),{...opts,windowsHide:true}));
cp.execFile=(program,args,opts,callback)=>quiet(execFile(program,adjust(program,args),{...opts,windowsHide:true},callback));
cp.execFile[promisify.custom]=(program,args,opts)=>new Promise((resolve,reject)=>{
 cp.execFile(program,args,opts,(err,stdout,stderr)=>err?reject(err):resolve({stdout,stderr}));
});
for(const method of ['execSync','exec','spawnSync','execFileSync','fork'])cp[method]=deny;
let pages=0,hostCalls=0;
const cards=new Map();
require(path.join(appDir,'desktop.cjs')).call=async(cmd,data)=>{
 hostCalls++;
 const {clipId,op,meta:m}=data;
 if(cmd==='open'){pages++;return true}
 if(cmd==='focus')return true;
 if(cmd==='choose'){
  assert.equal(path.dirname(data.file),path.join(lab,'clips'));
  assert.ok(!files.includes(data.file));assert.ok(!cards.has(clipId));
  cards.set(clipId,{title:data.title,group:'',quiet:false});return {attempted:true};
 }
 assert.equal(cmd,'page');
 if(op==='activate'||op==='locate')return {phase:'active'};
 const card=cards.get(clipId);
 if(!card)return {phase:'ready'};
 assert.ok(['read','group','quiet'].includes(op));
 if(op==='group')card.group=m.group;
 if(op==='quiet'&&card.group===m.group)card.quiet=true;
 return {phase:'uploaded',form:true,namedFile:true,confirmedName:true,acted:op!=='read',
  flags:{title:card.title===m.title,desc:true,tags:true,category:true,declaration:true,
  group:card.group===m.group,quiet:card.quiet===m.quiet},
  canOpenGroup:!card.group,groupChoice:true,canSetQuiet:!!card.group,
  cover:{recommend:true,preview:'',open:false,busy:false}};
};
const app=require(path.join(appDir,'assistant.cjs'));
assert.equal(process.cwd().toLowerCase(),lab.toLowerCase());
async function batch(){
 await app.act({op:'scan',files,upload:true});
 let last='';
 const limit=Date.now()+30*60*1000;
 while(Date.now()<limit){
  const v=app.view(),p=v.progress;
  if(!v.busy&&p.status!=='running')return v;
  const stage=p.stage+' '+10*Math.floor(p.percent/10)+'%';
  if(stage!==last){last=stage;console.log(last)}
  await sleep(750);
 }
 await app.act({op:'stop'});throw Error('Timeout');
}
async function test(){
 const rules=[{level:10,group:'LV10'},{level:8,group:'8级精选'}];
 const player={mode:'SP',side:'2P',levels:[10,8],minLamp:-4,capture:'all'};
 await app.act({op:'savePlayer',player});
 assert.equal('capture' in app.view().player,false);
 await app.act({op:'saveRetention',retention:'keep'});
 await app.act({op:'savePublish',publish:{join:true,groupMode:'level',groupRules:rules,quiet:true,autoPublish:false}});
 const v=await batch();
 console.log(v.progress.message);
 const results=v.rows.map(r=>({first:r.start,end:r.end,edition:r.gameVersion,level:r.level,group:r.meta?.group,phase:r.phase,
  bytes:r.mediaBytes||0,quiet:r.meta?.quiet,form:cards.get(r.id)})).sort((a,b)=>a.first-b.first);
 console.log(JSON.stringify(results));
 if(v.progress.failed||v.progress.exported!==2)console.log(v.logs.slice(-14));
 assert.equal(v.progress.failed,0);assert.equal(v.progress.exported,2);
 assert.equal(cards.size,2);assert.equal(pages,1);
 for(const [i,r] of results.entries()){
  assert.equal(r.edition,[32,22][i]);assert.equal(r.level,rules[i].level);
  assert.equal(r.group,rules[i].group);assert.equal(r.form.group,r.group);assert.equal(r.form.quiet,true);
  assert.equal(r.phase,'ready');assert.ok(r.bytes>10000);
  assert.equal(r.form.title,['【IIDX32】Satellite Burst SPH AC','【IIDX22】PENDUAL TALISMAN SPH FC'][i]);
  assert.ok(Math.abs(r.first-[240.183,369.633][i])<.04);
  assert.ok(Math.abs(r.end-[400.25,522.583][i])<.04);
 }
 const before=hostCalls;
 for(const undo of [false,true]){
  const items=app.view().rows.filter(r=>r.phase===(undo?'manualPublished':'ready'))
   .map(({id,publicationStamp:stamp})=>({id,stamp}));
  assert.equal(items.length,2);
  await app.act({op:'setManualPublication',confirm:true,items,undo});
  const next=app.view().progress.delivery;
  assert.equal(next.ready,undo?2:0);
  assert.equal(next.manualPublished||0,undo?0:2);
  assert.equal(hostCalls,before);
 }
 const twice=await batch();
 assert.equal(twice.progress.exported,0);
 assert.equal(twice.progress.skipped,2);
 assert.equal(cards.size,2);assert.equal(pages,1);
 assert.equal(twice.retentionLatest,null);
 for(const [i,f] of files.entries()){
  const after=fs.statSync(f),source=sources[i];
  assert.equal(after.size,source.size);assert.equal(after.mtimeMs,source.mtimeMs);
 }
 fs.writeFileSync(path.join(lab,'proof.json'),JSON.stringify({results,inputs:files.length,scored:true,pages,duplicateBatchExports:0,marked:2,undone:2,markHostCalls:0,localOnly:true,originalUnchanged:true},null,2));
 console.log('PASS: 2 verified local MP4s, 2 routed cards in 1 memory transport. Reimport skipped 2. No external operations.');
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>app.close());
