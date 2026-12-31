using System;
using System.IO;
using System.Drawing;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace IIDX {
 using Map=Dictionary<string,object>;
 sealed partial class Studio:Form {
  const string Workbench="https://iidx.local/workbench.html";
  readonly WebView2 ui=App.View();
  readonly Dictionary<string,Publisher> pages=new Dictionary<string,Publisher>();
  readonly Label welcome=new Label();
  readonly Process node=new Process();
  Task<CoreWebView2Environment> member;
  bool started,closingCheck,closing,failed;
  protected override bool ShowWithoutActivation { get { return App.Smoke || base.ShowWithoutActivation; } }
  public Studio(){
   Text=App.Caption+"   ·   IIDX 22–34";Icon=App.Icon;
   StartPosition=FormStartPosition.CenterScreen;MinimumSize=new Size(830,630);
   Size=new Size(1230,970);BackColor=Color.FromArgb(17,12,35);
   if(App.Smoke){Opacity=0;ShowInTaskbar=false;}
#if IIDX_FIXTURE
   Opacity=0;ShowInTaskbar=false;
#endif
   welcome.Dock=DockStyle.Fill;welcome.Text="正在载入曲库和识别模板…";
   welcome.Font=new Font("Microsoft YaHei UI",13);welcome.ForeColor=Color.FromArgb(245,199,235);
   welcome.TextAlign=ContentAlignment.MiddleCenter;
   Controls.Add(ui);Controls.Add(welcome);welcome.BringToFront();
   Shown+=async(o,e)=>{try{await Start();}catch(Exception ex){Error(ex.Message);}};
   FormClosing+=TryClose;
   FormClosed+=(o,e)=>{
    App.Closing=true;
    if(started&&!node.HasExited){node.StandardInput.Close();node.WaitForExit(3500);}
    node.Dispose();
    foreach(var p in new List<Publisher>(pages.Values))p.Close();
   };
  }
  void Error(string message){
   if(failed||closing)return;
   failed=true;App.Fail(message);closing=App.Closing=true;Close();
  }
  void Enqueue(Action fn){if(!closing&&!IsDisposed&&IsHandleCreated)try{BeginInvoke(fn);}catch(InvalidOperationException){}}
  async Task Start(){
   try{
    var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(App.Profiles,"Workbench"));
    await ui.EnsureCoreWebView2Async(env);
   }catch(Exception ex){
    throw new InvalidOperationException("WebView2 未能启动，请先检查本机运行目录权限，必要时从微软官网下载或修复 WebView2 运行时。\r\n"+RuntimeInstaller.Website+"\r\n"+ex.Message,ex);
   }
   var w=ui.CoreWebView2;
   App.Secure(w,true);
   w.SetVirtualHostNameToFolderMapping("iidx.local",Path.Combine(App.Base,"web"),CoreWebView2HostResourceAccessKind.Deny);
   w.NavigationStarting+=(o,e)=>{if(e.Uri!=Workbench&&e.Uri!=Workbench+"#practice")e.Cancel=true;};
   w.FrameNavigationStarting+=(o,e)=>{e.Cancel=true;};
   w.WebMessageReceived+=HandleUI;
   w.NavigationCompleted+=(o,e)=>{
    if(!e.IsSuccess){Error("工作台载入失败，请检查运行库后重新启动。");return;}
    welcome.Hide();
    if(App.Smoke)Smoke();
#if IIDX_FIXTURE
    RunFixture();
#endif
   };
   node.StartInfo=new ProcessStartInfo(Path.Combine(App.Base,"node.exe"),"assistant.cjs"){
    UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
    StandardOutputEncoding=App.Utf8,StandardErrorEncoding=App.Utf8,WorkingDirectory=App.Base
   };
#if IIDX_FIXTURE
   PrepareFixture();
#endif
   var vars=node.StartInfo.EnvironmentVariables;
   foreach(var name in new[]{"NODE_OPTIONS","NODE_PATH","IIDX_TEST","IIDX_DEBUG","IIDX_DRY_RUN","IIDX_OBS_CASE","IIDX_SELFTEST_MEDIA","npm_config_arch","npm_config_platform"})vars.Remove(name);
   vars["IIDX_DESKTOP"]="1";vars["IIDX_DATA"]=App.Data;vars["IIDX_NO_UPLOAD"]=App.Local?"1":"0";
   vars["IIDX_SELFTEST"]=App.Smoke?"1":"0";
   node.EnableRaisingEvents=true;
   node.OutputDataReceived+=(o,e)=>{
    if(e.Data!=null&&e.Data.StartsWith("@iidx@",StringComparison.Ordinal)){
     string raw=e.Data.Substring(6);Enqueue(()=>{HandleEngine(raw);});
    }
   };
   node.ErrorDataReceived+=(o,e)=>{
    if(App.Smoke&&e.Data!=null)File.AppendAllText(Path.Combine(App.Data,"engine.log"),e.Data+"\r\n",App.Utf8);
   };
   node.Exited+=(o,e)=>Enqueue(()=>{if(!closing)Error("剪辑服务意外停止，请检查运行库和 IIDX 数据内的灯表。");});
   node.Start();started=true;node.BeginOutputReadLine();node.BeginErrorReadLine();
  }
  void TryClose(object sender,FormClosingEventArgs e){
   if(closing||!started||node.HasExited||e.CloseReason!=CloseReason.UserClosing){closing=App.Closing=true;return;}
   e.Cancel=true;
   if(!closingCheck){closingCheck=true;Send(new{t="safety"});}
  }
  void FinishClose(Map m){
   if(!closingCheck)return;
   closingCheck=false;
   if(App.Yes(m,"recording")||App.Get(m,"busy")!=""){
    MessageBox.Show(this,"录制、剪辑或上传仍在进行。请先结束录制或等待当前操作完成。",App.Caption);
    return;
   }
   foreach(var p in pages.Values)if(p.HasFile){
    if(MessageBox.Show(this,"仍有未关闭的投稿页。退出可能丢失未保存的稿件，确认退出？",App.Caption,
      MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
    break;
   }
   closing=App.Closing=true;Close();
  }
 }
}
