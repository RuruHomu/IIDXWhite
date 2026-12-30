'use strict';
const fs=require('node:fs'),path=require('node:path'),test=require('node:test'),assert=require('node:assert/strict');
const {DeliveryQueue,phase,meta,fingerprint,fileFor,newExports}=require('../../bili.cjs');
const {confirmed}=require('../../bili-form.cjs');
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'iidx-test-'));
fs.mkdirSync(path.join(root,'clips'));
const sample={...require('./sample.cjs'),f:path.join(root,'input.mp4'),out:path.join(root,'clips','mock.mp4')};
const second=path.join(root,'clips','mock-second.mp4');
for(const f of [sample.f,sample.out,second])fs.writeFileSync(f,'Mock media for queue tests.');
test.after(()=>{
 for(const f of [sample.f,sample.out,second])fs.unlinkSync(f);
 fs.rmdirSync(path.join(root,'clips'));fs.rmdirSync(root);
});
const delivery=[{key:'demo-song-SPL|1|1234|23'}];
const success={phase:'uploaded',form:true,flags:{title:true,category:true,desc:true,tags:true,declaration:true,group:true,quiet:true},missing:[]};
function rig({host,receipts=[],rows}={}){
 const sent=[],events=[],saves=[];
 rows??=[{...sample,id:'1'},{...sample,id:'2',score:'2101',out:second}];
 let chosen=false;
 const mock=async(cmd,data)=>{
  sent.push([cmd,data.id]);
  if(cmd==='open')chosen=false;
  if(cmd==='choose')chosen=true;
  const answer=host?.(cmd,data,chosen);
  if(answer!=null)return answer;
  if(cmd==='page')return chosen?success:{phase:'ready'};
  return true;
 };
 const q=new DeliveryQueue({state:{rows},root,save:()=>saves.push(structuredClone(rows)),log:t=>events.push(t),
  meta,host:mock,timing:{pollMs:1,stepMs:15,maxMs:50,formMs:15,settle:0},receipts});
 return {q,sent,events,saves,rows};
}
test('sample metadata leaves collection off until explicitly selected',()=>{
 const m=meta(sample);
 assert.equal(m.group,'');assert.equal(m.category,'游戏');assert.equal(m.quiet,false);
 assert.equal(m.declaration,'内容无需标注');assert.equal(m.autoPublish,false);
 assert.equal(m.title,"【IIDX34】Demo's Mix SPL HC");
 assert.equal(m.desc,["曲名：Demo's Mix","难度：SPL 11 级","通关：HARD CLEAR","DJ LEVEL：A",
  "EX SCORE：1234","BP：23","设备：凤凰台","手法：1P 手首皿","日期：2025-01-01"].join('\n'));
 assert.deepEqual(m.tags,['IIDX','BEMANI','音游','beatmania','手元']);
 assert.equal(meta({...sample,level:12,lamp:2,chart:'SPH'}).group,'');
 assert.equal(meta({...sample,level:12,lamp:2,chart:'SPH'},{join:true,group:'IIDX-12'}).group,'IIDX-12');
 assert.equal(meta({...sample,level:9,lamp:3}).group,'');
 assert.match(meta({...sample,level:9,lamp:3,bp:0}).desc,/BP：0/);
 assert.equal(meta({...sample,dan:'SP 十段'}).group,'');
 assert.equal(fingerprint(sample),delivery[0].key);
});
test('never enqueue past outputs, unconfirmed rows or reported sends from different runs',()=>{
 const {rows}=rig();
 const all=[...rows,{id:'no'},{id:'done',out:'old',uploaded:true},{id:'used',out:'old',bili:{phase:'queued'}}];
 assert.deepEqual(newExports(all,new Set(['1'])),[rows[1]]);
});
test('select once per song, persist before transfer and verify before ready',async()=>{
 const {q,rows,saves,sent}=rig();
 await q.dispatch(rows);
 assert.deepEqual(rows.map(phase),['ready','ready']);
 assert.deepEqual(sent.filter(([c])=>c==='choose'),[['choose','1'],['choose','2']]);
 assert.equal(saves.find(v=>phase(v[0])==='sending')[0].uploaded,undefined);
 assert.equal(saves.find(v=>phase(v[0])==='checking')[0].uploaded,true);
 await assert.rejects(q.dispatch([rows[0]]),/上传记录/);
 await q.verify(rows[0]);assert.equal(sent.filter(([c])=>c==='choose').length,2);
});
test('never auto-retry when the selection result is unknown, even after restart',async()=>{
 const {q,rows,sent}=rig({host:cmd=>{if(cmd==='choose')throw Error('network')}});
 await q.dispatch(rows);
 assert.deepEqual(rows.map(phase),['uncertain','queued']);assert.ok(!rows[0].uploaded);
 assert.equal(sent.filter(([c])=>c==='choose').length,1);
 const old=rig({rows:structuredClone(rows)});
 await old.q.dispatch(old.q.waiting,{resume:true});
 assert.equal(old.sent.length,0);assert.equal(old.q.view.check,1);
 old.q.handled(old.rows[0]);await old.q.dispatch(old.q.waiting,{resume:true});
 assert.deepEqual(old.rows.map(phase),['done','ready']);
});
test('recover distinct interrupted states, legacy flag does not count as completion',()=>{
 const rows=['opening','sending','checking'].map((p,i)=>({...sample,id:String(i),bili:{phase:p}}));
 rows.push({...sample,id:'legacy',uploaded:true});
 const {q}=rig({rows});
 assert.deepEqual(rows.map(phase),['queued','uncertain','review','uncertain']);
 assert.equal(q.view.check,3);
 assert.equal(q.waiting.length,1);
});
test('100 percent is not the explicit upload-ready signal',async()=>{
 let calls=0,shown=[];
 await confirmed(async()=>++calls<3?{phase:'sending',percent:100}:success,v=>shown.push(v),{maxMs:150,pollMs:2});
 assert.equal(calls,3);assert.deepEqual(shown,[100]);
 await assert.rejects(confirmed(async()=>({phase:'sending',percent:100}),()=>{},{maxMs:5,pollMs:1}),/超时/);
 await assert.rejects(confirmed(async()=>({phase:'ready'}),()=>{},{maxMs:50,startMs:5,pollMs:1}),/未读到/);
});
test('profile needs login, no file sent until explicit resume',async()=>{
 let auth=false;
 const {q,rows,sent}=rig({host:cmd=>cmd==='page'&&!auth?{phase:'login'}:null});
 await q.dispatch(rows);assert.deepEqual(rows.map(phase),['login','queued']);
 assert.ok(!sent.find(([c])=>c==='choose'));
 auth=true;
 await q.dispatch(q.waiting,{resume:true});assert.deepEqual(rows.map(phase),['ready','ready']);
});
test('pause after first selection keeps remaining queue on disk',async()=>{
 let paused=false;
 const {q,rows}=rig({host:cmd=>{if(cmd==='choose'&&!paused){paused=true;q.pause()}}});
 await q.dispatch(rows);
 assert.deepEqual(rows.map(phase),['ready','queued']);
 await q.dispatch(q.waiting,{resume:true});
 assert.deepEqual(rows.map(phase),['ready','ready']);
});
test('a previous receipt prevents duplicate reanalysis without changing lamps',async()=>{
 const {q,rows,sent}=rig({receipts:delivery});
 await q.dispatch([rows[0]]);assert.equal(phase(rows[0]),'duplicate');
 assert.equal(sent.length,0);assert.ok(!rows[0].uploaded);
 assert.throws(()=>q.reset(rows[0],false),/确认/);
 q.reset(rows[0],true);assert.equal(sent.length,0);
 await q.dispatch([rows[0]]);assert.equal(phase(rows[0]),'ready');
 assert.throws(()=>q.reset(rows[0],true),/关闭/);
});
test('an inconsistent group or unverified quiet checkbox stops the rest of the queue',async()=>{
 const {q,rows}=rig({host:(cmd,data,chosen)=>cmd==='page'&&chosen?
  {...success,flags:{...success.flags,group:false,quiet:false}}:null});
 await q.dispatch(rows,{publish:{join:true,group:'IIDX-11',quiet:true}});assert.deepEqual(rows.map(phase),['review','queued']);
 assert.match(rows[0].note,/IIDX-11/);assert.match(rows[0].note,/此稿件不生成更新推送/);
 assert.equal(rows[0].uploaded,true);
});
test('never select a source recording, temporary file or changed output',()=>{
 assert.equal(fileFor(root,sample),fs.realpathSync(sample.out));
 assert.throws(()=>fileFor(root,{out:sample.f}),/成片目录/);
 assert.throws(()=>fileFor(root,{...sample,mediaBytes:2}),/大小/);
 assert.throws(()=>fileFor(root,{out:path.join(root,'clips','missing.mp4')}),/找不到/);
});
test('explicit server failure or a closed tab leaves no confirmed flag',async()=>{
 for(const state of ['failed','outside','closed','ambiguous']){
  const {q,rows}=rig({host:(cmd,args,chosen)=>cmd==='page'&&chosen?{phase:state}:null});
  await q.dispatch(rows);assert.equal(phase(rows[0]),'uncertain');
  assert.ok(!rows[0].uploaded);assert.equal(phase(rows[1]),'queued');
 }
});

test('U9 a stalled login times out to unverified, reopening never selects a file',async t=>{
 let now=Date.now(),stall=true;
 t.mock.method(Date,'now',()=>now);
 const {q,sent,events}=rig({host:cmd=>{
  if(cmd==='page'&&stall){now+=61000;return {phase:'loading'}}
 }});
 await q.login();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(q.view.auth,'unknown');
 assert.ok(events.some(line=>line.includes('未确认投稿入口')));
 stall=false;
 await q.login();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(q.view.auth,'ready');
 assert.deepEqual(sent.map(x=>x[0]),['open','page','open','page']);
});
