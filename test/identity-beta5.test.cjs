'use strict';
// No live media, sockets, desktop bridge, account or operating-system bin.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {snapshotClip,finalizeClip,checkClip,checkRestoredClip}=require('../clip-identity.cjs');
const {DeliveryQueue,meta,phase,fileFor}=require('../bili.cjs');
const {Retention}=require('../retention.cjs');
const base=path.resolve(__dirname,'../.verify/beta5/pipeline');

function fixture(t){
 fs.mkdirSync(base,{recursive:true});
 assert.equal(fs.realpathSync.native(base).toLowerCase(),base.toLowerCase());
 const root=fs.mkdtempSync(path.join(base,'identity-')),dir=path.join(root,'clips');
 fs.mkdirSync(dir);
 const original=path.join(root,'source.mkv');
 fs.writeFileSync(original,'fake-source',{flag:'wx'});
 const files=new Set([original,path.join(root,'retention.json')]);
 const filename=n=>{const f=path.join(dir,n);files.add(f);return f};
 t.after(()=>{
  assert.equal(path.dirname(root),base);
  for(const file of files)if(fs.existsSync(file)){
   assert.ok([root,dir].includes(path.dirname(file))&&fs.lstatSync(file).isFile());
   fs.unlinkSync(file);
  }
  fs.rmdirSync(dir);fs.rmdirSync(root);
 });
 const stamp=new Date('2025-01-01T00:00:00Z');
 function write(file,contents='FIRST'){
  fs.writeFileSync(file,contents,{flag:'wx'});fs.utimesSync(file,stamp,stamp);
 }
 function swap(row,contents='OTHER'){
  const saved=filename(row.id+'.old');
  fs.renameSync(row.out,saved);write(row.out,contents);
  return saved;
 }
 async function clip(id){
  const tmp=filename(id+'.part.mp4'),out=filename(id+'.mp4');
  write(tmp);
  const saved=await finalizeClip(tmp,out,snapshotClip(tmp));
  assert.equal(saved.mediaBytes,5);
  assert.equal(saved.mediaDigest,createHash('sha256').update('FIRST').digest('hex'));
  return {id,out,...saved,boundary:true,gameVersion:34,title:'模拟 '+id,f:original,ok:true,sure:true};
 }
 return {root,dir,original,stamp,filename,write,swap,clip};
}

function queue(l,rows,hook=()=>{}){
 const chosen=new Set(),covers=new Set(),calls=[],saves=[];
 const q=new DeliveryQueue({root:l.root,state:{rows},meta,log(){},save(){saves.push(structuredClone(rows))},
  timing:{pollMs:1,formMs:50,maxMs:100,coverMs:50,settle:0},
  async host(cmd,a){
   calls.push(cmd==='page'?a.op:cmd);
   if(cmd==='choose'){
    assert.equal(a.mediaIdentity,rows.find(r=>r.id===a.id).mediaIdentity);
    chosen.add(a.id);
   }else assert.doesNotMatch(JSON.stringify(a),/mediaIdentity|mediaDigest/);
   const answer=hook(cmd,a,q);
   if(answer)return answer;
   if(cmd==='open'||cmd==='focus')return true;
   if(cmd==='choose')return {attempted:true};
   assert.equal(cmd,'page');
   if(a.op==='audit')return {phase:'verified'};
   if(a.op==='submit')return {phase:'submitting'};
   if(a.op==='receipt')return {phase:'submitted',count:rows.length};
   if(a.op==='coverRecommend'){
    covers.add(a.id);return {phase:'uploaded',acted:true,source:'fixture'};
   }
   if(!chosen.has(a.id))return {phase:'ready'};
   return {phase:'uploaded',form:true,confirmedName:true,namedFile:true,
    flags:{title:true,desc:true,tags:true,declaration:true,category:true,group:true,quiet:true},
    cover:{recommend:true,preview:covers.has(a.id)?'fixture':''}};
  }});
 return {q,calls,saves};
}

test('B5 · a silent clip in a mixed batch never reaches upload or permits recycling even without a scan warning',async t=>{
 const l=fixture(t),state={rows:[]},native=[];
 const manager=new Retention({root:l.root,state,native:async command=>{
  native.push(command);return command==='recordIdentity'?'fake-token':true;
 }});
 const ticket=await manager.capture({file:l.original,owned:true,startedAt:Date.now()-1500,mode:'afterExport',upload:true});
 assert.ok(ticket);
 const held=await l.clip('silent'),normal=await l.clip('normal');
 held.audioWarning='抽查未听到声音';
 state.rows.push(held,normal);
 await manager.finish(ticket,{total:2,skipped:0,outputs:state.rows});
 assert.equal(manager.latest.status,'retained');
 assert.match(manager.latest.reason,/声音/);
 assert.deepEqual(native,['recordIdentity']);
 const {q,calls}=queue(l,state.rows);
 await q.dispatch(state.rows,{automatic:true});
 assert.equal(calls.filter(c=>c==='choose').length,1);
 assert.equal(phase(held),'');assert.equal(phase(normal),'ready');
 held.mediaProblem='此文件已失效';
 await assert.rejects(q.dispatch([held]),/文件待检查/);
 assert.equal(calls.filter(c=>c==='choose').length,1);
});

test('B5 · record the validated output, reject replacement during validation and cancel a digest safely',async t=>{
 const l=fixture(t),tmp=l.filename('x.part.mp4'),out=l.filename('x.mp4');
 l.write(tmp);
 const before=snapshotClip(tmp);
 l.swap({out:tmp,id:'x'});
 await assert.rejects(finalizeClip(tmp,out,before),/变化/);
 await assert.rejects(finalizeClip(tmp,out,snapshotClip(tmp),()=>{throw Error('已停止')}),/已停止/);
 assert.ok(!fs.existsSync(out));
 let wrote=false;
 await assert.rejects(finalizeClip(tmp,out,snapshotClip(tmp),()=>{
  if(!wrote){wrote=true;l.write(out,'OLDER')}
 }),/同名/);
 assert.equal(fs.readFileSync(out,'utf8'),'OLDER');
});

test('B5 · same-size same-time replacement before upload or a restarted queue is never selected',async t=>{
 const l=fixture(t),r=await l.clip('test');
 assert.equal(fileFor(l.root,r),r.out);
 l.swap(r);
 assert.throws(()=>checkClip(l.root,r),/替换/);
 await assert.rejects(checkRestoredClip(l.root,r),/替换/);
 const first=queue(l,[r]);await first.q.dispatch([r],{automatic:true});
 assert.equal(phase(r),'blocked');assert.deepEqual(first.calls,[]);
 const rows=JSON.parse(JSON.stringify([r])),next=queue(l,rows);
 await next.q.dispatch(next.q.waiting,{resume:true});
 assert.equal(phase(rows[0]),'blocked');assert.deepEqual(next.calls,[]);
});

test('B5 · original moved back is recoverable, an in-place rewrite with restored mtime is not',async t=>{
 const l=fixture(t),r=await l.clip('test'),tmp=l.filename('moved.mp4');
 r.bili={phase:'submitted'};r.submissionAttempted=true;
 fs.renameSync(r.out,tmp);fs.renameSync(tmp,r.out);
 await checkRestoredClip(l.root,r);
 assert.equal(checkClip(l.root,r).identity,r.mediaIdentity);
 assert.equal(r.bili.phase,'submitted');assert.equal(r.submissionAttempted,true);
 const saved=r.mediaIdentity;
 fs.writeFileSync(r.out,'OTHER');fs.utimesSync(r.out,l.stamp,l.stamp);
 await assert.rejects(checkRestoredClip(l.root,r),/替换/);
 assert.equal(r.mediaIdentity,saved);
});

test('B5 · a damaged identity cannot fall back to legacy size checks',async t=>{
 const l=fixture(t),r=await l.clip('test');
 for(const mediaIdentity of ['',null,undefined,'broken']){
  assert.throws(()=>checkClip(l.root,{...r,mediaIdentity}),/替换/);
 }
 delete r.mediaIdentity;
 assert.throws(()=>checkClip(l.root,r),/替换/);
});

test('B5 · pin both legacy forms before any file selection, including later paused songs',async t=>{
 const l=fixture(t),rows=await Promise.all(['a','b','c'].map(l.clip));
 for(const r of rows){delete r.mediaIdentity;delete r.mediaDigest}
 delete rows[1].mediaBytes;
 const first=queue(l,rows,(cmd,a,q)=>{if(cmd==='choose')q.pause()});
 await first.q.dispatch(rows);
 assert.deepEqual(rows.map(phase),['ready','queued','queued']);
 assert.ok(first.saves[0].every(r=>r.mediaIdentity&&r.mediaBytes===5));
 const resumed=structuredClone(rows);l.swap(resumed[2]);
 const next=queue(l,resumed);await next.q.dispatch(next.q.waiting,{resume:true});
 assert.deepEqual(resumed.map(phase),['ready','ready','blocked']);
 assert.equal(next.calls.filter(x=>x==='choose').length,1);
});

for(const swap of [false,true])test('B5 · explicit manual resend keeps the old identity · '+(swap?'swapped':'unchanged'),async t=>{
 const l=fixture(t),r=await l.clip('resend'),original=r.mediaIdentity;
 const first=queue(l,[r]);await first.q.dispatch([r],{publish:{autoPublish:false}});
 assert.equal(phase(r),'ready');
 assert.throws(()=>first.q.reset(r,true),/关闭/);
 first.q.closed(r.id);
 assert.throws(()=>first.q.reset(r,false),/确认/);
 first.q.reset(r,true);
 assert.equal(r.mediaIdentity,original);
 if(swap)l.swap(r);
 const resumed=structuredClone(r),next=queue(l,[resumed]);
 await next.q.dispatch([resumed],{publish:{autoPublish:true}});
 assert.equal(resumed.mediaIdentity,original);
 assert.equal(resumed.publish.autoPublish,false);
 assert.equal(phase(resumed),swap?'blocked':'ready');
 assert.equal(next.calls.filter(x=>x==='choose').length,swap?0:1);
 assert.equal(next.calls.includes('submit'),false);
});

for(const when of ['open','choose','audit','unchanged'])test('B5 · automatic submission guard · '+when,async t=>{
 const l=fixture(t),r=await l.clip('test');
 const {q,calls}=queue(l,[r],(cmd,a)=>{if((cmd==='page'?a.op:cmd)===when)l.swap(r)});
 await q.dispatch([r],{automatic:true,publish:{autoPublish:true}});
 assert.equal(calls.includes('choose'),when!=='open');
 assert.equal(calls.includes('submit'),when==='unchanged');
 assert.equal(phase(r),when==='open'?'blocked':when==='unchanged'?'submitted':'review');
});

for(const mode of ['afterExport','afterUpload'])for(const swapped of [true,false])
 test('B5 · '+mode+' · before the second output finishes · '+(swapped?'swapped':'unchanged'),async t=>{
  const l=fixture(t),state={rows:[]},calls=[];
  const manager=new Retention({root:l.root,state,native:async command=>{
   calls.push(command);
   if(command==='recordIdentity')return 'fake-token';
   assert.equal(command,'recordRecycle');return true;
  }});
  const ticket=await manager.capture({file:l.original,owned:true,startedAt:Date.now()-1000,mode,upload:true});
  assert.ok(ticket);
  const a=await l.clip('a');state.rows.push(a);
  if(swapped)l.swap(a);
  state.rows.push(await l.clip('b'));
  await manager.finish(ticket,{total:2,skipped:0,outputs:state.rows});
  if(mode==='afterUpload'){
   if(!swapped)assert.equal(manager.latest.status,'waiting');
   for(const row of state.rows)Object.assign(row,{uploaded:true,publishBatch:'local',bili:{updated:new Date().toISOString(),phase:'ready'}});
   await manager.uploaded(state.rows);
  }
  assert.equal(manager.latest.status,swapped?'retained':'recycled');
  if(swapped)assert.match(manager.latest.reason,/替换/);
  assert.deepEqual(calls,swapped?['recordIdentity']:['recordIdentity','recordRecycle']);
  assert.equal(fs.readFileSync(l.original,'utf8'),'fake-source');
 });

const csc=path.join(process.env.SystemRoot||'C:\\Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe');
test('B5 · native read lock matches Node timestamps and Unicode paths without blocking a reader',
 {skip:process.platform!=='win32'||!fs.existsSync(csc)?'需要 Windows .NET Framework 编译器':false},async t=>{
  const l=fixture(t),r=await l.clip('【IIDX34】 单曲 ①');
  const source=l.filename('Identity.cs'),runner=l.filename('Identity.exe');
  const run=(exe,args)=>{
   const p=require('node:child_process').spawnSync(exe,args,{cwd:l.root,windowsHide:true,timeout:20000,encoding:'utf8',
    env:{...process.env,TEMP:l.root,TMP:l.root}});
   assert.ifError(p.error);assert.equal(p.status,0,p.stdout+' '+p.stderr);
   return p.stdout.trim();
  };
  fs.writeFileSync(source,`using System;
using System.IO;
namespace IIDX {
 static class IdentityTest {
  public static void Main(string[] args){
   string file=args[0];
   using(var stream=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read)){
    Console.WriteLine(Recycle.UploadIdentity(stream.SafeFileHandle,file));
    using(var reader=File.OpenRead(file)){
     if(reader.ReadByte()<0)throw new Exception("reader failed");
    }
    try{
     using(var writer=new FileStream(file,FileMode.Open,FileAccess.Write,FileShare.ReadWrite)){}
     throw new Exception("writer was not blocked");
    }catch(IOException){}
    try{
     File.Move(file,file+".moved");
     throw new Exception("rename was not blocked");
    }catch(IOException){}
   }
   using(var writer=new FileStream(file,FileMode.Open,FileAccess.Write,FileShare.ReadWrite)){}
  }
 }
}`,{flag:'wx'});
  run(csc,['/nologo','/platform:x64','/codepage:65001','/target:exe','/reference:System.Security.dll',
   '/out:'+runner,path.resolve(__dirname,'../desktop/Recycle.cs'),source]);
  assert.equal(run(runner,[r.out]),r.mediaIdentity);
  l.swap(r);
  const replacement=snapshotClip(r.out);
  assert.notEqual(replacement.identity,r.mediaIdentity);
  assert.equal(run(runner,[r.out]),replacement.identity);
 });
