'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {meta,newExports}=require('../bili.cjs');
const {clipTitle}=require('../export.cjs');
const {readRank,rankFrom}=require('../inf-class.cjs');
const {glyphs}=require('../inf-class.json');

test('INF · 同一首旧曲的文件名、简介、合集取自游玩平台与实际等级，段位走默认合集',()=>{
 const aa=require('../songs.json').find(s=>s.title==='AA'&&s.chart==='SPA'&&s.platforms.includes('INF'));
 assert.ok(aa&&aa.version!=='INF');
 const song={...aa,id:'s1',out:'1.mp4',lamp:2,dj:'AA',gameVersion:'INF',score:3038,bp:11,date:'2027-01-01'};
 const dan={...song,id:'d',out:'2.mp4',dan:'SP十段',pass:true};
 const policy={join:true,groupMode:'level',group:'其他挑战',groupRules:[{level:12,group:'LV12'},{level:11,group:'11级歌'}]};
 const m=meta(song,policy),d=meta(dan,policy);
 assert.equal(clipTitle(song),'【IIDX INFINITAS】AA SPA EXC');
 assert.equal(m.title,clipTitle(song));assert.equal(m.group,'LV12');
 assert.equal(meta({...song,level:11},policy).group,'11级歌');
 assert.match(m.desc,/INFINITAS[\s\S]*SPA 12 级[\s\S]*3038/);
 assert.equal(m.autoPublish,false);
 assert.equal(d.title,'【IIDX INFINITAS】SP十段通过');
 assert.match(d.desc,/INFINITAS[\s\S]*SP十段 合格/);
 assert.doesNotMatch(d.desc,/AA|3038/);
 assert.equal(d.group,'其他挑战');
 assert.equal(meta({...dan,dan:'DP皆伝'}).title,'【IIDX INFINITAS】DP皆传通过');
 assert.equal(meta({...dan,dan:'SP段位认定'}).title,'【IIDX INFINITAS】SP段位认定 合格');
 for(const v of [22,31,34]){
  assert.equal(clipTitle({...song,gameVersion:v}),'【IIDX'+v+'】AA SPA EXC');
  assert.doesNotMatch(meta({...song,gameVersion:v}).desc,/INFINITAS/);
 }
 const rows=[song,dan,{...song,id:'manual',manualExport:true},{...song,id:'previous'},{...dan,id:'done',uploaded:true}];
 assert.deepEqual(newExports(rows,new Set(['previous'])).map(r=>r.id),['s1','d']);
});

test('INF · 结算页长时间未退出，只省去中间的等待，保留首尾与同一音轨',()=>{
 const {holdWindow}=require('../inf-reader.cjs'),{encodePlan}=require('../export.cjs');
 const h={at:113,first:110,resultLast:553.5};
 const omit=holdWindow(h,554*60-1);
 assert.deepEqual(omit,[116,550]);
 const row={gameVersion:'INF',title:'sample',chart:'SPH',lamp:1,at:h.at,start:6,end:554,edit:{omit},audioIndex:1};
 const plan=encodePlan(row,'source.mp4','test.mp4');
 assert.equal(plan.duration,114);
 assert.match(plan.args.join(' '),/\[0:a:1\].*\[1:a:1\].*concat=n=2:v=1:a=1/);
 for(const changed of [{resultLast:125},{pageStarts:[120]},{course:true}])
  assert.equal(holdWindow({...h,...changed},554*60-1),undefined);
 assert.equal(holdWindow(h,undefined),undefined);
});

// Isolated glyphs on a featureless field check the parsing and vote policy.
// Whole-screen detection is checked separately against private recordings.
function glyphPage(text,scene='card'){
 const [x0,y0,w,h,step]=scene==='card'?[354,192,85,87,85]:[250,108,66,60,73];
 const g=Buffer.alloc(640*360,scene==='card'?112:175);
 for(const [index,key] of [...text].entries()){
  const b=Buffer.from(glyphs[key],'base64');
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=Math.floor(y*16/h)*16+Math.floor(x*16/w),v=(b[i>>1]>>(4*(i%2)))&15;
   g[(y0+y)*640+x0+step*index+x-Math.round(.2*(y+.5-h/2))]+=Math.round(v*(scene==='card'?9:5));
  }
 }
 return g;
}
test('INF · 级、段、传的字形与名称规范，非法组合不推测',()=>{
 const names=[...'一二三四五六七'].map(n=>n+'級').concat([...'初二三四五六七八九十'].map(n=>n+'段'),'中伝','皆伝');
 for(const n of names)assert.equal(readRank(glyphPage(n),'card'),n.replace('級','级').replace('伝','传'),n);
 for(const n of ['九級','一段','初伝','中段'])assert.equal(readRank(glyphPage(n),'card'),'');
 assert.equal(readRank(Buffer.alloc(8),'report'),'');
});
test('INF · 稳定载入与结算可互证，单帧或互相矛盾时不猜段位',()=>{
 const a={g:glyphPage('十段')},b={g:glyphPage('九段','report')};
 const consensus=(card,report)=>rankFrom({selection:[],card,report});
 assert.equal(consensus([a,a],[]),'十段');
 assert.equal(consensus([],[b,b]),'九段');
 assert.equal(consensus([a],[]),'');
 assert.equal(consensus([a,a],[b,b,b]),'');
 assert.equal(consensus([],[]),'');
});
