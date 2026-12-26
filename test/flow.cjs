'use strict';
// End-to-end offline regression. Use the source video, NOT an annotated
// result image. Test job has its own database and can never reach upload.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
process.env.IIDX_TEST='v2';
delete process.env.IIDX_DRY_RUN;
const app=require('../assistant.cjs');
const {checkOutput}=require('../boundaries.cjs');
const known=app.state.rows.find(r=>r.chart==='SPL'&&r.out);
const parent=path.join(__dirname,'boundaries');
const sandbox=fs.mkdtempSync(path.join(parent,'flow-'));
process.chdir(sandbox);
fs.mkdirSync('clips');
const input=path.join(sandbox,'session.mp4');
async function run(){
  Object.assign(app.state,{history:{},rows:[],done:{},pending:[]});
  console.log('本地回归目录',sandbox);
  execFileSync(path.join(__dirname,'../ffmpeg.exe'),['-v','error','-nostdin','-ss',String(Math.floor(known.start)-4),'-i',known.f,'-t',String(Math.ceil(known.end-known.start)+8),'-map','0:v:0','-map','0:a:0','-c','copy',input],{windowsHide:true});
  await app.scan(input,'2026-12-25');
  const [r]=app.state.rows;
  assert.equal(app.state.rows.length,1);
  assert.equal(r.key,known.key);
  assert.equal(r.chart,'SPL');assert.equal(r.lamp,1);
  assert.ok(r.ok&&r.out);
  assert.equal(path.basename(r.out),"【IIDX34】Flash Back 90's SPL HC.mp4");
  assert.equal(await checkOutput(r.out,r.edit),undefined);
  assert.equal(app.state.history[r.key],1);
  assert.equal(app.report()[r.date]['成片'],1);
  await assert.rejects(app.scan(input),/此录像已扫描/);
  assert.equal(app.state.rows.length,1);
  console.log('自动扫描、切点定位、导出、灯表、重复导入检查通过',r.edit);
  // Only remove the temporary media created by this process. Keep the report.
  for (const f of [input,r.out]) {
    const p=path.resolve(f);
    if(!p.startsWith(sandbox+path.sep) || path.extname(p)!=='.mp4')throw Error('不安全的测试路径');
    fs.unlinkSync(p);
  }
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(app.close);
