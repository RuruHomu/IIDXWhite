'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash,randomInt}=require('node:crypto');
const {spawn}=require('node:child_process');
const {pipeline}=require('node:stream/promises');

const defaults=Object.freeze(['IIDX','BEMANI','音游','beatmania','手元']);
const codecs={'.jpg':'mjpeg','.jpeg':'mjpeg','.png':'png','.webp':'webp'};
function text(value,label){
 if(value==null)return '';
 if(typeof value!=='string'||/[\u0000-\u001f\u007f]/u.test(value))throw Error(label+'请填一行文字');
 return value.trim();
}
function tagList(source=defaults){
 const tags=[],seen=new Set();
 for(const raw of Array.isArray(source)?source:[source]){
  for(const part of text(raw,'标签').split(/[,，、]/)){
   const tag=part.trim(),key=tag.toLowerCase();
   if(!tag||seen.has(key))continue;
   seen.add(key);tags.push(tag);
   if(tags.length>10)throw Error('最多 10 个标签');
  }
 }
 return tags;
}
// The only routing key is the chart level reported on this play's result.
function routing(fields,join,group){
 const mode=fields.groupMode??'single';
 if(!['single','level'].includes(mode))throw Error('请选择合集分配方式');
 if(mode==='single'){
  if(join&&!group)throw Error('请填写完整的合集名称');
  return {};
 }
 const rules=fields.groupRules??[];
 if(!Array.isArray(rules)||rules.length>12)throw Error('按等级分配最多设置 12 条规则');
 const seen=new Set();
 const groupRules=rules.map(item=>{
  const level=item?.level;
  if(!Number.isInteger(level)||level<1||level>12)throw Error('请选择 1 至 12 级的谱面等级');
  if(seen.has(level))throw Error(level+' 级已指定合集，请勿重复设置');
  seen.add(level);
  const group=text(item.group,'合集名称');
  if(!group)throw Error('请填写 '+level+' 级的完整合集名称');
  return {level,group};
 });
 if(join&&!groupRules.length)throw Error('请至少为一个等级指定合集');
 return {groupMode:mode,groupRules};
}
function groupFor(row,p){
 if(!p.join)return '';
 if(p.groupMode!=='level'||row.dan||row.course)return p.group;
 const level=typeof row.level==='string'&&/^(?:[1-9]|1[0-2])$/.test(row.level)?Number(row.level):row.level;
 return p.groupRules.find(rule=>rule.level===level)?.group??p.group;
}
// A missing flag on old data is always off. In particular, string values
// such as "true" cannot grant permission to submit a video.
function publishFields(fields={}, {checkFolder=false}={}){
 if(!fields||typeof fields!=='object'||Array.isArray(fields))throw Error('请检查 B 站投稿设置');
 const autoPublish=fields.autoPublish===true,join=fields.join===true;
 const quiet=join&&fields.quiet===true;
 const cover=fields.cover??'recommend';
 if(!['recommend','local'].includes(cover))throw Error('请选择推荐封面或本地图片');
 const folder=text(fields.folder,'封面文件夹').replace(/^"(.+)"$/,'$1');
 const group=text(fields.group,'合集名称');
 const routingFields=routing(fields,join,group);
 if(autoPublish&&cover==='local'){
  if(!folder||!path.isAbsolute(folder))throw Error('请选择封面文件夹或填写完整路径');
  if(checkFolder){
   try{fs.opendirSync(folder).closeSync()}
   catch{throw Error('无法读取封面文件夹，请检查路径和访问权限')}
  }
 }
 return {autoPublish,cover,folder,join,group,...routingFields,quiet,tags:tagList(fields.tags)};
}

function hash(value){return createHash('sha256').update(value).digest('hex')}
// Decode one still through the bundled FFmpeg, using stdin and an explicit
// image codec. No wildcard interpretation, secondary URLs or output files.
async function inspectImage(file,codec){
 const proc=spawn(path.join(__dirname,'ffmpeg.exe'),[
  '-nostdin','-hide_banner','-v','error','-xerror','-err_detect','explode','-threads','1',
  '-protocol_whitelist','pipe','-f','image2pipe','-vcodec',codec,'-i','pipe:0',
  '-map','0:v:0','-frames:v','1','-f','null','-'
 ],{windowsHide:true,stdio:['pipe','ignore','pipe'],timeout:15000});
 const digest=createHash('sha256');
 let damaged=false;
 proc.stderr.on('data',()=>{damaged=true});
 const exit=new Promise((resolve,reject)=>{
  proc.once('error',reject);
  proc.once('close',code=>resolve(code===0&&!damaged));
 });
 const input=fs.createReadStream(file);
 input.on('data',bytes=>digest.update(bytes));
 const [valid]=await Promise.all([exit,pipeline(input,proc.stdin)]);
 return valid?digest.digest('hex'):'';
}
// Only a single DeliveryQueue owns the practice data. Reserve a pick and the
// row's retry key in one save, before touching the creator's file input.
async function drawCover(row,state,save){
 const {cover,autoPublish,folder}=publishFields(row.publish);
 if(!autoPublish||cover!=='local')throw Error('当前稿件没有选择本地图片');
 let dir,entries;
 try{
  dir=await fs.promises.realpath(folder);
  entries=await fs.promises.readdir(dir,{withFileTypes:true});
 }catch{throw Error('无法读取封面文件夹，请检查路径和访问权限')}
 const folderId=hash(path.normalize(dir).toLowerCase());
 const rounds=state.coverRounds??={};
 const old=rounds[folderId];
 const seen=new Map(Array.isArray(old)?old.filter(x=>Array.isArray(x)&&x.length===2):[]);
 const used=new Set([...seen.values()].map(v=>v?.digest).filter(Boolean));
 const saved=row.coverPick?.folder===folderId?row.coverPick:null;
 const candidates=[],previous=[];
 let retry;
 for(const entry of entries){
  const codec=codecs[path.extname(entry.name).toLowerCase()];
  if(!entry.isFile()||!codec)continue;
  const key=hash(entry.name.toLowerCase());
  const item={key,codec,file:path.join(dir,entry.name)};
  if(saved?.key===key)retry=item;
  candidates.push(item);
 }
 const valid=async(item,trustCache)=>{
  try{
   const stat=await fs.promises.lstat(item.file);
   if(!stat.isFile()||!stat.size||path.dirname(await fs.promises.realpath(item.file))!==dir)return;
   const stamp=[stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino].join('|');
   const cached=seen.get(item.key);
   if(trustCache&&cached?.stamp===stamp&&cached.digest)return {stamp,digest:cached.digest};
   const digest=await inspectImage(item.file,item.codec);
   if(digest)return {file:item.file,folder:dir,stamp,digest};
  }catch(e){
   if(e?.syscall?.startsWith('spawn'))throw Error('无法启动封面检查组件，请检查 FFmpeg');
  }
 };
 if(retry){
  const picture=await valid(retry);
  if(picture&&picture.digest===saved.digest)return picture;
 }
 // Check every newly added/unused candidate before starting another round.
 // Sampling without replacement also bounds failures in a damaged folder.
 for(const bag of [candidates,previous]){
  if(bag===previous)seen.clear();
  while(bag.length){
   const index=randomInt(bag.length),item=bag[index];
   bag[index]=bag.at(-1);bag.pop();
   const picture=await valid(item,bag===candidates);
   if(!picture)continue;
   const {stamp,digest}=picture;
   if(bag===candidates&&used.has(digest)){
    // A renamed image, duplicate file or added copy is still the same
    // picture. Do not spend another pick on it before the round ends.
    if(!seen.has(item.key))seen.set(item.key,{stamp,digest});
    previous.push(item);
    continue;
   }
   // Preserve the old digest if a file was replaced in place this round.
   const replaced=seen.get(item.key);
   if(replaced&&replaced.digest!==digest)seen.set('old-'+replaced.digest,replaced);
   seen.set(item.key,{stamp,digest});
   rounds[folderId]=[...seen];
   row.coverPick={folder:folderId,key:item.key,digest:picture.digest};
   save();
   return picture;
  }
 }
 throw Error('文件夹里没有可用图片，请放入能正常打开的 JPG、PNG 或 WebP 图片');
}
module.exports={publishFields,groupFor,tagList,drawCover};
