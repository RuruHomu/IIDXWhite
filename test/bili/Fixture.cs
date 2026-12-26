// Compiled only for the offline integration harness. No external page can load.
using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Linq;
using Microsoft.Web.WebView2.Core;

namespace IIDX {
 sealed partial class Publisher {
  void InstallMock(CoreWebView2 w,CoreWebView2Environment env){
   if(new Uri(Upload).Host!="member.iidx.invalid")throw new Exception("Fixture requires .invalid");
   string html=File.ReadAllText(Path.Combine(App.Base,"mock.html"),App.Utf8);
   bool login=Text.StartsWith("B 站");
   string setup="<script>window.fixture="+App.Serialize(new{delay=1650})+"</script>";
   html=html.Replace("<script>",setup+"<script>");
   w.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
   w.WebResourceRequested+=(o,e)=>{
    string content=null;
    if(e.Request.Uri==Upload){
     content=login?"<script>location.replace('https://passport.iidx.invalid/login')</script>":html;
     login=false;
    }else if(e.Request.Uri=="https://passport.iidx.invalid/login")content="<p>扫码登录</p>";
    else if(e.Request.Uri=="https://member.iidx.invalid/")content="<p>创作中心</p>";
    if(content!=null)e.Response=env.CreateWebResourceResponse(new MemoryStream(App.Utf8.GetBytes(content)),200,"OK","Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
    else e.Response=env.CreateWebResourceResponse(new MemoryStream(),403,"Forbidden","Content-Type: text/plain");
   };
  }
  public Task<string> Probe(string expression){return view.CoreWebView2.ExecuteScriptAsync(expression);}
  public void TestClose(){chosen=false;Close();}
 }
 sealed partial class Studio {
  string labKey;
  void PrepareFixture(){
   labKey=Environment.GetEnvironmentVariable("IIDX_FIXTURE_OBS");
   Environment.SetEnvironmentVariable("IIDX_FIXTURE_OBS",null);
   var dir=Path.Combine(App.Data,"clips");
   Directory.CreateDirectory(dir);
   string file=Path.Combine(dir,"12 级测试.mp4"),old=Path.Combine(dir,"旧片.mp4");
   File.WriteAllBytes(file,new byte[]{1,3,5});File.WriteAllBytes(old,new byte[]{2,4,6});
   var rows=new[]{
    new{id="old",title="Old",chart="SPA",level=12,lamp=1,key="x1",score="1823",bp="44",date="2026-12-26",at=120,d=137,start=1,end=136,@out=old},
    new{id="two",title="12 级测试",chart="SPH",level=12,lamp=2,key="x2",score="2450",bp="12",date="2026-12-26",at=120,d=137,start=1,end=136,@out=file}
   };
   File.WriteAllText(Path.Combine(App.Data,"practice.json"),App.Serialize(new{history=new objectEmpty(),done=new objectEmpty(),rows=rows,pending=new object[0]}),App.Utf8);
  }
  class objectEmpty{}
  async Task WaitUntil(string expression,int seconds){
   for(int i=0;i<seconds*5;i++){
    if(await ui.CoreWebView2.ExecuteScriptAsync("!!("+expression+")")=="true")return;
    await Task.Delay(200);
   }
   string details=await ui.CoreWebView2.ExecuteScriptAsync("JSON.stringify({msg:document.getElementById('err').innerText,auth:latest?.delivery,busy:latest?.busy,last:latest?.logs.slice(-6)})");
   throw new Exception("Timeout "+expression+" "+details);
  }
  async Task Snap(string name){
   using(var file=File.Create(Path.Combine(App.Data,name+".png")))await ui.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
  }
  async Task CheckPost(Publisher p,string group){
   string test="window.selections===1&&window.forbidden===0&&window.editBeforeSuccess===0&&document.querySelector('#watermark').checked&&document.querySelector('.season-enter-text-name')?.innerText==='"+group+"'&&document.querySelector('.video-season-checkbox-item input').checked&&document.querySelectorAll('.label-item-v2-content').length===5&&document.querySelector('.select-item-cont')?.innerText==='游戏'";
   if(await p.Probe(test)!="true")throw new Exception("稿件控件核对失败 "+group);
  }
  async void RunFixture(){
   try{
    var w=ui.CoreWebView2;
    await WaitUntil("latest?.desktop&&!latest.noUpload&&catalog.length===12154&&latest.rows.length===2",20);
    if(await w.ExecuteScriptAsync("$('auto').checked")!="false")throw new Exception("auto must be off");
    await Snap("首页");
    await w.ExecuteScriptAsync("$('login').click()");
    await WaitUntil("latest.delivery.auth==='login'",18);
    await pages["login"].Probe("location.replace('https://member.iidx.invalid/')");
    await WaitUntil("latest.delivery.auth==='ready'",14);
    pages["login"].TestClose();
    if(String.IsNullOrEmpty(labKey)){
     await w.ExecuteScriptAsync("$('files').value="+App.Serialize(Path.Combine(App.Base,"fixture.mp4"))+";$('auto').click();$('scan').click()");
    }else{
     await WaitUntil("latest.obsPort===44656",5);
     await w.ExecuteScriptAsync("$('nav').children[1].click();$('pw').value="+App.Serialize(labKey)+";$('exe').value='IIDXReplay.exe';$('auto').click();$('begin').click()");
     labKey=null;
     await WaitUntil("latest.owner&&latest.uploadOnExit&&$('pw').value===''",18);
     await WaitUntil("latest.recording?.seen",28);
     await Snap("开练录制");
     await WaitUntil("latest.recording?.remaining!=null",208);
     await Snap("进程退出");
     await WaitUntil("!latest.owner&&latest.lastRecording?.exported===1",128);
    }
    await WaitUntil("latest.rows.some(r=>r.phase==='ready')&&!latest.busy",160);
    string id=App.Decode(await w.ExecuteScriptAsync("({id:latest.rows.find(r=>r.phase==='ready').id})"))["id"].ToString();
    if(pages.Count!=1||await w.ExecuteScriptAsync("latest.rows.filter(r=>!r.phase).length")!="2")throw new Exception("旧片被误加入上传队列");
    await CheckPost(pages[id],"IIDX-11");
    await w.ExecuteScriptAsync("api('upload',{id:'two'})");
    await WaitUntil("latest.rows.find(r=>r.id==='two').phase==='ready'&&!latest.busy",30);
    if(pages.Count!=2)throw new Exception("每个视频应独立开窗");
    await CheckPost(pages["two"],"IIDX-12");
    await Snap("上传验收");
    await w.ExecuteScriptAsync("api('verify',{id:'two'})");
    await Task.Delay(1000);
    await CheckPost(pages["two"],"IIDX-12");
    foreach(var page in pages.Values.ToList())page.TestClose();
    await w.ExecuteScriptAsync("api('forget',{confirm:true})");
    await WaitUntil("latest.delivery.auth==='unknown'&&!latest.busy",16);
    File.WriteAllText(Path.Combine(App.Data,"fixture-passed.json"),
      await w.ExecuteScriptAsync("({host:'member.iidx.invalid',account:'simulated',recording:latest.lastRecording,rows:latest.rows.map(r=>({title:r.meta.title,group:r.meta.group,phase:r.phase})),logs:latest.logs})"),App.Utf8);
    closing=App.Closing=true;Close();
   }catch(Exception e){Error(e.ToString());}
  }
 }
}
