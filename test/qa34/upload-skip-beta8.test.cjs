'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {desktop,disposable,browserOffline,root}=require('./lab.cjs');
const source=process.env.IIDX_QA14_SOURCE||root;
const {meta,newExports,DeliveryQueue}=require(path.join(source,'bili.cjs'));
const player=require(path.join(source,'player.cjs'));
const off={offline:false,record:false};
let browser;
after(async()=>{await browser?.close()});
const nav=(p,label)=>p.locator('#nav [data-tab="'+label+'"]').click();
const open=async(t,data)=>desktop(t,browser??=await browserOffline(),{
 source,viewport:{width:1214,height:930},scale:1,data
});
const snap=async(p,name)=>{
 if(process.env.IIDX_B8_SHOTS!=='1')return;
 const dir=path.join(root,'.verify','beta8','evidence');fs.mkdirSync(dir,{recursive:true});
 await p.screenshot({path:path.join(dir,name+'.png'),animations:'disabled'});
};
const flip=async(p,entry)=>{
 await nav(p,entry);
 await p.click('#auto');await p.waitForFunction(()=>!working&&!savingUpload);
 assert.equal(await p.innerText('#err'),'');
};
test('B8 · 两个入口独立保存，跨进程保留开启与关闭，升级自动投稿先确认所有入口',async t=>{
 const lab=await open(t,{rows:[],history:{chart:1},pending:[]}),{p}=lab;
 p.setDefaultTimeout(8000);
 assert.deepEqual((await lab.view()).uploadDefaults,off);
 await flip(p,'开练');assert.deepEqual(lab.saved().uploadDefaults,{offline:false,record:true});
 await lab.restart();await nav(p,'开练');
 assert.ok(await p.isChecked('#auto'));
 assert.match(await p.innerText('#deliveryHint'),/已记住/);
 await snap(p,'开练记忆');
 await nav(p,'离线剪辑');assert.ok(!await p.isChecked('#auto'));
 await flip(p,'离线剪辑');await lab.restart();await nav(p,'离线剪辑');
 assert.ok(await p.isChecked('#auto'));
 await nav(p,'设置');await p.click('#settingsPublish');await p.check('#autoPublish');
 await p.click('#savePublish');assert.match(await p.innerText('#confirmText'),/离线剪辑、开练.*直接提交/);
 await snap(p,'自动发布确认');await p.click('#confirmNo');
 assert.equal((await lab.view()).publish.autoPublish,false);
 await p.click('#savePublish');await p.click('#confirmYes');
 await p.waitForFunction(()=>latest.publish.autoPublish&&!writingPrefs);
 assert.deepEqual(lab.saved().uploadDefaults,{offline:true,record:true});
 await flip(p,'离线剪辑');await lab.restart();
 await nav(p,'离线剪辑');assert.equal(await p.isChecked('#auto'),false);
 await nav(p,'开练');assert.match(await p.innerText('#uploadRoute'),/上传并自动发布/);
 await flip(p,'开练');await lab.restart();
 assert.deepEqual((await lab.view()).uploadDefaults,off);
 assert.deepEqual(lab.saved().history,{chart:1});
 assert.ok(lab.ops.every(o=>o.op==='saveUploadDefault'||o.op==='savePublish'));
});
test('B8 · 拒绝错误类型、过期投稿方式和不完整确认，强制本地模式不更改偏好',async t=>{
 const {ask,view,boot}=await disposable(t,{source,data:{rows:[],uploadDefaults:{record:1,offline:'true'}}});
 assert.deepEqual((await view()).uploadDefaults,off);
 const toggle={op:'saveUploadDefault',entry:'offline',enabled:true,autoPublish:false};
 for(const changes of [{entry:'other'},{enabled:'true'},{autoPublish:true}]){
  await assert.rejects(ask({...toggle,...changes}),/开关|投稿方式/);
 }
 await ask(toggle);await ask({...toggle,entry:'record'});
 await assert.rejects(ask({op:'savePublish',publish:{autoPublish:true},confirmUploads:{offline:true}}),/范围/);
 await boot();assert.deepEqual((await view()).uploadDefaults,{offline:true,record:true});
 assert.equal((await view()).publish.autoPublish,false);
 const local=await disposable(t,{source,localOnly:true,data:{rows:[],uploadDefaults:{offline:true,record:true}}});
 assert.deepEqual((await local.view()).uploadDefaults,off);
 await assert.rejects(local.ask(toggle),/仅本地/);
 await local.ask({op:'saveRetention',retention:'keep'});
 assert.deepEqual(local.saved().uploadDefaults,{offline:true,record:true});
});
test('B8 · 主记录损坏回退旧备份时不恢复可能已撤销的自动投稿权限',async t=>{
 const lab=await disposable(t,{source,data:{rows:[],history:{key:1},publish:{autoPublish:true},uploadDefaults:{record:true}}});
 await lab.ask({op:'saveUploadDefault',entry:'record',enabled:false});
 const dir=path.dirname(lab.folder),file=path.join(dir,'practice.json');
 assert.equal(path.dirname(dir),__dirname);assert.match(path.basename(dir),/^run-[A-Za-z0-9_-]+$/);
 fs.writeFileSync(file,'{"bad"');
 try{
  await lab.boot();const v=await lab.view();
  assert.deepEqual(v.uploadDefaults,off);assert.equal(v.publish.autoPublish,false);
  assert.match(v.notice.message,/恢复.*自动上传.*已关闭/);
  assert.deepEqual(lab.saved().history,{key:1});
  await lab.boot();assert.deepEqual((await lab.view()).uploadDefaults,off);
 }finally{
  for(const name of fs.readdirSync(dir))if(/^practice\.json\.\d+\.bak$/.test(name))fs.unlinkSync(path.join(dir,name));
 }
});
const skipped=(i,f,title,reason='灯色不符')=>({
 id:'skip-'+i,f,source:'fixture-src',segment:'fixture:'+i,at:5400-i*160,start:5265-i*160,end:5402-i*160,
 d:6000,gameVersion:34,title,key:title?'chart-'+i:undefined,chart:title?'SPA':undefined,level:12,
 lamp:title?-3:-1,date:'2027-01-01',side:'1P',decision:{reason},ok:!!title,sure:!!title,edit:{gameStart:5266-i*160}
});
test('B8 · 跳过列表逐首操作、缺少原片和重复记录保护，宽窄窗口均不越界',async t=>{
 const dir=fs.mkdtempSync(path.join(__dirname,'run-skip-'));
 const f=path.join(dir,'示例录像 2027-01-01.mp4');
 fs.writeFileSync(f,'stat only');
 t.after(()=>{fs.unlinkSync(f);fs.rmdirSync(dir)});
 const rows=['','LAST DAY','INHERITANCE','Kailua','Kailua','i-ii','HELL SCAPER -Last Escape Remix-','少年A','月光','Go Beyond!!']
  .map((title,i)=>skipped(i,f,title,i===0?'灯色未能确定':i%4===3?'等级不符':'灯色不符'));
 rows[8].ok=false;rows[8].edit.warning='未找到完整进场黑屏，未找到参考转场末帧';
 rows[8].decision.reason=rows[8].edit.warning;
 const partial=skipped(10,f,'缺少游玩画面');
 partial.ok=false;partial.edit.warning='游玩与结算画面不完整';
 rows.push(partial);
 rows.push(skipped(11,path.join(dir,'旧录像.mp4'),'Howling'),{...skipped(12,f,'不完整'),start:null},
  {...skipped(13,f,'') ,dan:'段位认定',pass:false,decision:{reason:'段位未合格'}},skipped(14,f,'重复编号'),skipped(14,f,'重复编号'));
 const lab=await open(t,{rows:rows.reverse(),uploadDefaults:{offline:true,record:true}}),{p}=lab;
 p.setDefaultTimeout(7500);await nav(p,'成片');await p.click('#all summary');
 await p.waitForFunction(()=>document.getElementById('skipped').innerText.includes('原录像缺失'));
 assert.equal(await p.locator('#skipped button').count(),10);
 assert.match(await p.innerText('#skipped'),/未找到可用的起止.*|未确认完整段位/);
 assert.match(await p.innerText('#skipped'),/有效记录/);
 assert.match(await p.innerText('#skipped'),/片段未通过校验/);
 assert.match(await p.innerText('#skipped'),/起止为估算/);
 await p.setViewportSize({width:1214,height:1024});
 await p.locator('#all').evaluate(el=>el.scrollIntoView({block:'end',behavior:'instant'}));
 await snap(p,'跳过记录');
 for(const width of [1220,960,842,840,660,440,360,320]){
  await p.setViewportSize({width,height:740});
  const spill=await p.evaluate(()=>[...document.querySelectorAll('html,#skipped,#skipped .reason,#skipped .by,#skipped button')]
   .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>e.className));
  assert.deepEqual(spill,[],width+' '+spill.join(','));
  if(width===440){
   await p.locator('#all').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
   await snap(p,'窄窗跳过');
  }
 }
 // Intercept just the side-effect boundary. The local QA file is a sentinel,
 // never a real recording. No upload, external callback or encoder is allowed.
 await p.evaluate(()=>{
  const initial=api;window.operations=[];
  api=async(op,b)=>{
   if(op==='exportSkipped'){window.operations.push({op,...b});return}
   return initial(op,b);
  };
 });
 await p.locator('[data-export-skip="skip-4"]').click();
 await p.waitForFunction(()=>!working);
 assert.deepEqual(await p.evaluate(()=>window.operations),[{op:'exportSkipped',id:'skip-4',confirm:true}]);
 const estimate=p.locator('[data-export-skip="skip-8"]');
 await estimate.click();
 assert.match(await p.innerText('#confirmTitle'),/估算范围/);
 assert.match(await p.innerText('#confirmItems'),/月光/);
 assert.match(await p.innerText('#confirmItems'),/01:06:25 至 01:08:42/);
 await p.click('#confirmNo');
 assert.equal(await p.evaluate(()=>window.operations.length),1);
 await estimate.click();await p.click('#confirmYes');
 await p.waitForFunction(()=>window.operations.length===2);
 assert.deepEqual(await p.evaluate(()=>window.operations[1]),{op:'exportSkipped',id:'skip-8',confirm:true,confirmEstimated:true});
 assert.deepEqual(lab.ops.map(r=>r.op),['missingSkipSources']);
});
test('B8 · 单独导出不晋升灯表、不消耗首个成绩名额，自动上传双重拦截',async()=>{
 const r={...skipped(1,'demo.mp4','LAST DAY'),manualExport:true,manualTitle:'【IIDX34】LAST DAY SPA EC',out:'clips/out.mp4'};
 const state={rows:[r],history:{},pending:[]};
 player.initialize(state);
 assert.deepEqual(state.processed,{[r.segment]:true});
 for(const field of ['history','produced','personalBest'])assert.deepEqual(state[field],{});
 assert.deepEqual(newExports([r],new Set()),[]);
 let called=false;
 const q=new DeliveryQueue({state,root,host:()=>{called=true},log(){},save(){},meta});
 await q.dispatch([r],{automatic:true});
 assert.equal(called,false);assert.equal(r.bili,undefined);
 const details=meta({...r,key:null,title:null,manualTitle:'【IIDX34】单曲实录',chart:null,lamp:-1,score:null});
 assert.doesNotMatch(details.desc,/undefined|null|HARD|CLEAR/);
 assert.match(meta({...r,lamp:0,lampKind:'FAILED'}).desc,/FAILED/);
 assert.equal(meta({gameVersion:34,dan:'SP七段',pass:true}).title,'【IIDX34】SP七段通过');
});
