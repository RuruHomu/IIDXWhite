'use strict';
// The play side comes from the lanes and the result panel. The chart mode
// still has to be present on screen. No choice in settings supplies a grade,
// a level, a score, a side, a title or an edition missing from the image.
const {ribbon}=require('./legacy-ribbon.cjs');
const classic=require('./classic-panel.cjs');
const transition=require('./transition-panel.cjs');
const {textImage,matchSong}=require('./recognition.cjs');

async function readText(image,getOCR,whitelist='',japanese=false){
 if(!image)return '';
 const worker=await getOCR(japanese);
 await worker.setParameters({tessedit_pageseg_mode:'7',tessedit_char_whitelist:whitelist});
 return (await worker.recognize(image)).data.text.trim().replace(/\s+/g,' ');
}

// The early name ribbon has a dark stroke surrounding coloured letters.
// A global threshold alone also selects the bright mascot behind the letters.
// Look for a bright stroke bounded on opposite sides by its own dark outline.
function strokedTitle(im,box,cutoff=135,green=false){
 const [x,y,w,h]=box,px=im.data,stride=im.width;
 const small={data:Buffer.alloc(w*h*4),width:w,height:h};
 const mask=new Uint8Array(w*h),queue=new Int32Array(w*h);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const p=4*((j+y)*stride+x+i);
  mask[j*w+i]=green?px[p+1]:(px[p]+px[p+1]*2+px[p+2])>>2;
 }
 for(let t=0;t<mask.length;t++){
  if(mask[t]<cutoff)continue;
  let count=1,l=w,r=0,a=h,b=0;
  queue[0]=t;mask[t]=0;
  for(let k=0;k<count;k++){
   const cell=queue[k],j=Math.floor(cell/w),i=cell-j*w;
   l=Math.min(l,i);r=Math.max(r,i);a=Math.min(a,j);b=Math.max(b,j);
   for(const v of [cell-1,cell+1,cell-w,cell+w])if(mask[v]>=cutoff){
    queue[count++]=v;mask[v]=0;
   }
  }
  if(!a||b===h-1||l===0||r===w-1||count<6||count>2000)continue;
  for(let k=0;k<count;k++)small.data[queue[k]*4]=255;
 }
 return textImage(small,'title',[0,0,w,h]);
}
function outlinedTitle(im,box){
 const [x,y,w,h]=box,px=im.data,stride=im.width;
 const small={data:Buffer.alloc(w*h*4),width:w,height:h};
 const luma=p=>(px[p*4]+px[p*4+1]*2+px[p*4+2])>>2;
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const p=(j+y)*stride+x+i,l=luma(p);
  if(l<147)continue;
  let dark=255;
  for(const step of [1,stride,stride+1,stride-1]){
   let a=255,b=255;
   for(let r=1;r<=5;r++){
    a=Math.min(a,luma(p-step*r));b=Math.min(b,luma(p+step*r));
   }
   dark=Math.min(dark,Math.max(a,b));
  }
  if(l-dark>=81&&dark<139)small.data[(j*w+i)*4]=255;
 }
 return textImage(small,'title',[0,0,w,h]);
}

// On 28 and 29 the SP/DP badge has dark letters on white. Reading only
// bright pixels would yield its background, especially after downscaling.
function modeText(im,box,version){
 const [x,y,w,h]=box.map(Math.round);
 if(x<0||y<0||x+w>im.width||y+h>im.height)return;
 if(version<28)return textImage(im,'mode',[x,y,w,h]);
 const small={width:w,height:h,data:Buffer.alloc(w*h*4)};
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const p=((y+j)*im.width+x+i)*4;
  small.data[(j*w+i)*4]=255-((im.data[p]+2*im.data[p+1]+im.data[p+2])>>2);
 }
 return textImage(small,'mode',[0,0,w,h]);
}
async function readLegacy(im,side,version,db,getOCR){
 const data=(version<28?classic:transition).readPanel(im,side,version);
 if(!data.panel)return {};
 const band=ribbon(im,version,data.panelSide);
 if(!band?.difficulty||!band.notes)return data;
 const {level,difficulty,notes,modeBox}=band;
 let mode=band.mode;
 if(!mode||side==='DP'){
  const sample=modeText(im,modeBox,version);
  const word=await readText(sample,getOCR,'SDP');
  if(word==='DP'||word==='SP')mode=word;
 }
 if(!mode||mode==='DP'&&side!=='DP'||mode==='SP'&&side==='DP'||mode==='DP'&&difficulty==='B')return data;
 const chart=mode+difficulty;
 Object.assign(data,{notes,chart,mode,level,side:data.panelSide});
 if(!db.some(v=>v.chart===chart&&v.notes===notes))return data;
 const box=version<28?[480,1025,960,33]:[480,944,960,36];
 const artist=version<28?'':await readText(textImage(im,'artist',[480,980,960,31]),getOCR);
 const outline=outlinedTitle(im,box);
 // Dark outlines blur into the background on scaled video. Separate the
 // brighter interior before falling back to unmasked text and Japanese OCR.
 for(const [variant,jp] of [['stroke'],['outline'],['bright'],['green'],['soft'],[3],[0],[2],['outline',true],[3,true]]){
  let sample;
  if(variant==='stroke')sample=strokedTitle(im,box);
  else if(variant==='outline')sample=outline;
  else if(variant==='bright')sample=strokedTitle(im,box,155);
  else if(variant==='green')sample=strokedTitle(im,box,185,true);
  else if(variant==='soft')sample=strokedTitle(im,box,168,true);
  else sample=textImage(im,'title',box,variant);
  const title=await readText(sample,getOCR,'',jp);
  const m=matchSong({title,artist,chart,notes},db);
  if(m.song){
   Object.assign(data,{key:m.song.key,title:m.song.title,method:m.method});
   break;
  }
  if(m.hint){data.hint={...m.hint,level};break}
 }
 return data;
}
module.exports={readLegacy,outlinedTitle,strokedTitle,modeText};
