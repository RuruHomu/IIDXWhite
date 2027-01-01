'use strict';

// Inputs are 640 x 360 luma frames. Only call after a verified CLASS run.
// Features are 16 x 16, mean-free, 4-bit stroke weights. No names, score
// history or song combinations are used to infer a player's class.
const bank=require('./course-rank.json'),W=640;
function normalize(a){
 let s=0,v=0;
 for(const n of a){s+=n;v+=n*n}
 const avg=s/a.length,norm=Math.sqrt(Math.max(0,v-s*avg));
 if(norm<8*Math.sqrt(a.length))return null;
 for(let i=0;i<a.length;i++)a[i]=(a[i]-avg)/norm;
 return a;
}
function decode(value){
 const b=Buffer.from(value,'base64');
 if(b.length!==128)throw Error('段位文字特征数据不完整');
 const a=new Float32Array(256);
 for(let i=0;i<a.length;i++)a[i]=16*(i%2?b[i>>1]>>4:b[i>>1]&15);
 return normalize(a);
}
function sample(g,x,y,w,h){
 const a=new Float32Array(256);
 for(let j=0,k=0;j<16;j++){
  const t=y+(h*j>>4),b=y+(h*(j+1)>>4);
  for(let i=0;i<16;i++,k++){
   const l=x+(w*i>>4),r=x+(w*(i+1)>>4);
   let sum=0;
   for(let row=t;row<b;row++)for(let col=l;col<r;col++)sum+=g[row*W+col];
   a[k]=sum/((b-t)*(r-l));
  }
 }
 return normalize(a);
}
function dot(a,b){
 if(!a||!b)return 0;
 let s=0;for(let i=0;i<256;i++)s+=a[i]*b[i];
 return s;
}
const glyphs=Object.entries(bank.menu).map(([name,data])=>({name,data:decode(data)}));
const digits=glyphs.filter(g=>!'段级传'.includes(g.name)),units=glyphs.filter(g=>'段级传'.includes(g.name));
const sp=decode(bank.sp);
const reports=Object.fromEntries(Object.entries(bank.reports).map(([edition,list])=>[edition,
 list.map(([name,...rects])=>[name,...rects.map(([x,y,w,h,data])=>({x,y,w,h,data:decode(data)}))])]));

// Legacy result pages use several unrelated fonts. Both glyphs must match
// strongly at the same offset on the same edition. Never match on 段 alone.
function legacy(g,edition){
 const found=new Set();
 for(const [name,a,b] of reports[edition]||[]){
  // Small cabinet capture margins may shift both letters together.
  search: for(const scale of [1,.94,1.06]){
   const [first,unit]=[a,b].map(r=>({
    x:Math.round(320+(r.x-320)*scale),y:Math.round(160+(r.y-160)*scale),
    w:Math.max(16,Math.round(r.w*scale)),h:Math.max(16,Math.round(r.h*scale))
   }));
   for(let dy=-5;dy<=5;dy++)for(let dx=-10;dx<=10;dx++){
    if(dot(sample(g,first.x+dx,first.y+dy,first.w,first.h),a.data)>.80&&
       dot(sample(g,unit.x+dx,unit.y+dy,unit.w,unit.h),b.data)>.80){
     found.add(name);
     break search;
    }
   }
  }
 }
 return found.size===1?[...found][0]:'';
}

// 34 draws the same brush strokes in three ways. White on the selected
// row, black on the course card, outlined in white on the actual report.
// Fill only dark ridges surrounded by white on at least two axes.
function strokes(g){
 const out=Buffer.alloc(g.length);
 for(let y=54;y<198;y++)for(let x=268;x<372;x++){
  const i=y*W+x;
  let best=0,second=0;
  for(const step of [1,W,W-1,W+1]){
   let l=0,r=0;
   for(let k=1;k<=7;k++){l=Math.max(l,g[i-step*k]);r=Math.max(r,g[i+step*k])}
   const v=Math.min(l,r)-g[i];
   if(v>best){second=best;best=v}else if(v>second)second=v;
  }
  out[i]=second;
 }
 return out;
}
function letter(g,refs,x,y,size,sx,sy,sign,threshold){
 const scores=new Float32Array(refs.length);
 let best=0,index=-1,dx=0,dy=0;
 for(let j=-sy;j<=sy;j++)for(let i=-sx;i<=sx;i++){
  const a=sample(g,x+i,y+j,size,size);if(!a)continue;
  for(let k=0;k<refs.length;k++){
   const score=sign*dot(a,refs[k].data);
   if(score>scores[k])scores[k]=score;
   if(score>best){best=score;index=k;dx=i;dy=j}
  }
 }
 if(best<threshold||scores.some((s,k)=>k!==index&&s>best-.09))return null;
 return {name:refs[index].name,dx,dy};
}
function readRank(gray,scene,edition=34){
 if(!(gray instanceof Uint8Array)||gray.length!==640*360||!['menu','card','report'].includes(scene))return '';
 if(edition!==34)return scene==='report'?legacy(gray,edition):'';
 const report=scene==='report',menu=scene==='menu';
 const g=report?strokes(gray):gray;
 const a=menu?letter(g,digits,417,154,38,3,3,1,.81):
  report?letter(g,digits,291,66,61,11,4,1,.65):letter(g,digits,289,117,60,4,4,-1,.65);
 if(!a)return '';
 const b=menu?letter(g,units,456+a.dx,154+a.dy,38,1,1,1,.81):
  report?letter(g,units,289+a.dx,129+a.dy,61,3,3,1,.64):letter(g,units,287+a.dx,183+a.dy,60,3,3,-1,.65);
 if(!b)return '';
 const name=a.name+b.name;
 return /^(?:[初二三四五六七八九十]段|[一二三四五六七]级|[中皆]传)$/u.test(name)?name:'';
}
function singlePlay(g){
 for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)
  if(dot(sample(g,194+dx,19+dy,16,16),sp)>.91)return true;
 return false;
}
function subset(frames){
 if(frames.length<=5)return frames;
 return Array.from({length:5},(_,i)=>frames[Math.round((frames.length-1)*i/4)]);
}
function repeated(frames,scene,version){
 const readings=subset(frames).map(({g})=>readRank(g,scene,version));
 if(scene==='menu'&&!readings.at(-1))return '';
 const votes=readings.filter(Boolean);
 return votes.length>=2&&new Set(votes).size===1?votes[0]:'';
}
function courseName({version,playStyle},selection,card,report){
 // Only the last highlighted class is relevant. A long earlier hover is
 // never a vote. Result text has priority over a transient menu choice.
 const last=selection.at(-1)?.t;
 const final=selection.filter(r=>last-r.t<=.42);
 const rank=repeated(report,'report',version)||repeated(card,'card',version)||repeated(final,'menu',version);
 const style=playStyle||(version===34&&final.filter(r=>singlePlay(r.g)).length>=2?'SP':'');
 return {dan:style+(rank||'段位认定'),playStyle:style,rank};
}

module.exports={readRank,courseName};
