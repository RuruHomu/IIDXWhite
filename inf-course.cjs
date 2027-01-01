'use strict';

// INFINITAS can start at CLASS SELECT without an arcade credit/mode menu.
// A menu hover is never sufficient. Only a confirmed class load owns the
// following plays. An unfinished course owns them too, but cannot post.
const cues=require('./inf-class.cjs');
const {inspect}=require('./goukaku.cjs');
const {gameSide}=require('./generations.cjs');
const {range}=require('./course.cjs');
const VERSION='inf-course-1';
const judge=g=>inspect(g);
const {isMusicSelect:selectMusic}=require('./inf-signals.cjs');
const goodRun=r=>r.n>=24&&r.last-r.first>=16;
function modeOf(games){
 const sides=new Set(games.map(r=>['1P','2P','DP'].find(s=>r[s]>=r.n*.72)).filter(Boolean));
 const side=sides.size===1?[...sides][0]:'';
 return {side,playStyle:side==='DP'?'DP':side?'SP':'',mixed:sides.size>1};
}
function outcome(observations,side,min,gap){
 let last=-Infinity,count=0,longest=0;
 const sides=new Set();
 for(const o of observations){
  if(o.kind==='fail')return '段位未合格';
  if(o.kind!=='pass')continue;
  if(o.side)sides.add(o.side);
  count=o.t-last<=gap?count+1:1;
  last=o.t;longest=Math.max(longest,count);
 }
 if(sides.size>1||(sides.size&&side&&side!=='DP'&&!sides.has(side)))return '段位成绩所在侧不一致';
 return longest<min?'未检测到完整的段位合格画面':'';
}
function summarize(c,stop){
 const games=c.runs.filter(goodRun);
 if(!games.length)return;
 const {side,playStyle,mixed}=modeOf(games);
 const gameStart=games[0].first,gameLast=games.at(-1).last;
 const first=c.reportStart??gameLast,resultLast=c.reportLast??gameLast;
 const warning=mixed?'段位游玩侧不一致':games.length!==4?'未确认完整的四首段位曲':
  outcome(c.observations,side,3,.65);
 const pass=!warning;
 return {
  course:true,inf:true,version:'INF',pass,validRun:pass,ok:pass,warning,side,playStyle,
  menuStart:c.menuStart,menuEnd:c.menuEnd,cardFirst:c.cardFirst,cardLast:c.cardLast,
  start:Math.max(c.menuStart,c.menuEnd-3),gameStart,gameLast,games:games.length,
  first,resultLast,at:(first+resultLast)/2,end:Math.min(stop,c.reportLast==null?gameLast+90:resultLast+.5),stop
 };
}
function createTracker({selection=cues.selection,loading=cues.loading,report=cues.report,
                        verdict=judge,playing=gameSide,musicSelect=selectMusic}={}){
 let menu,run;
 const hits=[];
 function close(t){
  if(run){
   const hit=summarize(run,t);
   if(hit)hits.push(hit);
  }
  run=null;menu=null;
 }
 function push(g,t,side){
  if(selection(g)){
   if(run)close(t);
   if(!menu||t-menu.last>30)menu={first:t,last:t,n:0};
   menu.n++;menu.last=t;delete menu.load;
   return;
  }
  if(!menu&&!run)return;
  if(musicSelect(g)){close(t);return}
  if(menu){
   if(t-menu.last>18){menu=null;return}
   if(menu.n>=2&&loading(g)){
    if(!menu.load||t-menu.load.last>.8)menu.load={first:t,n:0};
    const l=menu.load;
    l.last=t;l.n++;
    if(l.n>=2){
     run={menuStart:menu.first,menuEnd:menu.last,cardFirst:l.first,cardLast:t,runs:[],observations:[]};
     menu=null;
    }
   }
   return;
  }
  const c=run;
  if(!c.runs.length&&loading(g)){c.cardLast=t;return}
  const prev=c.runs.at(-1);
  if(t-c.cardLast>2400||t-(c.reportLast??prev?.last??c.cardLast)>120||
     c.reportLast!=null&&t-c.reportLast>2){close(t);return}
  if(prev&&t-prev.last>=.5&&report(g)){
   c.reportStart??=t;c.reportLast=t;
   const v=verdict(g);
   if(v.kind==='pass'||v.kind==='fail')c.observations.push({t,kind:v.kind,side:v.side});
   return;
  }
  const lanes=side??playing(g);
  if(!lanes)return;
  if(c.reportLast!=null){close(t);return}
  if(!prev||t-prev.last>4){
   if(c.runs.filter(goodRun).length>=4){close(t);return}
   c.runs.push({first:t,n:0,'1P':0,'2P':0,DP:0});
  }
  const game=c.runs.at(-1);
  game.last=t;game.n++;game[lanes]++;
 }
 return {push,finish(d){close(d);return hits.slice()},pending:()=>!!run};
}

// Re-read only the last selection and the verified report, never a stored
// record on the selection screen. If options obscured the three-second
// target, advance to the next unobstructed list instead of starting there.
function opening(frames,until,visible=cues.selection){
 const all=frames.filter(a=>a.t<until&&visible(a.g));
 if(all.length<2)return null;
 const confirmedAt=all.at(-1).t+1/24;
 const selection=all.filter(a=>a.t>=confirmedAt-3);
 if(selection.length<2)return null;
 return {selection,start:selection[0].t,confirmedAt};
}
function readings(frames){
 return frames.filter(a=>cues.report(a.g)).map(({g,t})=>{
  const {kind,side}=judge(g);
  return {g,t,kind,side};
 });
}
async function refine(file,d,c){
 const reject=warning=>({ok:false,pass:false,edit:{version:VERSION,warning}});
 if(!c.pass||c.games!==4)return reject(c.warning||'未确认完整的四首段位曲');
 const head=opening(await range(file,c.menuEnd-3.8,4.8),c.cardFirst);
 if(!head||head.start>=c.gameStart)return reject('未能再次确认 INF 选段画面');
 const card=(await range(file,c.cardFirst-.45,2.7)).filter(a=>a.t<c.gameStart&&cues.loading(a.g));
 if(card.length<3)return reject('未能再次确认 INF 段位载入画面');
 const tail=readings((await range(file,c.resultLast-1.8,3)).filter(a=>a.t<c.stop&&a.t>c.gameLast));
 const warning=outcome(tail,c.side,4,.13);
 if(warning)return reject(warning);
 const last=tail.at(-1).t;
 const end=Math.min(d,c.stop,last+1/24);
 if(end<=c.at||end<=c.gameLast)return reject('段位录像不完整');
 const rank=cues.rankFrom({...head,card,report:tail});
 const {playStyle,side}=c;
 return {ok:true,pass:true,start:head.start,end,dan:(playStyle||'')+(rank||'段位认定'),
  edit:{version:VERSION,edition:'INF',menuEnd:c.menuEnd,classConfirmedAt:head.confirmedAt,
   cardTime:card[0].t-head.start,gameStart:c.gameStart,gameLast:c.gameLast,games:c.games,side,playStyle,
   rank,first:c.first,resultLast:last,reportTime:last-head.start}};
}
async function checkOutput(file,duration,edit){
 const head=await range(file,0,.65);
 if(!head.slice(0,4).some(a=>cues.selection(a.g)))return 'INF 段位成片片头未包含选段列表';
 const card=await range(file,Math.max(0,edit.cardTime-.2),1);
 if(!card.some(a=>cues.loading(a.g)))return 'INF 段位成片未包含载入画面';
 const tail=readings(await range(file,Math.max(0,duration-1.65),1.7));
 const warning=outcome(tail,edit.side,3,.14);
 if(warning||tail.at(-1)?.t<duration-.20)return warning||'INF 段位成片未保留最后的合格画面';
}
module.exports={VERSION,createTracker,opening,refine,checkOutput};
