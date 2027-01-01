'use strict';
// Run on a Windows x64 development machine with the cached WebView2 SDK.
// No website can be loaded. No real file, account or release is used.
const cp=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const {once}=require('node:events'),assert=require('node:assert/strict');
const {createInterface}=require('node:readline');
const {PNG}=require('pngjs');
const {DeliveryQueue,meta,phase}=require('../../bili.cjs');
const {SubmissionPage}=require('../../bili-session.cjs');
const project=path.resolve(__dirname,'../..');
function build(){
 const parent=path.join(project,'.verify','publish34');fs.mkdirSync(parent,{recursive:true});
 const stage=fs.mkdtempSync(path.join(parent,'native-'));
 const sdk=path.join(project,'desktop/packages/webview2');
 const libs=['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll'];
 for(const file of libs)fs.copyFileSync(path.join(sdk,'lib/net462',file),path.join(stage,file));
 fs.copyFileSync(path.join(sdk,'runtimes/win-x64/native/WebView2Loader.dll'),path.join(stage,'WebView2Loader.dll'));
 fs.copyFileSync(path.join(project,'bili-page.js'),path.join(stage,'bili-page.js'));
 fs.copyFileSync(path.join(__dirname,'creator34.html'),path.join(stage,'creator34.html'));
 const compiler=path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
 cp.execFileSync(compiler,['/nologo','/target:exe','/platform:x64','/codepage:65001','/optimize+','/define:IIDX_FIXTURE',
  '/reference:System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll,System.Security.dll',
  ...libs.map(f=>'/reference:'+path.join(stage,f)),'/out:'+path.join(stage,'IsolatedPublisher.exe'),
  ...['desktop/Program.cs','desktop/RuntimeInstaller.cs','desktop/Publisher.cs','desktop/Recycle.cs','test/bili/Native34.cs'].map(f=>path.resolve(project,f))],
  {cwd:project,windowsHide:true,stdio:'inherit'});
 return stage;
}
function releaseFixture(stage,data){
 const parent=fs.realpathSync(path.join(project,'.verify','publish34'));
 const own=fs.realpathSync(stage);
 assert.ok(path.dirname(own)===parent&&/^native-[\w-]{6}$/.test(path.basename(own)));
 const fixture=fs.realpathSync(data);
 assert.ok(path.dirname(fixture)===own&&/^fixture-[a-f0-9]{8}$/.test(path.basename(fixture)));
 assert.ok(!fs.lstatSync(data).isSymbolicLink());
 fs.rmSync(fixture,{recursive:true,force:true,maxRetries:12,retryDelay:240});
 for(const f of ['IsolatedPublisher.exe','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll',
   'WebView2Loader.dll','bili-page.js','creator34.html'])fs.unlinkSync(path.join(own,f));
}
async function exercise(root,call,scenario){
 const dir=path.join(root,'clips');fs.mkdirSync(dir,{recursive:true});
 const folder=path.join(root,'验收图片');fs.mkdirSync(folder,{recursive:true});
 const rows=[0,1].map(i=>{
  const name='第'+(i+1)+'条';
  const out=path.join(dir,name+'.mp4');
  fs.writeFileSync(out,'local fixture only');
  const p=new PNG({width:16,height:9});p.data.fill(i+60);
  fs.writeFileSync(path.join(folder,name+'.png'),PNG.sync.write(p));
  return {id:'r'+i,key:'song-'+i,title:name,level:11,chart:'DPA',lamp:i+1,out,posting:{}};
 });
 let windows=0;
 const session=new SubmissionPage((cmd,args)=>{
  if(cmd==='open'){++windows;args={...args,scenario}}
  return call(cmd,args);
 },()=>{});
 const events=[];
 const q=new DeliveryQueue({state:{rows},root,meta,save:()=>{},log:m=>events.push(m),host:(cmd,args)=>session.call(cmd,args),
  timing:{readyMs:12000,formMs:1800,stepMs:900,startMs:1800,maxMs:5000,pollMs:50,settle:120,coverMs:1800,receiptMs:450}});
 const local=scenario==='local'||scenario==='detached';
 const publish={autoPublish:scenario!=='manual',cover:local?'local':'recommend',folder,
  join:scenario!=='manual',group:'我的 AAA',quiet:true,tags:['IIDX','自定义']};
 await q.dispatch(rows,{publish});
 const expected={manual:['ready','ready'],local:['submitted','submitted'],detached:['submitted','submitted'],recommend:['submitted','submitted'],
  review:['review','review'],unknown:['unconfirmed','unconfirmed']}[scenario];
 assert.deepEqual(rows.map(phase),expected,scenario+' '+events.join(' '));
 if(scenario==='manual'){
  await q.focus(rows[0]);await q.verify(rows[0]);await q.focus(rows[1]);await q.verify(rows[1]);
  assert.deepEqual(rows.map(phase),expected);
 }
 const view=await call('inspect',{});
 assert.equal(windows,1);assert.equal(view.forbidden,0);assert.equal(view.rows.length,2);
 assert.equal(view.submits,['manual','review'].includes(scenario)?0:1);
 for(const [i,r] of view.rows.entries()){
  assert.equal(r.trusted,true);assert.equal(r.title,meta(rows[i]).title);
  assert.deepEqual(r.tags,['IIDX','自定义']);
  assert.equal(r.declaration,scenario==='review'&&i===1?'':'内容无需标注');
  assert.equal(r.group,scenario==='manual'?'':'我的 AAA');
  assert.equal(r.quiet,scenario!=='manual');
  if(local)assert.equal(r.trustedPicture,true);
  if(scenario==='manual')assert.equal(r.cover,'');
  if(scenario==='recommend')assert.equal(r.cover,'recommend');
 }
 if(local)assert.equal(new Set(view.rows.map(r=>r.cover)).size,2);
 await call('end',{});
 return {scenario,windows,states:rows.map(phase),submits:view.submits,forbidden:view.forbidden};
}
async function run(){
 const stage=build();
 const proc=cp.spawn(path.join(stage,'IsolatedPublisher.exe'),['--self-test'],{cwd:stage,windowsHide:true,
  env:{...process.env,IIDX_HOME:stage},stdio:['pipe','pipe','inherit']});
 const closed=once(proc,'exit');
 const timer=setTimeout(()=>proc.kill(),90000);
 const source=createInterface({input:proc.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
 let finished;
 const call=async(command,args)=>{
  if(command)proc.stdin.write(JSON.stringify({command,args})+'\n');
  const line=await source.next();assert.ok(!line.done,'离线 WebView2 进程未响应');
  const obj=JSON.parse(line.value.replace(/^\ufeff/,''));
  if(obj.error)throw Error(obj.error);
  return obj.value;
 };
 try{
  const {data,host}=await call();
  assert.equal(host,'member.iidx.invalid');assert.equal(path.dirname(data),stage);
  const results=[];
  for(const scenario of ['manual','recommend','local','detached','review','unknown']){
   const check=await exercise(data,call,scenario);results.push(check);console.log(check);
  }
  fs.writeFileSync(path.join(stage,'result.json'),JSON.stringify({host,results},null,2));
  finished=data;
  console.log('通过',stage);
 }finally{
  proc.stdin.end();
  const [code]=await closed;clearTimeout(timer);
  assert.equal(code,0);
  if(finished)releaseFixture(stage,finished);
 }
}
run().catch(e=>{console.error(e);process.exitCode=1});
