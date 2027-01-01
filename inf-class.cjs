'use strict';
// INFINITAS course UI, 640x360 luma. The bank stores only quantised
// heading/outline features and isolated character weights, never the DJ name,
// previous pass status, achievement rate, course songs or camera panel.
const bank=require('./inf-class.json'),W=640,N=W*360;
function unpack(data,n){
 const b=Buffer.from(data,'base64');
 if(b.length*2!==n)throw Error('INF 段位特征数据不完整');
 const a=new Float32Array(n);
 let sum=0,ss=0;
 for(let i=0;i<n;i++){
  const v=a[i]=i%2?b[i>>1]>>4:b[i>>1]&15;
  sum+=v;ss+=v*v;
 }
 const avg=sum/n,norm=Math.sqrt(ss-sum*avg);
 if(!norm)throw Error('INF 段位特征无效');
 for(let i=0;i<n;i++)a[i]=(a[i]-avg)/norm;
 return a;
}
function anchor([x,y,w,h,step,data]){
 const n=w*h,ref=unpack(data,n),offsets=new Int32Array(n);
 if(step!==2)throw Error('INF 段位采样间隔无效');
 for(let j=0,k=0;j<h;j++)for(let i=0;i<w;i++,k++)offsets[k]=(y+j*2)*W+x+i*2;
 return (g,offset)=>{
  let sum=0,ss=0,xy=0;
  for(let i=0;i<n;i++){
   const p=offsets[i]+offset,v=g[p]+g[p+1]+g[p+W]+g[p+W+1];
   sum+=v;ss+=v*v;xy+=v*ref[i];
  }
  const v=ss-sum*sum/n;
  return v>n*32*32?xy/Math.sqrt(v):0;
 };
}
const cues=Object.fromEntries(Object.entries(bank).filter(([key])=>key!=='glyphs').map(([k,v])=>[k,anchor(v)]));
const shifts=[0,-1,1,-W,W,1-W,W+1,-1-W,W-1];
function visible(g,first,threshold,other){
 if(!(g instanceof Uint8Array)||g.length!==N)return false;
 for(const s of shifts)if(cues[first](g,s)>=threshold&&other(g,s))return true;
 return false;
}
// Require two independent parts of the same page at a common offset.
// In particular the options dialog leaves a dimmed class list behind it.
const selection=g=>visible(g,'classSelect',.70,(a,s)=>cues.analyze(a,s)>.67||cues.highlight(a,s)>.77);
const loading=g=>visible(g,'load',.70,(a,s)=>cues.playStyle(a,s)>.64);
const report=g=>visible(g,'report',.77,(a,s)=>cues.firstStage(a,s)>.69&&cues.lastStage(a,s)>.66);

// Read both glyphs, independently of song combinations. These shapes come
// from a generic Japanese sans-serif font. Undo the slanted title baseline
// while sampling. On the report the rotating globe can obscure one letter.
const glyphs=Object.entries(bank.glyphs).map(([char,v])=>({char,ref:unpack(v,256)}));
const left=glyphs.filter(x=>!'段級伝'.includes(x.char)),right=glyphs.filter(x=>'段級伝'.includes(x.char));
function grid(w,h){
 const cells=new Int32Array(256*4);
 for(let j=0,k=0;j<32;j++)for(let i=0;i<32;i++){
  const x=(i+.5)*w/32,y=(j+.5)*h/32;
  k=((j>>1)*16+(i>>1))*4+(j%2)*2+i%2;
  cells[k]=Math.floor(y)*W+Math.floor(x-.20*(y-h/2));
 }
 return cells;
}
const scenes={
 menu:{x:396,y:166,step:24,cells:grid(23,24),r:1,limit:.76,cut:0},
 card:{x:354,y:192,step:85,cells:grid(85,87),r:4,limit:.67,cut:112},
 report:{x:250,y:108,step:73,cells:grid(66,60),r:4,limit:.68,cut:175}
};
function letter(g,refs,scene,x){
 const {cells,y,r,cut,limit}=scene,scores=new Float32Array(refs.length);
 const a=new Float32Array(256);
 let best=0,pick=-1;
 for(let dx=-r;dx<=r;dx++)for(let dy=-r;dy<=r;dy++){
  const pos=(y+dy)*W+x+dx;
  let sum=0,ss=0;
  for(let k=0,i=0;i<a.length;k+=4,i++){
   const v=a[i]=Math.max(0,(g[pos+cells[k]]+g[pos+cells[k+1]]+g[pos+cells[k+2]]+g[pos+cells[k+3]])/4-cut);
   ss+=v*v;sum+=v;
  }
  const norm=Math.sqrt(ss-sum*sum/256);
  if(norm<145)continue;
  for(let i=0;i<refs.length;i++){
   let dot=0;
   const b=refs[i].ref;
   for(let k=0;k<256;k++)dot+=a[k]*b[k];
   const v=dot/norm;
   if(v>scores[i])scores[i]=v;
   if(v>best){best=v;pick=i}
  }
 }
 if(best<limit||scores.some((s,i)=>i!==pick&&s>=best-.075))return '';
 return refs[pick].char;
}
function readRank(g,kind){
 const scene=scenes[kind];
 if(!scene||!(g instanceof Uint8Array)||g.length!==N)return '';
 const unit=letter(g,right,scene,scene.x+scene.step);
 if(!unit)return '';
 const name=letter(g,left,scene,scene.x)+unit;
 return /^(?:[初二三四五六七八九十]段|[一二三四五六七]級|[中皆]伝)$/u.test(name)?name.replace('級','级').replace('伝','传'):'';
}
function rankFrom({selection,card,report}){
 // A previous highlighted rank is not a vote. Repeated, conflicting readings
 // fall back to a generic name. A legible verdict is still mandatory.
 const list=[];
 for(const [kind,frames] of [['report',report],['card',card],['menu',selection.filter(a=>a.t>=selection.at(-1).t-.42)]]){
  const votes=[];
  for(let k=0,n=Math.min(5,frames.length);k<n;k++){
   const frame=frames[Math.round(k*(frames.length-1)/Math.max(n-1,1))];
   const rank=readRank(frame.g,kind);
   if(rank)votes.push(rank);
  }
  if(votes.length>=2){
   if(new Set(votes).size!==1)return '';
   list.push(votes[0]);
  }
 }
 return new Set(list).size===1?list[0]:'';
}
module.exports={selection,loading,report,readRank,rankFrom};
