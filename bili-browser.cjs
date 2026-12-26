'use strict';
// Optional Edge adapter for the original .cmd entry point. The Windows app
// uses its own WebView2 windows with the same form driver.
const fs=require('node:fs'),path=require('node:path');
const uploadURL='https://member.bilibili.com/platform/upload/video/frame';
const inputCSS='input[name="buploader"][type="file"][accept*=".mp4" i]';
const driver=fs.readFileSync(path.join(__dirname,'bili-page.js'),'utf8');
function trusted(url){
 try{
  const u=new URL(url);
  return u.origin==='https://member.bilibili.com'&&/^\/platform\/upload\/video(?:\/frame)?\/?$/.test(u.pathname);
 }catch{return false}
}
class BiliWindow{
 constructor({profile=path.join(__dirname,'bili-profile'),open,onClose=()=>{}}={}){
  this.profile=profile;
  this.open=open||(()=>require('playwright-core').chromium.launchPersistentContext(this.profile,{channel:'msedge',headless:false,viewport:null,acceptDownloads:false}));
  this.context=null;this.tabs=new Map();this.chosen=new WeakSet();
  this.onClose=onClose;this.returning=new WeakSet();
 }
 async connect(){
  if(!this.context){
   let b;
   try{b=await this.open()}catch{throw Error('启动 Edge 失败，请检查独立投稿窗口是否已被另一份助手占用')}
   this.context=b;
   b.on('close',()=>{if(this.context===b){this.context=null;this.tabs.clear()}});
  }
  return this.context;
 }
 async locate(p,args){
  if(!p||p.isClosed())return {result:{phase:'closed'}};
  if(p.url()==='about:blank')return {result:{phase:'loading'}};
  if(/^https:\/\/passport\.bilibili\.com\//.test(p.url())){
   if(!this.chosen.has(p))this.returning.add(p);
   return {result:{phase:'login'}};
  }
  if(!this.chosen.has(p)&&this.returning.has(p)&&/^https:\/\/member\.bilibili\.com\/(?:platform(?:\/(?:home|index))?)?\/?(?:[?#].*)?$/.test(p.url())){
   this.returning.delete(p);
   await p.goto(uploadURL,{waitUntil:'domcontentloaded',timeout:30000});
   return {result:{phase:'loading'}};
  }
  if(!trusted(p.url()))return {result:{phase:'outside'}};
  for(const frame of p.frames()){
   if(!trusted(frame.url()))continue;
   const result=await frame.evaluate(driver+'('+JSON.stringify(args)+')').catch(()=>null);
   if(result&&result.phase!=='loading')return {frame,result};
  }
  return {result:{phase:'loading'}};
 }
 async call(command,args){
  const id=args.id;
  let p=this.tabs.get(id);
  if(command==='open'){
   if(!p||p.isClosed()){
    const b=await this.connect();
    p=b.pages().find(t=>t.url()==='about:blank'&&![...this.tabs.values()].includes(t))||await b.newPage();
    this.tabs.set(id,p);
    p.on('close',()=>{if(this.tabs.get(id)===p)this.tabs.delete(id);this.onClose(id)});
    try{await p.goto(uploadURL,{waitUntil:'domcontentloaded',timeout:45000})}
    catch{throw Error('创作中心加载失败，请检查网络和独立 Edge 窗口')}
   }
   await p.bringToFront();return true;
  }
  if(command==='page')return (await this.locate(p,args)).result;
  if(command==='focus'){
   if(!p||p.isClosed())throw Error('原投稿窗口已关闭，请先核对，避免重复上传');
   await p.bringToFront();return true;
  }
  if(command==='choose'){
   const {frame,result}=await this.locate(p,{op:'read'});
   if(result.phase!=='ready'||!trusted(p.url())||!trusted(frame.url())||this.chosen.has(p))throw Error('投稿页不再可用');
   const el=await frame.locator(inputCSS).elementHandle({timeout:3000});
   this.chosen.add(p);
   try{await el.setInputFiles(args.file,{timeout:60000})}
   catch{throw Error('选择成片时发生异常，请检查原投稿页')}
   return true;
  }
  throw Error('不支持此操作');
 }
}
module.exports={BiliWindow,trusted,uploadURL};
