'use strict';
// Optional Edge adapter for the original .cmd entry point. The Windows app
// uses its own WebView2 windows with the same form driver.
const fs=require('node:fs'),path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const uploadURL='https://member.bilibili.com/platform/upload/video/frame';
const areaInput='.bcc-upload-wrapper:has(> .upload-area) > input[type="file"][accept*=".mp4" i]';
const singleInput='input[name="buploader"][type="file"][accept*=".mp4" i]';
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
  this.context=null;this.tabs=new Map();this.chosen=new WeakMap();this.changed=new WeakSet();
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
  if(this.changed.has(p))return {result:{phase:'changed'}};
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
   if(!result&&args.op==='submit')return {result:{phase:'unknown'}};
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
    p.on('framenavigated',frame=>{
     if(frame===p.mainFrame()&&this.chosen.has(p))this.changed.add(p);
    });
    p.on('close',()=>{if(this.tabs.get(id)===p)this.tabs.delete(id);this.onClose(id)});
    try{await p.goto(uploadURL,{waitUntil:'domcontentloaded',timeout:45000})}
    catch{throw Error('创作中心加载失败，请检查网络和独立 Edge 窗口')}
   }
   await p.bringToFront();return true;
  }
  if(command==='page'){
   if(args.op==='coverLocal')return this.cover(p,args);
   return (await this.locate(p,args)).result;
  }
  if(command==='focus'){
   if(!p||p.isClosed())throw Error('原投稿窗口已关闭，请先核对，避免重复上传');
   await p.bringToFront();return true;
  }
  if(command==='choose'){
   let el;
   const sent=this.chosen.get(p)||new Set();
   const extra=sent.size>0,nonce=randomBytes(16).toString('hex');
   if(!args.clipId||sent.has(args.clipId))throw Error('请先核对原投稿页，避免重复选择成片');
   if(args.sheet?.length!==sent.size)return {attempted:false,reason:'稿件数量发生变化，请先核对当前页'};
   try{
    const {frame,result}=await this.locate(p,{op:extra?'pinAdd':'read',clipId:args.clipId,sheet:args.sheet,slot:-1,
     nonce,filename:path.win32.basename(typeof args.file==='string'?args.file:args.file.name),title:args.title});
    if(result.phase!=='ready'||!trusted(p.url())||!trusted(frame.url())||
       (extra?result.entry!=='add':result.entry&&result.entry!=='area'))
     return {attempted:false,reason:extra?'未确认「添加视频」入口，请先处理并关闭本页，再继续队列':'选择文件前投稿页不再可用'};
    const selector=extra?'input[type=file][data-iidx-next="'+nonce+'"]':result.entry==='area'?areaInput:singleInput;
    const loc=frame.locator(selector);
    if(await loc.count()!==1)return {attempted:false,reason:'上传入口不唯一'};
    el=await loc.elementHandle({timeout:3000});
    if(!el||!await el.evaluate(n=>n.isConnected&&!n.disabled&&!n.files.length)||!trusted(p.url())||
       !trusted(frame.url())||this.changed.has(p))return {attempted:false,reason:'未找到有效的上传入口'};
   }catch{return {attempted:false,reason:'选择文件前检查上传入口失败'}}
   sent.add(args.clipId);this.chosen.set(p,sent);
   try{await el.setInputFiles(args.file,{timeout:60000})}
   catch{throw Error('选择成片时发生异常，请检查原投稿页')}
   finally{if(extra)await el.evaluate(n=>n.removeAttribute('data-iidx-next')).catch(()=>{})}
   return {attempted:true};
  }
  throw Error('不支持此操作');
 }
 async cover(p,{picture,...args}){
  const miss=reason=>({phase:'uploaded',acted:false,reason});
  if(!p||p.isClosed()||this.changed.has(p)||!this.chosen.get(p)?.has(args.clipId)||
     args.meta?.autoPublish!==true||args.meta.cover!=='local'||!picture)return miss('当前投稿页无法选择本地封面');
  const {file,folder,digest}=picture;
  const mimeType={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[path.extname(file).toLowerCase()];
  if(!mimeType||!fs.lstatSync(file).isFile()||path.dirname(fs.realpathSync(file))!==folder)
   return miss('封面路径已改变');
  const nonce=randomBytes(16).toString('hex');
  const {frame,result}=await this.locate(p,{...args,op:'pinCover',nonce});
  if(result?.phase!=='uploaded'||!result.acted||!trusted(p.url())||!trusted(frame.url()))return miss('无法确认封面上传入口');
  const loc=frame.locator('input[type=file][data-iidx-cover="'+nonce+'"]');
  if(await loc.count()!==1)return miss('封面上传入口不唯一');
  const el=await loc.elementHandle({timeout:3000});
  if(!el||!await el.evaluate(n=>n.isConnected&&!n.disabled&&!n.files.length)||
     this.changed.has(p)||!trusted(p.url())||!trusted(frame.url()))return miss('封面入口发生变化');
  const buffer=await fs.promises.readFile(file);
  if(!buffer.length||createHash('sha256').update(buffer).digest('hex')!==digest||
     !fs.lstatSync(file).isFile()||path.dirname(fs.realpathSync(file))!==folder)
   return miss('选中的封面已被替换');
  try{await el.setInputFiles(file,{timeout:30000})}
  finally{await el.evaluate(n=>n.removeAttribute('data-iidx-cover')).catch(()=>{})}
  return {phase:'uploaded',acted:true};
 }
}
module.exports={BiliWindow,trusted,uploadURL};
