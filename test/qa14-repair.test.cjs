'use strict';
// Windows only, opt in with IIDX_QA14_REPAIR=1. The input is the private
// 920-second assembled QA14 fixture. Discard the old audio during remux.
if(process.env.IIDX_QA14_REPAIR!=='1')return;
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path');
const {createHash}=require('node:crypto');
const {root,browserOffline}=require('./qa34/lab.cjs');
const source=path.resolve(process.env.IIDX_QA14_SOURCE||root);
const base=path.join(root,'.verify','beta5','workbench');
const fixture=path.join(root,'.verify','qa14b4','full.mp4');
const web=fs.existsSync(path.join(source,'web','workbench.html'))?path.join(source,'web'):source;
const ff=path.join(source,'ffmpeg.exe');
const exec=args=>cp.execFileSync(ff,['-nostdin','-v','error',...args],{windowsHide:true,timeout:80000});
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const stats=file=>{
 const b=exec(['-ss','75','-i',file,'-map','0:a:0','-t','1','-f','s16le','-ar','8000','-ac','1','pipe:1']);
 assert.equal(b.length,16000);
 let max=0;
 for(let i=0;i<b.length;i+=2)max=Math.max(max,Math.abs(b.readInt16LE(i)));
 return max;
};
test('B5 · actual four-track course, two audio streams, local repair, clear, recover and rescan in the offline workbench',{timeout:240000},async t=>{
 fs.mkdirSync(base,{recursive:true});
 const dir=fs.mkdtempSync(path.join(base,'course-')),file=path.join(dir,'双音轨测试.mkv');
 const old=process.cwd();
 assert.equal(fs.realpathSync.native(dir).toLowerCase(),dir.toLowerCase());
 t.after(()=>{
  process.chdir(old);
  assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^course-[\w-]+$/);
  assert.equal(fs.realpathSync.native(dir).toLowerCase(),dir.toLowerCase());
  fs.rmSync(dir,{recursive:true,force:false,maxRetries:3});
 });
 exec(['-n','-i',fixture,'-f','lavfi','-i','anullsrc=r=16000:cl=stereo','-f','lavfi','-i','anoisesrc=r=16000:seed=21:a=0.08',
  '-t','755','-map','0:v:0','-map','1:a:0','-map','2:a:0','-map_metadata','-1','-c:v','copy','-c:a','pcm_s16le',
  '-metadata:s:a:0','title=Silent','-metadata:s:a:1','title=Game',file]);
 const original=hash(file);
 for(const k of Object.keys(process.env))if(/^IIDX_/i.test(k))delete process.env[k];
 Object.assign(process.env,{IIDX_DESKTOP:'1',IIDX_DATA:dir,IIDX_HEADLESS:'1',IIDX_NO_UPLOAD:'1',CUDA_VISIBLE_DEVICES:'-1'});
 const browser=await browserOffline(),errors=[],ops=[];
 const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:1130,height:775}});
 const app=require(path.join(source,'assistant.cjs'));
 t.after(async()=>{await app.close();await browser.close()});
 assert.equal(app.view().noUpload,true);assert.equal(app.view().rows.length,0);
 await context.route('**/*',r=>{
  const url=new URL(r.request().url());
  if(url.origin==='https://iidx.local'&&['/workbench.html','/mascot.png'].includes(url.pathname))
   return r.fulfill({path:path.join(web,url.pathname.slice(1)),contentType:url.pathname.endsWith('png')?'image/png':'text/html; charset=utf-8'});
  errors.push(url.href);return r.abort();
 });
 await context.routeWebSocket('**/*',ws=>{errors.push(ws.url());ws.close()});
 const p=await context.newPage();p.setDefaultTimeout(9000);
 p.on('pageerror',e=>errors.push(e.message));
 const safe=new Set(['view','list','changelog','daily','scan','repairOptions','clearResults','rebuildClip','restoreClips','auditClips']);
 await p.exposeFunction('askApp',async body=>{
  if(body.op==='pick')return [file];
  if(!safe.has(body.op)){errors.push('unexpected '+body.op);throw Error(body.op)}
  if(body.op==='scan'){assert.deepEqual(body.files,[file]);assert.ok(!body.upload)}
  if(!['view','list'].includes(body.op))ops.push(body.op);
  return app.act(body);
 });
 await p.addInitScript(()=>{
  let onmessage;
  window.chrome.webview={
   addEventListener(k,fn){if(k==='message')onmessage=fn},
   async postMessage({id,body}){
    const data={t:'reply',id};
    try{data.value=await window.askApp(body)}catch(e){data.error=e.message}
    onmessage({data});
   }
  };
 });
 const nav=where=>p.locator('#nav [data-tab="'+where+'"]').click();
 const picture=key=>p.screenshot({path:path.join(base,key+'.png'),animations:'disabled'});
 const accepted=async id=>{await p.click(id);await p.click('#confirmYes')};
 try{
  await p.goto('https://iidx.local/workbench.html');
  await p.waitForFunction(()=>typeof latest!=='undefined'&&latest?.desktop);
  await p.click('#pickFiles');await p.click('#scan');
  await p.waitForFunction(()=>latest?.progress&&latest.progress.status!=='running'&&!latest.busy,null,{timeout:130000});
  const v=app.view();
  assert.equal(v.progress.exported,1,JSON.stringify(v.progress).slice(-1100));
  const first=v.rows.find(r=>r.out);assert.ok(first.dan&&first.pass);
  assert.equal(first.edit.games,4);assert.match(first.audioWarning,/声音/);
  assert.equal(stats(first.out),0);const before=hash(first.out);
  await nav('成片');await p.getByRole('button',{name:'检查音轨'}).waitFor();
  await picture('warning');
  await p.getByRole('button',{name:'检查音轨'}).click();
  await p.selectOption('#repairTrack','1');
  assert.match(await p.innerText('#repairTrack'),/Game/);
  await picture('track');
  await p.click('#repairConfirm');
  await p.waitForFunction(out=>!latest.busy&&latest.rows.some(r=>r.out&&r.out!==out),first.out,{timeout:60000});
  const fixed=app.view().rows.find(r=>r.out),peak=stats(fixed.out);
  assert.equal(fixed.id,first.id);assert.equal(fixed.audioIndex,1);
  assert.ok(!fixed.audioWarning&&peak>100);assert.equal(hash(first.out),before);
  const kept=hash(fixed.out);
  await accepted('#clearResults');
  await p.waitForFunction(()=>latest.hiddenClips===1);
  assert.match(await p.innerText('#results'),/已隐藏/);
  assert.doesNotMatch(await p.innerText('#results'),/暂无成片/);
  assert.ok(await p.isVisible('#restoreClips.main'));
  await picture('cleared');
  await accepted('#restoreClips');
  await p.waitForFunction(()=>!latest.busy&&latest.rows.some(r=>r.out));
  await p.click('#auditClips');
  await p.waitForFunction(()=>!latest.busy&&latest.notice?.message.includes('已检查'));
  assert.ok(!app.view().rows.find(r=>r.out).mediaProblem);
  await picture('recovered');
  await nav('离线剪辑');
  if(!await p.inputValue('#files'))await p.click('#pickFiles');
  await p.click('#scan');
  await p.waitForFunction(()=>latest?.progress&&latest.progress.status!=='running'&&!latest.busy,null,{timeout:60000});
  const after=app.view();
  assert.equal(after.progress.failed,0);assert.equal(after.progress.exported,0);
  assert.equal(after.rows.filter(r=>r.out).length,1);assert.equal(after.known,0);assert.equal(after.rows.find(r=>r.out).id,first.id);
  assert.equal(app.state.pending.length,0);assert.equal(hash(first.out),before);assert.equal(hash(fixed.out),kept);
  assert.equal(hash(file),original);assert.deepEqual(errors,[]);
  assert.equal(ops.filter(x=>x==='scan').length,2);
  fs.writeFileSync(path.join(base,'result.json'),JSON.stringify({version:v.version,seconds:first.end-first.start,peak,ops,
   games:first.edit.games,firstRetained:true,sourceRetained:true,rows:1,reexported:after.progress.exported,network:0},null,2));
 }catch(e){
  console.error('Operations',ops,'UI errors',errors,'notice',app.view().notice?.message,'status',app.view().busy);
  await picture('failure').catch(()=>{});throw e;
 }
});
