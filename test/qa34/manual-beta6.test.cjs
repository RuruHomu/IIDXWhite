'use strict';
// Real settings / queue / persistence and browser UI, isolated from the user's
// profile and from the network. No upload or native command is permitted.
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {desktop,browserOffline,root}=require('./lab.cjs');
const {phase,DeliveryQueue,labels}=require('../../bili.cjs');
const {publicationStamp,setManualPublication,clearable}=require('../../work.cjs');
const {settings}=require('../../player.cjs');
let browser;
after(async()=>{await browser?.close()});
const open=async(t,data)=>desktop(t,browser??=await browserOffline(),{
 data,source:process.env.IIDX_QA14_SOURCE||root,scale:1,viewport:{width:1214,height:930}
});
const sample=(n,state='ready')=>({
 id:'sample-'+n,title:['Time To Empress','Unicorn tail','VEGA','waxing and wanding','Scripted Connection⇒ H mix'][n-35]||'示例曲 '+String(n).padStart(2,'0'),
 key:'demo-'+n,level:n%3===0?12:11,lamp:1,chart:n%3===0?'SPL':'SPA',dj:n%3===0?'B':'A',score:1700+n,
 gameVersion:34,date:'2026-12-30',start:n*149,end:n*149+132,at:n*149+127,
 out:'clips/sample-'+n+'.mp4',publishBatch:'upload-1',uploaded:state==='ready',
 bili:{phase:state,updated:'2026-12-30T04:05:06Z'},note:'请在原窗口手动发布。'
});
const rowset=()=>Array.from({length:39},(_,i)=>sample(i+1));
const item=r=>({id:r.id,stamp:publicationStamp(r)});
const req=(rows,undo=false)=>({op:'setManualPublication',confirm:true,undo,items:rows.map(item)});
const nav=(p,tab)=>p.locator('#nav [data-tab="'+tab+'"]').click();
const shot=async(p,name)=>{
 if(process.env.IIDX_B6_SHOTS!=='1')return;
 const dir=path.join(root,'.verify','beta6','evidence');
 fs.mkdirSync(dir,{recursive:true});
 await p.screenshot({path:path.join(dir,name+'.png'),animations:'disabled'});
};
const confirm=async p=>{
 await p.click('#publicationConfirm');
 await p.waitForFunction(()=>!document.getElementById('publicationDialog').open&&!working);
};
test('B6 · 批量标记和撤销须逐条核对，回滚失败的整批写入，不更改上传回执',()=>{
 const state={rows:rowset()},before=structuredClone(state);
 const queue=new DeliveryQueue({state,save:assert.fail,host:assert.fail,log:assert.fail});
 let calls=0;
 const save=()=>{calls++};
 const first=state.rows[0],second=state.rows[1],pair=req([first,second]);
 for(const bad of [{...pair,confirm:false},{...pair,undo:'false'},{...pair,items:[]},req([first,first]),req([first,sample(57)]),
   {...pair,items:[item(first),{...item(second),stamp:'stale'}]},req([first],true)])
  assert.throws(()=>setManualPublication(state,bad,save));
 for(const change of [{cleared:true},{submissionAttempted:true},{out:''},{uploaded:false},{out:'different.mp4'},
   {bili:{phase:'ready',allowResend:true}},{publishBatch:'new'}]){
  const copy=structuredClone(state);
  Object.assign(copy.rows[1],change);
  assert.throws(()=>setManualPublication(copy,pair,save));
  assert.equal(phase(copy.rows[0]),'ready');
 }
 assert.throws(()=>setManualPublication({rows:[first,second,structuredClone(second)]},pair,save));
 assert.throws(()=>setManualPublication(state,pair,()=>{throw Error('out of space')}),/out of space/);
 assert.deepEqual(state,before);
 assert.equal(calls,0);
 setManualPublication(state,pair,save);
 assert.equal(calls,1);assert.equal(queue.view.ready,37);
 assert.equal(labels[phase(first)],'已手动发布');assert.equal(first.bili.phase,'ready');
 assert.equal(first.bili.updated,before.rows[0].bili.updated);
 assert.equal(first.uploaded,true);assert.equal(first.submissionAttempted,undefined);
 assert.equal(clearable(first,queue),true);
 assert.throws(()=>queue.reset(first,true));assert.throws(()=>queue.handled(first));
 assert.throws(()=>setManualPublication(state,pair,save));
 const undo=req([first,second],true),marked=structuredClone(state);
 assert.throws(()=>setManualPublication(state,undo,()=>{throw Error('save failed')}),/save failed/);
 assert.deepEqual(state,marked);
 setManualPublication(state,undo,save);
 assert.equal(calls,2);assert.deepEqual(state,before);
 assert.equal(queue.view.ready,39);assert.equal(clearable(first,queue),false);
});
test('B6 · 39 条全部手动发布，一次确认，重启后全部撤销并还原原始记录',async t=>{
 const rows=rowset(),lab=await open(t,{rows}),{p}=lab;
 await nav(p,'成片');
 await p.click('#markPublished');
 assert.equal(await p.locator('#publicationAll').isChecked(),true);
 assert.equal(await p.innerText('#publicationConfirm'),'确认标记（39）');
 await confirm(p);
 assert.equal(await p.innerText('#queueCount'),'已手动发布 39 条');
 assert.equal(await p.isVisible('#markPublished'),false);
 assert.equal(await p.isVisible('#undoPublished'),true);
 assert.equal(new Set(lab.saved().rows.map(r=>r.bili.manualMark.batch)).size,1);
 await lab.restart();await nav(p,'成片');
 assert.equal(await p.innerText('#queueCount'),'已手动发布 39 条');
 await shot(p,'标记完成');
 await p.click('#undoPublished');
 assert.equal(await p.locator('#publicationList :checked').count(),39);
 assert.equal(await p.innerText('#publicationConfirm'),'确认撤销（39）');
 await confirm(p);
 assert.equal(await p.innerText('#queueCount'),'待手动发布 39 条');
 assert.equal(await p.isVisible('#undoPublished'),false);
 assert.deepEqual(lab.saved().rows,rows);
 assert.deepEqual(lab.ops.map(o=>o.op),['setManualPublication','setManualPublication']);
});
test('B6 · 39 条跨页勾选、排除一首、重启、多批撤销及清空保护',async t=>{
 const rows=rowset(),history={keep:1,...Object.fromEntries(rows.map(r=>[r.key,r.lamp]))};
 const lab=await open(t,{rows,history,done:{}}),{p}=lab;
 assert.equal((await lab.view()).known,Object.keys(history).length);
 p.setDefaultTimeout(8000);
 await nav(p,'成片');
 assert.equal(await p.locator('#results article').count(),20);
 assert.match(await p.innerText('#queueCount'),/待手动发布 39 条/);
 await shot(p,'成片待办');
 await p.getByRole('button',{name:'下一页',exact:true}).first().click();
 await p.click('#markPublished');
 const boxes=p.locator('#publicationList input');
 assert.equal(await boxes.count(),39);assert.equal(await p.locator('#publicationList :checked').count(),39);
 assert.equal(await p.evaluate(()=>document.activeElement.id),'publicationCancel');
 await p.uncheck('#publicationAll');assert.equal(await p.isDisabled('#publicationConfirm'),true);
 await p.check('#publicationAll');await boxes.nth(2).uncheck();
 assert.equal(await p.locator('#publicationAll').evaluate(e=>e.indeterminate),true);
 assert.match(await p.innerText('#publicationCount'),/38 \/ 39/);
 await shot(p,'跨页清单');
 await p.keyboard.press('Escape');assert.deepEqual(lab.saved().rows,rows);
 await p.click('#markPublished');await boxes.last().uncheck();
 await p.evaluate(()=>refresh());
 assert.equal(await boxes.last().isChecked(),false);
 await confirm(p);
 assert.equal(lab.saved().rows.filter(r=>phase(r)==='manualPublished').length,38);
 assert.equal(phase(lab.saved().rows[0]),'ready');
 assert.deepEqual(lab.saved().history,history);
 await lab.restart();await nav(p,'成片');
 assert.match(await p.innerText('#queueCount'),/待手动发布 1 条.*已手动发布 38 条/);
 assert.equal(await p.locator('#results article').count(),1);
 assert.equal(await p.locator('#results article').filter({hasText:'请在原窗口'}).count(),1);
 assert.equal(await p.isVisible('#queueFilter'),false);
 await p.click('#markPublished');assert.equal(await boxes.count(),1);
 await confirm(p);assert.equal(await p.isVisible('#markPublished'),false);
 assert.equal(await p.isVisible('#queueFilter'),false);
 assert.equal(await p.innerText('#queueCount'),'已手动发布 39 条');
 assert.equal(await p.isDisabled('#clearResults'),true);
 await p.click('#clipsPublished');
 assert.equal(await p.locator('#results article').count(),20);
 assert.equal(await p.locator('#results article').getByText('允许重传').count(),0);
 assert.equal(await p.isEnabled('#clearResults'),true);
 await p.click('#undoPublished');
 assert.equal(await boxes.count(),39);assert.equal(await p.locator('#publicationList :checked').count(),1);
 await confirm(p);assert.equal(phase(lab.saved().rows[0]),'ready');
 await p.click('#undoPublished');await p.uncheck('#publicationAll');await boxes.nth(14).check();await confirm(p);
 assert.match(await p.innerText('#queueCount'),/待手动发布 2 条.*已手动发布 37 条/);
 await lab.ask({op:'clearResults',confirm:true});
 const saved=lab.saved();
 assert.equal(saved.rows.filter(r=>r.cleared).length,37);
 assert.equal(saved.rows.filter(r=>!r.cleared&&phase(r)==='ready').length,2);
 assert.deepEqual(lab.ops.map(o=>o.op),['setManualPublication','setManualPublication','setManualPublication','setManualPublication','clearResults']);
});
test('B6 · 排除其他状态、同名不同稿以及过期清单，不勾选或触发上传操作',async t=>{
 const one=sample(1),two={...sample(2),title:one.title};
 const rows=[one,two,...['queued','login','blocked','review','cover','uncertain','done','duplicate','submitted','unconfirmed',''].map((s,n)=>sample(3+n,s)),
  {...sample(91),cleared:true},sample(92),sample(92)];
 const lab=await open(t,{rows}),{p}=lab;
 await nav(p,'成片');await p.click('#markPublished');
 assert.equal(await p.locator('#publicationList input').count(),2);
 const stale=req([one,two]);
 await lab.ask(req([one]));
 await assert.rejects(lab.ask(stale),/未更改任何标记/);
 await p.evaluate(()=>refresh());
 assert.equal(await p.isDisabled('#publicationConfirm'),true);assert.ok(await p.isVisible('#publicationError'));
 assert.equal(phase(lab.saved().rows[1]),'ready');await p.keyboard.press('Escape');
 await p.click('#markPublished');await confirm(p);
 assert.deepEqual(lab.saved().rows.slice(2),rows.slice(2));
 assert.ok(lab.ops.every(o=>o.op==='setManualPublication'));
});
test('B6 · 旧版不筛选设置自动迁移，保留玩家条件，窄窗口和侧栏无横向溢出',async t=>{
 const old={...settings({mode:'SP',side:'2P',minLamp:-2,minGrade:'AA',levels:[8],upgrade:false,record:true}),capture:'all'};
 const lab=await open(t,{player:old,rows:rowset()}),{p}=lab;
 assert.deepEqual((await lab.view()).player,settings(old));
 assert.equal(await p.locator('#captureMode').count(),0);
 assert.ok(await p.isVisible('#scoreModes')&&await p.isVisible('#scoreThreshold'));
 assert.equal(await p.textContent('.brand-name'),'IIDX录像助手');
 assert.equal(await p.title(),'IIDX录像助手');
 assert.doesNotMatch(await p.innerText('#prefsPlayer'),/完整单曲|不限成绩/);
 await shot(p,'玩家信息');
 for(const [tab,id] of [['离线剪辑','offlineSummary'],['开练','recordSummary']]){
  await nav(p,tab);assert.match(await p.innerText('#'+id),/按成绩筛选.*2P.*8 级.*蓝灯.*AA/);
 }
 await nav(p,'成片');
 for(const [width,height] of [[1920,1080],[1366,768],[1214,930],[1151,510],[1001,520],[806,490],[805,496],[539,383],[440,400],[360,610],[320,560]]){
  await p.setViewportSize({width,height});
  const issues=await p.evaluate(()=>{
   const bad=[];
   for(const selector of ['aside','.brand','#nav','html']){
    const el=document.querySelector(selector);
    if(el.scrollWidth>el.clientWidth+1)bad.push([selector,el.clientWidth,el.scrollWidth]);
   }
   const bar=document.querySelector('aside').getBoundingClientRect();
   const brand=document.querySelector('.brand-name').getBoundingClientRect();
   if(brand.right>bar.right||brand.left<0)bad.push('brand cropped');
   return bad;
  });
  assert.deepEqual(issues,[],width+' × '+height+' '+JSON.stringify(issues));
  await p.click('#markPublished');
  assert.ok(await p.locator('#publicationConfirm').evaluate(b=>b.getBoundingClientRect().bottom<=innerHeight));
  assert.ok(await p.locator('#publicationList').evaluate(e=>e.clientHeight>=50&&e.scrollHeight>e.clientHeight&&e.scrollWidth<=e.clientWidth+1));
  if(width===539)await shot(p,'小窗清单');
  await p.keyboard.press('Escape');
 }
 await lab.ask({op:'savePlayer',player:old});
 assert.deepEqual(lab.saved().player,settings(old));assert.equal('capture' in lab.saved().player,false);
});
