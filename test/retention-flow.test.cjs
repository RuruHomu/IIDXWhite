'use strict';
// End-to-end engine tests. The parent never changes cwd or require.cache.
// Each child runs in a new private directory with fake capture, frame,
// recognizer and host endpoints. No test entry point can call the OS bin.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const base=path.resolve(__dirname,'../.verify/beta3/retention');
const cases={
 split:'OBS split events never authorize treating the last file as the complete session',
 audio:'hold silent exports and source, allow only explicit manual upload with no submission',
 mixedAudio:'one silent song holds the source without holding other playable songs',
 recover:'cleared and missing files can be rebuilt locally without requeueing or duplicating records',
 recoverResend:'local repair after a resend request still requires an explicit single upload',
 rescore:'a full-song export can opt into a local scored recut, without changing the prior file',
 bridge:'private IPC, settings migration and locked recording options',
 ownership:'refuse external recording, start interruption and conflicting stop events',
 confirmation:'both stop paths agree before eligibility, one path permits editing only',
 export:'two outputs, one normal miss, independent recordings and an old row',
 issues:'zero results, failed recognition, encode, output check, decode and cancellation',
 offline:'offline multi-file imports and forged ownership cannot trigger native cleanup',
 resume:'partial uploads survive restart, confirmed retry completes exactly once',
 verify:'form review requires a positive acknowledgement in the original window',
 handled:'manual done, clearing, retry and an unavailable acknowledgement never qualify',
 saveExport:'failed local export persistence blocks sending and recycling for that clip',
 persistence:'failed verification persistence cannot release a recording',
 replacement:'replacement, unavailable bridge and local-only mode preserve the proper files'
};
function purge(dir){
 assert.equal(path.dirname(dir),base);
 assert.match(path.basename(dir),/^flow-[a-z0-9]+$/i);
 for(const folder of [path.join(dir,'clips'),dir]){
  if(!fs.existsSync(folder))continue;
  assert.equal(fs.realpathSync.native(folder).toLowerCase(),folder.toLowerCase());
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
   const known=folder===dir?/^(?:areas\.json|practice(?:\.previous)?\.json(?:\.tmp)?|daily\.csv|retention\.json|obs-[\da-f-]+\.mkv(?:\.old)?)$/i:
    /^(?:【IIDX\d+】.+\.(?:mp4|json)|\.iidx-[\da-f-]+\.part\.mp4)$/i;
   assert.ok(entry.isFile()&&known.test(entry.name),'Unexpected fixture item '+entry.name);
   fs.unlinkSync(path.join(folder,entry.name));
  }
  fs.rmdirSync(folder);
 }
}
if(process.argv[2]==='--isolated-flow'){
 run(process.argv[3]).then(()=>console.log('FLOW PASSED')).catch(e=>{console.error(e.stack);process.exitCode=1});
}else{
 const test=require('node:test');
 for(const [key,label] of Object.entries(cases))test('Retention flow · '+label,{skip:process.platform!=='win32'},()=>{
  fs.mkdirSync(base,{recursive:true});
  assert.equal(fs.realpathSync.native(base).toLowerCase(),base.toLowerCase());
  const dir=fs.mkdtempSync(path.join(base,'flow-'));
  try{
   const env={...process.env,IIDX_DESKTOP:'1',IIDX_DATA:dir,IIDX_NO_UPLOAD:'0',TEMP:dir,TMP:dir};
   for(const name of ['NODE_TEST_CONTEXT','NODE_OPTIONS','IIDX_TEST','IIDX_DRY_RUN','IIDX_OBS_CASE','IIDX_SELFTEST'])delete env[name];
   const result=cp.spawnSync(process.execPath,[__filename,'--isolated-flow',key],{
    env,cwd:dir,windowsHide:true,timeout:25000,encoding:'utf8'
   });
   if(result.error)throw result.error;
   assert.equal(result.status,0,result.stderr.slice(-3200));
   assert.match(result.stdout,/^FLOW PASSED\s*$/,'Unexpected engine stdout or unframed IPC');
  }finally{purge(dir)}
 });
}

async function run(which){
 const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream'),vm=require('node:vm');
 const root=process.cwd();
 assert.equal(process.env.IIDX_DESKTOP,'1');assert.equal(process.env.IIDX_DATA,root);
 assert.equal(path.dirname(root),base);assert.match(path.basename(root),/^flow-[a-z0-9]+$/i);
 assert.deepEqual(fs.readdirSync(root),[]);assert.ok(Object.hasOwn(cases,which));
 const events=[],sources=new Map(),tokens=new Map(),durations=new Map();
 let next,scanner,activeSocket,service,fault='',transfer=[],selected=new Map(),call,view;
 const nativeCalls=kind=>events.filter(e=>e.kind===kind);
 const recycled=()=>nativeCalls('recordRecycle').length;
 const readLedger=()=>JSON.parse(fs.readFileSync(path.join(root,'retention.json'),'utf8')).records;
 const local=(file,data)=>{assert.equal(path.dirname(file),root);fs.writeFileSync(file,data,{flag:'wx'})};
 function source(kinds=['pass'],properties={}){
  const file=path.join(root,'obs-'+randomUUID()+'.mkv');
  const item={file,kinds,index:sources.size+1,encoded:0,...properties};
  sources.set(file,item);return item;
 }
 function offline(item){local(item.file,'simulated offline media '+item.index);return item.file}
 function mock(name,exports){
  const file=require.resolve(name);
  require.cache[file]={id:file,filename:file,loaded:true,exports};
 }
 // Block unexpected network, process, and media calls inside this test worker.
 const deny=()=>{throw Error('Unexpected external operation')};
 require('node:net').Socket.prototype.connect=deny;
 require('node:net').Server.prototype.listen=deny;global.fetch=deny;
 cp.exec=cp.execSync=cp.spawnSync=cp.execFileSync=cp.fork=deny;
 // Only this process sees accelerated flush and event polling. All source
 // writes are synchronous and complete before the fake StopRecord responds.
 const timer=global.setTimeout;
 global.setTimeout=(fn,ms,...rest)=>timer(fn,ms===500||ms===100?2:ms,...rest);
 class FakeSocket extends EventEmitter{
  constructor(){super();this.item=next;this.active=!!next?.external;activeSocket=this}
  async connect(){return {}}
  async disconnect(){return {}}
  event(type,outputPath){
   this.emit('RecordStateChanged',{outputState:'OBS_WEBSOCKET_OUTPUT_'+type,outputActive:type!=='STOPPED',outputPath});
  }
  async call(name){
   const s=this.item;
   if(name==='GetProfileList')return {currentProfileName:'test'};
   if(name==='GetProfileParameter')return {parameterValue:'Simple'};
   if(name==='GetVideoSettings')return {baseWidth:1920,baseHeight:1080,outputWidth:1920,outputHeight:1080,fpsNumerator:60,fpsDenominator:1};
   if(name==='GetRecordStatus')return {outputActive:this.active};
   if(name==='StartRecord'){
    events.push({kind:name,file:s.file});this.active=true;
    local(s.file,'simulated OBS media '+s.index);
    if(s.startInterrupted){this.event('STOPPED',s.file);this.event('STARTED')}
    return {};
   }
   if(name==='StopRecord'){
    events.push({kind:name,file:s.file});this.active=false;
    if(s.doubleStop)this.event('STOPPED',s.doubleStop);
    this.event('STOPPED',s.noEventPath?'':s.file);
    if(s.restartDuringStop)this.event('STARTED');
    return {outputPath:s.noReplyPath?'':s.other||s.file.replaceAll('\\','/')};
   }
   throw Error('Unexpected OBS request '+name);
  }
 }
 mock('obs-websocket-js',{OBSWebSocket:FakeSocket});
 mock('../audio-check.cjs',{inspectSound:async()=>scanner.silent||scanner.silentAt===scanner.encoded-1?'抽查未听到声音':'',
  listAudio:async()=>[{index:0,label:'音轨 1'},{index:1,label:'音轨 2'}]});
 mock('../boundary-level.cjs',{readLevel:async()=>12});
 cp.execFile=(exe,args,opts,cb)=>{
  const file=path.normalize(args.at(-1)),s=sources.get(file);let value='';
  if(args.includes('stream=index'))value='1';
  else if(args.includes('format=duration'))value=String(durations.get(file)??(s?24:0));
  else if(args.includes('stream=width,height,avg_frame_rate,r_frame_rate'))
   value=JSON.stringify({streams:[{width:s.badVideo?1280:1920,height:1080,avg_frame_rate:'60/1'}]});
  else assert.ok(args.includes('stream=index')||args.includes('lavfi'),'unknown media probe');
  queueMicrotask(()=>cb(null,Buffer.from(value),Buffer.alloc(0)));
 };
 cp.spawn=(exe,args)=>{
  assert.match(exe,/ffmpeg\.exe$/i);
  const input=path.normalize(args[args.indexOf('-i')+1]),s=sources.get(input);
  assert.ok(s,'Only generated mock sources may be read');
  const p=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),exitCode:null,killed:false,
   kill(){p.killed=true}});
  const decoding=args.includes('rawvideo');
  if(decoding)scanner=s;
  setImmediate(async()=>{
   let code=0;
   if(decoding){
    events.push({kind:'scan',file:s.file});
    if(s.cancel)await call('cancel');
    if(s.decodeError)p.stderr.write('corrupt packet');
    if(s.fatal)code=1;
    const frame=Buffer.alloc(640*360);
    for(let i=0;i<(s.short?8:48);i++)p.stdout.write(frame);
   }else{
    const index=s.encoded++,out=args.at(-1);
    assert.equal(path.dirname(out),path.join(root,'clips'));
    assert.match(out,/\.part\.mp4$/);
    if(s.encodeError===index)code=1;
    else{
     fs.writeFileSync(out,'fake clip '+s.index+'-'+index,{flag:'wx'});
     durations.set(out,Number(args[args.indexOf('-t')+1]));
    }
   }
   p.stdout.end();p.stderr.end();p.exitCode=p.killed?-1:code;p.emit('close',p.exitCode);
  });
  return p;
 };
 const multi=require('../generations.cjs');
 multi.createTracker=()=>({
  push(){},seen(){return 0},unresolved(){return !!scanner.unresolved},
  finish(){return scanner.kinds.map((kind,i)=>({kind,i,family:2,version:28,side:'1P',
   gameStart:i*7,first:i*7+2,start:i*7,at:i*7+3,end:i*7+5}))}
 });
 multi.refine=async(f,d,h)=>({version:28,ok:true,start:h.start,end:h.end,
  edit:{lastFrame:h.end*60,version:multi.VERSION,index:h.i,warning:''}});
 multi.checkOutput=async(file,edit)=>{
  events.push({kind:'validated',file:scanner.file,index:edit.index});
  return scanner.validationError===edit.index?'成片检查失败':'';
 };
 require('../course.cjs').createTracker=()=>({push(){},pending(){return false},finish(){return {menus:[],courses:[]}}});
 mock('../result-reader.cjs',{createReader:()=>({
  scene:()=>['other',0],
  async inspect(f,d,h,date){
   if(h.kind==='exception')throw Error('fixture recognition error');
   const name='测试曲'+sources.get(path.normalize(f)).index+'-'+h.i;
   return {f,d,date,at:h.at,key:name,title:name,chart:'SPH',side:'1P',level:h.kind==='miss'?8:12,
    lamp:1,prev:-2,prevScore:1600,score:1700,dj:'AA',bp:3,ok:true,sure:h.kind!=='unknown',
    ...(h.kind==='error'&&{error:'曲名未确认'}),...(h.kind==='steady'&&{prev:1,score:1600}),
    ...(h.kind==='unclear'&&{prev:null,prevScore:null,score:null})};
  }
 })});
 const bili=require('../bili.cjs'),Queue=bili.DeliveryQueue;
 bili.DeliveryQueue=class extends Queue{
  constructor(config){super({...config,timing:{settle:1,pollMs:1,maxMs:80,stepMs:5,formMs:5,startMs:5,confirmMs:5}})}
 };
 const rename=fs.renameSync;
 fs.renameSync=(from,to)=>{
  if(fault==='export'&&to==='practice.json'&&JSON.parse(fs.readFileSync(from)).rows.some(r=>r.out)){
   fault='';throw Error('fixture export write failed');
  }
  if(fault==='persist'&&to==='practice.json'&&JSON.parse(fs.readFileSync(from)).rows.some(r=>r.bili?.phase==='ready')){
   fault='';throw Error('fixture practice write failed');
  }
  return rename(from,to);
 };
 function native(cmd,a){
  events.push({kind:cmd,...a});
  if(cmd==='recordIdentity'){
   assert.ok(sources.has(a.file)&&nativeCalls('StartRecord').some(e=>e.file===a.file));
   assert.ok(a.startedAt>0);
   const secret='opaque-'+randomUUID();tokens.set(a.id,{secret,file:a.file});return secret;
  }
  if(cmd==='recordRecycle'){
   assert.deepEqual(Object.keys(a).sort(),['id','mode','token']);
   assert.equal(tokens.get(a.id)?.secret,a.token);
   assert.equal(readLedger().find(r=>r.id===a.id).status,'recycling');
   if(fault==='bin')throw Error('系统回收站不可用');
   return true;
  }
  if(cmd==='open'||cmd==='focus')return true;
  if(cmd==='choose'){
   assert.equal(path.dirname(a.file),path.join(root,'clips'));
   const outcome=transfer.shift()||'ready';
   if(outcome==='blocked')return {attempted:false,reason:'未选文件'};
   selected.set(a.clipId,outcome);return {attempted:true};
  }
  if(cmd==='page'){
   if(a.op==='activate'||a.op==='locate')return {phase:'active'};
   const result=selected.get(a.clipId);
   if(!result)return {phase:'ready'};
   if(result==='uncertain')return {phase:'sending',percent:100};
   return {phase:'uploaded',form:true,confirmedName:true,
    flags:{title:true,category:true,desc:true,tags:true,declaration:result!=='review',group:true,quiet:true}};
  }
  throw Error('Unexpected host command '+cmd);
 }
 function boot(localOnly=false){
  process.env.IIDX_NO_UPLOAD=localOnly?'1':'0';selected=new Map();
  const stdin=new PassThrough(),pending=new Map();let id=0;
  const send=message=>stdin.write(JSON.stringify(message)+'\n');
  const stdout={write(raw){
   assert.ok(raw.startsWith('@iidx@'));const m=JSON.parse(raw.slice(6));
   if(m.t==='native'){
    let value,error;
    try{value=native(m.command,m.args)}catch(e){error=e.message;if(e.code==='ERR_ASSERTION')throw e}
    queueMicrotask(()=>send({t:'answer',seq:m.seq,value,error}));
   }else if(m.t==='reply'){
    const done=pending.get(m.id);pending.delete(m.id);
    if(m.error)done.reject(Error(m.error));else done.resolve(m.value);
   }else assert.equal(m.t,'started');
  }};
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../desktop.cjs'),'utf8'),
   {module:mod,require,setTimeout,clearTimeout,process:{stdin,stdout,exit:deny}});
  mock('../desktop.cjs',mod.exports);
  delete require.cache[require.resolve('../assistant.cjs')];
  service=require('../assistant.cjs');
  mod.exports.start({act:service.act,closed:deny,safety:()=>({})});
  call=(op,params={})=>new Promise((resolve,reject)=>{
   const seq=++id;pending.set(seq,{resolve,reject});send({t:'api',id:seq,body:{op,...params}});
  });
  view=()=>call('view');
 }
 async function job(op,data={}){
  await call(op,data);
  for(let i=0;i<3500;i++){
   if(!service.view().busy)return view();
   await new Promise(resolve=>setTimeout(resolve,3));
  }
  throw Error('Job timed out: '+op);
 }
 const mode=retention=>call('saveRetention',{retention});
 async function begin(s,upload=false,extra={}){
  next=s;return job('begin',{exe:'',upload,...extra});
 }
 async function record(s,upload=false,extra={}){
  assert.equal((await begin(s,upload,extra)).owner,true);return job('finish',extra);
 }
 boot();
 switch(which){
  case 'split':{
   await mode('afterExport');
   const c=source();await begin(c,true);
   activeSocket.emit('RecordFileChanged',{newOutputPath:path.join(root,'part2.mkv')});
   activeSocket.emit('RecordFileChanged',{newOutputPath:c.file});
   assert.equal((await view()).recording.split,true);
   assert.equal((await view()).uploadOnExit,false);
   const v=await job('finish');
   assert.equal(v.lastRecording.split,true);assert.match(v.lastRecording.error,/分段/);
   assert.equal(v.progress.upload,false);assert.equal(v.rows.length,0);
   assert.equal(nativeCalls('scan').length,0);assert.equal(nativeCalls('choose').length,0);
   assert.equal(nativeCalls('recordIdentity').length,0);assert.equal(recycled(),0);
   assert.equal(fs.existsSync(c.file),true);
   const n=await record(source(),true);
   assert.equal(n.progress.exported,1);assert.equal(recycled(),1);break;
  }
  case 'mixedAudio':{
   await mode('afterUpload');
   const result=await record(source(['pass','pass'],{silentAt:0}),true);
   const held=result.rows.find(r=>r.audioWarning),sent=result.rows.find(r=>!r.audioWarning);
   assert.equal(result.progress.exported,2);assert.equal(result.progress.audioHeld,1);
   assert.ok(held&&sent);assert.equal(held.canSelectUpload,false);assert.equal(sent.phase,'ready');
   assert.equal(nativeCalls('choose').length,1);assert.equal(nativeCalls('choose')[0].id,sent.id);
   assert.equal(result.retentionLatest.status,'retained');assert.equal(recycled(),0);break;
  }
  case 'audio':{
   await mode('afterExport');
   await call('savePublish',{publish:{...(await view()).publish,autoPublish:true}});
   const v=await record(source(['pass'],{silent:true}),true);
   const r=v.rows[0];
   assert.equal(v.progress.exported,1);assert.equal(v.progress.audioHeld,1);
   assert.equal(r.canSelectUpload,false);assert.match(r.audioWarning,/声音/);
   assert.equal(v.retentionLatest.status,'retained');assert.equal(recycled(),0);
   assert.equal(nativeCalls('choose').length,0);
   await assert.rejects(call('uploadSelected',{confirm:true,ids:[r.id]}));
   await assert.rejects(call('upload',{id:r.id}),/声音/);
   await assert.rejects(call('upload',{id:r.id,publishIds:[r.id],acknowledgeSound:true}));
   const manual=await job('upload',{id:r.id,acknowledgeSound:true});
   assert.equal(manual.rows[0].phase,'ready');assert.equal(manual.rows[0].publish.autoPublish,false);
   assert.equal(nativeCalls('choose').length,1);assert.equal(recycled(),0);break;
  }
  case 'recoverResend':{
   await mode('afterUpload');transfer=['uncertain'];
   const v=await record(source(),true),row=v.rows[0],id=row.id;
   assert.equal(row.phase,'uncertain');
   boot();
   await call('handled',{id});await call('retry',{id,confirm:true});
   fs.unlinkSync(row.out);
   const check=await job('auditClips',{}),before=nativeCalls('choose').length;
   assert.equal(check.rows[0].canRebuild,true);assert.ok(check.rows[0].mediaProblem);
   const repaired=await job('rebuildClip',{id,audioIndex:0,confirm:true,upload:true});
   assert.equal(repaired.rows[0].mediaProblem,undefined);
   assert.ok(fs.existsSync(repaired.rows[0].out));
   assert.ok(repaired.rows[0].bili.allowResend);assert.equal(repaired.rows[0].canSelectUpload,false);
   await assert.rejects(call('uploadSelected',{ids:[id],confirm:true}));
   assert.equal(nativeCalls('choose').length,before);assert.equal(recycled(),0);break;
  }
  case 'recover':{
   const src=offline(source()),files=[src];
   const original=await job('scan',{files}),row=original.rows[0];
   assert.equal(row.canRebuild,true);
   await call('clearResults',{confirm:true});boot();
   assert.equal((await view()).hiddenClips,1);
   fs.unlinkSync(row.out);
   const rescanned=await job('scan',{files,upload:true});
   assert.equal(rescanned.rows.length,0);assert.equal(rescanned.progress.hiddenClips,1);
   assert.equal(rescanned.progress.mediaIssues,1);
   await assert.rejects(call('restoreClips',{}),/确认/);
   const found=await job('restoreClips',{confirm:true}),id=row.id;
   assert.equal(found.rows[0].id,id);assert.match(found.rows[0].mediaProblem,/成片/);
   assert.equal(found.rows[0].canSelectUpload,false);assert.equal(found.hiddenClips,0);
   await assert.rejects(call('rebuildClip',{id}),/确认/);
   const options=await call('repairOptions',{id});assert.equal(options.tracks.length,2);
   const invalid=await job('rebuildClip',{id,audioIndex:9,confirm:true});
   assert.match(invalid.notice.message,/音轨/);assert.equal(invalid.rows[0].out,row.out);
   const fixed=await job('rebuildClip',{id,audioIndex:1,confirm:true,upload:true});
   assert.equal(fixed.rows.length,1);assert.equal(fixed.rows[0].mediaProblem,undefined);
   assert.ok(fs.existsSync(fixed.rows[0].out));assert.notEqual(fixed.rows[0].out,row.out);
   assert.equal(fixed.rows[0].audioIndex,1);assert.equal(fixed.rows[0].id,id);
   assert.equal(fixed.rows[0].canSelectUpload,true);
   assert.equal(fixed.known,original.known);assert.equal(nativeCalls('choose').length,0);
   assert.equal(recycled(),0);boot();
   assert.equal((await job('scan',{files,upload:true})).progress.exported,0);
   assert.equal(nativeCalls('choose').length,0);
   fs.appendFileSync(src,'changed');
   await assert.rejects(call('repairOptions',{id}),/不符/);break;
  }
  case 'rescore':{
   const player=(await view()).player,files=[offline(source())];
   // A beta.5 export already exists on upgrade. No current API may create it.
   const sourceId=require('../player.cjs').sourceId(files[0]);
   const old={id:'legacy',boundary:true,ok:true,sure:true,title:'单曲 01',gameVersion:28,source:sourceId,
    segment:sourceId+':2000:song',layout:'SP-1P',at:3,d:24,start:0,end:5,date:'2026-12-31',
    f:files[0],out:path.join(root,'clips','【IIDX28】单曲 01.mp4'),edit:{lastFrame:300,version:multi.VERSION}};
   fs.writeFileSync(old.out,'fixture legacy video',{flag:'wx'});
   fs.writeFileSync(path.join(root,'practice.json'),JSON.stringify({
    player:{...player,capture:'all'},rows:[old],history:{},done:{}
   }));
   boot();
   const full=await view(),r=full.rows[0];
   assert.ok(r.boundary);assert.equal(full.known,0);
   assert.deepEqual(full.player,player);
   const rescanned=await job('scan',{files,upload:true});
   assert.equal(rescanned.progress.scoreOffers,1);assert.equal(rescanned.known,0);
   assert.equal(rescanned.rows[0].out,r.out);assert.equal(rescanned.rows[0].boundary,true);
   const id=r.id;assert.match((await call('repairOptions',{id})).score,/SPH HC/);
   await call('savePlayer',{player:{...player,levels:[9]}});
   assert.equal((await view()).rows[0].scoreOffer,'');
   assert.equal((await call('repairOptions',{id})).score,'');
   const blocked=await job('rebuildClip',{id,score:true,audioIndex:0,confirm:true});
   assert.match(blocked.notice.message,/等级/);assert.equal(blocked.known,0);
   await call('savePlayer',{player});
   assert.ok((await view()).rows[0].scoreOffer);
   const fixed=await job('rebuildClip',{id,score:true,audioIndex:0,confirm:true,upload:true});
   assert.equal(fixed.rows.length,1);assert.equal(fixed.rows[0].id,id);
   assert.equal(fixed.known,1);assert.ok(!fixed.rows[0].boundary);
   assert.match(fixed.rows[0].out,/SPH HC/);assert.ok(fs.existsSync(r.out));
   assert.equal(nativeCalls('choose').length,0);assert.equal(recycled(),0);break;
  }
  case 'bridge':{
   assert.equal((await view()).retention,'keep');
   await assert.rejects(mode('permanent'));
   for(const op of ['recordIdentity','recordRecycle','native','recycle','capture']){
    await assert.rejects(call(op,{t:'native',command:'recordRecycle',file:'not-a-source.mkv'}),/操作无效/);
   }
   const unrelated=offline(source()),real=source();
   await mode('afterExport');boot();
   assert.equal((await view()).retention,'afterExport');
   await begin(real,false,{mode:'keep',retention:'keep',file:unrelated});
   await assert.rejects(mode('keep'),/等本次/);
   const v=await job('finish',{owned:true,startedAt:1,file:unrelated,files:[unrelated],upload:true});
   assert.equal(v.retentionLatest.file,real.file);
   assert.equal(nativeCalls('recordIdentity').length,1);
   assert.equal(nativeCalls('recordIdentity')[0].file,real.file);
   assert.equal(nativeCalls('choose').length,0);assert.equal(recycled(),1);
   assert.ok(!JSON.stringify(v).includes('opaque-'));
   break;
  }
  case 'saveExport':{
   await mode('afterExport');fault='export';
   const v=await record(source(['pass','pass']),true);
   assert.equal(fault,'');assert.equal(recycled(),0);
   assert.equal(v.rows.filter(r=>r.out).length,2);
   assert.equal(nativeCalls('choose').length,1);
   const failed=v.rows.find(r=>r.title.endsWith('-0')),passed=v.rows.find(r=>r.title.endsWith('-1'));
   assert.equal(failed.bili?.phase,undefined);
   assert.equal(passed.bili?.phase,'ready');
   break;
  }
  case 'ownership':{
   await mode('afterExport');
   assert.equal((await begin(source(['pass'],{external:true}))).owner,false);
   assert.equal(nativeCalls('StartRecord').length,0);
   assert.equal((await begin(source(['pass'],{startInterrupted:true}))).owner,false);
   assert.equal(nativeCalls('StopRecord').length,0);
   await begin(source());activeSocket.event('STOPPED',next.file);
   assert.equal((await view()).owner,false);
   const error=await job('finish');assert.equal(error.progress.status,'error');
   assert.equal(nativeCalls('StopRecord').length,0);
   for(const prop of [{doubleStop:offline(source())},{restartDuringStop:true},{other:offline(source())}]){
    const v=await record(source(['pass'],prop),true);
    assert.equal(v.progress.status,'error');assert.equal(v.progress.exported,0);
   }
   assert.equal(nativeCalls('scan').length,0);assert.equal(nativeCalls('recordIdentity').length,0);
   assert.equal(nativeCalls('choose').length,0);assert.equal(recycled(),0);
   break;
  }
  case 'confirmation':{
   await mode('afterExport');
   for(const opts of [{noEventPath:true},{noReplyPath:true}]){
    const v=await record(source(['pass'],opts),true);
    assert.equal(v.progress.exported,1);assert.equal(v.retentionLatest.status,'retained');
   }
   assert.equal(nativeCalls('recordIdentity').length,0);
   assert.equal(nativeCalls('choose').length,0,'A one-sided stop path may only be edited');
   await record(source());assert.equal(recycled(),1);break;
  }
  case 'export':{
   const old=await record(source());
   assert.equal(old.retentionLatest.mode,'keep');assert.equal(old.progress.exported,1);
   assert.equal(recycled(),0);await mode('afterExport');
   const s=source(['pass','miss','pass']),v=await record(s,true);
   assert.equal(v.progress.exported,2);assert.equal(v.progress.skipped,1);assert.equal(recycled(),1);
   const types=events.filter(e=>e.file===s.file||['recordRecycle','choose'].includes(e.kind)).map(e=>e.kind);
   assert.deepEqual(types,['StartRecord','StopRecord','recordIdentity','scan','validated','validated','recordRecycle','choose','choose']);
   assert.ok(nativeCalls('choose').every(q=>q.file!==old.rows[0].out));
   assert.ok(v.rows.filter(r=>r.out).every(r=>fs.existsSync(r.out)&&fs.existsSync(r.out.slice(0,-4)+'.json')));
   const another=await record(source(['pass','steady']));
   assert.equal(another.progress.exported,1);assert.equal(recycled(),2);break;
  }
  case 'issues':{
   await mode('afterExport');
   for(const [kinds,overrides] of [[[]],[['miss']],[['pass','exception']],[['pass','unknown']],[['pass','unclear']],
    [['pass','error']],[['pass','pass'],{encodeError:1}],[['pass','pass'],{validationError:1}],
    ...['badVideo','decodeError','short','fatal','unresolved','cancel'].map(x=>[['pass'],{[x]:true}])]){
    const s=source(kinds,overrides),v=await record(s);
    assert.equal(v.retentionLatest.status,'retained',JSON.stringify([kinds,overrides]));
    assert.equal(v.retentionLatest.file,s.file);assert.equal(recycled(),0);
   }
   break;
  }
  case 'offline':{
   await mode('afterUpload');
   const files=[offline(source()),offline(source(['pass','error']))];
   const v=await job('scan',{files,upload:true,owned:true,startedAt:1,ticket:{},retention:'afterExport'});
   assert.equal(v.progress.exported,2);assert.equal(nativeCalls('choose').length,2);
   assert.equal(v.retentionLatest,null);assert.equal(nativeCalls('recordIdentity').length,0);
   await job('scan',{files,upload:true});
   assert.equal(nativeCalls('choose').length,2);assert.equal(recycled(),0);break;
  }
  case 'resume':{
   await mode('afterUpload');transfer=['ready','blocked'];
   const v=await record(source(['pass','miss','pass']),true);
   assert.equal(v.retentionLatest.confirmed,1);assert.equal(v.retentionLatest.total,2);
   assert.equal(v.retentionLatest.status,'waiting');assert.equal(recycled(),0);
   await mode('keep');boot();assert.equal(recycled(),0);
   const resume=await job('resume');
   assert.equal(resume.retention,'keep');assert.equal(resume.retentionLatest.status,'recycled');
   assert.equal(nativeCalls('choose').length,3);assert.equal(recycled(),1);
   boot();await assert.rejects(call('resume'));assert.equal(recycled(),1);break;
  }
  case 'verify':
  case 'persistence':{
   await mode('afterUpload');transfer=['review'];
   const v=await record(source(),true);const id=v.rows[0].id;
   assert.equal(v.rows[0].phase,'review');assert.equal(recycled(),0);
   selected.set(id,'ready');
   if(which==='persistence')fault='persist';
   const reviewed=await job('verify',{id});
   if(which==='persistence'){
    assert.match(reviewed.notice?.message||'',/fixture practice write failed/);
    assert.equal(JSON.parse(fs.readFileSync('practice.json')).rows[0].bili.phase,'review');
    assert.equal(recycled(),0,'A failed receipt write cannot unlock recycling');
   }else{
    assert.equal(reviewed.rows[0].phase,'ready');assert.equal(recycled(),1);
    await job('verify',{id});assert.equal(recycled(),1);
   }
   assert.equal(nativeCalls('choose').length,1);break;
  }
  case 'handled':{
   await mode('afterUpload');transfer=['uncertain'];
   const v=await record(source(),true),id=v.rows[0].id;
   assert.equal(v.rows[0].phase,'uncertain');assert.equal(recycled(),0);
   await call('handled',{id});boot();await call('clearResults',{confirm:true});
   assert.equal((await view()).rows.length,0);assert.equal(recycled(),0);
   assert.equal((await view()).retentionLatest.status,'waiting');
   const off=await record(source(),false);assert.equal(off.retentionLatest.status,'retained');
   await job('upload',{id:off.rows[0].id});assert.equal(recycled(),0);break;
  }
  case 'replacement':{
   await mode('afterUpload');transfer=['blocked'];
   const s=source();await record(s,true);
   fs.renameSync(s.file,s.file+'.old');local(s.file,'same name, other bytes');
   const v=await job('resume');assert.equal(v.retentionLatest.status,'retained');assert.equal(recycled(),0);
   await mode('afterExport');fault='bin';
   const refused=await record(source());assert.equal(refused.retentionLatest.status,'retained');
   assert.equal(recycled(),1);fault='';boot(true);await mode('afterUpload');
   const localUpload=await record(source(),true);assert.equal(localUpload.retentionLatest.status,'retained');
   assert.equal(recycled(),1);
   await mode('afterExport');assert.equal((await record(source())).retentionLatest.status,'recycled');
   assert.equal(recycled(),2);break;
  }
 }
}
