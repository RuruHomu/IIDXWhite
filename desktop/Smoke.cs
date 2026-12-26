using System;
using System.IO;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
namespace IIDX {
 sealed partial class Studio {
  async void Smoke(){
   try{
    var w=ui.CoreWebView2;
    int retries=300;
    while(--retries>0&&await w.ExecuteScriptAsync("!!(window.chrome.webview&&latest?.desktop&&latest.noUpload&&catalog.length>=12000&&document.getElementById('publishing').hidden&&document.getElementById('pickFiles').hidden===false)")!="true")
     await Task.Delay(100);
    if(retries==0)throw new Exception("工作台未能完成离线自检");
    using(var f=File.OpenWrite(Path.Combine(App.Data,"工作台.png")))await w.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,f);
    await w.ExecuteScriptAsync("api('selfcheck').then(v=>window.selfCheck=v,e=>window.selfCheck={error:e.message})");
    retries=500;
    while(--retries>0&&await w.ExecuteScriptAsync("!!window.selfCheck")!="true")await Task.Delay(100);
    var result=await w.ExecuteScriptAsync("window.selfCheck");
    if(retries==0||!App.Yes(App.Decode(result),"ok"))throw new Exception("运行库自检失败 "+result);
    File.WriteAllText(Path.Combine(App.Data,"passed.json"),result,App.Utf8);
    closing=App.Closing=true;Close();
   }catch(Exception ex){Error(ex.Message);}
  }
 }
}
