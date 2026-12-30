'use strict';
// Leave one saved title template out each time. Verify that the catalog, image
// fields and OCR identify it without ever consulting the expected title image.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {sourceFor}=require('./test/media-source.cjs');
const priorPath=path.join(__dirname,'test','v2','practice.json');
const prior=fs.existsSync(priorPath)?JSON.parse(fs.readFileSync(priorPath,'utf8')):null;
const inputs=process.argv.slice(2).map(s=>path.resolve(s));
const sources=[0,1].map((k)=>inputs[k]||(prior&&sourceFor(prior.rows[k],prior)));
if(!sources[0]||!sources[1])throw Error('用法 node generalize.cjs <单曲录像> <整场录像>');
process.env.IIDX_TEST='obs';process.env.IIDX_OBS_CASE='generalize';
const a=require('./assistant.cjs'),{charts}=require('./profile.json');
(async()=>{
 const tested=new Set();
 for(let [i,at] of [131.02,81.25,297.25,879.1,1033.25,1189.25,1337.75,1547.1,1698.9,1843.9].entries()){
  const f=sources[i?1:0],hit={at,start:0,end:at};
  // The chart bank is sorted independently of recording order. Read the
  // baseline locally and retain no table associating songs with scores.
  const baseline=await a.inspect(f,2000,hit,'');
  const ref=charts.find(s=>s.key===baseline.key);
  assert.ok(ref&&baseline.sure,'基准帧缺少有效谱面');
  const x=ref.f.title;
  try{
   ref.f.title=[];
   const r=await a.inspect(f,2000,hit,'');
   assert.ok(r.sure&&r.key===ref.key&&r.method!=='profile','移除曲名特征后无法匹配谱面');
   assert.ok(['lamp','prev','score','prevScore','bp','dj'].every(k=>r[k]===baseline[k]),'成绩字段与基准不一致');
   tested.add(r.key);
   console.log(i+1,r.chart,r.method,'通过');
  }finally{ref.f.title=x}
 }
 assert.equal(tested.size,10);
})().catch(error=>{console.error(error.message);process.exitCode=1}).finally(a.close);
