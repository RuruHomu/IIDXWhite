'use strict';
// Chart details on IIDX 22–29. Locate the NOTES label first. Different
// positions and font sizes are normal even when the score panel is shared.
const bank=require('./legacy-ribbon.json');
const {readRibbon}=require('./boundary-level.cjs');
const modes=[[391,1,32,20],[-271,1,36,20],[-354,0,36,20]];
const notes=[[-67,16.45,1,16,20],[-77.5,21,0,20,20],[-82,21,0,20,20]];
function unit(bytes){
 const n=bytes.length,mean=bytes.reduce((a,b)=>a+b,0)/n;
 const v=Float32Array.from(bytes,t=>t-mean);
 let energy=0;
 for(const t of v)energy+=t*t;
 if(energy<n*9*9)return;
 const r=1/Math.sqrt(energy);
 for(let i=0;i<n;i++)v[i]*=r;
 return v;
}
function ref(text,n){
 const v=Buffer.from(text,'base64');
 if(v.length!==n||!unit(v))throw Error('旧代数字或版面特征损坏，请重新解压完整版本');
 return unit(v);
}
const letters=bank.mode.map(t=>ref(t,180)),labels=bank.labels.map(t=>ref(t,740));
const numbers=bank.digits.map((rows,i)=>rows.concat(i===1?[]:bank.digits[1].filter(([d])=>!rows.some(([j])=>j===d)))
 .map(([d,t])=>[d,ref(t,100)]));
function sample(im,x,y,w,h,n,m){
 const left=Math.round(x-w/2),top=Math.round(y-h/2);
 if(left<0||top<0||left+w>1920||top+h>1080)return;
 const a=new Float32Array(n*m),data=im.data;
 for(let v=0;v<m;v++)for(let u=0;u<n;u++){
  let k=0,s=0;
  for(let j=Math.round(h*v/m);j<Math.round(h*(v+1)/m);j++)
   for(let i=Math.round(w*u/n);i<Math.round(w*(u+1)/n);i++){
    const p=((top+j)*1920+left+i)*4;
    s+=data[p]+2*data[p+1]+data[p+2];k++;
   }
  a[v*n+u]=s/(4*k);
 }
 return unit(a);
}
function score(a,b){
 if(!a)return -1;
 let v=0;
 for(let j=0;j<a.length;j++)v+=a[j]*b[j];
 return v;
}
function search(image,x,y,w,h,n,m,ref,rx,ry){
 let best={q:0};
 for(let dy=-ry;dy<=ry;dy++)for(let dx=-rx;dx<=rx;dx++){
  const q=score(sample(image,x+dx,y+dy,w,h,n,m),ref);
  if(q>best.q)best={q,dx,dy};
 }
 return best;
}
function digit(im,l,x,y,w,h){
 const scores=Array(10).fill(-1);
 for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
  const v=sample(im,x+dx,y+dy,w,h,10,10);
  if(v)for(const [d,t] of numbers[l])scores[d]=Math.max(scores[d],score(v,t));
 }
 const q=Math.max(...scores),digit=scores.indexOf(q);scores[digit]=-1;
 const gap=q-Math.max(...scores);
 return {digit,q,gap};
}
function readNotes(im,version,anchor){
 const l=version===22?0:version<28?1:2;
 const [dx,pitch,dy,w,h]=notes[l],cells=[];
 for(let i=0;i<4;i++)cells.push(digit(im,l,anchor.x+dx+i*pitch,anchor.y+dy,w,h));
 // Preserve leading zeroes during matching. Losing a leading digit must
 // never change the chart to one with a smaller number of notes.
 const value=cells.every(c=>c.q>.64&&c.gap>.042)?Number(cells.map(c=>c.digit).join('')):null;
 return {value,cells};
}
function ribbon(im,version,side){
 if(!Number.isInteger(version)||version<22||version>29||im?.width!==1920||im.height!==1080)return;
 const l=version===22?0:version<28?1:2;
 const r=readRibbon(im,version,side);
 if(!r)return;
 const {level,hue,anchor}=r,{x,y}=anchor;
 const reverse=l<2&&side!=='2P'&&(l===0?x>300:x<250);
 const [mx,my,mw,mh]=modes[l];
 const cx=x+(reverse?(l===0?68:82)-mx:mx),cy=y+my;
 if(cx<mw/2||cx>=1920-mw/2)return;
 const match=search(im,cx,cy,mw,mh,18,10,letters[l],4,2);
 const mode=match.q>=.79?'SP':'';
 const num=readNotes(im,version,anchor);
 return {level,hue,anchor,mode,modeBox:[cx-mw/2,cy-mh/2,mw,mh],strength:match.q,
  difficulty:' NHALB'[hue],notes:num.value};
}
// In 28–29 the panel label and scores move as one. Use both captions
// to locate the correct player independently of their selected mode.
function locatePanel(im,side){
 const positions=side==='DP'?['1P','2P']:[side],found=[];
 for(const lane of positions){
  if(!['1P','2P'].includes(lane))continue;
  const x=lane==='2P'?1437:93;
  const a=search(im,x,410,148,20,74,10,labels[0],lane==='2P'?6:20,5);
  if(a.q<.62)continue;
  const b=search(im,x+a.dx,626+a.dy,148,20,74,10,labels[1],2,2);
  if(b.q>=.62&&Math.max(a.q,b.q)>.7)found.push({side:lane,dx:x-1437+a.dx,dy:a.dy});
 }
 return found.length===1?found[0]:undefined;
}
module.exports={ribbon,readNotes,locatePanel};
