'use strict';

// One menu, one final cursor choice, one course. Only collect numeric evidence,
// not footage. Sampling uses the same clock as the ordinary result reader.
const {identify,gameOver,classSelect34}=require('./mode-select.cjs');
const {gameSide}=require('./generations.cjs');
const {courseName}=require('./course-rank.cjs');
const path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const ff=path.join(__dirname,'ffmpeg.exe'),N=640*360;
// This is part of the scan-cache key. A 1.3 / beta.3 miss must be scanned
// again, while the recording and exported-segment identifiers stay stable.
const VERSION='course-6';
const verdict=g=>require('./goukaku.cjs').inspect(g);
function choice(menu,m,t){
 if(!menu||menu.version!==m.version||t-menu.last>12){
  menu={version:m.version,first:t,last:t,samples:0};
 }
 menu.samples++;
 delete menu.nextPage;
 if(!m.selected)delete menu.pick;
 else{
  if(!menu.pick||t-menu.last>1)menu.pick={first:t,count:0,best:0};
  menu.pick.count++;
  menu.pick.best=Math.max(menu.pick.best,m.score);
 }
 menu.last=t;
 return menu;
}
function strongGames(c){return c.games.filter(r=>r.count>=24&&r.last-r.first>=16)}
// PLAYER 01/02 on the result is not a play style. Use the actual lane
// frames from multiple songs, never the practice settings or controller side.
function styleOf(games){
 const modes=games.flatMap(g=>g.double>=g.count*.7?['DP']:g.single>=g.count*.8?['SP']:[]);
 return modes.length>=2&&new Set(modes).size===1?modes[0]:'';
}
function mature(c,t){
 const g=strongGames(c);
 return g.length>=2&&g.reduce((s,x)=>s+x.count/2,0)>=78&&t-g[0].first>=90&&t-g.at(-1).last<=125;
}
function summarize(c,stop){
 const games=strongGames(c);
 if(!games.length)return;
 const frames=c.observations;
 const first=frames[0]?.t,last=frames.at(-1)?.t;
 const positives=frames.filter(x=>x.kind==='pass');
 const sides=new Set(positives.map(x=>x.side).filter(Boolean));
 const failed=frames.some(x=>x.kind==='fail');
 // "不合格" contains "合格". An explicit failure anywhere on the
 // same result page takes precedence, even after several good samples.
 let streak=0,prev=-Infinity,longest=0;
 for(const o of positives){
  streak=o.t-prev<=.65?streak+1:1;
  prev=o.t;longest=Math.max(longest,streak);
 }
 const ok=!failed&&longest>=3&&sides.size<=1&&mature(c,first);
 const {version,pick,first:menuStart,last:menuEnd}=c.menu;
 const gameStart=games[0].first,gameLast=games.at(-1).last;
 const exitAt=ok&&c.exit?.count>=2?c.exit.last:undefined;
 const end=Math.min(stop,exitAt!=null?exitAt+.5:last==null?gameLast+125:last+1);
 // A CLASS SELECT page may have suggested a fast turn of the cursor between
 // two coarse samples. Such candidates still require a real selected card
 // in the 12 Hz re-read, including for truncated or unsuccessful courses.
 const selectedAt=pick?.first??menuEnd;
 return {menuStart,menuEnd,version,selectedAt,followedByClass:!!c.followedByClass,classLast:c.classLast,
   gameStart,gameLast,games:games.length,playStyle:styleOf(games),
   first:first??gameLast,at:positives[Math.floor(positives.length/2)]?.t??first??gameLast,
   resultLast:last??gameLast,side:[...sides][0]||'',pass:ok,course:true,validRun:ok,
   start:Math.max(0,selectedAt-.25),end,stop,ok,exitAt,
   warning:ok?'':failed?'段位未合格':'未检测到完整的段位合格画面'};
}
function createTracker({menuFrame=identify,playing=gameSide,result=verdict,exitFrame=gameOver,classFrame=classSelect34}={}){
 const menus=[],courses=[];
 let menu=null,course=null;
 function close(t){
  if(course){
   const hit=summarize(course,t);
   if(hit)courses.push(hit);
  }
  course=null;
 }
 function push(g,t){
  const m=menuFrame(g);
  if(m){
   if(course?.games.length)close(t);
   const prev=menu;
   menu=choice(menu,m,t);
   if(prev!==menu)menus.push(menu);
   course=null;
   return;
  }
  if(menu&&t-menu.last>=.45){
   // In 34 a very fast move and confirm can happen entirely between 2 Hz
   // samples. Two CLASS SELECT headings justify revisiting the menu, never
   // a pass on their own. A payment dialog can separate the two screens.
   const recent34=menu.version===34&&t-menu.last<=35;
   // Keep following the class list after the initial confirmation window.
   // A player may browse for a minute or open the options over the list.
   const choosing=(recent34||course?.followedByClass&&t-menu.last<=360)&&!course?.games.length&&classFrame(g);
   if(choosing){
    const prev=menu.nextPage;
    menu.nextPage={last:t,count:prev&&t-prev.last<=.65?prev.count+1:1};
   }
   const next=recent34&&menu.nextPage?.count>=2;
   if(!course&&(next||menu.pick&&(menu.samples>=2||menu.pick.best>=.82)))
    course={menu,games:[],observations:[],last:menu.last};
   if(next&&course)course.followedByClass=true;
   if(choosing){
    if(course)course.classLast=t;
    return;
   }
   if(!menu.pick&&!recent34&&!course?.followedByClass&&t-menu.last>12)menu=null;
  }
  if(!course)return;
  const c=course,events=c.observations,latest=events.at(-1);
  if(t-c.menu.last>2400||t-c.last>(c.games.length?135:360)||latest&&t-latest.t>120||
     c.exit?.count>=2&&t-c.exit.last>1.5){
   close(t);menu=null;return;
  }
  // Some versions spend tens of seconds on rewards before GAME OVER.
  // Only extend to an explicit matching exit in the same credit.
  // A missing or failed result must still close at GAME OVER. Never
  // attach another credit without a mode page to the previous course.
  if(exitFrame(g,c.menu.version)){
   if(!c.exit||t-c.exit.last>1)c.exit={count:0};
   c.exit.last=t;c.exit.count++;
   if(c.exit.count>=2&&latest?.kind!=='pass'){close(t);menu=null}
   return;
  }
  if(c.exit?.count>=2){close(t);menu=null;return}
  const lanes=playing(g);
  if(lanes){
   // A new play after the final report cannot belong to that report.
   if(latest&&t-latest.t>2){close(t);menu=null;return}
   let game=c.games.at(-1);
   if(!game||t-game.last>4){
    game={first:t,last:t,count:0,single:0,double:0};
    c.games.push(game);
   }
   game.last=t;game.count++;c.last=t;
   if(lanes==='DP')game.double++;
   if(lanes==='1P'||lanes==='2P')game.single++;
   if(game.count>=4)menu=null;
   return;
  }
  if(!c.games.length||t-c.games[0].first<12||latest&&t-latest.t>10)return;
  const o=result(g);
  if(!o?.kind||!['pass','fail'].includes(o.kind))return;
  if(o.kind==='pass'&&!latest&&!mature(c,t))return;
  events.push({t,kind:o.kind,side:o.side});c.last=t;
 }
 function finish(d){
  close(d);
  return {menus:menus.filter(m=>m.samples>=2),courses};
 }
 return {push,finish,pending:()=>!!course?.games.length};
}

async function range(f,start,seconds,fps=12){
 start=Math.max(0,start);
 const {stdout}=await exec(ff,['-nostdin','-v','error','-ss',String(start),'-i',f,'-t',String(seconds),
  '-an','-vf','fps='+fps+',scale=640:360:flags=bilinear,format=gray','-f','rawvideo','pipe:1'],
  {encoding:'buffer',windowsHide:true,maxBuffer:32*1024*1024});
 if(stdout.length%N)throw Error('段位画面解码不完整');
 const frames=[];
 for(let i=0;i<stdout.length/N;i++)frames.push({g:stdout.subarray(i*N,(i+1)*N),t:start+(i+.5)/fps});
 return frames;
}
function confirmed(frames,version,followedByClass=false,menuFrame=identify){
 let menu;
 for(const {t,g} of frames){
  const m=menuFrame(g);
  if(m)menu=choice(menu,m,t);
 }
 if(menu?.version!==version||!menu.pick)return null;
 const pick=menu.pick;
 if(pick.count>=4)return pick;
 // Only relax the fast-confirmation window for a strong final selection
 // followed by an independently verified 34 class page, never a lone flash.
 const adjacent=menu.last-pick.first<=(pick.count-1)/12+.025;
 return version===34&&followedByClass&&pick.count>=2&&pick.best>=.82&&adjacent?pick:null;
}
// Re-read only the exit from CLASS. A final switch lasting less than a
// coarse scan interval must not turn an ordinary credit into a course.
async function confirmMenu(file,c){
 const pick=confirmed(await range(file,c.menuEnd-1.65,3),c.version,c.followedByClass);
 if(!pick)return false;
 // Preserve the coarse selection when the dense window starts inside
 // it. A later confirmed re-selection takes priority over the coarse pick.
 const windowStart=Math.max(0,c.menuEnd-1.65);
 const selected=pick.first<=windowStart+.1?Math.min(c.selectedAt,pick.first):pick.first;
 c.start=Math.max(0,selected-.12,c.menuEnd-3);
 return true;
}
// At 12 Hz a sample is centred on a 1/12 second interval. Keep the last
// three seconds ending at confirmation. Snap to a visible class list if
// an options overlay or the incoming animation covers the target time.
function classOpening(frames,gameStart,visible=classSelect34){
 const selection=frames.filter(r=>r.t<gameStart&&visible(r.g));
 const last=selection.at(-1)?.t;
 if(selection.length<2)return {selection:[],card:[]};
 const confirmedAt=last+1/24;
 const start=selection.find(r=>r.t>=confirmedAt-3)?.t;
 const card=frames.filter(r=>r.t>=confirmedAt+.15&&r.t<Math.min(confirmedAt+2.5,gameStart));
 return {start,confirmedAt,selection,card};
}
async function openingFor(file,c){
 if(c.version!==34)return {selection:[],card:[]};
 // A very brief return from options can fall between two 2 Hz samples.
 // Search near the first song as well if the last sighting was far back.
 if(!Number.isFinite(c.classLast)||c.gameStart-c.classLast>7){
  const from=Math.max(c.menuEnd,c.gameStart-10.5);
  if(c.gameStart>from){
   const recent=classOpening(await range(file,from,c.gameStart-from),c.gameStart);
   if(recent.start!=null&&(!Number.isFinite(c.classLast)||recent.confirmedAt>c.classLast))return recent;
  }
 }
 if(!Number.isFinite(c.classLast))return {selection:[],card:[]};
 return classOpening(await range(file,Math.max(c.menuEnd,c.classLast-4.1),7.4),c.gameStart);
}
async function refine(f,d,c){
 const frames=await range(f,c.resultLast-1.6,4.5);
 let last;
 const report=[];
 const reject=warning=>({ok:false,pass:false,edit:{version:VERSION,warning}});
 for(const {g,t} of frames){
  const o=verdict(g);
  if(o.kind==='fail')return reject('段位未合格');
  if(o.kind!=='pass')continue;
  if(c.side&&o.side&&o.side!==c.side)return reject('段位成绩所在侧不一致');
  report.push({g,t});last=t;
 }
 if(report.length<4||!last)return reject('段位结果无法再次确认');
 const opening=await openingFor(f,c);
 const start=opening.start??c.start;
 const {dan,rank,playStyle}=courseName(c,opening.selection,opening.card,report);
 let end=Math.min(d,c.stop,last+1/24),exitAt;
 if(c.exitAt>last){
  const outro=await range(f,c.exitAt-1.5,3.6);
  const visible=outro.filter(({g,t})=>t<c.stop&&gameOver(g,c.version));
  if(visible.length>=4){
   exitAt=visible.at(-1).t;
   end=Math.min(d,c.stop,exitAt+1/24);
  }
 }
 if(end<=c.at||end<=c.gameLast||start>=c.gameStart)return reject('段位录像不完整');
 return {ok:true,start,end,pass:true,dan,edit:{version:VERSION,edition:c.version,menuEnd:c.menuEnd,
  classConfirmedAt:opening.confirmedAt,playStyle,rank,
  gameStart:c.gameStart,gameLast:c.gameLast,games:c.games,side:c.side,first:c.first,resultLast:last,exitAt,reportTime:last-start}};
}
async function checkOutput(file,duration,edit){
 const frames=await range(file,0,1.3);
 if(edit.classConfirmedAt!=null){
  if(!frames.slice(0,5).some(({g})=>classSelect34(g)))return '段位成片片头未包含选段列表';
 }else if(!frames.some(({g})=>{const m=identify(g);return m?.version===edit.edition&&m.selected}))
  return '段位成片片头未包含段位选择';
 const tail=await range(file,(edit.exitAt?edit.reportTime:duration)-1.6,1.65);
 let good=0;
 for(const {g} of tail){
  const o=verdict(g);
  if(o.kind==='fail')return '段位结果为不合格';
  if(o.kind==='pass')good++;
 }
 if(good<3)return '段位成片未能确认合格';
 if(edit.exitAt){
  const end=await range(file,duration-1.4,1.45);
  if(!end.some(({g})=>gameOver(g,edit.edition)))return '段位成片末尾缺少本局结束画面';
 }
}
module.exports={VERSION,range,createTracker,confirmed,confirmMenu,classOpening,refine,checkOutput};
