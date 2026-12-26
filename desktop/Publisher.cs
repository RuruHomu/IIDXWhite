using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace IIDX {
 using Map=Dictionary<string,object>;

 // Each window has its own document. Only the dedicated WebView2 profile is
 // shared. No site gets the local workbench's WebMessageReceived bridge.
 sealed partial class Publisher:Form {
#if IIDX_FIXTURE
  const string MemberHost="member.iidx.invalid";
  const string PassportHost="passport.iidx.invalid";
#else
  const string MemberHost="member.bilibili.com";
  const string PassportHost="passport.bilibili.com";
#endif
  public const string Upload="https://"+MemberHost+"/platform/upload/video/frame";
  const string Selector="input[name=\"buploader\"][type=\"file\"][accept*=\".mp4\" i]";
  static readonly string Driver=File.ReadAllText(Path.Combine(App.Base,"bili-page.js"),App.Utf8).Replace("member.bilibili.com",MemberHost);
  readonly WebView2 view=App.View();
  readonly Label banner=new Label();
  bool chosen,failed,loading,returnFromLogin;
  int epoch;
  public bool HasFile {get{return chosen;}}
  public Publisher(string caption){
   Text=caption+"  ·  "+App.Caption;Icon=App.Icon;
   StartPosition=FormStartPosition.CenterScreen;MinimumSize=new Size(810,610);
   Size=new Size(1320,935);BackColor=Color.FromArgb(13,18,27);
#if IIDX_FIXTURE
   Opacity=0;ShowInTaskbar=false;
#endif
   banner.Dock=DockStyle.Top;banner.Height=48;banner.ForeColor=Color.FromArgb(189,245,232);
   banner.Padding=new Padding(14,0,8,0);banner.TextAlign=ContentAlignment.MiddleLeft;
   banner.Font=new Font("Microsoft YaHei UI",10);
   banner.Text="正在打开 B 站创作中心…";
   Controls.Add(view);Controls.Add(banner);
   FormClosing+=(o,e)=>{
    if(!chosen||App.Closing||e.CloseReason!=CloseReason.UserClosing)return;
    if(MessageBox.Show(this,"关闭后可能丢失尚未保存的稿件。确认已处理并关闭这个投稿页？",App.Caption,
      MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)e.Cancel=true;
   };
  }
  public void Raise(){
   if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
   Show();Activate();
  }
  static bool Allowed(Uri uri){
   return uri.Scheme=="https"&&uri.IsDefaultPort&&String.IsNullOrEmpty(uri.UserInfo)&&
      (uri.Host==PassportHost||uri.Host==MemberHost||uri.Host=="www.bilibili.com");
  }
  static bool Trusted(Uri uri){
   if(!Allowed(uri)||uri.Host!=MemberHost)return false;
   var p=uri.AbsolutePath.TrimEnd('/');
   return p=="/platform/upload/video"||p=="/platform/upload/video/frame";
  }
  public async Task Init(CoreWebView2Environment env){
   await view.EnsureCoreWebView2Async(env);
   var w=view.CoreWebView2;
   App.Secure(w,false);
   w.NavigationStarting+=(o,e)=>{
    Uri u;
    if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out u)||!Allowed(u)){
     e.Cancel=true;banner.Text="已阻止跳出哔哩哔哩，未向其他网站提供成片。";return;
    }
    loading=true;failed=false;epoch++;
    if(u.Host==PassportHost&&!chosen)returnFromLogin=true;
    banner.Text=chosen?"请核对稿件，选好封面后手动发布。":"哔哩哔哩官方网页   ·   "+u.Host+"   ·   请用哔哩哔哩 App 扫码，在手机上确认登录";
   };
   w.NavigationCompleted+=(o,e)=>{
    loading=false;
    if(!e.IsSuccess){failed=true;banner.Text="页面未能加载。请检查网络，关闭后再打开登录窗口。";}
   };
   w.ProcessFailed+=(o,e)=>{failed=true;banner.Text="投稿窗口发生异常，请先核对稿件。";};
#if IIDX_FIXTURE
   InstallMock(w,env);
#endif
   w.Navigate(Upload);
  }
  public async Task<object> Page(Map args){
   if(IsDisposed)return new {phase="closed"};
   if(failed)return new {phase="unavailable"};
   if(view.Source==null||view.Source.Scheme=="about")return new {phase="loading"};
   if(view.Source.Host==PassportHost)return new {phase="login"};
   if(loading)return new {phase="loading"};
   // The official passport page often returns to the creator homepage.
   // Never navigate away from a draft or a window that has selected a file.
   string route=view.Source.AbsolutePath.TrimEnd('/');
   if(!chosen&&returnFromLogin&&view.Source.Host==MemberHost&&
    (route==""||route=="/platform"||route=="/platform/home"||route=="/platform/index")){
    returnFromLogin=false;
    view.CoreWebView2.Navigate(Upload);
    return new {phase="loading"};
   }
   if(!Trusted(view.Source))return new {phase="outside"};
   if(!chosen&&App.Get(args,"op")!="read")throw new Exception("当前窗口不是助手新建的稿件");
   int stamp=epoch;
   var text=await view.CoreWebView2.ExecuteScriptAsync(Driver+"("+App.Serialize(args)+")");
   if(stamp!=epoch||IsDisposed||loading||text=="null")return new {phase="loading"};
   var data=App.Decode(text);
   var phase=App.Get(data,"phase");
   if(phase=="ready"&&!chosen){
    returnFromLogin=false;
    banner.Text="已确认登录   ·   回到白灯录像助手继续操作，登录信息保存在本机。";
   }
   if(phase=="uploaded"&&chosen&&data.ContainsKey("flags")){
    var flags=data["flags"] as Map;
    bool ok=flags!=null&&flags.Count==6&&!flags.ContainsValue(false);
    banner.Text=ok?"上传完成，投稿信息已核对   ·   请自行选封面并确认发布。":"上传完成   ·   正在核对表单，请看助手内的核对结果。";
   }
   return data;
  }
  void Check(int stamp){
   if(IsDisposed||chosen||failed||loading||epoch!=stamp||!Trusted(view.Source))
    throw new Exception("投稿页已改变，已停止选择文件");
  }
  public async Task Choose(string input){
   int stamp=epoch;
   Check(stamp);
   string path=Path.GetFullPath(input);
   var file=new FileInfo(path);
   if(!file.Exists||file.Length==0||file.Extension.ToLowerInvariant()!=".mp4"||
    !String.Equals(Path.GetDirectoryName(path),Path.Combine(App.Data,"clips"),StringComparison.OrdinalIgnoreCase)||
    (file.Attributes&FileAttributes.ReparsePoint)!=0)throw new Exception("成片路径无效");
   var current=await Page(new Map{{"op","read"}}) as Map;
   if(App.Get(current,"phase")!="ready")throw new Exception("投稿入口已变化，请核对");
   Check(stamp);
   // The protocol is scoped to this one in-process view. It never listens
   // on a debug port or attaches to another application or Edge profile.
   var w=view.CoreWebView2;
   var doc=App.Decode(await w.CallDevToolsProtocolMethodAsync("DOM.getDocument","{\"depth\":0}"));
   int root=Convert.ToInt32(((Map)doc["root"])["nodeId"]);
   Check(stamp);
   var nodes=App.Decode(await w.CallDevToolsProtocolMethodAsync("DOM.querySelectorAll",App.Serialize(new{nodeId=root,selector=Selector})));
   var list=(System.Collections.IList)nodes["nodeIds"];
   if(list.Count!=1)throw new Exception("视频文件入口不唯一");
   Check(stamp);chosen=true;
   banner.Text="已交给 B 站上传   ·   请保留窗口，助手会等待上传完成并核对表单。";
   await w.CallDevToolsProtocolMethodAsync("DOM.setFileInputFiles",App.Serialize(new{nodeId=Convert.ToInt32(list[0]),files=new[]{path}}));
  }
 }
}
