'use strict';
// A synthetic form and a console-only C# entry point. No UI, account,
// browser, network, upload, file selection or patching of user data.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {fillAndVerify}=require('../../bili-form.cjs');
const desktop=path.resolve(__dirname,'../../desktop');
const publisher=fs.readFileSync(path.join(desktop,'Publisher.cs'),'utf8');

test('只有最后一次只读回查会提示核对具体字段，填写和只读路径一致',async()=>{
 for(const write of [false,true]){
  const calls=[];
  const missing=await fillAndVerify(async(op,extra)=>{
   calls.push([op,extra?.finalReview]);
   assert.equal(op,'read');
   return {phase:'uploaded',form:true,flags:{title:true,category:true,tags:true,desc:true,group:true,quiet:true,declaration:false}};
  },{tags:[]},{write,settle:0});
  assert.deepEqual(missing,['创作声明「内容无需标注」']);
  assert.equal(calls.at(-1)[1],true);
  assert.ok(calls.length>=2&&calls.slice(0,-1).every(c=>c[1]!==true));
 }
 assert.match(publisher,/PostingBanner\.Form\(flags,op=="read"&&App\.Yes\(args,"finalReview"\)/);
 assert.doesNotMatch(publisher,/尚有投稿信息待核对/);
});

const csc=path.join(process.env.SystemRoot||'C:\\Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const sdk=path.join(desktop,'packages/webview2/lib/net462');
const usable=process.platform==='win32'&&fs.existsSync(csc)&&fs.existsSync(path.join(sdk,'Microsoft.Web.WebView2.Core.dll'));
test('桌面投稿提示区分临时读取和最终缺失项，兼顾窄窗口及自动投稿模式',{skip:usable?false:'需要 Windows .NET 及已缓存的 WebView2 编译依赖'},()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iidx-banner-'));
 const source=path.join(dir,'BannerCases.cs'),runner=path.join(dir,'BannerCases.exe');
 const execute=(exe,args)=>{
  const r=spawnSync(exe,args,{windowsHide:true,timeout:25000,encoding:'utf8'});
  assert.ifError(r.error);assert.equal(r.status,0,r.stdout+'\n'+r.stderr);
  return r.stdout;
 };
 try{
  fs.writeFileSync(source,fixture);
  execute(csc,['/nologo','/platform:x64','/codepage:65001','/target:exe','/main:IIDX.BannerCases','/out:'+runner,
   '/reference:System.Drawing.dll,System.Windows.Forms.dll,System.Web.Extensions.dll,System.Security.dll',
   ...['Core','WinForms'].map(n=>'/reference:'+path.join(sdk,'Microsoft.Web.WebView2.'+n+'.dll')),
   ...['Program','Bridge','Recycle','Publisher','RuntimeInstaller','Studio','Smoke'].map(n=>path.join(desktop,n+'.cs')),source]);
  assert.match(execute(runner,[]),/PASS 512/);
 }finally{
  for(const f of [source,runner])if(fs.existsSync(f))fs.unlinkSync(f);
  fs.rmdirSync(dir);
 }
});

const fixture=String.raw`using System;
using System.Collections.Generic;
using System.Drawing;
namespace IIDX {
 static class BannerCases {
  static void Check(bool ok,string name){if(!ok)throw new Exception(name);}
  static void CheckLayout(HashSet<string> messages){
   using(var font=new Font("Microsoft YaHei UI",10))
   foreach(int dpi in new[]{96,144,192}){
    using(var image=new Bitmap(8,8)){
     image.SetResolution(dpi,dpi);
     using(var g=Graphics.FromImage(image)){
      int available=Math.Max(48,(int)Math.Ceiling(font.GetHeight(g))*2+8);
      foreach(string s in messages)
       Check(g.MeasureString(s,font,720).Height<=available,"narrow banner at "+dpi+" dpi");
     }
    }
   }
  }
  static int Main(){
   try{
    string[] keys={"declaration","title","desc","category","tags","group","quiet"};
    string[] labels={"创作声明「内容无需标注」","标题","简介","游戏分区","标签","合集","推送设置"};
    int total=0;var messages=new HashSet<string>();
    for(int mask=0;mask<128;mask++){
     var flags=new Dictionary<string,object>();
     var names=new List<string>();
     for(int i=0;i<keys.Length;i++){
      flags[keys[i]]=(mask&(1<<i))==0;
      if(!(bool)flags[keys[i]])names.Add(labels[i]);
     }
     foreach(bool automatic in new[]{false,true}){
      string during=PostingBanner.Form(flags,false,automatic,2);
      Check(during.Contains("正在核对")&&!during.Contains("只读复核")&&!during.Contains("已核对"),"intermediate");
      string final=PostingBanner.Form(flags,true,automatic,2);
      messages.Add(during);messages.Add(final);
      if(names.Count==0){
       Check(final.Contains("已核对")&&final.Contains("2 条")&&!final.Contains("只读复核"),"complete");
       Check(final.Contains("手动发布")!=automatic,"approval");
      }else{
       Check(final.Contains("已上传")&&final.Contains("未确认")&&final.Contains("只读复核"),"pending");
       Check(!final.Contains("重传")&&!final.Contains("发布")&&final.Length<=49,"brief");
       Check(final.Contains(names[0]),"first missing");
       if(names.Count>1)Check(final.Contains(names[1]),"second missing");
       if(names.Count>2)Check(final.Contains(names.Count+" 项"),"other missing");
      }
      total+=2;
     }
    }
    Check(PostingBanner.Form(null,true,false,1).Contains("投稿表单"),"empty form");
    CheckLayout(messages);
    Console.WriteLine("PASS "+total);return 0;
   }catch(Exception ex){Console.Error.WriteLine(ex);return 1;}
  }
 }
}`;
