'use strict';
// End-to-end offline regression against a uniquely named local-only case.
// Keep the old practice snapshots and user media untouched.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {sourceFor}=require('./media-source.cjs');
const {checkOutput}=require('../boundaries.cjs');
const prior=require('./v2/practice.json'),known=prior.rows.find(r=>r.chart==='SPL'&&r.out);
const recording=sourceFor(known,prior);
process.env.IIDX_TEST='obs';
process.env.IIDX_OBS_CASE='flow-'+require('node:crypto').randomUUID().slice(0,12);
process.env.IIDX_NO_UPLOAD='1';
delete process.env.IIDX_DRY_RUN;
const sandbox=path.join(__dirname,'obs','cases',process.env.IIDX_OBS_CASE);
assert.ok(!fs.existsSync(sandbox));
const app=require('../assistant.cjs');
assert.equal(process.cwd(),sandbox);
const input=path.join(sandbox,'session.mp4');
const date='2026-12-25';
async function scan(first=false){
  await app.act({op:'scan',files:[input,input],date,upload:true});
  const start=Date.now();
  while(app.view().busy){
    if(Date.now()-start>(first?720000:120000))throw Error('离线分析检查超时');
    await delay(90);
  }
  const {progress,noUpload}=app.view();
  assert.ok(noUpload&&!progress.upload);
  assert.equal(progress.status,'done');
  assert.equal(progress.total,1);
  assert.equal(progress.percent,100);
  assert.equal(progress.exported,first?1:0);
  assert.equal(progress.failed,0);
  assert.equal(progress.skipped,first?0:1);
  if(!first)assert.match(progress.details[0].reason,/已导出/);
}
async function run(){
  assert.equal(app.state.rows.length,0);
  console.log('本地回归目录',sandbox);
  execFileSync(path.join(__dirname,'../ffmpeg.exe'),['-v','error','-nostdin','-n','-ss',String(Math.floor(known.start)-4),
    '-i',recording,'-t',String(Math.ceil(known.end-known.start)+8),'-map','0:v:0','-map','0:a:0','-c','copy',input],{windowsHide:true});
  await scan(true);
  const [r]=app.state.rows;
  assert.equal(app.state.rows.length,1);
  assert.equal(r.key,known.key);
  assert.equal(r.chart,'SPL');assert.equal(r.lamp,1);
  assert.ok(r.ok&&r.out);
  assert.equal(path.basename(r.out),"【IIDX34】Flash Back 90's SPL HC.mp4");
  assert.equal(await checkOutput(r.out,r.edit,true),undefined);
  assert.equal(app.state.history[r.key],1);
  const record=app.report();
  assert.equal(record[date].成片,1);
  assert.equal(record[date].结算,1);
  const side=r.out.replace(/\.mp4$/,'.json');
  const files=fs.readdirSync('clips').sort();
  assert.deepEqual(files,[path.basename(r.out),path.basename(side)].sort());
  const stats=()=>[input,r.out,side].map(f=>{const s=fs.statSync(f);return [s.size,s.mtimeMs]});
  const before=stats();
  for(const clear of [false,true]){
    if(clear)assert.deepEqual(await app.act({op:'clearResults',confirm:true}),{cleared:1,kept:0});
    await scan();
    assert.equal(app.state.rows.length,1);
    assert.equal(app.state.rows[0].id,r.id);
    assert.equal(app.view().rows.length,clear?0:1);
    assert.deepEqual(app.report(),record);
    assert.deepEqual(app.state.history,{[r.key]:1});
    assert.deepEqual(fs.readdirSync('clips').sort(),files);
    assert.deepEqual(stats(),before);
  }
  console.log('自动扫描、切点定位、导出、灯表、清空前后重复导入和统计检查通过',r.edit);
  // Remove only the two disposable media files made in this case. Preserve
  // the report, sidecar and database for diagnosis.
  for(const f of [input,r.out]){
    const p=path.resolve(f);
    if(!p.startsWith(sandbox+path.sep)||path.extname(p)!=='.mp4')throw Error('不安全的测试路径');
    fs.unlinkSync(p);
  }
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(app.close);
