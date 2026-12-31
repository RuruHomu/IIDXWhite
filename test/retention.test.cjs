'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {Retention,retentionMode}=require('../retention.cjs');
const {DeliveryQueue}=require('../bili.cjs');
const {clearResults}=require('../work.cjs');

// The mock has no way to recycle a path. All the files below are new,
// uniquely named fixtures. The opt-in Windows test runs separately.
function lab(t){
 const base=path.resolve(__dirname,'../.verify/beta3/retention');
 fs.mkdirSync(base,{recursive:true});
 assert.equal(fs.realpathSync.native(base).toLowerCase(),base.toLowerCase());
 const dir=fs.mkdtempSync(path.join(base,'unit-')),root=path.join(dir,'data');
 fs.mkdirSync(path.join(root,'clips'),{recursive:true});
 const ledger=path.join(root,'retention.json');
 const made=new Set([ledger]),folders=new Set([dir,root,path.join(root,'clips')]);
 function make(file,data='fake-only'){
  assert.ok(file.startsWith(dir+path.sep));
  const parent=path.dirname(file);
  if(!folders.has(parent)){fs.mkdirSync(parent);folders.add(parent)}
  fs.writeFileSync(file,data,{flag:'wx'});made.add(file);return file;
 }
 t.after(()=>{
  for(const file of made){
   if(fs.existsSync(file))fs.unlinkSync(file);
  }
  for(const folder of [...folders].reverse())fs.rmdirSync(folder);
 });
 const calls=[],logs=[],tokens=new Map();
 const opts={root,state:{rows:[],pending:[]},log:s=>logs.push(s),cancelled:()=>!!opts.stop,
  async native(cmd,args){
   calls.push([cmd,args]);
   if(cmd==='recordIdentity'){
    assert.ok(made.has(args.file));assert.ok(args.file.startsWith(dir+path.sep));
    const token=randomUUID();tokens.set(args.id,token);return token;
   }
   assert.equal(cmd,'recordRecycle');
   assert.deepEqual(Object.keys(args).sort(),['id','mode','token']);
   assert.equal(args.token,tokens.get(args.id));
   const intent=JSON.parse(fs.readFileSync(ledger)).records.find(r=>r.id===args.id);
   assert.equal(intent.status,'recycling');
   assert.equal('token' in intent,false);
   return true;
  }};
 const start=()=>new Retention(opts);
 function source(name=randomUUID()){
  const startedAt=Date.now()-2000,file=make(path.join(dir,name,'整场.mkv'));
  return {file,startedAt,owned:true,mode:'afterExport',upload:true};
 }
 function clip(src){
  const id=randomUUID(),out=make(path.join(root,'clips',id+'.mp4'));
  const row={f:src.file,id,out,ok:true,sure:true,mediaBytes:fs.statSync(out).size};
  opts.state.rows.push(row);return row;
 }
 function stage(row,phase){
  row.publishBatch??=randomUUID();
  const queue=new DeliveryQueue({root,state:opts.state,meta:()=>({title:'模拟成片'}),save(){},log(){},
   host:()=>assert.fail('real upload not permitted')});
  queue.transition(row,phase);return row;
 }
 async function pending(n=2){
  const s=source();s.mode='afterUpload';
  const manager=start(),ticket=await manager.capture(s);
  const outputs=Array.from({length:n},()=>clip(s));
  await manager.finish(ticket,{total:n,skipped:0,outputs});
  assert.equal(manager.latest.status,'waiting');
  return {s,manager,outputs};
 }
 return {ledger,root,dir,calls,logs,opts,source,start,clip,make,made,stage,pending,
  recycled:()=>calls.filter(([cmd])=>cmd==='recordRecycle').length};
}
test('B01/B02 · keep is the only fallback, foreign tasks and disabled uploads remain untouched',async t=>{
 for(const bad of [null,undefined,0,{},true,'delete','afterupload','keep'])assert.equal(retentionMode(bad),'keep');
 for(const mode of ['afterExport','afterUpload'])assert.equal(retentionMode(mode),mode);
 const l=lab(t),r=l.start(),s=l.source();
 for(const choices of [{mode:'keep'},{mode:'legacy'},{owned:false},{mode:'afterUpload',upload:false}]){
  assert.equal(await r.capture({...s,...choices}),null);
 }
 const row=l.stage(l.clip(s),'submitted');
 await r.uploaded([row]);await r.finish({}, {total:1,skipped:0,outputs:[row]});
 assert.equal(l.calls.length,0);
 assert.equal(l.start().latest.status,'retained');
 assert.match(l.start().latest.reason,/未开启上传/);
 assert.ok(fs.existsSync(s.file));
});
test('B02 · unavailable private bridge, wrong start information and failed identity are safe',async t=>{
 const l=lab(t),s=l.source();
 l.opts.native=null;
 assert.equal(await l.start().capture(s),null);
 l.opts.native=async()=>{throw Error('文件被占用')};
 assert.equal(await l.start().capture({...s,startedAt:null}),null);
 assert.equal(await l.start().capture(s),null);
 assert.match(l.start().latest.reason,/占用/);
 assert.ok(fs.existsSync(s.file));
});
test('B03/B08 · two songs and a normal skip are independent of a failed same-name recording',async t=>{
 const l=lab(t),r=l.start(),a=l.source(),b=l.source();
 const ta=await r.capture(a),tb=await r.capture(b),one=l.clip(a);
 assert.equal(l.recycled(),0);
 await r.finish(tb,{total:1,skipped:0,outputs:[],issue:'编码失败'});
 assert.equal(l.recycled(),0);
 const report={total:3,skipped:1,outputs:[one,l.clip(a)]};
 await Promise.all([r.finish(ta,report),r.finish(ta,report)]);
 assert.equal(l.recycled(),1);
 assert.deepEqual(r.history.map(x=>[x.file,x.status,x.total]),[[a.file,'recycled',2],[b.file,'retained',1]]);
 assert.equal(r.latest.confirmed,2);
 assert.equal(l.start().latest.status,'recycled');
 for(const row of report.outputs)assert.ok(fs.existsSync(row.out));
 assert.equal('token' in r.latest,false);
 assert.equal('token' in JSON.parse(fs.readFileSync(l.ledger)).records[0],false);
});
test('B04 · keep on zero output, cancellation, scan errors, omitted candidates and failed output checks',async t=>{
 const l=lab(t),r=l.start();
 for(const issue of ['没有出片','全被过滤','不全','取消','扫描异常','解码失败','疑似漏识别','导出失败','警告','重复','清单缺项','伪造记录']){
  const s=l.source(),ticket=await r.capture(s),outputs=[];
  if(!['没有出片','全被过滤'].includes(issue))outputs.push(l.clip(s));
  const report={total:outputs.length,skipped:0,outputs};
  switch(issue){
   case '全被过滤':report.total=report.skipped=2;break;
   case '不全':report.total=2;break;
   case '取消':l.opts.stop=true;break;
   case '警告':outputs[0].edit={warning:'未通过'};break;
   case '重复':outputs.push(outputs[0]);report.total++;break;
   case '清单缺项':l.clip(s);break;
   case '伪造记录':outputs[0]={...outputs[0]};break;
   case '没有出片':break;
   default:report.issue=issue;
  }
  await r.finish(ticket,report);l.opts.stop=false;
  assert.equal(r.latest.status,'retained',issue);
  assert.ok(fs.existsSync(s.file));
 }
 assert.equal(l.recycled(),0);
});
test('B05 · only confirmed final phases count, even when uploaded is true',async t=>{
 const l=lab(t),{manager,outputs}=await l.pending(1);
 const [row]=outputs;
 for(const phase of ['','queued','opening','login','sending','checking','blocked','uncertain','review',
   'duplicate','done','prepared','cover','submitting','unconfirmed','unknown']){
  l.stage(row,phase);row.uploaded=true;
  await manager.uploaded(outputs);
  assert.equal(manager.latest.confirmed,0,phase);assert.equal(l.recycled(),0);
 }
 l.stage(row,'ready');row.uploaded=false;
 await manager.uploaded(outputs);assert.equal(l.recycled(),0);
 row.uploaded=true;delete row.bili.updated;
 await manager.uploaded(outputs);assert.equal(l.recycled(),0);
 l.stage(row,'ready');delete row.publishBatch;
 await manager.uploaded(outputs);assert.equal(l.recycled(),0);
});
test('B06 · resume across restarts, original page verification, exact receipt set and no replay',async t=>{
 const l=lab(t),{manager,outputs:[one,two]}=await l.pending();
 await manager.uploaded([l.stage(one,'ready'),l.stage(two,'review')]);
 assert.equal(manager.latest.confirmed,1);assert.equal(l.recycled(),0);
 l.opts.state=structuredClone(l.opts.state);
 const resumed=l.start(),[a,b]=l.opts.state.rows;
 assert.equal(resumed.latest.confirmed,1);
 await resumed.uploaded([two]); // stale object from a previous process
 assert.equal(l.recycled(),0);
 l.stage(b,'submitted');
 await Promise.all([resumed.uploaded([b]),resumed.uploaded([a,b])]);
 assert.equal(l.recycled(),1);assert.equal(resumed.latest.status,'recycled');
 await l.start().uploaded([a,b]);assert.equal(l.recycled(),1);
});
test('B06 · revalidate earlier confirmations after reset, new review, handled and clearing',async t=>{
 const l=lab(t);
 for(const change of ['reset','review','handled','clear','removed','duplicateId','differentAck']){
  const {manager,outputs:[one,two]}=await l.pending();
  await manager.uploaded([l.stage(one,'submitted')]);assert.equal(manager.latest.confirmed,1);
  if(change==='reset'){one.uploaded=false;one.bili={phase:'',allowResend:true}}
  if(change==='review')l.stage(one,'review');
  if(change==='handled')l.stage(one,'done');
  if(change==='clear')clearResults(l.opts.state,null);
  if(change==='removed')l.opts.state.rows=l.opts.state.rows.filter(r=>r!==one);
  if(change==='duplicateId')l.opts.state.rows.push({...one});
  if(change==='differentAck')one.publishBatch=randomUUID();
  await manager.uploaded([l.stage(two,'ready')]);assert.equal(l.recycled(),0,change);
 }
});
test('B06 · notifications never count a different file, untouched rows or a saved Boolean alone',async t=>{
 const l=lab(t),{manager,outputs:[a,b]}=await l.pending();
 l.stage(a,'ready');l.stage(b,'ready');
 await manager.uploaded([l.clip(l.source())]);assert.equal(l.recycled(),0);
 await manager.uploaded([a]);assert.equal(l.recycled(),0);
 await manager.uploaded([b]);assert.equal(l.recycled(),1);
});
test('B06 · interruption before dispatch returns retains the first persisted receipt',async t=>{
 const l=lab(t),{manager,outputs:[one,two]}=await l.pending();
 const offlineQueue=(owner)=>new DeliveryQueue({root:l.root,state:l.opts.state,
  meta:()=>({title:'模拟稿件'}),log(){},host:()=>assert.fail('real upload not permitted'),save:()=>owner.observe()});
 const queue=offlineQueue(manager);
 one.publishBatch=two.publishBatch=randomUUID();
 queue.transition(one,'ready');queue.transition(two,'sending');
 assert.equal(l.recycled(),0);assert.equal(manager.latest.confirmed,1);
 l.opts.state=structuredClone(l.opts.state);
 const resumed=l.start(),next=offlineQueue(resumed),[a,b]=l.opts.state.rows;
 assert.equal(b.bili.phase,'uncertain');assert.equal(resumed.latest.confirmed,1);
 next.transition(b,'ready');
 assert.equal(resumed.latest.confirmed,2);assert.equal(l.recycled(),0);
 await resumed.uploaded([two]);assert.equal(l.recycled(),0);
 await resumed.uploaded([b]);assert.equal(l.recycled(),1);
 assert.equal(a.bili.phase,'ready');
});
test('B05/B08 · manual acknowledgement and reset revoke a receipt without initiating cleanup',async t=>{
 const l=lab(t),{manager,outputs:[one,two]}=await l.pending();
 const queue=new DeliveryQueue({root:l.root,state:l.opts.state,log(){},save:()=>manager.observe()});
 one.publishBatch=two.publishBatch=randomUUID();
 queue.transition(one,'ready');queue.transition(two,'ready');
 assert.equal(manager.latest.confirmed,2);assert.equal(l.recycled(),0);
 queue.handled(one);assert.equal(manager.latest.confirmed,1);
 queue.reset(two,true);assert.equal(manager.latest.confirmed,0);
 assert.equal(l.start().latest.confirmed,0);assert.equal(l.recycled(),0);
});
test('B07 · preserve on same-name replacement, write, link, missing target or changing a clip',async t=>{
 const l=lab(t);
 for(const kind of ['replace','append','link','missing','clip']){
  const {s,manager,outputs:[row]}=await l.pending(1);
  if(kind==='replace'||kind==='missing'){
   const old=s.file+'.old';fs.renameSync(s.file,old);l.made.add(old);
   if(kind==='replace')l.make(s.file);
  }
  if(kind==='link'){const link=s.file+'.link';fs.linkSync(s.file,link);l.made.add(link)}
  if(kind==='append')fs.appendFileSync(s.file,'+');
  if(kind==='clip')fs.appendFileSync(row.out,'+');
  await manager.uploaded([l.stage(row,'ready')]);
  assert.equal(manager.latest.status,'retained',kind);assert.equal(l.recycled(),0);
 }
});
test('B07 · inability to recycle and uncertain native response are terminal, no fallback',async t=>{
 const l=lab(t),original=l.opts.native;
 let attempts=0;
 for(const message of ['回收站不可用','EACCES','应用窗口未响应','']){
  l.opts.native=async (cmd,args)=>{
   if(cmd==='recordIdentity')return original(cmd,args);
   attempts++;
   if(message==='EACCES')throw Object.assign(Error(message),{code:message});
   if(message)throw Error(message);
   return null;
  };
  const {s,manager,outputs:[row]}=await l.pending(1);
  const count=attempts;
  await manager.uploaded([l.stage(row,'ready')]);await l.start().uploaded([row]);
  assert.equal(attempts,count+1);assert.ok(fs.existsSync(s.file));
  assert.equal(manager.latest.status,['回收站不可用','EACCES'].includes(message)?'retained':'unknown');
  if(message==='EACCES')assert.match(manager.latest.reason,/权限/);
 }
});
test('B08 · interrupted scans and consumed native intents are never replayed',async t=>{
 const l=lab(t),s=l.source(),manager=l.start();
 await manager.capture(s);
 assert.equal('token' in JSON.parse(fs.readFileSync(l.ledger)).records[0],false);
 assert.equal(l.start().latest.status,'retained');
 const initial=l.opts.native;
 let check;
 l.opts.native=async (cmd,args)=>{
  if(cmd==='recordRecycle')check=l.start().latest;
  return initial(cmd,args);
 };
 const batch=await l.pending(1);
 await batch.manager.uploaded([l.stage(batch.outputs[0],'ready')]);
 assert.equal(check.status,'unknown');assert.equal(l.recycled(),1);
});
test('B08 · parallel waiting recordings with identical base names are never pooled',async t=>{
 const l=lab(t),m=l.start(),a=l.source(),b=l.source();
 a.mode=b.mode='afterUpload';
 const first=await m.capture(a),second=await m.capture(b);
 const x=l.clip(a),y=l.clip(a),z=l.clip(b);
 await m.finish(first,{total:2,skipped:0,outputs:[x,y]});
 await m.finish(second,{total:1,skipped:0,outputs:[z]});
 await m.uploaded([l.stage(x,'ready'),l.stage(z,'ready')]);
 assert.equal(l.recycled(),1);
 assert.equal(m.history.find(r=>r.file===b.file).status,'recycled');
 assert.equal(m.history.find(r=>r.file===a.file).confirmed,1);
 await m.uploaded([l.stage(y,'submitted')]);
 assert.equal(l.recycled(),2);assert.ok(m.history.every(r=>r.status==='recycled'));
 assert.equal(new Set(l.calls.filter(([cmd])=>cmd==='recordRecycle').map(([,args])=>args.id)).size,2);
});
test('B08 · subsequent choices cannot change this session or retroactively reclaim an old export',async t=>{
 const l=lab(t),manager=l.start(),s=l.source(),prior=l.clip(s);
 const ticket=await manager.capture(s);
 await manager.finish(ticket,{total:1,skipped:0,outputs:[prior]});
 assert.equal(l.recycled(),0);assert.equal(manager.latest.status,'retained');
 const other=l.source();other.mode='afterUpload';
 const next=await manager.capture(other),row=l.clip(other);
 other.mode='afterExport';other.upload=false;
 await manager.finish(next,{total:1,skipped:0,outputs:[row]});
 assert.equal(manager.latest.mode,'afterUpload');assert.equal(l.recycled(),0);
 await manager.uploaded([l.stage(row,'ready')]);assert.equal(l.recycled(),1);
});
test('B08 · external ledger edits or corruption disable cleanup without overwriting evidence',async t=>{
 const l=lab(t),{manager,outputs:[row]}=await l.pending(1);
 const original=JSON.parse(fs.readFileSync(l.ledger));original.records[0].total=0;
 const damaged=JSON.stringify(original);fs.writeFileSync(l.ledger,damaged);
 await manager.uploaded([l.stage(row,'submitted')]);
 assert.equal(manager.latest.status,'unknown');assert.equal(l.recycled(),0);
 const restart=l.start();await restart.uploaded([row]);
 assert.equal(restart.latest.status,'unknown');assert.equal(l.recycled(),0);
 assert.equal(fs.readFileSync(l.ledger,'utf8'),damaged);
});
