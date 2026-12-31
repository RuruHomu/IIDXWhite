'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {randomUUID}=require('node:crypto');

// Windows PowerShell is present on the supported Windows desktop versions.
// Only the fixed program below is on its command line. Raw bytes travel on
// private pipes, never in the shell source, environment, logs or a temp script.
const limit=16*1024;
function dpapi(input,protect){
 if(process.platform!=='win32'||!process.env.SystemRoot)throw Error('Windows 用户保护不可用');
 const program=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const script=`
 $ErrorActionPreference='Stop'
 try {
  Add-Type -AssemblyName System.Security
  $stream=New-Object System.IO.MemoryStream
  [Console]::OpenStandardInput().CopyTo($stream)
  $raw=$stream.ToArray()
  $entropy=[Text.Encoding]::UTF8.GetBytes('IIDXWhite/OBS-WebSocket/v1')
  $output=[Security.Cryptography.ProtectedData]::${protect?'Protect':'Unprotect'}($raw,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  [Console]::OpenStandardOutput().Write($output,0,$output.Length)
 } catch { exit 1 } finally {
  if ($raw) { [Array]::Clear($raw,0,$raw.Length) }
  if ($output) { [Array]::Clear($output,0,$output.Length) }
  if ($stream) { [Array]::Clear($stream.GetBuffer(),0,$stream.Length); $stream.Dispose() }
 }`;
 return new Promise((resolve,reject)=>{
  const child=execFile(program,['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],
   {windowsHide:true,encoding:'buffer',timeout:10000,maxBuffer:limit*2},(err,output)=>{
    if(err||!output.length){
     output?.fill(0);reject(Error('Windows 用户保护失败'));return;
    }
    resolve(output);
   });
  // A blocked or prematurely closed helper also settles the execFile callback.
  child.stdin.on('error',()=>{});
  child.stdin.end(input);
 });
}
const unreadable='无法读取已保存的 OBS 密码。请用保存时的 Windows 用户打开，或重新填写并验证后更换。';
const failed='OBS 密码保存失败，本次可用，下次开练需重新填写。';
const rejected='OBS 密码已变更或填写有误，请重新填写。';
const clearFailed='无法清除已保存的 OBS 密码，请检查数据目录权限后重试。';

// One instance belongs to the local engine. No credential is part of the
// practice state, the view, a recording, or the eventual publishing job.
class ObsCredential {
 #temporary=null;
 #ready;
 constructor(root){
  this.file=path.join(root,'obs-password.dpapi');
  this.stored=false;this.needsInput=false;this.warning='';
 }
 view(){
  return {saved:this.stored&&!this.needsInput&&!this.#temporary,stored:this.stored,
   temporary:!!this.#temporary,needsInput:this.needsInput&&!this.#temporary,warning:this.warning};
 }
 drop(){
  this.#temporary?.fill(0);this.#temporary=null;
 }
 async read(){
  const info=fs.lstatSync(this.file);
  if(!info.isFile()||info.size<1||info.size>limit*2)throw Error(unreadable);
  const bytes=await dpapi(fs.readFileSync(this.file),false);
  try{
   if(bytes.length>limit)throw Error(unreadable);
   return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  }finally{bytes.fill(0)}
 }
 async load(){
  try{
   const password=await this.read();
   this.stored=true;return password;
  }catch(e){
   if(e.code==='ENOENT'){this.stored=false;return ''}
   this.stored=true;this.needsInput=true;this.warning=unreadable;
   throw Error(unreadable);
  }
 }
 ready(){
  // Validate existing data on first view. Keep only its status between uses.
  return this.#ready??=this.load().then(()=>{},()=>{});
 }
 async save(bytes){
  const sealed=await dpapi(bytes,true);
  const tmp=this.file+'.'+randomUUID()+'.tmp';
  try{
   fs.writeFileSync(tmp,sealed,{flag:'wx',mode:0o600});
   fs.renameSync(tmp,this.file);
  }finally{try{fs.unlinkSync(tmp)}catch{}}
  this.stored=true;
 }
 clear(){
  this.drop();
  try{fs.unlinkSync(this.file)}
  catch(e){
   if(e.code!=='ENOENT'){
    this.needsInput=true;this.warning=clearFailed;throw Error(clearFailed);
   }
  }
  this.stored=false;this.needsInput=false;this.warning='';
  return this.view();
 }
 async use({password='',remember},probe,connect){
  await this.ready();
  if(typeof password!=='string'||Buffer.byteLength(password)>limit||!password.isWellFormed())
   throw Error('请检查 OBS 密码的长度和字符。');
  const fromDisk=!password&&!this.#temporary&&this.stored;
  if(!password){
   if(this.needsInput&&!this.#temporary)throw Error(this.warning||rejected);
   password=this.#temporary?.toString('utf8')||(fromDisk?await this.load():'');
  }
  const keep=remember===true||remember==null&&this.stored;
  const onConnected=async verified=>{
   if(!verified){
    if(password&&keep)this.warning=fromDisk?'OBS 未启用身份认证，本次未使用已记住的密码。':
     'OBS 未启用身份认证，无法验证密码。请开启身份认证后重试，本次未保存密码。';
    return;
   }
   this.needsInput=false;
   if(fromDisk){this.warning='';return}
   this.drop();this.warning='';
   const bytes=Buffer.from(password,'utf8');
   try{
    if(keep){
     try{await this.save(bytes);return}
     catch{this.needsInput=true;this.warning=failed}
    }else if(this.stored){
     // An explicitly unchecked replacement takes effect only after verification.
     try{this.clear()}catch{this.needsInput=true;this.warning=clearFailed}
    }
    // Cancelled video prompts and failed starts do not consume a verified
    // temporary password. A successful start below always does.
    this.#temporary=Buffer.from(bytes);
   }finally{bytes.fill(0)}
  };
  try{
   const result=await connect({password,onConnected});
   if(!probe&&result!==false)this.drop();
   return result;
  }catch(e){
   if(e.code===4009){this.drop();this.needsInput=true;this.warning=''}
   throw e;
  }
 }
}
module.exports={ObsCredential,rejected};
