'use strict';
// INFINITAS uses a modern score panel but different, independent transitions.
// Share the arcade lane/panel timeline. A 34-style result or missing arcade
// wipe alone is never evidence of this edition.
const path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {windowAt,frameAt,seconds,quietStart}=require('./boundaries.cjs');
const multi=require('./generations.cjs');
const {isMusicSelect,isIntro,isGrid,isSpinner,isPractice,isExtra,gridSmall}=require('./inf-signals.cjs');
const ff=path.join(__dirname,'ffmpeg.exe'),pixels=640*360;
const VERSION='inf-1';
function ordinary({extra,menu,intro,grid,spin}={}){
 return !!((extra||menu&&intro)&&(grid||spin&&(intro||menu)));
}
function createTracker(){
 const signals={music:[],intro:[],spin:[],grid:[],practice:[],extra:[]};
 function push(g,t){
  if(g?.length!==pixels||!Number.isFinite(t))throw Error('INFINITAS 扫描画面或时间无效');
  // Store just timestamps. The caller reuses the same luma buffer.
  if(isMusicSelect(g))signals.music.push(t);
  if(isIntro(g))signals.intro.push(t);
  if(isSpinner(g))signals.spin.push(t);
  if(isGrid(g))signals.grid.push(t);
  if(isPractice(g))signals.practice.push(t);
  if(isExtra(g))signals.extra.push(t);
 }
 function seen(key,from,to,min=2){
  const times=signals[key];
  let lo=0,hi=times.length;
  while(lo<hi){
   const m=(lo+hi)>>1;
   if(times[m]<from)lo=m+1;
   else hi=m;
  }
  return times[lo+min-1]<=to;
 }
 function finish(duration,games=[]){
  const hits=[];
  for(const h of games){
   if(h.family!==3||h.version||h.course||h.pass||!h.validRun||h.n<2)continue;
   const {gameStart,gameLast,first,resultLast}=h;
   if(!(gameStart>=0&&gameLast>gameStart&&first>gameLast&&resultLast>first&&resultLast<=duration+.25))continue;
   const intro=seen('intro',gameStart-16,gameStart+.25);
   const menu=seen('music',gameStart-32,gameStart);
   const spin=seen('spin',gameLast,first,1);
   const grid=seen('grid',resultLast-.15,resultLast+3);
   const extra=seen('extra',first,resultLast);
   // COURSE songs also have the spinner and grid. Only a regular song
   // has a matching MUSIC SELECT + loading card or EXTRA STAGE result.
   const infSignals={menu,intro,spin,extra,grid};
   if(!ordinary(infSignals))continue;
   const infPractice=seen('practice',first,resultLast,1);
   const at=first+Math.min(3,.74*(resultLast-first));
   hits.push({...h,at,inf:true,infPractice,version:'INF',multiScore:true,infSignals});
  }
  return hits;
 }
 return {push,finish};
}
// Ignore only the top watermark and the bottom controller/heart-rate strip.
// The centre and BOTH playfields must be dark, so a pause in a lane or an
// all-black song BGA is not an input boundary.
function dark(g){
 if(g?.length!==14400)return false;
 let lit=0,sum=0;
 for(let y=12;y<70;y++)for(let x=2;x<158;x++){
  const v=g[y*160+x];
  sum+=v;
  if(v>14&&++lit>53||sum>18800)return false;
 }
 return true;
}
function entry({offset,frames},game){
 let first=-1,found;
 for(let i=0;i<frames.length;i++){
  if(dark(frames[i])){
   if(first<0)first=i;
  }else if(first>=0){
   const exit=offset+i;
   if(i-first>=9&&offset+first<game&&exit>=game-210&&exit<=game+23)
    found={blackStart:offset+first,blackEnd:exit,startFrame:quietStart(offset+first,exit)};
   first=-1;
  }
 }
 return found;
}
function leave({offset,frames},resultLast){
 let run=0;
 for(let i=Math.max(0,frameAt(resultLast)-offset-3);i<frames.length;i++){
  // Keep a small part of the actual connecting screen. Do not wait
  // through a variable network delay or include any following menu.
  run=gridSmall(frames[i])>.69?run+1:0;
  if(run>=16)return offset+i-3;
 }
}
async function decode(file,seek,opts,maxBuffer=12*1024*1024){
 const {stdout}=await exec(ff,['-nostdin','-v','error','-threads','3',...seek,'-i',file,
  '-an','-sn','-dn','-filter_threads','2',...opts,'-f','rawvideo','pipe:1'],
  {encoding:'buffer',windowsHide:true,maxBuffer});
 return stdout;
}
const coarse='scale=640:360:flags=bilinear,format=gray';
// Edited captures can jump directly from the song intro to a fully visible
// playfield. Require a continuous run on both sides of an adjacent cut.
async function hardEntry(file,h){
 if(!h.infSignals.intro)return;
 const from=Math.max(0,Math.floor(h.gameStart-2.5));
 const buf=await decode(file,['-ss',String(from),'-t','3.5'],
  ['-vf','fps=60:start_time=0:round=near,'+coarse],52*1024*1024);
 let cards=0,lanes=0;
 for(let i=0;i+pixels<=buf.length;i+=pixels){
  const g=buf.subarray(i,i+pixels);
  if(isIntro(g)){cards++;lanes=0;continue}
  if(cards>=8&&multi.gameSide(g)===h.side){
   if(++lanes===7)return {direct:true,startFrame:from*60+i/pixels-6};
  }else cards=lanes=0;
 }
}
function onResult(buf,side){
 if(buf.length%pixels||buf.length<2*pixels)return false;
 const samples=[buf.length-2*pixels,buf.length-pixels];
 return samples.every(i=>{
  const p=multi.resultPanel(buf.subarray(i,i+pixels));
  return p?.family===3&&(side==='DP'||side===p.side);
 });
}
async function resultAtEOF(file,side){
 return onResult(await decode(file,['-sseof','-0.5'],['-vf','fps=12,'+coarse]),side);
}
// Match the existing chart editor: keep six seconds of the revealed
// result and four seconds of its exit. Never shorten a normal result,
// an unverified end, or a sequence in which a new result page appeared.
function holdWindow(h,lastFrame){
 if(!Number.isInteger(lastFrame)||h.course||h.resultLast-h.first<=15||h.pageStarts?.length)return;
 const leave=frameAt(Math.max(h.at+1,h.first+6)),resume=lastFrame+1-4*60;
 if(resume>leave)return [seconds(leave),seconds(resume)];
}
async function refine(file,duration,h){
 if(!h?.inf||h.version!=='INF'||h.family!==3||h.course||h.pass||!h.validRun||h.n<2||
    !ordinary(h.infSignals)||!(h.gameStart>=0&&h.gameLast>h.gameStart&&h.first>h.gameLast&&
    h.resultLast>h.first&&h.resultLast<=duration+.25)){
  return {ok:false,version:0,start:h?.start,end:h?.end,edit:{version:VERSION,warning:'未确认完整的 INFINITAS 单曲画面'}};
 }
 const resultLast=h.resultLast,first=h.first;
 const head=entry(await windowAt(file,h.gameStart-6,8),frameAt(h.gameStart))||await hardEntry(file,h);
 let lastFrame,tail;
 if(h.infSignals.grid){
  lastFrame=leave(await windowAt(file,resultLast-.35,4),resultLast);
  if(Number.isInteger(lastFrame))tail='grid';
 }else if(h.infSignals.spin&&resultLast-first>=1.5&&duration-resultLast<=.72&&
          await resultAtEOF(file,h.side)){
  // Some captures deliberately stop on a fully populated, stable result.
  tail='result';lastFrame=Math.floor(duration*60)-1;
 }
 const start=head?seconds(head.startFrame):h.start;
 const end=tail==='result'?duration:tail?Math.min(duration,seconds(lastFrame+1)):h.end;
 const warnings=[];
 if(!head)warnings.push('未确认 INFINITAS 进场黑屏或直接入场');
 if(!tail)warnings.push('未确认 INFINITAS 结算转场或完整片尾');
 if(!(start<first&&first<=h.at&&h.at<end))warnings.push('游玩与结算画面不完整');
 const edit={version:VERSION,edition:'INF',gameStart:h.gameStart,resultFirst:first,
  resultLast,side:h.side,...head,tail,lastFrame,warning:warnings.join('，')};
 const omit=!warnings.length&&holdWindow(h,lastFrame);
 if(omit)edit.omit=omit;
 return {version:'INF',start,end,edit,ok:!warnings.length};
}
async function checkOutput(file,edit,audio=true,estimated=false){
 if(!edit||edit.manual||edit.version!==VERSION)return;
 const first=await decode(file,[],['-frames:v','1','-vf',edit.direct?coarse:'scale=160:90:flags=area,format=gray']);
 if(!first.length)return 'INFINITAS 成片首帧无法解码';
 if(!estimated||Number.isInteger(edit.startFrame)){
  if(edit.direct?multi.gameSide(first)!==edit.side:!dark(first))return 'INFINITAS 成片首帧未匹配进场画面';
 }
 if(edit.tail==='result'){
  if(!await resultAtEOF(file,edit.side))return 'INFINITAS 成片未保留结算画面';
 }else{
  const tail=await decode(file,['-sseof','-0.35'],['-vf','scale=160:90:flags=area,format=gray']);
  if(tail.length<14400)return 'INFINITAS 成片尾帧无法解码';
  if((!estimated||Number.isInteger(edit.lastFrame))&&gridSmall(tail.subarray(-14400))<.62)
   return 'INFINITAS 成片未保留结算转场';
 }
 if(audio&&edit.blackEnd>edit.startFrame){
  const samples=(edit.blackEnd-edit.startFrame)*800;
  const {stdout}=await exec(ff,['-nostdin','-v','error','-i',file,'-map','0:a:0','-vn','-ar','48000',
   '-ac','2','-t',String(samples/48000),'-f','s16le','pipe:1'],
   {encoding:'buffer',windowsHide:true,maxBuffer:3*1024*1024});
  if(stdout.length<samples*4||stdout.some(v=>v))return 'INFINITAS 成片片头黑屏未静音';
 }
}
module.exports={VERSION,createTracker,refine,checkOutput,gameSide:multi.gameSide,holdWindow,
 isMusicSelect,isIntro,isGrid,isSpinner,entry,leave,dark,
 readResult:(...args)=>require('./inf-result.cjs').readResult(...args)};
