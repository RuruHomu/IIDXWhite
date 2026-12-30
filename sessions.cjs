'use strict';
// Classification happens before editing. A failed or truncated CLASS attempt
// still owns its songs, so it cannot silently fall back to individual exports.
const course=require('./course.cjs');
const multi=require('./generations.cjs');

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
 const legacy=h=>version(h)>=22&&version(h)<34;
 const ordinary=games.filter(g=>!inCourse(g));
 let ordinal=0;
 for(const h of ordinary){
  ordinal++;
  if(all||legacy(h)||!version(h)&&h.family<3){
   result.push({...h,boundary:true,ordinal,version:version(h)});
  }
 }
 if(!all){
  for(const hit of scores){
   if(hit.pass||inCourse(hit))continue;
   const game=ordinary.find(g=>same(hit,g));
   if(game?result.some(h=>h.boundary&&same(h,game)):legacy(hit))continue;
   result.push(hit);
  }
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
 return {push,finish,scanning};
}
async function prepare({id,f,d,date,h,player}){
 const row={id,f,d,date,at:h.at,start:h.start,end:h.end,gameVersion:h.version||0,side:h.side,sure:true,
  ok:false,pass:false};
 if(h.course){
  row.dan='段位认定';
  if(!h.pass){row.error=h.warning;return row}
  Object.assign(row,await course.refine(f,d,h));
  if(!row.ok)row.error=row.edit.warning;
 }else{
  row.boundary=true;
  row.title='单曲 '+String(h.ordinal).padStart(2,'0')+' · '+date;
  const result=await multi.refine(f,d,h);
  row.gameVersion=result.version||row.gameVersion;
  Object.assign(row,{edit:result.edit,ok:result.ok,start:result.start,end:result.end});
  if(player.capture!=='all'&&(!row.gameVersion||row.gameVersion===34)){
   row.ok=false;
   row.error='未能确认旧版单曲，按当前设置跳过。可改选「所有代都剪完整单曲」。';
  }
 }
 return row;
}
module.exports={combine,createTracker,prepare};
