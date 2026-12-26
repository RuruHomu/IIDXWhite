using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Windows.Forms;
using System.Drawing;
using System.Reflection;
using System.Threading;
using System.Security.Cryptography;
[assembly: AssemblyTitle("IIDX 白灯录像助手")]
[assembly: AssemblyProduct("IIDX 白灯录像助手")]
[assembly: AssemblyDescription("IIDX 34 本机录制、剪辑与投稿")]
[assembly: AssemblyVersion("1.0.0.0")]
namespace IIDX {
 static class Bootstrap {
  const string Title="IIDX 白灯录像助手";
  static string Hex(byte[] b){return BitConverter.ToString(b).Replace("-","").ToLowerInvariant();}
  static string Prepare(string root,bool smoke){
   var a=Assembly.GetExecutingAssembly();
   string name;
   using(var r=new StreamReader(a.GetManifestResourceStream("revision")))name=r.ReadToEnd().Trim();
   string folder=Path.Combine(root,name.Substring(0,20));
   string marker=Path.Combine(folder,"ready");
   using(var sync=new Mutex(false,"Local\\IIDXWhite.extract."+name.Substring(0,20))){
    try{sync.WaitOne();}catch(AbandonedMutexException){}
    try{
     if(File.Exists(marker)&&File.ReadAllText(marker)==name&&File.Exists(Path.Combine(folder,"IIDXStudio.exe"))&&File.Exists(Path.Combine(folder,"node.exe")))return folder;
     Directory.CreateDirectory(folder);
     using(var splash=new Form{Text=Title,ShowInTaskbar=true,BackColor=Color.FromArgb(18,27,40),
      ClientSize=new Size(398,108),ControlBox=false,StartPosition=FormStartPosition.CenterScreen,
      FormBorderStyle=FormBorderStyle.FixedSingle,Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath)}){
      var label=new Label{AutoSize=false,Left=25,Top=19,Width=355,Height=35,Text="首次启动，正在准备剪辑和识别组件…",ForeColor=Color.White,Font=new Font("Microsoft YaHei UI",11)};
      var progress=new ProgressBar{Left=28,Width=340,Height=8,Top=68,Maximum=100};
      splash.Controls.Add(label);splash.Controls.Add(progress);
      if(!smoke){splash.Show();splash.Refresh();}
      using(var stream=a.GetManifestResourceStream("payload")){
       using(var hash=SHA256.Create())if(Hex(hash.ComputeHash(stream))!=name)throw new IOException("程序包校验失败");
       stream.Position=0;
       using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)){
        long total=0,done=0;
        foreach(var f in zip.Entries)total+=f.Length;
        foreach(var f in zip.Entries){
         if(f.Name.Length==0)continue;
         var path=Path.GetFullPath(Path.Combine(folder,f.FullName));
         if(!path.StartsWith(folder+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new IOException("资源路径无效");
         Directory.CreateDirectory(Path.GetDirectoryName(path));
         using(var output=File.Create(path))using(var input=f.Open())input.CopyTo(output);
         done+=f.Length;
         int n=(int)(done*100/total);
         if(progress.Value!=n){progress.Value=n;Application.DoEvents();}
        }
       }
      }
      File.WriteAllText(marker,name);
      splash.Close();
     }
     return folder;
    }finally{sync.ReleaseMutex();}
   }
  }
  [STAThread]static int Main(string[] args){
   Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
   bool smoke=Array.IndexOf(args,"--self-test")>=0;
   string home=AppDomain.CurrentDomain.BaseDirectory;
   try{
    string root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"IIDXWhite","Runtime");
    if(smoke)root=Path.Combine(home,"验收","运行库");
    var dir=Prepare(root,smoke);
    var info=new ProcessStartInfo(Path.Combine(dir,"IIDXStudio.exe"),smoke?"--self-test":Array.IndexOf(args,"--local")>=0?"--local":""){
     UseShellExecute=false,WorkingDirectory=dir
    };
    info.EnvironmentVariables["IIDX_HOME"]=home;
    using(var process=Process.Start(info)){
     if(smoke){process.WaitForExit();return process.ExitCode;}
    }
    return 0;
   }catch(Exception e){
    if(smoke)File.WriteAllText(Path.Combine(home,"bootstrap-error.txt"),e.Message);
    else MessageBox.Show("无法启动，请检查磁盘空间和目录权限。\r\n"+e.Message,Title,MessageBoxButtons.OK,MessageBoxIcon.Error);
    return 1;
   }
  }
 }
}
