'use strict';
const {PNG}=require('pngjs');
const {inflateSync}=require('node:zlib');
const features=require('./gameplay-check.json');

// Single-player 2P HUD. Editions 22–27 put the chart near the gauge.
// Later ones show it on the song header, displaced when the graph moves.
// A chart match is only a veto, never a source of missing result fields.
const positions=[
 [1660,984,86,20],[1675,951,94,22],[1683,965,124,24],
 [1653,938,122,24],[1460,987,120,24],[1501,976,110,24],
 [819,137,106,18],[644,114,124,20]
];
function bank(values,w,h){
 const refs=Object.entries(values).map(([label,encoded])=>{
  const bytes=inflateSync(Buffer.from(encoded,'base64'));
  if(bytes.length!==w*h/4)throw Error('打歌画面字形尺寸异常');
  const mean=bytes.reduce((a,b)=>a+b,0)/bytes.length;
  const norm=Math.sqrt(bytes.reduce((s,t)=>s+(t-mean)**2,0));
  return {label,ref:Float32Array.from(bytes,t=>(t-mean)/norm)};
 });
 return {w,h,refs};
}
const charts=features.chart.map((c,i)=>bank(c,positions[i][2],positions[i][3]));
const graph=bank({graph:features.score.graph},200,16);
const you=bank({you:features.score.you},58,20);
const nums=bank(features.score.digits,38,28);
function search(im,model,left,top,rx,ry){
 const {refs,w,h}=model,data=im.data,n=w*h/4,sample=new Float32Array(n);
 const hits=refs.map(({label})=>({label,q:-1}));
 for(let y=top-ry;y<=top+ry;y++)for(let x=left-rx;x<=left+rx;x++){
  if(x<0||y<0||x+w>1920||y+h>1080)continue;
  let k=0,s=0,t=0;
  for(let v=0;v<h;v+=2){
   let p=4*((y+v)*1920+x);
   for(let u=0;u<w;u+=2,p+=8){
    const value=(data[p]+data[p+1]*2+data[p+2])/4;
    s+=value;t+=value*value;sample[k++]=value;
   }
  }
  const length=Math.sqrt(Math.max(0,t-s*s/n));
  if(length<Math.sqrt(n)*14)continue;
  for(let i=0;i<refs.length;i++){
   const {ref}=refs[i];
   let dot=0;
   for(k=0;k<n;k++)dot+=ref[k]*sample[k];
   const q=dot/length;
   if(q>hits[i].q)hits[i]={label:refs[i].label,q,x,y};
  }
 }
 hits.sort((a,b)=>b.q-a.q);
 return {...hits[0],gap:hits[0].q-(hits[1]?.q??-1)};
}
function colour(im,x,y,w,h){
 const counts={N:0,H:0,A:0};
 for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
  const p=4*(j*1920+i),r=im.data[p],g=im.data[p+1],b=im.data[p+2];
  if(r-b>38&&g-b>24&&r-g<125)counts.H++;
  else if(r-g>40&&r-b>34)counts.A++;
  else if(b-r>38&&b-g>16)counts.N++;
 }
 const [[first,num],[,next]]=Object.entries(counts).sort((a,b)=>b[1]-a[1]);
 return num>w*h*.31&&num>next*3?first:'';
}
function difficulty(im,layout){
 const [left,top,w,h]=positions[layout],matches=[];
 for(const offset of layout<6?[0]:[0,layout===6?420:418]){
  const hit=search(im,charts[layout],left+offset,top,9,6);
  if(hit.q>=.87&&hit.gap>=.14&&colour(im,hit.x,hit.y,w,h)===hit.label)
   matches.push({kind:hit.label,graphX:offset?0:960});
 }
 return matches.length===1?matches[0]:null;
}
// The chart header fixes the horizontal position of the player's graph.
// Require both GRAPH INFORMATION and YOU above the PACEMAKER row.
function graphScore(im,dx){
 const title=search(im,graph,110+dx,3,8,5);
 if(title.q<.84)return null;
 const who=search(im,you,title.x-98,title.y+53,3,3);
 if(who.q<.86)return null;
 let value=0;
 for(let i=0;i<4;i++){
  const digit=search(im,nums,who.x+232+i*40,who.y-8,3,2);
  if(digit.q<.9||digit.gap<.055)return null;
  value=value*10+Number(digit.label);
 }
 return value;
}
function readGameplay(im,version,side){
 const empty={difficulty:'',score:null};
 if(im?.width!==1920||im.height!==1080||im.data?.length!==1920*1080*4||
    !Number.isInteger(version)||version<22||version>34||side!=='2P')return empty;
 const layout=version<=27?version-22:version<=29?6:7;
 const header=difficulty(im,layout);
 if(!header)return empty;
 return {difficulty:header.kind,score:version>=30?graphScore(im,header.graphX):null};
}

// Check both ends of the same detected play. A splice can retain the
// expected difficulty in the opening or the ending. Confirm any apparent
// contradiction with a close pair before vetoing the result.
async function checkGameplay(file,h,row,frame){
 const clear={conflict:false};
 const side=h?.side??row?.side,version=row?.gameVersion??h?.version;
 const start=h?.gameStart??h?.start,first=h?.first;
 if(side!=='2P'||row?.side&&row.side!==side||row?.mode&&row.mode!=='SP'||
    !/^SP[BNHAL]$/.test(row?.chart||'')||!Number.isInteger(version)||version<22||version>34||
    !Number.isFinite(start)||start<0||!Number.isFinite(first)||first-start<20)return clear;
 const expected=row.chart.slice(-1);
 const scoreKnown=Number.isInteger(row.score)&&row.score>=0&&!row.scoreConflict;
 let remaining=4;
 async function read(t){
  if(!remaining)return {};
  remaining--;
  // Cancellation and decoder errors from the caller must propagate.
  const bytes=await frame(file,t);
  let im;
  if(bytes?.length)try{im=PNG.sync.read(bytes)}catch{return {}}
  return readGameplay(im,version,side);
 }
 const wrongChart=v=>v.difficulty&&v.difficulty!==expected;
 const higher=v=>scoreKnown&&Number.isInteger(v.score)&&v.score>row.score;
 // Near the last few seconds the playfield may already be fading. The
 // early check is inside active gameplay, beyond any introductory header.
 const times=[first-5.5,start+(first-start)*.25];
 for(let i=0;i<times.length;i++){
  const end=times[i];
  const b=await read(end);
  // An exit animation may hide the late sample completely. One retry
  // slightly earlier still leaves enough room for the opening check.
  if(!i&&!b.difficulty)times.push(first-7);
  if(!wrongChart(b)&&!higher(b))continue;
  const a=await read(end-.3);
  if(!a.difficulty||a.difficulty!==b.difficulty)continue;
  if(wrongChart(a)){
   const names={N:'NORMAL',H:'HYPER',A:'ANOTHER',B:'BEGINNER',L:'LEGGENDARIA'};
   return {conflict:true,reason:'打歌画面为 '+names[a.difficulty]+'，与结算谱面 '+names[expected]+' 不符'};
  }
  if(higher(a)&&higher(b)&&a.score<=b.score)
   return {conflict:true,reason:'打歌时 EX SCORE 已达 '+b.score+'，高于结算分数 '+row.score};
 }
 return clear;
}
module.exports={readGameplay,checkGameplay};
