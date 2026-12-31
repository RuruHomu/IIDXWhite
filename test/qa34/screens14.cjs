'use strict';
// Render only the application's own workbench and synthetic, non-interactive data.
// Pass a just-built stage directory to exercise the shipped version of the page.
const path=require('node:path'),fs=require('node:fs'),test=require('node:test');
const assert=require('node:assert/strict');
const {root,desktop,browserOffline}=require('./lab.cjs');
const source=process.argv[2]?fs.realpathSync(process.argv[2]):root;
if(source!==root){
 assert.ok(source.startsWith(path.join(root,'desktop','packages','build-')));
 assert.equal(path.basename(source),'app');
}
const target=path.join(root,'.verify','ui');
fs.mkdirSync(target,{recursive:true});
const date='2026-12-30';
const groups=[{level:12,group:'IIDX-12'},{level:11,group:'IIDX-11'}];
const example=[
 {title:"Flash Back 90's",chart:'SPL',level:11,lamp:1,gameVersion:34,score:2390,dj:'AA',bp:18},
 {title:'True Blue',chart:'SPA',level:12,lamp:3,gameVersion:34,score:3068,dj:'AA',bp:4},
 {title:'单曲 01 · '+date,level:10,boundary:true,gameVersion:32},
 {title:'段位认定',dan:'段位认定',pass:true,gameVersion:26}
].map((r,i)=>({id:'sample'+i,f:'sample-'+i+'.mp4',date,at:116+i*145,start:1+i*145,end:129+i*145,
  out:'示例 '+i+'.mp4',ok:true,sure:true,...r}));
test('1.4 · 预览桌面工作台',async t=>{
 const browser=await browserOffline();
 const lab=await desktop(t,browser,{source,scale:1,viewport:{width:1220,height:846},
  data:{rows:example,publish:{join:true,groupMode:'level',groupRules:groups}}});
 t.after(()=>browser.close());
 const p=lab.p;
 const snap=async(name,fullPage=false)=>{
  await p.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0)});
  await p.mouse.move(2,4);
  await p.screenshot({path:path.join(target,name+'.png'),fullPage,animations:'disabled'});
 };
 const tab=async name=>p.locator('#nav [data-tab="'+name+'"]').click();
 await tab('离线剪辑');await snap('offline');
 await tab('开练');await p.click('#auto');await snap('obs');await p.click('#auto');
 await tab('成片');await snap('clips');
 await tab('曲库与灯表');await p.locator('tbody tr').first().waitFor();await snap('catalog');
 await tab('每日记录');await p.waitForFunction(()=>document.body.innerText.includes('2026-12-30'));await snap('daily');
 await tab('设置');await snap('player');
 await p.click('#settingsGeneral');await snap('general');
 await p.click('#releaseNotes');await p.locator('#releaseDialog').waitFor();await snap('version');await p.keyboard.press('Escape');
 await p.click('#settingsPublish');await p.setViewportSize({width:1220,height:976});
 await snap('group',true);
 await p.setViewportSize({width:360,height:740});await snap('mobile',true);
 await p.setViewportSize({width:950,height:650});await tab('开练');await snap('obs-sm');
 await tab('离线剪辑');await snap('offline-sm');
});
