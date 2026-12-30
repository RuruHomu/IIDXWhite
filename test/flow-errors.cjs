'use strict';
// Optional real-media fault injection. Replace only the final encoder process
// inside this local test case. Capture reads, recognition and cuts are real.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const cp=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {sourceFor}=require('./media-source.cjs');
const prior=require('./v2/practice.json'),known=prior.rows.find(r=>r.chart==='SPL'&&r.out);
const source=sourceFor(known,prior),exe=path.join(__dirname,'../ffmpeg.exe');
const tag='fault-'+require('node:crypto').randomUUID().slice(0,12);
process.env.IIDX_TEST='obs';process.env.IIDX_OBS_CASE=tag;process.env.IIDX_NO_UPLOAD='1';
delete process.env.IIDX_DRY_RUN;
const root=path.join(__dirname,'obs','cases',tag);
assert.ok(!fs.existsSync(root));
const app=require('../assistant.cjs'),spawn=cp.spawn;
assert.equal(process.cwd(),root);
const input=path.join(root,'fault.mp4');
let mode,count=0;
cp.spawn=function(command,args,opts){
 if(command!==exe||!args.includes('-progress'))return spawn(command,args,opts);
 const tmp=path.resolve(args.at(-1));
 assert.equal(path.dirname(tmp),path.join(root,'clips'));
 assert.match(path.basename(tmp),/^\.iidx-.*\.part\.mp4$/);
 count++;fs.writeFileSync(tmp,'incomplete output',{flag:'wx'});
 if(mode==='cancel')return spawn(process.execPath,['-e','setTimeout(()=>{},15000)'],opts);
 return spawn(exe,['-nostdin','-v','error','-f','missing-test-format','-i','pipe:0','-f','null','-'],opts);
};
async function run(){
 cp.execFileSync(exe,['-nostdin','-v','error','-n','-ss','1404','-i',source,'-t','149',
  '-map','0:v:0','-map','0:a:0','-c','copy',input],{windowsHide:true});
 const original=fs.statSync(input).size;
 for(mode of ['cancel','fail']){
  const before=count,start=Date.now();let cancelled=false;
  await app.act({op:'scan',files:[input],upload:true});
  while(app.view().busy){
   if(mode==='cancel'&&!cancelled&&count>before){
    assert.equal(app.view().progress.stage,'encode');
    await app.act({op:'cancel'});cancelled=true;
   }
   if(Date.now()-start>180000)throw Error('故障模拟超时');
   await delay(40);
  }
  const {progress:p,rows,notice,noUpload}=app.view();
  console.log('mode',mode,{status:p.status,summary:p.message,reason:notice?.message});
  assert.equal(count,before+1);
  assert.ok(noUpload&&!p.upload);
  assert.equal(rows.length,1);assert.equal(rows[0].key,known.key);
  assert.equal(p.exported,0);assert.ok(!rows[0].out);
  assert.deepEqual(app.state.history,{});
  assert.deepEqual(fs.readdirSync(path.join(root,'clips')),[]);
  assert.equal(fs.statSync(input).size,original);
  if(mode==='cancel'){
   assert.ok(cancelled);assert.equal(p.status,'cancelled');assert.equal(p.failed,0);
  }else{
   assert.equal(p.failed,1);assert.equal(notice.type,'error');assert.match(notice.message,/编码|导出/);
   assert.equal(p.status,'error');assert.doesNotMatch(notice.message,/missing-test-format/);
   assert.ok(app.view().logs.some(line=>line.includes('missing-test-format')));
  }
 }
 fs.unlinkSync(input);
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{cp.spawn=spawn;return app.close()});
