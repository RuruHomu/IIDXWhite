'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {desktop,browserOffline}=require('./lab.cjs');
let browser;
after(async()=>{await browser?.close()});
test('1.4 原录像保留方式 · 升级默认为保留，选项持久化，离线不删，旧代筛选提示正确',async t=>{
 const lab=await desktop(t,browser??=await browserOffline(),{data:{
  rows:[],history:{'a-SPH':2},done:{},player:{mode:'SP',side:'2P',minLamp:-2,levels:[8]}
 }});
 const {p}=lab;
 assert.equal(await p.locator('#captureMode').count(),0);
 assert.match(await p.innerText('#captureHint'),/22–34/);
 assert.doesNotMatch(await p.innerText('#prefsPlayer'),/22–33|34 代首条/);
 assert.match(await p.textContent('#scanScope'),/离线导入始终保留/);
 await p.click('#settingsGeneral');
 assert.equal(await p.inputValue('#retentionMode'),'keep');
 assert.equal(await p.locator('#retentionMode option').count(),3);
 assert.ok(!await p.isVisible('#saveRetention'));
 await p.click('[data-help=retention]');
 const copy=await p.innerText('#helpBody');
 for(const key of ['默认','离线导入','全部成片','无需等公开发布','保留原片','回收站'])assert.ok(copy.includes(key),key);
 await p.keyboard.press('Escape');
 await assert.rejects(lab.ask({op:'saveRetention',retention:'delete'}),/保留方式/);
 for(const value of ['afterUpload','afterExport','keep']){
  await p.selectOption('#retentionMode',value);
  assert.ok(await p.isVisible('#saveRetention'));
  await p.click('#saveRetention');
  await p.waitForFunction(v=>latest?.retention===v&&!retentionSaving,value);
  assert.equal(lab.saved().retention,value);
  assert.equal(lab.saved().history['a-SPH'],2);
  assert.deepEqual(lab.saved().player.levels,[8]);
  await lab.restart();
  if(value==='afterUpload'){
   await p.locator('#nav [data-tab="开练"]').click();
   assert.match(await p.textContent('#recordRetention'),/未开启自动上传，将保留/);
   await p.click('#auto');
   assert.match(await p.textContent('#recordRetention'),/上传并核对通过后回收/);
   await p.click('#auto');
   assert.match(await p.textContent('#recordRetention'),/未开启自动上传，将保留/);
   await p.locator('#nav [data-tab="设置"]').click();
  }
  await p.click('#settingsGeneral');
  assert.equal(await p.inputValue('#retentionMode'),value);
  assert.ok(!await p.isVisible('#saveRetention'));
 }
 assert.equal((await lab.view()).retentionLatest,null);
});
test('1.4 原录像设置 · 小窗不溢出，操作中锁定，路径和回收状态安全显示',async t=>{
 const {p}=await desktop(t,browser??=await browserOffline(),{viewport:{width:360,height:740}});
 await p.click('#settingsGeneral');
 await p.selectOption('#retentionMode','afterExport');
 await p.evaluate(()=>{
  const file='D:/video/'+('abc'.repeat(29))+'<img>.mkv';
  const r={file,reason:'原录像已移入系统回收站',updated:Date.now(),status:'recycled'};
  renderRetention({...latest,owner:true,retentionHistory:[r]});
  renderRecording({...latest,retentionHistory:[r],lastRecording:{file,total:3,exported:2,skipped:1}});
 });
 assert.ok(await p.isDisabled('#retentionMode'));
 assert.ok(await p.isDisabled('#saveRetention'));
 assert.match(await p.textContent('#lastRetention'),/上场原片.*回收站/);
 assert.doesNotMatch(await p.textContent('#recordRetention'),/已移入系统回收站/);
 assert.ok(await p.locator('#importRecording').isHidden());
 await p.locator('#retentionLog').evaluate(e=>e.open=true);
 assert.equal(await p.locator('#retentionList img').count(),0);
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
});
