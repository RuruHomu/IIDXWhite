'use strict';
// Local acceptance only. Inputs are labelled stills and the operator's 43rd
// reference recording. There is no soundtrack, source metadata or account data.
if(process.env.IIDX_QA14_COURSE!=='1')return;
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),zlib=require('node:zlib');
const {once}=require('node:events');
const root=path.resolve(__dirname,'..'),qa=path.join(root,'.verify','qa14b4');
const source=path.resolve(process.env.IIDX_QA14_SOURCE||root),appPart=name=>require(path.join(source,name));
const ff=path.join(root,'ffmpeg.exe'),N=640*360;
const image=(section,name)=>{
 const buf=fs.readFileSync(path.join(root,'.verify',section,name+'.gray'));
 assert.equal(buf.length,N);
 return buf;
};
const menu=name=>image('dan34-b4',name),verdict=name=>image('goukaku35',name);
const cases=['fast','fail','missing','blink','history','noexit','switch','side','scroll','english','two'];
const length=157;

function sourceFrames(){
 const cached=path.join(qa,'cache','43.zst');
 let raw;
 if(fs.existsSync(cached))raw=zlib.zstdDecompressSync(fs.readFileSync(cached),{maxOutputLength:300e6});
 else{
  const folder=process.env.IIDX_QA14_MEDIA;
  assert.ok(folder,'Set IIDX_QA14_MEDIA to the private 22–34 recording directory');
  const name=fs.readdirSync(folder).find(n=>/^43\.34.*\.mp4$/i.test(n));
  assert.ok(name);
  raw=cp.execFileSync(ff,['-nostdin','-v','error','-threads','3','-i',path.join(folder,name),'-an',
   '-filter_threads','1','-vf','fps=2,scale=640:360:flags=bilinear,format=gray','-f','rawvideo','pipe:1'],
   {windowsHide:true,maxBuffer:300e6});
 }
 assert.equal(raw.length,950*N);
 return t=>raw.subarray(Math.floor(t*2)*N,(Math.floor(t*2)+1)*N);
}

async function makeVideo(file){
 const frame=sourceFrames(),black=Buffer.alloc(N),jp=menu('jp'),ordinary=menu('standard'),en=menu('class');
 const side=menu('game_start08'),payment=menu('payment'),selection=menu('03_dani');
 const pass=verdict('34a'),fail=verdict('31f'),scroll=verdict('23f');
 // The fast case is visible at 3.333 and 3.417 s, between .25 and .75.
 // No 2 Hz sample shows the chosen card. CLASS SELECT prompts the dense check.
 function picture(kind,n){
  const t=n/12;
  if(t<1)return black;
  if(t<3)return ordinary;
  if(t<5){
   if(kind==='fast')return n<40?ordinary:n<42?jp:black;
   if(kind==='side')return side;
   if(kind==='switch'&&t>=4.5)return ordinary;
   return kind==='english'?en:jp;
  }
  if(kind!=='side'&&kind!=='switch'){
   if(t<6.5&&kind!=='english'&&kind!=='fast')return payment;
   if(t>=7&&t<10)return selection;
   if(t>=10&&t<12&&kind==='history')return pass;
  }
  if(t<13)return black;
  const play=Math.floor((t-13)/31),offset=(t-13)%31;
  if(play<4){
   if(offset<24)return frame(279.25+play*28+offset);
   if(offset>=25&&offset<28)return frame(408.25+offset-25);
   return black;
  }
  if(t>=138&&t<144){
   if(kind==='fail')return t<140?pass:fail;
   if(kind==='history'||kind==='missing'||kind==='blink'&&t>=138.5)return black;
   if(kind==='scroll')return scroll;
   return pass;
  }
  if(t>=149&&t<152&&kind!=='noexit')return frame(470.75+t-149);
  return black;
 }
 const proc=cp.spawn(ff,['-nostdin','-v','error','-n','-f','rawvideo','-pix_fmt','gray','-s','640x360',
  '-r','12','-i','pipe:0','-an','-c:v','libx264','-crf','14','-g','24','-preset','veryfast','-threads','2',
  '-pix_fmt','yuv420p',file],{windowsHide:true,stdio:['pipe','ignore','inherit']});
 const done=once(proc,'close');
 for(const kind of cases)for(let n=0;n<length*12;n++){
  const f=picture(kind,n);
  if(!proc.stdin.write(f))await once(proc.stdin,'drain');
 }
 proc.stdin.end();
 assert.equal((await done)[0],0);
}

test('34 代段位 · 快速确认、失败、缺失、历史、路过与多局的实际导出和重扫',async t=>{
 fs.mkdirSync(qa,{recursive:true});
 const dir=fs.mkdtempSync(path.join(qa,'course-')),file=path.join(dir,'combined.mp4');
 const cwd=process.cwd();
 t.after(()=>{
  process.chdir(cwd);
  assert.equal(path.dirname(fs.realpathSync(dir)),fs.realpathSync(qa));
  assert.match(path.basename(dir),/^course-[\w-]+$/);
  fs.rmSync(dir,{recursive:true,force:false,maxRetries:3});
 });
 const matrix=path.join(qa,'matrix.mp4');
 if(process.env.IIDX_QA14_REUSE_MATRIX==='1')fs.copyFileSync(matrix,file,fs.constants.COPYFILE_EXCL);
 else await makeVideo(file);
 if(process.env.IIDX_QA14_KEEP_MATRIX==='1')fs.copyFileSync(file,matrix,fs.constants.COPYFILE_EXCL);
 Object.assign(process.env,{IIDX_TEST:'',IIDX_DATA:dir,IIDX_DESKTOP:'1',IIDX_NO_UPLOAD:'1',IIDX_HEADLESS:'1'});
 const app=appPart('assistant.cjs');
 try{
  assert.equal(app.view().noUpload,true);
  await app.act({op:'savePlayer',player:{...app.view().player,capture:'all'}});
  assert.equal('capture' in app.view().player,false);
  const report=await app.scan(file,'2026-12-30');
  const rows=app.state.rows;
  const counts=cases.map((kind,i)=>{
   const local=rows.filter(r=>Math.floor(r.at/length)===i);
   const dan=local.filter(r=>r.dan),singles=local.filter(r=>!r.dan);
   return {kind,courses:dan.length,songs:singles.length,outputs:local.filter(r=>r.out).length,
    games:dan[0]?.edit?.games,start:dan[0]?.start-i*length,end:dan[0]?.end-i*length,
    result:dan[0]?.error||'',name:dan[0]?.out&&path.basename(dan[0].out)};
  });
  if(process.env.IIDX_QA14_REPORT==='1')fs.writeFileSync(path.join(qa,'cases.json'),JSON.stringify(counts,null,2));
  for(const c of counts){
   const args=JSON.stringify(c);
   if(['switch','side'].includes(c.kind)){
    assert.equal(c.courses,0,args);assert.equal(c.songs,4,args);
    continue;
   }
   assert.equal(c.courses,1,args);
   assert.equal(c.songs,0,args);
   const positive=['fast','noexit','english','two'].includes(c.kind);
   assert.equal(c.outputs,positive?1:0,args);
   if(!positive){assert.ok(c.result,args);continue}
   assert.equal(c.games,4,args);
   // The mode card (3-5s) confirms this is a course. Its selection page
   // begins at 7s. These two independent fixtures deliberately show a
   // different prior selection (七级) and final pass report (皆传).
   assert.ok(c.start>=7&&c.start<=7.15,args);
   assert.match(c.name,/^【IIDX34】SP皆传通过(?: \(\d+\))?\.mp4$/u,args);
   assert.ok(Math.abs(c.end-(c.kind==='noexit'?144:152))<.2,args);
  }
  assert.equal(report.outputs.length,4);
  assert.equal(new Set(report.outputs.map(r=>r.out)).size,4);
  assert.equal((await app.scan(file,'2026-12-30')).outputs.length,0);
  assert.deepEqual(app.state.history,{});
  assert.deepEqual(app.state.pending,[]);
 }finally{await app.close()}
});
