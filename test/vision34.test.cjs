'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {PNG}=require('pngjs');
const {mergeFrames,verifyScore}=require('../result-reader.cjs');
const {kinds,clearName,chartName}=require('../recognition.cjs');
const {evaluate,settings}=require('../player.cjs');
const {findBlack,findTransition,reference}=require('../boundaries.cjs');
const {sceneFallback,normalize}=require('../vision.cjs');
const profile=require('../profile.json');
const local=path.resolve(__dirname,'../../需求文档/识别样本');
const ff=path.resolve(__dirname,'../ffmpeg.exe');
const scores=[
 ['DP-A-Flashes','Flashes','DPA',12,2090,1,1,'AA','A',3426,2977,32,70],
 ['DP-AA-One-More-Lovely','One More Lovely','DPA',12,1557,1,2,'AA','AA',2678,2575,23,21],
 ['DP-AAA-Raitei-no-Gotoshi','雷霆の如し','DPA',11,1488,2,2,'AA','AAA',2469,2729,9,8],
 ['SP-2P-A-Do-it-Do-it','Do it!! Do it!!','SPL',12,1317,-4,1,'A','A',1894,1961,61,33],
 ['SP-2P-AA-True-Blue','True Blue','SPA',12,1898,1,3,'B','AA',2493,3068,49,4],
 ['SP-2P-AAA-Double-Dribble','Double Dribble','SPA',12,1683,2,2,'AA','AAA',2949,2998,14,8]
];
const basename=name=>path.join(local,'IIDX34-'+name+'.png');
const player=file=>file.startsWith('DP')?settings({mode:'DP'}):settings({side:'2P'});
const fields=['title','chart','level','notes','prev','lamp','prevDj','dj','prevScore','score','prevBp','bp'];
const frame={
 key:'sample-SPA',title:'sample',chart:'SPA',side:'1P',level:11,notes:1000,
 lamp:2,prev:2,lampKind:'EXH-CLEAR',prevKind:'EXH-CLEAR',score:1801,prevScore:1800,
 dj:'AAA',prevDj:'AAA',scoreStamp:true,stamp:false,bp:4,prevBp:5
};
test('34 · bundled templates contain only isolated fonts and non-personal chart features',()=>{
 assert.deepEqual(Object.keys(profile).sort(),['charts','digits','format']);
 assert.equal(profile.format,'iidx34-glyphs-v2');
 assert.deepEqual(Object.keys(profile.digits).sort(),['large','small']);
 for(const [k,n] of [['small',132],['large',270]]){
  const bank=profile.digits[k];assert.equal(bank.length,10);
  for(const glyph of bank){
   assert.equal(glyph.length,n);
   assert.ok(glyph.every(Number.isFinite));
   assert.ok(Math.abs(glyph.reduce((s,x)=>s+x*x,0)-1)<1e-5);
  }
 }
 const catalog=new Set(require('../songs.json').map(r=>r.key));
 const keys=profile.charts.map(r=>r.key);
 assert.deepEqual(keys,[...new Set(keys)].sort());
 for(const r of profile.charts){
  assert.deepEqual(Object.keys(r).sort(),['f','key']);
  assert.ok(catalog.has(r.key));
  assert.deepEqual(Object.keys(r.f).sort(),['chart','notes','title']);
  for(const [k,n] of [['chart',1501],['notes',2100],['title',1710]]){
   assert.equal(r.f[k].length,n);
   assert.ok(r.f[k].every(v=>Number.isInteger(v)&&v>=0&&v<=255));
  }
 }
 const labels=require('../clear-types.json');
 assert.deepEqual(Object.keys(labels).sort(),['chart','lamp','mode','record']);
 for(const [k,n,allowed] of [['lamp',975,Object.keys(kinds)],['chart',1053,['B','N','H','A','L']],
  ['record',312,['new','old']],['mode',384,['SP','DP']]]){
  for(const pair of labels[k]){
   assert.equal(pair.length,2);
   assert.ok(allowed.includes(pair[0]));
   assert.equal(Buffer.from(pair[1],'base64').length,n);
  }
 }
 const {extra}=require('../recognition.cjs');
 assert.deepEqual(Object.fromEntries(Object.entries(extra).map(([k,b])=>[k,b.length])),
  {clear:888,miss:864,notes:552,mode:384,combo:975,timer:576,stage:460,scanClear:500,scanMiss:500});
 const areas=require('../areas.json');
 for(const k of ['score','bp','dj'])assert.equal(areas[k]?.sample?.length||0,0);
});
test('34 · six clear labels are distinct, including full words and aliases',()=>{
 const names=['A-CLEAR','E-CLEAR','CLEAR','HARD CLEAR','EX HARD CLEAR','F-COMBO'];
 assert.deepEqual(names.map(s=>kinds[clearName(s)]),[-4,-3,-2,1,2,3]);
 for(const [s,d] of [['NORMAL 4','N'],['HYPER','H'],['BEGINNER 1','B'],['ANOTHER12','A'],['LEGGENDARIA','L'],['UNKNOWN',''],['NORMAL CLEAR','']])
  assert.equal(chartName(s),d);
});
test('34 · score and lamp evidence are taken from their own rows only',()=>{
 const p=settings({record:true,upgrade:true});
 const judge=rows=>evaluate(mergeFrames(rows),p,{}, {}, true).changes;
 assert.equal(mergeFrames([frame]).sure,false);
 assert.deepEqual(judge([frame,frame]),['升分']);
 const equal={...frame,prevScore:1801,scoreStamp:false};
 assert.deepEqual(judge([equal,equal]),[]);
 const noPrev={...equal,prevScore:null,prev:-1,prevKind:'UNKNOWN'};
 assert.deepEqual(judge([noPrev,noPrev]),[]);
 assert.deepEqual(judge([noPrev,{...noPrev,scoreStamp:true}]),[]);
 const stamped={...noPrev,scoreStamp:true};
 assert.deepEqual(judge([stamped,stamped]),['升分']);
 const up={...frame,prev:1,prevKind:'H-CLEAR',stamp:true};
 assert.deepEqual(judge([up,up]),['升灯','升分']);
 assert.deepEqual(judge([up,{...up,score:1799}]),['升灯']);
 assert.deepEqual(judge([up,{...up,prev:2,prevKind:'EXH-CLEAR'}]),['升分']);
 assert.equal(mergeFrames([frame,{...frame,side:'2P'}]).conflict,true);
 assert.equal(mergeFrames([frame,{...frame,key:'another'}]).sure,false);
 assert.equal(mergeFrames([frame,{...frame,dj:'AA'}]).dj,'');
 assert.deepEqual(judge([frame,{...frame,lamp:1,lampKind:'H-CLEAR'}]),[]);
});
test('34 · a score cannot supply a missing grade or mask an impossible reading',()=>{
 assert.equal(verifyScore({...frame,dj:''}).dj,'');
 for(const value of [9999,1400]){
  const checked=verifyScore({...frame,score:value});
  assert.equal(checked.score,null);assert.equal(checked.scoreStamp,false);
 }
 assert.equal(verifyScore({...frame,prevScore:0,prevDj:'F'}).prevScore,0);
});
test('34 · fixed letters in the gameplay HUD are searched at multiple positions',()=>{
 const cfg=require('../areas.json'),{extra}=require('../recognition.cjs');
 for(const [center,player] of [[160,settings({side:'2P'})],[320,settings({mode:'DP'})]]){
  const data=Buffer.alloc(640*360);
  const place=(feature,x,y,w)=>{
   for(let i=0;i<feature.length;i++)data[(y+Math.floor(i/w))*640+x+i%w]=feature[i];
  };
  place(extra.timer,center-44,46,48);
  assert.equal(sceneFallback(data,player,cfg,()=>false)[0],'');
  place(extra.stage,center-2,1,46);
  assert.equal(sceneFallback(data,player,cfg,()=>false)[0],'game');
  assert.equal(sceneFallback(data,player,cfg,()=>true)[0],'');
 }
});
test('34 · a persistent hand camera cannot replace the loading screen or transition',()=>{
 const blank=Buffer.alloc(160*90),menu=Buffer.alloc(160*90,28),ref=reference();
 const lowerRight=src=>{
  const frame=Buffer.from(src);
  for(let y=60;y<90;y++)frame.fill(180,y*160+98,(y+1)*160);
  return frame;
 };
 const black=Array(28).fill(lowerRight(blank));
 assert.equal(findBlack({frames:black,offset:0},26),undefined);
 assert.equal(findBlack({frames:Array(30).fill(lowerRight(menu)),offset:0},28),undefined);
 assert.deepEqual(findBlack({frames:[menu,...black,menu],offset:0},29),{start:1,exit:29,complete:true,mask:'right'});
 assert.equal(findTransition({frames:black,offset:0},2),undefined);
 const leave=findTransition({frames:Array(7).fill(lowerRight(ref)),offset:0},2);
 assert.equal(leave.mask,'right');assert.equal(leave.error,0);
});

// The local video stills and test data must never be included in an EXE.
// Load the actual scanner and offline OCR in an isolated app-data directory.
function integrated(t){
 const cwd=process.cwd(),prior={...process.env};
 const base=path.resolve(__dirname,'obs/cases');
 fs.mkdirSync(base,{recursive:true});
 const dir=fs.mkdtempSync(path.join(base,'vision34-')),id=path.basename(dir);
 process.env.IIDX_TEST='obs';process.env.IIDX_OBS_CASE=id;
 process.env.IIDX_DRY_RUN='1';process.env.IIDX_NO_UPLOAD='1';
 const a=require('../assistant.cjs');
 assert.equal(process.cwd(),dir);
 t.after(async()=>{
  await a.close();
  process.chdir(cwd);
  for(const k of ['IIDX_TEST','IIDX_OBS_CASE','IIDX_DRY_RUN','IIDX_NO_UPLOAD']){
   if(prior[k]==null)delete process.env[k];else process.env[k]=prior[k];
  }
  if(path.dirname(fs.realpathSync(dir))===fs.realpathSync(base)&&path.basename(dir)===id)
   fs.rmSync(dir,{recursive:true,force:true});
 });
 return a;
}
const original=['r1035','r1190','r131','r1340','r1547','r1698','r1843.5','r300','r81','r879'];
const file1P=name=>path.resolve(process.env.IIDX_TEST_FIXTURES||__dirname,name+'.png');
const rightAvailable=scores.every(([s])=>fs.existsSync(basename(s)))&&fs.existsSync(ff);
const leftAvailable=original.every(s=>fs.existsSync(file1P(s)));
test('34 · scene tracking and local 1P / 2P / DP result image regression',async t=>{
 const a=integrated(t);
 await t.test('use only the final retry and retain long songs through a short HUD dropout',()=>{
  function track(spans){
   const hits=[],tick=a.tracker(r=>hits.push(r));
   for(const [start,last] of spans)
    for(let at=start;at<=last;at+=.5)tick(at,'game');
   const end=spans.at(-1)[1];
   for(let i=0;i<4;i++)tick(end+3+i*.5,'result');
   tick(end+10,'eof');
   assert.equal(hits.length,1);
   assert.equal(hits[0].validRun,true);
   return hits[0].gameStart;
  }
  assert.equal(track([[3648.75,3756.25],[3759.75,3876.75],[3880.25,3997.75]]),3880.25);
  assert.equal(track([[10,120],[122,338]]),10);
  const hits=[],tick=a.tracker(r=>hits.push(r));
  for(let i=0;i<4;i++){
   const start=10+i*65;
   for(let at=start;at<=start+50;at+=.5)if(at<start+25||at>=start+28)tick(at,'stage');
  }
  tick(258,'pass');tick(259,'pass');tick(269,'eof');
  assert.equal(hits.length,1);
  assert.equal(hits[0].pass,true);
  assert.equal(hits[0].gameStart,10);
  assert.equal(hits[0].validRun,true);
 });
 await t.test('six real SP 2P and DP frames, both columns and active thresholds',{skip:!rightAvailable},async()=>{
  for(const [name,...expected] of scores){
   const file=basename(name),p=player(name);
   const im=PNG.sync.read(fs.readFileSync(file));
   const scan=execFileSync(ff,['-v','error','-i',file,'-vf','scale=640:360:flags=bilinear,format=gray','-frames:v','1','-f','rawvideo','-'],{windowsHide:true});
   assert.equal(a.scene(scan,p)[0],'result',name);
   const r=await a.readResult(im,p);
   assert.deepEqual(fields.map(k=>r[k]),expected,name);
   assert.equal(r.side,p.mode==='SP'?'2P':'1P');
   assert.equal(r.stamp,r.lamp>r.prev,name+' CLEAR TYPE');
   assert.equal(r.scoreStamp,r.score>r.prevScore,name+' SCORE');
   assert.equal(kinds[r.lampKind],r.lamp);
   assert.equal(kinds[r.prevKind],r.prev);
   const row=mergeFrames([r,r]);
   assert.equal(evaluate(row,p).reason==='',r.lamp>r.prev||r.score>r.prevScore);
   assert.equal(evaluate(row,p,{}, {},true).reason==='',r.lamp>r.prev);
   assert.equal(evaluate(row,{...p,upgrade:false,record:true},{},{},true).reason==='',r.dj==='AAA'&&r.score>r.prevScore);
   assert.ok(evaluate(row,settings()).reason);
  }
 });
 await t.test('ten original 1P frames, including blue, green and no previous play',{skip:!leftAvailable},async()=>{
  const found=new Set(),labels=new Set();
  for(const s of original){
   const r=await a.readResult(PNG.sync.read(fs.readFileSync(file1P(s))),settings());
   assert.equal(r.side,'1P');assert.ok(r.chart.startsWith('SP'));
   assert.ok(r.key&&r.title&&r.notes>0&&r.method==='profile');
   assert.ok(Number.isInteger(r.score)&&r.score>0&&r.score<=2*r.notes);
   assert.ok(Number.isInteger(r.prevScore)&&r.prevScore>=0&&r.prevScore<=2*r.notes);
   assert.ok(Number.isInteger(r.bp)&&r.bp>=0);
   assert.equal(kinds[r.prevKind],r.prev);assert.equal(kinds[r.lampKind],r.lamp);
   found.add(r.key);labels.add(r.lampKind);labels.add(r.prevKind);
   if(r.prev===0)assert.equal(r.prevKind,'NO PLAY');
  }
  assert.equal(found.size,original.length);
  for(const k of ['NO PLAY','CLEAR','E-CLEAR','H-CLEAR'])assert.ok(labels.has(k));
 });
 await t.test('two visible panels stay independent when the selected SP side changes',{skip:!(leftAvailable&&rightAvailable)},()=>{
  const left=PNG.sync.read(fs.readFileSync(file1P('r1035')));
  const both=normalize(PNG.sync.read(fs.readFileSync(basename('SP-2P-AA-True-Blue'))));
  for(let y=350;y<680;y++){
   const start=4*1920*y;left.data.copy(both.data,start,start,start+4*580);
  }
  const a1=a.extractResult(both,settings()),a2=a.extractResult(both,settings({side:'2P'}));
  const expected=a.extractResult(left,settings());
  for(const key of ['side','prevKind','lampKind','score','bp'])assert.equal(a1[key],expected[key]);
  assert.deepEqual([a2.side,a2.prevKind,a2.lampKind,a2.score,a2.bp],['2P','H-CLEAR','FULL COMBO',3068,4]);
 });
});
