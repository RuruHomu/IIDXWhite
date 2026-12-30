'use strict';
// Queue-only regression tests. The host is a function, not a browser.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {DeliveryQueue,meta,phase}=require('../../bili.cjs');
const sample=require('./sample.cjs');
const success={phase:'uploaded',form:true,missing:[],
 flags:{title:true,category:true,desc:true,tags:true,declaration:true,group:true,quiet:true}};
const ready={phase:'ready'},login={phase:'login'};
function pending(){
 let resolve;
 const promise=new Promise(done=>{resolve=done});
 return {promise,resolve};
}
function fixture(t,phases,options={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'iidx-queue-'));
 const dir=path.join(root,'clips');fs.mkdirSync(dir);
 const rows=phases.map((p,i)=>{
  const out=path.join(dir,'offline '+i+'.mp4');fs.writeFileSync(out,'fixture');
  return {...sample,id:String(i),key:'row-'+i,out,mediaBytes:7,...p&&{bili:{phase:p}}};
 });
 t.after(()=>{for(const r of rows)fs.unlinkSync(r.out);fs.rmdirSync(dir);fs.rmdirSync(root)});
 const opened=[],choices=[],saved=[],views=[];
 const mock={read:()=>ready,choose:()=>({attempted:true}),post:()=>success};
 let chosen=false;
 const q=new DeliveryQueue({state:{rows},root,meta,log:()=>{},save:()=>saved.push(structuredClone(rows)),
  timing:{readyMs:500,loginMs:1000,loginPollMs:2,pollMs:2,maxMs:500,startMs:30,settle:0,...options},
  progress:()=>views.push(q.view),host:async(command,args)=>{
   if(command==='open'){opened.push(args.id);chosen=false;return mock.open?.(args)??true}
   if(command==='page')return chosen?mock.post(args):mock.read(args);
   if(command==='choose'){
    choices.push(args.id);chosen=true;
    assert.equal(phase(saved.at(-1)[Number(args.id)]),'sending','persist the boundary before selecting');
    return mock.choose(args);
   }
   if(command==='focus')return true;
   throw Error('Unrecognized command '+command);
  }});
 return {q,mock,rows,opened,choices,saved,views};
}
test('已关闭待核对稿件时仅可手动继续指定的一条普通排队成片',async t=>{
 const {q,rows,choices,opened}=fixture(t,['review','queued','queued']);
 for(const r of rows)Object.assign(r,{publishBatch:'local',publish:{autoPublish:false}});
 const [draft,current,next]=rows;
 draft.uploaded=true;draft.note='已上传，请核对创作声明';
 const old=structuredClone([draft,next]);
 assert.equal(q.canContinueSingle(current),true);
 await q.dispatch([current,next],{resume:true,skipUncertain:true});
 assert.deepEqual(choices,[]);
 const saved=structuredClone(next);
 await q.dispatch([current],{resume:true,single:true,skipUncertain:true});
 assert.deepEqual([phase(draft),phase(current),phase(next)],['review','ready','queued']);
 assert.deepEqual(draft,old[0]);assert.deepEqual(next,saved);
 assert.deepEqual(choices,[current.id]);assert.deepEqual(opened,[current.id]);
 assert.equal(q.view.review,1);
});
test('原稿仍开着、授权不明、曾提交或可能发布时不能绕开待核对项',async t=>{
 const {q,rows,choices,opened}=fixture(t,['review','queued','queued']);
 const [draft,current]=rows;
 for(const r of rows)Object.assign(r,{publishBatch:'local',publish:{autoPublish:false}});
 draft.uploaded=true;
 const check=async()=>{
  const before=structuredClone(rows);
  assert.equal(q.canContinueSingle(current),false);
  await q.dispatch([current],{resume:true,single:true,skipUncertain:true});
  assert.deepEqual(rows,before);
 };
 q.windows.add(draft.id);await check();q.windows.delete(draft.id);
 for(const r of [draft,current]){
  r.publish.autoPublish=true;await check();r.publish.autoPublish=false;
  r.submissionAttempted=true;await check();delete r.submissionAttempted;
  r.bili.allowResend=true;await check();delete r.bili.allowResend;
  r.publishBatch='';await check();r.publishBatch='local';
 }
 current.bili.phase='blocked';await check();current.bili.phase='queued';
 await q.dispatch([current,rows[2]],{single:true,resume:true,skipUncertain:true});
 assert.deepEqual(choices,[]);assert.deepEqual(opened,[]);
});
test('待扫码时显示本条状态，登录成功只处理本次授权的两条新片',async t=>{
 const {q,mock,rows,opened,choices,views}=fixture(t,['uncertain','queued','login','','']);
 const old=structuredClone(rows.slice(0,3));
 const states=[login,login,{phase:'loading'},ready];
 mock.read=()=>states.shift()||ready;
 await q.dispatch(rows.slice(3),{automatic:true});
 const waiting=views.find(v=>v.activePhase==='login');
 assert.equal(waiting.active,'3');assert.equal(waiting.auth,'login');
 assert.match(waiting.activeMessage,/扫码.*自动继续/);
 assert.deepEqual(opened,['3','4']);assert.deepEqual(choices,opened);
 assert.deepEqual(rows.slice(0,3),old);
 assert.deepEqual(rows.slice(3).map(phase),['ready','ready']);
 assert.equal(q.view.uncertain,1);assert.equal(q.view.review,0);
 assert.equal(q.view.active,null);assert.equal(q.view.activeMessage,'');
});
for(const reason of ['pause','close'])test('等待扫码时 '+reason+' 立即中止，迟到的登录信号不得恢复发送',{timeout:3000},async t=>{
 const {q,mock,rows,choices,saved}=fixture(t,['queued','queued','blocked']);
 const reading=pending(),late=pending();
 let n=0;
 mock.read=()=>{
  if(n++===0)return login;
  reading.resolve();return late.promise;
 };
 const run=q.dispatch([rows[1],rows[2]],{resume:true,skipUncertain:true});
 await reading.promise;
 assert.equal(q.view.active,'1');assert.equal(q.view.activePhase,'login');
 if(reason==='pause')q.pause();else q.closed('1');
 await run;
 assert.deepEqual(saved.at(-1).map(phase),['queued',reason==='pause'?'queued':'blocked','queued']);
 assert.equal(q.view.active,null);assert.equal(q.view.paused,reason==='pause');
 late.resolve(ready);mock.read=()=>ready;
 await q.login();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(q.view.auth,'ready');assert.deepEqual(choices,[]);
 let first=true;
 mock.read=()=>{if(first){first=false;return login}return ready};
 await q.dispatch([rows[1]],{resume:true,skipUncertain:true});
 assert.deepEqual(choices,['1']);assert.deepEqual(rows.map(phase),['queued','ready','queued']);
});
test('扫码等待超时后保留队列，另行确认登录不自动发旧片',async t=>{
 const {q,mock,rows,choices}=fixture(t,['',''],{loginMs:0});
 mock.read=()=>login;
 await q.dispatch(rows,{automatic:true});
 assert.deepEqual(rows.map(phase),['login','queued']);
 mock.read=()=>ready;
 await q.login();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(q.view.auth,'ready');assert.deepEqual(choices,[]);
});
test('原生端明确没有提交选文件指令时允许用户单独继续，不污染后续任务',async t=>{
 const {q,mock,rows,choices}=fixture(t,['','']);
 mock.choose=()=>({attempted:false,reason:'上传入口已失效'});
 await q.dispatch(rows,{automatic:true});
 assert.deepEqual(choices,['0']);assert.deepEqual(rows.map(phase),['blocked','queued']);
 assert.match(rows[0].note,/上传入口已失效.*未选择/);
 assert.equal(q.view.check,0);assert.equal(q.view.waiting,2);
 mock.choose=()=>({attempted:true,evidence:'change'});
 await q.dispatch([rows[0]],{resume:true,skipUncertain:true});
 assert.deepEqual(choices,['0','0']);assert.deepEqual(rows.map(phase),['ready','queued']);
});
test('已发出选文件指令但界面未响应时保留未知结果，阻止后续连发和自动重试',async t=>{
 const {q,mock,rows,choices}=fixture(t,['','',''],{startMs:0});
 mock.choose=()=>({attempted:true,evidence:'none'});
 mock.post=()=>ready;
 await q.dispatch(rows,{automatic:true});
 assert.deepEqual(choices,['0']);assert.deepEqual(rows.map(phase),['uncertain','queued','queued']);
 assert.match(rows[0].note,/未读到.*未确认收到.*不会自动重传.*暂停/);
 await assert.rejects(q.dispatch([rows[0]],{resume:true,skipUncertain:true}),/上传记录/);
 mock.post=()=>success;
 await q.dispatch([rows[2]],{resume:true,skipUncertain:true});
 assert.deepEqual(choices,['0','2']);assert.deepEqual(rows.map(phase),['uncertain','queued','ready']);
});
test('已上传但未核对表单的条目仍暂停后续上传，避免批量写错信息',async t=>{
 const {q,rows,opened,choices}=fixture(t,['uncertain','review','queued','']);
 await q.dispatch([rows[3]],{automatic:true});
 await q.dispatch(q.waiting,{resume:true,skipUncertain:true});
 assert.deepEqual(opened,[]);assert.deepEqual(choices,[]);
 assert.equal(q.view.uncertain,1);assert.equal(q.view.review,1);
 assert.equal(q.view.check,2);assert.equal(q.view.waiting,2);
});
test('缺少成绩指纹的旧稿与新任务指向相同文件时不能绕过防重',async t=>{
 const {q,rows,choices}=fixture(t,['uncertain','queued','queued']);
 const old=rows[0].out;
 rows[0].score='';rows[0].bp=null;
 rows[0].out=rows[1].out.toUpperCase();
 try{
  await q.dispatch(q.waiting,{resume:true,skipUncertain:true});
  assert.deepEqual(choices,['2']);
  assert.deepEqual(rows.map(phase),['uncertain','duplicate','ready']);
  assert.match(rows[1].note,/此文件已有结果未知/);
 }finally{rows[0].out=old}
});
test('等待扫码期间成片被同名同大小文件替换，选文件前再次检查',async t=>{
 const {q,mock,rows,choices}=fixture(t,['','']);
 let first=true;
 mock.read=()=>{
  if(first){first=false;return login}
  fs.writeFileSync(rows[0].out,'changed');
  const later=new Date(Date.now()+5000);fs.utimesSync(rows[0].out,later,later);
  return ready;
 };
 await q.dispatch(rows,{automatic:true});
 assert.deepEqual(choices,[]);assert.deepEqual(rows.map(phase),['blocked','queued']);
 assert.match(rows[0].note,/等待期间成片发生变化.*未发送/);
});
test('扫码窗口报告关闭时撤销过期登录提示，不发送也不误报结果未知',async t=>{
 const {q,mock,rows,choices}=fixture(t,['']);
 let reads=0;
 mock.read=()=>++reads===1?login:{phase:'closed'};
 await q.dispatch(rows,{waitForLogin:true});
 assert.deepEqual(choices,[]);assert.equal(phase(rows[0]),'blocked');
 assert.equal(q.view.auth,'unknown');assert.equal(q.view.uncertain,0);
 assert.equal(q.view.activeMessage,'');assert.equal(q.view.waiting,1);
});
test('上传进度长期停在 100% 时单独限时，保护当前文件并暂停余下队列',async t=>{
 const {q,mock,rows,choices}=fixture(t,['','']);
 q.timing.confirmMs=15;q.timing.maxMs=1000;
 mock.post=()=>({phase:'sending',percent:100});
 await q.dispatch(rows,{automatic:true});
 assert.deepEqual(choices,['0']);
 assert.deepEqual(rows.map(phase),['uncertain','queued']);
 assert.match(rows[0].note,/100%.*尚未确认.*不会自动重传/);
 assert.equal(q.view.active,null);
});
test('100% 期间提示等待平台确认，收到明确信号才进入核对和待选封面',async t=>{
 const {q,mock,rows,choices,views}=fixture(t,['']);
 let n=0;
 mock.post=()=>++n===1?{phase:'sending',percent:100}:success;
 await q.dispatch(rows,{automatic:true});
 const at100=views.find(v=>v.activeMessage.includes('100%'));
 assert.equal(at100.activePhase,'sending');assert.match(at100.activeMessage,/等待 B 站确认/);
 assert.ok(views.some(v=>v.activePhase==='checking'));
 assert.deepEqual(choices,['0']);assert.equal(phase(rows[0]),'ready');
});
