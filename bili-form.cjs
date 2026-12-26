'use strict';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const labels={title:'标题',category:'游戏分区',desc:'简介',tags:'五个标签',group:'合集',quiet:'此稿件不生成更新推送'};
async function waitUntil(fn,timeout,interval=200){
 const end=Date.now()+timeout;
 do{
  const v=await fn();
  if(v)return v;
  if(Date.now()>=end)return null;
  await sleep(interval);
 }while(true);
}
function ensure(v,message){if(!v)throw Error(message)}
const errors={
 login:'请在助手的 B 站窗口扫码登录，再继续队列',
 closed:'投稿窗口已关闭',outside:'投稿页已跳转，请核对登录状态',
 failed:'B 站提示上传失败，请核对原投稿页',ambiguous:'检测到多个上传任务或文件入口',
 occupied:'投稿页已有内容，请先核对原稿',unavailable:'投稿页未加载完成，请检查网络'
};
async function ready(read,ms=35000){
 const v=await waitUntil(async()=>{
  const s=await read();
  return s.phase!=='loading'&&s;
 },ms,350);
 return v||{phase:'unavailable'};
}
async function confirmed(read,progress,{maxMs=3*3600000,pollMs=1350,startMs=90000}={}){
 let lastStatus=Date.now();
 let previous;
 const result=await waitUntil(async()=>{
  const v=await read();
  if(v.phase==='uploaded')return v;
  if(v.phase==='sending')lastStatus=Date.now();
  else if(Date.now()-lastStatus>startMs)throw Error('未读到 B 站上传任务，可能是稿件页面有变化');
  if(errors[v.phase]&&v.phase!=='occupied')throw Error(errors[v.phase]);
  if(v.percent!=null&&v.percent!==previous){previous=v.percent;progress(v.percent)}
  return null;
 },maxMs,pollMs);
 ensure(result,'等待 B 站上传完成超时');
}
async function fillAndVerify(action,meta,{write=true,stepMs=4000,settle=580,pollMs=160,formMs=25000}={}){
 const read=async()=>{
  const v=await action('read');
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
 if(write){
  if(!(await read()).flags.title)await apply('title',s=>s.flags.title);
  let s=await read();
  if(!s.flags.category){
   if(s.categoryChoice||await apply('openCategory',v=>v.categoryChoice))await apply('category',v=>v.flags.category);
  }
  s=await read();
  if(!s.flags.desc)await apply('desc',v=>v.flags.desc);
  if(s.flags.category)for(const tag of meta.tags){
   if(!(await read()).missing?.includes(tag))continue;
   if(!await apply('tag',v=>!v.missing?.includes(tag),{tag}))break;
  }
  s=await read();
  if(meta.group&&!s.flags.group&&s.canOpenGroup){
   if(s.groupChoice||await apply('openGroup',v=>v.groupChoice))await apply('group',v=>v.flags.group);
  }
  s=await read();
  if(s.flags.group&&!s.flags.quiet){
   if(s.canSetQuiet||meta.group&&await wait(v=>v.canSetQuiet))await apply('quiet',v=>v.flags.quiet);
  }
  await sleep(settle);
 }
 const {flags}=await read();
 if(!flags)return ['投稿表单'];
 return Object.keys(labels).filter(k=>!flags[k]).map(k=>k==='group'&&meta.group?'合集 '+meta.group:labels[k]);
}
async function deliver(host,r,meta,file,emit,progress,timing={}){
 const id=r.id;
 const action=(op,extra={})=>host('page',{id,op,meta,...extra});
 await host('open',{id,title:meta.title});
 const start=await ready(()=>action('read'),timing.readyMs);
 if(start.phase==='login')return {login:true};
 ensure(start.phase==='ready',errors[start.phase]||'该页已有上传任务，已停止选文件');
 // Persist the uncertain boundary before the native file selection. Never
 // retry this call automatically, including after a timeout or process exit.
 emit('sending');
 await host('choose',{id,file});
 await confirmed(()=>action('read'),progress,timing);
 emit('checking');
 return {missing:await fillAndVerify(action,meta,timing)};
}
module.exports={sleep,ready,confirmed,fillAndVerify,deliver,errors};
