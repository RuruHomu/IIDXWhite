'use strict';

// Deliberately sample the *encoded clip*, away from the menu and its muted
// black lead. Detecting sound cannot tell game audio from a microphone.
const none='录像没有音轨，成片无声';
const silent='抽查未听到声音，可能选错了音轨';
const unreadable='未能核实成片声音，请先检查';
function audible(data){
 if(!Buffer.isBuffer(data)||data.length<3200)return null;
 // Keep channels separate so out-of-phase stereo cannot cancel. Ignore an
 // isolated click, AAC quantisation noise and near-zero dither.
 let n=0;
 for(let i=0;i+1<data.length;i+=2){
  if(Math.abs(data.readInt16LE(i))>=32&&++n>=80)return true;
 }
 return false;
}
async function inspectSound({file,duration,hasAudio,ff,run}){
 if(!hasAudio)return none;
 if(!(Number.isFinite(duration)&&duration>.1))return unreadable;
 let samples=0;
 for(const fraction of [.5,.26,.74]){
  const t=Math.min(3,duration*.27);
  try{
   const data=await run(ff,['-nostdin','-v','error','-ss',String(Math.max(0,duration*fraction-t/2)),
    '-i',file,'-map','0:a:0','-vn','-t',String(t),'-ac','2','-ar','8000','-f','s16le','pipe:1']);
   const ok=audible(data);
   if(ok)return '';
   if(ok===false)samples++;
  }catch{/* Try the remaining windows before holding the file. */}
 }
 return samples===3?silent:unreadable;
}
async function listAudio({file,probe,run}){
 const data=await run(probe,['-v','error','-select_streams','a','-show_entries',
  'stream=index,codec_name,channels:stream_tags=title,language','-of','json',file]);
 const streams=JSON.parse(data.toString('utf8')).streams;
 if(!Array.isArray(streams))throw Error('无法读取原录像的音轨');
 return streams.slice(0,32).map((s,i)=>{
  const title=String(s?.tags?.title||'').replace(/[\x00-\x1f]+/g,' ').trim().slice(0,42);
  return {index:i,label:['音轨 '+(i+1),title,s?.codec_name?.toUpperCase(),s?.channels&&s.channels+' 声道'].filter(Boolean).join(' · ')};
 });
}
module.exports={audible,inspectSound,listAudio};
