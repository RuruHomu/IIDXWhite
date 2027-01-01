'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');

// The old numbers 0..3 are on disk in practice.json and upload receipts.
// Their numeric order cannot be used for a six-colour lamp comparison.
const lamps=Object.freeze([-4,-3,-2,1,2,3]),grades=Object.freeze(['','A','AA','AAA']);
const defaults=Object.freeze({mode:'SP',side:'1P',levels:Object.freeze([12,11]),minLamp:1,minGrade:'',upgrade:true,record:false});
const rank=value=>lamps.indexOf(value)+1;
const chart=/^(SP[BNAHL]|DP[NAHL])$/;
const number=value=>{
 if(typeof value==='string'&&/^\d{1,5}$/.test(value.trim()))value=Number(value);
 return Number.isSafeInteger(value)&&value>=0&&value<=99999?value:null;
};
function settings(input={}){
 const p={...defaults,...input};
 // Accept persisted beta.5 settings, but never retain the obsolete bypass.
 if(p.capture!==undefined&&!['auto','all'].includes(p.capture))throw Error('请选择有效的单曲剪辑方式');
 if(!['SP','DP'].includes(p.mode)||!['1P','2P'].includes(p.side))throw Error('请选择游戏模式和 SP 侧位');
 if(!Array.isArray(p.levels)||!p.levels.length)throw Error('请至少选择一个谱面等级');
 if(p.levels.some(n=>!Number.isInteger(n)||n<1||n>12))throw Error('请选择 1 至 12 级的谱面');
 if(!rank(p.minLamp)||!grades.includes(p.minGrade))throw Error('请选择最低灯色和最低评分');
 if(typeof p.upgrade!=='boolean'||typeof p.record!=='boolean')throw Error('请确认再次剪辑的条件');
 return {mode:p.mode,side:p.side,levels:[...new Set(p.levels)].sort((a,b)=>b-a),minLamp:p.minLamp,
  minGrade:p.minGrade,upgrade:p.upgrade,record:p.record};
}
function layout(p){return p.mode==='DP'?'DP':'SP-'+p.side}
// The chart catalogue is shared. INFINITAS has its own clear lamps and
// EX records. Keep the existing cabinet keys and prior local saves intact.
const historyKey=r=>r.gameVersion==='INF'?'INF:'+r.key:r.key;
const unranked=r=>r.gameVersion==='INF'&&(r.infPractice||r.lampKind==='NO PLAY');
function selected(r,p){
 if(!r.key||!chart.test(r.chart)||!(r.level>=1&&r.level<=12))return '曲名或谱面未能确定';
 if(!r.chart.startsWith(p.mode))return '游戏模式不符';
 if(p.mode==='SP'&&r.side!==p.side)return r.side?'侧位不符':'游玩侧未识别';
 return '';
}
function filter(r,p){
 if(r.gameVersion==='INF'&&r.lampKind==='NO PLAY')return '未游玩';
 if(r.gameVersion==='INF'&&r.infPractice)return '变速练习，未确认升灯或升分';
 if(r.conflict||r.lamp===-1)return '灯色未能确定';
 if(r.lamp===0)return r.lampKind==='FAILED'?'未通关':r.lampKind==='NO PLAY'?'未游玩':'未白';
 if(!rank(r.lamp))return '灯色未能确定';
 const why=selected(r,p);
 if(why)return why;
 if(!p.levels.includes(r.level))return '等级不符';
 if(rank(r.lamp)<rank(p.minLamp))return '灯色不符';
 if(p.minGrade){
  if(!/^(?:AAA|AA|A|[B-F])$/.test(String(r.dj||'')))return '评分未识别';
  if(grades.indexOf(r.dj)<grades.indexOf(p.minGrade))return '评分不足';
 }
 return '';
}
function scoreOf(r,field='score'){
 const score=number(r[field]),notes=number(r.notes);
 return score!=null&&(!notes||score<=2*notes)?score:null;
}
function evaluate(r,p=defaults,history={},best={},produced=false){
 const skip=reason=>({reason,changes:[]});
 if(r.dan)return skip(r.pass===true?'':'段位未合格');
 if(r.boundary)return skip('旧版片段缺少成绩，请重新分析原录像');
 const why=filter(r,p);
 if(why)return skip(why);
 const now=rank(r.lamp),old=rank(r.prev),local=rank(history[historyKey(r)]);
 const score=scoreOf(r),prevScore=scoreOf(r,'prevScore');
 // Old aggregated "未白" only certifies that the previous lamp was below HC.
 // The NEW RECORD fallbacks require corroboration on the corresponding row.
 const below=r.prev===0&&(['FAILED','NO PLAY'].includes(r.prevKind)||(!r.prevKind&&r.lamp>0));
 const proof=old?now>old:below||r.improved===true;
 const light=proof&&!r.prevConflict&&now>=local&&
  (now>local||!!r.segment&&best.lampSource===r.segment);
 const known=number(best.score);
 const points=score!==null&&score>0&&!r.scoreConflict&&
  (prevScore!==null?score>prevScore:r.scoreImproved===true)&&
  (known===null||score>known||score===known&&!!r.segment&&best.scoreSource===r.segment);
 if(!light&&!points){
  if(proof&&local>=now)return skip('已记录同灯或更高灯，未确认刷新分数');
  if(old&&now<=old&&prevScore==null&&score==null)return skip('没有升灯，未能确认升分');
  return skip('未能确认升灯或升分');
 }
 const changes=[];
 if(light&&(!produced||p.upgrade&&r.lamp>0))changes.push('升灯');
 if(points&&(!produced||p.record&&r.dj==='AAA'))changes.push('升分');
 if(!changes.length)return skip(!p.upgrade&&!p.record?'已有成片，未开启再次剪辑':'已有成片，未达到再次剪辑条件');
 return {reason:'',changes};
}
// Local maxima include recognised performances that a stricter filter skipped.
// Retain the segment which established each maximum so changing a filter or
// retrying a failed encode doesn't block that same performance.
function observe(r,state,p){
 if(r.dan||r.boundary||unranked(r)||!r.sure||r.conflict||selected(r,p))return;
 const all=state.personalBest??={};
 const key=historyKey(r),best=all[key]??={};
 for(const previous of [true,false]){
  const value=previous?r.prev:r.lamp;
  const source=previous?undefined:r.segment;
  if(!(previous&&r.prevConflict)&&rank(value)>rank(state.history[key])){
   state.history[key]=value;best.lampSource=source;
  }
  const score=scoreOf(r,previous?'prevScore':'score');
  if(!r.scoreConflict&&score!==null&&score>(number(best.score)??-1)){
   best.score=score;best.scoreSource=source;
  }
 }
}
function initialize(state){
 state.personalBest??={};state.produced??={};state.processed??={};
 for(const r of state.rows){
  if(!r.out)continue;
  if(r.segment)state.processed[r.segment]=true;
  if(r.manualExport||r.dan||r.boundary||unranked(r)||!r.key||!chart.test(r.chart))continue;
  const key=historyKey(r);
  state.produced[key]=true;
  const best=state.personalBest[key]??={};
  if(rank(r.lamp)>rank(state.history[key]))state.history[key]=r.lamp;
  const score=scoreOf(r);
  if(score!==null&&score>(number(best.score)??-1))best.score=score;
 }
}
function decide(r,h={},p=defaults){
 // Legacy records without an explicit side were captured by the 1P-only reader.
 const row=r.side===undefined&&r.chart?.startsWith('SP')?{...r,side:'1P'}:r;
 return evaluate(row,p,h).reason||'保留';
}
function judge(r,state,p){
 if(r.segment&&state.processed?.[r.segment])return {reason:'该片段已导出',changes:[]};
 const key=historyKey(r);
 return evaluate(r,p,state.history,state.personalBest?.[key],!!state.produced?.[key]);
}
function complete(r,state,p){
 observe(r,state,p);
 if(!r.dan&&!r.boundary&&!unranked(r)&&r.key)(state.produced??={})[historyKey(r)]=true;
 if(r.segment)(state.processed??={})[r.segment]=true;
}
// Bounded reads keep identification inexpensive even for hours of footage.
// Use the same identifier across renamed copies. A different capture with the
// same path or duration must not inherit a previous recording's identity.
function sourceId(file,st=fs.statSync(file)){
 const hash=crypto.createHash('sha256').update('IIDX34-media-v1|'+st.size+'|');
 const size=Math.min(st.size,128*1024),buf=Buffer.alloc(size);
 const fd=fs.openSync(file,'r');
 try{
  for(let i=0;i<9;i++){
   const offset=Math.floor((st.size-size)*i/8);
   let n=0;
   while(n<size){
    const bytes=fs.readSync(fd,buf,n,size-n,offset+n);
    if(!bytes)throw Error('源录像正在变化，请等待录制完成后重试');
    n+=bytes;
   }
   hash.update(buf);
   if(st.size===size)break;
  }
 }finally{fs.closeSync(fd)}
 return hash.digest('hex').slice(0,40);
}
function segmentId(source,hit,side){
 return [source,Math.round((hit.first??hit.at)*1000),hit.course||hit.pass?'dan':hit.boundary?'song':side].join(':');
}
module.exports={historyKey,unranked,lamps,grades,defaults,settings,layout,rank,filter,evaluate,judge,observe,complete,initialize,decide,sourceId,segmentId};
