'use strict';
// Local workbench only. No backend, real recordings, login, or posting operations.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {root,browserOffline}=require('./qa34/lab.cjs');
const catalog=Array.from({length:85},(_,i)=>({key:'sample'+i+'-SPA',title:'练习样例 '+(i+1),
 chart:'SPA',level:12,artist:'测试数据',notes:1388,lamp:1,platforms:['34','INF']}));
const clips=n=>catalog.slice(0,n).map((r,i)=>({...r,id:'r'+i,date:'2026-12-30',f:'demo.mkv',
 out:'sample-'+(i+1)+'.mp4',start:1,end:139,at:131,status:'已导出',phase:'',clearable:true,
 gameVersion:34,score:2476,dj:'AA',meta:{title:r.title,desc:'示例',tags:['IIDX'],group:''}}));
const idle={auth:'unknown',active:null,paused:false,waiting:0,check:0,ready:0};
let browser;
before(async()=>{browser=await browserOffline()});
after(async()=>{await browser?.close()});
async function workbench(t,{width=1214,height=931,scale=1,rows=[],delivery=idle}={}){
 const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width,height},deviceScaleFactor:scale});
 const errors=[];
 await context.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.origin==='https://iidx.local'&&['/workbench.html','/mascot.png'].includes(u.pathname))
   return route.fulfill({path:path.join(root,u.pathname.slice(1)),contentType:u.pathname.endsWith('html')?'text/html; charset=utf-8':'image/png'});
  errors.push(u.href);return route.abort();
 });
 await context.routeWebSocket('**/*',ws=>{errors.push(ws.url());ws.close()});
 const p=await context.newPage();p.setDefaultTimeout(4000);
 p.on('pageerror',err=>errors.push(err.message));
 t.after(async()=>{await context.close();assert.deepEqual(errors,[])});
 const state={busy:'',owner:false,noUpload:false,desktop:true,count:catalog.length,known:2,rows,delivery,
  logs:[],obsPort:4455,obsCredential:{saved:false,temporary:false},recording:null,lastRecording:null,progress:null,notice:null,areas:['layout34']};
 await p.exposeFunction('unexpected',op=>{errors.push(op)});
 await p.addInitScript(({state,catalog})=>{
  let receive;window.artState=state;
  window.chrome.webview={
   addEventListener(type,cb){if(type==='message')receive=cb},
   postMessage({id,body:{op,entry,enabled}}){
    const value=op==='view'?state:op==='list'?catalog:op==='pick'?['demo.mkv']:
     op==='saveUploadDefault'?(state.uploadDefaults={...state.uploadDefaults,[entry]:enabled}):
     op==='repairOptions'?{tracks:[{index:0,label:'音轨 1 · AAC · 2 声道'},{index:1,label:'音轨 2 · 游戏 · AAC · 2 声道'}]}:null;
    if(value===null)window.unexpected(op);
    const data={t:'reply',id,value:structuredClone(value)};
    queueMicrotask(()=>receive({data}));
   }
  };
 },{state,catalog});
 await p.goto('https://iidx.local/workbench.html');
 await p.waitForFunction(()=>typeof latest!=='undefined'&&latest?.desktop&&catalog.length===85);
 await p.evaluate(()=>document.fonts.ready);
 return p;
}
const tab=(p,name)=>p.locator('#nav [data-tab="'+name+'"]').click();
const patch=(p,data)=>p.evaluate(async fields=>{Object.assign(artState,fields);await refresh()},data);
const active=p=>p.evaluate(()=>document.activeElement.id);
const fullyVisible=(p,sel)=>p.locator(sel).evaluate(el=>{
 const r=el.getBoundingClientRect();
 return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&
  el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
});
async function shot(p,name){
 if(process.env.IIDX_ART_PROOF!=='1')return;
 const output=path.join(root,'.verify','beta5','art');fs.mkdirSync(output,{recursive:true});
 await p.mouse.move(2,2);
 await p.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
}

test('批量确认 · 标题和取消键常驻，长名单只有一个滚动区，重开回到首条',async t=>{
 const rows=clips(23);
 Object.assign(rows.at(-1),{phase:'queued',status:'已排队',publishBatch:'saved',publish:{autoPublish:true,cover:'recommend',join:false}});
 const p=await workbench(t,{rows,delivery:{...idle,waiting:1}});
 await tab(p,'成片');await p.check('#selectAllClips');
 await p.locator('#clipPager button').last().click();
 assert.match(await p.innerText('#uploadSelected'),/23/);
 for(const [width,height] of [[1214,931],[824,580],[676,504],[539,383],[360,680]]){
  await p.setViewportSize({width,height});await p.click('#uploadSelected');
  assert.equal(await active(p),'confirmNo');
  assert.match(await p.innerText('#confirmTitle'),/23 条.*手动发布/);
  assert.match(await p.innerText('#confirmText'),/不会自动提交/);
  assert.equal(await p.locator('#confirmItems li').count(),23);
  for(const id of ['confirmTitle','confirmNo','confirmYes'])assert.ok(await fullyVisible(p,'#'+id),width+' '+id);
  const layout=await p.evaluate(()=>{
   const d=document.querySelector('#confirmDialog'),body=document.querySelector('#confirmBody'),list=document.querySelector('#confirmItems');
   return [d.scrollTop,body.scrollTop,d.scrollHeight-d.clientHeight,list.scrollHeight-list.clientHeight];
  });
  assert.deepEqual(layout,[0,0,0,0]);
  if(width===539||width===824)await shot(p,'confirm-'+width+'x'+height);
  await p.keyboard.press('Shift+Tab');assert.equal(await active(p),'confirmBody');
  await p.keyboard.press('End');
  await p.waitForFunction(()=>{const b=document.getElementById('confirmBody');return b.scrollTop+b.clientHeight>=b.scrollHeight-1});
  assert.ok(await fullyVisible(p,'#confirmItems li:last-child'));
  assert.ok(await fullyVisible(p,'#confirmTitle'));assert.ok(await fullyVisible(p,'#confirmNo'));
  if(width===539)await shot(p,'confirm-end-539x383');
  await p.keyboard.press('Escape');await p.locator('#confirmDialog').waitFor({state:'hidden'});
  assert.equal(await active(p),'uploadSelected');
 }
 await p.click('#uploadSelected');await p.keyboard.press('Enter');
 await p.locator('#confirmDialog').waitFor({state:'hidden'});
 await patch(p,{rows:rows.slice(0,22),publish:{autoPublish:true,cover:'recommend',join:false,folder:'',tags:['IIDX']}});
 await p.setViewportSize({width:539,height:383});await p.click('#uploadSelected');
 assert.match(await p.innerText('#confirmTitle'),/自动发布 22 条/);
 assert.ok(await fullyVisible(p,'#confirmTitle'));assert.ok(await fullyVisible(p,'#confirmNo'));
 await shot(p,'confirm-direct-539x383');await p.keyboard.press('Escape');
});

test('上传方式 · 等待扫码时仍展示自动发布，切到开练保持独立开关',async t=>{
 const p=await workbench(t,{width:970,height:738,scale:1.25});
 await patch(p,{publish:{autoPublish:true,cover:'recommend',folder:'',join:false,group:'',quiet:false,tags:['IIDX']}});
 await p.click('#pickFiles');await p.click('#auto');
 await patch(p,{delivery:{...idle,auth:'login'}});
 assert.match(await p.innerText('#deliveryHint'),/扫码|扫描/);
 assert.equal(await p.innerText('#uploadRoute'),'上传并自动发布');
 assert.equal(await p.innerText('#scan'),'剪辑并自动发布');
 assert.ok(await fullyVisible(p,'#uploadRoute'));assert.ok(await fullyVisible(p,'#scan'));
 await shot(p,'offline-login');
 await tab(p,'开练');assert.equal(await p.isChecked('#auto'),false);
 assert.equal(await p.innerText('#begin'),'开始整场录制');
 await tab(p,'离线剪辑');assert.equal(await p.isChecked('#auto'),true);
});

test('按键翻页 · 上下页都把焦点带回当前内容，下一次 Tab 留在页首',async t=>{
 const p=await workbench(t,{width:960,height:720,scale:1.25,rows:clips(50)});
 for(const [name,pager,heading] of [['成片','clipPager','clipsHeading'],['曲库与灯表','songPager','catalogHeading']]){
  await tab(p,name);
  for(const [direction,n] of [['下一页',2],['上一页',1]]){
   await p.locator('#'+pager).getByRole('button',{name:direction}).press('Enter');
   assert.equal(await active(p),heading);
   assert.ok(await fullyVisible(p,'#'+heading));
   assert.match(await p.innerText('#'+pager+'Status'),new RegExp(n+' / 3'));
   if(n===2)await shot(p,pager+'-keyboard');
   await p.keyboard.press('Tab');
   assert.equal(await p.evaluate(()=>document.activeElement.closest('.pager')===null&&scrollY===0),true);
  }
 }
 await p.setViewportSize({width:650,height:466});await tab(p,'离线剪辑');await p.keyboard.press('Tab');
 assert.ok(await p.evaluate(()=>document.activeElement.matches('#nav button:focus-visible')&&parseInt(getComputedStyle(document.activeElement).outlineOffset)<0));
 await shot(p,'nav-keyboard');
});

test('成片 · 长合集名不越界，已导出、待手动发布、已提交与处理中可区分',async t=>{
 const rows=clips(4);
 Object.assign(rows[0],{boundary:true,lamp:null,dj:'',chart:'',level:null,gameVersion:32,title:'单曲 01 · 2026-12-30'});
 rows[0].meta.group='IIDXRecordingSeries'.repeat(3);
 Object.assign(rows[1],{phase:'ready',status:'待手动发布',pageOpen:true,uploaded:true});
 Object.assign(rows[2],{phase:'submitted',status:'已提交',uploaded:true,submissionAttempted:true});
 Object.assign(rows[3],{phase:'sending',status:'上传中',pageOpen:true});
 const p=await workbench(t,{rows,delivery:{...idle,ready:1,auth:'ready',active:'r3',activePhase:'sending',activeMessage:'上传中'}});
 await patch(p,{busy:'上传中'});await tab(p,'成片');
 assert.equal(await p.locator('#results article').count(),3);
 await p.click('#clipsAll');
 const colors=await p.locator('#results .pill').evaluateAll(els=>els.map(el=>getComputedStyle(el).backgroundColor));
 assert.equal(new Set(colors).size,4);
 assert.equal(await p.isDisabled('[data-focus-clip="r1"]'),true);
 assert.equal(await p.isEnabled('[data-focus-clip="r3"]'),true);
 assert.equal(await p.isDisabled('#uploadSelected'),true);
 await shot(p,'clips-busy');
 await patch(p,{busy:'',rows:rows.slice(0,3),delivery:{...idle,ready:1,auth:'ready'}});
 assert.equal(await p.isEnabled('[data-focus-clip="r1"]'),true);
 for(const [width,height] of [[1214,931],[824,580],[676,504],[539,383],[360,680]]){
  await p.setViewportSize({width,height});
  const overflow=await p.evaluate(()=>Math.max(document.documentElement.scrollWidth-innerWidth,
   ...[...document.querySelectorAll('#results article :is(.info,small,.row-actions)')].map(e=>e.scrollWidth-e.clientWidth)));
  assert.ok(overflow<=1,width+'px 内部越界 '+overflow);
  if(width===824||width===1214)await shot(p,'clips-'+width+'x'+height);
 }
});

test('小窗补剪 · 声音待查时可辨认提示、用键盘选择音轨或取消',async t=>{
 const rows=clips(1);
 Object.assign(rows[0],{audioWarning:'抽查未听到声音，可能选错了音轨',canRebuild:true,canSelectUpload:false});
 for(const [width,height,scale] of [[650,466,1.25],[539,383,1.5]]){
  const p=await workbench(t,{width,height,scale,rows});
  await tab(p,'成片');
  assert.ok(await p.isDisabled('#results .clip-choice'));
  assert.match(await p.innerText('#results .media-alert'),/可能选错了音轨/);
  assert.match(await p.innerText('#results .pill'),/声音待查/);
  await p.locator('#results article').scrollIntoViewIfNeeded();
  for(const sel of ['.media-alert small','.media-alert button','.row-actions'])assert.ok(await fullyVisible(p,'#results '+sel),width+' '+sel);
  assert.ok(await p.evaluate(()=>{
   const rect=sel=>document.querySelector(sel).getBoundingClientRect();
   return rect('.media-alert').top>=rect('.row-actions').bottom&&document.documentElement.scrollWidth===innerWidth;
  }));
  await shot(p,'audio-'+width+'x'+height);
  await p.locator('.media-alert button').press('Enter');
  await p.locator('#repairDialog').waitFor();assert.equal(await active(p),'repairCancel');
  for(const id of ['repairTitle','repairCancel','repairConfirm'])assert.ok(await fullyVisible(p,'#'+id));
  await p.keyboard.press('Shift+Tab');assert.equal(await active(p),'repairTrack');
  await p.keyboard.press('ArrowDown');assert.equal(await p.inputValue('#repairTrack'),'1');
  assert.ok(await fullyVisible(p,'#repairTrack'));
  await shot(p,'repair-'+width+'x'+height);
  await p.keyboard.press('Escape');assert.equal(await p.isVisible('#repairDialog'),false);
  await p.locator('#auditClips').scrollIntoViewIfNeeded();
  assert.ok(await fullyVisible(p,'#auditClips'));
 }
});

test('窗口布局 · 三档缩放下选片首屏可用，录制、玩家设置与进度均可到达',async t=>{
 for(const [scale,initial,minimum] of [[1,[1214,931],[814,591]],[1.25,[970,738],[650,466]],[1.5,[805,609],[539,383]]]){
  const p=await workbench(t,{width:initial[0],height:initial[1],scale});
  for(const [width,height] of [initial,minimum]){
   await p.setViewportSize({width,height});await tab(p,'离线剪辑');
   assert.ok(await fullyVisible(p,'#pickFiles'),width+'px 选择录像');
   if(width===539||width===1214)await shot(p,'home-'+width+'x'+height);
   await p.click('#pickFiles');assert.ok(await p.isEnabled('#scan'));
   if(width===initial[0])assert.ok(await fullyVisible(p,'#scan'));
   await p.locator('#scan').scrollIntoViewIfNeeded();assert.ok(await fullyVisible(p,'#scan'));
   await p.click('#clearFiles');await tab(p,'开练');
   assert.ok(await fullyVisible(p,'#pw'),width+'px 密码输入框');
   if(width===initial[0])assert.ok(await fullyVisible(p,'#begin'),width+'px 开始录制');
   if(width===539||width===805)await shot(p,'record-'+width+'x'+height);
   await p.locator('#begin').scrollIntoViewIfNeeded();assert.ok(await fullyVisible(p,'#begin'));
   await tab(p,'设置');
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   if(width===805)await shot(p,'player-805x609');
   await p.locator('#savePlayer').scrollIntoViewIfNeeded();assert.ok(await fullyVisible(p,'#savePlayer'));
  }
  await tab(p,'离线剪辑');
  await patch(p,{busy:'扫描画面',progress:{status:'running',percent:45,stage:'scan',file:'demo.mkv',index:1,total:1,
   exported:0,skipped:0,failed:0,message:'发现 1 次结算',details:[]}});
  assert.equal(await p.getAttribute('#progressTrack','aria-valuenow'),'45');
  assert.ok(await p.isDisabled('#pickFiles'));assert.ok(await p.isEnabled('#cancel'));
  await p.locator('#cancel').scrollIntoViewIfNeeded();assert.ok(await fullyVisible(p,'#cancel'));
  if(scale===1.5)await shot(p,'scanning-small');
 }
});
