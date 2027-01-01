'use strict';
// A filter miss is expected. Missing evidence, a partial scan, a duplicate
// or a failed encode cannot be inferred safe merely from the number of MP4s.
const {filter,rank,unranked}=require('./player.cjs');
function outcome(r,player){
 if(!r||r.error||r.skip||r.conflict||!r.ok||!r.sure||r.edit?.warning)
  return r?.error||r?.edit?.warning||'有未能确认的结算或片段';
 if(r.out)return '';
 if(r.boundary||r.dan)return '有尚未导出的片段';
 const mismatch=filter(r,player);
 if(['等级不符','灯色不符','评分不足','游戏模式不符','侧位不符','未通关','未游玩'].includes(mismatch))
  return null;
 if(mismatch)return mismatch;
 const oldLamp=rank(r.prev)>0||r.prev===0&&['FAILED','NO PLAY'].includes(r.prevKind);
 if(r.prevConflict||r.scoreConflict||!oldLamp||![r.score,r.prevScore].every(n=>Number.isInteger(n)&&n>=0))
  return '未能核实历史成绩或本次进步';
 return r.decision?.reason?null:'应出的成片尚未完成校验';
}
function record(report,row,player){
 const result=outcome(row,player);
 // A practice run is a known skip, yet its original is the only way to
 // export it later. Do not make a mixed recording eligible for recycling.
 if(row?.ok&&row.sure&&!row.error&&!row.conflict&&!row.out&&unranked(row)){
  report.skipped++;
  report.issue||='含 INF 变速练习或未计分片段，保留原录像';
 }else if(result===null)report.skipped++;
 else if(result)report.issue||=result;
 else report.outputs.push(row);
}
module.exports={outcome,record};
