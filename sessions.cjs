'use strict';
// Classification happens before editing. A failed or truncated CLASS attempt
// still owns its songs, so it cannot silently fall back to individual exports.
const course=require('./course.cjs');
const multi=require('./generations.cjs');
const inf=require('./inf-reader.cjs'),infCourse=require('./inf-course.cjs');

function combine(scores,games,menus,courses){
 const result=[...courses];
 // A late score page can be the only evidence of the last song.
 // Never let it bypass a confirmed CLASS interval or affect the lamp log.
 const inCourse=h=>courses.some(c=>{
  const start=h.gameStart??h.first;
  return start>=c.menuStart&&start<Math.min(c.stop,c.end)||h.first>=c.menuStart&&h.first<Math.min(c.stop,c.end);
 });
 const nearest=h=>menus.findLast(m=>m.first<=(h.gameStart??h.first)&&h.first-m.last<2700);
 const version=h=>h.version||nearest(h)?.version||0;
 const same=(a,b)=>Math.abs(a.first-b.first)<8||Number.isFinite(a.gameStart)&&
  Number.isFinite(b.gameStart)&&Math.abs(a.gameStart-b.gameStart)<8;
 const ordinary=games.filter(g=>!inCourse(g));
 const native=scores.filter(h=>!h.pass&&!inCourse(h));
 const overlaps=(h,g)=>same(h,g)||h.first>=g.first&&h.first<=(g.resultLast??g.first)+1;
 for(const [i,h] of ordinary.entries()){
  const edition=version(h);
  const fields={...h,ordinal:i+1,version:edition};
  // The 34 reader retains its reference black frames and short-result
  // recovery. A second generic hit inside this play is not a second song.
  const hit=edition===34&&native.find(s=>overlaps(s,h)&&s.validRun!==false);
  if(hit){
   result.push({...hit,version:34,side:h.side,gameLast:h.gameLast,
    pageStarts:h.pageStarts,resultLast:Math.max(hit.resultLast||0,h.resultLast||0)||undefined});
  }else result.push({...fields,multiScore:true});
 }
 for(const hit of native){
  if(!ordinary.some(g=>overlaps(hit,g)))result.push(hit);
 }
 return result.sort((a,b)=>a.at-b.at);
}

function createTracker(){
 const ordinary=multi.createTracker(),dan=course.createTracker();
 const pc=inf.createTracker(),pcDan=infCourse.createTracker();
 function push(gray,t){
  ordinary.push(gray,t);
  dan.push(gray,t);
  pc.push(gray,t);
  pcDan.push(gray,t);
 }
 async function finish(file,d,scores,player,active=()=>{},log=()=>{}){
  const scanned=ordinary.finish(d);
  // The same lane and scoreboard detector serves both platforms. Replace
  // the generic hit rather than queueing a second copy of the same song.
  const replacements=new Map(pc.finish(d,scanned).map(h=>[h.first,h]));
  const games=scanned.map(h=>replacements.get(h.first)||h);
  const {menus,courses}=dan.finish(d);
  const verified=pcDan.finish(d);
  for(const c of verified)log('IIDX INFINITAS · 段位认定 · '+(c.warning||'检测到合格画面'));
  for(const c of courses){
   active();
   if(verified.some(pc=>pc.inf&&pc.gameStart<=c.gameLast&&c.gameStart<=pc.gameLast))continue;
   if(await course.confirmMenu(file,c)){
    verified.push(c);
    log('IIDX '+c.version+' · 段位认定 · '+(c.warning||'检测到合格画面'));
   }
  }
  return combine(scores,games,menus,verified);
 }
 function scanning(scores){
  if(dan.pending()||pcDan.pending())return '正在核对段位进程';
  return '初步发现 '+Math.max(scores,ordinary.seen())+' 次结算';
 }
 return {push,finish,scanning,unresolved:ordinary.unresolved};
}
async function prepare({id,f,d,date,h,player,inspect}){
 const row={id,f,d,date,at:h.at,start:h.start,end:h.end,gameVersion:h.version||0,side:h.side,sure:true,
  ok:false,pass:false};
 if(h.course){
  row.dan='段位认定';
  if(!h.pass){row.error=h.warning;return row}
  Object.assign(row,await (h.version==='INF'?infCourse:course).refine(f,d,h));
  if(!row.ok)row.error=row.edit.warning;
 }else if(h.multiScore){
  // Wipe and score must belong to this same play. Never supply a default
  // edition, or convert an uncertain score to a complete-song upload.
  const isInf=h.inf===true&&h.version==='INF';
  const result=await (isInf?inf:multi).refine(f,d,h);
  const edition=result.version;
  const matched=isInf?edition==='INF'&&result.edit?.edition==='INF':Number.isInteger(edition)&&edition>=22&&edition<=34&&
   (!h.family||h.family===(edition<28?1:edition<30?2:3));
  Object.assign(row,{gameVersion:matched?edition:0,edit:result.edit,start:result.start,end:result.end,sure:false});
  if(!matched||!result.ok||!Number.isInteger(result.edit?.lastFrame)){
   row.error=result.edit?.warning||'无法确认游玩代数或结算结束转场，已跳过';
   return row;
  }
  const read=await inspect(f,d,{...h,version:edition},date,player);
  Object.assign(row,read,{id,gameVersion:edition,edit:result.edit,start:result.start,end:result.end,ok:!read.error});
  if(isInf&&h.infPractice)row.infPractice=true;
 }else{
  row.error='未确认成绩，已按筛选设置跳过';row.sure=false;
 }
 return row;
}
module.exports={combine,createTracker,prepare};
