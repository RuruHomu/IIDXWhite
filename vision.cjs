'use strict';
// Geometry uses a 1920 × 1080 working frame. The 640 × 360 scanner does not
// need a colour conversion or OCR. References contain isolated shape features.
const {extra,readLabels}=require('./recognition.cjs');
const regions={title:[630,958,660,35],chart:[680,1033,315,37],notes:[1001,1032,208,30]};
function features(im,values,gray){
 const g=gray(im);
 function crop([x,y,w,h]){return values(g,1920,1080,[x/1920,y/1080,w/1920,h/1080])}
 return Object.fromEntries(Object.entries(regions).map(([k,a])=>[k,crop(a)]));
}
// Browser captures are often cropped by just a few pixels at one edge. First
// resample to the working size, then locate the actual rows independently.
function normalize(im){
 const {width:w,height:h,data:p}=im;
 if(w===1920&&h===1080)return im;
 const dst=Buffer.allocUnsafe(1920*1080*4);
 const clamp=(v,max)=>Math.max(0,Math.min(max,v));
 for(let y=0;y<1080;y++){
  const v=clamp((y+.5)*h/1080-.5,h-1),a=Math.floor(v),dy=v-a,b=Math.min(h-1,a+1);
  for(let x=0;x<1920;x++){
   const u=clamp((x+.5)*w/1920-.5,w-1),c=Math.floor(u),dx=u-c,e=Math.min(w-1,c+1);
   const out=4*(y*1920+x),tl=4*(a*w+c),tr=4*(a*w+e),bl=4*(b*w+c),br=4*(b*w+e);
   for(let k=0;k<3;k++)dst[out+k]=Math.round((1-dy)*((1-dx)*p[tl+k]+dx*p[tr+k])+dy*((1-dx)*p[bl+k]+dx*p[br+k]));
   dst[out+3]=255;
  }
 }
 return {width:1920,height:1080,data:dst};
}

// Compare just the fixed lettering, leaving columns and background outside
// the sample. A dark, uniform region must not yield a positive correlation.
function patch(g,W,x,y,ref,w,sx=1,sy=1){
 const n=ref.length;
 let a=0,b=0,c=0,d=0,e=0;
 for(let i=0,row=y*W+x;i<n;row+=sy*W){
  for(let j=0;j<w;j++,i++){
   const v=g[row+j*sx],t=ref[i];
   a+=v;b+=t;c+=v*v;d+=t*t;e+=v*t;
  }
 }
 return (n*e-a*b)/(Math.sqrt(Math.max(0,(n*c-a*a)*(n*d-b*b)))||Infinity);
}
function search(g,W,x,y,ref,w,rx,ry,sx=1,sy=1){
 let hit={q:-1,x:0,y:0};
 for(let dy=-ry;dy<=ry;dy++)for(let dx=-rx;dx<=rx;dx++){
  const q=patch(g,W,x+dx,y+dy,ref,w,sx,sy);
  if(q>hit.q)hit={q,x:dx,y:dy};
 }
 return hit;
}
const locatePatch=(g,x,y,ref,w,rx,ry)=>search(g,1920,x,y,ref,w,rx,ry,2,2);
function sceneFallback(g,player,cfg,personal){
 if(!cfg.layout34)return ['',0];
 if(cfg.result&&!personal('result')){
  // The notes ribbon and large parts of the panel animate independently.
  // Two static captions on the *same* side remain visible much earlier.
  for(const x of [10,461]){
   const clear=search(g,640,x,137,extra.scanClear,50,4,4);
   if(clear.q<.74)continue;
   const miss=search(g,640,x+clear.x,205+clear.y,extra.scanMiss,50,1,2);
   if(miss.q>=.74)return ['result',Math.min(clear.q,miss.q)];
  }
 }
 if(cfg.game&&!personal('game')){
  // Look for the score graph when present. In double play it may be
  // hidden, so independently test the fixed TIME LIMIT + STAGE header.
  const center=player?.mode==='DP'?320:player?.side==='2P'?160:480;
  for(const x of center===320?[252,320,183]:center===160?[320,183]:[183,320]){
   const {q}=search(g,640,x,290,cfg.game.sample,68,3,2,2,1);
   if(q>=.78)return ['game',q];
  }
  const timer=search(g,640,center-44,46,extra.timer,48,4,4);
  if(timer.q>.65){
   const stage=search(g,640,center-2,1,extra.stage,46,15,1);
   if(stage.q>.59)return ['game',Math.min(timer.q,stage.q)];
  }
 }
 return ['',0];
}
function locate(g,player={}){
 const footer=locatePatch(g,1096,1035,extra.notes,46,12,12);
 const panels=[];
 // 2P is translated, not flipped. Captions remain on the left of each
 // panel, and personal best is still the first of the two value columns.
 for(const [side,start] of [['1P',0],['2P',1353]]){
  const top=locatePatch(g,32+start,414,extra.clear,74,14,10);
  const bottom=locatePatch(g,32+start,618,extra.miss,72,14,10);
  if(Math.min(top.q,bottom.q)<.54||Math.max(top.q,bottom.q)<.71||
    Math.abs(top.y-bottom.y)>5||Math.abs(top.x-bottom.x)>4)continue;
  const offset=(x,y)=>{
   const dx=start?Number(Math.abs(footer.y-top.y)>2):
     Math.round(Math.max(-.012,Math.min(.012,(footer.x-top.x)/1034))*(x-106));
   return {x:start+top.x+dx,y:Math.round(top.y+(bottom.y-top.y)*(y-426)/203)};
  };
  panels.push({side,footer,offset});
 }
 if(footer.q<.62||!panels.length)return;
 const selected=panels.length===2?panels.find(p=>p.side===player.side):panels[0];
 if(!selected)return;
 return {...selected,both:panels.length===2};
}

// SCORE and MISS COUNT share the large font, NOTES uses the smaller one.
// Each bank contains ten independent glyphs, in order from zero to nine.
let digits;
function loadDigits(font,w,h){
 const {format,digits:fonts}=require('./profile.json'),n=Math.ceil(w/2)*Math.ceil(h/2);
 if(format!=='iidx34-glyphs-v2'||fonts?.[font]?.length!==10||
  !fonts[font].every(a=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite)))
  throw Error('数字识别模板缺失或格式不兼容，请重新解压完整版本');
 return {w,h,n,bank:fonts[font].map(a=>Float32Array.from(a))};
}
// Video scaling can soften the open corner of a 6 until it resembles an 8.
// Ask a second set of softened glyphs to confirm borderline large digits.
// Both readings must agree. Never turn a weak patch into a number.
function softened(a){
 const w=18,n=a.length,v=new Float32Array(n);
 for(let i=0;i<n;i++){
  const l=i%w===0?i:i-1,r=i%w===w-1?i:i+1;
  const row=p=>a[l+p]+2*a[i+p]+a[r+p];
  v[i]=2*row(0)+row(i<w?0:-w)+row(i>=n-w?0:w);
 }
 const mean=v.reduce((s,x)=>s+x,0)/n;
 const norm=Math.sqrt(v.reduce((s,x)=>s+(x-mean)**2,0));
 return v.map(x=>(x-mean)/norm);
}
function readDigits(g,x,y,small=false){
 digits??={large:loadDigits('large',36,30),small:loadDigits('small',21,23)};
 const {w,h,n,bank}=small?digits.small:digits.large;
 const sample=new Float32Array(n);
 let text='';
 for(let j=0;j<4;j++){
  const left=Math.round(x+(small?21:36.2)*j);
  function match(refs){
   const scores=Array(10).fill(-1);
   let peak=0;
   for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
    let i=0,s=0,t=0;
    for(let v=0;v<h;v+=2)for(let u=0;u<w;u+=2){
     const val=g[(y+dy+v)*1920+left+dx+u];
     s+=val;t+=val*val;sample[i++]=val;
     if(!dy&&!dx&&u>=4&&u<w-3&&v>=3&&v<h-3&&val>peak)peak=val;
    }
    const den=Math.sqrt(Math.max(0,t-s*s/n));
    if(den<10*Math.sqrt(n))continue;
    for(let d=0;d<10;d++){
     let p=0;
     const ref=refs[d];
     for(i=0;i<n;i++)p+=sample[i]*ref[i];
     scores[d]=Math.max(scores[d],p/den);
    }
   }
   const q=Math.max(...scores),d=scores.indexOf(q);scores[d]=-1;
   return {q,d,peak,gap:q-Math.max(...scores)};
  }
  const {q,d,peak,gap}=match(bank);
  if(!text&&q<.5&&peak<155)continue;
  // A partially read leading digit must not turn a four-digit previous
  // record into a small, seemingly beatable one.
  if(q<.72)return null;
  if(gap<.029){
   if(small||q<.8||gap<.012)return null;
   const b=match(digits.blurred??=bank.map(softened));
   if(b.q<.9||b.gap<.037||b.d!==d)return null;
  }
  text+=d;
 }
 return text?+text:null;
}

// Six columns of seven LEDs form one DJ letter. Check the entire 20-column
// row so a central A cannot stand in for a partially covered AAA. The small
// "AA +xxxx" text under it is deliberately outside the sample.
const glyphs={
 A:[15,27,51,63,51,51,51],B:[62,51,51,62,51,51,62],C:[30,49,48,48,48,49,30],
 D:[62,51,51,51,51,51,62],E:[63,48,48,62,48,48,63],F:[63,48,48,62,48,48,48]
};
const patterns=['AAA','AA','A','B','C','D','E','F'].map(label=>{
 // AA sits half a pitch relative to the one- and three-letter layouts.
 const points=[],columns=label==='AA'?19:20,left=label==='AA'?3:label.length===1?7:0;
 for(let r=0;r<7;r++)for(let c=0;c<columns;c++){
  const x=c-left;
  const bit=x>=0&&x<7*label.length&&x%7<6?(glyphs[label[0]][r]>>(5-x%7))&1:0;
  points.push([c*7-(columns===19?63:67),r*5,bit]);
 }
 return {label,points};
});
function grade(g,center,y){
 const scores=[];
 for(const {label,points} of patterns){
  let best=-1;
  for(let dy=-1;dy<=1;dy++)for(let dx=-3;dx<=3;dx++){
   let ink=0,blank=0,na=0,nb=0,missing=0;
   for(const [u,v,bit] of points){
    const p=(y+v+dy)*1920+center+dx+u;
    const b=(2*g[p]+g[p-1]+g[p+1]+g[p-1920]+g[p+1920])/6;
    if(bit){ink+=b;na++;if(b<142)missing++}
    else{blank+=b;nb++;if(b>168)missing++}
   }
   const q=ink/na-blank/nb-6*missing;
   if(missing<=3&&ink/na>154)best=Math.max(best,q);
  }
  scores.push({label,q:best});
 }
 scores.sort((a,b)=>b.q-a.q);
 return scores[0].q>50&&scores[0].q-scores[1].q>=12?scores[0].label:'';
}

function identify(im,db,values,sim,gray,player={mode:'SP',side:'1P'}){
 const g=gray(im),layout=locate(g,player);
 if(!layout)return {};
 const labels=readLabels(im,sim,layout);
 if(labels.mode==='DP'&&layout.both)return {};
 const {x,y}=layout.footer;
 const notes=readDigits(g,1001+x,1035+y,true);
 const data={...labels,layout,side:layout.side,notes};
 for(const [x0,k] of [[200,'prevScore'],[362,'score'],[200,'prevBp'],[362,'bp']]){
  const y0=/bp/i.test(k)?616:548;
  const delta=layout.offset(x0+72,y0+15);
  data[k]=readDigits(g,x0+delta.x,y0+delta.y);
 }
 for(const [x0,k] of [[277,'prevDj'],[439,'dj']]){
  const delta=layout.offset(x0,494);
  data[k]=grade(g,x0+delta.x,479+delta.y);
 }
 if(!labels.chart||!notes)return data;
 if(labels.mode==='SP'&&!x&&!y){
  const f=features(im,values,()=>g);
  const match=require('./profile.json').charts.find(r=>r.key.endsWith('-'+labels.chart)&&
   sim(f.title,r.f.title)>=.84&&sim(f.chart,r.f.chart)>=.87&&sim(f.notes,r.f.notes)>=.94);
  const song=match&&db.find(s=>s.key===match.key&&s.notes===notes&&s.chart===labels.chart);
  if(song)Object.assign(data,{key:song.key,title:song.title,level:song.level,method:'profile'});
 }
 return data;
}
module.exports={identify,features,locate,grade,readDigits,normalize,sceneFallback};
