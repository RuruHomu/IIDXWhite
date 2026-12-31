'use strict';
// Classification happens before editing. A failed or truncated CLASS attempt
// still owns its songs, so it cannot silently fall back to individual exports.
const course=require('./course.cjs');
const multi=require('./generations.cjs');
const levels=require('./boundary-level.cjs');

function combine(scores,games,menus,courses,all){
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
  if(all){
   result.push({...fields,boundary:true});
   continue;
  }
  // The 34 reader retains its reference black frames and short-result
  // recovery. A second generic hit inside this play is not a second song.
  const hit=edition===34&&native.find(s=>overlaps(s,h)&&s.validRun!==false);
  if(hit){
   result.push({...hit,version:34,side:h.side,gameLast:h.gameLast,
    pageStarts:h.pageStarts,resultLast:Math.max(hit.resultLast||0,h.resultLast||0)||undefined});
  }else result.push({...fields,multiScore:true});
 }
 if(!all)for(const hit of native){
  if(!ordinary.some(g=>overlaps(hit,g)))result.push(hit);
 }
 return result.sort((a,b)=>a.at-b.at);
}

function createTracker(){
 const ordinary=multi.createTracker(),dan=course.createTracker();
 function push(gray,t){
  ordinary.push(gray,t);
  dan.push(gray,t);
 }
 async function finish(file,d,scores,player,active=()=>{},log=()=>{}){
  const games=ordinary.finish(d);
  const {menus,courses}=dan.finish(d);
  const verified=[];
  for(const c of courses){
   active();
   if(await course.confirmMenu(file,c)){
    verified.push(c);
    log('IIDX '+c.version+' · 段位认定 · '+(c.warning||'检测到合格画面'));
   }
  }
  return combine(scores,games,menus,verified,player.capture==='all');
 }
 function scanning(scores){
  if(dan.pending())return '正在核对段位进程';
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
  Object.assign(row,await course.refine(f,d,h));
  if(!row.ok)row.error=row.edit.warning;
 }else if(h.multiScore){
  // Wipe and score must belong to this same play. Never supply a default
  // edition, or convert an uncertain score to a complete-song upload.
  const result=await multi.refine(f,d,h);
  const edition=result.version;
  const matched=Number.isInteger(edition)&&edition>=22&&edition<=34&&
   (!h.family||h.family===(edition<28?1:edition<30?2:3));
  Object.assign(row,{gameVersion:matched?edition:0,edit:result.edit,start:result.start,end:result.end,sure:false});
  if(!matched||!result.ok||!Number.isInteger(result.edit?.lastFrame)){
   row.error=result.edit?.warning||'无法确认游玩代数或结算结束转场，已跳过';
   return row;
  }
  const read=await inspect(f,d,{...h,version:edition},date,player);
  Object.assign(row,read,{id,gameVersion:edition,edit:result.edit,start:result.start,end:result.end,ok:!read.error});
 }else{
  if(!h.boundary||player.capture!=='all'){
   row.error='未确认成绩，已按筛选设置跳过';row.sure=false;
   return row;
  }
  row.boundary=true;
  row.title='单曲 '+String(h.ordinal).padStart(2,'0')+' · '+date;
  const result=await multi.refine(f,d,h);
  row.gameVersion=result.version||row.gameVersion;
  Object.assign(row,{edit:result.edit,ok:result.ok,start:result.start,end:result.end});
  // Level is optional metadata for the upload destination. A cropped or
  // unreadable footer must not change the clip decision or the lamp log.
  if(row.ok){
   const level=await levels.readLevel(f,h,row.gameVersion).catch(()=>undefined);
   if(level!=null)row.level=level;
  }
 }
 return row;
}
module.exports={combine,createTracker,prepare};
