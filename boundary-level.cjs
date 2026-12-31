'use strict';
// Complete songs do not require a title, chart database match or score. Use
// only the chart level actually drawn beside the difficulty on this result.
const path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
function loadFeatures(){
 // A missing or damaged optional model must not prevent recording or export.
 try{
  const f=require('./boundary-level.json');
  if(f.schema===1&&f.marks.length===4&&f.marks.every((s,i)=>Buffer.from(s,'base64').length===(i?378:315))&&
    f.digits.length>=11&&f.digits.every(([n,s])=>Number.isInteger(n)&&n>=2&&n<=12&&Buffer.from(s,'base64').length===120))return f;
 }catch{}
 return {marks:[],digits:[]};
}
const features=loadFeatures();
const W=1920,H=64,frameBytes=W*H*3;
function layout(version){
 return version===22?0:version>=23&&version<=27?1:
  version>=28&&version<=29?2:version>=30&&version<=34?3:-1;
}
const guides=[
 // Left edge of NOTES, baseline-relative centre Y and offset of the level.
 [1440,34,206],[1762,36,-112],[1108,23,-132],[1108,31,-228]
];
function top(version){return version<28?272:1016}
function normalize(values){
 const mean=values.reduce((a,b)=>a+b)/values.length;
 const center=values.map(x=>x-mean);
 const length=Math.sqrt(center.reduce((a,b)=>a+b*b,0))||1;
 return center.map(x=>x/length);
}
const marks=features.marks.map((s,f)=>{
 const v=normalize([...Buffer.from(s,'base64')]);
 const indices=[];
 for(let y=-8;y<=8;y+=2)for(let x=0;x<=(f?82:68);x+=2)indices.push((y*W+x)*3);
 return {ref:Float64Array.from(v),indices:Int32Array.from(indices),span:f?82:68};
});
function locate(im,f,left){
 const [cx,cy]=guides[f],{ref,indices}=marks[f];
 let x0=cx-12,x1=cx+12;
 if(left){x0=16;x1=526}
 let quality=.68,hit;
 for(let y=cy-12;y<=cy+12;y++){
  for(let x=x0;x<=x1;x++){
   const origin=(y*W+x)*3;
   let sum=0,ss=0,dot=0;
   for(let k=0;k<ref.length;k++){
    const p=origin+indices[k],value=im[p]+2*im[p+1]+im[p+2];
    sum+=value;ss+=value*value;dot+=value*ref[k];
   }
   const spread=ss-sum*sum/ref.length;
   if(spread<ref.length*30*30||dot<=0)continue;
   const q=dot/Math.sqrt(spread);
   if(q>quality){quality=q;hit={x,y,q}}
  }
 }
 return hit;
}
function tone(r,g,b){
 if(Math.max(r,g,b)<142||Math.max(r,g,b)-Math.min(r,g,b)<58)return 0;
 if(b>r+38&&g>r+34)return 1; // NORMAL
 if(g>b+32&&r>b+32)return 2; // HYPER
 if(r>g+45&&r>b+42)return 3; // ANOTHER
 if(r>g+38&&b>g+38)return 4; // LEGGENDARIA
 if(g>r+38&&g>b+38)return 5; // BEGINNER
 return 0;
}
function difficulty(im,f,x,y,reversed){
 const count=new Int32Array(6);
 const dx=[240,-215,-224,-312][f];
 const start=x+(reversed?marks[f].span-dx-52:dx);
 if(start<0||start+52>W)return 0;
 for(let i=start;i<start+52;i++)for(let j=y-7;j<=y+7;j++){
  const p=(j*W+i)*3;
  count[tone(im[p],im[p+1],im[p+2])]++;
 }
 const best=Math.max(...count.subarray(1));
 return best>=82?count.indexOf(best,1):0;
}
// Some custom skins display sublevels such as 11.6 or 12.2. A visible
// decimal point AND a following digit are required to move the crop.
// Only the two digits before the decimal point participate in matching.
function decimalOffset(im,x,y,hue){
 if(hue!==3&&hue!==4)return 0;
 const dot=x+(hue===3?3:-9);
 let above=0,point=0,tail=0;
 for(let i=dot-2;i<=dot+20;i++)for(let j=y-8;j<=y+7;j++){
  const p=(j*W+i)*3;
  const r=im[p],g=im[p+1],b=im[p+2];
  if(tone(r,g,b)!==hue||Math.max(r,g,b)<170)continue;
  if(i<=dot+2){if(j>=y+4)point++;else above++}
  if(i>=dot+7)tail++;
 }
 return above<=2&&point>=4&&tail>=30?dot-15-x:0;
}
function glyph(im,f,x,y,hue,decimal=false){
 let x0=100,x1=-100,y0=100,y1=-100;
 const grid=new Float32Array(28*22);
 const col=new Float32Array(28),row=new Float32Array(22);
 let peak=0;
 for(let r=0;r<22;r++)for(let c=0;c<28;c++){
  if(decimal&&(c<2||c>25))continue;
  const p=((y+r-11)*W+x+c-14)*3;
  const a=im[p],b=im[p+1],d=im[p+2];
  if(tone(a,b,d)!==hue)continue;
  const v=Math.max(a,b,d);
  if(v>peak)peak=v;
  grid[r*28+c]=v;
 }
 if(peak<165)return;
 const floor=Math.max(122,peak*[.77,.68,.58,.55][f]);
 for(let r=0;r<22;r++)for(let c=0;c<28;c++){
  const v=grid[r*28+c];
  const k=Math.min(1,Math.max(0,(v-floor)/(peak*.85-floor)));
  grid[r*28+c]=k;col[c]+=k;row[r]+=k;
 }
 const xMin=Math.max(2.15,.19*Math.max(...col));
 // The compact 22 ribbon picks up the glow just above and below the
 // numeral in scaled video. Retain only rows with a substantial stroke.
 const coverage=f===0 ? .35 : f===3&&hue!==1 ? .31 : 0;
 const yMin=Math.max(1.8,coverage*Math.max(...row));
 for(let i=0;i<28;i++)if(col[i]>=xMin){x0=Math.min(x0,i);x1=i}
 for(let i=0;i<22;i++)if(row[i]>=yMin){y0=Math.min(y0,i);y1=i}
 const w=x1-x0+1,h=y1-y0+1;
 if(w<2||w>28||h<12||h>21||Math.abs(x1+x0-27)>7||Math.abs(y1+y0-21)>6)return;
 // Bin foreground coverage. Integrate the pixels over each bin rather than
 // subsampling so that antialiasing and different recording scales agree.
 const d=[];
 for(let i=0;i<10;i++)for(let j=0;j<12;j++){
  const l=x0+w*j/12,t=y0+h*i/10,r=x0+w*(j+1)/12,b=y0+h*(i+1)/10;
  let v=0;
  for(let u=Math.floor(l);u<r;u++)for(let p=Math.floor(t);p<b;p++){
   const dx=Math.min(u+1,r)-Math.max(u,l),dy=Math.min(p+1,b)-Math.max(p,t);
   v+=grid[p*28+u]*dx*dy;
  }
  d.push(v*120/(w*h));
 }
 return {w,h,d,x:x+(x0+x1-27)*.5,y:y+(y0+y1-21)*.5};
}
function measure(im,f,anchor,left=false){
 const {x,y}=anchor;
 // In older versions the whole ribbon can move to the other side.
 // Read the relative order of the fields; do not reflect the digits.
 const reversed=left&&(f===0?x>300:x<250);
 const hue=difficulty(im,f,x,y,reversed);
 if(!hue)return;
 const plain=guides[f][2];
 const dx=f===3?[-1,-240,-247,-228,-203,-225][hue]:reversed?marks[f].span-plain:plain;
 if(x+dx<14||x+dx>=W-14)return;
 const shift=f===3?decimalOffset(im,x+dx,y,hue):0;
 const v=glyph(im,f,x+dx+shift,y,hue,!!shift);
 if(v)return {...v,hue,decimal:!!shift,offset:v.x-(x+dx+shift)};
}
const digits=features.digits.map(([level,s])=>[level,normalize([...Buffer.from(s,'base64')])]);
function classify({w,h,d}){
 if(w<=6&&h>=13&&d.filter(v=>v>.45).length>78)return {level:1,q:.98,gap:.5};
 const vector=normalize(d),scores=new Map();
 for(const [level,v] of digits){
  let q=0;
  for(let i=0;i<120;i++)q+=vector[i]*v[i];
  scores.set(level,Math.max(q,scores.get(level)??-1));
 }
 const [[level,q],[,second]]=[...scores].sort((a,b)=>b[1]-a[1]);
 const gap=q-second;
 if(!Number.isFinite(q)||q<.64||gap<.055)return;
 if(level<10&&(w<9||w>20||w>1.32*h))return;
 if(level>=10&&(w<16||w<h*1.01))return;
 return {level,q,gap};
}
function resolveFrame(im,version,side){
 if(!marks.length||!Number.isInteger(version)||im?.length!==frameBytes)return;
 const f=layout(version);
 if(f<0)return;
 let left=f<2&&side!=='2P';
 let label=locate(im,f,left);
 if(!label&&left&&side!=='1P'){left=false;label=locate(im,f,false)}
 if(!label)return;
 const sample=measure(im,f,label,left);
 if(!sample)return;
 const number=classify(sample);
 if(!number||sample.decimal&&number.level<10)return;
 // A covered leading 1 in 12 can look exactly like a 2. Single digits
 // need to be centred, with less tolerance for uncalibrated lower levels.
 const tolerance=number.level<5 ? .5 : 2;
 if(number.level<10&&Math.abs(sample.offset)>tolerance)return;
 return {...number,hue:sample.hue,notes:label.q,anchor:{x:label.x,y:label.y+top(version)}};
}
function consensus(candidates){
 const votes=candidates.filter(Boolean);
 if(votes.length<2)return;
 const [{level,hue}]=votes;
 if(!Number.isInteger(level)||level<1||level>12)return;
 if(!votes.every(v=>v.level===level&&v.hue===hue))return;
 if(!votes.some(v=>v.q>.71&&v.gap>.08))return;
 return level;
}
async function readLevel(file,hit,version){
 if(!marks.length||!Number.isInteger(version)||layout(version)<0||!hit?.boundary||hit.course)return;
 const {first,resultLast,side}=hit;
 const duration=resultLast-first;
 if(!Number.isFinite(first)||first<0||!Number.isFinite(duration)||duration<.38)return;
 // Fetch only a short interval of an already validated result. Neither
 // titles nor NOTES numbers, scores, file names or library data vote.
 const start=first+Math.min(1.08,duration*.34),step=Math.min(.32,duration*.23);
 const vf='select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,'+step.toFixed(6)+'),'+
  'scale=1920:1080:flags=bilinear,crop=1920:64:0:'+top(version)+',format=rgb24';
 const opts=['-nostdin','-v','error','-hwaccel','none','-threads','1','-ss',start.toFixed(6),'-t',(step*2+.18).toFixed(6),
  '-i',file,'-an','-sn','-dn','-filter_threads','1','-vf',vf,'-fps_mode','passthrough',
  '-frames:v','3','-threads','1','-f','rawvideo','pipe:1'];
 const {stdout:frames}=await exec(path.join(__dirname,'ffmpeg.exe'),opts,
  {encoding:'buffer',windowsHide:true,maxBuffer:3*frameBytes+256,timeout:20000});
 if(frames.length%frameBytes!==0)return;
 const reads=[];
 for(let p=0;p<frames.length;p+=frameBytes){
  reads.push(resolveFrame(frames.subarray(p,p+frameBytes),version,side));
 }
 return consensus(reads);
}
function readRibbon(im,version,side){
 if(im?.width!==1920||im.height!==1080||layout(version)<0)return;
 const band=Buffer.allocUnsafe(frameBytes);
 for(let p=W*top(version)*4,k=0;k<band.length;p+=4){
  band[k++]=im.data[p];band[k++]=im.data[p+1];band[k++]=im.data[p+2];
 }
 return resolveFrame(band,version,side);
}
module.exports={readLevel,resolveFrame,consensus,readRibbon};
