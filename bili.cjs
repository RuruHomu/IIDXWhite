'use strict';
const path=require('node:path');
const {checkClip}=require('./clip-identity.cjs');
const {randomUUID}=require('node:crypto');
const {deliver,fillAndVerify,applyCover,submitBatch}=require('./bili-form.cjs');
const {publishFields,groupFor,drawCover}=require('./bili-settings.cjs');
const {clipTitle}=require('./export.cjs');
const lamps={'-4':'ASSIST CLEAR','-3':'EASY CLEAR','-2':'CLEAR',0:'未白',1:'HARD CLEAR',2:'EX HARD CLEAR',3:'FULLCOMBO CLEAR'};
// Existing recordings keep their original description. New installations
// have no assumptions about the player's controller or play style.
const legacyPosting=Object.freeze({device:'凤凰台',style:'1P 手首皿'});
function postingFields(fields={}){
 const single=value=>{
  if(value==null)return '';
  if(typeof value!=='string'||/[\u0000-\u001f\u007f]/u.test(value)||value.trim().length>60)
   throw Error('设备和手法请各填一行，最多 60 个字。');
  return value.trim();
 };
 return {device:single(fields.device),style:single(fields.style)};
}
function meta(r,preferences=r.publish){
 const p=publishFields(preferences);
 const group=groupFor(r,p);
 const title=clipTitle(r)+(Number.isInteger(r.copyIndex)&&r.copyIndex>1?' ('+r.copyIndex+')':'');
 const field=(label,value)=>value!=null&&value!==''?label+'：'+value:'';
 const details=r.dan?[(r.dan.endsWith('段位认定')?'':'段位认定　')+r.dan+' 合格']:r.manualExport?[
  r.key&&r.title&&!r.conflict&&!r.title.includes('\uFFFD')?'曲名：'+r.title:'单曲实录',
  field('难度',[r.chart,r.level&&r.level+' 级'].filter(Boolean).join(' ')),
  field('通关',!r.conflict?(r.lamp===0?r.lampKind==='FAILED'?'FAILED':'':lamps[r.lamp]):''),
  field('DJ LEVEL',r.dj),field('EX SCORE',r.score),field('BP',r.bp)
 ]:r.boundary?[
  'IIDX '+(r.gameVersion?r.gameVersion+' ':'')+'单曲实录',r.level?'谱面等级：'+r.level+' 级':''
 ]:[
  '曲名：'+r.title,'难度：'+r.chart+' '+r.level+' 级','通关：'+lamps[r.lamp],
  field('DJ LEVEL',r.dj),field('EX SCORE',r.score),field('BP',r.bp)
 ];
 const profile=r.posting||legacyPosting;
 if(r.gameVersion==='INF')details.unshift('游戏：beatmania IIDX INFINITAS');
 let desc=details.concat([field('设备',profile.device),field('手法',profile.style),field('日期',r.date)]).filter(Boolean).join('\n');
 // Local paths and the original image never go to a page script.
 return {title,desc,tags:p.tags,category:'游戏',group,quiet:!!group&&p.quiet,
   autoPublish:p.autoPublish,cover:p.autoPublish?p.cover:'',declaration:'内容无需标注'};
}
const labels={
 queued:'已排队',opening:'打开投稿页',login:'等待扫码',sending:'上传中',checking:'核对表单',
 ready:'待手动发布',manualPublished:'已手动发布',prepared:'上传完成',cover:'待选封面',review:'待核对',submitting:'正在提交',
 submitted:'已提交',unconfirmed:'提交结果待确认',uncertain:'核对上传结果',blocked:'待检查',done:'已手动处理',duplicate:'疑似已上传'
};
const resendable=new Set(['ready','review','uncertain','cover','prepared','done','duplicate']);
const toCheck=new Set(['uncertain','review','cover','prepared','unconfirmed']);
const transferred=new Set(['checking','prepared','cover','ready','review','submitting','submitted','unconfirmed']);
function ensure(v,msg){if(!v)throw Error(msg)}
function phase(row){
 // Keep the actual transfer receipt (phase + updated) intact for retention.
 // A user's local mark is never a platform submission or permission to resend.
 if(row.bili?.phase==='ready'&&row.bili.manualMark?.batch)return 'manualPublished';
 return row.bili?.phase||(row.uploaded?'uncertain':'');
}
function mayHaveSent(row){
 return row.uploaded||transferred.has(phase(row))||['sending','uncertain','done','manualPublished'].includes(phase(row));
}
function sameFilePath(a,b){
 const normalized=file=>path.win32.normalize(path.resolve(file)).toLowerCase();
 return typeof a==='string'&&!!a&&typeof b==='string'&&!!b&&normalized(a)===normalized(b);
}
function fingerprint(r){
 if(r.dan||!r.key||!r.score||r.bp==null||r.bp==='')return '';
 return [r.key,r.lamp,r.score,r.bp].join('|');
}
function newExports(rows,before){
 return rows.filter(r=>r.out&&!r.manualExport&&!r.cleared&&!r.submissionAttempted&&!r.uploaded&&!before.has(r.id)&&!phase(r));
}
function fileFor(root,row){return checkClip(root,row).file}
class DeliveryQueue{
 constructor({state,root,save,log,meta,host,progress=()=>{},timing={},receipts=[]}){
  Object.assign(this,{state,root,save,log,meta,host,progress,timing});
  this.prior=new Set(receipts.map(r=>r.key).filter(Boolean));
  this.active=null;this.paused=false;this.auth='unknown';this.monitor=0;this.loginId='login';
  this.windows=new Set();this.preflight=null;this.activeMessage='';
  let changed=false;
  for(const r of state.rows){
   if(r.publish){
    try{publishFields(r.publish)}catch{
     r.publish=publishFields();
     this.log('有一条投稿设置损坏，已关闭自动投稿并恢复安全默认值。');
     changed=true;
    }
   }
   const old=r.bili?.phase;
   if(!['sending','opening','checking','submitting','prepared'].includes(old))continue;
   const next={opening:'queued',sending:'uncertain',checking:'review',submitting:'unconfirmed',prepared:'review'}[old];
   if(old==='submitting')r.submissionAttempted=true;
   this.transition(r,next,old==='opening'?'上次未开始上传，点击继续队列':
    old==='submitting'?'上次提交中断，请在创作中心确认结果。不会自动重传或再次提交。':
    '上次操作中断，请核对原投稿页，助手不会自动重传',false);
   changed=true;
  }
  if(changed)this.save();
 }
 get waiting(){return this.state.rows.filter(r=>r.out&&['queued','login','blocked'].includes(phase(r)))}
 get needsCheck(){return this.state.rows.filter(r=>r.out&&toCheck.has(phase(r)))}
 get view(){
  const check=this.needsCheck,uncertain=check.filter(r=>phase(r)==='uncertain').length;
  const current=this.active&&this.state.rows.find(r=>r.id===this.active);
  return {auth:this.auth,active:this.active,paused:this.paused,waiting:this.waiting.length,
    activePhase:current?phase(current):'',activeMessage:this.activeMessage,
    check:check.length,uncertain,review:check.length-uncertain,ready:this.state.rows.filter(r=>r.out&&!r.cleared&&phase(r)==='ready').length,
    unconfirmed:check.filter(r=>phase(r)==='unconfirmed').length,submitted:this.state.rows.filter(r=>phase(r)==='submitted').length};
 }
 transition(r,to,note='',persist=true){
  const allowed=r.bili?.allowResend&&['queued','opening','login','blocked'].includes(to);
  r.bili={phase:to,updated:new Date().toISOString()};r.note=note;
  if(allowed)r.bili.allowResend=true;
  if(transferred.has(to))r.uploaded=true;
  if(persist)this.save();
 }
 isDuplicate(r){
  const key=fingerprint(r);
  return !!key&&!r.bili?.allowResend&&(this.prior.has(key)||this.state.rows.some(p=>p!==r&&fingerprint(p)===key&&mayHaveSent(p)));
 }
 checkDuplicate(r){
  // Older interrupted records may lack EX SCORE or BP. Never let an alias of
  // their exact output path through just because no score can be compared.
  const prior=!r.bili?.allowResend&&this.state.rows.find(p=>p!==r&&mayHaveSent(p)&&sameFilePath(r.out,p.out));
  if(!prior&&!this.isDuplicate(r))return false;
  const reason=prior?(phase(prior)==='uncertain'?'此文件已有结果未知的上传记录':'此文件已有上传记录'):'同谱面、灯色、EX SCORE 与 BP 已有上传记录';
  this.transition(r,'duplicate',reason+'。未再次上传。');
  this.log(this.meta(r).title+' · '+r.note);return true;
 }
 async login(){
  const id=this.loginId;
  await this.host('open',{id,title:'B 站扫码登录'});
  this.watch(id);
 }
 async groups(){
  if(this.active||!this.windows.size&&this.auth!=='ready')return [];
  const response=await this.host('groups',{});
  return Array.isArray(response?.groups)?response.groups.filter(v=>typeof v==='string'&&v.trim()):[];
 }
 watch(id){
  this.loginId=id;
  const serial=++this.monitor;
  let loadingSince=Date.now();
  this.auth='checking';
  const check=async()=>{
   if(this.monitor!==serial)return;
   const s=await this.host('page',{id,op:'read'}).catch(()=>({phase:'outside'}));
   if(this.monitor!==serial)return;
   if(s.phase==='ready'){
    this.auth='ready';this.log('已在 B 站确认投稿入口，登录有效。'+(this.waiting.length?'可点击继续队列。':''));return;
   }
   if(s.phase==='login')loadingSince=Date.now();
   if(!['loading','login'].includes(s.phase)||Date.now()-loadingSince>60000){
    this.auth='unknown';this.loginId='login';
    if(s.phase!=='closed')this.log('未确认投稿入口，请核对登录窗口和网络，关闭该窗口后可重新检查。');
    return;
   }
   this.auth=s.phase==='login'?'login':'checking';
   setTimeout(check,1200).unref();
  };
  void check();
 }
 async clear(){
  ensure(!this.active,'请等本条完成');
  await this.host('clear',{});
  ++this.monitor;this.auth='unknown';this.loginId='login';this.windows.clear();
  this.log('已清除助手内的 B 站登录状态');
 }
 pause(){
  if(!this.active)return;
  this.paused=true;
  if(this.preflight){
   this.preflight.abort(Error('已暂停，尚未选择文件'));
   this.log('已暂停，未开始的成片保留在队列中');
  }else this.log('本条完成后暂停，未开始的成片保留在队列中');
 }
 reset(r,confirm){
  ensure(confirm===true&&r?.out&&resendable.has(phase(r)),'请先核对原投稿结果，再确认允许重传');
  ensure(!r.submissionAttempted,'本条已尝试提交，请在 B 站创作中心核对，避免重复投稿');
  ensure(!this.windows.has(r.id),'请先处理并关闭原投稿窗口');
  r.uploaded=false;r.note='已手动允许重传，点击上传才会发送';r.bili={phase:'',allowResend:true};this.save();
 }
 handled(r){
  ensure(r?.id!==this.active,'请先暂停正在处理的稿件');
  ensure(r?.out&&[...resendable,'unconfirmed','blocked','queued','login'].includes(phase(r)),'当前条目无法标记');
  this.transition(r,'done','已手动处理，不会自动再次上传。此标记不表示已发布。');
 }
 closed(id){
  this.windows.delete(id);
  if(id===this.active)this.preflight?.abort(Error('投稿窗口已关闭，尚未选择文件'));
  if(id===this.loginId){this.loginId='login';++this.monitor;if(this.auth!=='ready')this.auth='unknown'}
 }
 async focus(r){
  ensure(r?.out,'找不到成片');
  // A renamed or removed card does not mean that the whole page was closed.
  // Keep the retry interlock until the native close notification arrives.
  ensure(this.windows.has(r.id),'原投稿页已关闭，请先在创作中心核对稿件，避免重传。');
  return this.host('focus',{id:r.id});
 }
 result(r,missing){
  if(missing.length)this.transition(r,'review','已上传，请核对 '+missing.join('、')+'。后续队列已暂停。');
  else this.transition(r,'ready','上传完成，投稿信息已核对。请在原窗口确认封面并手动发布。');
  this.log(this.meta(r).title+' · '+r.note);
 }
 action(r,m=this.meta(r)){
  const filename=path.win32.basename(r.out);
  return (op,extra={})=>this.host('page',{id:r.id,meta:m,op,filename,confirmedFile:true,...extra});
 }
 async cover(r,m){
  try{
   return await applyCover(this.action(r,m),m,()=>drawCover(r,this.state,this.save),this.timing);
  }catch(e){
   const review=/核对 |文件名|当前稿件|登录|窗口已关闭|表单|稿件列表|分 P/.test(e.message);
   this.transition(r,review?'review':'cover',e.message+'。已保留稿件，请在原页检查，未自动提交。');
   this.log(m.title+' · '+r.note);
   return null;
  }
 }
 async submit(rows,prepared){
  const batch=prepared[0].row.publishBatch;
  const mark=(next,note)=>{
   for(const {row} of prepared){
    row.submissionAttempted=['submitting','submitted','unconfirmed'].includes(next);
    this.transition(row,next,note,false);
   }
   this.save();
   this.log(prepared.length+' 条 · '+note);
  };
  if(this.paused||!batch||prepared.length!==rows.length||
     !prepared.every(({row})=>row.publishBatch===batch&&phase(row)==='prepared')){
   mark('review','本批已暂停或含其他稿件，请在原页检查。未自动提交。');return;
  }
  this.active=prepared.at(-1).row.id;
  this.activeMessage='正在逐条核对 '+prepared.length+' 条稿件';
  let attempted=false;
  const unknown='提交结果待确认，请查看创作中心。不会自动重传或再次提交。';
  try{
   const entries=prepared.map(({row,meta,coverKey})=>({id:row.id,filename:path.win32.basename(row.out),meta,coverKey}));
   const response=await submitBatch(entries,this.host,this.timing,()=>{
    ensure(!this.paused,'已暂停');
    ensure(prepared.every(({row})=>this.windows.has(row.id)&&phase(row)==='prepared'&&!row.submissionAttempted),
     '投稿窗口或稿件状态发生变化');
    // A previous file may have changed while later cards were being filled.
    for(const {row} of prepared)checkClip(this.root,row);
    this.activeMessage='正在提交 '+prepared.length+' 条稿件';
    mark('submitting','正在向 B 站提交本批稿件。');
    attempted=true;
   });
   if(response.held)mark('review',response.reason+'。请在原页检查。');
   else if(response.confirmed)mark('submitted','B 站已确认提交成功，请到创作中心查看审核进度。');
   else mark('unconfirmed',unknown);
  }catch(e){
   if(attempted)mark('unconfirmed',unknown);
   else mark('review',e.message+'。未提交，请在原页检查。');
  }finally{this.active=null;this.activeMessage=''}
 }
 async verify(r,{refill=false}={}){
  ensure(r?.out&&['uncertain','review','cover','prepared','ready'].includes(phase(r)),'当前条目无法复核');
  if(refill)ensure(this.windows.has(r.id)&&!r.cleared&&phase(r)!=='ready','仅能补填仍在原窗口中的待检查稿件');
  await this.focus(r);
  const meta=this.meta(r);
  const filename=path.win32.basename(r.out);
  let confirmedFile=phase(r)!=='uncertain';
  // Reuse this clip's existing window. This path must never open a page,
  // select another file, or mark a transfer complete on percentage alone.
  const action=(op,extra={})=>this.host('page',{id:r.id,meta,op,filename,confirmedFile,...extra});
  if(refill){
   const current=await action('read');
   ensure(current.phase==='uploaded'&&current.form,'请先确认原页面已显示本条上传完成和投稿表单');
   ensure(current.confirmedName,'未能在原投稿页确认本条文件名或标题，已停止补填');
   confirmedFile=true;
  }
  const missing=await fillAndVerify(action,meta,{...this.timing,write:refill,refill});
  if(!missing.length&&meta.autoPublish){
   const current=await action('read');
   if(!current.cover?.preview||current.cover.open||current.cover.busy){
    if(!refill){
     this.transition(r,'cover','未确认封面。请在原窗口选封面并手动发布。');return;
    }
    if(!await this.cover(r,meta))return;
   }
  }
  this.result(r,missing);
 }
 canContinueSingle(target,checks=this.needsCheck){
  const manualOnly=r=>r.publishBatch&&r.publish?.autoPublish===false&&!r.submissionAttempted&&
   !r.bili?.allowResend&&!this.windows.has(r.id);
  return !!(target&&phase(target)==='queued'&&!target.uploaded&&manualOnly(target)&&checks.length&&
   checks.every(r=>phase(r)==='review'&&r.uploaded===true&&manualOnly(r)));
 }
 async dispatch(rows,{resume=false,single=false,selected=false,automatic=false,skipUncertain=false,waitForLogin=false,publish}={}){
  ensure(!this.active,'上传队列正在运行');
  ensure(rows.every(r=>r?.id&&r.out&&!r.cleared&&this.state.rows.includes(r)),'找不到本次导出的成片');
  // Keep the final gate here too, even when a caller bypasses the batch filter.
  if(automatic)rows=rows.filter(r=>!r.manualExport&&!r.audioWarning&&!r.mediaProblem);
  ensure(rows.every(r=>!r.mediaProblem),'有成片文件待检查，已暂停上传');
  const ids=new Set(rows.map(r=>r.id));
  ensure(ids.size===rows.length,'选中的成片有重复，请重新选择');
  ensure(this.state.rows.filter(r=>ids.has(r.id)).length===rows.length,'存在重复的记录编号，已停止本次上传');
  if(selected){
   ensure(!resume&&!automatic&&rows.length,'请从成片列表选择待上传的视频');
   ensure(!this.view.review,'请先核对已上传稿件的表单');
   ensure(rows.every(r=>!r.uploaded&&!r.bili?.allowResend&&(!phase(r)||this.waiting.includes(r))),'选中项的状态已变化，请核对后重新选择');
  }else ensure(rows.every(r=>resume?this.waiting.includes(r):!phase(r)),'这条已有上传记录，请先核对');
  if(!rows.length){this.log('没有需要上传的成片');return}
  // Only the explicit single-clip command can continue past a closed
  // manual draft. Keep that draft on review and do not resume the batch.
  // Decide from the original phases, before marking anything queued.
  const checks=this.needsCheck;
  const independent=single===true&&resume&&!automatic&&!selected&&skipUncertain&&rows.length===1&&
   this.canContinueSingle(rows[0],checks);
  if(single&&checks.some(r=>phase(r)!=='uncertain')&&!independent){
   this.log('请先在原投稿页核对待处理稿件。其它成片仍在排队。');return;
  }
  // Freeze the settings here, not when the last MP4 finishes uploading.
  // Resuming a legacy row must never inherit permission from today's UI.
  const snapshot=publishFields(publish),batch=randomUUID(),prepared=[],unavailable=new Map();
  this.paused=false;
  for(const r of rows){
   if(!resume&&this.checkDuplicate(r))continue;
   if(!phase(r)&&!r.bili?.allowResend){
    r.publish=publishFields(snapshot);r.publishBatch=batch;
   }else if(!r.publishBatch||!r.publish){
    r.publish=publishFields();r.publishBatch=batch;
   }
   if(r.audioWarning)r.publish={...r.publish,autoPublish:false};
   // Pin older files as soon as their batch is requested, including songs
   // behind a login prompt or a paused queue. Never re-pin on a retry.
   if(!Object.hasOwn(r,'mediaIdentity')){
    try{
     const {stat,identity}=checkClip(this.root,r);
     r.mediaBytes??=Number(stat.size);
     r.mediaIdentity=identity;
    }catch(e){unavailable.set(r,e)}
   }
   this.transition(r,'queued','等待上传',false);
  }
  this.save();
  // An interrupted selection protects that specific clip and any matching
  // score. A form mismatch can affect every upload and still pauses the queue.
  const pending=this.needsCheck;
  if(!independent&&(pending.some(r=>phase(r)!=='uncertain')||pending.length&&!automatic&&!skipUncertain)){
   this.log('上次有待核对的稿件，请处理后继续队列');return;
  }
  for(const [index,r] of rows.entries()){
   if(this.paused||phase(r)!=='queued')continue;
   if(this.checkDuplicate(r))continue;
   const m=this.meta(r),allowed=r.bili?.allowResend;
   const controller=new AbortController(),{signal}=controller;
   const report=(message,percent=0)=>{
    this.activeMessage=(rows.length>1?(index+1)+' / '+rows.length+' · ':'')+message;
    this.progress(this.activeMessage,{index,total:rows.length,percent});
   };
   this.active=r.id;this.preflight=controller;
   this.loginId='login';++this.monitor;
   if(this.auth!=='ready')this.auth='unknown';
   try{
    if(unavailable.has(r))throw unavailable.get(r);
    const {file,identity:original}=checkClip(this.root,r);
    this.transition(r,'opening');
    report('打开投稿页 · '+m.title);
    const send=async(cmd,args)=>{
     // Only the private native selection receives the identity. Never add it
     // to a creator-page script or to the public posting metadata.
     if(cmd==='choose')args={...args,mediaIdentity:original};
     const v=await this.host(cmd,args);
     if(cmd==='open'&&!signal.aborted)this.windows.add(r.id);
     return v;
    };
    const res=await deliver(send,r,m,file,next=>{
     if(next==='login'){
      this.auth='login';this.loginId=r.id;
     }else{
      this.preflight=null;this.auth='ready';this.loginId='login';
      if(next==='sending'){
       // A scan may take several minutes. The person can move or replace a
       // clip during that time, so verify it again before the native call.
       let current;
       try{current=checkClip(this.root,r)}
       catch{throw Error('等待期间成片发生变化，请核对文件')}
       ensure(current.file===file&&current.identity===original,'等待期间成片发生变化，请核对文件');
      }
     }
     ++this.monitor;
     this.transition(r,next,next==='login'?'待扫码，尚未选择文件。':'');
     if(next==='checking')checkClip(this.root,r);
     report((next==='login'?'等待扫码，登录后自动继续':labels[next])+' · '+m.title,next==='checking'?100:0);
    },pct=>report((pct===100?'已到 100%，等待 B 站确认':'上传 '+pct+'%')+' · '+m.title,pct),this.timing,
     {signal,waitForLogin:automatic||resume||waitForLogin});
    if(res.login){
     this.transition(r,'login','尚未选择文件。在 B 站扫码登录后点击继续队列。');
     this.watch(r.id);this.log(m.title+' · '+r.note);break;
    }
    if(res.unselected){
     this.auth='unknown';
     this.transition(r,'blocked',res.reason+'。未选择文件，请检查后继续。',false);
     if(allowed)r.bili.allowResend=true;
     this.save();this.log(m.title+' · '+r.note);break;
    }
    if(m.autoPublish&&!res.missing.length){
     report('上传完成，正在选择封面 · '+m.title,100);
     const coverKey=await this.cover(r,m);
     if(!coverKey)break;
     this.transition(r,'prepared','封面和投稿信息已核对，等待本批其他稿件。');
     prepared.push({row:r,meta:m,coverKey});
    }else this.result(r,res.missing);
    if(res.missing.length)break;
   }catch(e){
    const p=phase(r);
    if(this.loginId===r.id){this.loginId='login';++this.monitor;this.auth='unknown'}
    if(signal.aborted){
     this.transition(r,this.paused?'queued':'blocked',signal.reason.message+'。点击继续后再上传。');
     this.log(m.title+' · '+r.note);break;
    }
    const next=transferred.has(p)?'review':p==='sending'?'uncertain':'blocked';
    const hint=next==='blocked'?'未发送文件，请检查后继续。':'请核对原投稿页，不会自动重传。';
    const more=next==='uncertain'&&this.waiting.length?'本批已暂停，可继续其他排队成片。':'';
    this.transition(r,next,e.message+'。'+hint+more);
    this.log(m.title+' · '+r.note);break;
   }finally{this.active=null;this.preflight=null;this.activeMessage=''}
  }
  if(prepared.length)await this.submit(rows,prepared);
 }
}
module.exports={meta,DeliveryQueue,phase,labels,newExports,fingerprint,fileFor,legacyPosting,postingFields,publishFields};
