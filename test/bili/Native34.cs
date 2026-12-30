// Test-only host for the exact production Publisher.cs. The local harness
// compiles with IIDX_FIXTURE, a fresh profile, and a reserved .invalid URL.
#if IIDX_FIXTURE
using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Collections.Generic;
using Microsoft.Web.WebView2.Core;

namespace IIDX {
 using Map=Dictionary<string,object>;
 sealed partial class Publisher {
  public static string Scenario;
  protected override bool ShowWithoutActivation {get{return true;}}
  void InstallMock(CoreWebView2 w,CoreWebView2Environment env){
   if(new Uri(Upload).Host!="member.iidx.invalid")throw new Exception("Offline fixture only");
   var html=File.ReadAllText(Path.Combine(App.Base,"creator34.html"),App.Utf8);
   var config=new{noReceipt=Scenario=="unknown",noDeclaration=Scenario=="review"?1:-1,detachedCover=Scenario=="detached"};
   html=html.Replace("<script>","<script>window.fixture="+App.Serialize(config)+";</script><script>");
   w.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
   w.WebResourceRequested+=(o,e)=>{
    if(e.Request.Uri==Upload)
     e.Response=env.CreateWebResourceResponse(new MemoryStream(App.Utf8.GetBytes(html)),200,"OK","Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
    else e.Response=env.CreateWebResourceResponse(new MemoryStream(),403,"Forbidden","Content-Type: text/plain");
   };
  }
  public async Task<object> Inspect(){
   if(view.Source.AbsoluteUri!=Upload)throw new Exception("Unexpected host");
   return App.Decode(await view.CoreWebView2.ExecuteScriptAsync("window.summary()"));
  }
 }
 sealed class Studio:Form {
  Publisher sheet;
  CoreWebView2Environment env;
  protected override bool ShowWithoutActivation {get{return true;}}
  public Studio(){
   Opacity=0;ShowInTaskbar=false;
   Shown+=async(o,e)=>await Run();
  }
  void Reply(object result,string error){
   Console.WriteLine(App.Serialize(new{value=result,error=error}));
   Console.Out.Flush();
  }
  void EndCase(){
   if(sheet==null)return;
   App.Closing=true;
   sheet.Close();sheet.Dispose();sheet=null;
  }
  async Task<object> HandleRequest(string command,Map args){
   if(command=="open"){
    if(sheet!=null)throw new Exception("Unexpected second window");
    Publisher.Scenario=App.Get(args,"scenario");
    sheet=new Publisher("离线投稿验收");sheet.Show(this);
    await sheet.Init(env);return true;
   }
   if(command=="end"){EndCase();return true;}
   if(sheet==null)throw new Exception("No sheet");
   if(command=="choose")return await sheet.Choose(args);
   if(command=="page")return await sheet.Page(args);
   if(command=="focus")return true;
   if(command=="inspect")return await sheet.Inspect();
   throw new Exception("Unknown test command");
  }
  async Task Run(){
   Console.InputEncoding=App.Utf8;Console.OutputEncoding=App.Utf8;
   try{
    if(!App.Smoke||!App.Local||!Directory.GetParent(App.Data).FullName.Equals(App.Base.TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))
     throw new Exception("Missing temporary test home");
    env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(App.Profiles,"local34"),
     new CoreWebView2EnvironmentOptions("--disable-background-networking --host-resolver-rules=\"MAP * ~NOTFOUND\""));
    Reply(new{data=App.Data,host=new Uri(Publisher.Upload).Host},null);
    while(true){
     var line=await Task.Run(()=>Console.ReadLine());
     if(String.IsNullOrEmpty(line))break;
     try{
      var request=App.Decode(line);
      Reply(await HandleRequest(App.Get(request,"command"),(Map)request["args"]),null);
     }catch(Exception ex){Reply(null,ex.Message);}
    }
   }catch(Exception ex){Reply(null,ex.Message);Environment.ExitCode=1;}
   finally{EndCase();Close();}
  }
 }
}
#else
#error This test host must never be built against live creator pages
#endif
