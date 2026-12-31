'use strict';
const {inflateSync}=require('node:zlib');
const {kinds}=require('./recognition.cjs');
const data=require('./classic-panel.json');

// The old result layout has two score columns and a separate +/- counter.
// Only the fixed captions, isolated grades, lamp words and individual digits
// are stored. Each feature is sampled at 2 px intervals in a 1920x1080 frame.
function features(samples,w,h,keep=()=>true){
 const indices=[];
 for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2)if(keep(x,y))indices.push(y*w/4+x/2);
 const refs=Object.entries(samples).map(([label,encoded])=>{
  const raw=inflateSync(Buffer.from(encoded,'base64'));
  if(raw.length!==w*h/4)throw Error('旧代成绩字形尺寸错误');
  const a=indices.map(i=>raw[i]);
  const mean=a.reduce((s,v)=>s+v,0)/a.length;
  const norm=Math.sqrt(a.reduce((s,v)=>s+(v-mean)**2,0));
  const ref=new Float32Array(raw.length);
  for(const i of indices)ref[i]=(raw[i]-mean)/norm;
  return {label,ref};
 });
 const mask=new Uint8Array(w*h/4);
 for(const i of indices)mask[i]=1;
 return {refs,w,h,mask,count:indices.length};
}
const lamps=features(data.lamps,120,24),grades=features(data.dj,100,32),digits=features(data.digits,26,26);
const initials=features(data.initials,16,22);
const singles=features(Object.fromEntries(Object.entries(data.dj).filter(([label])=>label.length===1)),
 100,32,x=>x>=32&&x<68);
// The moving DOWN arrow and the tip of the equal arrow overlap the
// upper-left corner of the first digit in the left-hand column.
const leading=features(data.digits,26,26,(u,v)=>u>=4&&(u>=10||v>=10));
const anchors=Object.fromEntries(Object.entries(data.anchors).map(([key,v])=>{
 const [w,h]=key==='best'?[120,20]:key==='score'?[72,20]:[90,26];
 return [key,features({[key]:v},w,h)];
}));

// Match by normalized contrast. The blue channel preserves the dim zeroes
// on a gold best-score background. The max channel tolerates cycling FC ink.
function match(im,bank,x,y,rx,ry,blue=false){
 const {w,h,refs,mask,count}=bank,n=w*h/4,sample=new Uint8Array(n),p=im.data;
 const scores=refs.map(({label})=>({label,q:-1}));
 for(let j=Math.max(0,y-ry);j<=Math.min(im.height-h,y+ry);j++){
  for(let i=Math.max(0,x-rx);i<=Math.min(im.width-w,x+rx);i++){
   let s=0,t=0,k=0;
   for(let row=0;row<h;row+=2){
    let u=((j+row)*im.width+i)*4;
    for(let col=0;col<w;col+=2,u+=8){
     const v=blue?p[u+2]:Math.max(p[u],p[u+1],p[u+2]);
     if(mask[k]){s+=v;t+=v*v}
     sample[k++]=v;
    }
   }
   const norm=Math.sqrt(Math.max(0,t-s*s/count));
   if(norm<Math.sqrt(count)*(blue?17:24))continue;
   for(let a=0;a<refs.length;a++){
    const {ref}=refs[a];
    let dot=0;
    for(k=0;k<n;k++)dot+=sample[k]*ref[k];
    const q=dot/norm,hit=scores[a];
    if(q>hit.q){hit.q=q;hit.x=i;hit.y=j}
   }
  }
 }
 scores.sort((a,b)=>b.q-a.q);
 return {...scores[0],gap:scores[0].q-(scores[1]?.q??-1)};
}
function prefixColour(im,x,y){
 let r=0,g=0,b=0,n=0;
 for(let j=y-8;j<y+8;j++)for(let i=x-40;i<x+40;i++){
  const k=4*(j*im.width+i),p=im.data;
  if(Math.max(p[k],p[k+1],p[k+2])<165)continue;
  r+=p[k];g+=p[k+1];b+=p[k+2];n++;
 }
 if(n<165)return '';
 if(r-Math.max(g,b)>46*n)return 'H-CLEAR';
 if(g-b>45*n&&g-r>24*n)return 'E-CLEAR';
 if(b-Math.max(r,g)>36*n)return 'A-CLEAR';
 return '';
}
function readLamp(im,x,y){
 const m=match(im,lamps,Math.round(x)-60,Math.round(y)-12,3,2);
 let kind=m.q>=.78&&m.gap>=.07?m.label:'';
 // A-, E- and H- share the suffix. Require agreement on both the
 // leading letter and the ink, even when the rest is a perfect match.
 if(kind==='H-CLEAR'){
  const start=match(im,initials,m.x+6,m.y+1,4,1);
  const ink=prefixColour(im,m.x+60,m.y+12);
  kind=start.q>=.73&&start.gap>=.045&&start.label===ink?ink:'';
 }
 return {kind:kind||'UNKNOWN',lamp:kinds[kind]??-1};
}
function grade(im,x,y){
 const m=match(im,grades,x-50,y-16,3,2);
 if(m.q<.83||m.gap<.01)return '';
 if(m.label.length>1)return m.gap>=.10?m.label:'';
 // Keep the full row to disambiguate A / AA / AAA, then compare the
 // centre alone so the gold backing cannot obscure the B or D crossbar.
 const one=match(im,singles,x-50,y-16,3,2);
 return one.label===m.label&&one.q>=.84&&one.gap>=.034?one.label:'';
}
function number(im,x,y,left){
 let value=0;
 for(let i=0;i<4;i++){
  const m=match(im,left&&!i?leading:digits,x-60+i*30,y-13,2,2,true);
  // All four cells must be visible. Never strip a missing leading digit,
  // turn a MISS COUNT dash into zero, or use adjacent +/- differences.
  if(m.q<.77||m.gap<.038)return null;
  value=value*10+Number(m.label);
 }
 return value;
}
// Find the vertical divider shared by all result rows, then independently
// check both headers. Only the requested side is searched in single play.
function divider(im,x,y){
 let column,peak=0;
 for(let i=x-24;i<=x+24;i++){
  let score=0;
  for(const v of [0,53,105,159])for(let j=y+v-10;j<=y+v+10;j+=5){
   for(let u=i-2;u<=i+2;u++){
    const k=(j*im.width+u)*4,p=im.data;
    score+=Math.min(p[k],p[k+1],p[k+2]);
   }
  }
  if(score>peak){peak=score;column=i}
 }
 return peak>=15500?column:null;
}
function locate(im,side){
 // The left layout ordinarily puts the row captions on the outside.
 // Also accept a translated panel, provided both column headers agree.
 const positions=side==='2P'?[[1671,-172]]:[[60,361],[385,-172]];
 for(const [left,shift] of positions){
  const clear=match(im,anchors.clear,left,397,side==='2P'?18:40,12);
  if(clear.q<.73)continue;
  const miss=match(im,anchors.miss,clear.x,clear.y+159,4,4);
  if(miss.q<.73)continue;
  const x=divider(im,clear.x+shift,clear.y+13);
  if(x===null)continue;
  const cells=[x-83,x+82];
  const head=cells.map(c=>({
   best:match(im,anchors.best,c-60,clear.y-41,15,4).q,
   score:match(im,anchors.score,c-36,clear.y-41,15,4).q
  }));
  const first=head[0].best>.74&&head[1].score>.74;
  const second=head[1].best>.74&&head[0].score>.74;
  if(first===second)continue;
  const [previous,current]=first?cells:cells.reverse();
  return {previous,current,side,top:clear.y+13,bottom:miss.y+13};
 }
}
function readPanel(im,side,version){
 const out={prev:-1,prevKind:'UNKNOWN',lamp:-1,lampKind:'UNKNOWN',score:null,
  prevScore:null,bp:null,prevBp:null,dj:'',prevDj:'',panel:false,panelSide:''};
 if(im?.width!==1920||im.height!==1080||im.data?.length!==1920*1080*4||
    !Number.isInteger(version)||version<22||version>27||!['1P','2P','DP'].includes(side))return out;
 const panels=(side==='DP'?['1P','2P']:[side]).map(s=>locate(im,s)).filter(Boolean);
 // DP has a single score panel. Two opposing SP results are ambiguous.
 if(panels.length!==1)return out;
 const {previous,current,top,bottom}=panels[0];
 const old=readLamp(im,previous,top),now=readLamp(im,current,top);
 const djY=top+Math.round((bottom-top)*54/159),scoreY=top+Math.round((bottom-top)*105/159);
 return {panel:true,panelSide:panels[0].side,prev:old.lamp,prevKind:old.kind,lamp:now.lamp,lampKind:now.kind,
  prevDj:grade(im,previous,djY),dj:grade(im,current,djY),
  prevScore:number(im,previous,scoreY,previous<current),score:number(im,current,scoreY,current<previous),
  prevBp:number(im,previous,bottom,previous<current),bp:number(im,current,bottom,current<previous)};
}
module.exports={readPanel,readLamp};
