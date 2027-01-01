'use strict';

// IIDX 22–34. The detector consumes the same 2 Hz luma frames as the
// score reader. It never uses the song, input name, player or wall clock.
const path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {windowAt,quietStart,frameAt,seconds,findTransition}=require('./boundaries.cjs');
const bank=require('./generations.json');
const VERSION='multi-1';
const W=640,H=360;
const ff=path.join(__dirname,'ffmpeg.exe');
const groups=[[22,27],[28,29],[30,34]];
const supports=(family,v)=>!family||v>=groups[family-1][0]&&v<=groups[family-1][1];

// Positive evidence must have spatial contrast. Normalised coefficients
// keep different luminance ranges and dark cabinet skins comparable.
function template(value,w,h,dx,dy){
 const q=Buffer.from(value,'base64'),n=q.length;
 const offsets=new Int32Array(n);
 let i=0,x=0,xx=0;
 for(let r=0;r<h;r+=dy)for(let c=0;c<w;c+=dx){
  offsets[i]=r*W+c;x+=q[i];xx+=q[i]*q[i];i++;
 }
 if(i!==n||!n)throw Error('多代画面特征损坏');
 return {q,n,offsets,x,ss:n*xx-x*x};
}
if(bank.schema!==1||!bank.keys?.length||bank.captions?.length!==3||
   !bank.wipes?.length||bank.wipes.some(([,value])=>Buffer.from(value,'base64').length!==144))
 throw Error('多代画面特征不完整');
const keyboards=bank.keys.map(s=>template(s,114,31,3,3));
// CLEAR TYPE and MISS COUNT are aligned within each family. Only the
// captions are read here, never the chart title, lamps or score values.
const captions=bank.captions.map(([first,last],i)=>{
 const [x,y,left,gap,w]=[[556,131,20,52,64],[454,132,6,72,50],[461,137,10,68,50]][i];
 return {family:i+1,x,y,left,gap,clear:template(first,w,10,2,1),miss:template(last,w,10,2,1)};
});
const wipes=bank.wipes.map(([version,value])=>({version,q:Buffer.from(value,'base64')}));
function patch(g,start,{q,n,offsets,x,ss}){
 let y=0,yy=0,xy=0;
 for(let i=0;i<n;i++){const v=g[start+offsets[i]];y+=v;yy+=v*v;xy+=q[i]*v}
 const v=yy*n-y*y;
 return v>n*n*25?(n*xy-x*y)/Math.sqrt(ss*v):0;
}

// The alternating widths of the seven lanes are independent of notes,
// judgement text, side cover and camera views over the physical keys.
const laneX=[488,502,520,534,552,566,584];
function lane(g,left){
 for(const dx of [0,-1,1,-2,2]){
  let vertical=0,strong=0,visible=0;
  for(let j=0;j<7;j++){
   const x=(left?639-laneX[j]:laneX[j])+dx;
   let samples=0;
   for(let y=65;y<=166;y+=6){
    const n=y*W+x,m=g[n];
    if(m>9&&m*2-g[n-4]-g[n+4]>=16&&m>g[n-4]&&m>g[n+4])samples++;
   }
   if(samples>=7)vertical++;
   if(samples>=11)strong++;
   if(samples>=5)visible++;
   // Settings can dim several lanes at the start of a play.
   if(vertical>=5||strong>=4&&visible>=5)return true;
   if(vertical+6-j<5&&strong+6-j<4)break;
  }
 }
 // Keyboard is useful when the judgement covers the lanes or during the
 // opening animation. On 1P the order of four light keys stays symmetric.
 const origin=242*W+(left?55:471);
 for(const dy of [0,1,-1])for(const dx of [0,1,-1])for(const k of keyboards){
  if(patch(g,origin+dy*W+dx,k)>.64)return true;
 }
 return false;
}
function gameSide(g){
 const right=lane(g,false),left=lane(g,true);
 return left?(right?'DP':'1P'):right?'2P':'';
}
function isGame(g){return lane(g,false)||lane(g,true)}
function resultAt(g,desc,side,dx,dy){
 const i=(desc.y+dy)*W+(side==='2P'?desc.x:desc.left)+dx;
 const a=patch(g,i,desc.clear);
 if(a<.67)return 0;
 const b=patch(g,i+desc.gap*W,desc.miss);
 return b>=.66?Math.min(a,b):0;
}
function resultPanel(g,previous){
 if(previous){
  const {family,side,dx,dy}=previous;
  const strength=resultAt(g,captions[family-1],side,dx,dy);
  if(strength)return {family,side,dx,dy,strength};
 }
 // Labels move a few pixels with the edition and output scaler. Try the
 // native positions for all panels before the more expensive local search.
 for(const d of captions)for(const side of ['2P','1P']){
  const strength=resultAt(g,d,side,0,0);
  if(strength)return {family:d.family,side,dx:0,dy:0,strength};
 }
 // A translated early score panel keeps the captions to the right of
 // the numeric columns. The fine reader verifies both column headings.
 for(let dy=-2;dy<=2;dy++)for(let dx=102;dx<=114;dx++){
  const strength=resultAt(g,captions[0],'1P',dx,dy);
  if(strength)return {family:1,side:'1P',dx,dy,strength};
 }
 for(const d of captions)for(const side of ['2P','1P']){
  const extra=side==='1P'&&d.family<3?6:2;
  for(let dy=-2;dy<=2;dy++)for(let dx=-extra;dx<=extra;dx++){
   if(!dx&&!dy)continue;
   const strength=resultAt(g,d,side,dx,dy);
   if(strength)return {family:d.family,side,dx,dy,strength};
  }
 }
}

// Wipe signatures are 16 × 9 contrast grids. The fine pass uses an area
// mean for every cell, while the coarse 640 × 360 stream can subsample.
function grid(g,coarse=false){
 const a=new Float32Array(144);
 const jump=coarse?5:1,w=coarse?640:160,block=coarse?40:10;
 for(let y=0,i=0;y<9;y++)for(let x=0;x<16;x++,i++){
  let n=0;
  for(let r=0;r<block;r+=jump){
   const base=(y*block+r+(jump>>1))*w+x*block+(jump>>1);
   for(let c=0;c<block;c+=jump)n+=g[base+c];
  }
  a[i]=n/(coarse?64:100);
 }
 return a;
}
// A camera can cover the same lower strip throughout the recording. Fall
// back to a single strip only when the remaining image is a stronger match.
const strips={left:[0,7],center:[4,12],right:[9,16]};
function affinity(a,b,mask){
 const range=strips[mask];
 let x=0,y=0,xx=0,xy=0,yy=0,n=0;
 for(let i=0;i<144;i++){
  if(range&&i>=80&&i%16>=range[0]&&i%16<range[1])continue;
  const p=a[i],q=b[i];x+=p;y+=q;xx+=p*p;yy+=q*q;xy+=p*q;n++;
 }
 const vx=n*xx-x*x,vy=n*yy-y*y;
 if(vx<n*n*12||vy<=0)return 0;
 return (n*xy-x*y)/Math.sqrt(vx*vy);
}
function identifyWipe(g,family=0,coarse=true){
 const a=grid(g,coarse);
 let version=0,quality=0,mask;
 for(const w of wipes){
  if(!supports(family,w.version))continue;
  const q=affinity(a,w.q);
  if(q>quality){quality=q;version=w.version}
 }
 if(quality<.93){
  const minimum=Math.max(.9,quality+.07);
  for(const w of wipes){
   if(!supports(family,w.version))continue;
   for(const name of Object.keys(strips)){
    const q=affinity(a,w.q,name);
    if(q>quality&&q>=minimum){quality=q;version=w.version;mask=name}
   }
  }
 }
 return {version:quality>=.76?version:0,quality,mask};
}
function createTracker(){
 let game=null,result=null,lastPanel=null,completed=[],incomplete=[];
 function lost(){
  if(game&&game.n>=24&&game.last-game.start>=20)incomplete.push({start:game.start,end:game.last});
  game=null;
 }
 function complete(){
  if(result&&result.n<2)incomplete.push({start:result.gameStart,end:result.gameLast});
  if(result&&result.n>=2&&result.last-result.first>=.38){
   const {first,last,n,gameStart,gameLast,side,family,quality,version}=result;
   completed.push({
    gameStart,gameLast,first,resultLast:last,n,side,family,
    at:Math.max(first,Math.min(first+3,last-.2)),
    start:Math.max(0,gameStart-1),end:last,pass:false,
    ...(result.pageStarts?.length?{pageStarts:result.pageStarts}:{}),
    validRun:true,ok:true,version,wipeConfidence:+quality.toFixed(4)
   });
  }
  result=null;lastPanel=null;
 }
 function push(g,t){
  if(g.length!==W*H||!Number.isFinite(t))throw Error('多代扫描画面或时间无效');
  const side=gameSide(g);
  if(result){
   // Statistics, local ranking and replay tabs can temporarily conceal
   // all captions. A second result page before the exit belongs to the
   // same play, unless a new playfield has actually started.
   const panel=resultPanel(g,lastPanel);
   if(panel&&panel.family===result.family&&panel.side===lastPanel.side){
    if(t-result.last>1.5)(result.pageStarts??=[]).push(t);
    result.last=t;result.n++;lastPanel=panel;
    result.quality=0;result.version=0;result.restarted=0;return;
   }
   if(t-result.last<=5.5){
    const {version,quality}=identifyWipe(g,result.family);
    if(version&&quality>result.quality){result.version=version;result.quality=quality}
   }
   result.restarted=side?result.restarted+1:0;
   if(t-result.last>60||result.version&&t-result.last>5.5||result.restarted>=2)complete();
   else return;
  }
  if(game&&t-game.last>24)lost();
  if(side){
   if(game&&t-game.last>3.5)lost();
   if(!game)game={start:t,last:t,n:0,'1P':0,'2P':0,DP:0};
   game.last=t;game.n++;game[side]++;return;
  }
  if(!game||game.n<20||game.last-game.start<20||game.last-game.start>480||
     game.n<(game.last-game.start)*.65||t-game.last<.6)return;
  const panel=resultPanel(g);
  if(!panel||game[panel.side]+game.DP<game.n*.4)return;
  result={first:t,last:t,n:1,side:game.DP>game.n*.55?'DP':panel.side,
   family:panel.family,gameStart:game.start,gameLast:game.last,quality:0,version:0,restarted:0};
  game=null;lastPanel=panel;
 }
 function finish(duration){
  complete();lost();
  const found=completed;completed=[];
  return found;
 }
 function unresolved(hits){
  return incomplete.some(g=>!hits.some(h=>g.end>=((h.menuStart??h.gameStart??h.first)-2)&&g.start<=h.end));
 }
 return {push,finish,unresolved,seen:()=>completed.length+(result?.n>=2?1:0)};
}

const zones={left:[0,67],center:[40,120],right:[93,160]};
function dark(g,mask=''){
 const cut=zones[mask];let total=0,lit=0,n=0;
 // Remove only the static credit strip. A single persistent lower
 // overlay can be excluded, never a whole half of the playfield.
 for(let y=4;y<83;y++)for(let x=2;x<158;x++){
  if(cut&&y>=55&&x>=cut[0]&&x<cut[1])continue;
  const value=g[y*160+x];total+=value;n++;
  if(value>10&&++lit>170||total>34000)return false;
 }
 return total<n*2.0&&lit<n*.012;
}
function entry({frames,offset},gameFrame,margin=4){
 for(const mask of ['',...Object.keys(zones)]){
  let start=-1,selected;
  for(let i=0;i<frames.length;i++){
   if(dark(frames[i],mask)){if(start<0)start=i;continue}
   if(start<0)continue;
   const exit=i+offset;
   if(start+offset<gameFrame&&(start||!offset)&&i-start>=9&&exit>=gameFrame-margin*60&&exit<=gameFrame+24){
    selected={start:offset+start,exit,mask:mask||undefined};
   }
   start=-1;
  }
  if(selected)return selected;
 }
}
function leave({frames,offset},hit){
 // Select the last fully covered part of the wipe, before the first
 // exposed pixels of song selection, game over or the credit summary.
 let winner;
 for(let i=0;i<frames.length;i++){
  if(offset+i<frameAt(hit.resultLast)-8)continue;
  const {quality,version,mask}=identifyWipe(frames[i],hit.family,false);
  if(!version)continue;
  if(!winner||quality>winner.quality){
   winner={quality,version,index:i,mask};
  }
 }
 if(!winner||winner.quality<.82)return null;
 const {quality,version,index,mask}=winner;
 const q=grid(frames[index]);
 let left=index,right=index;
 while(left>0&&affinity(grid(frames[left-1]),q,mask)>.89)left--;
 while(right+1<frames.length&&affinity(grid(frames[right+1]),q,mask)>.89)right++;
 if(right-left<7)return null;
 const marker=wipes.filter(w=>w.version===version);
 let last=index;
 for(let i=index;i<=right;i++){
  const cell=grid(frames[i]);
  if(marker.some(w=>affinity(cell,w.q,mask)>=quality-.004))last=i;
 }
 // Existing 34 edits use the established reference pose and lamps.
 if(version===34){
  const exact=findTransition({frames,offset},frameAt(hit.at));
  if(exact&&Math.abs(exact.last-offset-last)<210)last=exact.last-offset;
 }
 return {version,quality,last:offset+last,mask};
}
// Input-side seeking discards a frame that started before the requested
// time. An unaligned duration rounded up by the encoder can then include
// one frame of the next screen. For slower sources, fit only whole source
// frames before the confirmed exit. The 60 Hz timeline remains canonical.
function alignedLast(start,last,fps){
 if(!Number.isFinite(fps)||fps<1||fps>=59.5)return last;
 const first=Math.ceil(start*fps/60-1e-5);
 const stop=Math.round((last+1)*fps/60);
 const ticks=Math.floor((stop-first)*60/fps+1e-5);
 return Math.min(last,start+ticks-1);
}
async function frameRate(file){
 const probe=require('@ffprobe-installer/ffprobe').path;
 const {stdout}=await exec(probe,['-v','error','-select_streams','v:0',
  '-show_entries','stream=avg_frame_rate,r_frame_rate','-of','json',file],
  {encoding:'utf8',windowsHide:true,maxBuffer:65536});
 const row=JSON.parse(stdout).streams?.[0]||{};
 for(const value of [row.avg_frame_rate,row.r_frame_rate]){
  const [n,d]=String(value).split('/').map(Number),rate=n/d;
  if(rate>0&&Number.isFinite(rate))return rate;
 }
}
async function refine(file,duration,hit){
 const game=frameAt(hit.gameStart);
 let intro=entry(await windowAt(file,hit.gameStart-5,7),game);
 if(!intro)intro=entry(await windowAt(file,hit.gameStart-15,16),game,14);
 const [tail,rate]=await Promise.all([windowAt(file,hit.resultLast-.5,6),frameRate(file).catch(()=>undefined)]);
 const outro=leave(tail,hit);
 const version=outro?.version||hit.version||0;
 const startFrame=intro?quietStart(intro.start,intro.exit):undefined;
 const lastFrame=intro&&outro?alignedLast(startFrame,outro.last,rate):outro?.last;
 const end=outro?Math.min(duration,seconds(lastFrame+1)):Math.min(duration,hit.resultLast);
 const warnings=[];
 if(!intro)warnings.push('未找到完整进场黑屏');
 if(!outro)warnings.push('未能确认结算结束转场');
 if(!hit.validRun||hit.n<2||end<=hit.at||intro&&startFrame>=frameAt(hit.first))warnings.push('游玩与结算画面不完整');
 const edit={version:VERSION,edition:version,gameStart:hit.gameStart,resultFirst:hit.first,resultLast:hit.resultLast,
  startFrame,blackStart:intro?.start,blackEnd:intro?.exit,headMask:intro?.mask,
  lastFrame,tailMask:outro?.mask,wipeConfidence:outro&&+outro.quality.toFixed(4),warning:warnings.join('，')};
 return {version,start:intro?seconds(startFrame):hit.start,end,edit,ok:warnings.length===0};
}
async function decode(file,seek,output,maxBuffer=8*1024*1024){
 return (await exec(ff,['-nostdin','-v','error',...seek,'-i',file,...output,'pipe:1'],
  {encoding:'buffer',windowsHide:true,maxBuffer})).stdout;
}
async function checkOutput(file,edit,audio=true,estimated=false){
 if(!edit||edit.manual||edit.version!==VERSION)return;
 const vf=['-an','-vf','scale=160:90:flags=area,format=gray','-f','rawvideo'];
 const front=await decode(file,[],['-frames:v','1',...vf]);
 // User-confirmed estimates still have to decode at both ends. Validate
 // every detected anchor, even if the opposite edge was estimated.
 if(front.length<14400)return '多代成片首帧无法解码';
 if((!estimated||edit.blackStart!=null)&&!dark(front,edit.headMask))return '多代成片首帧未保留黑屏';
 const tail=await decode(file,['-sseof','-0.35'],vf);
 if(tail.length<14400)return '多代成片尾帧无法解码';
 const sample=grid(tail.subarray(-14400));
 const ok=wipes.some(w=>w.version===edit.edition&&affinity(sample,w.q,edit.tailMask)>.68);
 if((!estimated||edit.lastFrame!=null)&&!ok)return '多代成片末帧不在同一代的结算转场';
 if(audio&&edit.blackEnd>edit.startFrame){
  const samples=(edit.blackEnd-edit.startFrame)*800;
  const data=await decode(file,[],['-map','0:a:0','-vn','-ar','48000','-ac','2','-t',String(samples/48000),'-f','s16le']);
  if(data.length<samples*4||data.some(b=>b))return '多代成片片头黑屏未静音';
 }
}
module.exports={createTracker,isGame,gameSide,resultPanel,identifyWipe,entry,leave,alignedLast,refine,checkOutput,VERSION};
