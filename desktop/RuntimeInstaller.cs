using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace IIDX {
 // This form is created before any WebView2 control. Detection has no network
 // access and neither the download nor installation starts on form load.
 sealed class RuntimeInstaller:Form {
  public const string Website="https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/#download-section";
  const string Online="https://go.microsoft.com/fwlink/?linkid=2124703";
  const string Setup="MicrosoftEdgeWebview2Setup.exe";
  const string Standalone="MicrosoftEdgeWebView2RuntimeInstallerX64.exe";
  const string OfflineError="随附的 WebView2 安装包缺失或校验失败。请重新解压离线完整版，或从微软手动下载。";
  readonly bool offline;
  readonly string localFile;
  readonly Label status=new Label();
  readonly Button install=new Button(),check=new Button(),manual=new Button(),exit=new Button();
  readonly ProgressBar progress=new ProgressBar();
  CancellationTokenSource cancel;
  volatile bool runningInstaller;
  static readonly Color caption=Color.FromArgb(237,231,250);

  public static bool Present(){
   try{
    Version version;
    string value=CoreWebView2Environment.GetAvailableBrowserVersionString();
    return Version.TryParse(value,out version)&&version.Major>0;
   }catch(WebView2RuntimeNotFoundException){return false;}
    catch(FileNotFoundException){return false;}
  }
  public RuntimeInstaller(string folder,Icon icon){
   localFile=Path.Combine(folder,Standalone);
   offline=File.Exists(localFile)||File.Exists(Path.Combine(folder,"WebView2.offline"));
   Text="IIDX 白灯录像助手";Icon=icon;
   StartPosition=FormStartPosition.CenterScreen;FormBorderStyle=FormBorderStyle.FixedDialog;
   MaximizeBox=MinimizeBox=false;
   AutoScaleMode=AutoScaleMode.Dpi;AutoScaleDimensions=new SizeF(96,96);
   Font=new Font("Microsoft YaHei UI",9.5f);BackColor=Color.FromArgb(27,20,47);
   ClientSize=new Size(574,257);
   var heading=new Label{Text="需要安装 WebView2 运行时",ForeColor=Color.FromArgb(251,212,233),Left=23,Top=21,Width=530,Height=36,Font=new Font("Microsoft YaHei UI",14f,FontStyle.Bold)};
   status.SetBounds(25,71,522,86);status.ForeColor=caption;
   status.Text=offline?(File.Exists(localFile)?"已找到随附组件，安装过程无需联网。点击「从安装包安装」，将先核对微软数字签名，完成后自动继续启动。":OfflineError):
    "助手需要这个组件来显示界面。点击「一键安装」后将从微软官网下载并安装，完成后自动继续启动。也可手动安装，再点击「重新检测」。";
   progress.SetBounds(28,163,514,7);progress.Style=ProgressBarStyle.Marquee;progress.Visible=false;
   install.Text=offline?"从安装包安装":"一键安装";install.SetBounds(23,194,146,40);
   check.Text="重新检测";check.SetBounds(179,194,107,40);
   manual.Text="手动下载";manual.SetBounds(296,194,125,40);
   exit.Text="退出";exit.SetBounds(431,194,117,40);
   Controls.AddRange(new Control[]{heading,status,progress,install,check,manual,exit});
   Controls.Add(new Panel{Dock=DockStyle.Top,Height=3,BackColor=Color.FromArgb(234,191,149)});
   foreach(var b in new[]{install,check,manual,exit}){
    bool primary=b==install;
    b.FlatStyle=FlatStyle.Flat;b.UseVisualStyleBackColor=false;
    b.BackColor=primary?Color.FromArgb(247,162,218):Color.FromArgb(45,34,71);
    b.ForeColor=primary?Color.FromArgb(36,16,47):caption;
    b.FlatAppearance.BorderColor=primary?Color.FromArgb(255,201,230):Color.FromArgb(92,73,123);
    b.FlatAppearance.MouseOverBackColor=primary?Color.FromArgb(255,190,227):Color.FromArgb(67,46,92);
   }
   if(offline&&!File.Exists(localFile))install.Enabled=false;
   install.Click+=async(o,e)=>await RunInstall();
   check.Click+=(o,e)=>{
    if(Present())DialogResult=DialogResult.OK;
    else status.Text="还没有检测到可用的 WebView2 运行时。请完成安装后再试，或改用离线完整版。";
   };
   manual.Click+=(o,e)=>{
    try{Process.Start(new ProcessStartInfo(Website){UseShellExecute=true});}
    catch{status.Text="请在浏览器打开微软官方下载页。\r\n"+Website;}
   };
   exit.Click+=(o,e)=>Close();
   FormClosing+=(o,e)=>{
    if(cancel!=null){e.Cancel=true;if(!runningInstaller)cancel.Cancel();}
   };
   CancelButton=exit;
  }
  static string ExpectedDigest(){
   using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("offlineDigest")){
    if(stream==null)throw new InvalidDataException(OfflineError);
    using(var input=new StreamReader(stream))return input.ReadToEnd().Trim();
   }
  }
  internal static bool Allowed(Uri uri){
   return uri.Scheme==Uri.UriSchemeHttps&&uri.IsDefaultPort&&String.IsNullOrEmpty(uri.UserInfo)&&
    (uri.DnsSafeHost=="go.microsoft.com"||uri.DnsSafeHost=="download.microsoft.com"||
    uri.DnsSafeHost.EndsWith(".dl.delivery.mp.microsoft.com",StringComparison.OrdinalIgnoreCase));
  }
  static void Copy(Stream source,string output,long expected,long limit,CancellationToken token,IProgress<string> events,string label){
   long size=0;
   byte[] buffer=new byte[131072];int last=-1;
   using(var target=File.Open(output,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
    while(true){
     token.ThrowIfCancellationRequested();
     int count=source.Read(buffer,0,buffer.Length);if(count==0)break;
     size+=count;
     if(size>limit)throw new InvalidDataException("安装包大小异常，已停止准备。");
     target.Write(buffer,0,count);
     if(expected>0){
      int pct=(int)(size*100/expected);
      if(pct>last){events.Report(label+" "+pct+"%");last=pct;}
     }
    }
   }
   if(size==0||(expected>0&&size!=expected))throw new InvalidDataException("安装包不完整，请重试。");
  }
  static void Download(string output,CancellationToken token,IProgress<string> events){
   var uri=new Uri(Online);
   ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
   for(int i=0;i<6;i++){
    token.ThrowIfCancellationRequested();
    if(!Allowed(uri))throw new InvalidDataException("下载位置不属于指定的微软服务器，已停止安装。");
    var req=(HttpWebRequest)WebRequest.Create(uri);
    req.Timeout=20000;req.ReadWriteTimeout=30000;req.AllowAutoRedirect=false;
    using(token.Register(req.Abort))
    using(var response=(HttpWebResponse)req.GetResponse()){
     int code=(int)response.StatusCode;
     if(code==301||code==302||code==303||code==307||code==308){
      uri=new Uri(uri,response.Headers["Location"]);continue;
     }
     if(code!=200||!String.Equals(Path.GetFileName(uri.AbsolutePath),Setup,StringComparison.OrdinalIgnoreCase))
      throw new InvalidDataException("未取得微软官方 WebView2 引导程序，已停止安装。");
     using(var source=response.GetResponseStream())
      Copy(source,output,response.ContentLength,32*1024*1024,token,events,"正在下载 WebView2 引导程序");
     return;
    }
   }
   throw new InvalidDataException("下载重定向异常，请重试或手动下载。");
  }

  [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
  struct TrustFile {
   public uint size;
   [MarshalAs(UnmanagedType.LPWStr)] public string path;
   public IntPtr handle,knownSubject;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct TrustData {
   public uint size;
   public IntPtr callbacks,client;
   public uint uiChoice,revocation,choice;
   public IntPtr file;
   public uint stateAction;
   public IntPtr state,url;
   public uint flags,context;
   public IntPtr signatureSettings;
  }
  [DllImport("wintrust.dll",ExactSpelling=true,PreserveSig=true)]
  static extern int WinVerifyTrust(IntPtr hwnd,ref Guid action,ref TrustData data);
  // Verify the Authenticode file content and chain, then pin its publisher.
  // Offline mode must not fetch missing certificates or contact a CRL server.
  internal static void Verify(string file,FileStream locked,bool standalone){
   if(standalone){
    string digest;
    using(var sha=SHA256.Create())digest=BitConverter.ToString(sha.ComputeHash(locked)).Replace("-","");
    if(!String.Equals(digest,ExpectedDigest(),StringComparison.OrdinalIgnoreCase))throw new InvalidDataException(OfflineError);
   }
   var action=new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
   var info=new TrustFile{size=(uint)Marshal.SizeOf(typeof(TrustFile)),path=file};
   var data=new TrustData{size=(uint)Marshal.SizeOf(typeof(TrustData)),uiChoice=2,choice=1,
    flags=standalone?0x3010u:0x2000u,file=Marshal.AllocHGlobal((int)info.size)};
   try{
    Marshal.StructureToPtr(info,data.file,false);
    if(WinVerifyTrust(new IntPtr(-1),ref action,ref data)!=0)throw new InvalidDataException("无法验证安装包的数字签名。请核对系统时间、受信任的证书和安装包来源。");
   }finally{
    Marshal.DestroyStructure(data.file,typeof(TrustFile));Marshal.FreeHGlobal(data.file);
   }
   using(var publisher=new X509Certificate2(X509Certificate.CreateFromSignedFile(file))){
    if(publisher.GetNameInfo(X509NameType.SimpleName,false)!="Microsoft Corporation"||
       !System.Text.RegularExpressions.Regex.IsMatch(publisher.Subject,@"(?:^|, )O=Microsoft Corporation(?:,|$)"))
     throw new InvalidDataException("安装包并非由 Microsoft Corporation 签署，已停止安装。");
   }
   var meta=FileVersionInfo.GetVersionInfo(file);
   if(!String.Equals(meta.OriginalFilename,"MicrosoftEdgeUpdateSetup.exe",StringComparison.OrdinalIgnoreCase))
    throw new InvalidDataException("微软安装程序的产品信息与 WebView2 不符，已停止安装。");
  }
  int AcquireAndRun(CancellationToken token,IProgress<string> events){
   string temp=Path.Combine(Path.GetTempPath(),"IIDX-WebView2-"+Guid.NewGuid().ToString("N"));
   string file=Path.Combine(temp,offline?Standalone:Setup);
   Directory.CreateDirectory(temp);
   bool finished=true;
   try{
    if(offline){
     if(!File.Exists(localFile))throw new InvalidDataException(OfflineError);
     using(var source=File.OpenRead(localFile))Copy(source,file,source.Length,512L*1024*1024,token,events,"正在准备离线安装包");
    }else Download(file,token,events);
    events.Report("正在核对安装包和微软数字签名…");
    using(var locked=File.OpenRead(file)){
     Verify(file,locked,offline);
     token.ThrowIfCancellationRequested();
     runningInstaller=true;
     events.Report("正在安装 WebView2，请稍候。若 Windows 显示授权提示，请按需确认。");
     using(var proc=Process.Start(new ProcessStartInfo(file,"/silent /install"){WorkingDirectory=temp,UseShellExecute=true})){
      if(proc==null)throw new InvalidOperationException("未能启动安装程序，请手动安装 WebView2。");
      if(!proc.WaitForExit(300000)){
       finished=false;
       throw new TimeoutException("安装程序仍在运行。请等待它结束，然后点击「重新检测」。");
      }
      return proc.ExitCode;
     }
    }
   }finally{
    if(finished){
     try{File.Delete(file);Directory.Delete(temp,false);}catch(IOException){}catch(UnauthorizedAccessException){}
    }
   }
  }
  async Task RunInstall(){
   if(cancel!=null)return;
   if(Present()){DialogResult=DialogResult.OK;return;}
   cancel=new CancellationTokenSource();
   var operation=cancel;
   install.Enabled=check.Enabled=manual.Enabled=false;
   exit.Text="取消";progress.Visible=true;
   status.Text=offline?"正在准备随附安装包…":"正在连接微软官方服务器…";
   var events=new Progress<string>(message=>{
    if(cancel==operation&&!IsDisposed){
     status.Text=message;
     if(runningInstaller){exit.Enabled=false;exit.Text="安装中";}
    }
   });
   bool available=false,retry=true;
   try{
    int code=await Task.Run(()=>AcquireAndRun(operation.Token,events));
    status.Text="正在重新检测 WebView2 运行时…";
    for(int i=0;i<5&&!available;i++){
     available=Present();if(!available)await Task.Delay(600);
    }
    if(!available){
     if(code==3010||code==1641)status.Text="安装程序要求重启系统。请保存工作并自行重启，然后再次打开助手。";
     else if(code==1223||code==1602)status.Text="安装已取消。可重新安装或手动下载。";
     else status.Text="未检测到可用的运行时。请重试或手动安装，完成后点击「重新检测」。\r\n安装程序返回 0x"+code.ToString("X8");
    }
   }catch(Exception e){
    var native=e as Win32Exception;
    if(operation.IsCancellationRequested||e is OperationCanceledException||(native!=null&&native.NativeErrorCode==1223))
     status.Text="已取消。您可以重新安装或手动下载。";
    else if(e is WebException)status.Text="当前无法从微软下载组件。请检查网络后重试，或改用离线完整版。";
    else if(e is UnauthorizedAccessException||(native!=null&&native.NativeErrorCode==5))status.Text="没有安装或写入临时目录的权限。请检查目录权限或联系系统管理员。";
    else status.Text=e.Message;
    if(e is TimeoutException)retry=false;
   }finally{
    cancel=null;operation.Dispose();runningInstaller=false;progress.Visible=false;
    exit.Enabled=check.Enabled=manual.Enabled=true;install.Enabled=retry;
    install.Text="重试安装";exit.Text="退出";
   }
   if(available)DialogResult=DialogResult.OK;
  }
 }
}
