'use strict';
// IIDX 28–29 has separate white (best) and cyan (current) number sizes.
// Read each digit on its own baseline. The comparison number below belongs
// to neither score, and the ranking panel cannot be used as a substitute.
const {readLamp}=require('./classic-panel.cjs');
const {locatePanel}=require('./legacy-ribbon.cjs');
const {grade}=require('./vision.cjs');
const shapes=['1110111','0010010','1011101','1011011','0111010',
 '1101011','1101111','1110010','1111111','1111011'];
function cell(im,x,y,width,height,current){
 const w=width,h=height,mask=new Uint8Array(w*h),buf=im.data;
 let count=0,left=w,right=-1,top=h,bottom=-1;
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const k=4*((y+j)*1920+x+i),r=buf[k],g=buf[k+1],b=buf[k+2];
  if(current?g<183||b<177||g-r<43||b-r<65:Math.min(r,g,b)<149)continue;
  mask[j*w+i]=1;count++;
  top=Math.min(top,j);bottom=Math.max(bottom,j);
  left=Math.min(left,i);right=Math.max(right,i);
 }
 if(count<9)return '';
 const dx=right-left+1,dy=bottom-top+1;
 if(dy<h*.57||dy>h*.97||Math.abs((left+right+1)-w)>w*.37)return null;
 if(dx<w*.49){
  if(dx<w*.13||count<dx*dy*.39||count>dx*dy*.97)return null;
  return '1';
 }
 if(dx<w*.65||dx>w*.98||count<dx*dy*.22)return null;
 function segment(cx,cy,hw,hh){
  let filled=0,n=0;
  for(let j=Math.floor((cy-hh)*dy);j<Math.ceil((cy+hh)*dy);j++)
   for(let i=Math.floor((cx-hw)*dx);i<Math.ceil((cx+hw)*dx);i++){
    filled+=mask[(top+j)*w+left+i];n++;
   }
  return filled/n;
 }
 const a=[segment(.5,.10,.19,.08),segment(.10,.30,.08,.081),segment(.90,.30,.08,.081),
  Math.max(...[.36,.5,.61].map(y=>segment(.50,y,.20,.025))),segment(.10,.70,.08,.081),segment(.90,.70,.08,.081),segment(.5,.90,.19,.08)];
 const code=a.map(p=>p>.48?'1':'0').join('');
 const index=shapes.indexOf(code);
 if(a.some(p=>p>.39&&p<.5)||index<0||index===1)return null;
 return String(index);
}
function readCounter(im,dx,dy,current,bp=false){
 const pitch=current?36:28.5,base=current?1705:1551.5;
 const cy=555+dy+(bp?72:0),h=current?30:24;
 let digits='';
 for(let i=0;i<4;i++){
  const x=Math.round(base+dx+(i-.5)*pitch);
  const d=cell(im,x,cy-h/2,Math.round(pitch)-1,h,current);
  if(d===null||(!d&&digits))return null;
  digits+=d;
 }
 return digits?Number(digits):null;
}
// Reuse the 6 x 7 DJ glyphs. These editions have a 6 px horizontal
// pitch and a 4.5 px vertical pitch instead of 7 and 5.
function readGrade(im,x,y){
 const gray=Buffer.alloc(1920*51);
 for(let j=-20;j<=20;j++)for(let i=-78;i<=78;i++){
  const p=4*((Math.round(y+j*.9))*1920+Math.round(x+i*6/7));
  gray[(j+25)*1920+90+i]=(im.data[p]+2*im.data[p+1]+im.data[p+2])>>2;
 }
 return grade(gray,90,10);
}
function readPanel(im,side){
 const location=locatePanel(im,side);
 if(!location)return {panel:false};
 const {dx,dy}=location;
 const old=readLamp(im,1595+dx,410+dy),now=readLamp(im,1759+dx,410+dy);
 return {panel:true,panelSide:location.side,prev:old.lamp,prevKind:old.kind,lamp:now.lamp,lampKind:now.kind,
  prevDj:readGrade(im,1595+dx,481+dy),dj:readGrade(im,1759+dx,481+dy),
  prevScore:readCounter(im,dx,dy,false),score:readCounter(im,dx,dy,true),
  prevBp:readCounter(im,dx,dy,false,true),bp:readCounter(im,dx,dy,true,true)};
}
module.exports={readPanel};
