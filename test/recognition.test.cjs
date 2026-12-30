'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),{execFileSync}=require('node:child_process');
const {matchSong,readLabels,clearName,kinds}=require('../recognition.cjs');
const refs=require('../clear-types.json');
const {encodePlan,selectEncoder}=require('../export.cjs');
const db=require('../songs.json');

test('R2 · 原始曲名、全角符号和别名在同一谱面与物量内匹配',()=>{
 for(const title of ['≡+≡','＝＋＝','=+=','3+3','３ ＋ ３']){
  const r=matchSong({title,chart:'SPA',notes:1520},db);
  assert.equal(r.song?.title,'≡+≡',title);
 }
 for(const title of ['','?','???','  ','=','==','...'])
  assert.equal(matchSong({title,chart:'SPA',notes:1520},db).song,undefined);
 assert.equal(matchSong({title:'≡+≡',chart:'SPA'},db).song,undefined);
});
test('R2 · 日文、拉丁字母与数字误读可由曲师和物量纠正',()=>{
 const pairs=[
  ['と る ろ ぱぴ か る 信楽 部','HALFBY',1154,'とろぴかる倶楽部'],
  ['BIRRET—VIN—D','PHQUASE',1589,'追想快晴テーマパーク'],
  ['0F 袖','Zektbach',1438,'蛇神'],
  ['ご 〇 XX','COR!S',1370,'20XX'],
  ['ZeENITH','Ashrount vs polysha',1531,'ZEИITH'],
  ['yamabiko (SINOBUZ Edition)','か め り あ',1345,'yamabiko (SINOBUZ Edition)']
 ];
 for(const [title,artist,notes,expected] of pairs){
  const m=matchSong({title,artist,notes,chart:'SPA'},db);
  assert.equal(m.song?.title,expected);
  assert.equal(m.song?.notes,notes);
 }
 assert.equal(matchSong({title:'BIRRET—VIN—D',notes:1589,chart:'SPA'},db).song,undefined);
 const faded=matchSong({title:'芋麻なる!音戯探倫ひびなビタJp',notes:1204,chart:'SPA'},db);
 assert.equal(faded.song,undefined);
 assert.equal(faded.hint.title,'華麗なる！音戯探偵ひなビタ♫');
});
function correlation(a,b){
 const mean=v=>v.reduce((s,t)=>s+t,0)/v.length;
 const ma=mean(a),mb=mean(b);
 let x=0,y=0,z=0;
 for(let i=0;i<a.length;i++){x+=(a[i]-ma)**2;y+=(b[i]-mb)**2;z+=(a[i]-ma)*(b[i]-mb)}
 return z/(Math.sqrt(x*y)||Infinity);
}
function sample(prev,lamp,mark){
 const im={width:1920,height:1080,data:Buffer.alloc(1920*1080*4)};
 function place(type,name,x,y,w){
  if(!name)return;
  const pixels=Buffer.from(refs[type].find(([k])=>k===name)[1],'base64');
  for(let i=0;i<pixels.length;i++)for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
   const p=4*((y+dy+2*Math.floor(i/(w/2)))*im.width+x+dx+(2*i)%w);
   im.data[p]=im.data[p+1]=im.data[p+2]=Math.min(255,12+Math.round(.73*pixels[i]));
  }
 }
 place('lamp',prev,202,414,150);place('lamp',lamp,364,414,150);
 place('record',mark,514,414,48);place('mode','SP',928,1038,64);place('chart','A',702,1034,162);
 return readLabels(im,correlation);
}
test('R1 · CLEAR TYPE 两列分别判读，允许相同标签出现在左右两列',()=>{
 for(const [left,right,fresh] of [['NO PLAY','H-CLEAR',true],['FAILED','H-CLEAR',true],
  ['A-CLEAR','E-CLEAR',true],['E-CLEAR','H-CLEAR',true],['CLEAR','EXH-CLEAR',true],
  ['H-CLEAR','H-CLEAR',false],['H-CLEAR','EXH-CLEAR',true],['EXH-CLEAR','H-CLEAR',false]]){
  const r=sample(left,right,fresh?'new':'old');
  assert.deepEqual([r.prevKind,r.lampKind,r.prev,r.lamp,r.stamp,r.chart],[left,right,kinds[left],kinds[right],fresh,'SPA']);
 }
 const blank=sample('',null,null);
 assert.deepEqual([blank.lamp,blank.prev,blank.stamp],[-1,-1,false]);
});
test('R1 · 闪灯与全连的补充文字判定只接受明确标签',()=>{
 for(const [raw,n] of [['EXH-CLEAR',2],['EX HARD CLEAR',2],['H-CLEAR',1],['FULL COMBO',3],['F-COMBO',3],['NO PLAY',0],['FAILED',0]])
  assert.equal(kinds[clearName(raw)],n);
 for(const s of ['','H','H-C','COMBO','EX','HCLEARFAILED','CLEAR EX SCORE','NEW RECORD'])assert.equal(clearName(s),'');
});
test('导出 · 优先可用硬件，缺少 NVENC 时改用 libx264 并保留静音和文件名',async()=>{
 const calls=[];
 const fallback=await selectEncoder(async args=>{
  const codec=args[args.indexOf('-c:v')+1];calls.push(codec);
  if(codec==='h264_nvenc')throw new Error('unavailable');
 });
 assert.deepEqual(calls,['h264_nvenc','libx264']);assert.equal(fallback,'libx264');
 assert.equal(await selectEncoder(async()=>{}),'h264_nvenc');
 await assert.rejects(selectEncoder(async()=>{throw new Error()}),/CPU/);
 const row={start:0,end:1,at:.6,edit:{blackEnd:15,startFrame:0},title:'曲名',chart:'SPL',lamp:2};
 const {args}=encodePlan(row,'src','tmp',true,fallback);
 assert.ok(args.includes('libx264'));assert.ok(!args.includes('h264_nvenc'));
 assert.ok(args.includes('title=【IIDX34】曲名 SPL EXC'));assert.ok(args.some(a=>a.includes('afade=t=in')));
});
const ff=path.resolve(__dirname,'../ffmpeg.exe');
test('导出 · CPU 路径实际编码并解码短片',{skip:!fs.existsSync(ff)},t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'IIDX-CPU-'));
 const src=path.join(dir,'本地 样例.mp4'),out=path.join(dir,'演示.mp4');
 t.after(()=>{for(const f of [src,out])if(fs.existsSync(f))fs.unlinkSync(f);fs.rmdirSync(dir)});
 const run=args=>execFileSync(ff,args,{windowsHide:true});
 run(['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=640x360:r=30:d=1','-c:v','libx264',src]);
 const plan=encodePlan({start:0,end:.8,at:.5,title:'测试',chart:'SPA',lamp:1},src,out,false,'libx264');
 run(plan.args);assert.ok(fs.statSync(out).size>1024);
 const frame=run(['-nostdin','-v','error','-i',out,'-frames:v','1','-f','rawvideo','-pix_fmt','gray','-']);
 assert.equal(frame.length,640*360);
});
