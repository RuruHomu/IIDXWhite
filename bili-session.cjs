'use strict';
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {submissionReply}=require('./bili-form.cjs');
const {setTimeout:sleep}=require('node:timers/promises');

// One live creator document, many independently tracked uploads. The native
// transport knows only its window. The queue knows only its individual rows.
// A closed document must never be silently replaced during an outstanding op.
class SubmissionPage{
 constructor(transport,onClose){
  this.transport=transport;
  this.onClose=onClose;
  this.current=null;
 }
 closed(windowId){
  const sheet=this.current;
  if(!sheet||sheet.windowId!==windowId)return;
  this.current=null;
  for(const id of sheet.owners.keys())this.onClose(id);
 }
 async open({id,title}){
  let sheet=this.current;
  const reuse=!!sheet;
  if(!sheet){
   sheet={windowId:id,owners:new Map(),files:new Map(),selecting:false};
   this.current=sheet;
   sheet.opened=this.transport('open',{id,title:'B 站投稿'});
  }else if(sheet.sealed)throw Error('本页已经尝试提交，请核对创作中心并关闭原窗口，再继续队列。');
  else if(sheet.files.has(id))throw Error('这条成片已交给当前投稿页，请先核对原稿。');
  sheet.owners.set(id,title);
  try{
   await sheet.opened;
  }catch(e){
   this.closed(sheet.windowId);throw e;
  }
  if(this.current!==sheet)throw Error('投稿页已关闭，请重新开始。');
  if(reuse)await this.transport('focus',{id:sheet.windowId});
  if(this.current!==sheet)throw Error('投稿页已关闭，请重新开始。');
  return true;
 }
 context(sheet,id){
  const files=[...sheet.files.values()];
  return {id:sheet.windowId,clipId:id,sheet:files,slot:files.indexOf(sheet.files.get(id))};
 }
 async switchTo(sheet,id){
  const item=sheet.files.get(id);
  if(!item)return true;
  const request={...this.context(sheet,id),filename:item.filename};
  for(let step=0;step<24&&this.current===sheet;step++){
   const s=await this.transport('page',{...request,op:step===0?'activate':'locate'});
   if(s?.phase==='active')return true;
   if(!['switching','loading','inactive'].includes(s?.phase))break;
   await sleep(125);
  }
  if(this.current!==sheet)throw Error('原投稿页已关闭，请先核对创作中心。');
  throw Error('无法定位这条稿件，已保留投稿页。请检查页面顶部的稿件列表。');
 }
 async call(cmd,args){
  if(cmd==='open')return this.open(args);
  if(cmd==='clear')return this.transport(cmd,args);
  const {id}=args,sheet=this.current;
  if(cmd==='groups')return sheet&&!sheet.selecting&&!sheet.sealed?
    this.transport('page',{id:sheet.windowId,op:'groups'}):{groups:[]};
  if(!sheet||!sheet.owners.has(id)){
   if(cmd==='page')return {phase:'closed'};
   if(cmd==='choose')return {attempted:false,reason:'投稿页已关闭'};
   throw Error('原投稿页已关闭，请先核对创作中心。');
  }
  const ctx=this.context(sheet,id);
  if(cmd==='focus'){
   await this.transport('focus',{id:sheet.windowId});
   if(this.current!==sheet)throw Error('原投稿页已关闭，请先核对创作中心。');
   if(sheet.selecting)return true;
   return this.switchTo(sheet,id);
  }
  if(cmd==='page'){
   if(args.op!=='read'&&ctx.slot<0)throw Error('当前成片还没有对应的稿件。');
   if(['audit','submit','receipt'].includes(args.op)){
    const scope=args.scope,owned=[...sheet.files.keys()];
    if(!Array.isArray(scope)||scope.length!==owned.length||!scope.length||
       !owned.every((v,i)=>scope[i]===v)||sheet.selecting||args.meta?.autoPublish!==true)
     return {phase:'held',reason:'本页有其他稿件或清单不完整，未自动投稿'};
    if(args.op==='receipt'&&!sheet.sealed)return {phase:'held',reason:'尚未提交本页'};
    if(sheet.sealed&&args.op!=='receipt')throw Error('本页已经尝试提交，请先核对创作中心。');
    if(args.op==='audit'){
     if(ctx.slot===0){
      sheet.auditId=randomUUID();sheet.audited=new Set();
     }
     if(!sheet.audited||ctx.slot!==sheet.audited.size)return {phase:'held',reason:'逐稿核对顺序有变化'};
     const status=await this.transport('page',{...args,...ctx,auditId:sheet.auditId});
     if(status?.phase==='verified'&&this.current===sheet)sheet.audited.add(id);
     else sheet.audited.clear();
     return status;
    }
    if(args.op==='submit'){
     if(ctx.slot!==owned.length-1||!owned.every(key=>sheet.audited?.has(key)))return {phase:'held',reason:'仍有稿件未经核对'};
     sheet.sealed=true;
     const reply=submissionReply(await this.transport('page',{...args,...ctx,auditId:sheet.auditId}));
     if(reply?.phase==='held'){sheet.sealed=false;sheet.audited.clear()}
     return reply;
    }
   }else if(sheet.sealed&&args.op!=='read')throw Error('本页已提交或结果待确认，已停止操作。');
   return this.transport('page',{...args,...ctx});
  }
  if(cmd!=='choose')throw Error('不支持的投稿操作');
  if(sheet.selecting||sheet.sealed||ctx.slot>=0)throw Error('此文件已在处理中，请核对原投稿页。');
  const item={filename:path.win32.basename(args.file),title:sheet.owners.get(id)};
  sheet.audited?.clear();
  sheet.selecting=true;
  // Once a native selection may have occurred, reserve this slot even if
  // the native callback times out. Only an explicit preflight failure frees it.
  sheet.files.set(id,item);
  try{
   const answer=await this.transport('choose',{...args,...ctx,...item});
   if(answer?.attempted===false)sheet.files.delete(id);
   return answer;
  }finally{sheet.selecting=false}
 }
}
module.exports={SubmissionPage};
