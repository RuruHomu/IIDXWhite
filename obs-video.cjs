'use strict';
const crypto=require('node:crypto');
const recommended={outputWidth:1920,outputHeight:1080,fpsNumerator:60,fpsDenominator:1};
const pairs=[['outputWidth','outputHeight'],['fpsNumerator','fpsDenominator']];
const dims=v=>v.outputWidth+' × '+v.outputHeight;
function rate(v){
 if(!(v.fpsNumerator>0&&v.fpsDenominator>0))return '未知';
 return String(Number((v.fpsNumerator/v.fpsDenominator).toFixed(3)));
}
const display=v=>dims(v)+'、'+rate(v)+' FPS';
const at60=v=>v.fpsNumerator===60*v.fpsDenominator;
const sizeOK=v=>v.outputWidth===1920&&v.outputHeight===1080;
const diff=v=>({...(!sizeOK(v)&&{outputWidth:1920,outputHeight:1080}),...(!at60(v)&&{fpsNumerator:60,fpsDenominator:1})});
const sameVideo=(a,b)=>a.outputWidth===b.outputWidth&&a.outputHeight===b.outputHeight&&a.fpsNumerator*b.fpsDenominator===b.fpsNumerator*a.fpsDenominator;
const id=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const scaleUnknown='无法确认录像是否单独缩放。请在 OBS「设置 → 输出 → 录像」检查。';
const scalingHelp='请在 OBS「设置 → 输出」检查录像的重新缩放输出，使用直播编码器时也需检查直播缩放。';
async function rescale(call){
 async function get(name,category='AdvOut'){
  const param=await call('GetProfileParameter',{parameterCategory:category,parameterName:name});
  return String(param?.parameterValue??param?.defaultParameterValue??'').trim();
 }
 const mode=await get('Mode','Output');
 if(/^simple$/i.test(mode))return {mode,scale:'none'};
 if(!/^advanced$/i.test(mode))return {mode,scale:'unknown'};
 const type=await get('RecType'),encoder=await get('RecEncoder');
 const prefix=/ffmpeg/i.test(type)?'FF':!encoder||/^none$/i.test(encoder)?'':'Rec';
 const setting=prefix==='FF'?'FFRescale':prefix+'RescaleFilter';
 let flag=await get(setting);
 if(!flag&&prefix!=='FF')flag=(await get(prefix+'Rescale'))||(prefix==='Rec'?await get('RecUseRescale'):'');
 const on=!!flag&&!/^(?:0|false|disabled|none|off)$/i.test(flag);
 const value=await get(prefix+'RescaleRes');
 // Older versions expose only the legacy boolean, some return null for
 // both keys. A saved size without an on/off flag does not prove scaling.
 const match=value.match(/^(\d+)\s*x\s*(\d+)$/i);
 const scale=on&&match?+match[1]+'x'+ +match[2]:on||(!flag&&value)?'unknown':'none';
 return {mode,type,encoder,prefix,scale};
}
async function profile(call){
 const {currentProfileName:name}=await call('GetProfileList');
 if(!name)throw Error('无法确认 OBS 当前配置');
 return name;
}
async function read(call){
 const name=await profile(call);
 const video=await call('GetVideoSettings');
 const v={};
 for(const key of ['baseWidth','baseHeight',...Object.keys(recommended)]){
  if(!Number.isSafeInteger(video?.[key])||video[key]<1)throw Error('无法读取 OBS 视频参数');
  v[key]=video[key];
 }
 const scaling=await rescale(call).catch(()=>({scale:'unknown'}));
 if(name!==await profile(call))throw Error('检查期间切换了 OBS 配置');
 const original={name,...v,scaling};
 return {...original,signature:id(original)};
}
function unchanged(a,b){
 return a.name===b.name&&a.baseWidth===b.baseWidth&&a.baseHeight===b.baseHeight&&JSON.stringify(a.scaling)===JSON.stringify(b.scaling);
}
function problem(v){
 if(v.scaling.scale==='unknown')return scaleUnknown;
 if(!['none','1920x1080'].includes(v.scaling.scale))return '录像单独缩放为 '+v.scaling.scale.replace('x',' × ')+'。'+scalingHelp;
 if(v.baseWidth*9!==v.baseHeight*16)return '基础画布为 '+v.baseWidth+' × '+v.baseHeight+'，直接改成 16:9 可能拉伸画面。请在 OBS「设置 → 视频」核对。';
 return '';
}
async function activeOutput(call){
 const checks=[['GetRecordStatus','录制'],['GetStreamStatus','直播'],['GetReplayBufferStatus','回放缓存'],['GetVirtualCamStatus','虚拟摄像机']];
 for(const [request,name] of checks){
  const result=await call(request).catch(()=>null);
  if(typeof result?.outputActive!=='boolean')return '无法确认'+name+'状态，请先检查 OBS 输出。';
  if(result.outputActive||result.outputReconnecting)return 'OBS 正在使用'+name+'，不能调整视频设置。';
 }
 const extra=await call('GetOutputList').catch(()=>null);
 if(!Array.isArray(extra?.outputs))return '无法确认 OBS 的其他输出状态。';
 if(extra.outputs.some(o=>o.outputActive||o.outputReconnecting))return 'OBS 有其他活动输出，不能调整视频设置。';
 return '';
}
const describe=v=>'配置「'+v.name+'」的视频输出为 '+display(v)+'，基础画布 '+v.baseWidth+' × '+v.baseHeight+'。'+
 (v.scaling.scale==='1920x1080'?'录像单独缩放为 1920 × 1080。':'');
async function recover(call,original,write){
 const v=await read(call);
 if(!unchanged(v,original))return false;
 const restore={};
 for(const pair of pairs){
  const same=pair.every(k=>v[k]===original[k]);
  if(same)continue;
  if(!pair.every(k=>Object.hasOwn(write,k)&&v[k]===write[k]))return false;
  for(const k of pair)restore[k]=original[k];
 }
 if(!Object.keys(restore).length)return true;
 if(await activeOutput(call))return false;
 if(v.signature!==(await read(call)).signature)return false;
 await call('SetVideoSettings',restore);
 const confirmed=await read(call);
 return unchanged(confirmed,original)&&sameVideo(confirmed,original);
}
async function adjust(call,original,saveBackup){
 const write=diff(original);
 if(!Object.keys(write).length)return original;
 const busy=await activeOutput(call);
 if(busy)throw Error(busy+'未修改设置或开始录制。');
 if(original.signature!==(await read(call)).signature)throw Error('OBS 配置或参数已变化。请核对后重新开练。');
 saveBackup({profile:original.name,original:Object.fromEntries(Object.keys(write).map(k=>[k,original[k]])),requested:write,at:new Date().toISOString()});
 try{
  await call('SetVideoSettings',write);
  const confirmed=await read(call);
  if(!unchanged(confirmed,original)||!sameVideo(confirmed,recommended))throw Error('OBS 回读参数与推荐值不符');
  return confirmed;
 }catch(e){
  const restored=await recover(call,original,write).catch(()=>false);
  throw Error('OBS 调整未完成，未开始录制。'+(restored?'已核对并保留原输出参数。':
    '无法确认已恢复，请在 OBS「设置 → 视频」检查原配置「'+original.name+'」，原输出为 '+display(original)+'。')+' '+e.message);
 }
}
// Only invoked during a user-initiated practice session, never a connection
// check. Declining remembers exactly this profile + video + recording scale.
async function beforeRecord(call,{choose,kept=[],remember,backup,log=()=>{}}){
 let v;
 try{v=await read(call)}
 catch(e){
  if(/切换了 OBS 配置/.test(e.message))throw e;
  const choice=await choose({current:'未能读取完整视频参数。',hint:'无法自动调整。请到 OBS「设置 → 视频」核对，也可保留当前设置。',adjustable:false});
  return choice==='keep'?{unknown:true}:null;
 }
 const issue=problem(v);
 if(!issue&&sizeOK(v)&&at60(v)){log('OBS 视频输出已确认 · '+display(v));return v}
 if(kept.includes(v.signature)){log('沿用 OBS 输出 · '+display(v)+(issue?' · '+issue:''));return v}
 const hint=issue||await activeOutput(call);
 const choice=await choose({current:describe(v),hint,adjustable:!hint});
 if(choice==='keep'){
  if(v.signature!==(await read(call)).signature)throw Error('OBS 参数已更改，请核对后重新开练。');
  remember(v.signature);log('保留 OBS 当前输出 · '+display(v));return v;
 }
 if(choice!=='adjust'||hint)return null;
 const confirmed=await adjust(call,v,backup);
 log('已调整并确认 OBS 视频输出 · '+display(confirmed));
 return confirmed;
}
function fileWarning(stream,expected){
 const fps=(stream?.avg_frame_rate&&stream.avg_frame_rate!=='0/0'?stream.avg_frame_rate:stream?.r_frame_rate)||'';
 const [n,d]=fps.split('/').map(Number);
 const v={outputWidth:stream?.width,outputHeight:stream?.height,fpsNumerator:n,fpsDenominator:d};
 if(!v.outputWidth||!v.outputHeight||!(n>0&&d>0))return '未读到实际录像的完整视频参数。请在 OBS 核对输出设置。';
 if(!expected||expected.unknown)return '实际录像为 '+display(v)+'。';
 let target=expected;
 const m=expected.scaling?.scale?.match(/^(\d+)x(\d+)$/);
 if(m)target={...expected,outputWidth:+m[1],outputHeight:+m[2]};
 const wrongSize=v.outputWidth!==target.outputWidth||v.outputHeight!==target.outputHeight;
 const wrongRate=Math.abs(n/d-target.fpsNumerator/target.fpsDenominator)>.015;
 if(!wrongSize&&!wrongRate)return '';
 return '实际录像为 '+display(v)+'，与预计的 '+display(target)+' 不同。'+(wrongSize?scalingHelp:'请在 OBS「设置 → 视频」核对帧率。');
}
module.exports={beforeRecord,read,profile,display,adjust,recover,diff,problem,fileWarning,activeOutput};
