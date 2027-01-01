'use strict';
// INFINITAS has the same modern result typography as the arcade, over
// backgrounds that can be almost white. Filter only the chart ribbon.
// The original panel, song/artist and every historical field stay intact.
function visibleRibbon(im){
 const data=Buffer.from(im.data);
 for(let y=1024;y<1073;y++)for(let x=675;x<1220;x++){
  const i=4*(y*1920+x),r=data[i],g=data[i+1],b=data[i+2],peak=Math.max(r,g,b);
  if(x<918){
   const chroma=peak-Math.min(r,g,b);
   const gain=Math.max(0,Math.min(1,(chroma-35)/64))*Math.max(0,Math.min(1,(peak-185)/48));
   for(let k=i;k<i+3;k++)data[k]*=gain;
  }else if(x>=996){
   const white=Math.max(0,(peak-155)*2.55);
   data[i]=data[i+1]=data[i+2]=white;
  }
 }
 return {...im,data};
}
// Bright artwork can bleed through the thin black outlines when a capture
// has been downscaled. Recover contrast in the footer alone. All readings
// still need the normal digit, chart, title/artist and database checks.
function softFooter(im){
 const src=im.data,data=Buffer.from(src);
 const peak=i=>Math.max(src[i],src[i+1],src[i+2]);
 for(let y=1024;y<1073;y++)for(let x=675;x<1220;x++){
  const i=4*(y*1920+x),v=peak(i);
  if(x<918){
   const chroma=v-Math.min(src[i],src[i+1],src[i+2]);
   const gain=Math.max(0,Math.min(1,(chroma-20)/64))*Math.max(0,Math.min(1,(v-145)/48));
   for(let k=i;k<i+3;k++)data[k]*=gain;
  }else if(x>=996){
   // Retain white strokes next to the dark contour, not the pale background.
   const l=Math.min(peak(i-4),peak(i-8)),r=Math.min(peak(i+4),peak(i+8));
   const u=Math.min(peak(i-7680),peak(i-15360)),d=Math.min(peak(i+7680),peak(i+15360));
   const outline=(Math.min(Math.max(l,r),Math.max(u,d))+2*Math.min(l,r,u,d))/3;
   const contrast=Math.max(0,Math.min(1,(v-outline-20)/65));
   data[i]=data[i+1]=data[i+2]=Math.min(255,Math.max(0,(v-90)*1.8)*contrast);
  }
 }
 function sharpen(i,r,gain,offset){
  const around=(src[i-4*r]+src[i+4*r]+src[i-r*7680]+src[i+r*7680])/4;
  return Math.max(0,Math.min(255,src[i]+gain*(src[i]-around)+offset));
 }
 // The title has a vertical gradient. The artist credit is white with
 // a dark outline. Remove bright background regions entering its crop.
 for(let y=953;y<997;y++)for(let x=537;x<1383;x++){
  const p=(y*1920+x)*4;
  for(let i=p;i<p+3;i++)data[i]=sharpen(i,2,2,2*(y-974));
 }
 const w=840,h=35,ink=new Uint8Array(w*h),queue=new Int32Array(w*h);
 const pos=k=>4*((996+Math.floor(k/w))*1920+540+k%w);
 const light=i=>Math.floor(sharpen(i,1,1,0));
 for(let k=0;k<ink.length;k++){
  const p=pos(k);
  if(light(p)+2*light(p+1)+light(p+2)>=175*4)ink[k]=1;
  data[p]=data[p+1]=data[p+2]=0;
 }
 for(let i=0;i<ink.length;i++){
  if(!ink[i])continue;
  let size=1,edge=false;
  queue[0]=i;ink[i]=0;
  for(let j=0;j<size;j++){
   const k=queue[j],x=k%w,y=Math.floor(k/w);
   if(!x||!y||x===w-1||y===h-1)edge=true;
   for(const t of [k+1,k-1,k+w,k-w])if(ink[t]){ink[t]=0;queue[size++]=t}
  }
  if(edge||size<6||size>2000)continue;
  for(let j=0;j<size;j++){
   const p=pos(queue[j]);
   data[p]=data[p+1]=data[p+2]=255;
  }
 }
 return {...im,data};
}
// The blue PLAY SPEED box has a white caption followed by a dark numerical
// field. A hand camera or a saturated background is not enough to set it.
function speedBadge(im){
 let blue=0,white=0,dark=0;
 for(let y=914;y<935;y+=2)for(let x=839;x<1074;x+=2){
  const k=(y*1920+x)*4,r=im.data[k],g=im.data[k+1],b=im.data[k+2];
  if(x<978){
   if(b>155&&b-r>108&&g-r>50)blue++;
   if(Math.min(r,g,b)>178)white++;
  }else if(Math.max(r,g,b)<62)dark++;
 }
 if(blue<=280||dark<=210)return false;
 if(white>70)return true;
 // Downscaling can blend the small white letters into their blue panel.
 // Confirm the actual PLAY SPEED text instead of lowering the colour bar.
 const g=Buffer.alloc(640*360);
 for(let y=301;y<315;y++)for(let x=277;x<327;x++){
  let sum=0;
  for(let j=y*3;j<y*3+3;j++)for(let i=x*3;i<x*3+3;i++){
   const p=(j*1920+i)*4;
   sum+=im.data[p]+im.data[p+1]*2+im.data[p+2];
  }
  g[y*640+x]=sum/36;
 }
 return require('./inf-signals.cjs').isPractice(g);
}
async function readResult(im,player,db,getOCR,standardRead){
 if(im?.width!==1920||im.height!==1080||!im.data||im.data.length!==1920*1080*4)return {};
 // The supplied standard reader is isolated from personal arcade markers
 // and receives the local INF chart subset. The layout argument selects
 // the shared NOTES-plus-colour validation, never the recording edition.
 const row=await standardRead(visibleRibbon(im),player,33);
 let result=row.key||row.hint?row:await standardRead(im,player,33);
 if(!result.key&&!result.hint&&!result.conflict&&!row.conflict){
  const soft=await standardRead(softFooter(im),player,33);
  const agrees=r=>['side','chart','notes','mode','level','dj','prevDj','score','prevScore','bp','prevBp','lamp','prev']
   .every(k=>r[k]==null||r[k]===''||r[k]===-1||r[k]===soft[k]);
  if((soft.key||soft.hint)&&!soft.conflict&&agrees(row)&&agrees(result))result=soft;
 }
 if(speedBadge(im))result.infPractice=true;
 if(result.infPractice||result.lampKind==='NO PLAY'){
  result.stamp=result.scoreStamp=false;
 }
 return result;
}
module.exports={readResult,visibleRibbon,speedBadge};
