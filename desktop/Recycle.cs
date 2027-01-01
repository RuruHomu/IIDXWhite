using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace IIDX {
 using Map=Dictionary<string,object>;

 // Private engine pipe only. The page cannot mint a receipt, submit a path
 // for recycling or replay a receipt with another task, mode or data folder.
 static class Recycle {
  const uint Read=0x80000000,Attributes=0x80,DeleteAccess=0x10000,ReadShare=1,WriteShare=2,DeleteShare=4;
  const uint Existing=3,OpenReparse=0x00200000,DirectoryAccess=0x02000000;
  const uint FOFX_RECYCLEONDELETE=0x80000,FOFX_EARLYFAILURE=0x100000,
             FOF_SILENT=4,FOF_NOERRORUI=0x400,FOF_NORECURSION=0x1000,FOF_NO_CONNECTED_ELEMENTS=0x2000;
  const uint TSF_DELETE_RECYCLE_IF_POSSIBLE=0x80;
  static readonly StringComparison Same=StringComparison.OrdinalIgnoreCase;
  static readonly string[] Extensions={".mp4",".mkv",".mov",".flv",".ts",".m4v",".webm"};
  static void Need(bool valid,string message){
   if(!valid)throw new IOException(message);
  }
  [StructLayout(LayoutKind.Sequential)]
  struct FileInfo {
   public FileAttributes Flags;
   public System.Runtime.InteropServices.ComTypes.FILETIME Creation,Access,Write;
   public uint Volume,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
   public long Bytes {get{return ((long)SizeHigh<<32)|SizeLow;}}
   public long Created {get{return ((long)Creation.dwHighDateTime<<32)|(uint)Creation.dwLowDateTime;}}
   public string Key {get{return String.Join(":",Volume,IndexHigh,IndexLow,Created,Bytes,Write.dwHighDateTime,Write.dwLowDateTime);}}
  }
  [StructLayout(LayoutKind.Sequential)]
  struct BasicInfo {
   public long Created,Accessed,Written,Changed;
   public uint Attributes;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct BinInfo {public uint Size;public long Bytes,Count;}
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern SafeFileHandle CreateFile(string file,uint access,uint share,IntPtr security,uint mode,uint flags,IntPtr template);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern bool GetFileInformationByHandle(SafeFileHandle file,out FileInfo info);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern bool GetFileInformationByHandleEx(SafeFileHandle file,int kind,out BasicInfo info,uint length);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern bool SetFileInformationByHandle(SafeFileHandle handle,int kind,ref int disposition,uint length);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern uint GetFinalPathNameByHandle(SafeFileHandle file,StringBuilder buffer,uint length,uint flags);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern bool CreateHardLink(string link,string existing,IntPtr reserved);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern bool GetVolumeNameForVolumeMountPoint(string root,StringBuilder volume,uint length);
  [DllImport("shell32.dll",CharSet=CharSet.Unicode)]
  static extern int SHQueryRecycleBin(string root,ref BinInfo info);

  static SafeFileHandle Open(string file,uint share,bool folder=false){
   var h=CreateFile(file,folder?Attributes:Read,share,IntPtr.Zero,Existing,
    OpenReparse|(folder?DirectoryAccess:0),IntPtr.Zero);
   if(h.IsInvalid){
    int error=Marshal.GetLastWin32Error();
    h.Dispose();
    throw new IOException(error==32?"原录像仍在写入或被占用":error==2||error==3?"找不到原录像或原目录":"无法安全打开原录像或目录，请检查访问权限");
   }
   return h;
  }
  static string FinalName(SafeFileHandle file){
   var result=new StringBuilder(1024);
   uint len=GetFinalPathNameByHandle(file,result,(uint)result.Capacity,0);
   Need(len>4&&len<result.Capacity&&result.ToString().StartsWith(@"\\?\"),"无法核实原录像位置");
   return result.ToString(4,(int)len-4);
  }
  static FileInfo Inspect(SafeFileHandle h,bool folder=false){
   FileInfo f;
   Need(GetFileInformationByHandle(h,out f),"无法核对文件身份");
   Need((f.Flags&FileAttributes.ReparsePoint)==0,"原录像路径包含链接或重解析点");
   Need(folder==((f.Flags&FileAttributes.Directory)!=0),"原录像类型发生变化");
   if(!folder)Need(f.Bytes>0&&(f.IndexHigh!=0||f.IndexLow!=0)&&
    (f.Flags&(FileAttributes.Offline|FileAttributes.System|FileAttributes.ReadOnly))==0,"原录像为空、只读或无法确认身份");
   return f;
  }
  static string Stamp(SafeFileHandle file,FileInfo info){
   BasicInfo basic;
   Need(GetFileInformationByHandleEx(file,0,out basic,(uint)Marshal.SizeOf(typeof(BasicInfo))),"无法核对原录像修改时间");
   return info.Key+":"+basic.Changed;
  }
  // Inspect the already-open upload handle. File times are 100 ns ticks
  // from 1601. Match the exact bigint fields emitted by clip-identity.cjs.
  internal static string UploadIdentity(SafeFileHandle file,string path){
   FileInfo info;
   BasicInfo basic;
   Need(GetFileInformationByHandle(file,out info)&&info.Links==1&&info.Bytes>0&&
    (info.IndexHigh!=0||info.IndexLow!=0)&&(info.Flags&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0&&
    String.Equals(path,FinalName(file),Same),"无法核对成片路径或文件身份");
   Need(GetFileInformationByHandleEx(file,0,out basic,(uint)Marshal.SizeOf(typeof(BasicInfo))),"无法核对成片修改时间");
   const long epoch=116444736000000000L;
   ulong index=((ulong)info.IndexHigh<<32)|info.IndexLow;
   return String.Format(System.Globalization.CultureInfo.InvariantCulture,"{0}:{1}:{2}:{3}:{4}:{5}",
    info.Volume,index,(basic.Created-epoch)*100m,(basic.Changed-epoch)*100m,(basic.Written-epoch)*100m,info.Bytes);
  }
  // Lock every ancestor against renames and refuse junctions, mount points,
  // cloud placeholders, alternate data streams and non-canonical paths.
  sealed class Folders : IDisposable {
   readonly List<SafeFileHandle> handles=new List<SafeFileHandle>();
   public Folders(string file,string data){
    Need(file!=null&&file.Length>=4&&file.Length<260&&file[1]==':'&&file[2]=='\\'&&
     file.IndexOf(':',2)<0&&String.Equals(Path.GetFullPath(file),file,Same)&&
     Array.IndexOf(Extensions,Path.GetExtension(file).ToLowerInvariant())>=0,"不支持该原录像路径或格式");
    Need(!file.StartsWith(Path.GetFullPath(data).TrimEnd('\\')+"\\",Same),"助手数据目录内的文件受保护");
    string root=Path.GetPathRoot(file);
    var drive=new DriveInfo(root);
    Need(drive.DriveType==DriveType.Fixed&&drive.DriveFormat=="NTFS","仅支持具有回收站的本机固定 NTFS 磁盘");
    try{
     string current=root;
     foreach(string part in Path.GetDirectoryName(file).Substring(root.Length).Split('\\')){
      if(part.Length==0)continue;
      Need(!part.Equals("$Recycle.Bin",Same),"不能再次处理回收站中的文件");
      current=Path.Combine(current,part);
      var h=Open(current,ReadShare|WriteShare,true);
      handles.Add(h);Inspect(h,true);
      Need(String.Equals(current,FinalName(h),Same),"原录像目录发生变化或包含别名");
     }
    }catch{Dispose();throw;}
   }
   public void Dispose(){foreach(var h in handles)h.Dispose();}
  }
  static FileInfo Match(SafeFileHandle h,string path,uint links){
   var f=Inspect(h);
   Need(f.Links==links,"原录像存在额外链接");
   Need(String.Equals(path,FinalName(h),Same),"原录像路径已改变");
   return f;
  }
  static string Value(Map args,string name){
   object value;
   return args!=null&&args.TryGetValue(name,out value)?Convert.ToString(value):"";
  }
  internal static object Handle(string command,Map args,string data){
   string id=Value(args,"id"),mode=Value(args,"mode");Guid guid;
   Need(Guid.TryParseExact(id,"D",out guid)&&(mode=="afterExport"||mode=="afterUpload"),"原录像任务无效");
   var scope=Encoding.UTF8.GetBytes("IIDX.RECORD.1\0"+Path.GetFullPath(data)+"\0"+id+"\0"+mode);
   if(command=="recordIdentity"){
    string file=Value(args,"file").Replace('/','\\');
    long start;
    Need(Int64.TryParse(Value(args,"startedAt"),out start)&&start>0,"缺少本次录制开始时间");
    using(new Folders(file,data))
    using(var h=Open(file,0)){
     FileInfo f=Match(h,file,1);
     long now=DateTime.UtcNow.ToFileTimeUtc();
     Need((f.Created-116444736000000000L)/10000>=start&&f.Created<=now,"原录像不是本次开练新建的文件");
     byte[] raw=Encoding.UTF8.GetBytes(file+"\0"+Stamp(h,f));
     return Convert.ToBase64String(ProtectedData.Protect(raw,scope,DataProtectionScope.CurrentUser));
    }
   }
   Need(command=="recordRecycle"&&!args.ContainsKey("file")&&args.Count==3,"无效的原录像回收请求");
   string[] proof;
   try{
    var sealedData=Convert.FromBase64String(Value(args,"token"));
    proof=Encoding.UTF8.GetString(ProtectedData.Unprotect(sealedData,scope,DataProtectionScope.CurrentUser)).Split('\0');
   }catch{throw new IOException("无法验证本次录制的文件身份");}
   Need(proof.Length==2,"原录像身份记录无效");
   using(new Folders(proof[0],data))return MoveToBin(proof[0],proof[1]);
  }

  static void Available(string root,long bytes){
   var volume=new StringBuilder(128);
   Need(GetVolumeNameForVolumeMountPoint(root,volume,(uint)volume.Capacity),"无法核对回收站所在卷");
   var info=new BinInfo{Size=(uint)Marshal.SizeOf(typeof(BinInfo))};
   Need(SHQueryRecycleBin(root,ref info)==0&&info.Bytes>=0,"系统回收站不可用");
   const string policy=@"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer",
                bin=@"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket";
   foreach(var hive in new[]{Registry.CurrentUser,Registry.LocalMachine}){
    using(var p=hive.OpenSubKey(policy))
     if(p!=null)Need(Convert.ToInt32(p.GetValue("NoRecycleFiles",0))==0,"系统策略已禁用回收站");
   }
   foreach(string name in new[]{bin,bin+@"\Volume\"+volume.ToString().Substring(10).TrimEnd('\\')}){
    using(var p=Registry.CurrentUser.OpenSubKey(name)){
     if(p==null)continue;
     Need(Convert.ToInt32(p.GetValue("NukeOnDelete",0))==0,"该磁盘已禁用回收站");
     object max=p.GetValue("MaxCapacity");
     if(max!=null)Need(checked(Convert.ToInt64(max)*1048576-info.Bytes)>=bytes,"回收站剩余容量不足");
    }
   }
  }

  static string BinFolder(string root){
   using(var user=WindowsIdentity.GetCurrent())return Path.Combine(root,"$Recycle.Bin",user.User.Value);
  }
  static bool InBin(SafeFileHandle handle,string root,string key){
   string target=FinalName(handle);
   if(!String.Equals(Path.GetDirectoryName(target),BinFolder(root),Same)||!Path.GetFileName(target).StartsWith("$R",Same))return false;
   using(var item=Open(target,ReadShare|DeleteShare))return Match(item,target,2).Key==key;
  }
  static bool Linked(string path,string key){
   using(var h=Open(path,ReadShare|DeleteShare))return Match(h,path,2).Key==key;
  }
  // Guard only the newly-created random sibling. Release it exclusively
  // while a second, verified directory entry for this very file exists.
  static void ReleaseGuard(string guard,string known,string key){
   Need(!String.Equals(guard,known,Same)&&Path.GetFileName(guard).StartsWith(".iidx-guard-",StringComparison.Ordinal),"保护链接无效");
   using(var pin=Open(known,ReadShare|DeleteShare))
   using(var temp=CreateFile(guard,Read|DeleteAccess,ReadShare|DeleteShare,IntPtr.Zero,Existing,OpenReparse,IntPtr.Zero)){
    // Use the verified handle, never re-open the name with DeleteOnClose.
    // A different file swapped into the guard path must remain untouched.
    Need(!temp.IsInvalid&&Match(pin,known,2).Key==key&&Match(temp,guard,2).Key==key,"保护副本已变化");
    int release=1;
    Need(SetFileInformationByHandle(temp,4,ref release,4),"未能释放临时保护链接");
   }
  }
  static object MoveToBin(string file,string stamp){
   string root=Path.GetPathRoot(file),key;
   using(var check=Open(file,0)){
    FileInfo f=Match(check,file,1);
    Need(Stamp(check,f)==stamp,"原录像已被替换或仍在写入");
    key=f.Key;Available(root,f.Bytes);
   }
   // A Shell policy or quota can change even after preflight. Keep the
   // original NTFS object alive across the operation, without copying a
   // potentially very large video. No fallback calls DeleteFile on it.
   string guard=Path.Combine(Path.GetDirectoryName(file),".iidx-guard-"+Guid.NewGuid().ToString("N")+Path.GetExtension(file));
   bool protectedLink=false;string result=null;
   try{
    using(var hold=Open(file,ReadShare|DeleteShare)){
     Need(Stamp(hold,Match(hold,file,1))==stamp,"回收前原录像发生变化");
     Need(CreateHardLink(guard,file,IntPtr.Zero),"无法为原录像建立安全保护");
     protectedLink=true;
     Need(Linked(guard,key)&&Linked(file,key),"原录像身份发生变化");
     try{ShellMove(file,key);}
     catch(Exception e){result=e.Message;}
     if(InBin(hold,root,key)){
      ReleaseGuard(guard,FinalName(hold),key);
      protectedLink=false;
      return true;
     }
    }
    throw new IOException(result??"系统未确认原录像进入回收站");
   }finally{
    if(protectedLink){
     try{
      if(File.Exists(file))ReleaseGuard(guard,file,key);
      else{
       using(var h=Open(guard,ReadShare|DeleteShare)){
        Need(Match(h,guard,1).Key==key,"无法核对保护副本");
        File.Move(guard,file);
       }
      }
     }catch{throw new IOException("请核对原录像和安全保护副本 "+guard);}
    }
   }
  }

  [ComImport,Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOperation {
   void Advise(IntPtr sink,out uint cookie);
   void Unadvise(uint cookie);
   void SetOperationFlags(uint flags);
   void SetProgressMessage(IntPtr message);
   void SetProgressDialog(IntPtr dialog);
   void SetProperties(IntPtr props);
   void SetOwnerWindow(IntPtr owner);
   void ApplyPropertiesToItem(IntPtr item);
   void ApplyPropertiesToItems(IntPtr items);
   void RenameItem(IntPtr item,IntPtr name,IntPtr sink);
   void RenameItems(IntPtr items,IntPtr name);
   void MoveItem(IntPtr item,IntPtr folder,IntPtr name,IntPtr sink);
   void MoveItems(IntPtr items,IntPtr folder);
   void CopyItem(IntPtr item,IntPtr folder,IntPtr name,IntPtr sink);
   void CopyItems(IntPtr items,IntPtr folder);
   void DeleteItem(IShellItem item,IFileOperationProgressSink sink);
   void DeleteItems(IntPtr items);
   void NewItem(IntPtr folder,uint attributes,IntPtr name,IntPtr template,IntPtr sink);
   void PerformOperations();
   void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)] out bool aborted);
  }
  [ComImport,Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
   void BindToHandler(IntPtr context,ref Guid handler,ref Guid iid,out IntPtr result);
   void GetParent(out IShellItem item);
   void GetDisplayName(uint kind,[MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=false)]
  static extern void SHCreateItemFromParsingName(string file,IntPtr context,ref Guid iid,out IShellItem item);
  [ComVisible(true),Guid("04B0F1A7-9490-44BC-96E1-4296A31252E2"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOperationProgressSink {
   void StartOperations();
   void FinishOperations(int status);
   void PreRenameItem(uint flags,IntPtr item,IntPtr name);
   void PostRenameItem(uint flags,IntPtr item,IntPtr name,int status,IntPtr created);
   void PreMoveItem(uint flags,IntPtr item,IntPtr folder,IntPtr name);
   void PostMoveItem(uint flags,IntPtr item,IntPtr folder,IntPtr name,int status,IntPtr created);
   void PreCopyItem(uint flags,IntPtr item,IntPtr folder,IntPtr name);
   void PostCopyItem(uint flags,IntPtr item,IntPtr folder,IntPtr name,int status,IntPtr created);
   [PreserveSig] int PreDeleteItem(uint flags,IShellItem item);
   void PostDeleteItem(uint flags,IShellItem item,int status,IntPtr created);
   void PreNewItem(uint flags,IntPtr folder,IntPtr name);
   void PostNewItem(uint flags,IntPtr folder,IntPtr name,IntPtr template,uint attributes,int status,IntPtr created);
   void UpdateProgress(uint total,uint done);
   void ResetTimer();
   void PauseTimer();
   void ResumeTimer();
  }
  [ComVisible(true),ClassInterface(ClassInterfaceType.None)]
  sealed class Sink : IFileOperationProgressSink {
   public string File,Key;
   public bool Allowed,Confirmed;
   public int PreDeleteItem(uint flags,IShellItem item){
    try{
     string name;item.GetDisplayName(0x80058000,out name);
     if(!Allowed&&(flags&TSF_DELETE_RECYCLE_IF_POSSIBLE)!=0&&String.Equals(name,File,Same)&&Linked(name,Key)){
      Allowed=true;return 0;
     }
    }catch{}
    return unchecked((int)0x80004004); // E_ABORT. Never authorize a permanent operation.
   }
   public void PostDeleteItem(uint flags,IShellItem item,int status,IntPtr created){Confirmed=Allowed&&status>=0;}
   public void StartOperations(){}
   public void FinishOperations(int status){}
   public void PreRenameItem(uint flags,IntPtr item,IntPtr name){}
   public void PostRenameItem(uint flags,IntPtr item,IntPtr name,int status,IntPtr created){}
   public void PreMoveItem(uint flags,IntPtr item,IntPtr folder,IntPtr name){}
   public void PostMoveItem(uint flags,IntPtr item,IntPtr folder,IntPtr name,int status,IntPtr created){}
   public void PreCopyItem(uint flags,IntPtr item,IntPtr folder,IntPtr name){}
   public void PostCopyItem(uint flags,IntPtr item,IntPtr folder,IntPtr name,int status,IntPtr created){}
   public void PreNewItem(uint flags,IntPtr folder,IntPtr name){}
   public void PostNewItem(uint flags,IntPtr folder,IntPtr name,IntPtr template,uint attributes,int status,IntPtr created){}
   public void UpdateProgress(uint total,uint done){}
   public void ResetTimer(){}
   public void PauseTimer(){}
   public void ResumeTimer(){}
  }
  static void ShellMove(string file,string key){
   var operation=(IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));
   IShellItem item=null;
   var sink=new Sink{File=file,Key=key};
   try{
    operation.SetOperationFlags(FOFX_RECYCLEONDELETE|FOFX_EARLYFAILURE|FOF_SILENT|FOF_NOERRORUI|FOF_NORECURSION|FOF_NO_CONNECTED_ELEMENTS);
    Guid iid=typeof(IShellItem).GUID;
    SHCreateItemFromParsingName(file,IntPtr.Zero,ref iid,out item);
    operation.DeleteItem(item,sink);
    operation.PerformOperations();
    bool cancelled;operation.GetAnyOperationsAborted(out cancelled);
    Need(!cancelled&&sink.Confirmed,"系统拒绝安全回收或回收被取消");
   }finally{
    if(item!=null)Marshal.ReleaseComObject(item);
    Marshal.ReleaseComObject(operation);
   }
  }
 }
}
