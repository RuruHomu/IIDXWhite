'use strict';
// Exercise the exact page driver without a network connection, account or MP4.
const test=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path');
const {meta}=require('../../bili.cjs');
const {BiliWindow,trusted,uploadURL}=require('../../bili-browser.cjs');
const {deliver,fillAndVerify}=require('../../bili-form.cjs');
const pageBody=fs.readFileSync(path.join(__dirname,'mock.html'),'utf8');
const sample=meta(require('./sample.cjs'),{join:true,group:'IIDX-11',quiet:true});
const timing={readyMs:2000,pollMs:25,stepMs:480,settle:65,formMs:700,maxMs:2800};
let browser;
test.before(async()=>{browser=await chromium.launch({channel:'msedge',headless:true})});
test.after(async()=>{await browser?.close()});
async function fixture(t,spec={}){
 const context=await browser.newContext({serviceWorkers:'block'});
 t.after(()=>context.close());
 await context.setOffline(true);
 await context.route('**/*',r=>r.request().url()===uploadURL?
  r.fulfill({contentType:'text/html; charset=utf-8',body:pageBody}):r.abort());
 await context.addInitScript(options=>{window.fixture=options},spec);
 const app=new BiliWindow({open:async()=>context});
 const row={id:'mock'};
 // This fixture models a native owner with one fresh page per file.
 const host=(cmd,args)=>app.call(cmd,cmd==='choose'?{...args,clipId:args.id,sheet:[]}:args);
 const events=[];
 const run=(m=sample)=>deliver(host,row,m,{name:'曲名 SPH 试验.mp4',mimeType:'video/mp4',buffer:Buffer.from('fake')},p=>events.push(p),p=>events.push(p),timing);
 const action=(op,extra)=>host('page',{id:row.id,op,meta:sample,filename:'曲名 SPH 试验.mp4',confirmedFile:true,...extra});
 return {run,events,app,host,action,view:()=>app.tabs.get('mock')};
}
test('reject links outside the creator video page',()=>{
 assert.equal(trusted(uploadURL),true);
 for(const url of ['https://member.bilibili.com.evil.invalid/platform/upload/video/frame','https://member.bilibili.com/platform/upload','http://member.bilibili.com/platform/upload/video','https://passport.bilibili.com/'])assert.equal(trusted(url),false);
});
test('active login overlay and duplicate entry controls never receive a file',async t=>{
 const a=await fixture(t,{login:true});
 assert.ok((await a.run()).login);assert.deepEqual(a.events,[]);
 assert.equal(await a.view().evaluate(()=>window.selections),0);
 const b=await fixture(t,{ambiguous:true});
 await assert.rejects(b.run(),/未能区分/);assert.deepEqual(b.events,[]);
});
test('waits at 100% until explicit success, chooses the one correct season and reads back all fields',async t=>{
 const {run,events,view,action}=await fixture(t,{delay:250});
 const {missing}=await run();assert.deepEqual(missing,[]);
 assert.deepEqual(events,['sending',100,'checking']);
 const p=view();
 assert.equal(await p.inputValue('#title'),sample.title);
 assert.equal(await p.locator('.season-enter-text-name').innerText(),'IIDX-11');
 assert.deepEqual(await p.locator('.tag-pre-wrp span').allInnerTexts(),sample.tags);
 assert.equal(await p.isChecked('#watermark'),true);assert.equal(await p.isChecked('.video-season-checkbox-item input'),true);
 assert.deepEqual(await p.evaluate(()=>[window.selections,window.forbidden,window.editBeforeSuccess]),[1,0,0]);
 await p.locator('#title').fill('用户自己改过的标题');
 await p.locator('.video-season-checkbox-item input').uncheck();
 const again=await fillAndVerify(action,sample,{...timing,write:false});
 assert.deepEqual(again,['标题','此稿件不生成更新推送']);
 assert.equal(await p.inputValue('#title'),'用户自己改过的标题');
 assert.deepEqual(await p.evaluate(()=>[window.selections,window.forbidden]),[1,0]);
 await assert.rejects(run(),/已有上传任务/);
 assert.equal(await p.evaluate(()=>window.selections),1);
});
test('near matches such as IIDX-111 and IIDX 11 never count as IIDX-11',async t=>{
 const {run,view}=await fixture(t,{missing:true});
 assert.deepEqual((await run()).missing,['合集 IIDX-11','此稿件不生成更新推送']);
 assert.equal(await view().locator('.season-enter-text-name').count(),0);
 assert.equal(await view().evaluate(()=>window.forbidden),0);
});
test('no collection needs no notification control',async t=>{
 const {run,view}=await fixture(t);
 const m=meta({title:'Low',chart:'SPA',level:10,lamp:3,bp:'0'});
 assert.deepEqual((await run(m)).missing,[]);
 assert.equal(await view().locator('.season-enter-text-name').count(),0);
 assert.equal(await view().evaluate(()=>window.forbidden),0);
});
test('explicit failure bypasses form changes and cannot create a second transfer',async t=>{
 const {run,events,view}=await fixture(t,{fail:true});
 await assert.rejects(run(),/上传失败/);assert.deepEqual(events,['sending']);
 assert.equal(await view().inputValue('#title'),'曲名 SPH 试验');
 assert.deepEqual(await view().evaluate(()=>[window.selections,window.forbidden]),[1,0]);
});
