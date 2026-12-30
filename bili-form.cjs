'use strict';
const path=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const labels={title:'标题',category:'游戏分区',desc:'简介',tags:'标签',declaration:'创作声明「内容无需标注」',group:'合集',quiet:'此稿件不生成更新推送'};
function missingFields(flags,meta){
 if(!flags)return ['投稿表单'];
 return Object.keys(labels).filter(k=>flags[k]!==true).map(k=>k==='group'&&meta.group?'合集 '+meta.group:labels[k]);
}
async function waitUntil(fn,timeout,interval=200,signal){
 const end=Date.now()+timeout;
 do{
  signal?.throwIfAborted();
  const v=await fn();
  if(v)return v;
  if(Date.now()>=end)return null;
  await sleep(interval,undefined,{signal});
 }while(true);
}
// A QR prompt may be open while a host call is still pending. Stop waiting
// immediately on pause/close, but never interrupt a native file selection.
async function beforeSelection(fn,signal){
 if(!signal)return fn();
 signal.throwIfAborted();
 let abort;
 const stopped=new Promise((_,reject)=>{
  abort=()=>reject(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
 });
 try{return await Promise.race([fn(),stopped])}
 finally{signal.removeEventListener('abort',abort)}
}
function ensure(v,message){if(!v)throw Error(message)}
const errors={
 login:'请在助手的 B 站窗口扫码登录，再继续队列',
 closed:'投稿窗口已关闭',outside:'投稿页已跳转，请核对登录状态',
 failed:'B 站提示上传失败',ambiguous:'未能区分独立稿件和分 P，已暂停',
 changed:'投稿页的稿件列表有变化，请核对原稿。处理并关闭此页后可继续队列',
 inactive:'当前显示的是另一条稿件，已停止填写。请在成片里查看对应稿件',
 sameTitle:'当前页已有同名稿件，请先处理并关闭该页，再继续队列',
 capacity:'当前页无法继续添加视频，可能已满。请先处理并关闭此页，再继续队列',
 noEntry:'未确认「添加视频」对应的入口，已暂停。请先处理并关闭此页，再继续队列',
 mismatch:'投稿页中的文件名与本次成片不符，已停止填写',
 occupied:'投稿页已有内容，请先核对原稿',unavailable:'投稿页未加载完成，请检查网络'
};
async function ready(read,ms=35000,{signal,login=false,interval=350}={}){
 const v=await waitUntil(async()=>{
  const s=await beforeSelection(read,signal);
  return s.phase!=='loading'&&(!login||s.phase!=='login')&&s;
 },ms,interval,signal);
 return v||{phase:login?'login':'unavailable'};
}
async function confirmed(read,progress,{maxMs=3*3600000,pollMs=1350,startMs=90000,confirmMs=180000}={},evidence){
 let lastStatus=Date.now();
 let previous,fullSince;
 const result=await waitUntil(async()=>{
  const v=await read();
  if(v.phase==='uploaded'){
   ensure(v.reason!=='identity'&&v.confirmedName!==false,'无法确认上传完成的文件属于本条成片');
   return v;
  }
  if(errors[v.phase]&&v.phase!=='occupied')throw Error(errors[v.phase]);
  if(v.phase==='sending'){
   lastStatus=Date.now();
   // The long timeout is for slow transfers. Once all bytes are reported
   // sent, do not lock the desktop for hours waiting for an absent receipt.
   if(v.percent===100){
    fullSince??=lastStatus;
    if(lastStatus-fullSince>=confirmMs)throw Error('文件进度为 100%，但 B 站尚未确认上传完成');
   }else fullSince=undefined;
  }
  else if(Date.now()-lastStatus>=startMs){
   const detail={form:'页面只显示投稿表单',identity:'无法确认当前文件名',status:'未识别文件状态',selected:'文件已选中，页面未显示任务'}[v.reason];
   const fallback=evidence==='none'?'页面未确认收到选中的文件':v.phase==='ready'?'页面仍停在选择文件入口':'投稿页未显示可识别的状态';
   throw Error('未读到 B 站上传任务，'+(detail||fallback));
  }
  if(v.percent!=null&&v.percent!==previous){previous=v.percent;progress(v.percent)}
  return null;
 },maxMs,pollMs);
 ensure(result,'等待 B 站上传完成超时');
}
async function fillAndVerify(action,meta,{write=true,refill=false,stepMs=4000,settle=580,pollMs=160,formMs=25000}={}){
 const read=async extra=>{
  const v=await action('read',{...extra,...(write&&refill?{restoreDeclaration:true}:{})});
  ensure(v.reason!=='identity','无法核对本条成片的文件名，已停止填写');
  ensure(v.phase==='uploaded',errors[v.phase]||'未读到唯一的上传完成状态');
  return v;
 };
 const wait=async(test,max=stepMs)=>waitUntil(async()=>{const v=await read();return test(v)&&v},max,pollMs);
 if(!await wait(v=>v.form,formMs))return ['投稿表单'];
 async function apply(op,test,extra){
  const v=await action(op,extra);
  ensure(v.phase==='uploaded',errors[v.phase]||'投稿状态有变化');
  if(!v.acted)return false;
  return !!await wait(test);
 }
 // Bilibili can replace the recommendation list after choosing the category.
 // Edit one selected chip at a time. Never reuse a DOM node across renders.
 async function syncTags(){
  for(let n=0;n<10+meta.tags.length;n++){
   const {flags,extraTag,missing}=await read();
   if(!flags?.category||!flags.title||flags.tags)return;
   if(extraTag){
    if(!await apply('removeTag',v=>v.extraTag!==extraTag,{tag:extraTag}))return;
   }else{
    const tag=meta.tags.find(t=>missing?.includes(t));
    if(!tag||!await apply('tag',v=>!v.missing?.includes(tag),{tag}))return;
   }
  }
 }
 if(write){
  if(!(await read()).flags.title)await apply('title',s=>s.flags.title);
  let s=await read();
  if(!s.flags.category){
   if(s.categoryChoice||await apply('openCategory',v=>v.categoryChoice))await apply('category',v=>v.flags.category);
  }
  s=await read();
  if(!s.flags.desc)await apply('desc',v=>v.flags.desc);
  if(s.flags.category)await syncTags();
  s=await read();
  if(!s.flags.declaration&&meta.declaration==='内容无需标注'){
   // Bilibili can render the menu in a separate layer, above the field.
   // Locate again after showing it. Never toggle an already-open menu shut
   // or click repeatedly when a site fails to write back the selection.
   const extra=refill?{restoreDeclaration:true}:undefined;
   if(!s.declarationChoice&&s.canOpenDeclaration){
    const opened=await action('openDeclaration',extra);
    ensure(opened.phase==='uploaded',errors[opened.phase]||'投稿状态有变化');
    if(opened.acted)s=await wait(v=>v.flags?.declaration||v.declarationChoice||v.declarationConflict);
   }else if(!s.declarationChoice&&s.declarationExpanded&&!s.declarationConflict){
    s=await wait(v=>v.flags?.declaration||v.declarationChoice||v.declarationConflict);
   }
   if(s?.declarationChoice&&!s.flags?.declaration&&!s.declarationConflict)
    await apply('declaration',v=>v.flags?.declaration,extra);
  }
  s=await read();
  if(meta.group&&!s.flags.group&&s.canOpenGroup){
   if(s.groupChoice||await apply('openGroup',v=>v.groupChoice))await apply('group',v=>v.flags.group);
  }
  s=await read();
  if(meta.group&&meta.quiet&&s.flags.group&&!s.flags.quiet){
   if(s.canSetQuiet||await wait(v=>v.canSetQuiet))await apply('quiet',v=>v.flags.quiet);
  }
  await sleep(settle);
  // A late recommendation can arrive after the last input. Reconcile once
  // more on this same uploaded file, without reopening it or selecting again.
  if((await read()).flags?.tags===false){
   await syncTags();
   await sleep(settle);
  }
 }
 const {flags}=await read({finalReview:true});
 return missingFields(flags,meta);
}
// A cover must be selected on this card. An unrelated/default preview is
// insufficient even if the page has enabled its submit button.
async function applyCover(action,meta,pick,{coverMs=15000,pollMs=160,settle=580}={}){
 ensure(meta.autoPublish===true&&['local','recommend'].includes(meta.cover),'尚未启用自动投稿');
 const local=meta.cover==='local';
 const read=async()=>{
  const v=await action('read');
  ensure(v.phase==='uploaded'&&v.namedFile===true&&v.form,errors[v.phase]||'无法确认当前稿件的原始文件');
  const missing=missingFields(v.flags,meta);
  ensure(!missing.length,'请先核对 '+missing.join('、'));
  ensure(!v.cover?.problem,v.cover?.problem);
  return v.cover||{};
 };
 const wait=async test=>waitUntil(async()=>{const c=await read();return test(c)&&c},coverMs,pollMs);
 const enter=async(op,extra)=>{
  const result=await action(op,extra);
  ensure(result?.phase==='uploaded'&&result.acted===true,errors[result?.phase]||result?.reason||'无法确认封面操作，请查看原投稿页');
  return result;
 };
 const before=await read();
 const available=c=>local?c.local:c.recommend;
 const picture=local?await pick():null;
 if(!available(before)&&before.canOpen&&!before.open)await enter('coverOpen');
 let c=await wait(v=>available(v)||v.open&&v.canSwitch);
 if(c&&!available(c)&&c.canSwitch){
  await enter('coverTab');
  c=await wait(available);
 }
 ensure(c&&available(c),local?'未找到本条稿件的本地图片入口':'没有可用的推荐封面');
 const chosen=local?await enter('coverLocal',{picture}):await enter('coverRecommend');
 const changed=v=>v.preview&&v.preview!==before.preview;
 const priorCrop=c.crop;
 let applied=false;
 const matches=v=>!v.busy&&!v.open&&!!v.preview&&(
  local?changed(v):
   chosen.source===v.preview&&(changed(v)||v.selected||applied)||applied&&changed(v));
 c=await wait(v=>matches(v)||v.open&&v.canApply&&!v.busy&&(
   local?v.crop&&v.crop!==priorCrop:v.selected||v.crop&&v.crop!==priorCrop&&v.crop===chosen.source));
 if(c?.open&&c.canApply){
  await enter('coverConfirm');
  applied=true;
  c=await wait(matches);
 }
 ensure(c&&matches(c),'页面未确认该封面已应用');
 await sleep(settle);
 const final=await read();
 ensure(matches(final)&&final.preview===c.preview,'封面预览发生变化，请核对这条稿件');
 return final.preview;
}
// Only explicit pre-click refusals are safe to classify as "not sent".
// Missing replies, navigation in progress or transport errors stay unknown.
function submissionReply(answer){
 if(['ambiguous','changed','inactive','mismatch','occupied','failed','login','outside','sending'].includes(answer?.phase))
  return {phase:'held',reason:errors[answer.phase]||'稿件还未准备好，未提交'};
 return answer;
}
// Audit every card again after uploading the last one. The session also
// verifies the exact set of row IDs against its native selection ledger.
async function submitBatch(entries,host,timing,beforeSubmit){
 const {settle=580,pollMs=180,receiptMs=25000}=timing;
 const scope=entries.map(e=>e.id);
 ensure(scope.length>0&&new Set(scope).size===scope.length&&entries.every(e=>e.meta.autoPublish===true&&e.coverKey),'本页自动投稿清单不完整');
 const call=(entry,op)=>host('page',{...entry,op,scope,confirmedFile:true});
 for(const item of entries){
  await host('focus',{id:item.id});
  await sleep(settle);
  const s=await call(item,'audit');
  ensure(s?.phase==='verified',s?.reason||errors[s?.phase]||'无法逐条确认整页稿件，未提交');
 }
 const target=entries.at(-1);
 beforeSubmit();
 // From here a transport exception is ambiguous. Never attempt a second
 // click, even if the tab closes or Bilibili asks for verification.
 const answer=submissionReply(await call(target,'submit'));
 if(answer?.phase==='held')return {held:true,reason:answer.reason||'投稿页有变化，未提交'};
 if(answer?.phase!=='submitting')return {confirmed:false};
 const response=await waitUntil(async()=>{
  const s=await call(target,'receipt');
  if(s?.phase==='submitted'&&s.count===scope.length)return {confirmed:true};
  if(s?.phase!=='pending')return {confirmed:false};
 },receiptMs,pollMs);
 return response||{confirmed:false};
}
async function deliver(host,r,meta,file,emit,progress,timing={},{waitForLogin=false,signal}={}){
 const id=r.id,filename=path.win32.basename(typeof file==='string'?file:file.name);
 let confirmedFile=false;
 const action=(op,extra={})=>host('page',{id,op,meta,filename,confirmedFile,...extra});
 await beforeSelection(()=>host('open',{id,title:meta.title}),signal);
 let start=await ready(()=>action('read'),timing.readyMs,{signal,interval:timing.readyPollMs});
 if(start.phase==='login'&&waitForLogin){
  emit('login');
  start=await ready(()=>action('read'),timing.loginMs??180000,{signal,login:true,interval:timing.loginPollMs??850});
 }
 signal?.throwIfAborted();
 if(start.phase==='login')return {login:true};
 ensure(start.phase==='ready',errors[start.phase]||'该页已有上传任务，已停止选文件');
 // Persist the uncertain boundary before the native file selection. Never
 // retry this call automatically, including after a timeout or process exit.
 emit('sending');
 const choice=await host('choose',{id,file});
 if(choice?.attempted===false)return {unselected:true,reason:choice.reason||'选择文件前投稿页发生变化'};
 let initial=true;
 await confirmed(async()=>{
  const status=await action('read');
  // Some layouts leave the preceding card selected for a new upload.
  // Select the just-created card once. Respect a later manual switch.
  if(initial&&status.phase==='inactive'){
   initial=false;
   const s=await action('activate');
   if(['switching','active'].includes(s.phase))return {phase:'loading',reason:'selected'};
   return s;
  }
  if(status.phase!=='loading')initial=false;
  return status;
 },progress,timing,choice?.evidence);
 confirmedFile=true;
 emit('checking');
 return {missing:await fillAndVerify(action,meta,timing)};
}
module.exports={sleep,ready,confirmed,fillAndVerify,deliver,errors,applyCover,submitBatch,submissionReply};
