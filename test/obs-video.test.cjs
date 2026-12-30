'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {beforeRecord,read,diff,fileWarning,display}=require('../obs-video.cjs');
const target={baseWidth:1920,baseHeight:1080,outputWidth:1920,outputHeight:1080,fpsNumerator:60,fpsDenominator:1};
const small={...target,outputWidth:1280,outputHeight:720,fpsNumerator:30};
function setup(v=small,params={}){
 const state={profile:'测试',v:{...v},params:{Mode:'Advanced',RecType:'Standard',RecEncoder:'test',RecRescaleFilter:'0',...params},calls:[],writes:[],backups:[],prompts:[],kept:[],response:'keep'};
 state.call=async(name,d)=>{
  state.calls.push(name);
  if(state.lost)throw Error('已断开');
  switch(name){
   case 'GetProfileList':return {currentProfileName:state.profile};
   case 'GetProfileParameter':return {parameterValue:state.params[d.parameterName]??null};
   case 'GetVideoSettings':return {...state.v};
   case 'SetVideoSettings':
    state.writes.push({...d});
    if(state.changed&&state.writes.length===1)return state.changed(d);
    Object.assign(state.v,d);return {};
   case 'GetOutputList':return {outputs:state.outputs||[]};
   case 'GetRecordStatus':case 'GetStreamStatus':case 'GetReplayBufferStatus':case 'GetVirtualCamStatus':
    if(name===state.unknown)throw Error('no response');
    return {outputActive:state.active===name};
   default:assert.fail('unexpected command '+name);
  }
 };
 state.run=()=>beforeRecord(state.call,{choose:q=>{state.prompts.push(q);state.onprompt?.();return state.response},
  kept:state.kept,remember:s=>state.kept.push(s),backup:b=>state.backups.push(b)});
 return state;
}
test('推荐值直接开练，比例等值及帧率分数不触发误调',async()=>{
 for(const v of [target,{...target,fpsNumerator:60000,fpsDenominator:1000}]){
  const x=setup(v);assert.ok(await x.run());assert.equal(x.prompts.length,0);assert.deepEqual(x.writes,[]);
 }
 assert.deepEqual(diff({...target,fpsNumerator:60000,fpsDenominator:1001}),{fpsNumerator:60,fpsDenominator:1});
});
test('保持设置按配置和参数记忆，关闭对话框不录制也不记录偏好',async()=>{
 const x=setup();x.response='cancel';assert.equal(await x.run(),null);assert.deepEqual(x.kept,[]);
 x.response='keep';await x.run();await x.run();assert.equal(x.prompts.length,2);
 x.profile='其他';await x.run();assert.equal(x.prompts.length,3);
 x.v.fpsNumerator=60000;x.v.fpsDenominator=1001;
 await x.run();assert.match(x.prompts[3].current,/59\.94 FPS/);
 assert.deepEqual(x.writes,[]);
});
test('只写有差异的一对参数，写前保存原值，不碰画布、码率和音轨',async()=>{
 for(const original of [small,{...small,fpsNumerator:60},{...target,fpsNumerator:30}]){
  const x=setup(original);x.response='adjust';
  assert.equal(display(await x.run()),display(target));
  assert.deepEqual(x.writes,[diff(original)]);
  assert.deepEqual(x.backups[0].original,Object.fromEntries(Object.keys(diff(original)).map(k=>[k,original[k]])));
  assert.deepEqual(x.v,target);
 }
});
test('OBS 输出活动或无法确认状态时绝不改动，仍可保留并继续',async()=>{
 for(const opts of [{active:'GetRecordStatus'},{active:'GetReplayBufferStatus'},{active:'GetStreamStatus'},{active:'GetVirtualCamStatus'},
  {unknown:'GetRecordStatus'},{outputs:[{outputActive:true}]}]){
  const x=Object.assign(setup(),opts);
  x.response='adjust';assert.equal(await x.run(),null);assert.equal(x.prompts[0].adjustable,false);
  x.response='keep';assert.ok(await x.run());assert.deepEqual(x.writes,[]);
  assert.ok(x.calls.every(c=>!c.startsWith('Stop')));
 }
});
test('区分录像单独缩放、跟随直播编码和自定义 FFmpeg，异常画布禁止直接调整',async()=>{
 for(const [v,params] of [
  [target,{RecRescaleFilter:'2',RecRescaleRes:'960x540'}],
  [target,{RecEncoder:'none',RescaleFilter:'1',RescaleRes:'854x480'}],
  [target,{RecType:'FFmpeg',FFRescale:'true',FFRescaleRes:'1280x720'}],
  [small,{RecRescaleFilter:'2',RecRescaleRes:'invalid'}],[{...small,baseWidth:1280},{}]
 ]){
  const x=setup(v,params);x.response='adjust';assert.equal(await x.run(),null);
  assert.equal(x.prompts[0].adjustable,false);assert.ok(x.prompts[0].hint);assert.deepEqual(x.writes,[]);
 }
 const x=setup(target,{RecRescaleRes:'720x480',RecRescaleFilter:'0'});
 assert.equal((await read(x.call)).scaling.scale,'none');
});
test('确认前切换配置或开播不执行写入',async()=>{
 const x=setup();x.response='adjust';x.onprompt=()=>{x.profile='changed'};
 await assert.rejects(x.run(),/已变化/);assert.deepEqual(x.writes,[]);
 const y=setup();y.response='adjust';y.onprompt=()=>{y.active='GetStreamStatus'};
 await assert.rejects(y.run(),/直播/);assert.deepEqual(y.writes,[]);
});
test('写入中断只回滚本次确实改动的参数，未确认成功时不开始录制',async()=>{
 const x=setup();x.response='adjust';x.changed=()=>{Object.assign(x.v,{outputWidth:1920,outputHeight:1080});throw Error('partial')};
 await assert.rejects(x.run(),/已核对并保留原输出/);
 assert.deepEqual(x.v,small);assert.deepEqual(x.writes,[diff(small),{outputWidth:1280,outputHeight:720}]);
 for(const changed of [x=>{x.lost=true},x=>{x.profile='切换'},x=>{x.v.outputWidth=854},x=>{x.active='GetReplayBufferStatus'}]){
  const y=setup();y.response='adjust';y.changed=d=>{Object.assign(y.v,d);changed(y);throw Error('中断')};
  await assert.rejects(y.run(),/无法确认已恢复.*1280 × 720/);assert.equal(y.writes.length,1);
 }
});
test('实录参数复核区分 59.94 和 60，单独缩放按真实输出核对',()=>{
 assert.equal(fileWarning({width:1920,height:1080,avg_frame_rate:'60/1'},target),'');
 assert.match(fileWarning({width:1920,height:1080,avg_frame_rate:'60000/1001'},target),/59\.94/);
 assert.match(fileWarning({width:1280,height:720,r_frame_rate:'30/1'},target),/重新缩放/);
 assert.equal(fileWarning({width:1280,height:720,r_frame_rate:'60/1'},{...target,scaling:{scale:'1280x720'}}),'');
});
