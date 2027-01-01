'use strict';
// Four-level contrast descriptors of labels and transitions. No title, result numbers,
// player, watermark or file names participate in recognising INFINITAS.
const bank=require('./inf-signals.json');
const N=640*360;
function feature([x,y,w,h,step,raw],small=false){
 if(![x,y,w,h,step].every(Number.isInteger)||x<1||y<1||w<1||h<1||x+w>=640||y+h>=360||
    step<1||step>8||typeof raw!=='string')throw Error('INFINITAS 画面特征格式错误');
 const data=Buffer.from(raw,'base64');
 const point=[],value=[];
 let sum=0,sq=0;
 for(let b=y;b<y+h;b+=step)for(let a=x;a<x+w;a+=step){
  const i=point.length;
  const v=(data[i>>2]>>((i&3)*2))&3;
  point.push(small?(b>>2)*160+(a>>2):b*640+a);
  value.push(v);
  sum+=v;sq+=v*v;
 }
 const n=point.length,variance=sq*n-sum*sum;
 if(bank.schema!==1||data.length!==Math.ceil(n/4)||variance<1)throw Error('INFINITAS 画面特征不完整');
 const idx=Int32Array.from(point),v=Uint8Array.from(value);
 return (g,dx=0,dy=0)=>{
  if(g?.length!==(small?14400:N))return 0;
  const off=dy*(small?160:640)+dx;
  let s=0,ss=0,m=0;
  for(let i=0;i<n;i++){
   const z=g[idx[i]+off];
   s+=z;ss+=z*z;m+=z*v[i];
  }
  const spread=ss*n-s*s;
  return spread>n*n*33?(n*m-s*sum)/Math.sqrt(variance*spread):0;
 };
}
const {select,intro,orbit,grid,speed,extra,spinner}=Object.fromEntries(
 ['select','intro','orbit','grid','speed','extra','spinner'].map(k=>[k,feature(bank[k])]));
const gridSmall=feature(bank.grid,true);
function near(fn,g,q){
 const match=fn(g);
 if(match>=q)return true;
 if(match<.33)return false;
 for(const [x,y] of [[1,0],[-1,0],[0,1],[0,-1]])if(fn(g,x,y)>=q)return true;
 return false;
}
const isMusicSelect=g=>near(select,g,.79);
// The upper arc of the loading animation excludes both the stage label and
// the song text. This also works when the card does not say EXTRA STAGE.
const isIntro=g=>near(intro,g,.77)||orbit(g)>.83;
const isGrid=g=>grid(g)>.74;
function isSpinner(g){
 if(spinner(g)<.68)return false;
 let bright=0;
 for(let y=120;y<=240;y+=6)for(let x=260;x<=380;x+=6){
  if((x-320)**2+(y-180)**2<46**2)continue;
  if(g[y*640+x]>30&&++bright>9)return false;
 }
 return true;
}
const isPractice=g=>near(speed,g,.74);
const isExtra=g=>near(extra,g,.66);
module.exports={isMusicSelect,isIntro,isGrid,isSpinner,isPractice,isExtra,gridSmall};
