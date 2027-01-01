'use strict';
// Only fake media and an in-memory transport. No server, browser, OBS,
// personal data, live creator form, FFmpeg, or desktop bridge is loaded.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {DeliveryQueue,meta,phase,newExports,publishFields}=require('../../bili.cjs');
const {SubmissionPage}=require('../../bili-session.cjs');
const {nextOutput}=require('../../export.cjs');
const players=require('../../player.cjs');
const demo=require('./sample.cjs');
const song=(id,level,extra={})=>({...demo,id,title:'曲目 '+id,key:'谱面 '+id,level,...extra});
const full=(id,gameVersion,level)=>({boundary:true,id,gameVersion,level,title:'单曲 01 · 2026-01-01'});
function routing(extra={}){
 return {join:true,quiet:true,groupMode:'level',groupRules:[
  {level:12,group:'IIDX-12'},{level:11,group:'IIDX-11'}
 ],...extra};
}

test('1.4 按该谱面的等级分流，忽略歌名、首发版本、游戏版本、评分与灯色',()=>{
 const prefs=routing();
 const row=song('A',12,{title:'IIDX-11',version:11,gameVersion:34,chart:'DPA',dj:'AAA',lamp:3});
 assert.equal(meta(row,prefs).group,'IIDX-12');
 assert.match(meta(row,prefs).title,/^【IIDX34】IIDX-11 DPA FC$/);
 assert.equal(meta({...row,level:11},prefs).group,'IIDX-11');
 for(let v=22;v<=34;v++){
  const m=meta(full(String(v),v,11),prefs);
  assert.equal(m.group,'IIDX-11');assert.equal(m.quiet,true);
  assert.ok(m.title.startsWith('【IIDX'+v+'】'));
  assert.ok(!/undefined|HARD CLEAR/.test(m.desc));
 }
 const all=routing({groupRules:Array.from({length:12},(_,i)=>({level:i+1,group:'自建 '+(i+1)}))});
 for(let i=1;i<=12;i++)assert.equal(meta(song('B',String(i)),all).group,'自建 '+i);
});
test('1.4 未配置等级、读数缺失、合格段位走兜底或不加合集，禁推只作用于实际加入的稿件',()=>{
 for(const row of [full('A',22),full('B',23,10),full('C',30,'11级'),full('D',25,11.5),
  full('E',32,'111'),song('F',12,{dan:'SP 十段'}),song('G',11,{course:true})]){
  const off=meta(row,routing());
  assert.equal(off.group,'');assert.equal(off.quiet,false);
  const fallback=meta(row,routing({group:'  其它  录像  '}));
  assert.equal(fallback.group,'其它  录像');assert.equal(fallback.quiet,true);
 }
});
test('1.4 原来的单合集和默认关闭仍有效，分流规则不会授予自动投稿权限',()=>{
 const row=song('A',11);
 assert.equal(meta(row,{join:true,group:'指定单个'}).group,'指定单个');
 assert.equal(meta(row,routing({group:'原来的合集',groupMode:undefined})).group,'原来的合集');
 assert.equal(meta(row,routing({join:false})).group,'');
 assert.equal(meta(row,routing({join:false})).quiet,false);
 for(const autoPublish of [undefined,false,'true',1])assert.equal(meta(row,routing({autoPublish})).autoPublish,false);
 const privateFields=routing({folder:'D:\\offline\\private',group:'兜底'});
 const output=JSON.stringify(meta(row,privateFields));
 for(const key of ['private','groupRules','groupMode','兜底','IIDX-12'])assert.ok(!output.includes(key));
});
test('1.4 拒绝冲突等级、范围外等级、无效合集名及空规则，保存深拷贝',()=>{
 const rules=routing().groupRules;
 for(const groupRules of [[],{},[...rules,{level:12,group:'冲突'}],[{level:11,group:'  '}],
  [{level:9,group:'两\n行'}],...[0,13,11.5,null,NaN,true].map(level=>[{level,group:'无效'}])]){
  assert.throws(()=>publishFields(routing({groupRules})));
 }
 assert.throws(()=>publishFields(routing({groupMode:'guess'})));
 const source=routing(),copy=publishFields(source);
 source.groupRules[0].group='篡改';
 assert.equal(meta(song('A',12),copy).group,'IIDX-12');
});

// One local test folder per case, containing only the synthetic candidates.
// Each test deletes only the regular files it created, and empty directories.
function rig(t,options={}){
 const base=path.resolve(__dirname,'../../.verify/accept14');
 fs.mkdirSync(base,{recursive:true});
 const root=fs.mkdtempSync(path.join(base,'batch-')),dir=path.join(root,'clips');
 fs.mkdirSync(dir);
 t.after(()=>{
  assert.equal(path.dirname(root),base);
  for(const n of fs.readdirSync(dir,{withFileTypes:true})){
   assert.ok(n.isFile()&&/\.(mp4|json)$/.test(n.name));fs.unlinkSync(path.join(dir,n.name));
  }
  fs.rmdirSync(dir);fs.rmdirSync(root);
 });
 const state={rows:[],processed:{}},cards=new Map(),calls=[],saves=[];
 const transport=async(cmd,data)=>{
  const {clipId,op,meta:m}=data;
  calls.push({cmd,op,id:clipId,group:m?.group,scope:data.scope});
  if(cmd==='open'||cmd==='focus')return true;
  if(cmd==='choose'){
   assert.equal(path.dirname(data.file),dir);assert.ok(!cards.has(clipId));
   cards.set(clipId,{title:data.title,group:'',quiet:false,preview:''});
   return {attempted:true};
  }
  assert.equal(cmd,'page');
  if(op==='activate'||op==='locate')return {phase:'active'};
  const card=cards.get(clipId);
  if(!card)return {phase:'ready'};
  if(op==='group'&&options.missing!==m.group)card.group=m.group;
  if(op==='quiet'&&card.group&&card.group===m.group)card.quiet=true;
  if(op==='coverRecommend'){
   card.preview='cover-'+clipId;
   return {phase:'uploaded',acted:true,source:card.preview};
  }
  if(op==='audit'){
   if(options.swapped===clipId)card.group='错误的合集';
   return {phase:card.group===m.group&&card.quiet===m.quiet&&card.preview===data.coverKey?'verified':'held',reason:'合集有变化'};
  }
  if(op==='submit')return {phase:'submitting'};
  if(op==='receipt')return {phase:'submitted',count:cards.size};
  assert.ok(['read','group','quiet'].includes(op),'未知表单动作 '+op);
  return {phase:'uploaded',form:true,namedFile:true,confirmedName:true,acted:op!=='read',
   flags:{title:card.title===m.title,desc:true,tags:true,category:true,declaration:true,
    group:card.group===m.group,quiet:card.quiet===m.quiet},
   canOpenGroup:!card.group&&m.group!==options.missing,groupChoice:true,canSetQuiet:!!card.group,
   cover:{recommend:true,preview:card.preview,open:false,busy:false}};
 };
 const session=new SubmissionPage(transport,()=>{});
 const queue=()=>new DeliveryQueue({state,root,meta,save:()=>saves.push(structuredClone(state.rows)),log:()=>{},
  host:(cmd,data)=>session.call(cmd,data),timing:{maxMs:500,pollMs:2,stepMs:100,formMs:250,coverMs:500,
   readyMs:500,loginMs:500,receiptMs:500,settle:0}});
 const add=row=>{
  const out=path.join(dir,row.id+'.mp4');fs.writeFileSync(out,'mock');
  state.rows.push({...row,out,mediaBytes:4});return state.rows.at(-1);
 };
 return {state,dir,queue,cards,calls,saves,add};
}
function sent(cards){return Array.from(cards,([id,c])=>[id,c.group,c.quiet])}

// Exercise the actual shared batch entry points without importing the top
// level of assistant.cjs (its normal startup reads a real profile). The
// decoder, recording, disk root and uploader transport are all isolated.
const readCode=file=>fs.readFileSync(path.resolve(__dirname,'../../'+file),'utf8').replace(/\r\n/g,'\n');
const functionTextFrom=source=>name=>{
 const at=source.indexOf('function '+name+'(');
 assert.ok(at>0,'入口已变化，请更新隔离夹具 '+name);
 const end=source.indexOf('\n}',at);
 assert.ok(end>at);
 return source.slice(source.lastIndexOf('\n',at)+1,end+2);
};
const functionText=functionTextFrom(readCode('assistant.cjs'));
test('1.4 开练的快捷按钮只发送无参数启动请求，忙碌或录制中拒绝，离线也可用',async()=>{
 const requested=[],notes=[];
 const context={assert,state:{rows:[]},busy:false,recorder:{active:false},obsQuestion:null,noUpload:true,
  desktop:{call:(command,args)=>{
   requested.push([command,Object.keys(args)]);
   return {message:'测试已打开',status:'started'};
  }}
 };
 vm.runInNewContext(functionText('act'),context,{timeout:1000});
 const html=readCode('workbench.html');
 const start=html.indexOf("click('obsLaunch',"),end=html.indexOf('\n});',start);
 assert.ok(start>0&&end>start);
 assert.match(html,/id="obsLaunch"[^>]*>(?:(?!<\/button>)[\s\S])*<\/button>\s*<button[^>]*id="begin"/);
 let launch;
 const ui={
  busy:()=>context.busy||ui.connecting,connecting:false,latest:{desktop:true},
  error(){},lockControls(){},obsFeedback:text=>notes.push(text),
  click:(id,handler)=>{assert.equal(id,'obsLaunch');launch=handler},
  api:op=>context.act({op})
 };
 vm.runInNewContext(html.slice(start,end+4),ui,{timeout:1000});
 await Promise.all([launch(),launch()]);
 assert.equal(notes.at(-1),'测试已打开');
 assert.equal(ui.connecting,false);
 context.busy=true;await launch();await assert.rejects(context.act({op:'obsLaunch'}));
 context.busy=false;context.recorder.active=true;
 await assert.rejects(context.act({op:'obsLaunch'}));
 context.recorder.active=false;context.obsQuestion={};
 await assert.rejects(context.act({op:'obsLaunch'}));
 context.obsQuestion=null;context.desktop=null;
 await assert.rejects(context.act({op:'obsLaunch'}));
 assert.deepEqual(requested,[['obsLaunch',[]]]);
});
test('1.4 关闭合集时，隐藏面板的重复等级不能阻止关闭或覆盖已保存的规则',()=>{
 const publish=routing(),fields={joinGroup:true,groupByLevel:true,autoPublish:false,coverLocal:false,quiet:true};
 const context={latest:{publish},$:id=>({checked:fields[id]}),val:()=>'',ruleInputs:()=>[
  {level:12,group:'测试 1'},{level:12,group:'测试 2'}
 ]};
 const script=functionTextFrom(readCode('workbench.html'));
 vm.runInNewContext(['tagList','publishInput','routingError'].map(script).join('\n'),context,{timeout:1000});
 assert.ok(context.routingError(context.publishInput()));
 fields.joinGroup=false;
 const saved=publishFields(context.publishInput());
 assert.equal(saved.join,false);assert.equal(saved.quiet,false);
 assert.equal(meta(song('A',12),saved).group,'');
 assert.deepEqual(saved.groupRules,publish.groupRules);
 context.latest.publish=publishFields({});
 assert.equal(publishFields(context.publishInput()).groupRules.length,0);
});
test('1.4 跨代同一局不重复，成绩缺失直接跳过，段位不借用等级',async()=>{
 const attempts=[];
 const context={
  multi:{refine:async(f,d,h)=>({ok:h.complete,version:h.version,edit:{version:'multi-1',lastFrame:6100},start:h.start,end:h.end})},
  course:{refine:async()=>({ok:true,pass:true})}
 };
 const script=functionTextFrom(readCode('sessions.cjs'));
 vm.runInNewContext(['combine','prepare'].map(script).join('\n'),context,{timeout:1000});
 const prepare=(version,extra={},capture='all')=>{
  const game={level:12,first:100,at:102,start:10,end:110,gameStart:15,version,complete:true,...extra};
  const score={first:100,at:102,gameStart:15,level:11};
  const hits=context.combine(version===34?[]:[score],[game],[],[],capture==='all');
  assert.equal(hits.length,1);
  assert.ok(hits[0].multiScore&&!hits[0].boundary);
  return context.prepare({id:'test',f:'test',date:'2026-01-01',d:130,h:hits[0],player:{capture},
   inspect:async(f,d,h)=>{
    attempts.push(h.version);
    if(h.version===27||h.version===28)return {error:'成绩读取失败',sure:false};
    return song('scored',h.level,{side:'1P',prev:0,sure:true});
   }});
 };
 for(const [version,expected] of [[22,'IIDX-12'],[27,null],[28,null],[32,'IIDX-12'],[34,'IIDX-12']]){
  const row=await prepare(version,{},'all');
  assert.ok(!row.boundary);
  if(!expected){assert.ok(!row.ok&&row.error);continue}
  assert.ok(row.ok);
  assert.equal(meta(row,routing({group:'其它'})).group,expected);
 }
 assert.equal((await prepare(25,{complete:false})).ok,false);
 const dan=await context.prepare({id:'dan',h:{course:true,pass:true,level:12,version:30}});
 assert.ok(dan.pass&&!dan.level);
 assert.equal(meta(dan,routing()).group,'');
 assert.deepEqual(attempts,[22,27,28,32,34]);
});
test('1.4 手动确认页逐条显示实际去向，和后端发布授权范围保持一致',()=>{
 const p=routing({autoPublish:true,group:'其它'});
 const context={assert,phase,latest:{publish:p},state:{publish:p},basePublish:publishFields({}),filename:path.basename};
 const script=functionTextFrom(readCode('workbench.html'));
 const helpers=['uploadPrefs','groupSummary','publishingText','uploadPlan'].map(script);
 vm.runInNewContext([...helpers,functionText('uploadPreferences'),functionText('verifyManualUpload')].join('\n'),context,{timeout:1000});
 const pending={phase:'queued',bili:{phase:'queued'},publishBatch:'old',publish:{join:true,group:'原合集'}};
 const rows=[song('A',11),full('B',25,12),{...full('C',25,11),...pending},full('D',25,'011'),
  song('E',11,{course:true}),song('F',12,{dan:'DP 六段'}),full('G',28)].map(r=>({
   ...r,out:r.id+'.mp4',meta:meta(r,context.uploadPreferences(r))
  }));
 const plan=context.uploadPlan(rows);
 assert.equal(plan.count,6);
 context.verifyManualUpload(rows,plan.params);
 assert.equal(plan.files.length,rows.length);
 for(const [i,row] of rows.entries()){
  const label=plan.files[i];
  assert.ok(label.includes(row.out)&&label.includes(row.meta.group),row.id+' 应加入 '+row.meta.group+'，确认页显示 '+label);
 }
});
test('1.4 手动续传只允许确认过的行自动发布，当前设置不改变旧行权限',()=>{
 const context={assert,phase,state:{publish:routing()}};
 vm.runInNewContext(['uploadPreferences','verifyManualUpload'].map(functionText).join('\n'),context,{timeout:1000});
 const pending={publishBatch:'earlier',bili:{phase:'queued'}};
 const rows=[song('A',12),{...full('B',23,11),...pending,publish:routing({autoPublish:true})},
  {...full('C',25,12),...pending,publish:{join:true,group:'单合集'}}];
 const verify=publishIds=>context.verifyManualUpload(rows,{publishIds});
 assert.throws(()=>verify([]));assert.throws(()=>verify(['C']));
 assert.throws(()=>verify(['B','B']));assert.throws(()=>verify(['B','C']));
 verify(['B']);
 context.state.publish.autoPublish=true;
 assert.throws(()=>verify(['B']));verify(['A','B']);
 rows[1].submissionAttempted=true;
 assert.throws(()=>verify(['A','B']));
});
async function runBatch(t,{recording=false,enabled=true,noUpload=false,capture='auto'}={}){
 const h=rig(t),{dir,state}=h;
 const old=h.add(full('already',22,11));
 const standard=song('old-song',11,{version:8,gameVersion:34,prev:0,side:'1P'});
 const sameTitle={title:'同名曲',gameVersion:22,prev:0,side:'1P'};
 const rows=[song('22-A',12,sameTitle),song('22-B',11,sameTitle),standard,
  {id:'class',dan:'SP 八段',gameVersion:28,pass:true}];
 const skipped=[{id:'failure',dan:'SP 八段',pass:false},{...full('incomplete',23,12),ok:false}];
 skipped.push(song('unchanged',12,{prev:1,prevScore:1234,side:'1P'}),full('legacy',22,11));
 const settings={publish:routing(),player:players.settings({capture}),posting:{}};
 Object.assign(state,{history:{},player:settings.player});
 let counter=0;
 const context={
  sessionOptions:settings,freezeOptions:()=>settings,noUpload,
  retention:{capture(args){assert.ok(recording&&args.owned);return null},uploaded(fresh){assert.ok(enabled&&!noUpload&&fresh.every(r=>rows.includes(r))) }},
  Batch:class{
   constructor(total,upload){Object.assign(this,{total,upload,processed:0})}
   begin(){}move(){}detail(text){throw Error(text)}
  },
  snapshot:()=>new Set(state.rows.filter(r=>r.out).map(r=>r.id)),newExports,uploads:h.queue(),
  state,players,active(){},closeOCR(){},log(){},stop:false,
  recorder:{waitedForGame:12,session:{sourceConfirmed:true,startedAt:Date.now()},stop:async()=>'fake-input'},waitForFile(){},inspectRecording:()=>null,
  scan:async(f,date,waiting,opts)=>{
   assert.equal(waiting,recording?12:0);
   for(const row of [...rows,...skipped]){
    Object.assign(row,{f,d:240,start:0,end:120,at:118,segment:row.id,ok:row.ok!==false,sure:true});
    if(row.boundary)row.edit={version:'multi-1'};
    row.decision=players.judge(row,state,opts.player);
    if(context.status(row)==='保留')await context.cut(row,null,opts);
    state.rows.push(row);
   }
   return {outputs:rows.filter(row=>row.out)};
  },
  // Never resolve a file relative to the app or a personal clips directory.
  assert,meta,fs,path,nextOutput:(_folder,title)=>nextOutput(dir,title),media:String,uid:()=>String(++counter),
   ...require('../../clip-identity.cjs'),inspectSound:async()=>'',ff:null,
   run:()=>'',probe:null,getEncoder:()=>null,
  encodePlan:(_row,_source,tmp)=>({args:tmp,duration:120}),
  encode:file=>{assert.equal(path.dirname(file),dir);fs.writeFileSync(file,'mock')},
  info:()=>120,checkOutput:()=>null,multi:{VERSION:'multi-1',checkOutput:()=>null},course:{VERSION:'course'},
  save:(file,value)=>{assert.equal(path.dirname(file),dir);fs.writeFileSync(file,JSON.stringify(value))},
  persist(){}
 };
 vm.runInNewContext(['reason','status','cut','startBatch','dispatchClips','processFiles','finish'].map(functionText).join('\n'),context,{timeout:1000});
 if(recording)await context.finish(enabled);
 else {
  context.startBatch(1,enabled);
  await context.processFiles(['fake-input'],null,enabled);
 }
 assert.equal(phase(old),'');
 assert.equal(context.progress.processed,1);
 assert.ok(skipped.every(row=>!row.out&&row.decision.reason&&!phase(row)));
 assert.deepEqual(Object.keys(state.history),rows.filter(r=>!r.dan).map(r=>r.key));
 for(const row of rows){
  const json=JSON.parse(fs.readFileSync(row.out.slice(0,-4)+'.json','utf8'));
  assert.equal(json.title,meta(row).title);
  assert.equal(path.basename(row.out,'.mp4'),json.title);
 }
 return {...h,rows};
}
for(const recording of [false,true])for(const capture of ['auto','all'])
test('1.4 '+(recording?'游戏退出':'离线导入')+' '+capture+' 只传本批新片，旧代、同名多源、34 代、段位同页独立入稿',async t=>{
 const {rows,cards,calls}=await runBatch(t,{recording,capture});
 const standard=['old-song','IIDX-11',true];
 assert.deepEqual(sent(cards),[['22-A','IIDX-12',true],['22-B','IIDX-11',true],standard,['class','',false]]);
 assert.equal(calls.filter(c=>c.cmd==='open').length,1);
 assert.ok(rows.every(r=>phase(r)==='ready'));
 assert.ok(!calls.some(c=>['audit','submit','coverRecommend'].includes(c.op)));
 assert.notEqual(cards.get('22-A').title,cards.get('22-B').title);
 assert.equal(cards.get('22-B').title,cards.get('22-A').title+' (2)');
});
test('1.4 未勾选或本地禁传时仍然出片且无宿主调用',async t=>{
 for(const opt of [{enabled:false},{recording:true,noUpload:true}]){
  const h=await runBatch(t,opt);
  assert.equal(h.calls.length,0);
  assert.ok(h.rows.every(r=>r.out&&!phase(r)));
 }
});
test('1.4 同批混合等级，分流在入队时冻结并在发布前逐稿核对',async t=>{
 const h=rig(t),p=routing({autoPublish:true,group:'综合'});
 const rows=[song('A',11),song('B',12),full('C',30,11),full('D',26)].map(h.add);
 const work=h.queue().dispatch(rows,{publish:p,automatic:true});
 p.groupRules[0].group='新规则';p.group='新默认';p.quiet=false;
 await work;
 assert.deepEqual(sent(h.cards),[['A','IIDX-11',true],['B','IIDX-12',true],['C','IIDX-11',true],['D','综合',true]]);
 assert.ok(rows.every(row=>phase(row)==='submitted'));
 const ops=h.calls.filter(c=>['audit','submit','receipt'].includes(c.op));
 assert.deepEqual(ops.map(c=>c.op),['audit','audit','audit','audit','submit','receipt']);
 assert.deepEqual(ops.slice(0,4).map(c=>[c.id,c.group]),sent(h.cards).map(([id,group])=>[id,group]));
 assert.ok(ops.every(c=>c.scope.join(',')==='A,B,C,D'));
 assert.ok(h.saves.some(saved=>saved.every(row=>phase(row)==='submitting')));
});
test('1.4 逐稿核对时发现合集中途变化，整页停在核对，不触发提交也不自动重传',async t=>{
 const h=rig(t,{swapped:'B'}),rows=[song('A',12),song('B',11),full('C',23,11)].map(h.add);
 await h.queue().dispatch(rows,{publish:routing({autoPublish:true}),automatic:true});
 assert.ok(rows.every(r=>phase(r)==='review'&&!r.submissionAttempted));
 assert.deepEqual(h.calls.filter(c=>c.op==='audit').map(c=>c.id),['A','B']);
 assert.ok(!h.calls.some(c=>c.op==='submit'));
 assert.equal(h.queue().waiting.length,0);
});
test('1.4 已配置的合集不可用，不静默改投兜底合集，后续稿件保持排队',async t=>{
 const h=rig(t,{missing:'IIDX-12'}),rows=[song('A',12),song('B',11)].map(h.add);
 await h.queue().dispatch(rows,{publish:routing({autoPublish:true,group:'综合'}),automatic:true});
 assert.deepEqual(rows.map(phase),['review','queued']);
 assert.match(rows[0].note,/IIDX-12/);
 assert.deepEqual(sent(h.cards),[['A','',false]]);
 assert.ok(!h.calls.some(c=>c.op==='submit'));
});
test('1.4 继续旧队列沿用原有分流和单合集，旧数据缺项或损坏绝不继承今日自动发布',async t=>{
 const h=rig(t);
 const rows=[song('A',12),full('B',23,11),song('C',11),song('D',12)].map(h.add);
 for(const row of rows){row.bili={phase:'queued'};row.publishBatch='old-batch'}
 rows[0].publish=routing();
 rows[1].publish={join:true,group:'原有指定合集'};
 rows[3].publish=routing({autoPublish:true,groupRules:[{level:13,group:'无效'}]});
 const q=h.queue();
 await q.dispatch(q.waiting,{resume:true,publish:{autoPublish:true,join:true,group:'已修改'}});
 assert.deepEqual(sent(h.cards),[['A','IIDX-12',true],['B','原有指定合集',false],['C','',false],['D','',false]]);
 assert.ok(rows.every(row=>phase(row)==='ready'&&!row.publish.autoPublish));
 assert.ok(!h.calls.some(c=>c.op==='submit'));
});
test('1.4 同一输出已有结果未知记录，边界片也不自动再次选择；其他合格片不受影响',async t=>{
 const h=rig(t),unknown=h.add(full('X',22,12)),other=h.add(song('B',11));
 unknown.bili={phase:'uncertain'};
 const alias={...unknown,id:'A',bili:null};h.state.rows.push(alias);
 await h.queue().dispatch([alias,other],{publish:routing(),automatic:true,skipUncertain:true});
 assert.deepEqual([unknown,alias,other].map(phase),['uncertain','duplicate','ready']);
 assert.deepEqual(sent(h.cards),[['B','IIDX-11',true]]);
});
