'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const course=require('../course.cjs');
const {identify,classSelect34}=require('../mode-select.cjs');
const {combine}=require('../sessions.cjs');
const menuFrame=s=>s==='card'||s==='ordinary'||s==='weak'?
 {version:34,score:s==='weak'?.73:.93,selected:s!=='ordinary'}:null;
const dense=(names,followed=true)=>course.confirmed(
 names.map((g,i)=>({g,t:(i+.5)/12})),34,followed,menuFrame);

test('34 · 快速确认需要相邻强匹配和后续选段，只有选段、掠过或最终改选不能通过',()=>{
 assert.equal(dense(['ordinary','card','card','payment']).count,2);
 assert.equal(dense(['card','card','card'],false),null);
 assert.equal(dense(['weak','weak']),null);
 assert.equal(dense(['card','payment','payment','card']),null);
 assert.equal(dense(['card','payment','choose','choose']),null);
 assert.equal(dense(['choose','choose','choose']),null);
 assert.equal(dense(['card','card','card','card','ordinary','payment']),null);
 assert.equal(dense(['ordinary','card','card','card','card','payment'],false).count,4);
});

// Original recording timing only. No song media or account history is needed.
const windows=[[73.25,198.75],[295.75,430.75],[499.25,628.52],[631.75,728.25]];
function trace({picked=true,choose=3,showMenu=true,outcome='pass',stopAtExit=true}={}){
 const tracker=course.createTracker({menuFrame,playing:g=>g==='play',
  classFrame:g=>g==='choose',exitFrame:g=>g==='exit',
  result:g=>({kind:g==='pass'||g==='fail'?g:'',side:'1P'})});
 for(let t=0.25;t<775;t+=.5){
  let event='blank';
  if(showMenu&&t>=52&&t<57)event=picked&&t>=56?'card':'ordinary';
  if(t>=57&&t<59)event='payment';
  if(t>=61&&t<61+choose*.5)event='choose';
  if(t>=66&&t<70)event='pass'; // A previous result on the class selection screen.
  if(windows.some(([a,b])=>t>=a&&t<b-2))event='play';
  if(t>=734&&t<744.5)event=outcome;
  if(stopAtExit&&t>=749&&t<752.5)event='exit';
  if(t>=758&&t<760)event='ordinary';
  tracker.push(event,t);
 }
 return tracker.finish(775);
}
test('34 · 四首间有长暂停和快速切换，忽略选段页的历史合格，保留本局结束页',()=>{
 const {courses,menus}=trace();
 assert.equal(courses.length,1);
 const [c]=courses;
 assert.equal(c.followedByClass,true);
 assert.equal(c.pass,true);
 assert.equal(c.games,4);
 assert.equal(c.selectedAt,56.25);
 assert.equal(c.first,734.25);
 assert.equal(c.exitAt,752.25);
 assert.ok(c.end<758);
 const after={gameStart:770,first:880,at:881,version:34};
 const games=[...windows.map(([gameStart,first])=>({gameStart,first,at:first})),after];
 for(const all of [true,false]){
  const merged=combine([],games,menus,courses,all);
  assert.equal(merged.length,2);
  assert.equal(merged[0],c);
  assert.equal(merged[1].gameStart,770);
 }
 const tail=trace({stopAtExit:false}).courses[0];
 assert.equal(tail.exitAt,undefined);
 assert.ok(tail.end<746);
 for(const outcome of ['blank','fail'])assert.equal(trace({outcome}).courses[0].pass,false);
});

test('34 · 粗扫错过快速确认时可发起精查，缺模式页或选段只闪一帧不触发',()=>{
 const proposed=trace({picked:false,choose:2}).courses;
 assert.equal(proposed.length,1);
 assert.equal(proposed[0].followedByClass,true);
 assert.equal(dense(['ordinary','ordinary','choose','choose']),null);
 assert.equal(trace({showMenu:false}).courses.length,0);
 assert.equal(trace({picked:false,choose:1}).courses.length,0);
 assert.equal(trace({picked:true,choose:0}).courses[0].pass,true);
 assert.notEqual(course.VERSION,'course-4');
});

test('34 · 卡面、选段页特征完整且互不替代',()=>{
 const main=require('../mode-select.json').find(m=>m.version===34);
 for(const field of ['card','crest','courseHeader']){
  const {rect:[x,y,w,h,p,q],list}=main[field];
  assert.ok(x>2&&y>2&&x+w<638&&y+h<358&&list.length);
  for(const s of list)assert.equal(Buffer.from(s,'base64').length,p*q);
 }
 for(const v of [0,128,255]){
  assert.equal(identify(Buffer.alloc(640*360,v)),null);
  assert.equal(classSelect34(Buffer.alloc(640*360,v)),false);
 }
 assert.equal(classSelect34(null),false);
});

// Optional offline comparison set. Ordinary CI never downloads any images.
const folder=path.resolve(__dirname,'../.verify/dan34-b4');
const local=name=>path.join(folder,name+'.gray');
if(['jp','payment','class','standard','03_dani','game_start08'].every(n=>fs.existsSync(local(n)))){
 test('34 · 实录英文卡、组合日文卡、遮挡与日文邻卡对照，含平移和淡出',()=>{
  for(const name of ['jp','payment','class','standard','03_dani','game_start08']){
   const original=fs.readFileSync(local(name));
   assert.equal(original.length,640*360);
   const cropped=Buffer.alloc(original.length);
   for(let k=0;k<cropped.length-1923;k++)cropped[k]=Math.round(original[k+1923]*.40);
   assert.equal(classSelect34(cropped),name==='03_dani',name+' dim cropped heading');
   for(const value of [1,.6])for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++){
    const g=Buffer.alloc(original.length),delta=x+y*640;
    for(let k=Math.max(0,delta);k<Math.min(g.length,g.length+delta);k++)
     g[k]=Math.round(original[k-delta]*value);
    const id=identify(g),reason=[name,x,y,value].join('/');
    assert.equal(!!id?.selected,['jp','payment','class'].includes(name),reason);
    assert.equal(classSelect34(g),name==='03_dani',reason);
   }
  }
 });
}
