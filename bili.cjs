'use strict';
const fs=require('node:fs'),path=require('node:path');
const {deliver,fillAndVerify}=require('./bili-form.cjs');
const {clipTitle}=require('./export.cjs');
const lamps=['未白','HARD CLEAR','EX HARD CLEAR','FULLCOMBO CLEAR'], tags=['IIDX','BEMANI','音游','beatmania','手元'];
function meta(r){
 let title=clipTitle(r);
 const field=(label,value)=>value!=null&&value!==''?label+'：'+value:'';
 const details=r.dan?['段位认定　'+r.dan+' 合格']:[
  '曲名：'+r.title,'难度：'+r.chart+' ★'+r.level,'通关：'+lamps[r.lamp],
  field('DJ LEVEL',r.dj),field('EX SCORE',r.score),field('BP',r.bp)
 ];
 let desc=details.concat(['设备：凤凰台','手法：1P 手首皿',field('日期',r.date)]).filter(Boolean).join('\n');
 return {title,desc,tags,category:'游戏',group:!r.dan&&[11,12].includes(r.level)?'IIDX-'+r.level:'',quiet:true};
}
const labels={
 queued:'已排队',opening:'打开投稿页',login:'等待扫码',sending:'上传中',checking:'核对表单',
 ready:'待选封面',review:'待核对表单',uncertain:'核对上传结果',blocked:'待检查',done:'已手动处理',duplicate:'疑似已上传'
};
const resendable=new Set(['ready','review','uncertain','done','duplicate']);
function ensure(v,msg){if(!v)throw Error(msg)}
function phase(row){
 return row.bili?.phase||(row.uploaded?'uncertain':'');
}
function fingerprint(r){
 if(r.dan||!r.key||!r.score||r.bp==null||r.bp==='')return '';
 return [r.key,r.lamp,r.score,r.bp].join('|');
}
function newExports(rows,before){
 return rows.filter(r=>r.out&&!before.has(r.id)&&!phase(r));
}
function fileFor(root,row){
 const dir=fs.realpathSync(path.join(root,'clips'));
 let file;
 try{file=fs.realpathSync(row.out)}catch{throw Error('找不到成片，请检查 clips 目录')}
 ensure(path.dirname(file).toLowerCase()===dir.toLowerCase()&&/\.mp4$/i.test(file)&&!/\.part\.mp4$/i.test(file),'只允许上传成片目录内的完整 MP4');
 const stat=fs.statSync(file);
 ensure(stat.isFile()&&stat.size>0,'成片为空');
 ensure(row.mediaBytes==null||row.mediaBytes===stat.size,'成片大小发生变化，请核对文件');
 return file;
}
class DeliveryQueue{
 constructor({state,root,save,log,meta,host,progress=()=>{},timing={},receipts=[]}){
  Object.assign(this,{state,root,save,log,meta,host,progress,timing});
  this.prior=new Set(receipts.map(r=>r.key).filter(Boolean));
  this.active=null;this.paused=false;this.auth='unknown';this.monitor=0;this.loginId='login';
  this.windows=new Set();
  let changed=false;
  for(const r of state.rows){
   const old=r.bili?.phase;
   if(!['sending','opening','checking'].includes(old))continue;
   const next={opening:'queued',sending:'uncertain',checking:'review'}[old];
   this.transition(r,next,old==='opening'?'上次未开始上传，点击继续队列':'上次操作中断，请核对原投稿页，助手不会自动重传',false);
   changed=true;
  }
  if(changed)this.save();
 }
 get waiting(){return this.state.rows.filter(r=>r.out&&['queued','login','blocked'].includes(phase(r)))}
 get needsCheck(){return this.state.rows.filter(r=>r.out&&['uncertain','review'].includes(phase(r)))}
 get view(){
  return {auth:this.auth,active:this.active,paused:this.paused,waiting:this.waiting.length,
    check:this.needsCheck.length,ready:this.state.rows.filter(r=>phase(r)==='ready').length};
 }
 transition(r,to,note='',persist=true){
  r.bili={phase:to,updated:new Date().toISOString()};r.note=note;
  if(['checking','ready','review'].includes(to))r.uploaded=true;
  if(persist)this.save();
 }
 isDuplicate(r){
  const key=fingerprint(r);
  return !!key&&!r.bili?.allowResend&&(this.prior.has(key)||this.state.rows.some(p=>p!==r&&fingerprint(p)===key&&
   (p.uploaded||['sending','checking','uncertain','done'].includes(phase(p)))));
 }
 checkDuplicate(r){
  if(!this.isDuplicate(r))return false;
  this.transition(r,'duplicate','同谱面、灯色、EX SCORE 与 BP 已有上传记录。未再次上传。');
  this.log(this.meta(r).title+' · '+r.note);return true;
 }
 async login(){
  const id=this.loginId;
  await this.host('open',{id,title:'B 站扫码登录'});
  this.watch(id);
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
 pause(){if(this.active){this.paused=true;this.log('本条完成后暂停，未开始的成片保留在队列中')}}
 reset(r,confirm){
  ensure(confirm===true&&r?.out&&resendable.has(phase(r)),'请先核对原投稿结果，再确认允许重传');
  ensure(!this.windows.has(r.id),'请先处理并关闭原投稿窗口');
  r.uploaded=false;r.note='已手动允许重传，点击上传才会发送';r.bili={phase:'',allowResend:true};this.save();
 }
 handled(r){
  ensure(r?.out&&[...resendable,'blocked','queued','login'].includes(phase(r)),'当前条目无法标记');
  this.transition(r,'done','已手动处理，不会自动再次上传。此标记不表示已发布。');
 }
 closed(id){
  this.windows.delete(id);
  if(id===this.loginId){this.loginId='login';++this.monitor;if(this.auth!=='ready')this.auth='unknown'}
 }
 async focus(r){
  ensure(r?.out,'找不到成片');
  try{await this.host('focus',{id:r.id})}
  catch{this.windows.delete(r.id);throw Error('原投稿窗口已关闭，请在创作中心核对稿件或草稿，避免重传')}
 }
 result(r,missing){
  if(missing.length)this.transition(r,'review','已上传，请核对 '+missing.join('、')+'。后续队列已暂停。');
  else this.transition(r,'ready','上传完成，已回读投稿信息。请在原窗口选封面并手动发布。');
  this.log(this.meta(r).title+' · '+r.note);
 }
 async verify(r){
  ensure(r?.out&&['uncertain','review','ready'].includes(phase(r)),'当前条目无法复核');
  await this.focus(r);
  const meta=this.meta(r);
  const missing=await fillAndVerify(op=>this.host('page',{id:r.id,meta,op}),meta,{write:false,...this.timing});
  this.result(r,missing);
 }
 async dispatch(rows,{resume=false}={}){
  ensure(!this.active,'上传队列正在运行');
  ensure(rows.every(r=>r?.out&&this.state.rows.includes(r)),'找不到本次导出的成片');
  ensure(rows.every(r=>resume?this.waiting.includes(r):!phase(r)),'这条已有上传记录，请先核对');
  if(!rows.length){this.log('没有需要上传的成片');return}
  this.paused=false;
  const allowed=new Set(rows.filter(r=>r.bili?.allowResend).map(r=>r.id));
  for(const r of rows){
   if(!resume&&this.checkDuplicate(r))continue;
   this.transition(r,'queued','等待上传',false);
   if(allowed.has(r.id))r.bili.allowResend=true;
  }
  this.save();
  if(this.needsCheck.length){this.log('上次有待核对的稿件，请处理后继续队列');return}
  for(const r of rows){
   if(this.paused||phase(r)!=='queued')continue;
   if(this.checkDuplicate(r))continue;
   const m=this.meta(r);
   this.active=r.id;
   this.progress('打开投稿页 · '+m.title);
   try{
    const file=fileFor(this.root,r);
    this.transition(r,'opening');
    const send=(cmd,args)=>this.host(cmd,args).then(v=>{if(cmd==='open')this.windows.add(r.id);return v});
    const res=await deliver(send,r,m,file,next=>{
     this.auth='ready';
     this.loginId='login';
     ++this.monitor;
     this.transition(r,next);
     this.progress(labels[next]+' · '+m.title);
    },pct=>this.progress('上传 '+pct+'% · '+m.title),this.timing);
    if(res.login){
     this.transition(r,'login','尚未选择文件。在 B 站扫码登录后点击继续队列。');
     this.watch(r.id);this.log(m.title+' · '+r.note);break;
    }
    this.result(r,res.missing);
    if(res.missing.length)break;
   }catch(e){
    const p=phase(r);
    const next=p==='checking'?'review':p==='sending'?'uncertain':'blocked';
    this.transition(r,next,e.message+'。'+(next==='blocked'?'未发送文件，请检查后继续。':'请核对原投稿页，不会自动重传。'));
    this.log(m.title+' · '+r.note);break;
   }finally{this.active=null}
  }
 }
}
module.exports={meta,DeliveryQueue,phase,labels,newExports,fingerprint,fileFor};
