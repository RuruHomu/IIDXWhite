using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Windows.Forms;
using System.Drawing;
using System.Reflection;
using System.Threading;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using Microsoft.Win32;
[assembly: AssemblyTitle("IIDX 白灯录像助手")]
[assembly: AssemblyProduct("IIDX 白灯录像助手")]
[assembly: AssemblyDescription("IIDX 22–34 本机录制、剪辑与投稿")]
[assembly: AssemblyVersion("1.4.0.4")]
[assembly: AssemblyFileVersion("1.4.0.4")]
[assembly: AssemblyInformationalVersion("1.4.0-beta.4")]
namespace IIDX {
 static class Bootstrap {
  const string Title="IIDX 白灯录像助手";
  static readonly Assembly app=Assembly.GetExecutingAssembly();
  const long MB=1024*1024;
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern bool GetDiskFreeSpaceEx(string folder,out ulong free,out ulong total,out ulong volumeFree);
  static string Hex(byte[] b){return BitConverter.ToString(b).Replace("-","").ToLowerInvariant();}
  static string Hash(Stream input){using(var hash=SHA256.Create())return Hex(hash.ComputeHash(input));}
  static Stream Resource(string id){
   var stream=app.GetManifestResourceStream(id);
   if(stream==null)throw new InvalidDataException("缺少内置组件，请重新下载完整的助手程序。");
   return stream;
  }
  static void CheckSystem(){
   int build;
   if(!Environment.Is64BitOperatingSystem||!Environment.Is64BitProcess||
    !int.TryParse(Convert.ToString(Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion","CurrentBuildNumber","")),out build)||build<10240)
    throw new PlatformNotSupportedException("请使用 Windows 10 或 Windows 11 的 64 位系统。");
   object release=Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full","Release",0);
   if(Convert.ToInt32(release)<528040)
    throw new PlatformNotSupportedException("请安装或修复 .NET Framework 4.8 或更高版本，完成后再打开助手。\r\nhttps://dotnet.microsoft.com/zh-cn/download/dotnet-framework/net48");
  }
  internal static void CheckStorage(string path,long bytes,string label){
   try{
    Directory.CreateDirectory(path);
    string probe=Path.Combine(path,".iidx-write-"+Guid.NewGuid().ToString("N"));
    using(var f=new FileStream(probe,FileMode.CreateNew,FileAccess.Write,FileShare.None,512,FileOptions.DeleteOnClose))f.WriteByte(1);
   }catch(Exception ex){
    throw new IOException(label+"不可写。请将程序完整解压到可写文件夹，再检查目录权限。\r\n"+path,ex);
   }
   ulong available,total,free;
   if(!GetDiskFreeSpaceEx(path,out available,out total,out free))
    throw new IOException("无法检查"+label+"的可用空间，请核对磁盘是否可访问。\r\n"+path);
   if(available<(ulong)bytes)throw new IOException(label+"磁盘空间不足，请至少留出 "+((bytes+MB-1)/MB)+" MB 可用空间。\r\n"+path);
  }
  static string Resolve(string root,string relative){
   if(String.IsNullOrEmpty(relative)||Path.IsPathRooted(relative)||relative.Contains(":"))
    throw new InvalidDataException("内置组件路径无效，请重新下载助手程序。");
   string full=Path.GetFullPath(Path.Combine(root,relative));
   if(!full.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))
    throw new InvalidDataException("内置组件路径无效，请重新下载助手程序。");
   return full;
  }
  sealed class Entry {
   public string Hash;
   public long Length;
  }
  static Dictionary<string,Entry> Catalog(out long total){
   var files=new Dictionary<string,Entry>(StringComparer.OrdinalIgnoreCase);
   total=0;
   using(var input=new StreamReader(Resource("catalog"))){
    string line;
    while((line=input.ReadLine())!=null){
     var fields=line.Split('\t');long n;
     if(fields.Length!=3||fields[0].Length!=64||!long.TryParse(fields[1],out n)||n<0)
      throw new InvalidDataException("内置清单损坏，请重新下载助手程序。");
     files.Add(fields[2],new Entry{Hash=fields[0],Length=n});total+=n;
    }
   }
   foreach(string f in new[]{"IIDXStudio.exe","node.exe","ffmpeg.exe","WebView2Loader.dll","assistant.cjs",@"web\workbench.html","songs.json"})
    if(!files.ContainsKey(f))throw new InvalidDataException("内置组件不全，请重新下载助手程序。");
   return files;
  }
  static bool IsLink(string path){return (File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0;}
  // Check the entire inventory before loading an executable, library or script.
  // Do not follow unexpected links inside a cached directory.
  static bool Verify(string folder,Dictionary<string,Entry> files,string revision,Action<long> progress){
   try{
    if(!Directory.Exists(folder)||IsLink(folder))return false;
    var marker=Path.Combine(folder,"ready");
    if(revision!=null&&(!File.Exists(marker)||IsLink(marker)||new FileInfo(marker).Length>128||File.ReadAllText(marker)!=revision))return false;
    int count=0;long done=0;
    var pending=new Stack<string>();pending.Push(folder);
    while(pending.Count>0){
     string next=pending.Pop();
     foreach(var child in Directory.EnumerateFileSystemEntries(next)){
      if(IsLink(child))return false;
      if(Directory.Exists(child)){pending.Push(child);continue;}
      if(child==marker&&revision!=null)continue;
      Entry entry;
      if(!files.TryGetValue(child.Substring(folder.Length+1),out entry)||new FileInfo(child).Length!=entry.Length)return false;
      using(var f=File.OpenRead(child))if(Hash(f)!=entry.Hash)return false;
      done+=entry.Length;count++;
      if(progress!=null)progress(done);
     }
    }
    return count==files.Count;
   }catch(IOException){return false;}
    catch(UnauthorizedAccessException){return false;}
  }
  static string Prepare(string root,bool smoke){
   string name;
   using(var r=new StreamReader(Resource("revision")))name=r.ReadToEnd().Trim();
   if(name.Length!=64||!System.Text.RegularExpressions.Regex.IsMatch(name,"^[0-9a-f]+$"))
    throw new InvalidDataException("缺少有效的运行库版本号，请重新下载助手程序。");
   string key=name.Substring(0,20),folder=Path.Combine(root,key);
   long total;
   var files=Catalog(out total);
   using(var sync=new Mutex(false,"Local\\IIDXWhite.extract."+key)){
    try{if(!sync.WaitOne(TimeSpan.FromMinutes(3)))throw new IOException("另一个助手正在准备运行库，请稍后再试。");}
    catch(AbandonedMutexException){}
    try{
     CheckStorage(root,2*MB,"运行库目录");
     if(Verify(folder,files,name,null))return folder;
     if(Directory.Exists(folder)&&IsLink(folder))throw new IOException("运行库目录是重定向链接，请检查后再试。\r\n"+folder);
     CheckStorage(root,total+16*MB,"运行库目录");
     string temporary=Resolve(root,key+".init-"+Guid.NewGuid().ToString("N").Substring(0,8));
     Directory.CreateDirectory(temporary);
     using(var splash=new Form{Text=Title,ShowInTaskbar=true,BackColor=Color.FromArgb(27,20,47),
      ClientSize=new Size(414,108),ControlBox=false,StartPosition=FormStartPosition.CenterScreen,
      FormBorderStyle=FormBorderStyle.FixedSingle,Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath)}){
      var label=new Label{AutoSize=false,Left=25,Top=19,Width=374,Height=38,Text="正在检查内置组件…",ForeColor=Color.FromArgb(248,232,250),Font=new Font("Microsoft YaHei UI",11)};
      var progress=new ProgressBar{Left=28,Width=352,Height=8,Top=68,Maximum=100};
      splash.Controls.Add(new Panel{Dock=DockStyle.Top,Height=3,BackColor=Color.FromArgb(240,173,219)});
      splash.Controls.Add(label);splash.Controls.Add(progress);
      if(!smoke){splash.Show();splash.Refresh();}
      Action<int> set=percent=>{
       if(progress.Value==percent)return;
       progress.Value=percent;if(!smoke)Application.DoEvents();
      };
      using(var stream=Resource("payload")){
       if(Hash(stream)!=name)throw new InvalidDataException("程序包校验失败，请重新下载完整的助手程序。");
       stream.Position=0;
       using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)){
        long done=0;
        label.Text=Directory.Exists(folder)?"内置文件不完整，正在重新准备…":"正在准备剪辑和识别组件…";
        set(8);
        foreach(var f in zip.Entries){
         if(f.Name.Length==0)continue;
         string relative=f.FullName.Replace('/','\\');Entry entry;
         if(!files.TryGetValue(relative,out entry)||f.Length!=entry.Length)throw new InvalidDataException("程序包与组件清单不符。");
         string path=Resolve(temporary,relative);
         Directory.CreateDirectory(Path.GetDirectoryName(path));
         using(var output=File.Open(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))using(var input=f.Open())input.CopyTo(output);
         done+=f.Length;set(8+(int)(done*70/total));
        }
       }
      }
      label.Text="正在验证运行库…";
      if(!Verify(temporary,files,null,bytes=>set(78+(int)(bytes*22/total))))
       throw new InvalidDataException("组件校验失败，未执行损坏的文件。请检查磁盘和安全软件隔离记录后重试。");
      File.WriteAllText(Path.Combine(temporary,"ready"),name);
      // A damaged cache is never patched in place. Publish the verified tree
      // atomically, keeping the previous one outside the lookup path.
      if(Directory.Exists(folder)){
       string previous=Resolve(root,key+".bad-"+Guid.NewGuid().ToString("N").Substring(0,8));
       Directory.Move(folder,previous);
      }
      Directory.Move(temporary,folder);
      splash.Close();
     }
     return folder;
    }finally{sync.ReleaseMutex();}
   }
  }
  [STAThread]static int Main(string[] args){
   bool smoke=Array.IndexOf(args,"--self-test")>=0;
   string home=AppDomain.CurrentDomain.BaseDirectory;
   try{
    Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
    CheckSystem();
    CheckStorage(home,2*MB,"程序所在目录");
    int input=Array.IndexOf(args,"--media");
    string media=null;
    if(input>=0){
     if(!smoke||input+1>=args.Length||!System.Text.RegularExpressions.Regex.IsMatch(args[input+1],@"^[a-zA-Z]:[\\/].+\.(?i:mp4|mkv|mov|flv|ts|m4v|webm)$"))
      throw new IOException("录像验收需要 --self-test --media 和本机录像的完整路径。");
     media=Path.GetFullPath(args[input+1]);
     var drive=new DriveInfo(Path.GetPathRoot(media));
     if((drive.DriveType!=DriveType.Fixed&&drive.DriveType!=DriveType.Removable)||!File.Exists(media))
      throw new IOException("找不到本地验收录像。请使用本机硬盘上的现有文件。");
    }
    string root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"IIDXWhite","Runtime");
    if(smoke)root=Path.Combine(home,"验收","运行库");
    var dir=Prepare(root,smoke);
    var info=new ProcessStartInfo(Path.Combine(dir,"IIDXStudio.exe"),smoke?"--self-test":Array.IndexOf(args,"--local")>=0?"--local":""){
     UseShellExecute=false,WorkingDirectory=dir
    };
    info.EnvironmentVariables["IIDX_HOME"]=home;
    info.EnvironmentVariables.Remove("IIDX_SELFTEST_MEDIA");
    if(media!=null)info.EnvironmentVariables["IIDX_SELFTEST_MEDIA"]=media;
    using(var process=Process.Start(info)){
     if(smoke){process.WaitForExit();return process.ExitCode;}
    }
    return 0;
   }catch(Exception e){
    string reason=e is PathTooLongException?"目录路径过长，请将助手放在更短的可写路径。":e.Message;
    if(smoke){try{File.WriteAllText(Path.Combine(home,"bootstrap-error.txt"),reason);}catch{}}
    else MessageBox.Show("无法启动助手。\r\n"+reason,Title,MessageBoxButtons.OK,MessageBoxIcon.Error);
    return 1;
   }
  }
 }
}
