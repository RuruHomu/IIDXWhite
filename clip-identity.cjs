'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');

const same=(a,b)=>path.normalize(a).toLowerCase()===path.normalize(b).toLowerCase();
function ensure(ok,reason){if(!ok)throw Error(reason)}

// Keep the exact precision and field order of existing retention ledgers.
// Reading a clip can update its access time, so that field is excluded.
function snapshotClip(file){
 const stat=fs.lstatSync(file,{bigint:true});
 ensure(stat.isFile()&&stat.size>0n&&stat.ino!==0n&&stat.nlink===1n&&
  same(file,fs.realpathSync.native(file)),'文件为空、存在链接或路径已变化');
 const {dev,ino,birthtimeNs,ctimeNs,mtimeNs,size}=stat;
 return {file,stat,identity:[dev,ino,birthtimeNs,ctimeNs,mtimeNs,size].join(':')};
}

// Hash one file asynchronously. Normal queue and retention checks never
// reread media. A recovery request may need to distinguish a rename from
// an in-place edit that restored the original length and modification time.
async function contentDigest(before,active){
 const hash=createHash('sha256');
 let bytes=0;
 const input=fs.createReadStream(before.file,{highWaterMark:1024*1024,end:Number(before.stat.size)-1});
 for await(const chunk of input){
  active?.();
  bytes+=chunk.length;
  hash.update(chunk);
 }
 active?.();
 ensure(bytes===Number(before.stat.size)&&snapshotClip(before.file).identity===before.identity,
  '校验期间成片发生变化，请核对文件');
 return hash.digest('hex');
}

// NTFS changes ctime on rename. All the other fields must match across
// our own final rename and when the user restores a file to its old path.
function sameExceptChange(a,b){
 const parts=typeof a==='string'?a.split(':'):[];
 const current=b.split(':');
 return parts.length===6&&/^\d+$/.test(parts[3])&&parts.every((v,i)=>i===3||v===current[i]);
}

async function finalizeClip(tmp,out,validated,active,beforeCommit){
 ensure(validated.file===tmp&&snapshotClip(tmp).identity===validated.identity,
  '校验期间成片发生变化，已停止导出');
 const mediaDigest=await contentDigest(validated,active);
 beforeCommit?.();
 ensure(!fs.existsSync(out)&&!fs.existsSync(out.slice(0,-4)+'.json'),'同名成片已存在，已保留原成片');
 fs.renameSync(tmp,out);
 const final=snapshotClip(out);
 ensure(sameExceptChange(validated.identity,final.identity),
  '导出期间成片发生变化，请核对文件');
 return {mediaBytes:Number(final.stat.size),mediaIdentity:final.identity,mediaDigest};
}

// Legacy exports can have just a size, or neither field. A present but
// invalid identity must never silently fall back to the legacy path.
function currentClip(root,row){
 ensure(typeof row?.out==='string'&&!!row.out,'找不到成片，请检查 clips 目录');
 const file=path.resolve(row.out);
 ensure(same(path.dirname(file),path.resolve(root,'clips'))&&/\.mp4$/i.test(file)&&
  !/\.part\.mp4$/i.test(file),'只允许上传成片目录内的完整 MP4');
 let snapshot;
 try{snapshot=snapshotClip(file)}
 catch(e){
  if(['ENOENT','ENOTDIR'].includes(e.code))throw Error('找不到成片，请检查 clips 目录');
  throw e;
 }
 ensure(row.mediaBytes==null||row.mediaBytes===Number(snapshot.stat.size),'成片大小发生变化，请核对文件');
 return snapshot;
}

const changed='成片已被移动、改写或替换，请核对文件';
const legacy=row=>!Object.hasOwn(row,'mediaIdentity')&&!Object.hasOwn(row,'mediaDigest');
function checkClip(root,row){
 const current=currentClip(root,row);
 ensure(legacy(row)||row.mediaIdentity===current.identity,changed);
 return current;
}

// Explicit local recovery only. Do not update upload phases or receipts.
async function checkRestoredClip(root,row,active){
 const current=currentClip(root,row);
 if(legacy(row)||row.mediaIdentity===current.identity)return current;
 ensure(sameExceptChange(row.mediaIdentity,current.identity)&&typeof row.mediaDigest==='string'&&
  /^[a-f0-9]{64}$/.test(row.mediaDigest),changed);
 const digest=await contentDigest(current,active);
 ensure(digest===row.mediaDigest&&row.out===current.file,changed);
 row.mediaIdentity=current.identity;
 return current;
}

module.exports={snapshotClip,finalizeClip,checkClip,checkRestoredClip};
