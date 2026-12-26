'use strict';
// Standalone OBS profile. Use the installed OBS build, but never copy its
// WebSocket credential, streaming account, browser profile or capture devices.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const home=path.join(__dirname,'studio','config','obs-studio');
const old=path.join(process.env.APPDATA,'obs-studio');
const dest=path.join(__dirname,'capture').replaceAll('\\','/');
function write(name,s){const p=path.join(home,name);fs.mkdirSync(path.dirname(p),{recursive:true}); fs.writeFileSync(p,s,'utf8')}
function ini(name,s){write(name,s.trim().replace(/\r?\n/g,'\r\n')+'\r\n')}
ini('global.ini', '[General]\nPre31Migrated=true\nPre33.0Migrated=true\nLastVersion=553648131\nEnableAutoUpdates=false\nProcessPriority=Normal\nMaxLogs=10\nLanguage=zh-CN\n[Video]\nRenderer=Direct3D 11\n[Audio]\nDisableAudioDucking=true\n');
ini('user.ini','[General]\nFirstRun=true\nConfirmOnExit=false\n[BasicWindow]\nSysTrayEnabled=true\nSysTrayWhenStarted=true\nPreviewEnabled=false\nRecordWhenStreaming=false\n[Basic]\nProfile=IIDXLab\nProfileDir=IIDXLab\nSceneCollection=IIDXLab\nSceneCollectionFile=IIDXLab.json\nConfigOnNewProfile=false\n');
const profile=path.join(old,'basic','profiles','未命名');
const lines=fs.readFileSync(path.join(profile,'basic.ini'),'utf8').split(/\r?\n/);
let active=false;
const body=lines.filter(l=>{
 if (l.startsWith('[')) active=['[Video]','[AdvOut]','[SimpleOutput]','[Audio]','[Output]'].includes(l);
 return active && !/^(BindIP|MonitoringDeviceId|MonitoringDeviceName|FilenameFormatting|FFURL|FFMuxerCustom|FFVCustom|FFACustom)=/i.test(l);
}).join('\n').replace(/^(RecFilePath|FilePath|FFFilePath)=.*$/gm,'$1='+dest)
.replace('[Output]','[Output]\nFilenameFormatting=IIDX-%CCYY%MM%DD-%hh%mm%ss');
ini('basic/profiles/IIDXLab/basic.ini','[General]\nName=IIDXLab\n'+body);
for(const n of ['streamEncoder','recordEncoder'])write('basic/profiles/IIDXLab/'+n+'.json',JSON.stringify({rate_control:'CBR',bitrate:10000}));
const sceneId=crypto.randomUUID(), canvas=crypto.randomUUID();
const scene={name:'IIDXLab',sources:[{name:'Test',id:'scene',versioned_id:'scene',uuid:sceneId,settings:{items:[],id_counter:0},enabled:true,muted:false,mixers:0}],groups:[],current_scene:'Test',current_program_scene:'Test',scene_order:[{name:'Test'}],current_transition:'Cut',transition_duration:200,transitions:[],modules:{},resolution:{x:1920,y:1080}};
write('basic/scenes/IIDXLab.json',JSON.stringify(scene));
write('plugin_config/obs-websocket/config.json',JSON.stringify({server_enabled:true,server_port:44656,auth_required:true,server_password:crypto.randomBytes(32).toString('hex'),alerts_enabled:false,first_load:false,ipv4_only:true}));
console.log('Test directories ready',home,dest);
