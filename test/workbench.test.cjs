'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {browserOffline}=require('./qa34/lab.cjs');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'workbench.html'),'utf8');
const {meta}=require('../bili.cjs');
const tabs=['离线剪辑','开练','成片','曲库与灯表','每日记录','设置'];
const catalog=[
 {key:'a',title:"Flash Back 90's",chart:'SPL',level:11,artist:'kors k',notes:1470,lamp:1},
 {key:'b',title:'测试曲 ☆',chart:'SPA',level:12,artist:'作曲',notes:1400,lamp:2},
 {key:'c',title:'另一首',chart:'SPH',level:10,artist:'作曲',notes:1200,lamp:0}
];
const day='2026-12-28',source='D:\\原录像\\练习 1.mp4';
function entry(id,track,status,phase='',extra={}){
 const r={...catalog[track],id,f:source,date:day,at:120,start:1,end:135,
  out:'D:\\成片\\'+catalog[track].title+'.mp4',status,phase,clearable:!phase,...extra};
 r.meta=meta(r);
 return r;
}
const skipped={id:'skip',at:125,f:source,key:'',title:'残留乱码',reason:'没有找到完整进场黑屏',status:'已跳过',clearable:true};
const plain=entry('ok',0,'已导出'),ready=entry('ready',1,'待手动发布','ready',{pageOpen:true});
const logs=['诊断日志，不应常驻'];
const start={status:'running',percent:5,stage:'scan',file:source,index:1,total:2,exported:0,skipped:0,failed:0,message:'发现 1 次结算',details:[]};
let browser;
before(async()=>{browser=await browserOffline()});
after(async()=>{await browser?.close()});
async function desktop(t,{rows=[],width=1220,height=840,scale=1,local=false}={}){
 const p=await browser.newPage({viewport:{width,height},deviceScaleFactor:scale,serviceWorkers:'block'});
 p.setDefaultTimeout(4200);
 const errors=[],external=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.on('dialog',d=>{errors.push(d.message());d.dismiss()});
 await p.route('**/*',r=>{
  const url=new URL(r.request().url());
  if(url.origin==='https://iidx.local'){
   if(url.pathname==='/workbench.html')return r.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html});
   if(url.pathname==='/mascot.png'&&fs.existsSync(path.join(root,'mascot.png')))
    return r.fulfill({path:path.join(root,'mascot.png'),contentType:'image/png'});
   return r.fulfill({status:404,body:''});
  }
  external.push(url.origin);return r.abort();
 });
 t.after(async()=>{
  if(t.passed===false)await capture(p,'failed-'+t.name.slice(0,2));
  await p.close();
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 });
 await p.addInitScript(({rows,local,catalog,day,logs,start})=>{
  const delivery={auth:'unknown',active:null,paused:false,waiting:0,check:0,ready:rows.filter(r=>r.phase==='ready').length};
  const state={busy:'',owner:false,noUpload:local,desktop:true,count:catalog.length,known:2,delivery,logs,
    obsPort:4455,obsCredential:{saved:false,temporary:false},recording:null,lastRecording:null,progress:null,notice:null,areas:['layout34','result','game'],rows};
  const bridge=window.lab={state,ops:[],pick:[],folderError:false,connection:'ok',invalid:[]};
  let handler;
  function reply(body){
   const {op}=body;
   if(op!=='view'&&op!=='list')bridge.ops.push(body);
   switch(op){
    case 'list':return catalog;
    case 'changelog':return [{heading:'1.2.0-beta.1  本地测试版',notes:['本地变更记录']},
     {heading:'1.1.3-beta.1',notes:['同页多稿']}];
    case 'view':return state;
    case 'saveUploadDefault':return state.uploadDefaults={...state.uploadDefaults,[body.entry]:body.enabled};
    case 'pick':return bridge.pick;
    case 'info':return 140;
    case 'image':{
     const frame=document.createElement('canvas');frame.width=960;frame.height=540;
     const ctx=frame.getContext('2d');ctx.fillRect(0,0,960,540);
     return frame.toDataURL('image/png').split(',')[1];
    }
    case 'mark':return true;
    case 'daily':return {[day]:{结算:6,白灯:3,闪灯:1,全连:1,合格:0,成片:2}};
    case 'open':case 'openData':return {opened:!bridge.folderError,path:op==='open'?'D:\\成片':'D:\\助手数据',error:'系统拒绝打开目录'};
    case 'scan':state.progress={...start};state.busy='扫描画面';return;
    case 'cancel':state.busy='';Object.assign(state.progress,{status:'cancelled',stage:'finish'});return;
    case 'clearResults':{
     if(!body.confirm)throw Error('缺少确认');
     const n=state.rows.length;state.rows=state.rows.filter(r=>!r.clearable);state.progress=null;
     return {cleared:n-state.rows.length,kept:state.rows.length};
    }
    case 'obsCheck':
     if(bridge.connection==='failed')throw Error('OBS 密码错误，请检查服务器密码');
     if(bridge.connection==='offline')throw Error('连接不到本机 OBS，请确认端口。');
     state.obsCredential=bridge.connection==='storage-failed'?
      {saved:false,stored:true,temporary:true,needsInput:true,warning:'OBS 密码保存失败，本次可用，下次开练需重新填写。'}:
      {saved:body.remember,temporary:!body.remember};
     return {ok:true,version:'31.0',active:bridge.connection==='active'};
    case 'obsClear':return state.obsCredential={saved:false,temporary:false};
    case 'begin':
     state.obsCredential.temporary=false;
     state.owner=true;state.uploadOnExit=body.upload;
     state.recording={seen:false,elapsed:2,exe:body.exe};return;
    case 'finish':
     state.recording=null;state.owner=false;state.lastRecording={file:'D:\\原录像\\开练.mkv',total:3,exported:1,skipped:1,failed:1};return;
    case 'login':delivery.auth='login';return;
    case 'pause':delivery.paused=true;return;
    case 'forget':delivery.auth='unknown';return;
    case 'resetAreas':return {ok:true};
    case 'savePosting':
     if(bridge.errorSaving)throw Error('模拟保存失败');
     state.posting={device:body.device,style:body.style};return state.posting;
    case 'handled':case 'retry':case 'focus':case 'verify':case 'resume':case 'resumeOne':case 'uploadSelected':case 'upload':return;
    default:bridge.invalid.push(op);throw Error('未模拟的操作 '+op);
   }
  }
  window.chrome.webview={
   addEventListener(type,fn){if(type==='message')handler=fn},
   postMessage({id,body}){
    const data={t:'reply',id};
    try{data.value=structuredClone(reply(body))}catch(e){data.error=e.message}
    queueMicrotask(()=>handler({data}));
   }
  };
 },{rows,local,catalog,day,logs,start});
 await p.goto('https://iidx.local/workbench.html');
 await p.waitForFunction(()=>typeof latest!=='undefined'&&latest?.desktop&&catalog.length===3);
 return p;
}
const nav=async(p,i)=>{
 await p.locator('#nav button').nth(i).click();
 // These legacy checks exercise the general account and calibration tools.
 if(i===5)await p.click('#settingsGeneral');
};
const patch=(p,fields)=>p.evaluate(async fields=>{Object.assign(lab.state,fields);await refresh()},fields);
const ops=(p,op)=>p.evaluate(op=>lab.ops.filter(e=>e.op===op),op);
const checked=async p=>assert.deepEqual(await p.evaluate(()=>lab.invalid),[]);
async function capture(p,key){
 if(!process.env.IIDX_QA_SHOTS)return;
 const dir=path.join(root,'.verify','acceptance','shots');
 fs.mkdirSync(dir,{recursive:true});
 await p.screenshot({path:path.join(dir,key+'.png')});
}
async function layout(p,tab){
 const stats=await p.evaluate(()=>({
  active:[...document.querySelectorAll('main>section:not([hidden])')].map(s=>s.dataset.t),
  excess:document.documentElement.scrollWidth-innerWidth,body:document.body.innerText
 }));
 assert.deepEqual(stats.active,[tabs[tab]]);
 assert.ok(stats.excess<=1,tabs[tab]+' 横向溢出 '+stats.excess+'px');
 assert.doesNotMatch(stats.body,/待核对|逐首核对|导入旧灯|成绩与成片|诊断日志，不应常驻|硬白|[1-9] 星/);
 assert.equal(await p.isVisible('#results'),tab===2);
 assert.equal(await p.isVisible('#logs'),false);
 assert.equal(await p.isVisible('#calibration'),false);
 assert.ok(await p.locator('main>section:not([hidden]) button[data-help]:visible').count()>0);
}

test('U1/U6 · 六页导航、窄窗与 150% 缩放，独立成片不常驻',async t=>{
 const p=await desktop(t,{rows:[plain,ready,skipped],scale:1.5});
 assert.deepEqual(await p.locator('#nav button').evaluateAll(bs=>bs.map(b=>b.dataset.tab)),tabs);
 assert.equal(await p.isVisible('#pickFiles'),true);assert.equal(await p.isVisible('#scan'),true);assert.equal(await p.isDisabled('#scan'),true);
 assert.equal(await p.isVisible('#open'),true);assert.equal(await p.isChecked('#auto'),false);
 assert.equal(await p.isVisible('#advanced'),false);
 await capture(p,'首页');
 for(const [w,h] of [[1220,840],[824,580],[676,504],[360,700]]){
  await p.setViewportSize({width:w,height:h});
  for(let i=0;i<tabs.length;i++){
   await nav(p,i);await layout(p,i);
   if(w===824)await capture(p,'窄窗-'+tabs[i]);
   if(i!==2)assert.ok(!(await p.innerText('body')).includes('残留乱码'));
  }
 }
 await checked(p);
});

test('U6/U7 · 帮助支持点击、键盘和 Esc，标注默认收起，恢复需确认',async t=>{
 const p=await desktop(t);
 for(const [i,key,re] of [[0,'scan',/CLEAR TYPE/],[0,'upload',/手动|自己选封面/],
   [1,'record',/12 秒/],[1,'obs',/工具 → WebSocket 服务器设置/],[1,'obsPassword',/记住 OBS 密码.*以后开练无需再填/],[1,'exe',/spice64\.exe/],
   [2,'results',/首尾预览/],[2,'clear',/不会删除/],[3,'library',/CLEAR TYPE/],
   [3,'search',/谱面/],[4,'daily',/daily\.csv/],[5,'settings',/高级/],[5,'account',/登录/],[5,'data',/clips/]]){
  await nav(p,i);
  const help=p.locator('button[data-help="'+key+'"]:visible').first();
  assert.equal(await help.getAttribute('aria-haspopup'),'dialog');
  assert.match(await help.getAttribute('aria-label'),/帮助/);
  if(key==='obs')await help.press('Enter');else await help.click();
  assert.ok(await p.isVisible('#helpDialog'));assert.match(await p.innerText('#helpBody'),re);
  if(key==='obs'){
   const copy=await p.innerText('#helpBody');
   for(const marker of ['4455','开启 WebSocket 服务器','身份认证','显示连接信息','密码','测试连接'])
    assert.ok(copy.includes(marker),marker);
   await capture(p,'OBS教程');
  }
  await p.keyboard.press('Escape');
  assert.equal(await p.isVisible('#helpDialog'),false);
 }
 assert.equal(await p.isVisible('#calibration'),false);
 await p.locator('#advanced > summary').click();
 assert.equal(await p.isVisible('#calibration'),true);assert.equal(await p.isVisible('#mark'),false);
 await p.click('[data-help=calibrate]');
 const explanation=await p.innerText('#helpBody');
 for(const word of ['皮肤','拖框','下一次分析','恢复默认'])assert.ok(explanation.includes(word));
 await capture(p,'标注帮助');await p.click('#helpClose');
 assert.equal(await p.isVisible('#mark'),false);
 await p.locator('#calibration > summary').click();
 assert.equal(await p.isDisabled('#mark'),true);
 await p.click('#resetAreas');await p.click('#confirmNo');
 assert.equal((await ops(p,'resetAreas')).length,0);
 await p.click('#resetAreas');await p.click('#confirmYes');
 await p.waitForFunction(()=>lab.ops.some(e=>e.op==='resetAreas'));
 assert.deepEqual(await ops(p,'resetAreas'),[{op:'resetAreas',confirm:true}]);
 await checked(p);
});

test('U2/U3 · 清空保留开窗记录，不强制核对，隐藏的跳过原因可展开',async t=>{
 const p=await desktop(t,{rows:[plain,ready,skipped]});await nav(p,2);
 assert.equal(await p.locator('#results article').count(),2);
 assert.match(await p.innerText('[data-id=ok]'),/时长 02:14/);
 assert.doesNotMatch(await p.innerText('[data-id=ok]'),/02:00/);
 assert.equal(await p.locator('#all').evaluate(e=>e.open),false);
 assert.equal(await p.isVisible('#skipped'),false);assert.doesNotMatch(await p.innerText('body'),/核对/);
 await p.click('#all summary');await p.waitForFunction(()=>document.getElementById('skipped').textContent.includes('黑屏'));
 assert.doesNotMatch(await p.innerText('#skipped'),/残留乱码/);
 await p.locator('[data-id=ok]').getByRole('button',{name:'投稿信息'}).click();
 assert.match(await p.innerText('#metaTitle'),/Flash Back 90's SPL HC/);
 assert.match(await p.innerText('#metaDesc'),/SPL 11 级/);assert.match(await p.innerText('#metaGroup'),/不加入合集/);
 await p.keyboard.press('Escape');
 await p.click('#clearResults');assert.match(await p.innerText('#confirmText'),/原录像.*灯表.*每日记录.*保留/);
 assert.match(await p.innerText('#confirmText'),/待上传.*待选封面/);
 await p.click('#confirmNo');assert.equal((await ops(p,'clearResults')).length,0);
 await p.click('#clearResults');await p.click('#confirmYes');
 await p.waitForFunction(()=>latest.rows.length===1);
 assert.deepEqual(await ops(p,'clearResults'),[{op:'clearResults',confirm:true,scope:'pending'}]);
 assert.equal(await p.isVisible('[data-id=ready]'),true);
 assert.equal(await p.isDisabled('#clearResults'),true);
 await nav(p,1);await nav(p,2);
 assert.equal(await p.locator('#results article').count(),1);
 assert.equal((await ops(p,'upload')).length,0);
 await checked(p);
});

test('U4/U5 · 文件选择和排序、跨页进度、完成反馈、目录失败回退',async t=>{
 const p=await desktop(t),extra='D:\\长文件名\\另一场.mkv';
 await p.click('#open');assert.match(await p.innerText('#toastText'),/已打开.*成片/);
 await p.evaluate(([a,b])=>{lab.pick=[a,b,a.toLowerCase()]},[source,extra]);
 await p.click('#pickFiles');assert.equal(await p.locator('#fileList li').count(),2);
 await p.locator('#fileList').getByRole('button',{name:/上移 另一场/}).click();
 assert.equal(await p.inputValue('#files'),[extra,source].join('\n'));
 await p.click('#dayBtn');await p.fill('#day',day);
 await p.click('#scan');
 assert.deepEqual(await ops(p,'scan'),[{op:'scan',files:[extra,source],date:day,upload:false}]);
 assert.equal(await p.isVisible('#progress'),true);assert.equal(await p.isDisabled('#scan'),true);
 for(const [stage,n,copy] of [['scan',7,/扫描/],['recognize',35,/读取/],['locate',48,/定位/],['encode',85,/导出/]]){
  await patch(p,{progress:{...start,stage,percent:n,step:1,steps:4}});
  assert.equal(await p.getAttribute('#progressTrack','aria-valuenow'),String(n));
  assert.match(await p.innerText('#progressTitle'),copy);
  assert.match(await p.innerText('#progressFile'),/1 \/ 2.*练习 1.mp4/);
 }
 await capture(p,'处理中');
 await nav(p,4);assert.equal(await p.isVisible('#progress'),false);
 assert.match(await p.innerText('#daily'),/正在处理/);
 await p.click('#status');assert.equal(await p.isVisible('#progress'),true);
 assert.equal(await p.getAttribute('#progressTrack','aria-valuenow'),'85');
 await patch(p,{busy:'',rows:[plain,skipped],progress:{...start,status:'done',stage:'finish',exported:1,skipped:1,percent:100,details:[{file:source,...skipped}]}});
 assert.equal(await p.isDisabled('#scan'),false);
 assert.match(await p.innerText('#progressSummary'),/导出 1 条.*跳过 1 条.*失败 0 条/);
 assert.equal(await p.getAttribute('#progressTrack','aria-valuenow'),'100');
 await p.click('#progressDetails summary');assert.match(await p.innerText('#progressReasons'),/完整进场黑屏/);
 await p.click('#open');await p.click('#viewClips');await p.click('#openClips');await nav(p,1);await p.click('#openRecording');
 assert.equal((await ops(p,'open')).length,4);
 await nav(p,4);
 await p.waitForFunction(()=>document.querySelector('#daily table'));
 assert.match(await p.innerText('#daily'),/闪灯/);assert.match(await p.innerText('#daily'),/2026-12-28/);
 await p.click('#openData');assert.match(await p.innerText('#toastText'),/助手数据/);
 await nav(p,5);await p.evaluate(()=>{lab.folderError=true});await p.click('#settingsData');
 assert.equal(await p.isVisible('#folderDialog'),true);assert.match(await p.innerText('#folderReason'),/复制/);
 assert.equal(await p.inputValue('#folderPath'),'D:\\助手数据');assert.equal((await ops(p,'openData')).length,2);
 await p.keyboard.press('Escape');
 await checked(p);
});

test('U4 · 手动粘贴路径、停止、错误反馈与重新选择',async t=>{
 const p=await desktop(t);
 await p.click('#manualFiles');
 await p.fill('#files','"'+source+'"\n'+source+'\n   \n');await p.click('#doneEdit');
 assert.equal(await p.locator('#fileList li').count(),1);assert.equal(await p.inputValue('#files'),source);
 await p.click('#scan');
 await p.click('#cancel');assert.match(await p.innerText('#progressTitle'),/停止/);
 assert.match(await p.innerText('#progressMessage'),/保留/);
 assert.equal(await p.isDisabled('#scan'),false);
 await p.click('#scan');
 await patch(p,{busy:'',notice:{type:'error',message:'文件无法打开，请检查路径'},
   progress:{...start,percent:11,status:'error',stage:'finish',failed:1,details:[{file:source,failed:true,reason:'已找不到文件'}]}});
 assert.match(await p.innerText('#progressTitle'),/未能完成|失败/);
 assert.match(await p.innerText('#progressSummary'),/失败 1 条/);
 assert.match(await p.innerText('#err'),/请检查路径/);
 await p.click('#progressDetails summary');assert.match(await p.innerText('#progressReasons'),/找不到文件/);
 await p.click('#dismissProgress');assert.equal(await p.isVisible('#progress'),false);
 await p.click('#clearFiles');assert.equal(await p.isVisible('#pickFiles'),true);
 await p.click('#manualFiles');await p.fill('#files',source);await p.click('#scan');
 await patch(p,{busy:'',notice:{type:'info',message:'未识别到结算画面'},progress:{
  ...start,status:'done',stage:'finish',percent:100,details:[{file:source,reason:'未识别到结算画面'}]}});
 assert.match(await p.innerText('#progressMessage'),/结算画面/);
 await patch(p,{progress:{...start,status:'done',stage:'finish',percent:100,exported:1,failed:1}});
 assert.match(await p.innerText('#progressTitle'),/部分完成/);
 assert.equal((await ops(p,'scan')).length,3);assert.equal((await ops(p,'upload')).length,0);
 await checked(p);
});

test('U8 · OBS 测试连接只读，认证失败和成功开练清空密码，录制时锁定清空',async t=>{
 const p=await desktop(t,{rows:[plain]});
 await nav(p,1);
 const token='test-fixture-password';
 assert.equal(await p.isChecked('#obsRemember'),false);
 assert.equal(await p.getAttribute('#pw','type'),'password');assert.equal(await p.inputValue('#exe'),'spice64.exe');
 await p.fill('#pw',token);await p.evaluate(()=>{lab.connection='failed'});await p.click('#obsCheck');
 assert.match(await p.innerText('#obsFeedback'),/密码错误/);assert.equal(await p.inputValue('#pw'),'');
 await p.fill('#pw',token);await p.evaluate(()=>{lab.connection='active'});await p.click('#obsCheck');
 assert.match(await p.innerText('#obsFeedback'),/已在录制/);assert.equal((await ops(p,'begin')).length,0);
 await p.fill('#pw',token);await p.evaluate(()=>{lab.connection='ok'});await p.click('#obsCheck');
 assert.match(await p.innerText('#obsFeedback'),/已连接/);assert.equal(await p.inputValue('#pw'),'');
 assert.equal(await p.isVisible('#obsSaved'),false);assert.match(await p.getAttribute('#pw','placeholder'),/本次/);
 await p.click('#begin');assert.equal(await p.inputValue('#pw'),'');
 assert.deepEqual(await ops(p,'begin'),[{op:'begin',password:'',remember:false,exe:'spice64.exe',upload:false}]);
 assert.ok(!(await p.evaluate(()=>JSON.stringify([latest,localStorage,sessionStorage,document.body.innerText]))).includes(token));
 assert.equal(await p.isEnabled('#end'),true);
 await nav(p,2);assert.equal(await p.isDisabled('#clearResults'),true);
 await nav(p,0);assert.equal(await p.isDisabled('#scan'),true);
 await p.click('#status');assert.equal(await p.isVisible('#end'),true);
 await patch(p,{recording:{elapsed:105,seen:true,exe:'spice64.exe',remaining:12}});
 assert.match(await p.innerText('#recordState'),/12 秒/);
 await p.click('#end');assert.match(await p.innerText('#recordState'),/导出 1 条.*跳过 1 条.*失败 1 条/);
 assert.equal(await p.isDisabled('#begin'),false);
 await checked(p);
});

test('U8 · 取消更换和连接失败保留原密码，确认清除后取消勾选',async t=>{
 const p=await desktop(t,{width:360,height:700});
 await nav(p,1);
 await p.check('#obsRemember');await patch(p,{busy:''});
 assert.equal(await p.isChecked('#obsRemember'),true);
 await p.fill('#pw','first-fixture');await p.click('#obsCheck');
 assert.equal(await p.isVisible('#obsSaved'),true);assert.equal(await p.inputValue('#pw'),'');
 await p.click('#obsChange');await p.fill('#pw','replacement-fixture');await p.uncheck('#obsRemember');
 assert.match(await p.innerText('#obsPasswordWarning'),/验证成功后将清除原密码/);
 await p.click('#obsChange');await layout(p,1);
 assert.equal(await p.isVisible('#pw'),false);assert.equal(await p.inputValue('#pw'),'');
 assert.equal(await p.isChecked('#obsRemember'),true);
 await p.evaluate(()=>{lab.connection='offline'});await p.click('#obsCheck');
 assert.match(await p.innerText('#obsFeedback'),/连接不到/);
 assert.equal(await p.isVisible('#obsSaved'),true);
 assert.deepEqual((await ops(p,'obsCheck')).at(-1),{op:'obsCheck',password:'',remember:true});
 await p.click('#obsClear');await p.click('#confirmNo');
 assert.equal((await ops(p,'obsClear')).length,0);assert.equal(await p.isVisible('#obsSaved'),true);
 await p.click('#obsClear');await p.click('#confirmYes');
 assert.equal((await ops(p,'obsClear')).length,1);assert.equal(await p.isVisible('#pw'),true);
 assert.equal(await p.isChecked('#obsRemember'),false);assert.equal(await p.isVisible('#obsSaved'),false);
 await checked(p);
});

test('U8 · 更换密码保存失败，验证成功的临时密码仍可直接开练',async t=>{
 const p=await desktop(t);
 await nav(p,1);
 await patch(p,{obsCredential:{saved:true,stored:true}});
 await p.click('#obsChange');await p.fill('#pw','new-fixture');
 await p.evaluate(()=>{lab.connection='storage-failed'});await p.click('#obsCheck');
 assert.equal(await p.inputValue('#pw'),'');
 assert.match(await p.innerText('#obsPasswordWarning'),/本次可用/);
 assert.match(await p.getAttribute('#pw','placeholder'),/已验证/);
 await p.click('#begin');
 assert.deepEqual(await ops(p,'begin'),[{op:'begin',password:'',remember:true,exe:'spice64.exe',upload:false}]);
 assert.equal(await p.isEnabled('#end'),true);
 await checked(p);
});

test('U9 · 模拟登录状态、未完成稿件保护与重传确认',async t=>{
 const check=entry('check',1,'检查结果','uncertain',{pageOpen:true});
 const p=await desktop(t,{rows:[plain,ready,check]});
 assert.equal(await p.isChecked('#auto'),false);
 await p.click('#login');assert.match(await p.innerText('#auth'),/扫码/);
 const delivery=await p.evaluate(()=>lab.state.delivery);
 await patch(p,{delivery:{...delivery,auth:'unknown'}});
 assert.match(await p.innerText('#toastText'),/尚未确认登录/);
 await p.click('#login');
 await patch(p,{delivery:{...delivery,auth:'ready'}});
 assert.match(await p.innerText('#auth'),/验证|已登录/);
 await p.locator('#auto').check();
 assert.match(await p.innerText('#deliveryHint'),/自动上传.*本页已记住/);
 await nav(p,1);assert.equal(await p.isChecked('#auto'),false);
 await nav(p,0);assert.equal(await p.isChecked('#auto'),true);
 await p.evaluate(file=>{lab.pick=[file]},source);await p.click('#pickFiles');await p.click('#scan');
 assert.equal((await ops(p,'scan'))[0].upload,true);
 await patch(p,{busy:'上传中',delivery:{...delivery,auth:'ready',active:'ok'},progress:{...start,stage:'upload',percent:92}});
 assert.equal(await p.isVisible('#cancel'),false);assert.equal(await p.isVisible('#pause'),true);
 await p.click('#pause');assert.equal((await ops(p,'pause')).length,1);
 await patch(p,{busy:'',delivery:{...delivery,auth:'login',waiting:1,check:1},
   progress:{...start,stage:'finish',percent:100,status:'done',exported:1}});
 assert.equal(await p.isChecked('#auto'),true);
 await nav(p,2);assert.equal(await p.isVisible('#auto'),false);
 assert.equal(await p.isDisabled('#upload'),true);
 const row=p.locator('article[data-id=check]');
 assert.equal(await row.getByRole('button',{name:'允许重传'}).count(),0);
 await row.getByRole('button',{name:'只读复核'}).click();assert.equal((await ops(p,'verify')).length,1);
 await patch(p,{rows:[{...check,pageOpen:false},ready,plain]});
 await row.getByRole('button',{name:'允许重传'}).click();
 assert.match(await p.innerText('#confirmText'),/重复/);await p.click('#confirmNo');
 assert.equal((await ops(p,'retry')).length,0);
 await row.getByRole('button',{name:'允许重传'}).click();await p.click('#confirmYes');
 await p.waitForFunction(()=>lab.ops.some(e=>e.op==='retry'));
 assert.deepEqual(await ops(p,'retry'),[{op:'retry',id:'check',confirm:true}]);assert.equal((await ops(p,'upload')).length,0);
 await nav(p,5);await p.click('#forget');await p.click('#confirmNo');assert.equal((await ops(p,'forget')).length,0);
 await checked(p);
});

test('设置 · 离线可读版本记录，新版本展开，旧版本可选且可键盘关闭',async t=>{
 const p=await desktop(t,{local:true,width:824,height:625});
 await patch(p,{version:'1.2.0-beta.1'});await nav(p,5);
 assert.match(await p.innerText('#currentVersion'),/1\.2\.0-beta\.1/);
 await p.click('#releaseNotes');
 assert.equal(await p.locator('#releaseList details[open]').count(),1);
 assert.match(await p.innerText('#releaseList'),/本地变更记录/);
 assert.equal(await p.locator('#releaseList details').last().locator('li').isVisible(),false);
 await p.locator('#releaseList summary').last().click();
 assert.match(await p.innerText('#releaseList'),/同页多稿/);
 await p.keyboard.press('Escape');assert.equal(await p.isVisible('#releaseDialog'),false);
 await checked(p);
});

test('U9 · 旧队列按每条原设置警示自动发布，取消、批量和单条确认均核对范围',async t=>{
 const saved={autoPublish:true,cover:'recommend',join:true,group:'IIDX-12'};
 const a=entry('saved',0,'已排队','queued',{publishBatch:'b',publish:saved});
 const b=entry('legacy',1,'已排队','queued',{publish:saved});
 const c=entry('closed',2,'已手动处理','done',{lamp:1,submissionAttempted:true});
 const p=await desktop(t,{rows:[a,b,c],width:970,height:630});
 await patch(p,{delivery:{auth:'unknown',waiting:2,check:0,review:0},publish:{autoPublish:false,tags:[],cover:'recommend',group:'',folder:''}});
 await nav(p,2);
 assert.equal(await p.locator('[data-id="closed"]').getByText('允许重传').count(),0);
 await p.click('#upload');
 assert.match(await p.innerText('#confirmYes'),/仅上传/);
 assert.match(await p.innerText('#confirmText'),/混选.*不会自动提交/);
 const items=await p.locator('#confirmItems li').allTextContents();
 assert.equal(items.length,2);
 assert.match(items[0],/Flash Back.*需手动核对.*IIDX-12/);
 assert.match(items[1],/测试曲.*仅上传/);
 await p.click('#confirmNo');assert.deepEqual(await ops(p,'resume'),[]);
 await p.click('[data-resume-one="saved"]');await p.click('#confirmNo');
 assert.deepEqual(await ops(p,'resumeOne'),[]);
 await p.click('[data-resume-one="saved"]');await p.click('#confirmYes');
 await p.waitForFunction(()=>window.lab.ops.some(x=>x.op==='resumeOne'));
 assert.deepEqual(await ops(p,'resumeOne'),[{op:'resumeOne',id:'saved',publishIds:['saved']}]);
 await p.click('#upload');await p.click('#confirmYes');
 await p.waitForFunction(()=>window.lab.ops.some(x=>x.op==='resume'));
 assert.deepEqual(await ops(p,'resume'),[{op:'resume',publishIds:['saved']}]);
 await p.check('#selectAllClips');await p.click('#uploadSelected');
 assert.match(await p.innerText('#confirmTitle'),/上传 2 条，手动发布/);
 await p.click('#confirmYes');
 await p.waitForFunction(()=>window.lab.ops.some(x=>x.op==='uploadSelected'));
 const batch=await ops(p,'uploadSelected');
 assert.equal(batch.length,1);assert.deepEqual(batch[0].publishIds,['saved']);
 assert.deepEqual(batch[0].ids,['saved','legacy']);
 await checked(p);
});

test('U9 · 1 条未确认不锁死 7 条排队，扫码可回到原窗口，投递统计和暂停操作可见',async t=>{
 const unknown=entry('unknown',0,'核对上传结果','uncertain');
 const queued=Array.from({length:7},(_,i)=>entry('queue'+i,1,'已排队','queued'));
 const p=await desktop(t,{rows:[unknown,...queued,plain],width:930,height:620,scale:1.5});
 const q={auth:'unknown',waiting:7,check:1,uncertain:1,review:0};
 await patch(p,{delivery:q});
 assert.match(await p.innerText('#queueCount'),/排队 7 条.*待检查 1 条/);
 await p.click('#queueLink');await layout(p,2);
 assert.match(await p.innerText('#deliveryHint'),/1 条上传结果不明.*跳过/);
 assert.equal(await p.locator('[data-resume-one]').count(),7);
 assert.equal(await p.locator('#results [data-id="unknown"] [data-resume-one]').count(),0);
 assert.equal(await p.isEnabled('#upload'),true);
 await p.click('[data-resume-one="queue2"]');
 assert.deepEqual(await ops(p,'resumeOne'),[{op:'resumeOne',id:'queue2'}]);
 assert.equal((await ops(p,'resume')).length,0);
 const active={...q,auth:'login',active:'queue2',activePhase:'login',activeMessage:'等待扫码，登录后自动继续'};
 await patch(p,{busy:'等待扫码',delivery:active});
 assert.equal(await p.innerText('#pause'),'暂停等待');
 assert.match(await p.innerText('#deliveryHint'),/扫码.*自动继续/);
 assert.equal(await p.isVisible('#upload'),false);
 assert.equal(await p.isEnabled('#login'),true);
 await p.click('#login');
 assert.deepEqual(await ops(p,'focus'),[{op:'focus',id:'queue2'}]);
 assert.deepEqual(await ops(p,'login'),[]);
 await p.click('#pause');assert.deepEqual(await ops(p,'pause'),[{op:'pause'}]);
 await patch(p,{busy:'',delivery:q});
 await p.click('#upload');assert.deepEqual(await ops(p,'resume'),[{op:'resume'}]);
 await p.click('[data-upload-one="ok"]');
 assert.deepEqual(await ops(p,'upload'),[{op:'upload',id:'ok',waitForLogin:true}]);
 await patch(p,{delivery:{...q,review:1,check:2}});
 for(const selector of ['#upload','[data-resume-one="queue2"]','[data-upload-one="ok"]'])
  assert.equal(await p.isDisabled(selector),true);
 await nav(p,0);
 await patch(p,{busy:'正在等手机确认',delivery:active,progress:{...start,stage:'upload',percent:92,message:'等待扫码，登录后自动继续'}});
 assert.match(await p.innerText('#progressPct'),/总体 92%/);
 assert.doesNotMatch(await p.innerText('#queueCount'),/登录后自动继续/);
 const progress={...start,stage:'finish',percent:100,status:'done',exported:2,delivery:{ready:1,waiting:1}};
 await patch(p,{busy:'',delivery:q,progress});
 assert.match(await p.innerText('#progressTitle'),/上传待处理/);
 assert.match(await p.innerText('#progressSummary'),/待手动发布 1 条.*待上传 1 条/);
 assert.equal(await p.isVisible('#progressTrack'),false);
 await patch(p,{progress:{...progress,delivery:{ready:2,waiting:0}}});
 assert.doesNotMatch(await p.innerText('#progressTitle'),/上传待处理/);
 assert.match(await p.innerText('#progressSummary'),/待手动发布 2 条/);
 await checked(p);
});

test('B7 · 已上传或提交不明不收起，取得提交成功回执后自动移入历史',async t=>{
 const draft=entry('auto-draft',1,'正在提交','submitting',{uploaded:true,submissionAttempted:true});
 const p=await desktop(t,{rows:[draft]});
 await nav(p,2);
 assert.equal(await p.innerText('#clipCount'),'1');
 for(const phase of ['prepared','submitting','unconfirmed']){
  await patch(p,{rows:[{...draft,phase}]});
  assert.equal(await p.isVisible('[data-id=auto-draft]'),true);
  assert.equal(await p.innerText('#pendingCount'),'1');
 }
 await patch(p,{rows:[{...draft,phase:'submitted',status:'已提交',note:'可查看审核进度。'}]});
 assert.equal(await p.isVisible('[data-id=auto-draft]'),false);
 assert.equal(await p.isVisible('#clipCount'),false);
 assert.equal(await p.innerText('#publishedCount'),'1');
 assert.match(await p.innerText('#results'),/全部处理完毕/);
 assert.equal(await p.isVisible('#toastUndo'),false);
 await p.click('#clipsPublished');
 assert.equal(await p.locator('#results .pill').innerText(),'已提交');
 assert.equal(await p.isVisible('#undoPublished'),false);
 assert.equal(await p.locator('#results input').count(),0);
 assert.equal(await p.locator('[data-upload-one]').count(),0);
 await patch(p,{rows:[plain,{...draft,phase:'submitted',status:'已提交'}]});
 assert.equal(await p.innerText('#clipCount'),'1');
 assert.equal(await p.isVisible('[data-id=ok]'),false);
 await nav(p,0);await nav(p,2);
 assert.equal(await p.isVisible('[data-id=ok]'),true);
 assert.equal(await p.isVisible('[data-id=auto-draft]'),false);
 for(const op of ['upload','resume','setManualPublication','clearResults'])assert.deepEqual(await ops(p,op),[]);
 await checked(p);
});
test('U9 · 只看队列能找回第二页的旧任务，切换筛选不会发送或修改成片',async t=>{
 const older=entry('queued-old',1,'已排队','queued',{note:'等待上传'});
 const newer=Array.from({length:24},(_,i)=>entry('fresh-'+i,1,'已导出'));
 const p=await desktop(t,{rows:[...newer,older,skipped]});
 await patch(p,{delivery:{auth:'unknown',waiting:1,check:0,review:0}});
 await nav(p,2);
 assert.equal(await p.locator('#results article').count(),20);
 await p.click('#queueFilter');
 assert.equal(await p.locator('#results article').count(),1);
 assert.equal(await p.isVisible('[data-resume-one="queued-old"]'),true);
 assert.equal(await p.isVisible('#clipPager'),false);
 assert.equal(await p.isVisible('#all'),false);
 assert.equal(await p.innerText('#queueFilter'),'返回未发布');
 assert.equal(await p.isDisabled('#clearResults'),true);
 await p.click('#queueFilter');
 assert.equal(await p.isEnabled('#clearResults'),true);
 assert.equal(await p.locator('#results article').count(),20);
 assert.equal(await p.isVisible('#all'),true);
 for(const op of ['upload','resume','resumeOne','handled'])assert.deepEqual(await ops(p,op),[]);
 await checked(p);
});

test('U9/R1 · 仅本地不显示扫码入口，曲库按曲师、谱面、灯色筛选',async t=>{
 const p=await desktop(t,{local:true,rows:[plain]});
 for(const i of [0,1,2,5]){
  await nav(p,i);assert.equal(await p.isVisible('#login'),false);
  assert.equal(await p.isVisible('#settingsLogin'),false);assert.equal(await p.isVisible('#postingSettings'),false);assert.equal(await p.isVisible('#auto'),false);
  assert.equal(await p.isChecked('#auto'),false);assert.equal(await p.isVisible('#upload'),false);
 }
 await nav(p,3);assert.equal(await p.locator('#songList tr').count(),3);
 await p.fill('#search','ＫＯＲＳ');assert.equal(await p.locator('#songList tr').count(),1);
 assert.match(await p.innerText('#songList'),/Flash Back 90's/);
 await p.fill('#search','');await p.selectOption('#chartFilter','SPA');await p.selectOption('#lampFilter','2');
 assert.equal(await p.locator('#songList tr').count(),1);
 assert.match(await p.innerText('#songList'),/12 级/);assert.match(await p.innerText('#songList'),/闪灯/);
 await p.selectOption('#lampFilter','1');assert.equal(await p.isVisible('#noSongs'),true);
 await p.selectOption('#chartFilter','');await p.selectOption('#lampFilter','lit');
 assert.equal(await p.locator('#songList tr').count(),2);
 assert.doesNotMatch(await p.innerText('body'),/导入旧灯|★|硬白/);
 await checked(p);
});

test('U6/U9 · 投稿简介编辑、取消、保存错误与录制锁定',async t=>{
 const p=await desktop(t,{rows:[plain]});
 await nav(p,5);assert.equal(await p.isVisible('#postingSettings'),true);
 await p.click('[data-help=posting]');assert.match(await p.innerText('#helpBody'),/60 字/);
 await p.keyboard.press('Escape');
 await p.click('#editPosting');assert.match(await p.innerText('#postingHelp'),/留空.*省略/);
 await p.fill('#postingDevice','不保存');await p.click('#cancelPosting');
 assert.equal((await ops(p,'savePosting')).length,0);
 await p.click('#editPosting');assert.equal(await p.inputValue('#postingDevice'),'');
 await p.fill('#postingDevice','  自用手台  ');await p.fill('#postingStyle','2P');
 await patch(p,{owner:true,recording:{manual:true,elapsed:1}});
 assert.equal(await p.isVisible('#postingLocked'),true);assert.ok(await p.isDisabled('#savePosting'));
 await patch(p,{owner:false,recording:null});
 await p.evaluate(()=>{lab.errorSaving=true});await p.click('#savePosting');
 assert.match(await p.innerText('#postingError'),/模拟保存失败/);
 assert.equal(await p.inputValue('#postingStyle'),'2P');
 assert.equal(await p.isVisible('#postingDialog'),true);
 await p.evaluate(()=>{lab.errorSaving=false});await p.click('#savePosting');
 await p.waitForFunction(()=>!document.getElementById('postingDialog').open);
 assert.deepEqual((await ops(p,'savePosting')).at(-1),{op:'savePosting',device:'自用手台',style:'2P'});
 assert.match(await p.innerText('#postingDesc'),/自用手台.*2P/);
 await nav(p,2);await p.locator('[data-id=ok]').getByRole('button',{name:'投稿信息'}).click();
 assert.doesNotMatch(await p.innerText('#metaDesc'),/自用手台/);
 await checked(p);
});

test('U7 · 真正拖动标注后方能保存，切换时间不能误用上一帧选区',async t=>{
 const p=await desktop(t,{width:1130,height:960});
 await nav(p,5);await p.locator('#advanced > summary').click();await p.locator('#calibration > summary').click();
 await p.fill('#file',source);await p.click('#load');
 await p.waitForFunction(()=>document.getElementById('cvPlaceholder').hidden);
 await p.selectOption('#type','title');
 const drag=async()=>{
  await p.locator('#cv').scrollIntoViewIfNeeded();
  const {x,y,width,height}=await p.locator('#cv').boundingBox();
  await p.mouse.move(x+.20*width,y+.30*height);
  await p.mouse.down();await p.mouse.move(x+.60*width,y+.50*height,{steps:5});await p.mouse.up();
  assert.equal(await p.isEnabled('#mark'),true);
 };
 await drag();
 await p.fill('#sec','18.5');assert.ok(await p.isDisabled('#mark'));
 await p.click('#show');await p.waitForFunction(()=>document.getElementById('cvPlaceholder').hidden);
 await drag();await p.click('#mark');
 assert.ok(await p.isDisabled('#mark'));
 const [saved]=await ops(p,'mark');
 assert.equal(saved.k,'title');assert.equal(saved.f,source);assert.equal(saved.t,18.5);
 saved.a.forEach((v,i)=>assert.ok(Math.abs(v-[.2,.3,.4,.2][i])<.01));
 await p.click('#del');await p.click('#confirmNo');
 assert.equal((await ops(p,'mark')).length,1);
 await p.click('#del');await p.click('#confirmYes');
 await p.waitForFunction(()=>lab.ops.filter(e=>e.op==='mark').length===2);
 assert.deepEqual((await ops(p,'mark'))[1],{op:'mark',k:'title'});
 await checked(p);
});
