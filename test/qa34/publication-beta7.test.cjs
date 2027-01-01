'use strict';
// Local Windows regression: isolated profile + real workbench. The QA bridge
// rejects outside requests, OBS, upload commands and native file operations.
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {desktop,browserOffline,root}=require('./lab.cjs');
const {phase}=require('../../bili.cjs');
const {clearResults}=require('../../work.cjs');
let browser;
after(async()=>{await browser?.close()});
const nav=(p,tab='成片')=>p.locator('#nav [data-tab="'+tab+'"]').click();
const names=['Scripted Connection⇒ H mix','waxing and wanding','VEGA','Unicorn tail','Time To Empress','THE DETONATOR','Double Dribble','True Blue','Hello Happiness'];
const clip=(i,state='ready')=>{
 const marked=state==='manualPublished',submitted=['unconfirmed','submitted'].includes(state);
 return {id:'clip-'+i,title:names[i-1]||'示例曲 '+String(i).padStart(2,'0'),key:'demo-'+i,level:i%3===1?12:11,
  chart:i===1?'SPL':'SPA',dj:i%3===1?'B':'A',lamp:1,score:2100+i,gameVersion:34,date:'2026-12-30',
  at:i*151+123,start:i*151,end:i*151+128+i%6,out:'clips/demo-'+i+'.mp4',
  uploaded:marked||submitted||['ready','prepared','cover','review'].includes(state),
  publishBatch:'test-1',submissionAttempted:submitted,
  bili:{phase:marked?'ready':state,updated:'2026-12-30T12:00:00Z',...(marked?{manualMark:{batch:'previous',at:1}}:{})},
  note:state==='submitted'?'B 站已确认提交成功，请到创作中心查看审核进度。':state==='ready'?'请在原窗口手动发布。':''};
};
const group=(n,start=1,state='ready')=>Array.from({length:n},(_,i)=>clip(start+i,state)).reverse();
const open=async(t,rows)=>{
 const lab=await desktop(t,browser??=await browserOffline(),{source:process.env.IIDX_QA14_SOURCE||root,
  viewport:{width:1214,height:930},scale:1,data:{rows,history:{test:1}}});
 lab.p.setDefaultTimeout(7000);await nav(lab.p);return lab;
};
const snap=async(p,name)=>{
 if(process.env.IIDX_B7_SHOTS!=='1')return;
 const dir=path.join(root,'.verify','beta7','evidence');fs.mkdirSync(dir,{recursive:true});
 await p.screenshot({path:path.join(dir,name+'.png'),animations:'disabled'});
};
const count=async(p,pending,published)=>{
 const counts=await p.locator('#clipFilters span').allTextContents();
 assert.deepEqual(counts,[pending,published,pending+published].map(String));
 assert.equal(await p.isVisible('#clipCount'),pending>0);
 assert.equal(await p.innerText('#clipCount'),pending>99?'99+':String(pending));
};
const confirm=async p=>{
 await p.click('#publicationConfirm');
 await p.waitForFunction(()=>!document.getElementById('publicationDialog').open&&!working);
};
const ids=p=>p.locator('#results article').evaluateAll(els=>els.map(e=>e.dataset.id));
test('B7 · 两页全标后默认收起，快捷撤销完整恢复；重启后可从已发布找回',async t=>{
 const rows=group(39),lab=await open(t,rows),{p}=lab;
 await count(p,39,0);assert.equal((await ids(p)).length,20);
 await p.click('#markPublished');await confirm(p);
 await count(p,0,39);assert.deepEqual(await ids(p),[]);
 assert.equal(await p.isVisible('#clipPager'),false);
 assert.equal(await p.isVisible('#selectionTools'),false);
 assert.match(await p.innerText('#results'),/全部处理完毕/);
 assert.match(await p.innerText('#toastText'),/已隐藏 39 条成片/);
 assert.ok(lab.saved().rows.every(r=>phase(r)==='manualPublished'&&!r.cleared));
 await snap(p,'全部处理完毕');
 await p.click('#toastUndo');await p.waitForFunction(()=>!working);
 await count(p,39,0);assert.deepEqual(lab.saved().rows,rows);
 await p.click('#markPublished');await confirm(p);
 await lab.restart();await nav(p);
 await count(p,0,39);assert.deepEqual(await ids(p),[]);
 await p.getByRole('button',{name:'查看已发布',exact:true}).click();
 assert.equal((await ids(p)).length,20);
 assert.equal(await p.locator('#results input').count(),0);
 assert.equal(await p.isVisible('#selectionTools'),false);
 assert.equal(await p.locator('#results article').first().getByText('首尾预览').count(),1);
 await p.locator('#clipPager button').last().click();assert.equal((await ids(p)).length,19);
 await p.click('#undoPublished');await confirm(p);await count(p,39,0);
 assert.deepEqual(lab.saved().rows,rows);
 assert.deepEqual(lab.ops.map(o=>o.op),Array(4).fill('setManualPublication'));
});
test('B7 · 只收起手动标记和已确认提交，上传完成、已处理、提交不明及未出片不混淆',async t=>{
 const states=['','queued','ready','done','unconfirmed','review','duplicate','uncertain','cover','prepared','manualPublished','submitted'];
 const rows=states.map((s,i)=>clip(i+1,s)).reverse();
 rows.push({...clip(19,''),uploaded:true},{...clip(20,'submitted'),cleared:true},{id:'skip',status:'未达标'});
 const lab=await open(t,rows),{p}=lab;
 await count(p,11,2);
 const pending=await ids(p);
 assert.ok(!pending.includes('clip-11')&&!pending.includes('clip-12')&&pending.includes('clip-19'));
 assert.ok(pending.includes('clip-4')&&pending.includes('clip-5')&&pending.includes('clip-3'));
 await p.click('#clipsPublished');
 assert.deepEqual(await ids(p),['clip-11','clip-12']);
 assert.match(await p.innerText('#results'),/已提交[\s\S]*审核进度/);
 assert.equal(await p.isVisible('#all'),false);
 assert.equal(await p.isVisible('#queueFilter'),false);
 await p.locator('#clipsPublished').press('ArrowRight');
 assert.equal((await ids(p)).length,13);assert.equal(await p.isVisible('#all'),true);
 await p.locator('#clipsAll').press('Home');assert.deepEqual(await ids(p),pending);
 await p.click('#clipsPublished');await nav(p,'设置');await nav(p);
 assert.deepEqual(await ids(p),pending);assert.equal(lab.ops.length,0);
});
test('B7 · 取消一条后跨批标记，快捷撤销只恢复最后一条，切换分类清除上传勾选',async t=>{
 const rows=[...group(3,40,''),...group(39)];
 const lab=await open(t,rows),{p}=lab;
 await p.check('#selectAllClips');assert.match(await p.innerText('#uploadSelected'),/3/);
 await p.click('#clipsPublished');assert.match(await p.innerText('#results'),/暂无已发布/);
 await p.click('#clipsPending');assert.equal(await p.locator('#results input:checked').count(),0);
 await p.click('#markPublished');await p.locator('#publicationList input').first().uncheck();
 await confirm(p);await count(p,4,38);
 assert.deepEqual(await ids(p),['clip-1','clip-40','clip-41','clip-42']);
 await p.click('#queueFilter');assert.deepEqual(await ids(p),['clip-1']);
 await p.click('#markPublished');await confirm(p);await count(p,3,39);
 await p.click('#toastUndo');await p.waitForFunction(()=>!working);
 await count(p,4,38);
 assert.equal(lab.saved().rows.filter(r=>phase(r)==='manualPublished').length,38);
 assert.equal(phase(lab.saved().rows.at(-1)),'ready');
 assert.equal(await p.isVisible('#toastUndo'),false);
 assert.ok(lab.ops.every(o=>o.op==='setManualPublication'));
});
test('B7 · 快捷撤销不覆盖同一首歌后来新增的手动标记',async t=>{
 const lab=await open(t,[clip(1)]),{p}=lab;
 await p.click('#markPublished');await confirm(p);
 const post=async undo=>{
  const {id,publicationStamp:stamp}=(await lab.view()).rows[0];
  await lab.ask({op:'setManualPublication',confirm:true,items:[{id,stamp}],undo});
 };
 await post(true);await post(false);
 const newer=lab.saved().rows;
 await p.click('#toastUndo');
 await p.waitForFunction(()=>document.getElementById('err').textContent.includes('未更改任何标记'));
 assert.deepEqual(lab.saved().rows,newer);
 assert.equal(phase(newer[0]),'manualPublished');
});
test('B7 · 仅清空当前分类，已发布历史和未处理稿件相互独立',async t=>{
 const rows=[clip(3,'manualPublished'),clip(2,'ready'),clip(1,''),{id:'skip',title:'未达标'}];
 const lab=await open(t,rows),{p}=lab;
 await p.click('#clearResults');assert.match(await p.innerText('#confirmText'),/未发布/);
 await p.click('#confirmYes');await p.waitForFunction(()=>!working&&latest.rows.length===2);
 await count(p,1,1);assert.deepEqual(await ids(p),['clip-2']);
 await p.click('#clipsPublished');await p.click('#clearResults');
 assert.match(await p.innerText('#confirmText'),/只隐藏「已发布」/);
 await p.click('#confirmYes');await p.waitForFunction(()=>!working&&latest.rows.length===1);
 await count(p,1,0);
 const saved=lab.saved();
 assert.equal(saved.rows[1].cleared,undefined);
 assert.equal(phase(saved.rows[0]),'manualPublished');
 assert.equal(saved.rows[0].cleared,true);
 assert.deepEqual(lab.ops.map(o=>o.scope),['pending','published']);
 const copy=structuredClone({rows});
 assert.throws(()=>clearResults(copy,null,'invalid'));
 assert.deepEqual(copy,{rows});assert.deepEqual(clearResults(copy,null,'published'),{cleared:1,kept:0});
 assert.equal(copy.rows[3].cleared,undefined);
});
test('B7 · 桌面与窄窗三分类不溢出，切换和预览信息不写盘',async t=>{
 const rows=[...group(34,6,'manualPublished'),clip(5,'submitted'),clip(4,''),clip(3,''),clip(2,'ready'),clip(1,'')];
 const lab=await open(t,rows),{p}=lab;
 await count(p,4,35);await snap(p,'未发布');
 await p.click('#clipsPublished');await snap(p,'已发布');
 await p.locator('#results article').first().getByText('投稿信息').click();
 assert.equal(await p.isVisible('#metaDialog'),true);
 await p.keyboard.press('Escape');await p.click('#clipsAll');await snap(p,'全部成片');
 for(const [width,height] of [[1920,1080],[1214,930],[1040,580],[824,510],[676,504],[539,383],[440,680],[390,560],[360,610],[320,560]]){
  await p.setViewportSize({width,height});
  for(const btn of ['clipsPublished','clipsAll','clipsPending']){
   await p.click('#'+btn);
   const spills=await p.evaluate(()=>['html','aside','#clipSummary','#clipFilters','#clipFilters button','#selectionTools','#queueBar']
    .flatMap(sel=>[...document.querySelectorAll(sel)].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>[sel,e.clientWidth,e.scrollWidth])));
   assert.deepEqual(spills,[],width+' / '+btn+' / '+JSON.stringify(spills));
  }
  if(width===440)await snap(p,'窄窗未发布');
 }
 assert.equal(lab.ops.length,0);
});
