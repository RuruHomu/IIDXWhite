using System;
using System.IO;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace IIDX {
 using Map=System.Collections.Generic.Dictionary<string,object>;
 sealed partial class Studio {
  void Send(object data){
   if(!started||closing||node.HasExited)return;
   byte[] bytes=App.Utf8.GetBytes(App.Serialize(data)+"\n");
   var stream=node.StandardInput.BaseStream;
   stream.Write(bytes,0,bytes.Length);stream.Flush();
  }
  void HandleUI(object sender,CoreWebView2WebMessageReceivedEventArgs e){
   if((e.Source!=Workbench&&e.Source!=Workbench+"#practice")||e.WebMessageAsJson.Length>2200000)return;
   try{
    Map m=App.Decode(e.WebMessageAsJson);
    if(App.Get(m,"t")!="api"||!m.ContainsKey("id")||!m.ContainsKey("body"))return;
    var b=m["body"] as Map;
    if(App.Get(b,"op")=="pickFolder"){
     string folder="";
     using(var picker=new FolderBrowserDialog{
      Description="选择封面图片文件夹",ShowNewFolderButton=false
     }){if(picker.ShowDialog(this)==DialogResult.OK)folder=picker.SelectedPath;}
     ui.CoreWebView2.PostWebMessageAsJson(App.Serialize(new{t="reply",id=m["id"],value=folder}));return;
    }
    if(App.Get(b,"op")=="pick"){
     string[] files=new string[0];
     using(var picker=new OpenFileDialog{
      Title="选择 IIDX 录像",CheckFileExists=true,Multiselect=App.Yes(b,"multiple"),RestoreDirectory=true,
      Filter="录像文件|*.mp4;*.mkv;*.mov;*.flv;*.ts;*.m4v;*.webm"
     }){if(picker.ShowDialog(this)==DialogResult.OK)files=picker.FileNames;}
     ui.CoreWebView2.PostWebMessageAsJson(App.Serialize(new{t="reply",id=m["id"],value=files}));return;
    }
    Send(new{t="api",id=m["id"],body=b});
   }catch(Exception ex){Error("工作台通信失败。"+ex.Message);}
  }
  async void HandleEngine(string raw){
   if(closing)return;
   try{
    if(raw.StartsWith("{\"t\":\"reply\",",StringComparison.Ordinal)){ui.CoreWebView2.PostWebMessageAsJson(raw);return;}
    var m=App.Decode(raw);
    switch(App.Get(m,"t")){
     case "started":ui.CoreWebView2.Navigate(Workbench+(App.Local?"#practice":""));break;
     case "native":
      object result=null;string error=null;
      try{result=await Native(App.Get(m,"command"),(Map)m["args"]);}
      catch(Exception ex){error=ex.Message;}
      Send(new{t="answer",seq=m["seq"],value=result,error=error});break;
     case "safety":FinishClose(m);break;
    }
   }catch(Exception ex){Error("处理服务响应失败。"+ex.Message);}
  }
  Task<CoreWebView2Environment> Member(){
   if(member==null||member.IsFaulted)member=CoreWebView2Environment.CreateAsync(null,Path.Combine(App.Profiles,"Bilibili"));
   return member;
  }
  async Task<object> Native(string cmd,Map args){
   // The UI sends a choice, never a path or shell command. This also works offline.
   if(cmd=="obsDownload"){
    using(var handle=Process.Start(new ProcessStartInfo {
     FileName="https://obsproject.com/zh-cn/download",UseShellExecute=true,Verb="open",WindowStyle=ProcessWindowStyle.Normal
    })){}
    return true;
   }
   if(cmd=="folder"){
    string kind=App.Get(args,"kind");
    if(kind!="clips"&&kind!="data")throw new Exception("不是助手的目录");
    string folder=Path.GetFullPath(kind=="data"?App.Data:Path.Combine(App.Data,"clips"));
    Directory.CreateDirectory(folder);
    using(var explorer=Process.Start(new ProcessStartInfo{
     FileName=folder,UseShellExecute=true,Verb="open",WindowStyle=ProcessWindowStyle.Normal
    })){}
    return true;
   }
   if(App.Local)throw new Exception("仅本地模式已禁用上传");
   if(cmd=="clear"){
    if(pages.Count>0)throw new Exception("请先保存重要稿件并关闭助手内所有 B 站窗口");
    using(var blank=App.View()){
     blank.Visible=false;Controls.Add(blank);
     try{
      await blank.EnsureCoreWebView2Async(await Member());
      await blank.CoreWebView2.Profile.ClearBrowsingDataAsync();
     }finally{Controls.Remove(blank);}
    }
    return true;
   }
   string id=App.Get(args,"id");
   Publisher p;pages.TryGetValue(id,out p);
   if(cmd=="open"){
    if(p!=null&&p.HasFile)throw new Exception("该成片已有投稿窗口");
    if(p==null){
     var env=await Member();
     p=new Publisher(App.Get(args,"title"));pages.Add(id,p);
     p.FormClosed+=(o,e)=>{pages.Remove(id);Send(new{t="closed",id=id});};
     p.Show();
     try{await p.Init(env);}catch{p.Close();throw;}
    }
    p.Raise();return true;
   }
   if(cmd=="page")return p==null?(object)new{phase="closed"}:await p.Page(args);
   if(cmd=="choose"){
    if(p==null)return new{attempted=false,reason="投稿窗口已关闭"};
    try{return await p.Choose(args);}
    catch(Exception ex){
     // A preceding successful upload on this page says nothing about
     // whether the current file has crossed the selection boundary.
     if(p.Attempted(App.Get(args,"clipId")))throw;
     return new{attempted=false,reason=ex.Message};
    }
   }
   if(p==null)throw new Exception("投稿窗口已关闭");
   if(cmd=="focus"){p.Raise();return true;}
   throw new Exception("不支持的操作");
  }
 }
}
