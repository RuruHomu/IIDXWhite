using System;
using System.IO;
using System.Text;
using System.Windows.Forms;
using System.Threading;
using System.Drawing;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Runtime.InteropServices;
[assembly: System.Reflection.AssemblyTitle("IIDX 白灯录像助手")]
[assembly: System.Reflection.AssemblyVersion("1.4.0.4")]
[assembly: System.Reflection.AssemblyFileVersion("1.4.0.4")]
[assembly: System.Reflection.AssemblyInformationalVersion("1.4.0-beta.4")]

namespace IIDX {
 using Map=Dictionary<string,object>;
 static class App {
  public const string Caption="IIDX 白灯录像助手";
  public static readonly string Base=AppDomain.CurrentDomain.BaseDirectory;
  public static readonly string Home=Environment.GetEnvironmentVariable("IIDX_HOME")??Base;
  public static bool Smoke, Local, Closing;
  public static string Data, Profiles;
  public static Icon Icon;
  public static readonly Encoding Utf8=new UTF8Encoding(false);
  static readonly JavaScriptSerializer Json=new JavaScriptSerializer { MaxJsonLength=128*1024*1024, RecursionLimit=64 };
  public static string Serialize(object value){return Json.Serialize(value);}
  public static Map Decode(string text){return Json.Deserialize<Map>(text);}
  public static string Get(Map m,string key) {return m!=null&&m.ContainsKey(key)?Convert.ToString(m[key]):"";}
  public static bool Yes(Map m,string key){return m!=null&&m.ContainsKey(key)&&true.Equals(m[key]);}
  public static void Fail(string message){
   Environment.ExitCode=1;
#if IIDX_FIXTURE
   bool silent=true;
#else
   bool silent=Smoke;
#endif
   if(silent){
    if(Data!=null&&Directory.Exists(Data))File.WriteAllText(Path.Combine(Data,"error.txt"),message,Utf8);
   }else MessageBox.Show(message,Caption,MessageBoxButtons.OK,MessageBoxIcon.Warning);
  }
  public static WebView2 View(){
   return new WebView2 {Dock=DockStyle.Fill,DefaultBackgroundColor=Color.FromArgb(17,12,35),AllowExternalDrop=false};
  }
  public static void Secure(CoreWebView2 w,bool local){
   var s=w.Settings;
   s.AreHostObjectsAllowed=false;s.IsWebMessageEnabled=local;
   s.AreDevToolsEnabled=false;s.IsPasswordAutosaveEnabled=false;s.IsGeneralAutofillEnabled=false;
   s.IsStatusBarEnabled=false;s.IsZoomControlEnabled=true;
   w.NewWindowRequested+=(o,e)=>{e.Handled=true;};
   w.PermissionRequested+=(o,e)=>{e.State=CoreWebView2PermissionState.Deny;};
   w.DownloadStarting+=(o,e)=>{e.Cancel=true;};
   w.LaunchingExternalUriScheme+=(o,e)=>{e.Cancel=true;};
  }
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  static void Writable(string folder,string label){
   try{
    Directory.CreateDirectory(folder);
    string probe=Path.Combine(folder,".iidx-write-"+Guid.NewGuid().ToString("N"));
    using(var f=new FileStream(probe,FileMode.CreateNew,FileAccess.Write,FileShare.None,512,FileOptions.DeleteOnClose))f.WriteByte(1);
   }catch(Exception e){
    throw new IOException(label+"不可写，请先关闭正在使用该目录的程序，检查权限及磁盘空间。\r\n"+folder,e);
   }
  }
  [STAThread]
  static void Main(string[] args){
   Smoke=Array.IndexOf(args,"--self-test")>=0;
   Local=Smoke||Array.IndexOf(args,"--local")>=0;
   try{SetProcessDpiAwarenessContext((IntPtr)(-4));}catch{}
   Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
   try{
    Data=Smoke?Path.Combine(Home,"验收",DateTime.Now.ToString("yyyyMMdd-HHmmss-fff")):Path.Combine(Home,"IIDX 数据");
    Profiles=Smoke?Path.Combine(Data,"profile"):Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"IIDXWhite","Profiles");
#if IIDX_FIXTURE
    Data=Path.Combine(Home,"fixture-"+Guid.NewGuid().ToString("N").Substring(0,8));
    Profiles=Path.Combine(Data,"profile");
#endif
    Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    bool first;
    bool isolated=Smoke;
#if IIDX_FIXTURE
    isolated=true;
#endif
    using(var mutex=new Mutex(true,isolated?"Local\\IIDXWhite.test."+Guid.NewGuid().ToString("N"):"Local\\IIDXWhite.Studio.34",out first)){
     if(!first){MessageBox.Show("助手已经在运行，请切换到已打开的窗口。",Caption);return;}
     Writable(Data,"本地数据目录");
     Writable(Profiles,"界面运行目录");
     if(!RuntimeInstaller.Present()){
      if(isolated){Fail("缺少 Microsoft Edge WebView2 运行时。隔离测试不会安装系统组件。");return;}
      using(var setup=new RuntimeInstaller(Home,Icon))if(setup.ShowDialog()!=DialogResult.OK)return;
     }
     Application.Run(new Studio());
    }
   }catch(Exception e){Fail("启动失败。\r\n"+e.Message);}
  }
 }
}
