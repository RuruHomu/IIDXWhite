'use strict';
// Optional local regression, no GUI or network. Never shipped in the EXE.
// node test/modes-real.cjs "D:\IIDX\适配" [--cache .verify/multi35] [--reports]
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {frames}=require('./generations-real.cjs');
const modes=require('../mode-select.cjs'),bank=require('../mode-select.json');
const {createTracker,confirmed}=require('../course.cjs');
const {detect}=require('../goukaku.cjs');

// Test IDs, edition, visible mode page and GAME OVER boundaries at 2 Hz.
// The real detector sees only the normalised image with no inventory data.
const inventory=[
 [24,22,247.75,261.25,540.25,541.25],
 [25,22,107.25,121.75,349.25,350.25],
 [26,23,238.75,250.75,691.75,693.25],
 [27,24,299.75,316.75,593.75,596.25],
 [28,24,39.25,55.75,294.75,296.75],
 [29,24,39.25,53.25,283.75,285.75],
 [30,24,41.75,54.25,267.75,270.25],
 [31,24,42.25,53.25,276.25,278.75],
 [32,24,44.75,60.25,302.25,304.75],
 [33,24,38.75,49.25,287.75,290.25],
 [34,25,305.75,331.75,755.75,758.75],
 [35,26,320.75,338.25,712.75,714.75],
 [36,27,313.25,331.75,721.75,723.75],
 [37,28,299.25,329.75,678.25,681.25],
 [38,29,295.75,311.75,661.25,662.75],
 [39,30,263.75,281.75,604.25,605.75],
 [40,31,268.75,287.25,501.75,504.25],
 [41,32,154.75,171.75,439.25,440.75],
 [42,33,179.25,197.75,493.75,495.75],
 [43,34,148.25,165.25,470.75,473.75]
];
// Locations for re-checking the feature bank against the local recordings.
const refs={24:249,25:114,26:247,27:309,28:47,29:47,30:47,31:49,32:53,33:44,34:319,35:332,36:324,37:313,38:305,39:269,40:271,41:161,42:188,43:150};
const targets=[
 [22,25,[22,12,169,25,54,11],[275,221,91,33,36,15]],
 [23,26,[15,13,166,26,52,12],[233,233,171,29,57,14]],
 [24,30,[68,18,180,17,66,8],[164,86,32,123,15,55]],
 [25,34,[30,13,173,21,58,10],[208,211,223,53,65,18]],
 [26,35,[15,7,175,29,59,14],[261,213,118,24,47,12]],
 [27,36,[17,15,178,21,63,10],[251,82,138,29,52,14]],
 [28,37,[12,7,139,25,54,12],[30,122,169,35,53,16]],
 [29,38,[4,112,17,128,8,47],[291,249,58,16,38,12]],
 [30,39,[9,7,132,28,51,13],[70,217,119,27,51,13]],
 [31,40,[11,7,143,19,57,9],[128,207,154,83,60,34]],
 [32,41,[5,8,103,40,44,18],[128,172,56,21,34,14]],
 [33,42,[17,10,110,17,50,9],[124,214,60,20,41,15]],
 [34,43,[42,12,120,15,52,10],[142,207,58,18,37,13]]
];
const ends=[
 [24,540.25,[124,149,390,65,79,16]],
 [26,693.25,[164,148,315,60,76,13]],
 [27,594.75,[90,148,460,57,97,16]],
 [34,758.25,[117,143,409,80,83,18]],
 [35,712.75,[135,143,370,74,85,16]],
 [36,721.75,[315,187,317,66,80,16]],
 [37,678.75,[124,143,386,73,80,14]],
 [38,661.75,[230,148,182,62,72,20]],
 [39,604.25,[240,147,160,52,73,18]],
 [40,502.25,[112,145,414,64,84,14]],
 [41,439.25,[125,86,386,180,72,36]],
 [42,493.75,[130,150,364,59,82,14]],
 [43,471.75,[162,140,314,71,67,15]]
];

function reference(id){
 const list=[];
 for(const [v,n,header,label] of targets){
  if(n===id||v===22&&id===24)list.push([refs[id]+.25,v,'header',header,n===id?0:1]);
  const other=v===24?[27,28,29,32].indexOf(id):-1;
  if(n===id||other>=0)list.push([refs[id]+.25,v,'label',label,n===id?0:1+other]);
 }
 for(const [i,[n,t,rect]] of ends.entries()){
  if(id!==n)continue;
  const offsets=({37:[3],39:[2],41:[2,3],42:[2,3]})[id]||[];
  for(const [j,delta] of [0,...offsets].entries())list.push([t+.5*delta,i+22,'exit',rect,j]);
 }
 return list;
}
// Use the visible CLASS selection in each recording as the source. Only
// brightness changes, with no generated judgement or gameplay graphics.
function checkFade(pic,version){
 for(const count of [3,5,7,12])for(const base of [0,255]){
  const frames=Array.from({length:18},(_,i)=>({t:(i+.5)/12,g:pic}));
  for(let j=0;j<count;j++){
   const g=Buffer.alloc(pic.length);
   const ratio=1-(j+.5)/count;
   for(let k=0;k<g.length;k++)g[k]=Math.round(base+(pic[k]-base)*ratio);
   frames.push({g,t:(frames.length+.5)/12});
  }
  assert.ok(confirmed(frames,version),'退场时漏掉 CLASS '+version);
 }
}
async function run(){
 const [dir,...args]=process.argv.slice(2);
 if(!dir)throw Error('请指定本地测试录像目录');
 const names=fs.readdirSync(dir),pos=args.indexOf('--cache'),summary=[];
 const reports=args.includes('--reports');
 let samples=0,checked=0;
 for(const [id,v,first,last,exit,over] of inventory){
  const name=names.find(n=>n.startsWith(id+'.')&&/\.mp4$/i.test(n));
  assert.ok(name,'缺少样本 '+id);
  const cache=pos<0?null:path.resolve(args[pos+1],id+'.zst');
  const found=[],seen=[],heads=[],tracker=createTracker(),checks=reference(id);
  let count=0,best=null;
  await frames(path.join(dir,name),cache,(g,t)=>{
   count++;tracker.push(g,t);
   const m=modes.identify(g);
   if(m){
    assert.equal(m.version,v,'模式页版本 '+id+' @ '+t);
    assert.ok(t>=first-1&&t<=last+1,'模式页越界 '+id+' @ '+t);
    heads.push(t);
    if(m.selected){
     found.push(t);
     if(!best||best.score<m.score)best={score:m.score,pic:Buffer.from(g)};
    }
   }
   if(modes.gameOver(g,v)){
    assert.ok(t>=exit-1&&t<=over+1,'本局退出误识别 '+id+' @ '+t);
    seen.push(t);
   }
   if(reports)assert.equal(detect(g),'','普通画面误认段位终局 '+id+' @ '+t);
   for(const [when,version,part,rect,index] of checks){
    if(t!==when)continue;
    const ref=bank.find(m=>m.version===version)[part];
    assert.deepEqual(ref.rect,rect);
    const feature=modes.descriptor(g,rect).data;
    assert.ok(feature.equals(Buffer.from(ref.list[index],'base64')),'模式特征已变化 '+id+' '+part);
    checked++;
   }
  });
  const {menus,courses}=tracker.finish(count/2);
  assert.equal(menus.length,1);
  assert.equal(menus[0].version,v);
  assert.ok(!menus[0].pick&&!courses.length,'未进入段位却产生了候选 '+id);
  assert.equal(found.length>0,id!==33,'CLASS 路过检测 '+id);
  if(best)checkFade(best.pic,v);
  assert.ok(heads.length>2&&seen.length>=2);
  assert.ok(Math.abs(heads[0]-first)<=1&&Math.abs(heads.at(-1)-last)<=1);
  assert.ok(Math.abs(seen[0]-exit)<=1&&Math.abs(seen.at(-1)-over)<=1);
  summary.push({id,v,first:heads[0],last:heads.at(-1),choices:found,exit:seen[0],over:seen.at(-1)});
  samples+=count;console.error(id,'OK',count);
 }
 // 22 also includes one manually provided example, independent of the
 // recordings and therefore not required for rebuilding the other features.
 assert.equal(checked,bank.reduce((n,m)=>n+m.header.list.length+m.label.list.length+m.exit.list.length,0)-2);
 console.log(JSON.stringify({samples,checked,summary},null,2));
}
run().catch(e=>{console.error(e);process.exitCode=1});
