'use strict';
// Isolated workbench. All actions stop at a simulated in-memory WebView bridge.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {browserOffline,root}=require('./qa34/lab.cjs');
const {settings}=require('../player.cjs');
const {publishFields}=require('../bili-settings.cjs');
const manual=publishFields(),direct=publishFields({autoPublish:true});
const idle={auth:'unknown',active:null,waiting:0,check:0,ready:0,paused:false};
const row=(id,batch,publish)=>({
 id,out:'测试成片-'+id+'.mp4',title:'样例 '+id,level:12,chart:'SPA',lamp:1,
 start:1,end:110,at:101,status:batch?'已排队':'已导出',phase:batch?'queued':'',
 publishBatch:batch,publish,meta:{title:id,desc:id,tags:[],group:''}
});
let browser;
before(async()=>{browser=await browserOffline()});
after(async()=>{await browser?.close()});
async function setup(t,fields={}){
 const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:970,height:738}});
 const errors=[];
 await context.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.origin==='https://iidx.local'&&['/workbench.html','/mascot.png'].includes(u.pathname))
   return r.fulfill({path:path.join(root,u.pathname.slice(1)),contentType:u.pathname.endsWith('html')?'text/html; charset=utf-8':'image/png'});
  errors.push(u.href);return r.abort();
 });
 await context.routeWebSocket('**/*',ws=>{errors.push(ws.url());ws.close()});
 const p=await context.newPage();p.setDefaultTimeout(4500);
 p.on('pageerror',e=>errors.push(e.message));
 t.after(async()=>{
  const unexpected=await p.evaluate(()=>window.lab?.unexpected||[]);
  await context.close();assert.deepEqual([...errors,...unexpected],[]);
 });
 const state={desktop:true,owner:false,busy:'',noUpload:false,rows:[],logs:[],areas:[],count:1,known:0,
  delivery:idle,player:settings(),publish:manual,retention:'keep',obsCredential:{saved:true,stored:true},...fields};
 await p.addInitScript(state=>{
  let receive;
  const lab=window.lab={state,ops:[],unexpected:[],saves:'ok',holdNextView:false};
  function reply(b){
   if(!['view','list'].includes(b.op))lab.ops.push(b);
   switch(b.op){
    case 'view':return state;
     case 'saveUploadDefault':{
      if(lab.saves==='error')throw Error('模拟开关写入失败');
      if(lab.saves!=='stale')state.uploadDefaults={...state.uploadDefaults,[b.entry]:b.enabled};
      if(lab.saves==='delay')lab.holdNextView=true;
      return {...state.uploadDefaults,[b.entry]:b.enabled};
     }
    case 'list':return [{key:'sample',title:'样例',chart:'SPA',level:12,artist:'合成',lamp:1}];
    case 'pick':return ['D:\\示例\\离线练习.mkv'];
    case 'savePlayer':case 'savePublish':case 'saveRetention':{
     if(lab.saves==='error')throw Error('模拟保存失败');
     const key=b.op.slice(4).toLowerCase();
     if(lab.saves!=='stale')state[key]=b[key];
     if(lab.saves==='delay')lab.holdNextView=true;
     return b[key];
    }
    case 'scan':case 'begin':case 'upload':case 'uploadSelected':case 'resume':case 'resumeOne':return;
    default:lab.unexpected.push(b.op);throw Error('未允许的操作');
   }
  }
  window.chrome.webview={addEventListener(type,cb){if(type==='message')receive=cb},
   postMessage({id,body}){
    const data={t:'reply',id};
    try{data.value=structuredClone(reply(body))}catch(e){data.error=e.message}
    if(body.op==='view'&&lab.holdNextView){
     lab.holdNextView=false;lab.release=()=>receive({data});return;
    }
    queueMicrotask(()=>receive({data}));
   }};
 },state);
 await p.goto('https://iidx.local/workbench.html');
 await p.waitForFunction(()=>typeof latest!=='undefined'&&latest?.desktop&&catalog.length===1);
 return p;
}
const nav=(p,name)=>p.locator('#nav [data-tab="'+name+'"]').click();
const patch=(p,v)=>p.evaluate(async v=>{Object.assign(lab.state,v);await refresh()},v);
const ops=p=>p.evaluate(()=>lab.ops);
const saves=(p,mode)=>p.evaluate(mode=>{lab.saves=mode},mode);
const proof=async(p,key)=>{
 if(process.env.IIDX_USABILITY_PROOF!=='1')return;
 const folder=path.join(root,'.verify','beta5','usability');
 require('node:fs').mkdirSync(folder,{recursive:true});
 await p.screenshot({path:path.join(folder,key+'.png'),animations:'disabled'});
};

test('B8 · 开关回读期间不能启动任务，写入失败或回读不符时恢复原状态',async t=>{
 const p=await setup(t);
 await p.click('#pickFiles');
 for(const mode of ['error','stale']){
  await saves(p,mode);await p.click('#auto');
  await p.waitForFunction(()=>!savingUpload&&!working);
  assert.equal(await p.isChecked('#auto'),false);
  assert.match(await p.innerText('#err'),/自动上传.*保存/);
 }
 await saves(p,'delay');await p.click('#auto');
 await p.waitForFunction(()=>!!lab.release);
 assert.ok(await p.isDisabled('#scan'));assert.ok(await p.isDisabled('#auto'));
 await p.evaluate(()=>lab.release());
 await p.waitForFunction(()=>!working&&!savingUpload);
 assert.ok(await p.isChecked('#auto'));
 await p.click('#scan');assert.equal((await ops(p)).at(-1).upload,true);
 assert.ok(await p.isChecked('#auto'));
});

test('检测到 OBS 分段，撤掉自动上传和自动剪辑提示，结束后可以选择全部分段',async t=>{
 const p=await setup(t,{publish:direct,retention:'afterUpload',delivery:{...idle,auth:'login'}});
 await nav(p,'开练');
 await patch(p,{owner:true,recording:{elapsed:120,split:true,exe:'demo.exe'},uploadOnExit:true,
  activeSettings:{publish:direct,retention:'afterUpload'}});
 assert.equal(await p.isChecked('#auto'),false);
 assert.match(await p.innerText('#uploadRoute'),/本场不上传/);
 assert.match(await p.innerText('#recordRetention'),/分段.*保留/);
 assert.doesNotMatch(await p.innerText('#recordEndHint'),/剪辑/);
 assert.match(await p.innerText('#end'),/结束并保留分段/);
 assert.match(await p.innerText('#deliveryHint'),/跨文件/);
 await proof(p,'record-split');
 await patch(p,{owner:false,recording:null,activeSettings:null,uploadOnExit:false,
  lastRecording:{file:'last.mkv',split:true,error:'已分段，保留原录像'},retentionHistory:[{file:'last.mkv',status:'recycled'}]});
 assert.match(await p.innerText('#importRecording'),/选择全部分段/);
 await p.click('#importRecording');
 await p.waitForFunction(()=>document.querySelector('#files').value.endsWith('离线练习.mkv'));
 assert.equal(await p.isChecked('#auto'),false);
 assert.deepEqual((await ops(p)).map(x=>x.op),['pick']);
});

test('开练与离线分别记住开关。扫码提示不盖住发布去向，完成后恢复各自的选择',async t=>{
 const p=await setup(t,{publish:direct,delivery:{...idle,auth:'login'}});
 await p.click('#pickFiles');await p.check('#auto');
 assert.match(await p.innerText('#deliveryHint'),/扫描/);
 assert.match(await p.innerText('#uploadRoute'),/上传并自动发布/);
 assert.match(await p.innerText('#scan'),/自动发布/);
 await nav(p,'开练');
 assert.equal(await p.isChecked('#auto'),false);
 await nav(p,'离线剪辑');assert.equal(await p.isChecked('#auto'),true);
 await nav(p,'开练');await p.click('#begin');
 assert.equal((await ops(p)).at(-1).upload,false);
 await nav(p,'离线剪辑');assert.equal(await p.isChecked('#auto'),true);
 await p.check('#auto');await p.click('#scan');
 assert.equal((await ops(p)).at(-1).upload,true);
 assert.equal(await p.isChecked('#auto'),true);
 await nav(p,'开练');await p.check('#auto');
 assert.match(await p.innerText('#begin'),/自动发布/);
 await proof(p,'record-login');
 await patch(p,{owner:true,recording:{elapsed:20,exe:'spice64.exe'},uploadOnExit:true,
  activeSettings:{publish:direct},publish:manual});
 assert.match(await p.innerText('#uploadRoute'),/自动发布/);
 await nav(p,'离线剪辑');assert.equal(await p.isChecked('#auto'),true);
 await nav(p,'开练');assert.equal(await p.isChecked('#auto'),true);
 await patch(p,{owner:false,recording:null,progress:{status:'running',stage:'scan',upload:true}});
 assert.equal(await p.isChecked('#auto'),true);
 await patch(p,{progress:null,activeSettings:null});
 assert.equal(await p.isChecked('#auto'),true);
});
test('上场保留原因不覆盖下场策略，留空进程后的手动停录明确',async t=>{
 const file='D:\\示例\\上一场.mkv';
 const p=await setup(t,{lastRecording:{file,total:1,exported:1},retention:'afterUpload',
  retentionHistory:[{file,status:'retained',reason:'保留原录像 · 本次未开启上传',updated:Date.now()}]});
 await nav(p,'开练');
 assert.match(await p.innerText('#recordRetention'),/下场.*未开启自动上传/);
 await p.check('#auto');
 assert.match(await p.innerText('#recordRetention'),/下场.*上传并核对通过后回收/);
 assert.match(await p.innerText('#lastRetention'),/上场.*未开启上传/);
 assert.match(await p.innerText('#recordEndHint'),/12 秒后自动停录并剪辑/);
 await proof(p,'retention');
 await p.fill('#exe','');assert.match(await p.innerText('#recordEndHint'),/结束并处理/);
 await nav(p,'设置');await p.click('#settingsGeneral');
 await p.selectOption('#retentionMode','afterExport');
 await nav(p,'开练');await p.click('#begin');
 assert.match(await p.innerText('#draftSummary'),/原片.*校验通过后回收/);
 await p.click('#draftSave');
 await p.waitForFunction(()=>lab.ops.some(r=>r.op==='begin'));
 assert.deepEqual((await ops(p)).map(r=>r.op),['saveUploadDefault','saveRetention','begin']);
 assert.match(await p.innerText('#recordRetention'),/下场.*校验通过后回收/);
});
test('调整评分和关闭自动投稿后，取消或返回设置不启动，保存后才采用新设置',async t=>{
 const p=await setup(t,{publish:direct});
 assert.match(await p.innerText('#offlineSummary'),/按成绩筛选.*首次.*升灯.*EX SCORE/);
 await p.click('#pickFiles');await p.check('#auto');
 await p.click('#offlineCriteria');await p.selectOption('#minGrade','AAA');
 await p.click('#settingsPublish');await p.uncheck('#autoPublish');
 await nav(p,'离线剪辑');
 assert.match(await p.innerText('#draftNotice'),/单曲剪辑.*B 站投稿.*尚未保存/);
 await p.click('#scan');
 assert.match(await p.innerText('#draftSummary'),/自动发布.*→.*由你发布/);
 assert.match(await p.innerText('#draftSummary'),/仅 AAA/);
 await p.keyboard.press('Escape');await p.click('#scan');await p.click('#draftEdit');
 await p.locator('#minGrade').waitFor();assert.equal(await p.inputValue('#minGrade'),'AAA');
 assert.deepEqual((await ops(p)).map(r=>r.op),['pick','saveUploadDefault']);
 await nav(p,'离线剪辑');await p.click('#scan');await p.click('#draftSave');
 await p.waitForFunction(()=>lab.ops.some(r=>r.op==='scan'));
 assert.deepEqual((await ops(p)).map(r=>r.op),['pick','saveUploadDefault','savePlayer','savePublish','scan']);
 assert.equal(await p.evaluate(()=>lab.state.publish.autoPublish),false);
 assert.match(await p.innerText('#offlineSummary'),/按成绩筛选.*仅 AAA/);
 assert.equal(await p.isVisible('#draftNotice'),false);
 await nav(p,'开练');assert.match(await p.innerText('#recordSummary'),/按成绩筛选.*仅 AAA/);
});
test('手动上传不能随设置升级为自动发布。明确确认保存并开练后仍须等待设置回读',async t=>{
 const p=await setup(t);
 await p.check('#auto');await nav(p,'设置');await p.click('#settingsPublish');await p.check('#autoPublish');
 await p.click('#savePublish');assert.match(await p.innerText('#confirmText'),/离线剪辑.*直接提交/);
 await p.click('#confirmNo');assert.equal(await p.evaluate(()=>latest.publish.autoPublish),false);
 await p.click('#savePublish');await p.click('#confirmYes');await p.waitForFunction(()=>latest.publish.autoPublish&&!writingPrefs);
 await nav(p,'离线剪辑');assert.equal(await p.isChecked('#auto'),true);
 assert.match(await p.innerText('#uploadRoute'),/上传并自动发布/);
 await nav(p,'设置');await p.uncheck('#autoPublish');await p.click('#savePublish');
 await p.waitForFunction(()=>!latest.publish.autoPublish&&!writingPrefs);
 await nav(p,'开练');await p.check('#auto');await nav(p,'设置');await p.check('#autoPublish');
 await nav(p,'开练');await saves(p,'delay');await p.click('#begin');
 assert.match(await p.innerText('#draftTitle'),/录制.*自动发布/);
 assert.match(await p.innerText('#draftSummary'),/由你发布.*→.*自动发布/);
 await p.setViewportSize({width:539,height:383});await proof(p,'draft-approval');
 await p.click('#draftSave');await p.waitForFunction(()=>!!lab.release);
 assert.equal((await ops(p)).some(r=>r.op==='begin'),false);
 assert.equal(await p.isDisabled('#begin'),true);
 await p.evaluate(()=>lab.release());await p.waitForFunction(()=>lab.ops.some(r=>r.op==='begin'));
 assert.equal((await ops(p)).at(-1).upload,true);
});
test('无效草稿、保存失败和回读不一致均停止启动，保留输入以便重试',async t=>{
 const p=await setup(t);
 await p.click('#pickFiles');await p.click('#offlineCriteria');
 await p.uncheck('#level11');await p.uncheck('#level12');await nav(p,'离线剪辑');await p.click('#scan');
 assert.equal(await p.isVisible('#levelsError'),true);
 await p.check('#level12');await nav(p,'离线剪辑');
 for(const mode of ['error','stale']){
  await saves(p,mode);await p.click('#scan');await p.click('#draftSave');
  await p.locator('#savePlayer').waitFor();
  assert.match(await p.innerText('#err'),/未启动任务/);
  assert.equal(await p.isChecked('#level11'),false);
  assert.equal((await ops(p)).some(r=>r.op==='scan'),false);
  await nav(p,'离线剪辑');
 }
 await saves(p,'ok');await p.click('#scan');await p.click('#draftSave');
 await p.waitForFunction(()=>lab.ops.some(r=>r.op==='scan'));
 assert.equal((await ops(p)).filter(r=>r.op==='scan').length,1);
});
test('跨批或混合仅上传，同一自动批次保留发布确认，窄窗口标题与取消键均可见',async t=>{
 const p=await setup(t,{rows:[row('a','old',direct),row('b','other',direct)],delivery:{...idle,waiting:2}});
 await nav(p,'成片');await p.click('#upload');
 assert.match(await p.innerText('#confirmText'),/不同批次.*不会自动提交/);
 assert.equal(await p.innerText('#confirmYes'),'确认仅上传');await p.click('#confirmNo');
 await patch(p,{rows:[row('a','old',direct),row('b','old',direct)]});
 await p.click('#upload');assert.match(await p.innerText('#confirmYes'),/继续并发布/);await p.click('#confirmNo');
 const rows=Array.from({length:22},(_,i)=>row('new'+i));rows.push(row('old','prior',direct));
 await patch(p,{rows,delivery:{...idle,waiting:1}});
 await p.setViewportSize({width:676,height:504});await p.check('#selectAllClips');
 await p.locator('#clipPager button').last().click();await p.click('#uploadSelected');
 assert.match(await p.innerText('#confirmTitle'),/23 条.*手动发布/);
 assert.equal(await p.locator('#confirmItems li').count(),23);
 assert.match(await p.innerText('#confirmText'),/不会自动提交/);
 assert.equal(await p.evaluate(()=>document.activeElement.id),'confirmNo');
 assert.ok(await p.evaluate(()=>{
  const container=document.getElementById('confirmDialog').getBoundingClientRect();
  return ['confirmTitle','confirmNo','confirmYes'].every(id=>{
   const rect=document.getElementById(id).getBoundingClientRect();
   return rect.top>=container.top&&rect.bottom<=container.bottom;
  });
 }));
 await proof(p,'mixed');
 await p.click('#confirmNo');assert.deepEqual(await ops(p),[]);
});
test('新成片手动上传也检查投稿草稿，已排队的单条仍按原设置确认',async t=>{
 const p=await setup(t,{rows:[row('one'),row('old','saved',direct)],delivery:{...idle,waiting:1}});
 await nav(p,'设置');await p.click('#settingsPublish');await p.check('#autoPublish');
 await nav(p,'成片');await p.click('[data-resume-one="old"]');
 assert.match(await p.innerText('#confirmTitle'),/自动发布/);await p.click('#confirmNo');
 await p.click('[data-upload-one="one"]');await p.click('#draftSave');
 await p.locator('#confirmTitle').waitFor();assert.match(await p.innerText('#confirmTitle'),/自动发布/);
 await p.click('#confirmNo');assert.deepEqual((await ops(p)).map(r=>r.op),['savePublish']);
});
test('声音待查只允许单条确认。即使保存自动投稿，这条也不传递自动提交授权',async t=>{
 const warned={...row('silent'),audioWarning:'抽查未听到声音',canSelectUpload:false};
 const p=await setup(t,{rows:[warned]});
 await nav(p,'设置');await p.click('#settingsPublish');await p.check('#autoPublish');
 await nav(p,'成片');
 assert.equal(await p.isDisabled('#selectAllClips'),true);
 await p.click('[data-upload-one="silent"]');
 assert.match(await p.innerText('#draftSummary'),/其他任务.*自动发布/);
 assert.match(await p.innerText('#draftSummary'),/这条成片声音待查.*不会自动发布/);
 await p.click('#draftSave');await p.locator('#confirmTitle').waitFor();
 assert.match(await p.innerText('#confirmText'),/不会自动发布/);
 assert.equal(await p.evaluate(()=>latest.publish.autoPublish),true);
 assert.equal(await p.evaluate(()=>uploadPrefs(latest.rows[0]).autoPublish),false);
 await proof(p,'sound-only');
 await p.click('#confirmNo');
 assert.deepEqual((await ops(p)).map(r=>r.op),['savePublish']);
 await p.click('[data-upload-one="silent"]');await p.click('#confirmYes');
 assert.deepEqual((await ops(p)).at(-1),{op:'upload',id:'silent',waitForLogin:true,acknowledgeSound:true});
 const paused={...warned,phase:'queued',publishBatch:'old',publish:direct,canSelectUpload:true};
 await patch(p,{rows:[paused],delivery:{...idle,waiting:1}});
 assert.equal(await p.evaluate(()=>uploadPrefs(latest.rows[0]).autoPublish),false);
 await p.click('[data-resume-one="silent"]');
 assert.deepEqual((await ops(p)).at(-1),{op:'resumeOne',id:'silent'});
});
test('空列表区分未导出与已隐藏。找回按钮独立可见，取消不产生操作',async t=>{
 const p=await setup(t);
 await nav(p,'成片');
 assert.match(await p.innerText('#results'),/暂无成片/);
 assert.equal(await p.isVisible('#restoreClips'),false);
 await patch(p,{hiddenClips:7});
 assert.match(await p.innerText('#results'),/已隐藏/);
 assert.doesNotMatch(await p.innerText('#results'),/去选择录像/);
 assert.equal(await p.isVisible('#restoreClips.main'),true);
 await p.click('#restoreClips');assert.match(await p.innerText('#confirmText'),/7 条/);
 await p.click('#confirmNo');assert.deepEqual(await ops(p),[]);
 await patch(p,{hiddenClips:0});
 assert.match(await p.innerText('#results'),/暂无成片/);
 assert.equal(await p.isVisible('#mediaTools'),false);
});
test('文件待查锁住继续入口，恢复记录并核对后才可续传，仍按原授权核对',async t=>{
 const queued=row('old','original',direct);
 const p=await setup(t,{rows:[{...queued,mediaProblem:'找不到成片，请检查 clips 目录',canSelectUpload:false}],
  delivery:{...idle,waiting:1}});
 await nav(p,'成片');
 assert.equal(await p.isDisabled('#selectAllClips'),true);
 assert.equal(await p.locator('[data-resume-one="old"]').count(),0);
 assert.equal(await p.isVisible('#upload'),false);
 assert.match(await p.innerText('#deliveryHint'),/恢复原文件.*检查成片文件/);
 assert.equal(await p.isVisible('#auditClips'),true);
 await patch(p,{rows:[{...queued,canSelectUpload:true}]});
 await p.click('[data-resume-one="old"]');
 assert.match(await p.innerText('#confirmTitle'),/自动发布/);await p.click('#confirmNo');
 assert.deepEqual(await ops(p),[]);
});
