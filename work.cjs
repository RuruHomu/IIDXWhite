'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {phase}=require('./bili.cjs');

function loadPractice(root){
 const current=path.join(root,'practice.json'),fallback=path.join(root,'practice.previous.json');
 function load(f){
  if(!fs.existsSync(f))return {};
  const text=fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'').trim();
  if(!text)return {empty:true};
  try{
   const state=JSON.parse(text);
   const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
   if(!record(state)||!Array.isArray(state.rows)||!state.rows.every(record))throw Error();
   for(const name of ['history','done']){
    state[name]??={};
    if(!record(state[name]))throw Error();
   }
   state.pending??=[];
   if(!Array.isArray(state.pending)||state.pending.some(item=>typeof item!=='string'&&!record(item)))throw Error();
   // Validate every expanded history container *before* rotating the backup.
   // Old installations omit these keys. Only malformed shapes require recovery.
   for(const name of ['personalBest','produced','processed','coverRounds']){
    if(Object.hasOwn(state,name)&&!record(state[name]))throw Error();
   }
   if(!Object.values(state.personalBest||{}).every(record))throw Error();
   for(const name of ['produced','processed']){
    if(Object.values(state[name]||{}).some(value=>typeof value!=='boolean'))throw Error();
   }
   for(const round of Object.values(state.coverRounds||{})){
    if(!Array.isArray(round)||!round.every(pair=>Array.isArray(pair)&&pair.length===2&&
     typeof pair[0]==='string'&&record(pair[1])))throw Error();
   }
   return {state};
  }catch{return {broken:true}}
 }
 const head=load(current);
 if(head.state){
  // Never let a zero-length file or an interrupted write replace a working backup.
  fs.copyFileSync(current,fallback+'.tmp');fs.renameSync(fallback+'.tmp',fallback);
  return {state:head.state};
 }
 const prior=load(fallback);
 if(prior.state){
  if(head.broken)fs.copyFileSync(current,current+'.'+Date.now()+'.bak');
  return {state:prior.state,recovered:true};
 }
 if(head.broken||prior.broken)throw Error('无法读取练习记录及备份，已保留原文件。请检查 IIDX 数据目录。');
 return {state:{history:{},rows:[],done:{},pending:[]}};
}

// Only two fixed locations can reach Explorer. No argument can supply a directory or executable.
async function openFolder(root,kind,desktop){
 if(!['clips','data'].includes(kind))throw Error('未知目录');
 const folder=path.resolve(root,kind==='clips'?'clips':'.');
 try{
  fs.mkdirSync(folder,{recursive:true});
  if(desktop)await desktop.call('folder',{kind});
  else await new Promise((resolve,reject)=>{
   const shell=cp.spawn(path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe'),[folder],
    {stdio:'ignore',windowsHide:false,detached:true});
   shell.once('error',reject);
   shell.once('spawn',()=>{shell.unref();resolve()});
  });
  return {opened:true,path:folder};
 }catch(e){
  return {opened:false,path:folder,error:'未能打开目录。可以复制路径到资源管理器。'+e.message};
 }
}
function clearable(r,queue,pending=[]){
 const stage=phase(r);
 return !queue?.windows?.has(r.id)&&queue?.active!==r.id&&
    !pending.some(p=>p===r.id||p?.id===r.id)&&
    (!stage||stage==='done'||stage==='submitted'||stage==='duplicate');
}
function clearResults(state,queue){
 let cleared=0,kept=0;
 for(const row of state.rows){
  if(row.cleared)continue;
  if(!clearable(row,queue,state.pending)){kept++;continue}
  row.cleared=true;cleared++;
 }
 return {cleared,kept};
}

const short=(s)=>String(s||'').replace(/\s+/g,' ').trim().slice(0,220);
const place=(i,n)=>n>0?Math.min(1,Math.max(0,i/n)):0;
// A batch has one monotonic overall progress bar. Scan is measured in decoded
// frames, then in number of result pages and encoded output time for each.
class Batch{
 constructor(total=1,upload=false){
  this.status='running';this.stage='start';this.percent=0;
  this.file='';this.index=1;this.total=total;this.step=0;this.steps=0;
  this.message='准备读取录像';this.exported=0;this.skipped=0;this.failed=0;
  this.processed=0;this.details=[];this.upload=upload;
 }
 begin(index,f){
  this.index=index;this.file=path.basename(String(f||''));this.step=0;this.steps=0;
  this.move('start','正在打开录像',0);
 }
 move(stage,message,part){
  this.stage=stage;this.message=message;
  if(part==null)return;
  const complete=place(this.index-1+Math.min(1,Math.max(0,part)),this.total);
  this.percent=Math.max(this.percent,Math.floor(complete*(this.upload?92:99)));
 }
 scan(frameTime,duration,hits){
  const detail=typeof hits==='string'?hits:'发现 '+hits+' 次结算';
  this.move('scan','扫描画面 '+Math.floor(100*place(frameTime,duration))+'% · '+detail,.55*place(frameTime,duration));
 }
 result(stage,fraction,message){
  this.move(stage,message,.55+.45*place(this.step-1+fraction,this.steps));
 }
 encoding(fraction){
  this.result('encode',.32+.65*fraction,'导出成片 '+Math.floor(fraction*100)+'%');
 }
 detail(reason,row,error=false){
  const file=this.file,at=Number.isFinite(row?.at)?row.at:null;
  const item={file,at,title:row?.key||row?.boundary?row.title:row?.dan||'',reason:short(reason)};
  this.details.push(item);
  if(error){item.failed=true;this.failed++;this.lastError=[file,item.reason].filter(Boolean).join(' · ')}
  else if(row)this.skipped++;
 }
 end(status,message){
  this.status=status;this.stage='finish';this.message=short(message);
  if(status==='done')this.percent=100;
 }
}
module.exports={Batch,clearResults,clearable,openFolder,loadPractice};
