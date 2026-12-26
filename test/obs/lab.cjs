'use strict';
const path=require('node:path'),assert=require('node:assert/strict');
const {OBSWebSocket}=require('obs-websocket-js');
const {server_port,server_password}=require('./studio/config/obs-studio/plugin_config/obs-websocket/config.json');
const ms=n=>new Promise(resolve=>setTimeout(resolve,n));
const log=(...args)=>console.log(new Date().toISOString(),...args);
async function connect(){
 const o=new OBSWebSocket();
 assert.equal(server_port,44656);
 await o.connect('ws://127.0.0.1:'+server_port,server_password);
 assert.equal((await o.call('GetProfileList')).currentProfileName,'IIDXLab');
 assert.equal((await o.call('GetSceneList')).currentProgramSceneName,'Test');
 assert.equal(path.resolve((await o.call('GetRecordDirectory')).recordDirectory),path.join(__dirname,'capture'));
 assert.ok(!(await o.call('GetStreamStatus')).outputActive);
 return o;
}
const inputName='Recorded IIDX game footage',sceneName='Test';
async function prepare(o,file){
 const inputs=(await o.call('GetInputList')).inputs;
 assert.ok(inputs.every(x=>x.inputName===inputName&&x.inputKind==='ffmpeg_source'));
 if(inputs.length){
  const {sceneItemId}=await o.call('GetSceneItemId',{sceneName,sourceName:inputName});
  await o.call('SetSceneItemEnabled',{sceneName,sceneItemId,sceneItemEnabled:false});
  await o.call('SetInputSettings',{inputName,inputSettings:{local_file:path.resolve(file).replaceAll('\\','/')}});
  return sceneItemId;
 }
 const {sceneItemId}=await o.call('CreateInput',{inputName,sceneName,inputKind:'ffmpeg_source',sceneItemEnabled:false,inputSettings:{is_local_file:true,local_file:path.resolve(file).replaceAll('\\','/'),looping:false,clear_on_media_end:true,restart_on_activate:true,close_when_inactive:true,hw_decode:false,speed_percent:100}});
 await o.call('SetInputAudioMonitorType',{inputName,monitorType:'OBS_MONITORING_TYPE_NONE'});
 await o.call('SetInputMute',{inputName,inputMuted:false});
 await o.call('SetInputAudioTracks',{inputName,inputAudioTracks:{'1':true}});
 log('media input ready',sceneItemId,(await o.call('GetInputAudioTracks',{inputName})).inputAudioTracks);
 return sceneItemId;
}
module.exports={connect,ms,log,inputName,sceneName,prepare,server_password};
if(require.main===module)(async()=>{
 const o=await connect();
 const {sceneItemId}=await o.call('GetSceneItemId',{sceneName,sourceName:inputName});
 try{
  await o.call('SetSceneItemEnabled',{sceneName,sceneItemId,sceneItemEnabled:true});
  const start=Date.now();let last='',played=false;
  while(Date.now()-start<45*60*1000){
   await ms(250);
   const v=await o.call('GetMediaInputStatus',{inputName});
   const sig=v.mediaState+' '+Math.floor(v.mediaCursor/15000);
   if(last!==sig){log('media',v.mediaState,v.mediaCursor,v.mediaDuration);last=sig}
   if(v.mediaState==='OBS_MEDIA_STATE_PLAYING')played=true;
   if(played&&v.mediaState==='OBS_MEDIA_STATE_ENDED')return;
   if(v.mediaState==='OBS_MEDIA_STATE_ERROR'||(!played&&Date.now()-start>8000))throw Error('OBS media did not play');
  }
  throw Error('Playback timeout');
 }finally{
  await o.call('SetSceneItemEnabled',{sceneName,sceneItemId,sceneItemEnabled:false});
  await o.disconnect();
 }
})().catch(e=>{console.error(e.message);process.exit(1)});
