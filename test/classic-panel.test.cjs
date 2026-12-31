'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {inflateSync}=require('node:zlib');
const {PNG}=require('pngjs');
const {readPanel,readLamp}=require('../classic-panel.cjs');
const glyphs=require('../classic-panel.json');

// Synthetic panels exercise the two headers, columns and missing-cell
// behaviour independently of any recording or chart database.
const frame=()=>new PNG({width:1920,height:1080});
function stamp(im,encoded,x,y,w,colour=[1,1,1]){
 const bytes=inflateSync(Buffer.from(encoded,'base64'));
 for(let k=0;k<bytes.length;k++)for(let i=0;i<2;i++)for(let j=0;j<2;j++){
  const p=4*((y+2*Math.floor(k/(w/2))+j)*im.width+x+(2*k)%w+i);
  for(let c=0;c<3;c++)im.data[p+c]=Math.round(bytes[k]*colour[c]);
  im.data[p+3]=255;
 }
}
function box(im,x,y,w,h,value){
 for(let i=y;i<y+h;i++)im.data.fill(value,(i*im.width+x)*4,(i*im.width+x+w)*4);
}
function digits(im,value,x,y){
 if(value===null)return box(im,x-55,y-2,110,4,180);
 [...String(value).padStart(4,'0')].forEach((s,i)=>{
  stamp(im,glyphs.digits[s],x-60+i*30,y-13,26,[.15,.9,1]);
 });
}
function lamp(im,kind,x,y,ink){
 const base=glyphs.initials[kind]?'H-CLEAR':kind;
 const colour=ink||({'H-CLEAR':[1,.4,.4],'E-CLEAR':[.35,1,.38],'A-CLEAR':[.5,.5,1]})[kind];
 stamp(im,glyphs.lamps[base],x-60,y-12,120,colour);
 if(base!==kind)stamp(im,glyphs.initials[kind],x-54,y-11,16,colour);
}
function panel(im,side,{reverse=false,dx=0,dy=0,old=['H-CLEAR','AA',2618,43],now=['FULL COMBO','AAA',2975,0]}={}){
 const divider=(side==='1P'?421:1499)+dx,caption=(side==='1P'?60:1671)+dx;
 stamp(im,glyphs.anchors.clear,caption,397+dy,90);
 stamp(im,glyphs.anchors.miss,caption,556+dy,90);
 for(const y of [410,464,515,569])box(im,divider-2,y-14+dy,5,29,244);
 const cells=[divider-83,divider+82];
 if(reverse)cells.reverse();
 for(let i=0;i<2;i++){
  const x=cells[i],[kind,dj,score,bp]=i?now:old;
  stamp(im,i?glyphs.anchors.score:glyphs.anchors.best,x-(i?36:52),356+dy,i?72:120);
  lamp(im,kind,x,410+dy);
  stamp(im,glyphs.dj[dj],x-50,448+dy,100);
  digits(im,score,x,515+dy);digits(im,bp,x,569+dy);
 }
 return im;
}
const values=r=>[r.prev,r.lamp,r.prevKind,r.lampKind,r.prevDj,r.dj,r.prevScore,r.score,r.prevBp,r.bp];
const unknown=[-1,-1,'UNKNOWN','UNKNOWN','','',null,null,null,null];

test('22–27 · synthetic single-side and DP columns follow their own BEST SCORE / SCORE headings',()=>{
 for(const side of ['1P','2P'])for(const reverse of [false,true]){
  const im=panel(frame(),side,{reverse,dx:reverse?7:-5,dy:reverse?-4:6});
  for(const mode of [side,'DP']){
   const r=readPanel(im,mode,reverse?27:22);
   assert.equal(r.panelSide,side);
   assert.deepEqual(values(r),[1,3,'H-CLEAR','FULL COMBO','AA','AAA',2618,2975,43,0]);
  }
  assert.deepEqual(values(readPanel(im,side==='1P'?'2P':'1P',24)),unknown);
 }
});
test('22–27 · no opposing-side fallback, DP rejects dual panels, legacy range only',()=>{
 const im=panel(panel(frame(),'1P'),'2P',{old:['NO PLAY','F',0,null],now:['CLEAR','B',1690,82]});
 assert.deepEqual(values(readPanel(im,'2P',25)),[0,-2,'NO PLAY','CLEAR','F','B',0,1690,null,82]);
 assert.equal(readPanel(im,'1P',26).score,2975);
 for(const [side,version] of [['DP',23],['1P',28],['2P',21],['SP',25],['1P',null]])
  assert.deepEqual(values(readPanel(im,side,version)),unknown);
 box(im,1350,350,150,36,0);
 assert.deepEqual(values(readPanel(im,'2P',25)),unknown);
});
test('22–27 · a missing leading cell stays unknown, dash and legitimate 0000 stay distinct',()=>{
 const im=panel(frame(),'2P',{old:['FAILED','C',1823,null],now:['EXH-CLEAR','AA',2310,0]});
 box(im,1353,497,31,35,0);
 box(im,1530,445,103,38,0);
 assert.deepEqual(values(readPanel(im,'2P',23)),[0,2,'FAILED','EXH-CLEAR','C','',null,2310,null,0]);
 box(im,1664,550,202,32,0);
 assert.deepEqual(values(readPanel(im,'2P',23)),unknown);
});
test('22–27 · synthetic crossbars distinguish B / D and C / E; grade is independent of score',()=>{
 const im=panel(frame(),'2P',{old:['FAILED','E',632,164],now:['A-CLEAR','D',817,90]});
 const r=readPanel(im,'2P',24);
 assert.deepEqual(values(r),[0,-4,'FAILED','A-CLEAR','E','D',632,817,164,90]);
 box(im,1510,496,140,36,0);
 assert.deepEqual(values(readPanel(im,'2P',24)),[0,-4,'FAILED','A-CLEAR','E','D',632,null,164,90]);
});
test('22–27 · all lamp classes read from isolated type; a contradictory prefix colour is rejected',()=>{
 const im=frame();
 for(const [kind,code] of Object.entries({'NO PLAY':0,FAILED:0,'A-CLEAR':-4,'E-CLEAR':-3,CLEAR:-2,
   'H-CLEAR':1,'EXH-CLEAR':2,'FULL COMBO':3})){
  lamp(im,kind,500,410);
  assert.deepEqual(readLamp(im,500,410),{kind,lamp:code});
 }
 lamp(im,'H-CLEAR',500,410,[.4,1,.4]);
 assert.equal(readLamp(im,500,410).lamp,-1);
 assert.equal(readLamp(frame(),0,0).lamp,-1);
});
