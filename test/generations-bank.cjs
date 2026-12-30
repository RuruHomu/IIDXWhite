'use strict';
// Optional local maintenance tool. The test inventory is never bundled.
// Rebuild the small set of features from the owner's recordings. By default
// compare with the committed bank without writing any files; --print emits JSON.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {frames}=require('./generations-real.cjs');
const {windowAt}=require('../boundaries.cjs');

// [inventory ID, edition, reference frame in a fully covered exit, seek second].
// Two PENDUAL phases have different exits. The SINOBUZ themes share a wipe.
const transitions=[
 [24,22,31310,519],[25,22,19640,324],[26,23,30575,507],[27,24,34608,574],
 [34,25,43688,725],[35,26,41082,682],[36,27,41480,688],[37,28,39439,655],
 [38,29,38027,631],[39,30,33543,556],[40,31,28733,476],[41,32,23960,396],
 [42,33,27168,450],[43,34,25364,420]
];
// 2 fps sample index, then optional positions of the two fixed labels.
const hud=[
 [24,886,1028,556,131,183,64],
 [26,808],
 [37,1140,1272,454,132,204,50],
 [43,732,830,461,137,205,50]
];
function quantize(a){
 const mean=a.reduce((n,x)=>n+x,0)/a.length;
 const sigma=Math.sqrt(a.reduce((n,x)=>n+x*x,0)/a.length-mean*mean);
 assert.ok(sigma>1,'特征缺少足够对比度');
 return Buffer.from(a.map(x=>Math.max(0,Math.min(255,Math.round(128+29*(x-mean)/sigma))))).toString('base64');
}
function patch(pic,x,y,w,h,dx,dy){
 const a=[];
 for(let r=0;r<h;r+=dy)for(let c=0;c<w;c+=dx)a.push(pic[(r+y)*640+x+c]);
 return quantize(a);
}
function grid(pic){
 const a=[];
 for(let y=0;y<90;y+=10)for(let x=0;x<160;x+=10){
  let n=0;
  for(let r=0;r<10;r++)for(let c=0;c<10;c++)n+=pic[(r+y)*160+x+c];
  a.push(n/100);
 }
 return quantize(a);
}
async function rebuild(dir,cache){
 const names=fs.readdirSync(dir);
 function file(id){
  const name=names.find(s=>s.startsWith(id+'.')&&s.toLowerCase().endsWith('.mp4'));
  assert.ok(name,'缺少样本 '+id);
  return path.resolve(dir,name);
 }
 const bank={schema:1,keys:[],captions:[],wipes:[]};
 for(const [id,keyboard,result,x,a,b,w] of hud){
  let index=0;
  await frames(file(id),cache&&path.join(cache,id+'.zst'),pic=>{
   if(index===keyboard)bank.keys.push(patch(pic,471,242,114,31,3,3));
   if(index===result)bank.captions.push([patch(pic,x,a,w,10,2,1),patch(pic,x,b,w,10,2,1)]);
   index++;
  });
 }
 for(const [id,edition,frame,from] of transitions){
  const clip=await windowAt(file(id),from,Math.ceil(frame/60-from)+1);
  const pic=clip.frames[frame-clip.offset];
  assert.ok(pic,'转场画面缺失 '+id);
  bank.wipes.push([edition,grid(pic)]);
 }
 assert.equal(bank.keys.length,4);
 assert.equal(bank.captions.length,3);
 return bank;
}
async function main(){
 const [,,dir,...args]=process.argv;
 if(!dir)throw Error('请指定原始录像目录');
 const i=args.indexOf('--cache');
 const bank=await rebuild(dir,i>=0?args[i+1]:null);
 if(args.includes('--print'))console.log(JSON.stringify(bank));
 else{
  assert.ok(JSON.stringify(bank)===JSON.stringify(require('../generations.json')),'重建结果与现有特征库不同，请检查素材及采样位置');
  console.log('多代画面特征可以从本机实录完整重建');
 }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});
module.exports={rebuild};
