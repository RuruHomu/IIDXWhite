'use strict';
// Solely local test video, generated into this process's own temporary folder.
// No real user recording, login, recording backend or desktop UI is needed.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path');
const wait=require('node:timers/promises').setTimeout;
const source=path.resolve(process.env.IIDX_QA14_SOURCE||path.join(__dirname,'../..'));
const ff=path.join(source,'ffmpeg.exe');
test('B8 · 估算片段需确认，导出验证首尾解码及已知锚点，同一记录不可重复导出',
 {skip:process.platform!=='win32'||!fs.existsSync(ff),timeout:60000},async t=>{
  const dir=fs.mkdtempSync(path.join(__dirname,'run-estimate-'));
  const original=process.cwd(),movie=path.join(dir,'input.mp4');
  const clips=path.join(dir,'clips');
  assert.equal(fs.realpathSync.native(dir).toLowerCase(),dir.toLowerCase());
  let app;
  t.after(async()=>{
   await app?.close();
   process.chdir(original);
   assert.equal(path.dirname(dir),__dirname);
   assert.match(path.basename(dir),/^run-estimate-[a-z0-9]+$/i);
   assert.equal(fs.realpathSync.native(dir).toLowerCase(),dir.toLowerCase());
   if(fs.existsSync(clips)){
    for(const name of fs.readdirSync(clips)){
     assert.match(name,/^【IIDX(?:34|31)】单曲实录 [\d -]+\.(?:mp4|json)$/u);
     fs.unlinkSync(path.join(clips,name));
    }
    fs.rmdirSync(clips);
   }
   for(const name of ['input.mp4','practice.json','practice.previous.json','daily.csv','areas.json','songs.json']){
    const f=path.join(dir,name);if(fs.existsSync(f))fs.unlinkSync(f);
   }
   fs.rmdirSync(dir);
  });
  cp.execFileSync(ff,['-nostdin','-n','-v','error','-f','lavfi','-i','color=white:s=320x180:r=30',
   '-f','lavfi','-i','anoisesrc=r=16000:seed=8:a=0.08','-t','15','-map','0:v','-map','1:a',
   '-c:v','libx264','-preset','ultrafast','-threads','1','-c:a','aac',movie],{windowsHide:true,timeout:12000});
  const lib=name=>require(path.join(source,name+'.cjs'));
  const player=lib('player'),uid=player.sourceId(movie);
  const versions=[lib('boundaries').CUT_VERSION,lib('generations').VERSION];
  const rows=versions.map((version,i)=>({
   id:'edge'+i,f:movie,d:15,at:6+7*i,start:1+7*i,end:7+7*i,segment:'part'+i,source:uid,
   gameVersion:i?31:34,date:'2027-01-01',lamp:-1,sure:false,ok:false,
   edit:{version,gameStart:2+7*i,warning:'未找到完整进场黑屏，'+(i?'未能确认结算结束转场':'未找到参考转场末帧')}
  }));
  for(const k of Object.keys(process.env))if(/^IIDX_/i.test(k))delete process.env[k];
  Object.assign(process.env,{IIDX_DESKTOP:'1',IIDX_DATA:dir,IIDX_HEADLESS:'1',IIDX_NO_UPLOAD:'1',CUDA_VISIBLE_DEVICES:'-1'});
  fs.writeFileSync(path.join(dir,'practice.json'),JSON.stringify({rows,uploadDefaults:{offline:true,record:true}}));
  app=lib('assistant');
  assert.ok(app.view().noUpload);
  const before=structuredClone(app.state.history);
  for(const {id,gameVersion} of rows){
   const view=()=>app.view().rows.find(r=>r.id===id);
   const exportOne=confirmEstimated=>app.act({op:'exportSkipped',id,confirm:true,confirmEstimated});
   assert.equal(view().estimatedRange,true);
   await assert.rejects(exportOne(false),/估算/);
   assert.ok(!view().out);
   await exportOne(true);
   while(app.view().busy)await wait(25);
   const r=view();
   assert.ok(r.out,app.view().notice?.message);
   assert.equal(path.dirname(r.out),clips);
   assert.ok(r.estimatedRange&&r.manualExport&&!r.bili&&!r.uploaded&&!r.phase);
   const check=lib(gameVersion===34?'boundaries':'generations').checkOutput;
   assert.match(await check(r.out,{...r.edit,blackStart:0},true,true),/首帧未保留黑屏/);
   assert.equal(JSON.parse(fs.readFileSync(r.out.replace(/\.mp4$/,'.json'),'utf8')).autoPublish,false);
   await assert.rejects(exportOne(true),/该片段已处理|已导出/);
  }
  assert.equal(fs.readdirSync(clips).length,4);
  assert.deepEqual(app.state.history,before);
  assert.deepEqual(app.state.pending,[]);
  assert.equal(player.sourceId(movie),uid);
 });
