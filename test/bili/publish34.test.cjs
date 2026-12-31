'use strict';
// All contexts are offline before a tab exists. Every URL is intercepted.
// This suite never sees the user's browser profile, media or creator account.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const cp=require('node:child_process');
const {PNG}=require('pngjs');
const {browserOffline}=require('../qa34/lab.cjs');
const {BiliWindow,uploadURL}=require('../../bili-browser.cjs');
const {DeliveryQueue,meta,phase,publishFields}=require('../../bili.cjs');
const {drawCover}=require('../../bili-settings.cjs');
const {SubmissionPage}=require('../../bili-session.cjs');
const {submissionReply}=require('../../bili-form.cjs');
const sample=require('./sample.cjs');
const pageBody=fs.readFileSync(path.join(__dirname,'creator34.html'),'utf8');
const timing={readyMs:3000,startMs:1500,pollMs:20,maxMs:5000,stepMs:400,settle:60,formMs:800,coverMs:650,receiptMs:400};
let browser;
before(async()=>{browser=await browserOffline()});
after(async()=>{await browser?.close()});
function folder(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'IIDX-离线投稿-'));
 t.after(()=>{
  assert.ok(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('IIDX-离线投稿-'));
  fs.rmSync(root,{recursive:true,force:true});
 });
 return root;
}
function png(dir,name,value=100){
 const pic=new PNG({width:9,height:16});
 pic.data.fill(value);
 fs.writeFileSync(path.join(dir,name),PNG.sync.write(pic));
}
async function fixture(t,spec={},n=2){
 const root=folder(t),dir=path.join(root,'clips');fs.mkdirSync(dir);
 const rows=Array.from({length:n},(_,i)=>{
  const out=path.join(dir,'IIDX 测试 '+i+' (2).mp4');
  fs.writeFileSync(out,'offline');
  return {...sample,title:'模拟曲 '+i,id:'row-'+i,key:'key-'+i,out,mediaBytes:7};
 });
 const ctx=await browser.newContext({serviceWorkers:'block'});
 t.after(()=>ctx.close());
 await ctx.setOffline(true);
 await ctx.route('**/*',r=>r.request().url()===uploadURL?
  r.fulfill({contentType:'text/html; charset=utf-8',body:pageBody}):r.abort());
 await ctx.addInitScript(opt=>{window.fixture=opt},spec);
 const app=new BiliWindow({open:async()=>ctx,onClose:id=>session.closed(id)});
 const actions=[],history=[];
 const locate=app.locate.bind(app);
 app.locate=(p,args)=>{
  assert.ok(!JSON.stringify(args).includes(JSON.stringify(root).slice(1,-1)),'本地目录不能进入页面脚本');
  return locate(p,args);
 };
 const session=new SubmissionPage((cmd,args)=>{
  actions.push([cmd,args.op,args.id,args.clipId]);
  return app.call(cmd,args);
 },id=>queue.closed(id));
 const state={rows};
 const queue=new DeliveryQueue({state,root,save:()=>history.push(structuredClone(state)),meta,log:()=>{},timing,
  host:(cmd,args)=>session.call(cmd,args)});
 const page=()=>app.tabs.values().next().value;
 return {queue,app,state,history,actions,page,rows,root,summary:()=>page().evaluate(()=>window.summary())};
}
function phases(rows,expected){
 assert.deepEqual(rows.map(phase),expected,rows.map(r=>r.note).join(' / '));
}
test('安全默认值、隐藏目录、合集禁推联动、清空和去重标签、超限阻止保存',t=>{
 const off=publishFields();
 assert.deepEqual(off,{autoPublish:false,cover:'recommend',folder:'',join:false,group:'',quiet:false,
  tags:['IIDX','BEMANI','音游','beatmania','手元']});
 assert.equal(publishFields({autoPublish:'true'}).autoPublish,false);
 assert.equal(publishFields({join:false,quiet:true}).quiet,false);
 assert.equal(publishFields({join:true,group:' 自选 ',quiet:true}).group,'自选');
 assert.throws(()=>publishFields({join:true,group:' '}),/完整/);
 assert.deepEqual(publishFields({tags:''}).tags,[]);
 assert.deepEqual(publishFields({tags:' 首个，BEMANI, bemani 、 空 格 ，, '} ).tags,['首个','BEMANI','空 格']);
 for(const n of [1,5,10])assert.equal(publishFields({tags:Array.from({length:n},(_,i)=>String(i))}).tags.length,n);
 assert.throws(()=>publishFields({tags:'1,2,3,4,5,6,7,8,9,10,11'}),/最多 10 个标签/);
 assert.throws(()=>publishFields({cover:'current'}),/推荐封面/);
 const absent=path.join(folder(t),'没有这个目录');
 assert.equal(publishFields({cover:'local',folder:absent},{checkFolder:true}).folder,absent);
 assert.equal(publishFields({autoPublish:true,cover:'recommend',folder:absent},{checkFolder:true}).folder,absent);
 assert.throws(()=>publishFields({autoPublish:true,cover:'local',folder:absent},{checkFolder:true}),/无法读取/);
});
test('目录间独立无放回，重启与重试沿用，新增横竖图、删除、损坏、空目录与单图',async t=>{
 const dir=folder(t),dir2=folder(t);
 let state={};
 const create=(folder=dir)=>({publish:{autoPublish:true,cover:'local',folder}});
 const pick=async(r=create())=>path.basename((await drawCover(r,state,()=>{})).file);
 fs.writeFileSync(path.join(dir,'坏.jpg'),'not an image');fs.mkdirSync(path.join(dir,'子目录'));
 png(path.join(dir,'子目录'),'不应读取.png');
 await assert.rejects(pick(),/没有可用/);
 for(const [i,n] of ['A','B','C'].entries())png(dir,n+'.png',50+i);
 const first=create(),a=await pick(first);
 state=JSON.parse(JSON.stringify(state));
 assert.equal(await pick(JSON.parse(JSON.stringify(first))),a);
 png(dir2,'单张.png');assert.equal(await pick(create(dir2)),'单张.png');assert.equal(await pick(create(dir2)),'单张.png');
 png(dir,'D.png',101);
 assert.deepEqual(new Set([a,await pick(),await pick(),await pick()]),new Set(['A.png','B.png','C.png','D.png']));
 fs.unlinkSync(path.join(dir,'D.png'));
 assert.deepEqual(new Set([await pick(),await pick(),await pick()]),new Set(['A.png','B.png','C.png']));
});
test('同图片改名或复制仍不重复，同名换图可加入本轮',async t=>{
 const dir=folder(t),state={};
 const pick=async()=>drawCover({publish:{autoPublish:true,cover:'local',folder:dir}},state,()=>{});
 png(dir,'A.png',33);
 const first=await pick();
 fs.renameSync(first.file,path.join(dir,'B.png'));
 fs.copyFileSync(path.join(dir,'B.png'),path.join(dir,'C.png'));
 png(dir,'D.png',44);
 assert.equal(path.basename((await pick()).file),'D.png');
 png(dir,'D.png',55);
 assert.equal(path.basename((await pick()).file),'D.png');
 png(dir,'E.png',66);
 assert.equal(path.basename((await pick()).file),'E.png');
});
test('实际解码 JPG、JPEG、WebP，损坏图片不得作为新稿封面',async t=>{
 const dir=folder(t),state={};
 const images=['一.JPG','二.JpEg','三.webp'];
 for(const [i,name] of images.entries()){
  cp.execFileSync(path.resolve(__dirname,'../../ffmpeg.exe'),['-nostdin','-v','error','-f','lavfi','-i',
   'color=c='+['red','blue','green'][i]+':size=64x36','-frames:v','1','-c:v',i===2?'libwebp':'mjpeg',path.join(dir,name)],{windowsHide:true});
 }
 fs.writeFileSync(path.join(dir,'坏图.png'),'not an image');
 const picked=[];
 for(let i=0;i<3;i++){
  const pic=await drawCover({publish:{autoPublish:true,cover:'local',folder:dir}},state,()=>{});
  picked.push(path.basename(pic.file));
 }
 assert.deepEqual(new Set(picked),new Set(images));
});
test('1.4 · 不同代的 12、11 级和未识别等级同页独立分配，禁推随每稿生效',async t=>{
 const {queue,rows,app,summary,actions}=await fixture(t,{},3);
 Object.assign(rows[0],{gameVersion:34,level:12});
 Object.assign(rows[1],{gameVersion:27,boundary:true,level:11,title:'单曲 01 · 2026-12-29'});
 Object.assign(rows[2],{gameVersion:22,boundary:true,title:'单曲 02 · 2026-12-29'});
 delete rows[2].level;
 const rules=[{level:12,group:'IIDX-12'},{level:11,group:'IIDX-11'}];
 const run=queue.dispatch(rows,{publish:{join:true,groupMode:'level',groupRules:rules,quiet:true}});
 rules[0].group='已被修改';rules.reverse();await run;
 phases(rows,['ready','ready','ready']);
 assert.equal(app.tabs.size,1);const out=await summary();
 assert.equal(out.forbidden+out.opened+out.submits,0);
 assert.equal(actions.filter(([name])=>name==='choose').length,3);
 assert.deepEqual(out.rows.map(r=>r.group),['IIDX-12','IIDX-11','']);
 assert.deepEqual(out.rows.map(r=>r.quiet),[true,true,false]);
 assert.deepEqual(out.rows.map(r=>r.title),rows.map(r=>meta(r).title));
 assert.deepEqual(out.rows.map(r=>r.declaration),rows.map(()=>'内容无需标注'));
 for(const row of rows)await queue.verify(row);
 phases(rows,['ready','ready','ready']);
 assert.equal((await summary()).submits,0);
});
test('默认同页多稿，不分 P，逐稿创作声明、空标签、复核不覆盖手动修改',async t=>{
 const {queue,rows,app,page,summary,actions}=await fixture(t);
 await queue.dispatch(rows,{publish:{tags:''}});
 phases(rows,['ready','ready']);
 const out=await summary();
 assert.equal(app.tabs.size,1);assert.equal(out.forbidden+out.opened+out.submits,0);
 assert.equal(actions.filter(([name])=>name==='choose').length,2);
 assert.deepEqual(await queue.groups(),['IIDX-111','IIDX-11','IIDX-10','我的 AAA','IIDX-12']);
 for(const [i,r] of out.rows.entries()){
  assert.equal(r.title,meta(rows[i]).title);assert.equal(r.trusted,true);
  assert.equal(r.declaration,'内容无需标注');assert.equal(r.declarations,1);assert.deepEqual(r.tags,[]);
  assert.equal(r.group,'');assert.equal(r.quiet,false);
 }
 await queue.focus(rows[0]);
 await page().evaluate(()=>document.querySelector('.declaration input').value='手动修改');
 await queue.verify(rows[0]);phases(rows,['review','ready']);
 assert.equal((await summary()).rows[0].declaration,'手动修改');
 await queue.verify(rows[0],{refill:true});phases(rows,['ready','ready']);
 assert.equal((await summary()).rows[0].declarations,2);assert.equal((await summary()).submits,0);
});
test('同页推荐封面完整验收，先逐条复核，再一次提交，平台明确回执后记为已提交',async t=>{
 const {queue,rows,summary,history,actions}=await fixture(t);
 const settings={autoPublish:true,tags:'自定义，IIDX, iidx',join:true,group:'我的 AAA',quiet:true};
 const run=queue.dispatch(rows,{publish:settings});
 settings.group='中途更换';settings.tags='其它';settings.autoPublish=false;
 await run;phases(rows,['submitted','submitted']);
 const out=await summary();
 assert.equal(out.submits,1);assert.equal(out.forbidden,0);
 assert.equal(actions.filter(([,op])=>op==='audit').length,2);
 assert.ok(history.some(s=>s.rows.every(r=>phase(r)==='submitting'&&r.submissionAttempted)));
 for(const r of out.rows){
  assert.equal(r.declaration,'内容无需标注');assert.equal(r.declarations,1);
  assert.equal(r.group,'我的 AAA');assert.equal(r.quiet,true);assert.equal(r.cover,'recommend');assert.deepEqual(r.tags,['自定义','IIDX']);
 }
 assert.equal(queue.view.submitted,2);assert.throws(()=>queue.reset(rows[0],true),/核对原投稿/);
 await assert.rejects(queue.dispatch(rows),/上传记录/);assert.equal((await summary()).submits,1);
});
test('本地图片逐稿无放回，浏览器原生事件，仅使用已选目录，不碰富文本上传控件',async t=>{
 const {queue,rows,summary,root}=await fixture(t);
 png(root,'第一张.png',42);png(root,'第二张.png',43);
 await queue.dispatch(rows,{publish:{autoPublish:true,cover:'local',folder:root}});
 phases(rows,['submitted','submitted']);
 const out=await summary();
 assert.deepEqual(out.rows.map(x=>x.cover).sort(),['第一张.png','第二张.png'].sort());
 assert.ok(out.rows.every(r=>r.trustedPicture));assert.equal(out.submits,1);assert.equal(out.forbidden,0);
});
for(const badCoverInput of [false,true])test('临时封面输入框校验文件类型 '+(badCoverInput?'错误类型拦截':'正常应用'),async t=>{
 const {queue,rows,summary,root,app}=await fixture(t,{detachedCover:true,badCoverInput},1);
 png(root,'封面测试.png');
 let pickers=0;
 const ctx=await app.connect();
 ctx.on('page',p=>p.on('filechooser',()=>++pickers));
 await queue.dispatch(rows,{publish:{autoPublish:true,cover:'local',folder:root}});
 phases(rows,[badCoverInput?'cover':'submitted']);
 const out=await summary();
 assert.equal(out.rows[0].trustedPicture,!badCoverInput);assert.equal(pickers,0);
 assert.equal(out.submits,badCoverInput?0:1);
});
for(const [label,spec,prefs,first,second] of [
 ['创作声明不存在',{noDeclaration:0},{},'review','queued'],
 ['写入声明未生效',{ignoreDeclaration:true},{},'review','queued'],
 ['第二稿声明缺失',{noDeclaration:1},{},'review','review'],
 ['同名合集',{duplicateGroup:true},{join:true,group:'IIDX-11'},'review','queued'],
 ['近似合集',{}, {join:true,group:'IIDX-1'},'review','queued'],
 ['页面要求标签',{requireTag:true},{tags:''},'review','queued'],
 ['平台残留标签',{fixedTags:true},{},'review','queued'],
 ['推荐图加载失败',{noRecommend:true},{},'cover','queued'],
 ['封面未应用',{ignoreCover:true},{},'cover','queued'],
 ['封面文件夹为空',{}, {cover:'local'},'cover','queued']
])test(label+'，不提交、不重传',async t=>{
 const {queue,rows,summary,root}=await fixture(t,spec);
 await queue.dispatch(rows,{publish:{autoPublish:true,...prefs,folder:root}});
 phases(rows,[first,second]);
 const out=await summary();assert.equal(out.submits+out.forbidden,0);
 assert.equal(out.rows.length,second==='queued'?1:2);
 await assert.rejects(queue.dispatch([rows[0]]),/上传记录/);
});
for(const spec of [{noReceipt:true},{singleReceipt:true}])test('提交回执缺失或数量不符，重启仍不可再发 '+JSON.stringify(spec),async t=>{
 const {queue,rows,summary,history}=await fixture(t,spec);
 await queue.dispatch(rows,{publish:{autoPublish:true}});
 phases(rows,['unconfirmed','unconfirmed']);
 const interrupted=history.find(s=>s.rows.every(r=>phase(r)==='submitting'));
 const again=new DeliveryQueue({state:interrupted,meta,save:()=>{},log:()=>{},host:()=>assert.fail('重新发送')});
 phases(interrupted.rows,['unconfirmed','unconfirmed']);
 again.handled(interrupted.rows[0]);assert.throws(()=>again.reset(interrupted.rows[0],true),/已尝试提交/);
 assert.equal((await summary()).submits,1);
});
test('同页混有旧手动稿件，自动任务不能整页提交',async t=>{
 const {queue,rows,summary}=await fixture(t);
 await queue.dispatch([rows[0]]);
 await queue.dispatch([rows[1]],{publish:{autoPublish:true}});
 phases(rows,['ready','review']);
 assert.equal((await summary()).submits,0);
});
for(const kind of ['hidden','user','title','captcha','late','priorTitle','priorStatement','hiddenPart','visiblePart',
 'priorFilename','priorStatus','priorPart','priorReplace','priorCategory','priorAttribute',
 'hiddenFileStatus','hiddenDuringAudit','latePart'])test('提交前再次拦截异常 '+kind,async t=>{
 const {queue,rows,page,summary}=await fixture(t);
 const host=queue.host;
 queue.host=async(cmd,args)=>{
  if(args.op===(kind==='hiddenDuringAudit'?'audit':'submit')){
   if(kind==='user')await page().mouse.click(1,1);
   else await page().evaluate(reason=>{
    const d=document;
    if(reason==='hidden'){
     const n=d.querySelector('.task').cloneNode(true);n.hidden=true;d.querySelector('.task-list-content').append(n);
    }
    if(reason==='title')d.querySelector('input[placeholder*="稿件标题"]').value='已修改';
    if(reason==='priorTitle')rows[0].form.querySelector('input[placeholder*="稿件标题"]').value='前一稿被改题';
    if(reason==='priorStatement')rows[0].form.querySelector('.declaration input').value='前一稿声明有变化';
    if(reason.startsWith('prior')){
     const old=rows[0].form,part=old.querySelector('.file-item');
     if(old.isConnected)throw Error('未能复现已切出文档的稿件');
     if(reason==='priorFilename')part.querySelector('.title-text').textContent='另一个文件.mp4';
     if(reason==='priorAttribute')part.querySelector('.title-text').title='另一个文件.mp4';
     if(reason==='priorStatus')part.querySelector('.file-item-content-status-text').textContent='上传失败';
     if(reason==='priorCategory')old.querySelector('.select-item-cont').textContent='音乐';
     if(reason==='priorReplace')part.replaceWith(part.cloneNode(true));
     if(reason==='priorPart'){const extra=part.cloneNode(true);extra.hidden=true;part.after(extra)}
    }
    const addPart=()=>{
     const row=d.querySelector(reason==='hiddenFileStatus'?'.file-item-content-status-text':'.file-item');
     const other=row.cloneNode(true);
     if(reason!=='visiblePart')other.style.display='none';
     row.parentElement.append(other);
    };
    if(['visiblePart','hiddenPart','hiddenFileStatus','hiddenDuringAudit'].includes(reason))addPart();
    if(reason==='latePart'){
     const button=d.querySelector('.submit-btn');
     Object.defineProperty(button,'innerText',{get(){addPart();return '立即投稿'}});
    }
    if(reason==='captcha')d.body.insertAdjacentHTML('beforeend','<div>请先完成验证</div>');
    if(reason==='late')d.body.insertAdjacentHTML('beforeend','<div class="submit-success">稿件投稿成功</div>');
   },kind);
  }
  return host(cmd,args);
 };
 await queue.dispatch(rows,{publish:{autoPublish:true}});
 phases(rows,['review','review']);
 assert.ok(rows.every(r=>!r.submissionAttempted));
 assert.equal((await summary()).submits,0);
});
test('只有明确拒绝点击的结果返回待核对，丢失响应或跳转中的状态仍须人工确认',()=>{
 for(const p of ['changed','ambiguous','inactive','mismatch','login'])assert.equal(submissionReply({phase:p}).phase,'held');
 for(const p of ['loading','submitting','unknown','pending','closed'])assert.equal(submissionReply({phase:p}).phase,p);
 assert.equal(submissionReply(undefined),undefined);
});
test('实际已点但回调中断，不重复点击，禁止重传',async t=>{
 const {queue,rows,summary}=await fixture(t,{},1);
 const host=queue.host;
 queue.host=async(cmd,args)=>{
  const answer=await host(cmd,args);
  if(args.op==='submit')throw Error('模拟切断回调');
  return answer;
 };
 await queue.dispatch(rows,{publish:{autoPublish:true}});
 phases(rows,['unconfirmed']);
 await assert.rejects(queue.dispatch(rows,{publish:{autoPublish:true}}),/上传记录/);
 assert.equal((await summary()).submits,1);
});
test('十个标签完整写入，同页两个视频使用同一自定义合集但默认不禁推',async t=>{
 const {queue,rows,summary}=await fixture(t);
 const tags=Array.from({length:10},(_,i)=>'标签 '+i);
 await queue.dispatch(rows,{publish:{tags,join:true,group:'IIDX-10'}});
 phases(rows,['ready','ready']);
 for(const r of (await summary()).rows){
  assert.equal(r.group,'IIDX-10');assert.equal(r.quiet,false);assert.deepEqual(r.tags,tags);
 }
});
test('排队中的旧版本稿件不因更新默认值而获得投稿授权',async t=>{
 const {queue,rows,summary,state}=await fixture(t);
 state.publish={autoPublish:true};
 rows.forEach(r=>{r.bili={phase:'queued'}});
 await queue.dispatch(rows,{resume:true,publish:state.publish});
 phases(rows,['ready','ready']);
 assert.ok(rows.every(r=>r.publish.autoPublish===false));
 assert.equal((await summary()).submits,0);
});
