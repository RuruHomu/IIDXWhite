// Compiled only for the offline integration harness. No external page can load.
using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Linq;
using System.Collections.Generic;
using Microsoft.Web.WebView2.Core;

namespace IIDX {
 sealed partial class Publisher {
  internal static string FixtureMode;
  void InstallMock(CoreWebView2 w,CoreWebView2Environment env){
   if(new Uri(Upload).Host!="member.iidx.invalid")throw new Exception("Fixture requires .invalid");
   string html=File.ReadAllText(Path.Combine(App.Base,"mock.html"),App.Utf8);
   bool probe=Text.Contains("Holic"),late=new[]{"late","close","pause"}.Contains(FixtureMode);
   bool login=Text.StartsWith("B 站")||late&&Text.Contains("Flash Back");
   var spec=new{delay=FixtureMode=="after"||FixtureMode=="late"?3500:1650,fileOnly=FixtureMode=="secondary"||probe&&(FixtureMode=="fail"||FixtureMode=="stall"),
    hold=probe&&FixtureMode=="stall",
    noStatus=probe&&FixtureMode=="silent",fail=probe&&FixtureMode=="fail",
    disabledAfterReady=probe&&FixtureMode=="blocked",missing=probe&&FixtureMode=="review",
    replaceInput=probe&&FixtureMode=="secondary"};
   string setup="<script>window.fixture="+App.Serialize(spec)+"</script>";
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
  public string TestBanner {get{return banner.Text;}}
  public void TestClose(){chosen=false;Close();}
 }
 sealed partial class Studio {
  string labKey;
  string scenario;
  bool QueueOnly {get{return new[]{"recovery","one","secondary","silent","fail","blocked","review","after","stall"}.Contains(scenario);}}
  void PrepareFixture(){
   labKey=Environment.GetEnvironmentVariable("IIDX_FIXTURE_OBS");
   Environment.SetEnvironmentVariable("IIDX_FIXTURE_OBS",null);
   scenario=Publisher.FixtureMode=Environment.GetEnvironmentVariable("IIDX_FIXTURE_SCENARIO")??"";
   Environment.SetEnvironmentVariable("IIDX_FIXTURE_SCENARIO",null);
   var dir=Path.Combine(App.Data,"clips");
   Directory.CreateDirectory(dir);
   if(QueueOnly){
    var cases=new List<object>();
    bool legacy=scenario=="recovery"||scenario=="one";
    int count=legacy?8:2;
    for(int i=0;i<=count;i++){
     var id=i==count?"old":"item"+i;
     string name=i==0?"Holic":i==count?"Old":"本地验收 "+i;
     string mp4=Path.Combine(dir,name+".mp4");
     File.Copy(Path.Combine(App.Home,"synthetic.mp4"),mp4);
     string phase=id=="old"?"":(legacy&&i==0?"uncertain":"queued");
     cases.Add(new{id=id,title=name,chart="SPA",level=11+i%2,lamp=1,key="case"+i,
      score=(1900+i).ToString(),bp="27",date="2026-12-29",at=1,d=2,start=0,end=2,
      @out=mp4,mediaBytes=new FileInfo(mp4).Length,bili=new{phase=phase}});
    }
    File.WriteAllText(Path.Combine(App.Data,"practice.json"),App.Serialize(new{history=new objectEmpty(),done=new objectEmpty(),rows=cases,pending=new object[0]}),App.Utf8);
    return;
   }
   string file=Path.Combine(dir,"12 级测试.mp4"),old=Path.Combine(dir,"旧片.mp4");
   File.WriteAllBytes(file,new byte[]{1,3,5});File.WriteAllBytes(old,new byte[]{2,4,6});
   bool withOld=new[]{"late","close","pause","off"}.Contains(scenario);
   var rows=new[]{
    new{id="old",title="Old",chart="SPA",level=12,lamp=1,key="x1",score="1823",bp="44",date="2026-12-26",at=120,d=137,start=1,end=136,@out=old,bili=new{phase=withOld?"uncertain":""}},
    new{id="two",title="12 级测试",chart="SPH",level=12,lamp=2,key="x2",score="2450",bp="12",date="2026-12-26",at=120,d=137,start=1,end=136,@out=file,bili=new{phase=withOld?"queued":""}}
   };
   File.WriteAllText(Path.Combine(App.Data,"practice.json"),App.Serialize(new{history=new objectEmpty(),done=new objectEmpty(),rows=rows,pending=new object[0]}),App.Utf8);
  }
  class objectEmpty{}
  async Task WaitUntil(string expression,int seconds){
   for(int i=0;i<seconds*5;i++){
    if(await ui.CoreWebView2.ExecuteScriptAsync("!!("+expression+")")=="true")return;
    await Task.Delay(200);
   }
   string details=await ui.CoreWebView2.ExecuteScriptAsync("JSON.stringify({msg:document.getElementById('err')?.innerText,auth:latest?.delivery,busy:latest?.busy,progress:latest?.progress,last:latest?.logs.slice(-6),phases:latest?.rows.map(r=>r.phase),resumeError:window.resumeError})");
   throw new Exception("Timeout "+expression+" "+details);
  }
  async Task Snap(string name){
   using(var file=File.Create(Path.Combine(App.Data,name+".png")))await ui.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
  }
  async Task CheckPost(Publisher p,string group){
   string test="window.selections===1&&window.forbidden===0&&window.editBeforeSuccess===0&&document.querySelector('#watermark').checked&&document.querySelector('.season-enter-text-name')?.innerText==='"+group+"'&&document.querySelector('.video-season-checkbox-item input').checked&&document.querySelectorAll('.label-item-v2-content').length===5&&document.querySelector('.select-item-cont')?.innerText==='游戏'";
   if(await p.Probe(test)!="true")throw new Exception("稿件控件核对失败 "+group);
   var key=pages.Single(kv=>kv.Value==p).Key;
   string meta=await ui.CoreWebView2.ExecuteScriptAsync("latest.rows.find(r=>r.id==="+App.Serialize(key)+").meta");
   string fields=@"(m=>{
    const desc=document.querySelector('.ql-editor');
    const lines=Array.from(desc.children).map(n=>n.innerText.trim()).join('\n');
    const tags=Array.from(document.querySelectorAll('.label-item-v2-content')).map(n=>n.innerText);
    return document.getElementById('title').value===m.title&&
     (lines===m.desc||desc.innerText.trim()===m.desc)&&JSON.stringify(tags)===JSON.stringify(m.tags);
   })("+meta+")";
   if(await p.Probe(fields)!="true")throw new Exception("标题、简介或标签与本地稿件信息不符 "+group);
   if(await p.Probe("window.completed===true&&window.fileEvents.filter(e=>e.type==='change').length===1&&window.fileEvents.some(e=>e.type==='input'&&e.size>0)")!="true")
    throw new Exception("没有唯一的文件选择事件 "+group);
  }
  async Task QueueFixture(){
   var w=ui.CoreWebView2;
   bool legacy=scenario=="recovery"||scenario=="one";
   bool single=scenario=="one";
   bool interrupted=scenario=="silent"||scenario=="fail"||scenario=="stall";
   int count=legacy?8:2;
   await WaitUntil("latest?.desktop&&!latest.noUpload&&latest.rows.length==="+(count+1),25);
   await w.ExecuteScriptAsync("$('nav').children[2].click()");
   await Task.Delay(600);
   if(pages.Count!=0)throw new Exception("启动时曾自动选择旧片");
   if(legacy){
    await WaitUntil("$('queueFilter').offsetWidth>0&&$('queueFilter').innerText==='只看队列'",6);
    await w.ExecuteScriptAsync("$('queueFilter').click()");
    await WaitUntil("$('queueFilter').getAttribute('aria-pressed')==='true'&&$('clearResults').disabled&&$('results').children.length===8&&!$('results').querySelector('[data-id=old]')",6);
    await Task.Delay(300);
    await Snap("只看队列");
    if(!single){
     await w.ExecuteScriptAsync("$('queueFilter').click()");
     await WaitUntil("$('results').children.length===9&&!!$('results').querySelector('[data-id=old]')",6);
    }
   }
   if(single){
    const string one="document.querySelector('[data-resume-one=item4]')";
    await WaitUntil(one+"?.offsetWidth>0&&!"+one+".disabled",6);
    await w.ExecuteScriptAsync(one+".click()");
   }else{
    await WaitUntil("!$('upload').disabled&&$('upload').offsetWidth>0",6);
    await w.ExecuteScriptAsync("$('upload').click()");
   }
   int expected=single?1:legacy?7:interrupted||scenario=="after"?1:scenario=="blocked"||scenario=="review"?0:2;
   string before="";
   if(scenario=="secondary"){
    await WaitUntil("latest.delivery.active==='item0'&&latest.delivery.activePhase==='sending'&&latest.delivery.activeMessage.includes('100%')",20);
    before=pages["item0"].TestBanner;
    if(!before.Contains("100%")||!before.Contains("确认")||before.Contains("已核对"))
      throw new Exception("未确认上传结果时窗口提示异常 "+before);
   }
   if(scenario=="after"){
    await WaitUntil("latest.delivery.activePhase==='sending'&&$('pause').offsetWidth>0&&!$('pause').disabled&&$('pause').innerText==='本条后暂停'",20);
    await w.ExecuteScriptAsync("$('pause').click()");
    await WaitUntil("latest.delivery.paused",6);
   }
   if(scenario=="blocked"||scenario=="review"){
    await WaitUntil("latest.rows.find(r=>r.id==='item0').phase==='"+scenario+"'&&!latest.busy",28);
    if(pages.Count!=1||!pages.ContainsKey("item0"))throw new Exception("未保留待核对页面");
    await WaitUntil("latest.rows.find(r=>r.id==='item1').phase==='queued'",5);
    if(scenario=="review")await WaitUntil("$('upload').disabled&&document.querySelector('[data-resume-one=item1]')?.disabled",6);
    if(scenario=="blocked")await WaitUntil("!$('upload').disabled&&!document.querySelector('[data-resume-one=item0]')?.disabled",6);
   }
   if(interrupted){
    if(scenario=="stall"){
     await WaitUntil("latest.delivery.activePhase==='sending'&&latest.delivery.activeMessage.includes('100%')",20);
     await Snap("等待完成确认");
    }
    await WaitUntil("latest.rows.find(r=>r.id==='item0').phase==='uncertain'&&!latest.busy",scenario=="stall"?215:135);
    await Task.Delay(1100);
    if(pages.Count!=1||!pages.ContainsKey("item0")||!pages["item0"].HasFile)
     throw new Exception("出现未知结果后未保留原稿或擅自继续下一条");
    await WaitUntil("latest.rows.find(r=>r.id==='item1').phase==='queued'&&!$('upload').disabled&&$('upload').offsetWidth>0",6);
    await Snap("异常暂停");
    await w.ExecuteScriptAsync("$('upload').click()");
   }
   await WaitUntil("latest.rows.filter(r=>r.phase==='ready').length==="+expected+"&&!latest.busy",120);
   await Task.Delay(800);
   var checks=new Dictionary<string,object>();
   var banners=new Dictionary<string,string>();
   foreach(var entry in pages.ToList()){
    string id=entry.Key;
    if(id=="old"||legacy&&id=="item0"||single&&id!="item4")throw new Exception("错误选择了旧稿件 "+id);
    var p=entry.Value;
    banners[id]=p.TestBanner;
    if(id!="item0"||!interrupted&&scenario!="blocked"&&scenario!="review")await CheckPost(p,"IIDX-"+(11+(int.Parse(id.Substring(4))%2)));
    checks[id]=App.Decode(await p.Probe("({fileEvents,forbidden,selections,editBeforeSuccess,completed})"));
   }
   await Snap("队列结果");
   var report=App.Decode(await w.ExecuteScriptAsync("({rows:latest.rows.map(r=>({id:r.id,phase:r.phase,uploaded:!!r.uploaded,note:r.note})),delivery:latest.delivery})"));
   report["checks"]=checks;report["scenario"]=scenario;
   report["initialBanner"]=before;report["banners"]=banners;
   if(scenario=="fail"&&(!banners["item0"].Contains("核对")||!banners["item0"].Contains("不会自动重传")||banners["item0"].Contains("正在等待")))
    throw new Exception("失败后投稿页未提示核对 "+banners["item0"]);
   if(scenario=="secondary"&&banners.Values.Any(s=>!s.Contains("已核对")||!s.Contains("选封面")))
    throw new Exception("完成后投稿页未提示手动选封面");
   report["host"]="member.iidx.invalid";report["account"]="simulated";
   File.WriteAllText(Path.Combine(App.Data,"fixture-passed.json"),App.Serialize(report),App.Utf8);
   foreach(var p in pages.Values.ToList())p.TestClose();
   closing=App.Closing=true;Close();
  }
  async void RunFixture(){
   try{
    var w=ui.CoreWebView2;
    if(QueueOnly){
     await QueueFixture();return;
    }
    await WaitUntil("latest?.desktop&&!latest.noUpload&&catalog.length===12154&&latest.rows.length===2",20);
    if(await w.ExecuteScriptAsync("$('auto').checked")!="false")throw new Exception("auto must be off");
    await Snap("首页");
    if(scenario!="pause"&&scenario!="close"){
     await w.ExecuteScriptAsync("$('login').click()");
     await WaitUntil("latest.delivery.auth==='login'",18);
     pages["login"].TestClose();
     await WaitUntil("latest.delivery.auth==='unknown'&&!latest.busy",8);
     await w.ExecuteScriptAsync("$('login').click()");
     await WaitUntil("latest.delivery.auth==='login'",18);
     await pages["login"].Probe("location.replace('https://member.iidx.invalid/')");
     await WaitUntil("latest.delivery.auth==='ready'",14);
     pages["login"].TestClose();
    }
    bool loginDuringUpload=new[]{"late","close","pause"}.Contains(scenario);
    bool interrupted=scenario=="close"||scenario=="pause";
    bool off=scenario=="off";
    string toggle=off?"":"$('auto').click();";
    if(String.IsNullOrEmpty(labKey)){
     await w.ExecuteScriptAsync("$('files').value="+App.Serialize(Path.Combine(App.Base,"fixture.mp4"))+";$('files').dispatchEvent(new Event('input'));"+toggle);
     await WaitUntil("!working&&!savingUpload&&!$('scan').disabled&&$('auto').checked==="+(off?"false":"true"),6);
     await w.ExecuteScriptAsync("$('scan').click()");
    }else{
     await WaitUntil("latest.obsPort===44656",5);
     await w.ExecuteScriptAsync("$('nav').children[1].click();$('pw').value="+App.Serialize(labKey)+";$('exe').value='IIDXReplay.exe';"+toggle);
     await WaitUntil("!working&&!savingUpload&&!$('begin').disabled&&$('auto').checked==="+(off?"false":"true"),6);
     await w.ExecuteScriptAsync("$('begin').click()");
     labKey=null;
     await WaitUntil("latest.owner&&latest.uploadOnExit==="+(off?"false":"true")+"&&$('pw').value===''",18);
     await WaitUntil("latest.recording?.seen",28);
     await Snap("开练录制");
     await WaitUntil("latest.recording?.remaining!=null",208);
     await Snap("进程退出");
     if(!loginDuringUpload)await WaitUntil("!latest.owner&&latest.lastRecording?.exported===1",720);
    }
    if(loginDuringUpload){
     await WaitUntil("latest.delivery.auth==='login'&&latest.delivery.activePhase==='login'&&latest.rows.some(r=>r.phase==='login'&&r.id!=='old'&&r.id!=='two')",720);
     string expected=App.Get(App.Decode(await w.ExecuteScriptAsync("({k:latest.delivery.active})")),"k");
     if(pages.Count!=1||!pages.ContainsKey(expected)||pages[expected].HasFile)throw new Exception("扫码前已选择文件或打开不应发送的旧片");
     await WaitUntil("$('pause').innerText==='暂停等待'&&$('deliveryHint').innerText.includes('自动继续')",5);
     await Snap("等待扫码");
     if(scenario=="close")pages[expected].TestClose();
     else{
      if(scenario=="pause"){
       await WaitUntil("!$('pause').disabled&&$('pause').offsetWidth>0",5);
       await w.ExecuteScriptAsync("$('pause').click()");
       await WaitUntil("!latest.busy&&!latest.delivery.active",12);
      }
      await pages[expected].Probe("location.replace('https://member.iidx.invalid/')");
     }
     if(interrupted){
      await WaitUntil("!latest.busy&&!latest.delivery.active",12);
      await Task.Delay(3500);
      if(pages.Values.Any(p=>p.HasFile)||await w.ExecuteScriptAsync("latest.rows.some(r=>r.uploaded||r.phase==='sending'||r.phase==='ready'||r.phase==='checking')")!="false")
       throw new Exception("已取消扫码等待却仍发送文件");
     }else{
      await WaitUntil("latest.delivery.activePhase==='sending'&&latest.delivery.activeMessage.includes('100%')&&latest.progress?.status==='running'&&latest.progress.percent===99",18);
      await Snap("等待上传确认");
     }
    }
    if(off){
     await WaitUntil("latest.progress?.status==='done'&&latest.progress.exported===1&&!latest.busy",720);
     await Task.Delay(2400);
     if(pages.Count>0||await w.ExecuteScriptAsync("latest.rows.some(r=>r.uploaded)")!="false")
      throw new Exception("关闭自动上传时仍开启投稿页或发送了文件");
    }else if(!interrupted)await WaitUntil("latest.rows.some(r=>r.phase==='ready')&&!latest.busy",720);
    await WaitUntil("latest.progress?.status==='done'&&latest.progress.percent===100&&latest.progress.exported===1&&latest.progress.failed===0&&$('auto').checked==="+(off?"false":"true"),6);
    await Snap("处理完成");
    if(!interrupted&&!off){
     string id=App.Decode(await w.ExecuteScriptAsync("({id:latest.rows.find(r=>r.phase==='ready').id})"))["id"].ToString();
     if(pages.Count!=1||!pages.ContainsKey(id))throw new Exception("旧片被误加入上传队列");
     await CheckPost(pages[id],"IIDX-11");
     if(!loginDuringUpload){
      if(await w.ExecuteScriptAsync("latest.rows.filter(r=>!r.phase).length")!="2")throw new Exception("旧片状态异常");
      await w.ExecuteScriptAsync("api('upload',{id:'two'})");
      await WaitUntil("latest.rows.find(r=>r.id==='two').phase==='ready'&&!latest.busy",30);
      if(pages.Count!=2)throw new Exception("每个视频应独立开窗");
      await CheckPost(pages["two"],"IIDX-12");
      await w.ExecuteScriptAsync("$('nav').children[2].click()");
      await Task.Delay(400);
      await Snap("上传验收");
      await w.ExecuteScriptAsync("api('verify',{id:'two'})");
      await Task.Delay(1000);
      await CheckPost(pages["two"],"IIDX-12");
     }
    }
    var checks=new Dictionary<string,object>();
    foreach(var entry in pages.ToList())if(entry.Value.HasFile)
     checks[entry.Key]=App.Decode(await entry.Value.Probe("({fileEvents,forbidden,selections,editBeforeSuccess,completed})"));
    foreach(var page in pages.Values.ToList())page.TestClose();
    await w.ExecuteScriptAsync("api('forget',{confirm:true})");
    await WaitUntil("latest.delivery.auth==='unknown'&&!latest.busy",16);
    var report=App.Decode(await w.ExecuteScriptAsync("({host:'member.iidx.invalid',account:'simulated',progress:latest.progress,recording:latest.lastRecording,rows:latest.rows.map(r=>({id:r.id,title:r.meta.title,group:r.meta.group,phase:r.phase})),logs:latest.logs})"));
    report["scenario"]=scenario;report["checks"]=checks;
    File.WriteAllText(Path.Combine(App.Data,"fixture-passed.json"),App.Serialize(report),App.Utf8);
    closing=App.Closing=true;Close();
   }catch(Exception e){Error(e.ToString());}
  }
 }
}
