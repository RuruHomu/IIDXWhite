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
for(const id of ['obsLaunch','obsPasswordHelp','obsRemember','obsChange','obsClear','groupRules','groupByLevel','groupFallback','sakura','pickFiles','retentionMode','saveRetention','retentionLog',
 'restoreClips','auditClips','repairDialog','repairTrack','repairConfirm','uploadRoute','endLabel',
 'markPublished','publicationDialog','publicationList','publicationAll','publicationConfirm','undoPublished',
 'clipFilters','clipsPending','clipsPublished','clipsAll','toastUndo','all','skipped','skippedLabel'])
 assert.ok(html.includes('id="'+id+'"'),id);
assert.ok(!html.includes('captureMode')&&html.includes('<title>IIDX录像助手</title>'));
const {settings,historyKey}=require(path.join(source,'player.cjs'));
assert.deepEqual(settings({capture:'all',side:'2P',levels:[8]}),settings({side:'2P',levels:[8]}));
const {meta}=require(path.join(source,'bili.cjs'));
assert.equal(meta({gameVersion:34,dan:'SP七段',pass:true},{}).title,'【IIDX34】SP七段通过');
assert.ok(html.includes('saveUploadDefault')&&html.includes('exportSkipped'));
const pref={join:true,groupMode:'level',groupRules:[{level:12,group:'IIDX-12'},{level:11,group:'IIDX-11'}]};
// Check the final staged modules and platform discriminator, not the
// checkout. A missing data file must fail here even on a blank profile.
const inf=require(path.join(source,'inf-reader.cjs'));
const infRank=require(path.join(source,'inf-class.cjs'));
assert.equal(typeof require(path.join(source,'inf-result.cjs')).readResult,'function');
assert.equal(typeof require(path.join(source,'inf-course.cjs')).refine,'function');
const blank=Buffer.alloc(640*360);
assert.ok(!inf.isIntro(blank)&&!infRank.selection(blank)&&!infRank.report(blank));
const play={gameVersion:'INF',key:'demo-SPA',title:'示例曲',chart:'SPA',level:12,lamp:2,dj:'AA'};
assert.notEqual(historyKey(play),historyKey({...play,gameVersion:34}));
const testSong=meta(play,pref);
assert.equal(testSong.group,'IIDX-12');assert.equal(testSong.title,'【IIDX INFINITAS】示例曲 SPA EXC');
assert.ok(testSong.desc.includes('INFINITAS')&&!testSong.autoPublish);
assert.equal(meta({gameVersion:'INF',dan:'SP十段',pass:true},pref).title,'【IIDX INFINITAS】SP十段通过');
assert.ok(html.includes('infLamp')&&html.includes('INFINITAS'));
for(let gameVersion=22;gameVersion<=34;gameVersion++){
 for(const level of [11,12,undefined]){
  const value=meta({gameVersion,boundary:true,title:'单曲 01',level},pref);
  assert.equal(value.group,level?'IIDX-'+level:'');
  assert.equal(value.title,'【IIDX'+gameVersion+'】单曲 01');
  const lv=level||8;
  const scored=meta({gameVersion,chart:'SPH',level:lv,lamp:-2,title:'示例曲',score:1012,dj:'AA',bp:0},pref);
  assert.equal(scored.title,'【IIDX'+gameVersion+'】示例曲 SPH C');
  assert.equal(scored.group,level?'IIDX-'+lv:'');
  assert.ok(scored.desc.includes('难度：SPH '+lv+' 级')&&scored.desc.includes('通关：CLEAR')&&scored.desc.includes('BP：0'));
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
    assert.equal(v.retention,'keep');
    assert.deepEqual(v.uploadDefaults,{offline:false,record:false});
    assert.equal(v.rows.length,0);
   assert.equal(v.obsCredential.saved,false);
   assert.equal(v.obsCredential.temporary,false);
   assert.equal(v.obsCredential.stored,false);
   assert.ok(!('password' in v.obsCredential));
    ask(2,'saveRetention',{retention:'afterUpload'});
   }else if(id===2){
    ask(3,'view');
   }else if(id===3){
    assert.equal(v.retention,'afterUpload');
    ask(4,'saveRetention',{retention:'keep'});
   }else if(id===4){
    ask(5,'selfcheck',{software:true});
   }else if(id===5){
    assert.ok(v.ok&&v.ffmpeg&&v.ffprobe&&v.noUpload&&v.codec==='libx264');
    assert.deepEqual(v.ocr,['jpn','eng']);
    fs.writeFileSync(path.join(lab,'engine-verified.json'),JSON.stringify({...v,winFormsTest:false,editionRouteChecks:78,infSongAndCourse:true,retentionSettings:true},null,2));
    success=true;break;
   }else throw Error('Unexpected reply');
  }
 }finally{
  child.stdin.end();
  const [code]=await closed;clearTimeout(timer);
  assert.ok(success&&code===0,errors||'Engine did not complete');
 }
 console.log('Offline engine verified. 78 routing checks, retention settings, media, charts and OCR. No WinForms window.');
})().catch(e=>{console.error(e);process.exitCode=1});
