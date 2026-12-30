'use strict';
// Offline regression for the collapsed (file-item only) creator page. The
// context is offline before any tab is opened. No cookies, user files or API.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {chromium}=require('playwright-core');
const {BiliWindow,uploadURL}=require('../../bili-browser.cjs');
const {DeliveryQueue,meta,phase}=require('../../bili.cjs');
const {deliver}=require('../../bili-form.cjs');
const {nextOutput}=require('../../export.cjs');
const sample=require('./sample.cjs');
const html=fs.readFileSync(path.join(__dirname,'mock.html'),'utf8');
const timing={readyMs:2000,startMs:400,pollMs:30,maxMs:2500,stepMs:500,settle:60,formMs:800};
let browser;
before(async()=>{browser=await chromium.launch({channel:'msedge',headless:true})});
after(async()=>{await browser?.close()});

async function offline(t,options={}){
 const ctx=await browser.newContext({serviceWorkers:'block'});
 t.after(()=>ctx.close());
 await ctx.setOffline(true);
 await ctx.route('**/*',route=>route.request().url()===uploadURL?
  route.fulfill({contentType:'text/html; charset=utf-8',body:html}):route.abort());
 await ctx.addInitScript(options=>{window.fixture={fileOnly:true,hold:true,...options}},options);
 const app=new BiliWindow({open:async()=>ctx});
 const call=app.call.bind(app);
 // Old single-owner mock. Real shared-page ownership is exercised by
 // publish34.test.cjs through SubmissionPage and the native selection map.
 app.call=(cmd,args)=>call(cmd,cmd==='choose'?{...args,clipId:args.id,sheet:[]}:args);
 return app;
}

// Modify just the visible status area, preserving the real selection event
// and the text, controls and counters from the shared mock.
async function status(page,mode){
 await page.evaluate(mode=>{
  const tasks=document.getElementById('tasks');
  const item=tasks.querySelector('.file-item');
  tasks.replaceChildren(item);
  const name=document.getElementById('video').files[0].name;
  const label=item.querySelector('.file-item-content-name');
  label.textContent=mode==='wrong'?'other.mp4':name;
  const state=item.querySelector('.file-item-content-status-text span');
  if(mode==='progress'||mode==='pending'){
   state.textContent=mode==='progress'?'上传中 37%':'上传中 100%';
  }else if(mode==='failed'){
   state.className='error';state.textContent='上传失败，请重试';
  }else window.complete();
  if(mode==='multiple')tasks.appendChild(item.cloneNode(true));
  if(mode==='extraRow')tasks.insertAdjacentHTML('beforeend','<div class="file-item">第二条任务</div>');
  if(mode==='conflict')tasks.insertAdjacentHTML('afterbegin',
   '<div class="task-status task-status-error"><span class="text">上传失败</span></div>');
  if(mode==='inconsistent')tasks.insertAdjacentHTML('afterbegin',
   '<div class="task-status task-status-pending"><span class="text">上传中 90%</span></div>');
  if(mode==='gate')tasks.insertAdjacentHTML('beforeend','<div>扫码登录</div>');
 },mode);
}
const file={name:'【IIDX34】Demo’s Mix SPL HC (2).mp4',mimeType:'video/mp4',buffer:Buffer.from('fake')};
async function selected(t){
 const app=await offline(t);
 const id=sample.id,info=meta(sample);
 await app.call('open',{id,title:info.title});
 await app.call('choose',{id,file});
 const page=app.tabs.get(id);
 const read=(op='read')=>app.call('page',{id,op,meta:info,filename:file.name});
 return {app,page,read};
}

test('总进度 100% 与文件进度 35% 冲突时，等待较慢一栏且不触碰表单',async t=>{
 const {page,read}=await selected(t);
 await status(page,'complete');
 await page.evaluate(()=>{
  document.getElementById('tasks').insertAdjacentHTML('afterbegin',
   '<div class="task-status task-status-success"><span class="text">上传完成</span> 100%</div>');
  document.querySelector('.file-item-content-status-text').append(' 35%');
 });
 assert.deepEqual(await read(),{phase:'sending',percent:35});
 assert.notEqual((await read('title')).acted,true);
 assert.equal(await page.inputValue('#title'),file.name.slice(0,-4));
});

test('文件行只显示单一上传进度时持续跟踪，100% 仍需等明确完成',async t=>{
 const {page,read}=await selected(t);
 await status(page,'progress');
 const moving=await read();
 assert.equal(moving.phase,'sending');assert.equal(moving.percent,37);
 await status(page,'pending');
 const last=await read();
 assert.equal(last.phase,'sending');assert.equal(last.percent,100);
 await page.evaluate(()=>window.complete());
 const ready=await read();
 assert.equal(ready.phase,'uploaded');assert.ok(ready.form);
 assert.equal(await page.evaluate(()=>window.selections),1);
});

test('折叠任务栏后按实际文件名跟踪，成功后自动填写并逐项读回，仅选文件一次',async t=>{
 const app=await offline(t);
 const id=sample.id,info=meta(sample,{join:true,group:'IIDX-11',quiet:true}),events=[],changes=[];
 const host=async(cmd,args)=>{
  const res=await app.call(cmd,args);
  if(cmd==='choose')await status(app.tabs.get(id),'progress');
  if(cmd==='page'&&args.op==='read'&&res.phase==='sending'&&res.percent===37)
   await app.tabs.get(id).evaluate(()=>window.complete());
  if(cmd==='page'&&args.op!=='read')changes.push(args.op);
  return res;
 };
 const result=await deliver(host,sample,info,file,s=>events.push(s),p=>events.push(p),timing);
 assert.deepEqual(result.missing,[]);assert.deepEqual(events,['sending',37,'checking']);
 const page=app.tabs.get(id);
 assert.equal(await page.inputValue('#title'),info.title);
 assert.equal(await page.locator('.season-enter-text-name').innerText(),'IIDX-11');
 assert.deepEqual(await page.locator('.tag-pre-wrp span').allInnerTexts(),info.tags);
 assert.deepEqual(await page.evaluate(()=>[window.selections,window.forbidden,window.editBeforeSuccess]),[1,0,0]);
 assert.ok(changes.includes('desc'));
});

test('异名、多个任务、失败、登录遮罩和冲突状态都不得触发填表',async t=>{
 const {page,read}=await selected(t);
 for(const mode of ['wrong','multiple','extraRow','failed','gate','conflict','inconsistent']){
  await status(page,mode);
  const view=await read();
  assert.notEqual(view.phase,'uploaded',mode);
  if(mode==='failed')assert.equal(view.phase,'failed');
  if(mode==='gate')assert.equal(view.phase,'login');
  assert.notEqual((await read('title')).acted,true,mode);
  assert.equal(await page.inputValue('#title'),file.name.slice(0,-4));
 }
 assert.deepEqual(await page.evaluate(()=>[window.selections,window.forbidden]),[1,0]);
});

function queue(t,seed=true){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'IIDX-Offline-'));
 const clips=path.join(root,'clips');fs.mkdirSync(clips);
 const rows=Array.from({length:9},(_,i)=>({...sample,id:String(i),key:'offline-'+i,title:'模拟 '+i}));
 const selected=[],opened=[],ready={phase:'uploaded',form:true,missing:[],
  flags:{title:true,desc:true,category:true,tags:true,declaration:true,group:true,quiet:true}};
 if(!seed)rows.forEach((r,i)=>{
  r.level=11+i%2;r.chart=['SPL','SPA','SPH'][i%3];r.lamp=1+i%3;
  if(i===3)r.title='模拟 3 / Demo: ☆';
 });
 for(const r of rows){
  r.out=nextOutput(clips,meta(r).title).file;
  fs.writeFileSync(r.out,'Offline queue fixture only');
 }
 t.after(()=>{for(const r of rows)fs.unlinkSync(r.out);fs.rmdirSync(clips);fs.rmdirSync(root)});
 if(seed){
  rows[0].bili={phase:'uncertain'};rows[0].note='未读到 B 站上传任务';
  for(const r of rows.slice(1,8))r.bili={phase:'queued'};
 }
 const q=new DeliveryQueue({state:{rows},root,meta,save:()=>{},log:()=>{},timing:{...timing,settle:0},
  host:async(cmd,args)=>{
   if(cmd==='open')opened.push(args.id);
   if(cmd==='choose')selected.push(args.id);
   if(cmd==='page')return selected.includes(args.id)?ready:{phase:'ready'};
   return true;
  }});
 return {q,rows,opened,selected};
}

test('从 1 个结果未知和 7 个排队的旧现场继续，只投未开始项',async t=>{
 const {q,rows,opened,selected}=queue(t);
 const before=structuredClone(rows[0]);
 assert.equal(q.view.waiting,7);assert.equal(q.view.check,1);
 await q.dispatch(q.waiting,{resume:true,skipUncertain:true});
 assert.deepEqual(selected,['1','2','3','4','5','6','7']);
 assert.deepEqual(opened,selected);
 assert.deepEqual(rows[0],before);
 assert.deepEqual(rows.slice(1,8).map(phase),Array(7).fill('ready'));
 assert.equal(q.view.check,1);assert.equal(q.view.waiting,0);
 assert.equal(phase(rows[8]),'');
});

test('自动批次只允许本次新片，既不重投旧片也不擅自清空待办',async t=>{
 const {q,rows,opened,selected}=queue(t);
 const previous=structuredClone(rows.slice(0,8));
 await q.dispatch([rows[8]],{automatic:true});
 assert.deepEqual(opened,['8']);assert.deepEqual(selected,['8']);
 assert.deepEqual(rows.slice(0,8),previous);
 assert.equal(phase(rows[8]),'ready');
 assert.equal(q.view.check,1);assert.equal(q.view.waiting,7);
});

test('跳过待核对项时，成绩指纹与未知项相同的排队片仍不重投',async t=>{
 const {q,rows,opened,selected}=queue(t);
 rows[1].key=rows[0].key;
 await q.dispatch(q.waiting,{resume:true,skipUncertain:true});
 assert.equal(phase(rows[1]),'duplicate');
 assert.equal(phase(rows[0]),'uncertain');
 assert.deepEqual(opened,['2','3','4','5','6','7']);assert.deepEqual(selected,opened);
});

test('7 条自动成片连续投递至独立空白表单，各操作一次，过往成片不跟随',async t=>{
 const {q,rows}=queue(t,false);
 const app=await offline(t,{hold:false,delay:0});
 const files=[];
 q.host=async(op,args)=>{
  const res=await app.call(op,args);
  if(op==='choose')files.push(path.basename(args.file));
  return res;
 };
 const current=rows.slice(1,8);
 await q.dispatch(current,{automatic:true});
 assert.deepEqual(current.map(phase),Array(7).fill('ready'));
 assert.deepEqual(files,current.map(r=>path.basename(r.out)));
 assert.equal(q.view.waiting,0);assert.equal(q.view.check,0);
 assert.equal(phase(rows[0]),'');assert.equal(phase(rows[8]),'');
 await q.verify(rows[3]); // Windows-safe basename differs from the final display title.
 assert.equal(phase(rows[3]),'ready');
 for(const r of current){
  const page=app.tabs.get(r.id);
  assert.equal(await page.inputValue('#title'),meta(r).title);
  assert.equal(await page.locator('.season-enter-text-name').count(),0);
  assert.equal(await page.locator('input[placeholder*="创作声明"]').inputValue(),'内容无需标注');
  assert.deepEqual(await page.evaluate(()=>[window.selections,window.forbidden,window.editBeforeSuccess]),[1,0,0]);
 }
});

for(const redirect of [false,true])test((redirect?'登录站跳回首页':'投稿页扫码')+'后自动继续本批次',async t=>{
 const {q,rows}=queue(t,false);
 const app=await offline(t,{login:!redirect,hold:false,delay:0});
 const passport='https://passport.bilibili.com/fixture-only';
 const home='https://member.bilibili.com/platform/home';
 if(redirect){
  const ctx=await app.connect();
  for(const url of [passport,home])await ctx.route(url,r=>r.fulfill({contentType:'text/html',body:'<p>Fixture</p>'}));
 }
 const row=rows[0],seen=[],chosen=[];
 Object.assign(q.timing,{loginMs:1800,loginPollMs:20});
 q.host=async(op,args)=>{
  if(op==='choose')chosen.push(args.id);
  const result=await app.call(op,args);
  const page=app.tabs.get(row.id);
  if(redirect&&op==='open')await page.goto(passport);
  if(result?.phase==='login'){
   seen.push([phase(row),q.auth,chosen.length]);
   if(seen.length===2){
    if(redirect)await page.goto(home);
    else await page.evaluate(()=>document.getElementById('gate').remove());
   }
  }
  return result;
 };
 await q.dispatch([row],{automatic:true});
 assert.deepEqual(seen[1],['login','login',0]);
 assert.deepEqual(chosen,[row.id]);assert.equal(phase(row),'ready');assert.equal(q.auth,'ready');
 const page=app.tabs.get(row.id);
 assert.deepEqual(await page.evaluate(()=>[window.selections,window.forbidden,window.editBeforeSuccess]),[1,0,0]);
});

test('打开时已有同名完成稿也不触碰原稿或选择文件',async t=>{
 const {q,rows}=queue(t,false),row=rows[0];
 const app=await offline(t);
 const attempts=[];
 q.host=async(op,args)=>{
  if(op==='choose'||op==='page'&&args.op!=='read')attempts.push(op);
  const result=await app.call(op,args);
  if(op==='open')await app.tabs.get(args.id).evaluate(filename=>{
   const tasks=document.getElementById('tasks');
   tasks.innerHTML='<div class="file-item"><span class="file-item-content-name"></span><div class="file-item-content-status-text"></div></div>';
   tasks.querySelector('.file-item-content-name').textContent=filename;
   document.getElementById('fields').hidden=false;
   document.getElementById('title').value='待编辑的原稿';
   window.complete();
  },path.basename(row.out));
  return result;
 };
 await q.dispatch([row],{automatic:true});
 const page=app.tabs.get(row.id);
 assert.deepEqual(attempts,[]);assert.equal(phase(row),'blocked');
 assert.equal(await page.inputValue('#title'),'待编辑的原稿');
 assert.deepEqual(await page.evaluate(()=>[window.selections,window.forbidden]),[0,0]);
});

for(const [label,spec,reason] of [
 ['提交后无状态',{noStatus:true},/未读到 B 站上传任务/],
 ['服务器提示失败',{fail:true},/上传失败/],
 ['卡在 100%',{hold:true},/等待 B 站上传完成超时/]
])test(label+'，中断重开后继续队列也不会重传原文件',async t=>{
 const {q,rows,selected}=queue(t,false);
 const app=await offline(t,spec);
 const afterRestart=q.host;
 let saved;
 q.save=()=>{saved=JSON.stringify(q.state)};
 q.host=(op,args)=>app.call(op,args);
 Object.assign(q.timing,{startMs:100,maxMs:550});
 await q.dispatch(rows.slice(0,2),{automatic:true});
 assert.equal(phase(rows[0]),'uncertain');assert.match(rows[0].note,reason);
 assert.ok(!rows[0].uploaded);assert.equal(phase(rows[1]),'queued');
 const page=app.tabs.get(rows[0].id);
 assert.deepEqual(await page.evaluate(()=>[window.selections,window.forbidden,window.editBeforeSuccess]),[1,0,0]);
 const state=JSON.parse(saved);
 const next=new DeliveryQueue({state,root:q.root,meta,save:()=>{},log:()=>{},host:afterRestart,timing:q.timing});
 assert.deepEqual(selected,[]);
 await next.dispatch(next.waiting,{resume:true,skipUncertain:true});
 assert.deepEqual(selected,[rows[1].id]);
 assert.deepEqual(state.rows[0],rows[0]);assert.equal(phase(state.rows[1]),'ready');
});

test('单一完成行缺少文件名时，仅接受匹配的原始标题作为首次确认',async t=>{
 const {app,page,read}=await selected(t);
 await status(page,'complete');
 await page.evaluate(()=>{
  document.querySelector('.file-item-content-name').remove();
  document.getElementById('title').value='无关旧稿';
 });
 assert.notEqual((await read()).phase,'uploaded');
 assert.notEqual((await read('title')).acted,true);
 await page.evaluate(()=>document.getElementById('title').value=document.getElementById('video').files[0].name.slice(0,-4));
 assert.equal((await read()).phase,'uploaded');
 assert.equal((await read('title')).acted,true);
 assert.notEqual((await read()).phase,'uploaded');
 const check=await app.call('page',{id:sample.id,op:'read',meta:meta(sample),filename:file.name,confirmedFile:true});
 assert.equal(check.phase,'uploaded');assert.equal(check.flags.title,true);
 assert.deepEqual(await page.evaluate(()=>[window.selections,window.forbidden,window.editBeforeSuccess]),[1,0,0]);
});

test('完成标记旁显示文件大小仍可回读，若同时有上传进度则停止填写',async t=>{
 const {page,read}=await selected(t);
 await status(page,'complete');
 const extra=async text=>page.evaluate(text=>{
  const line=document.querySelector('.file-item-content-status-text');
  const detail=line.querySelector('.detail')||document.createElement('span');
  detail.className='detail';detail.textContent=text;line.append(detail);
 },text);
 await extra(' 34.2 MB');
 const withSize=await read();
 await extra(' 上传中 80%');
 const conflicting=await read();
 assert.equal(conflicting.phase,'sending');assert.equal(conflicting.percent,80);
 assert.notEqual((await read('title')).acted,true);
 assert.equal(await page.inputValue('#title'),file.name.slice(0,-4));
 assert.equal(withSize.phase,'uploaded');assert.equal(withSize.form,true);
});
