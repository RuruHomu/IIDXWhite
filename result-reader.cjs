'use strict';
const {PNG}=require('pngjs');
const {identify,normalize,sceneFallback}=require('./vision.cjs');
const {textImage,clearName,kinds,matchSong,norm,chartName}=require('./recognition.cjs');
const {readLegacy,strokedTitle}=require('./legacy-reader.cjs');
const {readRibbon}=require('./boundary-level.cjs');
const charts=['SPB','SPN','SPH','SPA','SPL','DPN','DPH','DPA','DPL'];
const defaultPlayer={mode:'SP',side:'1P'};
const known=n=>Number.isInteger(n)&&n!==-1&&n>=-4&&n<=3;
const validNumber=n=>Number.isInteger(n)&&n>=0;
const digits=s=>/^\d{1,4}$/.test(String(s).trim())?Number(s):null;
const customName=i=>['','H-CLEAR','EXH-CLEAR','FULL COMBO'][i]||'UNKNOWN';

// A contradictory score and DJ letter are unsafe for scoring. They do not
// invalidate a separately confirmed lamp upgrade. Never infer a missing DJ
// from the EX score alone. The one-point allowance covers boundary rounding.
function verifyScore(r){
 for(const [score,dj] of [['prevScore','prevDj'],['score','dj']]){
  const value=r[score],letter=r[dj];
  if(!validNumber(value)||!r.notes)continue;
  const tier=['F','E','D','C','B','A','AA','AAA'].indexOf(letter);
  const max=2*r.notes;
  const inconsistent=tier>=0&&(tier>0&&value+1<(tier+1)*max/9||tier<7&&value-1>=(tier+2)*max/9);
  if(value>max||inconsistent){
   r[score]=null;
   if(inconsistent)r[dj]='';
   r.scoreStamp=false;
  }
 }
 return r;
}
function mergeFrames(frames){
 if(!frames.length)throw Error('未能解码结算画面');
 const quality=v=>(v.key?12:0)+(known(v.lamp)?4:0)+(known(v.prev)?2:0)+(v.notes?1:0)+(v.chart?1:0)+(v.dj ? .01 : 0);
 const best=frames.reduce((a,b)=>quality(a)>=quality(b)?a:b);
 const sameSource=v=>v.key&&v.key===best.key&&v.chart===best.chart&&v.side===best.side&&
  (!v.notes||!best.notes||v.notes===best.notes)&&(!v.level||!best.level||v.level===best.level);
 const eligible=frames.filter(v=>sameSource(v)&&!v.conflict);
 const lamps=eligible.filter(v=>known(v.lamp));
 const consistent=lamps.filter(v=>v.lamp===best.lamp);
 const conflict=!!(best.conflict||frames.some(v=>v.key&&best.key&&!sameSource(v))||
  lamps.some(v=>v.lamp!==best.lamp||v.lampKind!==best.lampKind));
 const {stamp,scoreStamp,weak,hint,layout,...fields}=best;
 // A scan may catch an animation. Never transfer an old value from the
 // other panel or let a single frame alone authorise an automatic clip.
 function consensus(key,valid,empty){
  // SCORE and DJ appear before the lamp animation settles. Their own
  // duplicate, matching key/side samples are valid independently.
  const v=eligible.map(x=>x[key]).filter(valid);
  return v.length>=2&&v.every(x=>x===v[0])?v[0]:empty;
 }
 const old=consistent.filter(v=>known(v.prev));
 const oldConflict=eligible.some(v=>v.prevConflict)||old.some(v=>v.prev!==old[0].prev||v.prevKind!==old[0].prevKind);
 fields.prev=!oldConflict&&old.length>=2?old[0].prev:-1;
 fields.prevKind=fields.prev===-1?'UNKNOWN':old[0].prevKind;
 for(const k of ['dj','prevDj'])fields[k]=consensus(k,s=>/^(A{1,3}|[B-F])$/.test(s),'');
 for(const k of ['score','prevScore','bp','prevBp'])fields[k]=consensus(k,validNumber,null);
 const scoreConflict=['score','prevScore'].some(k=>new Set(eligible.map(v=>v[k]).filter(validNumber)).size>1);
 const improved=!conflict&&!oldConflict&&consistent.filter(v=>v.stamp).length>=2;
 const scoreImproved=!conflict&&!scoreConflict&&validNumber(fields.score)&&
  eligible.filter(v=>v.scoreStamp&&v.score===fields.score).length>=2&&
  (fields.prevScore===null||fields.score>fields.prevScore);
 const sure=!!(best.key&&known(best.lamp)&&consistent.length>=2&&!conflict);
 return {...fields,sure,conflict,prevConflict:oldConflict,scoreConflict,improved,scoreImproved,resultSamples:consistent.length};
}

// Separately filmed results can be spliced after a ranking tab with the
// same skin. Only a repeated, populated second reading can veto the play.
// A statistics panel or a fading result alone is not contrary evidence.
function differentResult(a,b){
 if(!a?.key||!b?.key||!a.sure||!b.sure)return false;
 if(a.key!==b.key||a.side!==b.side||a.chart!==b.chart||a.level!==b.level||a.notes!==b.notes)return true;
 if(a.lamp!==b.lamp||a.lampKind!==b.lampKind)return true;
 return ['score','prevScore'].some(k=>validNumber(a[k])&&validNumber(b[k])&&a[k]!==b[k]);
}

function createReader({cfg,getDb,gray,values,rect,similarity,pick,isPersonal,frame,active,uid,recognize,getOCR}){
 // A user annotation replaces its object. Avoid repeatedly serialising
 // thousands of reference samples during a multi-hour scan.
 const sceneCache=new WeakMap();
 const customScene=k=>{
  const item=cfg[k];
  if(!item)return false;
  if(!sceneCache.has(item))sceneCache.set(item,!!isPersonal(k));
  return sceneCache.get(item);
 };
 function scene(buf,player=defaultPlayer){
  let [type,q]=pick(buf,640,360,['result'],cfg.layout34 ? .73 : .81);
  if(!type)[type,q]=pick(buf,640,360,['game'],.81,.01);
  return type?[type,q]:sceneFallback(buf,player,cfg,customScene);
 }
 async function resultText(im,k,layout,variant=0,jp=false){
  let area;
  if(['title','artist','notes'].includes(k)&&isPersonal(k)){
   const {x,y,w,h}=rect(cfg[k].a,im.width,im.height);area=[x,y,w,h];
  }else if(['title','artist','chart'].includes(k)){
   const {x,y}=layout?.footer||{x:0,y:0};
   const [x0,y0,w,h]=({title:[540,958,840,36],artist:[540,998,840,31],
    chart:variant===1?[725,1035,140,25]:[694,1035,208,25]})[k];
   area=[x+x0,y+y0,w,h];
  }else if(k==='lamp'||k==='prev'){
   const old=k==='prev';
   const {x,y}=layout?.offset(old?277:439,427)||{x:0,y:0};
   area=[x+(old?202:364),412+y,150,30];
  }
  if(!area)return '';
  const pic=k==='title'&&variant==='stroke'?
   strokedTitle(im,[area[0],area[1]-4,area[2],area[3]+9],145):textImage(im,k,area,variant);
  if(!pic)return '';
  const reader=await getOCR(jp);
  await reader.setParameters({tessedit_pageseg_mode:'7',tessedit_char_whitelist:
   k==='lamp'||k==='prev'?'ABCDEFGHIJKLMNOPQRSTUVWXYZ- ':k==='notes'?'0123456789':
   k==='chart'?(variant===1?'ABCDEFGHIJKLMNOPQRSTUVWXYZ':'ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789'):''});
  return (await reader.recognize(pic)).data.text.trim().replace(/\s+/g,' ');
 }
 function extractResult(input,player=defaultPlayer){
  const im=normalize(input),g=gray(im);
  const choose=(keys,min=.91)=>pick(g,1920,1080,keys.filter(k=>isPersonal(k)||!cfg.layout34),min,.045)[0];
  const data=cfg.layout34?identify(im,getDb(),values,similarity,()=>g,player):{};
  const customChart=choose(charts,.87);
  let conflict=false,weak=false;
  if(customChart){
   if(data.mode&&data.mode!==customChart.slice(0,2))conflict=true;
   data.chart=customChart;
   data.mode=customChart.slice(0,2);
   data.side??=player.side;
  }
  for(const [key,prefix] of [['lamp','lamp'],['prev','old']]){
   const sample=choose([0,1,2,3].map(i=>prefix+i));
   const index=sample?+sample.slice(-1):-1;
   const value=data[key]??-1;
   if(known(value)&&index>=0&&Math.max(value,0)!==index){
    if(key==='prev')data.prevConflict=true;
    else conflict=true;
   }
   data[key]=known(value)?value:index;
   data[key+'Kind']=data[key+'Kind']||customName(index);
   if(!known(value)&&index>=0)weak=true;
  }
  if(data.key&&(customChart||['title','artist','notes'].some(isPersonal))){
   for(const k of ['key','title','level','method'])delete data[k];
  }
  return {...data,weak,conflict};
 }
 // INF shares the modern scoreboard, but an arcade player's calibration
 // and arcade-only chart revisions must not change the PC score.
 let infReader,allCharts,infCharts;
 function getInfDb(){
  const db=getDb();
  if(db!==allCharts){allCharts=db;infCharts=db.filter(row=>row.platforms?.includes('INF'))}
  return infCharts;
 }
 async function readResult(input,player=defaultPlayer,version=34){
  if(version==='INF'){
   infReader??=createReader({cfg:{layout34:true},getDb:getInfDb,gray,values,rect,similarity,
    pick:()=>[],isPersonal:()=>false,frame,active,uid,recognize,getOCR});
   return verifyScore(await require('./inf-reader.cjs').readResult(normalize(input),player,getInfDb(),getOCR,infReader.readResult));
  }
  if(Number.isInteger(version)&&version>=22&&version<=29){
   return verifyScore(await readLegacy(normalize(input),player.mode==='DP'?'DP':player.side,version,getDb(),getOCR));
  }
  const im=normalize(input),data=extractResult(im,player),db=getDb();
  const {layout}=data;
  delete data.layout;
  if(isPersonal('notes')){
   const n=digits((await resultText(im,'notes',layout)).replace(/\s/g,''));
   if(n>0)data.notes=n;
  }
  if(cfg.layout34&&!data.notes&&!(isPersonal('title')&&isPersonal(data.chart)))return data;
  if(!data.chart&&data.mode&&layout){
   // The narrow crop avoids a level rendered as trailing I/II when the
   // level and name run together (common with NORMAL and HYPER).
   const diff=chartName(await resultText(im,'chart',layout,1))||chartName(await resultText(im,'chart',layout));
   if(diff&&charts.includes(data.mode+diff))data.chart=data.mode+diff;
  }
  if(!data.key&&data.chart){
   if(cfg.layout34&&data.notes){
    const artist=await resultText(im,'artist',layout);
    const attempt=async(v,jp=false)=>{
     const title=await resultText(im,'title',layout,v,jp);
     const m=matchSong({title,artist:v===2?await resultText(im,'artist',layout,2):artist,
      chart:data.chart,notes:data.notes},db);
     if(m.hint)data.hint=m.hint;
     if(m.song){
      const {key,title,level}=m.song;
      Object.assign(data,{key,title,level,method:m.method});
     }
    };
    for(const v of [0,1,2]){
     await attempt(v);
     if(data.key)break;
    }
    if(!data.key&&!data.hint&&version>=30&&version<=33&&!isPersonal('title'))await attempt('stroke');
    if(!data.key&&!data.hint){
     await attempt(0,true);
     if(!data.key&&!data.hint)await attempt(1,true);
    }
   }else{
    const title=norm(cfg.layout34?await resultText(im,'title',layout):await recognize(im,'title'));
    const candidates=title.length>=2?db.filter(s=>s.chart===data.chart&&norm(s.title)===title):[];
    if(candidates.length===1){
     const {key,title,level}=candidates[0];
     Object.assign(data,{key,title,level,method:'exact',weak:true});
    }
   }
  }
  for(const k of ['lamp','prev']){
   if(known(data[k])||!layout||!data.key)continue;
   const name=clearName(await resultText(im,k,layout));
   if(name){data[k+'Kind']=name;data[k]=kinds[name];data.weak=true}
  }
  for(const k of ['score','bp','dj']){
   if(cfg[k]&&(isPersonal(k)||!cfg.layout34)){
    const raw=await recognize(im,k,k!=='dj');
    data[k]=k==='dj'?(/^(A{1,3}|[B-F])$/.test(raw)?raw:''):digits(raw);
   }
  }
  if(version>=30&&version<34&&(data.key||data.hint)){
   // Song tables can reflect a later revision of the chart. Score filters
   // and upload groups depend on the level displayed on this cabinet.
   const band=readRibbon(im,version,data.side);
   if(!band||' NHALB'[band.hue]!==data.chart?.slice(2)){
    delete data.key;delete data.level;delete data.hint;
   }else{
    data.level=band.level;
    if(data.hint)data.hint={...data.hint,level:band.level};
   }
  }
  return verifyScore(data);
 }
 async function inspect(f,d,hit,day,player=defaultPlayer){
  const {at,start,end,pass,ok}=hit;
  const row={id:uid(),f,date:day,d,at,start:+start.toFixed(2),end:+Math.min(end+.24,d).toFixed(2),ok,pass,sure:false,prev:-1,lamp:-1};
  if(pass){
   row.dan=(await recognize(PNG.sync.read(await frame(f,at)),'rank'))||'段位认定';row.sure=true;
   return row;
  }
  const version=hit.version||34;
  const perspective=hit.side?{...player,mode:hit.side==='DP'?'DP':'SP',side:hit.side==='DP'?'1P':hit.side}:player;
  const frames=[];
  // Coarse sampling is at 2 Hz. When the player skips the screen, the one
  // coarse hit can precede the populated CLEAR TYPE by half a second.
  const offsets=hit.n===1?[0,-.05,.08,-.14,.23,.43,.58,.72,-.30]:
   hit.n===2?[0,.23,.31,.40,-.21,.14,.55,.66]:[0,-.25,.18,-.48,.38,.08];
  let closePair=false;
  for(let i=0;i<offsets.length;i++){
   const offset=offsets[i];
   const t=at+offset;
   if(t<0||t>=d||t<(hit.first??0)-.32||t>(hit.resultLast??d)+.75)continue;
   active();
   const raw=await frame(f,t);
   if(!raw.length)continue;
   const x=await readResult(PNG.sync.read(raw),perspective,version);
   frames.push(x);
   // A player can dismiss the result almost as soon as the lamp appears.
   // Add one close pair around the first populated frame in this case.
   if(hit.n<=2&&!closePair&&x.key&&known(x.lamp)){
    closePair=true;
    const extra=[offset+.05,offset-.05].filter(t=>offsets.every(s=>Math.abs(t-s)>.025));
    offsets.splice(i+1,0,...extra);
   }
   if(x.hint&&!x.key){
    const agree=frames.filter(v=>v.hint?.key===x.hint.key&&!v.key&&v.side===x.side&&
     v.chart===x.chart&&v.notes===x.notes&&v.hint.level===x.hint.level);
    if(agree.length>=2){
     const {key,title,level}=x.hint;
     for(const v of agree)Object.assign(v,{key,title,level,method:'consensus'});
    }
   }
   if(frames.length<2)continue;
   const combined=mergeFrames(frames);
   // A speed-modified INF play has blank previous-best fields. Once the
   // current result agrees, further OCR cannot supply a missing history.
   if(version==='INF'&&hit.infPractice&&combined.sure&&combined.dj&&
      validNumber(combined.score)&&validNumber(combined.bp))break;
   if(combined.sure&&(combined.lamp===0||known(combined.prev)&&combined.dj&&
     validNumber(combined.score)&&validNumber(combined.prevScore)))break;
  }
  Object.assign(row,mergeFrames(frames));
  if(version==='INF'&&frames.some(v=>v.infPractice))row.infPractice=true;
  if(!row.sure||!Number.isFinite(hit.resultLast)||hit.resultLast-at<4)return row;
  const checks=[...(hit.pageStarts||[]).slice(-3).map(t=>Math.min(t+1.35,hit.resultLast-.36)),hit.resultLast-1.1];
  if(hit.resultLast-at>13)checks.push(at+(hit.resultLast-at)*.55);
  const covered=[];
  for(const t of checks){
   if(t<at+2||t>=d-.18||covered.some(s=>Math.abs(s-t)<.65))continue;
   covered.push(t);
   const other=[];
   for(const time of [t,t+.15]){
    active();
    const buf=await frame(f,time);
    if(!buf.length)break;
    const v=await readResult(PNG.sync.read(buf),perspective,version);
    if(!v.key||!known(v.lamp)||!differentResult(row,{...v,sure:true}))break;
    other.push(v);
   }
   if(other.length===2&&differentResult(row,mergeFrames(other))){
    row.conflict=true;row.sure=false;row.ok=false;
    row.error='同一段录像中出现不同结算，已跳过并保留原录像';
    break;
   }
  }
  return row;
 }
 return {scene,readResult,extractResult,inspect};
}
module.exports={createReader,mergeFrames,verifyScore,differentResult};
