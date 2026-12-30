'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const cp=require('node:child_process'),readline=require('node:readline');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {Batch,clearable,loadPractice,openFolder}=require('../work.cjs');
const app=path.resolve(__dirname,'..'),main=path.join(app,'assistant.cjs');
const fixture=require('../songs.json').find(r=>r.chart==='SPL'&&r.title==="Flash Back 90's");
const defaults=require('../areas.json'),day='2026-08-31';
const write=(file,obj)=>fs.writeFileSync(file,JSON.stringify(obj));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));

// Every child has its own storage. Native commands are answered over its private
// pipe, so login and upload scenarios cannot launch Edge or send a real file.
function sandbox(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'iidx-qa-'));
 const home=path.join(tmp,'模拟数据 双空格  ☆');
 fs.mkdirSync(path.join(home,'clips'),{recursive:true});
 const children=new Set();
 t.after(async()=>{
  for(const close of children)await close();
  if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('iidx-qa-'))
   fs.rmSync(tmp,{recursive:true,force:true,maxRetries:4,retryDelay:100});
 });
 const env=local=>({...process.env,IIDX_HEADLESS:'1',IIDX_DESKTOP:'1',IIDX_DATA:home,
   IIDX_NO_UPLOAD:local?'1':'0',IIDX_TEST:'',IIDX_OBS_CASE:'',IIDX_SELFTEST:''});
 const f=(...parts)=>path.join(home,...parts);
 async function launch({local=true,host=()=>{throw Error('未允许的模拟命令')}}={}){
  const child=cp.spawn(process.execPath,[main],{cwd:app,env:env(local),windowsHide:true,stdio:'pipe'});
  const pending=new Map(),commands=[];let seq=0,err='';
  const closed=once(child,'close');
  async function close(){if(child.exitCode==null)child.stdin.end();await closed;children.delete(close)}
  children.add(close);
  child.stderr.setEncoding('utf8').on('data',s=>{err+=s});
  child.on('exit',()=>{
   for(const fn of pending.values())fn(Error('引擎提前退出 '+err.slice(-480)));
   pending.clear();
  });
  function wait(id){
   return new Promise((ok,bad)=>{
    const timer=setTimeout(()=>{pending.delete(id);bad(Error('服务超时 '+id+' '+err.slice(-300)))},15000);
    pending.set(id,(e,v)=>{clearTimeout(timer);pending.delete(id);if(e)bad(e);else ok(v)});
   });
  }
  const send=packet=>child.stdin.write(JSON.stringify(packet)+'\n');
  const ready=wait(0);
  readline.createInterface({input:child.stdout}).on('line',line=>{
   if(!line.startsWith('@iidx@'))return;
   const msg=JSON.parse(line.slice(6));
   if(msg.t==='started')pending.get(0)?.();
   if(msg.t==='reply')pending.get(msg.id)?.(msg.error&&Error(msg.error),msg.value);
   if(msg.t==='native'){
    const {command,args,seq}=msg;
    commands.push({command,args});
    try{send({t:'answer',seq,value:host(command,args)})}
    catch(e){send({t:'answer',seq,error:e.message})}
   }
  });
  await ready;
  const api=(op,body={})=>{
   const id=++seq,result=wait(id);
   send({t:'api',id,body:{op,...body}});
   return result;
  };
  const until=async(predicate=v=>!v.busy)=>{
   const start=Date.now();let v;
   do{
    v=await api('view');if(predicate(v))return v;
    await delay(25);
   }while(Date.now()-start<20000);
   throw Error('等待超时 '+JSON.stringify({busy:v.busy,p:v.progress,queue:v.delivery,notice:v.notice}));
  };
  return {api,commands,close,until,closed:id=>send({t:'closed',id})};
 }
 return {home,f,launch,env};
}

test('R1 · 只接受有升灯证据的谱面和合格段位，未知不按 NO PLAY 处理',t=>{
 const {env}=sandbox(t);
 const base={...fixture,lamp:1,prev:0};
 const cases=[
  [{},{},/^保留$/],[{level:12},{},/^保留$/],[{prev:1},{},/没有升灯/],
  [{prev:2},{},/没有升灯/],[{lamp:0},{},/未白/],
  [{prev:1,lamp:2},{[base.key]:1},/^保留$/],
  [{prev:2,lamp:3,level:4},{[base.key]:2},/等级不符/],
  [{level:10},{},/等级不符/],[{level:9,lamp:2},{},/等级不符/],
  [{},{[base.key]:1},/已记录/],[{},{[base.key]:3},/已记录/],
  [{},{[base.key.replace('SPL','SPA')]:3},/^保留$/],
  [{prev:-1,improved:true},{},/^保留$/],[{prev:1,improved:true},{},/没有升灯/],
  ...[-1,undefined,null,false,'',0.5].map(prev=>[{prev},{},/未能确认升灯/]),
  [{key:''},{},/曲名|谱面/],[{chart:'??'},{},/曲名|谱面/],
  [{conflict:true},{},/灯色/],[{lamp:-1},{},/灯色/],
  [{dan:'十段',pass:true},{},/^保留$/],[{dan:'十段',pass:false},{},/未合格/]
 ];
 const data=cases.map(([r,h])=>[{...base,...r},h]);
 const js="const {decide}=require('./assistant.cjs'); const cases=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(JSON.stringify(cases.map(args=>decide(...args))))";
 const values=JSON.parse(cp.execFileSync(process.execPath,['-e',js],{cwd:app,input:JSON.stringify(data),windowsHide:true,env:env(true),encoding:'utf8'}));
 assert.equal(values.length,cases.length);
 values.forEach((s,i)=>assert.match(s,cases[i][2],JSON.stringify([i,cases[i][0],s])));
});

test('U2 · 迁移旧档、确认清空，再启动保留统计、所有文件、上传凭据和待办',async t=>{
 const {f,launch}=sandbox(t);
 const out=f('clips',"【IIDX34】Flash Back 90's SPL HC.mp4"),source=f('录像.mp4'),side=out+'.json';
 const receipts=f('upload-receipts.json'),prior={key:fixture.key+'|1|2562|7'};
 fs.writeFileSync(source,'original');fs.writeFileSync(out,'result');write(side,{score:2562});write(receipts,[prior]);
 const item={...fixture,date:day,lamp:1,prev:0,f:source,at:19,out,score:2562,bp:7};
 const complete=[
  {...item,id:'exported'},{...item,id:'done',bili:{phase:'done'},uploaded:true},
  {...item,id:'duplicate',bili:{phase:'duplicate'}},
  {...item,id:'miss',key:'',title:'?OCR?#',out:undefined,lamp:0}
 ];
 const phases=['ready','review','blocked','login','queued','opening','sending','checking','uncertain'];
 const keep=[...phases.map(phase=>({...item,id:phase,bili:{phase}})),
  {...item,id:'legacy',uploaded:true},{...item,id:'pending-id'},{...item,id:'pending-object'}];
 const rows=[...complete,...keep];
 const history={[fixture.key]:1};
 const old={history,done:{original:true},pending:['pending-id',{id:'pending-object'}],rows};
 write(f('practice.json'),old);
 const a=await launch({local:false});
 const before=await a.api('view'),record=await a.api('daily');
 assert.equal(before.rows.length,rows.length);
 assert.equal(before.rows.find(r=>r.id==='miss').title,'');
 assert.doesNotMatch(before.rows.find(r=>r.id==='miss').status,/核对/);
 assert.deepEqual(record[day],{结算:rows.length,白灯:rows.length-1,闪灯:0,全连:0,合格:0,成片:rows.length-1,蓝灯:0,绿灯:0,紫灯:0});
 const csv=fs.readFileSync(f('daily.csv'),'utf8');
 assert.equal((await a.api('list')).find(r=>r.key===fixture.key).lamp,1);
 for(const r of before.rows)assert.equal(r.clearable,complete.some(c=>c.id===r.id),r.id);
 for(const [id,phase] of Object.entries({opening:'queued',sending:'uncertain',checking:'review',legacy:'uncertain'}))
  assert.equal(before.rows.find(r=>r.id===id).phase,phase);
 await assert.rejects(a.api('clearResults'),/确认/);
 assert.equal((await a.api('view')).rows.length,rows.length);
 assert.deepEqual(await a.api('clearResults',{confirm:true}),{cleared:complete.length,kept:keep.length});
 assert.deepEqual(await a.api('daily'),record);
 const after=await a.api('view');
 assert.deepEqual(after.rows.map(r=>r.id).sort(),keep.map(r=>r.id).sort());
 assert.equal(after.progress,null);assert.deepEqual(after.logs,[]);
 assert.deepEqual(a.commands,[]);
 await a.close();

 const b=await launch({local:false});
 const restart=await b.api('view');
 assert.deepEqual(restart.rows,after.rows);
 assert.deepEqual(restart.delivery,after.delivery);
 assert.deepEqual(await b.api('daily'),record);
 assert.equal(fs.readFileSync(f('daily.csv'),'utf8'),csv);
 assert.equal((await b.api('list')).find(r=>r.key===fixture.key).lamp,1);
 assert.deepEqual(await b.api('clearResults',{confirm:true}),{cleared:0,kept:keep.length});
 await assert.rejects(b.api('upload',{id:'exported'}),/未上传|无效/);
 assert.deepEqual(b.commands,[]);
 const saved=read(f('practice.json'));
 assert.equal(saved.rows.length,rows.length);
 assert.equal(saved.rows.filter(r=>r.cleared).length,complete.length);
 assert.deepEqual(saved.history,history);assert.deepEqual(saved.done,old.done);
 assert.deepEqual(saved.pending,old.pending);
 assert.equal(fs.readFileSync(source,'utf8'),'original');assert.equal(fs.readFileSync(out,'utf8'),'result');
 assert.deepEqual(read(side),{score:2562});assert.deepEqual(read(receipts),[prior]);
});

test('U2 · 打开的稿件和活动任务受保护，手动处理且关窗后可清',()=>{
 const done={id:'a',bili:{phase:'done'}},open=new Set(['a']);
 assert.equal(clearable(done,{windows:open}),false);
 open.clear();
 assert.equal(clearable(done,{windows:open,active:'a'}),false);
 assert.equal(clearable(done,{windows:open}),true);
});

test('U2 · 清空后的已上传条目及历史回执仍防止再次选择文件',async t=>{
 const {f,launch}=sandbox(t);
 const out=f('clips','导出.mp4');fs.writeFileSync(out,'result');
 const row={...fixture,date:day,lamp:1,prev:0,out,score:2562,bp:7};
 const keep={...row,id:'same'},keep2={...row,bp:4,id:'receipt'};
 const file=f('practice.json');
 write(file,{rows:[{...row,id:'original',uploaded:true,bili:{phase:'done'}}]});
 write(f('upload-receipts.json'),[{key:fixture.key+'|1|2562|4'}]);
 const a=await launch({local:false});
 assert.deepEqual(await a.api('clearResults',{confirm:true}),{cleared:1,kept:0});
 await a.close();
 const tmp=read(file);tmp.rows.push(keep,keep2);write(file,tmp);
 const b=await launch({local:false});
 for(const id of ['same','receipt']){
  await b.api('upload',{id});
  const v=await b.until();
  assert.equal(v.rows.find(r=>r.id===id).phase,'duplicate');
 }
 assert.deepEqual(b.commands,[]);
});

test('记录 · 版本来自打包的本地文档，主版本与仓库一致，旧版记录可读',async t=>{
 const a=await sandbox(t).launch({local:true});
 const log=await a.api('changelog'),v=await a.api('view'),target=require('../package.json').version;
 assert.equal(v.version,target);assert.ok(log[0].heading.startsWith(target+'　'));
 for(const v of ['1.0.0','1.1.0','1.1.1','1.1.2','1.1.3','1.2.0']){
  const release=log.find(row=>row.heading.startsWith(v+'-'));
  assert.ok(release.notes.length>0);assert.ok(!/\]\(|https?:|[a-z]:\\/i.test(release.notes.join(' ')));
 }
 assert.deepEqual(a.commands,[]);
});

test('U2 · 新字段损坏时先校验再轮换，不能破坏健康备份',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iidx-restore-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const current=path.join(dir,'practice.json'),prior=path.join(dir,'practice.previous.json');
 const old={rows:[{id:'saved'}],history:{},done:{},pending:[]};
 const invalid=[{pending:{}},{pending:[false]},{personalBest:'broken'},{personalBest:{song:12}},
  {processed:[]},{produced:123},{coverRounds:[]},{coverRounds:{covers:{}}},{rows:[[]]}];
 write(prior,old);
 for(const patch of invalid){
  const bad={...old,...patch};
  write(current,bad);
  const out=loadPractice(dir);
  assert.equal(out.recovered,true);assert.deepEqual(out.state,old);
  assert.deepEqual(read(prior),old);
  assert.deepEqual(read(current),bad);
 }
 const valid={...old,personalBest:{song:{score:2445}},processed:{segment:true},produced:{song:true},
  coverRounds:{folder:[['file',{digest:'id'}]]}};
 write(current,valid);assert.deepEqual(loadPractice(dir).state,valid);
 assert.deepEqual(read(prior),valid);
});

test('U2 · 空记录冷启动、损坏回退、没有备份时保留原件',async t=>{
 const {home,f,launch}=sandbox(t),cur=f('practice.json'),bak=f('practice.previous.json');
 for(const tail of ['practice.json','practice.previous.json','upload-receipts.json'])fs.writeFileSync(f(tail),'');
 const a=await launch({local:false});assert.deepEqual((await a.api('view')).rows,[]);await a.close();
 const old={rows:[{id:'one',date:day,key:fixture.key,title:fixture.title,chart:'SPL',level:11,lamp:0}]};
 write(bak,old);
 const b=await launch({local:false}),v=await b.api('view');
 assert.match(v.notice.message,/备份/);assert.equal(v.rows[0].id,'one');await b.close();
 assert.deepEqual(read(cur).rows,old.rows);
 fs.writeFileSync(cur,'broken{');
 assert.equal(loadPractice(home).recovered,true);
 const copy=fs.readdirSync(home).find(s=>s.startsWith('practice.json.')&&s.endsWith('.bak'));
 assert.equal(fs.readFileSync(f(copy),'utf8'),'broken{');
 fs.writeFileSync(bak,'broken{');
 assert.throws(()=>loadPractice(home),/保留原文件/);
 assert.equal(fs.readFileSync(cur,'utf8'),'broken{');
});

test('U4 · 多文件扫描、定位、编码和上传的进度保持单调',()=>{
 const p=new Batch(2,true);
 const samples=[p.percent];
 for(let i=1;i<=2;i++){
  p.begin(i,'第'+i+'首.mp4');samples.push(p.percent);
  for(const at of [0,.6,.2,1.5]){p.scan(at,1,1);samples.push(p.percent)}
  p.steps=2;
  for(const step of [1,2]){
   p.step=step;
   p.result('recognize',0,'识别');samples.push(p.percent);
   p.result('locate',.18,'定位');samples.push(p.percent);
   for(const part of [0,.5,.2,1]){p.encoding(part);samples.push(p.percent)}
   p.result('recognize',1,'完成');samples.push(p.percent);
  }
 }
 p.move('upload','模拟上传',1);samples.push(p.percent);
 assert.deepEqual(samples,[...samples].sort((a,b)=>a-b));
 assert.ok(new Set(samples).size>=10);
 assert.ok(samples.every(n=>Number.isInteger(n)&&n>=0&&n<100));
 p.end('done','完成');assert.equal(p.percent,100);assert.equal(p.stage,'finish');
});

test('U3/U4/U5 · 实际扫描无结算与坏文件，带错误继续、可中止、目录前后都可打开',async t=>{
 const {home,f,launch,env}=sandbox(t),clip=f('仅黑屏 ☆.mp4');
 cp.execFileSync(path.join(app,'ffmpeg.exe'),['-nostdin','-v','error','-n','-f','lavfi','-i',
  'color=black:s=640x360:r=2:d=36','-c:v','libx264','-preset','ultrafast',clip],{windowsHide:true});
 const a=await launch({host:(command,args)=>{
  if(command!=='folder')throw Error('非法命令');
  if(args.kind==='data')throw Error('模拟无法启动');
  return {opened:true};
 }});
 const opened=()=>a.api('open',{kind:'ignored',path:'D:\\other'});
 assert.deepEqual(await opened(),{opened:true,path:f('clips')});
 await assert.rejects(a.api('scan',{files:[' ','']}),/选择录像/);
 const missing=f('不存在.mp4');
 fs.writeFileSync(f('损坏.mp4'),'not a video');
 await a.api('scan',{files:[missing,f('损坏.mp4')],date:day});
 let v=await a.until();
 assert.equal(v.progress.status,'error');assert.equal(v.progress.failed,2);
 assert.equal(v.progress.total,2);assert.equal(v.progress.details.length,2);
 assert.equal(v.notice.type,'error');
 await a.api('scan',{files:[missing,clip,clip],date:day,upload:true});
 v=await a.until();
 assert.equal(v.noUpload,true);assert.equal(v.progress.upload,false);
 assert.equal(v.progress.status,'done');assert.equal(v.progress.total,2);
 assert.equal(v.progress.percent,100);assert.equal(v.progress.exported,0);
 assert.equal(v.progress.failed,1);assert.equal(v.progress.processed,1);
 assert.match(v.progress.message,/部分完成/);
 assert.equal(v.progress.file,path.basename(clip));
 assert.match(v.progress.details.at(-1).reason,/结算/);
 assert.equal(v.progress.details[0].failed,true);
 assert.ok(!v.progress.details.at(-1).failed);
 assert.equal(v.notice.type,'error');assert.match(v.notice.message,/不存在\.mp4/);
 assert.doesNotMatch(v.notice.message,/结算/);
 assert.equal(v.rows.length,0);
 assert.deepEqual(await opened(),{opened:true,path:f('clips')});
 const failed=await a.api('openData');
 assert.equal(failed.opened,false);assert.equal(failed.path,home);
 assert.match(failed.error,/复制路径/);
 assert.deepEqual(a.commands,[
  {command:'folder',args:{kind:'clips'}},{command:'folder',args:{kind:'clips'}},{command:'folder',args:{kind:'data'}}
 ]);
 await assert.rejects(openFolder(home,'arbitrary',{}),/未知目录/);
 await a.api('scan',{files:[clip],date:day,upload:true});
 v=await a.api('view');assert.equal(v.progress.status,'running');
 await assert.rejects(a.api('clearResults',{confirm:true}),/任务/);
 await assert.rejects(a.api('scan',{files:[clip]}),/任务/);
 await a.api('cancel');
 v=await a.until();assert.equal(v.progress.status,'cancelled');
 assert.equal(v.progress.exported,0);assert.equal(v.progress.failed,0);
 assert.ok(v.progress.percent<100);assert.match(v.progress.message,/已停止|取消/);
 assert.deepEqual(fs.readdirSync(f('clips')),[]);
 assert.ok(fs.statSync(clip).size>0);assert.equal(a.commands.length,3);
 await a.api('scan',{files:[clip],date:day});
 v=await a.until();
 assert.equal(v.progress.status,'done');assert.equal(v.progress.failed,0);
 assert.equal(v.notice.type,'info');assert.match(v.notice.message,/结算/);
 await a.close();
 const direct="const app=require('./assistant.cjs'); (async()=>{await app.scan(process.argv[1]); if(app.view().busy)throw Error('任务未释放'); await app.act({op:'daily'}); await app.close()})()";
 cp.execFileSync(process.execPath,['-e',direct,clip],{cwd:app,windowsHide:true,env:env(true),timeout:30000});
});

test('U7 · 恢复默认标注需要确认且只替换当前配置',async t=>{
 const {f,launch}=sandbox(t);
 const file=f('areas.json'),old={custom:true};write(file,old);
 const a=await launch();
 assert.deepEqual((await a.api('view')).areas,['custom']);
 await assert.rejects(a.api('resetAreas'),/确认/);assert.deepEqual(read(file),old);
 assert.deepEqual(await a.api('resetAreas',{confirm:true}),{ok:true});
 assert.deepEqual((await a.api('view')).areas,Object.keys(defaults));assert.deepEqual(read(file),defaults);
});

test('U9 · 仅本地模式阻止所有登录和投稿操作',async t=>{
 const {launch}=sandbox(t);
 const a=await launch();
 assert.equal((await a.api('view')).noUpload,true);
 for(const op of ['login','forget','upload','resume','resumeOne','pause','retry','verify','handled','focus'])
  await assert.rejects(a.api(op,{id:'fake',confirm:true}),/仅本地/);
 assert.deepEqual(a.commands,[]);
});

test('U9 · 模拟扫码取消和重开，清空成片不退出登录，入口过期时不选择文件',async t=>{
 const {launch,f}=sandbox(t),out=f('clips','独立稿件.mp4');
 fs.writeFileSync(out,'clip');
 const row={...fixture,id:'single',date:day,lamp:1,prev:0,out};
 write(f('practice.json'),{rows:[row]});
 let phase='login';
 const a=await launch({local:false,host:(command,args)=>{
  if(command==='open'||command==='clear'||command==='focus')return true;
  if(command==='page'&&args.op==='read')return {phase};
  throw Error('此状态不允许选择文件');
 }});
 const auth=s=>a.until(v=>!v.busy&&v.delivery.auth===s);
 await a.api('login');await auth('login');
 a.closed('login');await auth('unknown');
 phase='ready';await a.api('login');await auth('ready');
 phase='login';await a.api('upload',{id:'single'});
 const stale=await auth('login');
 assert.equal(stale.delivery.waiting,1);assert.equal(stale.rows[0].phase,'login');
 phase='ready';await auth('ready');
 assert.deepEqual(await a.api('clearResults',{confirm:true}),{cleared:0,kept:1});
 assert.equal((await a.api('view')).delivery.auth,'ready');
 await a.api('handled',{id:'single'});
 assert.deepEqual(await a.api('clearResults',{confirm:true}),{cleared:0,kept:1});
 assert.deepEqual(a.commands.filter(c=>c.command==='focus').map(c=>c.args.id),['login']);
 a.closed('login');
 assert.deepEqual(await a.api('clearResults',{confirm:true}),{cleared:1,kept:0});
 assert.equal((await a.api('view')).delivery.auth,'ready');
 await assert.rejects(a.api('forget'),/确认/);
 await a.api('forget',{confirm:true});await auth('unknown');
 assert.ok(a.commands.every(c=>['open','focus','page','clear'].includes(c.command)));
 assert.ok(a.commands.filter(c=>c.command==='page').every(c=>c.args.op==='read'));
 assert.equal(a.commands.filter(c=>c.command==='clear').length,1);
 assert.equal(fs.readFileSync(out,'utf8'),'clip');
});

test('U9 · 手工上传只允许确认过的自动发布条目，旧版本队列不继承新授权',async t=>{
 const {f,launch}=sandbox(t);
 const publish={autoPublish:true,cover:'recommend',join:false};
 const rows=['a','b','c'].map((id,i)=>({...fixture,id,key:'chart'+i,date:day,lamp:1,out:f('clips',id+'.mp4'),
  bili:{phase:i===2?'':'queued'},publish,publishBatch:i===0?'old':undefined}));
 write(f('practice.json'),{rows,publish});
 const a=await launch({local:false,host:()=>assert.fail('Must not call a host operation')});
 const {rows:all}=await a.api('view');
 assert.equal(all.find(r=>r.id==='a').meta.autoPublish,true);
 assert.equal(all.find(r=>r.id==='b').meta.autoPublish,false);
 assert.equal(all.find(r=>r.id==='c').meta.autoPublish,true);
 for(const [op,opt] of [['resume',{}],['resume',{publishIds:['a','b']}],['resumeOne',{id:'a'}],
  ['upload',{id:'c'}],['uploadSelected',{confirm:true,ids:['a','b','c'],publishIds:['a','a']}],
  ['uploadSelected',{confirm:true,ids:['a','b','c'],publishIds:['a','b']}]]){
  await assert.rejects(a.api(op,opt),/自动发布范围/);
 }
 assert.deepEqual(a.commands,[]);
});

test('U9 · 重开后不动旧任务，指定继续一条时等扫码，只对所选成片调一次系统选文件',async t=>{
 const {launch,f}=sandbox(t);
 const rows=['uncertain','queued','login','blocked','done','ready',''].map((phase,i)=>{
  const id='r'+i,out=f('clips','成片 '+i+'.mp4');
  fs.writeFileSync(out,'clip'+i);
  return {...fixture,id,date:day,lamp:1,prev:0,out,key:'chart'+i,bili:{phase},note:'原状态'+i};
 });
 write(f('practice.json'),{rows});
 let chosen=0,login=true;
 const a=await launch({local:false,host:(cmd,{id,file})=>{
  assert.equal(id,'r2');
  if(cmd==='open'||cmd==='focus')return true;
  if(cmd==='choose'){
   assert.equal(file,rows[2].out);assert.ok(!login);chosen++;
   return {attempted:true,evidence:'change'};
  }
  assert.equal(cmd,'page');
  if(!chosen)return {phase:login?'login':'ready'};
  return {phase:'uploaded',form:true,namedFile:true,flags:{title:true,category:true,desc:true,tags:true,group:true,quiet:true,declaration:true}};
 }});
 const snapshot=await a.api('view');
 assert.equal(snapshot.delivery.uncertain,1);assert.equal(snapshot.delivery.waiting,3);
 for(const id of ['r0','r4','r5','r6'])await assert.rejects(a.api('resumeOne',{id}),/尚未发送/);
 await assert.rejects(a.api('resumeOne',{id:'none'}),/未找到唯一/);
 assert.deepEqual(a.commands,[]);
 await a.api('resumeOne',{id:'r2'});
 await a.until(v=>v.delivery.active==='r2'&&v.delivery.activePhase==='login');
 assert.equal(chosen,0);
 await a.api('focus',{id:'r2'});
 await assert.rejects(a.api('resume'),/任务执行中/);
 login=false;
 const ready=await a.until();
 assert.equal(chosen,1);assert.equal(ready.delivery.active,null);
 assert.equal(ready.rows.find(r=>r.id==='r2').phase,'ready');
 assert.equal(ready.delivery.waiting,2);assert.equal(ready.delivery.uncertain,1);
 assert.ok(a.commands.every(c=>c.args.id==='r2'));
 const saved=read(f('practice.json')).rows;
 for(const i of [0,1,3,4,5,6]){
  assert.deepEqual(saved[i].bili,rows[i].bili);
  assert.equal(saved[i].note,rows[i].note);
 }
 await a.close();
 const b=await launch({local:false});
 await assert.rejects(b.api('resumeOne',{id:'r2'}),/尚未发送/);
 assert.equal((await b.api('view')).delivery.waiting,2);
 assert.equal(b.commands.length,0);
});

test('R2 · 按实库所有 NOTES 分组回查，标准曲名、谱面与曲师必须原样命中',()=>{
 const songs=require('../songs.json');
 const {matchSong}=require('../recognition.cjs');
 const groups=new Map();
 for(const r of songs){
  if(!groups.has(r.notes))groups.set(r.notes,[]);
  groups.get(r.notes).push(r);
 }
 assert.ok(songs.length>=12000);
 let repeated=0;
 for(const group of groups.values()){
  for(const {title,artist,notes,chart,key} of group){
   assert.equal(matchSong({title,artist,notes,chart},group).song?.key,key,title+' '+chart);
   if(group.some(o=>o.key!==key&&o.artist===artist&&o.chart===chart)){
    repeated++;
    assert.equal(matchSong({title:'',artist,notes,chart},group).song,undefined,'仅曲师不足以确认 '+title);
   }
  }
 }
 assert.ok(repeated>=2);
});

test('R2 · 同物量、同曲师、不同谱面，谱面与曲名相冲突时不改猜另一首歌',()=>{
 const songs=require('../songs.json');
 const {matchSong}=require('../recognition.cjs');
 const collisions=[
  ['.59','SPA','ΕΛΠΙΣ','SPN',584],
  ['冬椿 ft. Kanae Asaba','SPH','水無月の雫 ft. 小林まな','SPN',633],
  ['Second Heaven','SPA','≡+≡','SPH',1069]
 ];
 for(const [t1,c1,t2,c2,notes] of collisions){
  const a=songs.find(s=>s.title===t1&&s.chart===c1),b=songs.find(s=>s.title===t2&&s.chart===c2);
  assert.equal(a.notes,notes);assert.equal(b.notes,notes);assert.equal(a.artist,b.artist);
  for(const [src,dst] of [[a,b],[b,a]]){
   const {title,artist,chart,key}=src;
   assert.equal(matchSong({title,artist,notes,chart},songs).song?.key,key);
   assert.equal(matchSong({title,artist,notes,chart:dst.chart},songs).song,undefined,
     title+' 不应因谱面错误而被替换为 '+dst.title);
  }
 }
});

test('R2 · 近似标题、相同曲师和相等 NOTES 不通过排列顺序决胜',()=>{
 const {matchSong}=require('../recognition.cjs');
 const common={chart:'SPA',artist:'Example Unit',notes:1890};
 const a={...common,title:'Mirror Sky A',key:'a'},b={...common,title:'Mirror Sky B',key:'b'};
 for(const songs of [[a,b],[b,a]]){
  assert.equal(matchSong({...common,title:'Mirror Sky'},songs).song,undefined);
  assert.equal(matchSong({...common,title:'Mirror Sky C'},songs).song,undefined);
  assert.equal(matchSong({...common,title:'???'},songs).song,undefined);
  assert.equal(matchSong({...common,title:a.title,notes:1889},songs).song,undefined);
  assert.equal(matchSong({...common,title:a.title,chart:'DPA'},songs).song,undefined);
 }
});
