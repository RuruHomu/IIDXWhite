'use strict';
// Offline WebView2-style bridge, in a new disposable working directory for every case.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {desktop,browserOffline}=require('./lab.cjs');
let browser;
before(async()=>{browser=await browserOffline()});
after(async()=>{await browser?.close()});
const tab=(p,name)=>p.click('#nav button[data-tab="'+name+'"]');
const fields=p=>p.locator('#groupRules input');
const menu=p=>p.locator('#groupRules select');
async function save(lab){
 const {p,ops}=lab,n=ops.length;
 await p.click('#savePublish');
 await p.waitForFunction(()=>!writingPrefs&&!publishDirty);
 assert.deepEqual(ops.slice(n).map(op=>op.op),['savePublish']);
 return (await lab.view()).publish;
}
test('1.4 · EXE 快捷按钮只请求打开 OBS，等待期间防重复，反馈不清空密码',async t=>{
 let finish;
 const lab=await desktop(t,browser,{onLaunch:()=>new Promise(resolve=>{finish=resolve})});
 const {p,ops}=lab;await tab(p,'开练');
 await p.fill('#pw','fixture');
 const launch=p.locator('#obsLaunch'),record=p.locator('#begin');
 assert.equal(await launch.innerText(),'启动 OBS');
 assert.equal(await launch.isEnabled(),true);
 const small=await launch.boundingBox(),big=await record.boundingBox();
 assert.ok(small.width<big.width&&small.height<big.height&&small.x<big.x);
 await launch.click();await p.waitForFunction(()=>document.querySelector('#obsLaunch').disabled);
 assert.equal(await record.isEnabled(),false);
 for(let n=0;!finish&&n<40;n++)await new Promise(resolve=>setTimeout(resolve,25));
 assert.ok(finish);
 await launch.evaluate(b=>b.click());
 finish({status:'running',message:'OBS 已在运行'});
 await p.waitForFunction(()=>document.querySelector('#obsFeedback').textContent==='OBS 已在运行');
 assert.deepEqual(ops,[{op:'obsLaunch'}]);
 assert.equal(await launch.isEnabled(),true);
 assert.equal(await p.inputValue('#pw'),'fixture');
 assert.equal(await p.evaluate(()=>{
  const old=latest.owner;
  latest.owner=true;lockControls();
  const hidden=document.getElementById('obsLaunch').hidden;
  latest.owner=old;lockControls();return hidden;
 }),true);
});
test('1.4 · 实际保存分流规则，重复等级阻止保存，示例不覆盖手填，重启后保留',async t=>{
 const lab=await desktop(t,browser),{p}=lab;
 await p.click('#settingsPublish');await p.click('#joinGroup');
 assert.equal(await p.isChecked('#groupSingle'),true);
 await p.click('#groupByLevel');
 assert.equal(await p.isDisabled('#savePublish'),true);
 assert.match(await p.textContent('#groupError'),/至少/);
 await fields(p).first().fill('十二级');await p.click('#fillRules');
 assert.deepEqual(await fields(p).evaluateAll(els=>els.map(el=>el.value)),['十二级','IIDX-11']);
 await menu(p).nth(1).selectOption('12');
 assert.equal(await p.isDisabled('#savePublish'),true);
 assert.match(await p.textContent('#groupError'),/12 级已设置/);
 assert.equal(await p.locator('#groupRules select[aria-invalid=true]').count(),2);
 await menu(p).nth(1).selectOption('11');await p.click('#addGroupRule');
 assert.equal(await menu(p).last().inputValue(),'10');
 await p.click('#fillRules');assert.equal(await fields(p).last().inputValue(),'IIDX-10');
 await p.locator('#groupRules button').last().click();
 await p.fill('#groupFallback','其他');await p.click('#quiet');
 const prefs=await save(lab);
 assert.equal(prefs.groupMode,'level');
 assert.deepEqual(prefs.groupRules,[{level:12,group:'十二级'},{level:11,group:'IIDX-11'}]);
 assert.equal(prefs.group,'其他');assert.equal(prefs.quiet,true);
 await lab.restart();await p.click('#settingsPublish');
 assert.equal(await p.isChecked('#groupByLevel'),true);
 assert.equal(await fields(p).first().inputValue(),'十二级');
 assert.equal(await p.inputValue('#groupFallback'),'其他');
 await menu(p).first().selectOption('11');await p.click('#joinGroup');
 const disabled=await save(lab);
 assert.equal(disabled.join,false);assert.equal(disabled.quiet,false);
 assert.deepEqual(disabled.groupRules,prefs.groupRules);
 await p.click('#joinGroup');await p.click('#groupSingle');await p.fill('#groupName','统一合集');
 const one=await save(lab);
 assert.equal(one.group,'统一合集');assert.equal(one.join,true);
 assert.equal(one.groupMode,undefined);assert.equal(one.groupRules,undefined);
});
test('1.4 · 旧的固定合集不自动变成其他成片的去处，段位不套用 12 级',async t=>{
 const rows=[
  {id:'new',out:'A.mp4',title:'十二',chart:'SPA',lamp:1,level:12,gameVersion:34},
  {id:'old',out:'B.mp4',title:'单曲 01',boundary:true,level:11,gameVersion:28},
  {id:'dan',out:'C.mp4',dan:'八段',level:12,gameVersion:26,pass:true},
  {id:'blank',out:'D.mp4',title:'单曲 02',boundary:true,gameVersion:22}
 ].map((r,i)=>({...r,start:0,end:100,at:96,date:'2026-12-29',f:'fixture'+i}));
 const lab=await desktop(t,browser,{data:{rows,publish:{join:true,group:'旧的单一合集'}}}),{p}=lab;
 await p.click('#settingsPublish');
 assert.equal(await p.inputValue('#groupName'),'旧的单一合集');await p.click('#groupByLevel');
 assert.equal(await p.inputValue('#groupFallback'),'');
 await p.click('#fillRules');await save(lab);
 const v=await lab.view();
 const expected={new:'IIDX-12',old:'IIDX-11',dan:'',blank:''};
 assert.equal(v.rows.length,4);
 for(const r of v.rows)assert.equal(r.meta.group,expected[r.id]);
 await tab(p,'成片');
 const text=await p.innerText('#results');
 assert.match(text,/IIDX-12/);assert.match(text,/IIDX-11/);
 await tab(p,'离线剪辑');await p.click('#auto');
 assert.match(await p.innerText('#deliveryHint'),/22–34 代.*按等级分合集/);
 assert.doesNotMatch(await p.innerText('#deliveryHint'),/需手动上传/);
});
test('1.4 · 六个入口在小屏及缩放视口可操作，规则最多 12 行，删除后可再次添加',async t=>{
 const {p}=await desktop(t,browser,{scale:1});
 for(const [width,height] of [[1220,806],[818,590],[700,635],[360,680]]){
  await p.setViewportSize({width,height});
  for(const name of ['离线剪辑','开练','成片','曲库与灯表','每日记录','设置']){
   await tab(p,name);
   if(name==='设置'){
    await p.click('#settingsPublish');
    if(!await p.isChecked('#joinGroup'))await p.click('#joinGroup');
    if(!await p.isChecked('#groupByLevel'))await p.click('#groupByLevel');
    assert.ok((await fields(p).first().boundingBox()).width>=100,'合集名称可编辑');
   }
   const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
   assert.ok(overflow<=1,name+' '+width+'px 页面溢出 '+overflow+'px');
  }
 }
 for(let i=2;i<12;i++)await p.click('#addGroupRule');
 assert.equal(await menu(p).count(),12);assert.equal(await p.isDisabled('#addGroupRule'),true);
 await p.locator('#groupRules button').nth(4).click();
 await p.click('#addGroupRule');
 assert.equal(await menu(p).last().inputValue(),'8');
});
