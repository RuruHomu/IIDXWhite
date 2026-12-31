using System;
using System.IO;
using System.Diagnostics;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;

namespace IIDX {
 using Map=System.Collections.Generic.Dictionary<string,object>;
 // OBS is an independent GUI application. Don't open a WebSocket, change its
 // profile or take ownership of a recording just to start the program.
 sealed class ObsLauncher {
  const string Exe="obs64.exe";
  bool selecting;

  static bool Running(){
   foreach(string name in new[]{"obs64","obs32","obs"}){
    var found=Process.GetProcessesByName(name);
    foreach(var process in found)process.Dispose();
    if(found.Length>0)return true;
   }
   return false;
  }
  static string ReadKey(RegistryHive hive,RegistryView view,string key,string name){
   try{
    using(var root=RegistryKey.OpenBaseKey(hive,view))
    using(var sub=root.OpenSubKey(@"SOFTWARE\"+key)){
     return sub==null?null:sub.GetValue(name) as string;
    }
   }catch{return null;}
  }
  static string Remembered(string file){
   try{
    var info=new FileInfo(file);
    if(info.Exists&&info.Length<4096&&(info.Attributes&FileAttributes.ReparsePoint)==0)
     return File.ReadAllText(file);
   }catch{}
   return null;
  }
  static IEnumerable<string> Candidates(string file){
   yield return Remembered(file);
   yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"obs-studio");
   yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"Programs\obs-studio");
   foreach(var hive in new[]{RegistryHive.LocalMachine,RegistryHive.CurrentUser})
    foreach(var view in new[]{RegistryView.Registry64,RegistryView.Registry32}){
     yield return ReadKey(hive,view,"OBS Studio","");
     yield return ReadKey(hive,view,@"Microsoft\Windows\CurrentVersion\App Paths\obs64.exe","");
     yield return ReadKey(hive,view,@"Microsoft\Windows\CurrentVersion\Uninstall\OBS Studio","InstallLocation");
     string steam=ReadKey(hive,view,@"Valve\Steam",hive==RegistryHive.CurrentUser?"SteamPath":"InstallPath");
     if(!String.IsNullOrWhiteSpace(steam))yield return steam+@"\steamapps\common\OBS Studio";
    }
   foreach(var drive in DriveInfo.GetDrives())
    if(drive.DriveType==DriveType.Fixed){
     yield return drive.Name+@"Steam\steamapps\common\OBS Studio";
     yield return drive.Name+@"SteamLibrary\steamapps\common\OBS Studio";
    }
  }
  // Accept a local install directory or the binary itself. No PATH search,
  // shell expansion, command lines, or arguments from the web page.
  internal static string Executable(string path){
   if(String.IsNullOrWhiteSpace(path))return null;
   try{
    path=path.Trim().Trim('"');
    if(path.Length<3||path[1]!=':'||(path[2]!='\\'&&path[2]!='/')||path.IndexOf(':',2)>=0)return null;
    path=Path.GetFullPath(path);
    if(new DriveInfo(Path.GetPathRoot(path)).DriveType==DriveType.Network)return null;
    if(!String.Equals(Path.GetFileName(path),Exe,StringComparison.OrdinalIgnoreCase))
     path=Path.Combine(path,"bin","64bit",Exe);
    string dir=Path.GetDirectoryName(path);
    if(!File.Exists(path)||!File.Exists(Path.Combine(dir,"obs.dll"))||
       !File.Exists(Path.Combine(dir,"obs-frontend-api.dll")))return null;
    var info=FileVersionInfo.GetVersionInfo(path);
    return String.Equals("OBS Studio",info.ProductName,StringComparison.OrdinalIgnoreCase)?path:null;
   }catch{return null;}
  }
  internal string Launch(Func<bool> running,IEnumerable<string> candidates,
                         Func<string> choose,Action<ProcessStartInfo> start,Action<string> remember){
   if(selecting)throw new InvalidOperationException("正在启动 OBS，请稍候。");
   selecting=true;
   try{
    if(running())return "running";
    string path=null;
    foreach(string candidate in candidates){
     path=Executable(candidate);
     if(path!=null)break;
    }
    bool custom=path==null;
    if(custom){
     string picked=choose();
     if(String.IsNullOrEmpty(picked))return "cancelled";
     path=Executable(picked);
     if(path==null||!String.Equals(path,picked,StringComparison.OrdinalIgnoreCase))
      throw new InvalidOperationException("请选择 OBS Studio 安装目录中 bin\\64bit 下的 obs64.exe。");
    }
    // OBS may have been started by the player while the file picker was open.
    if(running())return "running";
    try{
     start(new ProcessStartInfo{
      FileName=path,WorkingDirectory=Path.GetDirectoryName(path),
      UseShellExecute=false,CreateNoWindow=true
     });
    }catch(Exception ex){throw new InvalidOperationException("无法启动 OBS，请检查安装位置。"+ex.Message,ex);}
    if(custom)remember(path);
    return "started";
   }finally{selecting=false;}
  }
  public object Open(IWin32Window owner,string data){
   string file=Path.Combine(data,"obs-location.txt");
   string status=Launch(Running,Candidates(file),()=>{
    using(var picker=new OpenFileDialog{
     Title="未找到 OBS，选择安装目录中 bin\\64bit 下的 obs64.exe",Filter="OBS Studio|obs64.exe",
     RestoreDirectory=true,CheckFileExists=true,Multiselect=false
    })return picker.ShowDialog(owner)==DialogResult.OK?picker.FileName:null;
   },info=>{
    using(var opened=Process.Start(info)){
     if(opened==null)throw new InvalidOperationException("请手动启动 OBS。");
    }
   },path=>{
    // A read-only or unavailable cache must not turn a successful launch into a retry.
    try{
     if(!File.Exists(file)||(File.GetAttributes(file)&FileAttributes.ReparsePoint)==0)
      File.WriteAllText(file,path,App.Utf8);
    }catch{}
   });
   string message=status=="running"?"OBS 已在运行，可直接测试连接。":
    status=="started"?"已启动 OBS，等待主窗口载入后再测试连接。":"已取消选择。未安装时，可点击「下载 OBS」。";
   return new{status,message};
  }
 }
 sealed partial class Studio {
  readonly ObsLauncher obsLauncher=new ObsLauncher();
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
   if(cmd=="obsLaunch"){
#if IIDX_FIXTURE
    throw new InvalidOperationException("隔离测试不会启动 OBS。");
#else
    if(App.Smoke)throw new InvalidOperationException("启动自检不会打开 OBS。");
    return obsLauncher.Open(this,App.Data);
#endif
   }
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
   if(cmd=="recordIdentity"||cmd=="recordRecycle"){
#if IIDX_FIXTURE
    throw new InvalidOperationException("隔离测试不会回收录像。");
#else
    if(App.Smoke)throw new InvalidOperationException("启动自检不会回收录像。");
    return Recycle.Handle(cmd,args,App.Data);
#endif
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
