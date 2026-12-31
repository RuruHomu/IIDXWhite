'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');

const retentionMode=value=>['afterExport','afterUpload'].includes(value)?value:'keep';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&path.normalize(a).toLowerCase()===path.normalize(b).toLowerCase();
const text=s=>typeof s==='string'&&!!s.trim();
const number=n=>Number.isSafeInteger(n)&&n>=0;
const digest=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const statuses=['retained','scanning','waiting','recycling','recycled','unknown'];
function requireSafe(condition,message){if(!condition)throw Error(message)}
function problem(e){
 if(['ENOENT','ENOTDIR'].includes(e?.code))return '原录像或成片已移动或不存在';
 if(['EACCES','EPERM'].includes(e?.code))return '无法访问文件，请检查权限';
 if(['EBUSY','ETXTBSY'].includes(e?.code))return '原录像或成片仍被占用';
 return e?.message||'无法核对原录像或成片';
}
function summary({id,file,mode,status,reason,total,confirmed,updated}){
 return {id,file,mode,status,reason,total,confirmed,updated};
}
function identity(file){
 const info=fs.lstatSync(file,{bigint:true});
 requireSafe(info.isFile()&&info.size>0n&&info.ino!==0n&&info.nlink===1n&&
   same(file,fs.realpathSync.native(file)),'文件为空、存在链接或路径已变化');
 return [info.dev,info.ino,info.birthtimeNs,info.ctimeNs,info.mtimeNs,info.size].join(':');
}
function receipt(row,start){
 // "uploaded" is also set while checking the form and on indeterminate
 // submissions. Only these final phases have a positive acknowledgement.
 const b=row.bili;
 if(row.uploaded!==true||!['ready','submitted'].includes(b?.phase)||b.allowResend||
    !text(row.publishBatch)||!text(b.updated)||!(Date.parse(b.updated)>=start))return '';
 return [row.publishBatch,b.phase,b.updated].join('|');
}
function validRecord(r){
 if(!r||!text(r.id)||!text(r.file)||retentionMode(r.mode)!==r.mode||!statuses.includes(r.status)||
    !text(r.reason)||!number(r.total)||!number(r.confirmed)||r.confirmed>r.total||!number(r.updated))return false;
 if(r.status!=='waiting')return true;
 return r.mode==='afterUpload'&&r.upload===true&&text(r.token)&&text(r.source)&&number(r.startedAt)&&
   r.total>0&&Array.isArray(r.clips)&&r.total===r.clips.length&&
   r.clips.every(c=>c&&text(c.id)&&text(c.out)&&text(c.identity)&&typeof c.receipt==='string')&&
   new Set(r.clips.map(c=>c.id)).size===r.total&&new Set(r.clips.map(c=>c.out.toLowerCase())).size===r.total;
}

// The ledger is distinct from practice.json. Disappearing rows, filtering,
// clearing a list, and restarting the application never start a native call.
class Retention {
 #records=[];
 #tickets=new WeakMap();
 #last=null;
 #locked=false;
 #warning=null;
 constructor({root,state,log=()=>{},native=null,cancelled=()=>false}){
  Object.assign(this,{root:path.resolve(root),state,log,native,cancelled});
  this.ledger=path.join(this.root,'retention.json');
  try{
   this.#last=this.#read();
   if(this.#last===null)return;
   const data=JSON.parse(this.#last);
   requireSafe(data?.version===1&&Array.isArray(data.records)&&digest(data.records)===data.check&&
    data.records.every(validRecord)&&new Set(data.records.map(r=>r.id)).size===data.records.length,'原录像记录格式异常');
   this.#records=data.records;
   // Interruptions on either side of the native handoff fail closed. Never
   // replay an operation whose outcome is unknown, even after restoring a file.
   for(const r of this.#records){
    if(r.status==='scanning'||r.status==='recycling'){
     const sent=r.status==='recycling';
     r.status=sent?'unknown':'retained';
     r.reason=sent?'上次回收中断，请核对原目录内的保护副本和回收站，不会重复操作':'上次扫描未完成，已保留原录像';
     delete r.token;
    }
   }
  }catch{this.#lock()}
 }
 get latest(){return this.#warning||(this.#records.length?summary(this.#records[0]):null)}
 get history(){
  const recent=this.#records.slice(0,100).map(summary);
  return this.#warning?[this.#warning,...recent.filter(r=>r.id!==this.#warning.id)].slice(0,100):recent;
 }
 #read(){
  let stat;
  try{stat=fs.lstatSync(this.ledger)}catch(e){if(e.code==='ENOENT')return null;throw e}
  requireSafe(stat.isFile()&&stat.nlink===1&&!stat.isSymbolicLink(),'记录文件无效');
  return fs.readFileSync(this.ledger,'utf8');
 }
 #lock(record){
  this.#locked=true;
  const reason=record?.status==='recycled'?'已移入回收站，但记录未能保存，请核对回收站':
   '原录像记录异常或无法保存，已停用自动回收，请检查数据目录';
  this.#warning={id:record?.id||'',file:record?.file||'',mode:record?.mode||'keep',status:'unknown',
   reason,total:record?.total||0,confirmed:record?.confirmed||0,updated:Date.now()};
  this.log(reason);
 }
 #save(record,status,reason){
  if(this.#locked)return false;
  Object.assign(record,{status,reason,updated:Date.now()});
  // Only a completed scan waiting for uploads may resume in a new process.
  if(status!=='waiting')delete record.token;
  this.#records=[record,...this.#records.filter(r=>r.id!==record.id)];
  try{
   const records=this.#records;
   requireSafe(validRecord(record)&&this.#read()===this.#last,'原录像记录已变化');
   const data=JSON.stringify({version:1,records,check:digest(records)}),temp=this.ledger+'.'+randomUUID()+'.tmp';
   fs.writeFileSync(temp,data,{flag:'wx',flush:true});
   fs.renameSync(temp,this.ledger);
   this.#last=data;
  }catch{this.#lock(record);return false}
  this.log('原录像 · '+path.basename(record.file)+' · '+reason);
  return true;
 }
 #keep(r,why){this.#save(r,'retained','保留原录像 · '+String(why).replace(/\s+/g,' ').slice(0,300));return null}
 async capture({owned,file,mode,upload,startedAt}={}){
  // Called only for the path returned by our own successful OBS StopRecord.
  // The short-lived ticket never enters state, the web view or the ledger.
  if(this.#locked||owned!==true||!text(file))return null;
  const r={id:randomUUID(),file:path.normalize(file),mode:retentionMode(mode),upload:upload===true,
   startedAt,total:0,confirmed:0};
  if(r.mode==='keep')return this.#keep(r,'已选择始终保留');
  if(r.mode==='afterUpload'&&!r.upload)return this.#keep(r,'本次未开启上传');
  if(!this.native)return this.#keep(r,'当前环境不支持安全回收');
  if(this.cancelled())return this.#keep(r,'任务已停止');
  try{
   requireSafe(number(startedAt)&&startedAt>0&&startedAt<=Date.now()&&path.isAbsolute(file)&&
    (process.platform!=='win32'||/^[a-z]:[\\/]/i.test(file))&&
    /\.(mp4|mkv|mov|flv|ts|m4v|webm)$/i.test(file),'无法确认本次录制信息');
   r.source=identity(r.file);
   requireSafe(!this.#records.some(other=>other.source===r.source),'本份录像已有处理记录');
   const token=await this.native('recordIdentity',{id:r.id,file:r.file,mode:r.mode,startedAt});
   requireSafe(text(token)&&identity(r.file)===r.source,'无法确认文件身份或原录像仍在写入');
   if(this.cancelled())return this.#keep(r,'任务已停止');
   if(!this.#save(r,'scanning','等待整份录像完成扫描和成片校验'))return null;
   const ticket=Object.freeze({});
   this.#tickets.set(ticket,{record:r,token,before:new Set(this.state.rows.map(row=>row.id))});
   return ticket;
  }catch(e){return this.#keep(r,problem(e))}
 }
 #clip(r,row){
  requireSafe(text(row?.id)&&same(row.f,r.file)&&row.ok===true&&!row.error&&!row.skip&&!row.cleared&&
   !row.edit?.warning&&this.state.rows.filter(x=>x.id===row.id).length===1&&this.state.rows.includes(row)&&
   !this.state.pending?.some(x=>(x?.id??x)===row.id),'成片归属不明、记录重复或存在待核对项');
  const out=row.out;
  requireSafe(text(out)&&path.isAbsolute(out)&&same(path.dirname(out),path.join(this.root,'clips'))&&
   /\.mp4$/i.test(out)&&!/\.part\.mp4$/i.test(out)&&!same(out,r.file)&&
   number(row.mediaBytes)&&row.mediaBytes===fs.statSync(out).size,'成片未完整导出或校验信息已变化');
  const stamp=identity(out);
  requireSafe(stamp!==r.source,'成片和原录像身份冲突');
  return {id:row.id,out,identity:stamp,receipt:''};
 }
 async finish(ticket,report){
  const entry=this.#tickets.get(ticket);
  if(!entry||this.#locked)return;
  this.#tickets.delete(ticket);
  const {record:r,before}=entry;
  try{
   const {total,skipped,outputs}=report||{};
   const counted=number(total)&&number(skipped)&&total>=skipped;
   if(counted)r.total=total-skipped;
   if(this.cancelled())return this.#keep(r,'任务已停止');
   if(report?.issue)return this.#keep(r,report.issue);
   requireSafe(counted&&Array.isArray(outputs),'未确认完整扫描结果');
   requireSafe(outputs.length===r.total,'应出成片未全部通过校验');
   if(!r.total)return this.#keep(r,'本次没有符合条件的成片');
   requireSafe(outputs.every(row=>!before.has(row?.id))&&
    this.state.rows.filter(row=>!before.has(row.id)&&same(row.f,r.file)&&row.out).length===r.total,
    '应出成片清单与本次扫描不匹配');
   r.clips=outputs.map(row=>this.#clip(r,row));
   requireSafe(new Set(r.clips.map(c=>c.id)).size===r.total&&new Set(r.clips.map(c=>c.identity)).size===r.total,
    '成片清单存在重复项');
   requireSafe(identity(r.file)===r.source,'扫描期间原录像已变化');
   r.token=entry.token;
   if(r.mode==='afterUpload'){
    this.#save(r,'waiting','保留原录像 · 等待 '+r.total+' 条成片全部确认上传成功');
    return;
   }
   r.confirmed=r.total;
   await this.#recycle(r);
  }catch(e){this.#keep(r,problem(e))}
 }
 // DeliveryQueue persists transitions one by one. Mirror definitive receipts
 // before the next file starts, so an interrupted batch can resume safely.
 // This path also observes manual "done" and reset. It never performs cleanup.
 observe(){
  if(this.#locked)return;
  const pending=this.#records.filter(r=>r.status==='waiting');
  if(!pending.length)return;
  const current=new Map();
  for(const row of this.state.rows)current.set(row.id,current.has(row.id)?null:row);
  for(const r of pending){
   let changed=false;
   for(const c of r.clips){
    const row=current.get(c.id);
    const ack=row&&!row.cleared&&same(row.out,c.out)&&same(row.f,r.file)?receipt(row,r.startedAt):'';
    if(c.receipt!==ack){changed=true;c.receipt=ack}
   }
   if(changed){
    r.confirmed=r.clips.filter(c=>c.receipt).length;
    this.#save(r,'waiting',r.confirmed===r.total?'本份录像上传回执已齐，等待队列结束后核对文件':
     '保留原录像 · 上传已确认 '+r.confirmed+' / '+r.total+' 条，等待补传或核对');
   }
  }
 }
 async uploaded(rows){
  if(this.#locked||!Array.isArray(rows)||!rows.length)return;
  const touched=new Set(rows.filter(row=>this.state.rows.includes(row)));
  const ids=new Set([...touched].map(row=>row.id));
  for(const r of [...this.#records]){
   if(r.status!=='waiting'||!r.clips.some(c=>ids.has(c.id)))continue;
   try{
    if(this.cancelled()){this.#keep(r,'任务已停止');continue}
    let count=0;
    for(const c of r.clips){
     const row=this.state.rows.find(row=>row.id===c.id);
     const current=this.#clip(r,row);
     requireSafe(same(current.out,c.out)&&current.identity===c.identity,'成片已被移动、改写或替换');
     const ack=receipt(row,r.startedAt);
     // A new acknowledgement must come from this delivery/verification,
     // never from an unrelated row or an old Boolean on disk.
     if(touched.has(row)||c.receipt!==ack)c.receipt=touched.has(row)?ack:'';
     if(c.receipt)count++;
    }
    r.confirmed=count;
    if(count===r.total)await this.#recycle(r);
    else this.#save(r,'waiting','保留原录像 · 上传已确认 '+count+' / '+r.total+' 条，等待补传或核对');
   }catch(e){this.#keep(r,problem(e))}
  }
 }
 async #recycle(r){
  if(this.cancelled())return this.#keep(r,'任务已停止');
  requireSafe(this.native&&text(r.token)&&r.confirmed===r.total&&r.total>0,'无法确认安全回收条件');
  requireSafe(identity(r.file)===r.source,'原录像已被替换或仍在写入');
  // Durably consume the eligibility before crossing the private pipe.
  const token=r.token;
  if(!this.#save(r,'recycling','已核对全部成片，正在确认系统回收结果'))return;
  try{
   const ok=await this.native('recordRecycle',{id:r.id,mode:r.mode,token});
   if(ok===true)this.#save(r,'recycled','原录像已移入系统回收站');
   else this.#save(r,'unknown','回收结果未确认，请核对原目录和回收站，不会重复操作');
  }catch(e){
   const reason=problem(e);
   if(/未响应|超时|保护副本/.test(reason))this.#save(r,'unknown',reason+'，请核对原目录和回收站');
   else this.#keep(r,reason);
  }
 }
}
module.exports={Retention,retentionMode};
