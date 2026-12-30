'use strict';
// Prepare one portable OBS from a *closed test runtime*. Do not load an
// installed profile, source, device, browser, account or WebSocket credential.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict'),cp=require('node:child_process');
const {sourceFor}=require('../media-source.cjs');
const name=process.env.IIDX_OBS_CASE;
assert.match(name||'',/^portable-[a-z0-9]{8,16}$/);
const root=path.resolve(__dirname,'../..');
const base=path.join(__dirname,'cases',name),source=path.join(__dirname,'studio'),room=path.join(base,'studio');
// OBS 33 requires all built-in modules at startup. The source list, special
// audio inputs and output states are checked separately before recording.
const required=fs.readdirSync(path.join(source,'core'),{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name);
const f=(...parts)=>path.join(room,'config','obs-studio',...parts);
const config=f('plugin_config','obs-websocket','config.json');
const capture=path.join(base,'capture');
const ini=(file,s)=>{
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,s.trim().replace(/\r?\n/g,'\r\n')+'\r\n',{flag:'wx'});
};
const json=(file,data)=>ini(file,JSON.stringify(data));

function prepare(){
 assert.ok(!fs.existsSync(base),'A fresh isolated case is required');
 fs.mkdirSync(base,{recursive:true});
 assert.equal(fs.realpathSync(base),base);
 fs.mkdirSync(capture);
 for(const dir of ['bin','data',...required.map(item=>path.join('core',item))]){
  fs.cpSync(path.join(source,dir),path.join(room,dir),{recursive:true,errorOnExist:true,force:false,
   filter:file=>{
    assert.ok(!fs.lstatSync(file).isSymbolicLink(),'Unexpected link');
    return !file.endsWith('.pdb');
   }});
 }
 fs.mkdirSync(path.join(room,'obs-plugins','64bit'),{recursive:true});
 for(const script of ['lab.cjs','launch.ps1','stop.ps1'])fs.copyFileSync(path.join(__dirname,script),path.join(base,script),fs.constants.COPYFILE_EXCL);
 fs.copyFileSync(process.execPath,path.join(base,'IIDXReplay.exe'),fs.constants.COPYFILE_EXCL);
 const old=require('../v2/practice.json'),row=old.rows.find(r=>r.title==="Flash Back 90's"&&r.chart==='SPL'&&r.out);
 cp.execFileSync(path.join(root,'ffmpeg.exe'),['-nostdin','-v','error','-n','-ss','1404',
  '-i',sourceFor(row,old),'-t','150','-map','0:v:0','-map','0:a:0','-c','copy',path.join(base,'fixture-spl.mp4')],{windowsHide:true});
 ini(f('global.ini'),'[General]\nPre31Migrated=true\nPre33.0Migrated=true\nLastVersion=553648131\nEnableAutoUpdates=false\nProcessPriority=Normal\nMaxLogs=8\nLanguage=zh-CN\n[Video]\nRenderer=Direct3D 11\n[Audio]\nDisableAudioDucking=true');
 ini(f('user.ini'),'[General]\nFirstRun=true\nConfirmOnExit=false\n[BasicWindow]\nSysTrayEnabled=true\nSysTrayWhenStarted=true\nPreviewEnabled=false\nRecordWhenStreaming=false\n[Basic]\nProfile=IIDXLab\nProfileDir=IIDXLab\nSceneCollection=IIDXLab\nSceneCollectionFile=IIDXLab.json\nConfigOnNewProfile=false');
 const dest=capture.replaceAll('\\','/');
 const profile=file=>f('basic','profiles','IIDXLab',file);
 ini(profile('basic.ini'),[
  '[General]','Name=IIDXLab','[Output]','Mode=Advanced','FilenameFormatting=IIDX-%CCYY%MM%DD-%hh%mm%ss',
  '[SimpleOutput]','FilePath='+dest,'RecFormat2=mp4','RecRB=false','[AdvOut]','RecType=Standard',
  'RecFilePath='+dest,'RecFormat2=mp4','FFOutputToFile=true','FFFilePath='+dest,'RecUseRescale=false','RecTracks=1',
  'RecEncoder=obs_nvenc_h264_tex','Encoder=obs_nvenc_h264_tex','RecAudioEncoder=ffmpeg_aac','TrackIndex=1',
  'Track1Bitrate=160','RecRB=true','RecRBTime=20','RecRBSize=128','RecSplitFile=false',
  '[Video]','BaseCX=1920','BaseCY=1080','OutputCX=1920','OutputCY=1080','FPSType=0','FPSCommon=60',
  'ColorFormat=NV12','ColorSpace=709','ColorRange=Partial','[Audio]','SampleRate=48000','ChannelSetup=Stereo',
  ...['DesktopDevice1','DesktopDevice2','AuxDevice1','AuxDevice2','AuxDevice3','AuxDevice4'].map(k=>k+'=disabled')
 ].join('\n'));
 json(profile('recordEncoder.json'),{rate_control:'CBR',bitrate:10000});
 const scene={name:'Test',id:'scene',versioned_id:'scene',uuid:crypto.randomUUID(),settings:{items:[],id_counter:0},enabled:true,muted:false,mixers:0};
 json(f('basic','scenes','IIDXLab.json'),{name:'IIDXLab',sources:[scene],groups:[],current_scene:'Test',current_program_scene:'Test',
  scene_order:[{name:'Test'}],current_transition:'Cut',transition_duration:200,transitions:[],modules:{},resolution:{x:1920,y:1080}});
 json(config,{server_enabled:true,server_port:44656,auth_required:true,server_password:crypto.randomBytes(32).toString('hex'),alerts_enabled:false,first_load:false,ipv4_only:true});
 console.log('Prepared new empty portable profile',name,'with 6 disabled default audio inputs');
}

async function verify(){
 const {connect}=require(path.join(base,'lab.cjs'));
 assert.deepEqual(fs.readdirSync(path.join(room,'core')).sort(),[...required].sort());
 const ws=await connect();
 try{
  const v=await ws.call('GetVersion');
  assert.ok(!(await ws.call('GetRecordStatus')).outputActive);
  assert.ok(!(await ws.call('GetReplayBufferStatus')).outputActive);
  assert.deepEqual((await ws.call('GetInputList')).inputs,[]);
  assert.equal((await ws.call('GetSceneList')).scenes.length,1);
  assert.equal((await ws.call('GetProfileList')).profiles.length,1);
  const kinds=(await ws.call('GetInputKindList')).inputKinds;
  assert.ok(kinds.includes('ffmpeg_source'));
  const audio=await ws.call('GetSpecialInputs');
  assert.ok(Object.values(audio||{}).every(x=>!x),'Unexpected active desktop or mic device');
  assert.ok(!(await ws.call('GetVirtualCamStatus')).outputActive);
  assert.ok(!(await ws.call('GetStreamStatus')).outputActive);
  assert.deepEqual((await ws.call('GetSceneItemList',{sceneName:'Test'})).sceneItems,[]);
  console.log('Portable OBS ready',v.obsVersion,'WebSocket',v.obsWebSocketVersion,'no capture devices, streams or virtual camera');
 }finally{await ws.disconnect()}
}
if(process.argv[2]==='prepare')prepare();
else if(process.argv[2]==='verify')verify().catch(e=>{console.error(e.message);process.exitCode=1});
else if(process.argv[2]==='closed'){
 const state=JSON.parse(fs.readFileSync(config,'utf8'));
 assert.ok(state.server_port===44656&&!state.server_enabled&&!state.server_password);
 console.log('Confirmed test server disabled and temporary credential removed');
}else throw Error('Use .\\test\\obs\\isolated.ps1');
