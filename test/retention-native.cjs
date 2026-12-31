'use strict';
// Offline Windows integration probe. This is deliberately outside *.test.cjs.
// Even the opt-in success path can act only on a freshly generated marker,
// never on a supplied media path, an existing recording or a bin item.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
assert.equal(process.platform,'win32');
const live=process.argv[2]==='--recycle-temporary-copy';
assert.ok(process.argv.length===(live?3:2),'Only --recycle-temporary-copy is supported');
const project=path.resolve(__dirname,'..'),base=path.join(project,'.verify','beta3','retention');
fs.mkdirSync(base,{recursive:true});
assert.equal(fs.realpathSync.native(base).toLowerCase(),base.toLowerCase());
const dir=fs.mkdtempSync(path.join(base,'native-'));
const source=String.raw`using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace IIDX {
 using Map=Dictionary<string,object>;
 static class RetentionProbe {
  static readonly string root=AppDomain.CurrentDomain.BaseDirectory;
  static readonly string data=Path.Combine(root,"data");
  static readonly string receipt=Path.Combine(root,"temporary-receipt.txt");
  const string marker="Temporary IIDX retention test only";
  const string mode="afterUpload";
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern bool CreateHardLink(string link,string existing,IntPtr reserved);
  static long Now(){return (DateTime.UtcNow.ToFileTimeUtc()-116444736000000000L)/10000;}
  static void Check(bool ok,string label){
   if(!ok)throw new Exception("FAIL "+label);
   Console.WriteLine("PASS "+label);
  }
  static string Create(string folder=null,string name=null){
   string file=Path.Combine(folder??root,name??("mock-"+Guid.NewGuid().ToString("N")+".mkv"));
   using(var s=new FileStream(file,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
    byte[] bytes=Encoding.ASCII.GetBytes(marker);s.Write(bytes,0,bytes.Length);
   }
   return file;
  }
  static string Capture(string file,string id,long startedAt){
   return (string)Recycle.Handle("recordIdentity",
    new Map{{"file",file},{"id",id},{"mode",mode},{"startedAt",startedAt}},data);
  }
  static object Send(string id,string token,string selection=mode,string folder=null){
   return Recycle.Handle("recordRecycle",new Map{{"id",id},{"mode",selection},{"token",token}},folder??data);
  }
  static void Refuse(string label,Action test){
   try{test();}catch(IOException e){Console.WriteLine("PASS "+label+" / "+e.Message);return;}
   throw new Exception("Unsafe acceptance: "+label);
  }
  static void Run(){
   long startedAt=Now()-100;
   string id=Guid.NewGuid().ToString(),file=Create(),token=Capture(file,id,startedAt);
   Refuse("old recording",()=>Capture(file,id,Now()+60000));
   Refuse("assistant data protected",()=>Capture(Create(data),id,startedAt));
   Refuse("invalid type",()=>Capture(Create(root,"mock-bad.txt"),id,startedAt));
   Refuse("different task",()=>Send(Guid.NewGuid().ToString(),token));
   Refuse("different mode",()=>Send(id,token,"afterExport"));
   Refuse("different data folder",()=>Send(id,token,mode,root));
   Refuse("tampered receipt",()=>Send(id,"invalid"));
   Refuse("untrusted path",()=>Recycle.Handle("recordRecycle",
    new Map{{"id",id},{"token",token},{"mode",mode},{"file",file}},data));
   using(var writer=new FileStream(file,FileMode.Open,FileAccess.Write,FileShare.ReadWrite|FileShare.Delete)){
    Refuse("active writer during capture",()=>Capture(file,id,startedAt));
    Refuse("active writer during recycle",()=>Send(id,token));
   }
   using(var reader=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
    Refuse("busy file",()=>Send(id,token));
   string readOnly=Create(),readToken=Capture(readOnly,id,startedAt);
   File.SetAttributes(readOnly,FileAttributes.ReadOnly);
   try{Refuse("read-only recording",()=>Send(id,readToken));}
   finally{File.SetAttributes(readOnly,FileAttributes.Normal);}
   File.AppendAllText(file,"+");
   Refuse("contents changed",()=>Send(id,token));
   string moved=Create(),old=Path.Combine(root,"mock-old.mkv"),receipt=Capture(moved,id,startedAt);
   File.Move(moved,old);
   Refuse("missing recording",()=>Send(id,receipt));
   Create(root,Path.GetFileName(moved));
   File.SetCreationTimeUtc(moved,File.GetCreationTimeUtc(old));
   File.SetLastWriteTimeUtc(moved,File.GetLastWriteTimeUtc(old));
   Refuse("same path, length, creation and write time",()=>Send(id,receipt));
   Check(File.ReadAllText(moved)==marker&&File.ReadAllText(old)==marker,"both files retained");
   string linked=Create(),linkToken=Capture(linked,id,startedAt);
   Check(CreateHardLink(Path.Combine(root,"mock-duplicate.mkv"),linked,IntPtr.Zero),"isolated hard link");
   Refuse("additional hard link",()=>Send(id,linkToken));
   Refuse("hard-linked input",()=>Capture(linked,id,startedAt));
   string origin=Path.Combine(root,"source"),junction=Path.Combine(root,"junction");
   string redirected=Create(origin),target=Create(Path.Combine(root,"target"),Path.GetFileName(redirected));
   string before=Capture(redirected,id,startedAt),saved=Path.Combine(root,"saved");
   Directory.Move(origin,saved);Directory.Move(junction,origin);
   try{
    Refuse("ancestor replaced by junction",()=>Send(id,before));
    Refuse("junction input",()=>Capture(redirected,id,startedAt));
    Check(File.ReadAllText(target)==marker,"junction target intact");
   }finally{Directory.Move(origin,junction);Directory.Move(saved,origin);}
   string freshId=Guid.NewGuid().ToString(),fresh=Create(root,"mock-"+freshId+".mkv");
   File.WriteAllLines(RetentionProbe.receipt,new[]{freshId,Capture(fresh,freshId,startedAt)});
   Check(File.ReadAllText(fresh)==marker,"fresh receipt for process restart");
  }
  static void RecycleTemporary(){
   string[] lines=File.ReadAllLines(receipt);
   Guid id=Guid.ParseExact(lines[0],"D");
   string file=Path.Combine(root,"mock-"+id.ToString()+".mkv");
   Check(File.ReadAllText(file)==marker,"isolated marker present");
   Check(true.Equals(Send(lines[0],lines[1]))&&!File.Exists(file),"Shell confirmed same-volume identity in recycle bin");
   Refuse("duplicate receipt",()=>Send(lines[0],lines[1]));
   Check(Directory.GetFiles(root,".iidx-guard-*").Length==0,"temporary guard released");
  }
  [STAThread] static int Main(string[] args){
   Console.OutputEncoding=new UTF8Encoding(false);
   if(!root.Contains(@"\.verify\beta3\retention\native-"))return 4;
   try{
    if(args.Length==0)Run();
    else if(args.Length==1&&args[0]=="--recycle-temporary-copy")RecycleTemporary();
    else return 4;
    return 0;
   }catch(Exception e){Console.WriteLine(e.ToString());return 1;}
  }
 }
}
`;
function run(exe,args){
 const result=spawnSync(exe,args,{cwd:dir,encoding:'utf8',windowsHide:true,timeout:30000,
  env:{...process.env,TEMP:dir,TMP:dir}});
 process.stdout.write(result.stdout||'');process.stderr.write(result.stderr||'');
 if(result.error)throw result.error;
 assert.equal(result.status,0,'Inspect only this temporary test folder: '+dir);
}
for(const name of ['source','target','data'])fs.mkdirSync(path.join(dir,name));
fs.symlinkSync(path.join(dir,'target'),path.join(dir,'junction'),'junction');
fs.writeFileSync(path.join(dir,'Probe.cs'),source,{flag:'wx'});
const exe=path.join(dir,'Probe.exe');
run(path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),
 ['/nologo','/target:exe','/platform:x64','/codepage:65001','/reference:System.Security.dll','/out:'+exe,
  path.join(project,'desktop','Recycle.cs'),path.join(dir,'Probe.cs')]);
run(exe,[]);
if(live)run(exe,['--recycle-temporary-copy']);
// No recursive deletion. Only the known fixture files created in this run.
assert.ok(fs.lstatSync(path.join(dir,'junction')).isSymbolicLink());
fs.unlinkSync(path.join(dir,'junction'));
for(const name of ['source','target','data','']){
 const folder=path.join(dir,name);
 assert.equal(fs.realpathSync.native(folder).toLowerCase(),folder.toLowerCase());
 for(const item of fs.readdirSync(folder,{withFileTypes:true})){
  assert.ok(item.isFile()&&/^(?:mock-[\da-f-]+\.mkv|mock-(?:old|duplicate)\.mkv|mock-bad\.txt|temporary-receipt\.txt|Probe\.(exe|cs))$/i.test(item.name));
  fs.unlinkSync(path.join(folder,item.name));
 }
 fs.rmdirSync(folder);
}
console.log('PASS isolated native test complete'+(live?' (one newly created marker recycled)':' (no positive recycle requested)'));
