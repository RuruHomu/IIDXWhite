
const {refine,checkOutput,frameAt,CUT_VERSION}=require('./boundaries.cjs');
const {nextOutput,encodePlan,selectEncoder,clipTitle,editionPrefix}=require('./export.cjs');
const {inspectSound,listAudio}=require('./audio-check.cjs');
const {snapshotClip,finalizeClip,checkRestoredClip}=require('./clip-identity.cjs');

const charts=['SPB','SPN','SPH','SPA','SPL','DPN','DPH','DPA','DPL'];
const catalog=require('./catalog.cjs');
const players=require('./player.cjs');
const {Retention,retentionMode}=require('./retention.cjs');
const {ObsCredential}=require('./obs-credential.cjs');
const scanReport=require('./scan-report.cjs');
const {checkGameplay}=require('./gameplay-check.cjs');
const {publishFields}=require('./bili-settings.cjs');
const {decide}=players;
function tracker(emit){
 let run=null,course=null,result=null,last=-99;
 function flush(){
  if(!result)return;
  let r=result;result=null;
  if(r.n>=2||(!r.pass&&run&&r.n===1&&r.first-run.last<5)){
   if(r.n<2)r.ok=false;
   r.resultLast=r.end;
   if(!r.pass){
    // Recognition needs a settled result, export needs the real end of the page.
    r.at=Math.max(r.first,Math.min(r.first+3,r.end-.23));
    r.end=Math.min(r.end,r.first+5);
   }
   emit(r);run=null;if(r.pass)course=null;last=r.resultLast;
  }
 }
 return (t,state,confidence=1)=>{
  if(result&&(t-result.end>1.5||state==='game'||state==='stage'))flush();
  if(course&&t-course.last>100)course=null;
  if(state==='game'||state==='stage'){
   if(state==='game')course=null;
   // A quick retry can leave only 3.5 s between plays. Never join their footage.
   if(!run||t-run.last>(state==='game'?2.5:8)||run.kind!==state)run={start:t,kind:state,n:0,last:t};
   run.last=t;run.n++;
   if(state==='stage'){
    if(!course)course={start:t,last:t,count:1};
    else if(t-course.last>8)course.count++;
    course.last=t;
   }
  }
  if(state==='eof')return run;
  if(!['result','pass'].includes(state))return;
  let pass=state==='pass';
  if(!pass&&course)return;
  if(result&&result.pass!==pass)flush();
  if(!result){
   if(t-last<5)return;
   let valid=pass?course&&course.count>=4:run&&run.n>=12&&t-run.last<30&&t-run.start>25&&t-run.start<420;
   let start=pass?course?.start:run?.start;
   result={gameStart:start,start:Math.max(0,(start??t-150)-.55),first:t,at:t,end:t,n:0,pass,validRun:!!valid,ok:!!valid&&start>=4,best:0};
  }
  let r=result;r.end=t;r.n++;
  if((r.n<=5&&confidence>=r.best-.015)||confidence>r.best){r.at=t;r.best=confidence}
 };
}


const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),http=require('node:http'),crypto=require('node:crypto');
const {PNG}=require('pngjs'),ff=path.join(__dirname,'ffmpeg.exe'),probe=require('@ffprobe-installer/ffprobe').path;
const desktop=process.env.IIDX_DESKTOP==='1'?require('./desktop.cjs'):null;
const {meta,DeliveryQueue,phase,labels,newExports,legacyPosting,postingFields}=require('./bili.cjs');
const testMode=process.env.IIDX_TEST;
const obsTest=testMode==='obs';
const testCase=obsTest?process.env.IIDX_OBS_CASE||'':'';
if(testCase&&!/^[a-z0-9_-]{1,32}$/i.test(testCase))throw Error('测试目录名称无效');
const root=testMode?path.join(__dirname,'test',['check','v2','v3','obs'].includes(testMode)?testMode:'',testCase?'cases':'',testCase):desktop?path.resolve(process.env.IIDX_DATA):__dirname;
const noUpload=!!testMode||process.env.IIDX_NO_UPLOAD==='1';
const obsPort=obsTest?44656:4455;
const obsCredential=new ObsCredential(root);
fs.mkdirSync(path.join(root,'clips'),{recursive:true});process.chdir(root);
const {loadPractice,openFolder,clearResults,clearable,Batch,publicationStamp,setManualPublication}=require('./work.cjs');
const read=(f,d)=>{
 if(!fs.existsSync(f))return d;
 const data=fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'').trim();
 return data?JSON.parse(data):d;
};
function save(f,x){fs.writeFileSync(f+'.tmp',JSON.stringify(x));fs.renameSync(f+'.tmp',f)}
if(desktop&&!fs.existsSync('areas.json'))fs.copyFileSync(path.join(__dirname,'areas.json'),'areas.json',fs.constants.COPYFILE_EXCL);
const {state,recovered}=loadPractice(root);
players.initialize(state);
state.retention=retentionMode(state.retention);
let playerWarning='';
try{state.player=players.settings(state.player)}
catch(e){state.player=players.settings();playerWarning='玩家筛选设置损坏，已恢复默认值。请在设置里检查。'}
state.posting??=postingFields(state.rows.some(r=>r.out)?legacyPosting:{});
try{state.publish=publishFields(state.publish)}
catch{state.publish=publishFields();playerWarning+='投稿设置异常，已关闭自动投稿。请检查投稿设置。'}
// Only explicit booleans count. A legacy batch, login or queued clip cannot
// grant permission to send future exports. Local-only sessions leave it intact.
function uploadDefaults(saved){
 return {offline:saved?.offline===true,record:saved?.record===true};
}
// The last good backup may predate an explicit opt-out. Never restore a
// permission to send or publish from a possibly older choice.
state.uploadDefaults=uploadDefaults(recovered||playerWarning?null:state.uploadDefaults);
if(recovered)state.publish.autoPublish=false;
const defaultAreas=()=>read(path.join(__dirname,'areas.json'),{});
const cfgPath=desktop||testMode?'areas.json':'areas.user.json';
const cfg=read(cfgPath,defaultAreas()),persist=()=>save('practice.json',state);
let progress=null,notice=recovered?{type:'info',message:'已从备份恢复练习记录，原文件已保留。自动上传和自动投稿已关闭，请核对后重新开启。'}:null;
if(recovered)persist();
if(playerWarning)notice={type:'error',message:playerWarning};
function saveSection(name,value){
 const before=state[name];state[name]=value;
 try{persist()}catch(e){state[name]=before;throw e}
 return value;
}
const freezeOptions=()=>({retention:retentionMode(state.retention),player:players.settings(state.player),posting:{...state.posting},
 publish:state.publish?structuredClone(state.publish):undefined});

// A personal list can predate the bundled INF update. Merge on load without
// overwriting it or leaking private imports into the development seed.
const catalogFile=desktop||testMode?'songs.json':'songs.user.json';
const seed=read(path.join(__dirname,'songs.json'),[]);
let db=seed,catalogLocked=false,catalogRevision=0,catalogResult=null,catalogRequest;
if(fs.existsSync(catalogFile)&&path.resolve(catalogFile)!==path.join(__dirname,'songs.json')){
 try{
  const saved=read(catalogFile,null);
  db=catalog.merge(saved,seed).rows;
 }catch(e){
  catalogLocked=true;
  notice={type:'error',message:'个人曲库读入失败，暂用内置曲库。请在数据目录检查 '+catalogFile+'，原文件已保留。'};
 }
}
let catalogInfo=catalog.stats(db);
let busy='',logs=[],ocr,scanChild,stop=false,browser;
const log=m=>{logs.push(new Date().toLocaleTimeString()+'  '+m);if(logs.length>60)logs.shift();if(!desktop)console.log(m)};
const retention=new Retention({root,state,log,native:desktop&&!testMode?desktop.call:null,cancelled:()=>stop});
const assert=(b,m)=>{if(!b)throw Error(m)};
const fmt=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex').slice(0,20);
const uid=()=>crypto.randomUUID();
function writableCatalog(){
 assert(!catalogLocked,'个人曲库异常，已保护原文件。请检查数据目录里的 '+catalogFile+' 后重启。');
}
function commitCatalog(result){
 writableCatalog();
 const {rows,stats,added,updated,conflicts,duplicates,sources}=result;
 save(catalogFile,rows);
 db=rows;catalogInfo=stats;catalogRevision++;
 catalogResult={added,updated,conflicts,duplicates,sources};
 return catalogResult;
}
async function update(){
 writableCatalog();
 catalogResult=null;
 const request=catalogRequest=new AbortController();
 try{
  const result=await catalog.update(db,{log,signal:request.signal});
  active();request.signal.throwIfAborted();
  const {added,updated,sources}=commitCatalog(result);
  const message='曲库已同步 · '+sources.filter(s=>s.ok).length+'/'+sources.length+' 个来源可用 · 新增 '+added+' 张，补充 '+updated+' 张';
  notice={type:'info',message};log(message);
 }catch(e){
  if(e.sources)catalogResult={sources:e.sources,error:true};
  throw e;
 }finally{catalogRequest=null}
}
const types=['game','result','stage','pass','lamp0','lamp1','lamp2','lamp3','old0','old1','old2','old3',...charts,'title','artist','notes','dj','score','bp','rank'];
const field=k=>['title','artist','notes','dj','score','bp','rank'].includes(k);
function media(f){
 f=String(f||'').trim().replace(/^"|"$/g,'');
 assert(/^[a-z]:[\\/]/i.test(f)&&/\.(mp4|mkv|mov|flv|ts|m4v|webm)$/i.test(f),'请选择本机上的录像文件');
 assert(fs.existsSync(f)&&fs.statSync(f).isFile(),'找不到录像，请检查文件名或移动硬盘是否已连接');
 return f;
}
const run=(exe,args)=>new Promise((resolve,reject)=>cp.execFile(exe,args,{encoding:'buffer',maxBuffer:48*1024*1024,windowsHide:true},(err,res,stderr)=>err?reject(Error((stderr?.toString()||err.message).slice(-450))):resolve(res)));
async function info(f){
 let dur;
 try{dur=Number((await run(probe,['-v','error','-show_entries','format=duration','-of','csv=p=0',f])).toString().trim())}
 catch{throw Error('无法读取录像，请确认文件能播放且已完成录制')}
 assert(Number.isFinite(dur)&&dur>0,'无法读取时长，请确认文件已完成录制');return dur;
}
async function frame(f,t,width=1920,tail=false){
 assert(Number.isFinite(+t)&&t>=0,'时间无效');
 const seek=tail?['-sseof','-0.3']:['-ss',String(+t)];
 const vf='scale='+width+':'+width*9/16+':flags=bilinear'+(tail?',reverse':'');
 return run(ff,['-loglevel','error',...seek,'-i',f,'-frames:v','1','-vf',vf,'-c:v','png','-f','image2pipe','pipe:1']);
}
function gray(im){
 let g=Buffer.alloc(im.width*im.height);
 for(let i=0;i<g.length;i++)g[i]=(77*im.data[4*i]+150*im.data[4*i+1]+29*im.data[4*i+2])>>8;
 return g;
}
function rect(a,W,H){
 const x=Math.floor(a[0]*W),y=Math.floor(a[1]*H);
 return {x,y,w:Math.min(W-x,Math.round(a[2]*W)),h:Math.min(H-y,Math.round(a[3]*H))};
}
function values(g,W,H,a){
 let {x,y,w,h}=rect(a,W,H),out=[];
 for(let i=0;i<h;i+=Math.ceil(h/32))for(let j=0;j<w;j+=Math.ceil(w/96))out.push(g[(y+i)*W+x+j]);
 return out;
}
function similarity(a,b){
 if(a.length!==b.length||!a.length)return -1;
 let x=0,y=0,xx=0,yy=0,xy=0,n=a.length;
 for(let i=0;i<n;i++){x+=a[i];y+=b[i];xx+=a[i]*a[i];yy+=b[i]*b[i];xy+=a[i]*b[i]}
 return (n*xy-x*y)/(Math.sqrt(Math.max(0,(n*xx-x*x)*(n*yy-y*y)))||Infinity);
}
function pick(g,W,H,keys,min=.85,margin=.035){
 let scores=keys.filter(k=>cfg[k]).map(k=>[k,similarity(values(g,W,H,cfg[k].a),cfg[k].sample)]).sort((a,b)=>b[1]-a[1]);
 let [key,score]=scores[0]||['',0];
 return [score>=min&&score-(scores[1]?.[1]??-1)>=margin?key:'',score];
}
async function mark({f,t,a,k}){
 assert(types.includes(k),'未知区域');
 if(!a){delete cfg[k];save(cfgPath,cfg);return}
 assert(a.length===4&&a.every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&a[2]>.009&&a[3]>.009&&a[0]+a[2]<=1.001&&a[1]+a[3]<=1.001,'选区太小');
 let W=['game','result','pass','stage'].includes(k)?640:1920,H=W*9/16;
 let sample=field(k)?[]:values(gray(PNG.sync.read(await frame(media(f),t,W))),W,H,a);
 assert(field(k)||similarity(sample,sample)>.99,'请框有明显图案的区域');cfg[k]={a,sample};save(cfgPath,cfg);
}
let japanese;
async function closeOCR(){
 const list=[ocr,japanese].filter(Boolean);
 ocr=japanese=null;
 await Promise.all(list.map(w=>w.terminate().catch(()=>{})));
}
async function ocrWorker(languages='jpn+eng'){
 const langPath=path.join(root,'ocr');
 fs.mkdirSync(langPath,{recursive:true});
 for(let lang of ['jpn','eng']){
  const file=lang+'.traineddata.gz';
  fs.copyFileSync(path.join(__dirname,'node_modules/@tesseract.js-data',lang,'4.0.0_best_int',file),path.join(langPath,file));
 }
 return require('tesseract.js').createWorker(languages,1,{langPath,cacheMethod:'none'});
}
async function recognize(im,k,numbers=false){
 if(!cfg[k])return '';
 if(!ocr)ocr=await ocrWorker();
 let {x,y,w,h}=rect(cfg[k].a,im.width,im.height),z=h<50?3:2;
 let p=new PNG({width:w*z+20,height:h*z+20});p.data.fill(255);
 let g=gray(im),v=values(g,im.width,im.height,cfg[k].a),dark=v.reduce((a,b)=>a+b,0)<128*v.length;
 for(let i=0;i<h*z;i++)for(let j=0;j<w*z;j++){
  let c=g[(y+Math.floor(i/z))*im.width+x+Math.floor(j/z)],u=((i+10)*p.width+j+10)*4;
  p.data[u]=p.data[u+1]=p.data[u+2]=k==='title'&&cfg.layout34?(im.data[((y+Math.floor(i/z))*im.width+x+Math.floor(j/z))*4]>135?0:255):(dark?255-c:c);
 }
 await ocr.setParameters({tessedit_pageseg_mode:'7',tessedit_char_whitelist:numbers?'0123456789':''});
 return (await ocr.recognize(PNG.sync.write(p))).data.text.trim().replace(/\s+/g,' ');
}


function reason(r){
 if(r.out)return '';
 if(r.error)return r.error;
 if(r.skip)return '已忽略';
 const result=r.decision??players.judge(r,state,r.player||state.player);
 if(result.reason)return result.reason;
 if(!r.sure)return '曲名或谱面未能确定';
 if(!r.ok)return r.edit?.warning||'片头或结算不完整';
 return '';
}
function status(r){
 if(r.out)return noUpload?'已导出':labels[phase(r)]||'已导出';
 return reason(r)||'保留';
}
const recognize34=require('./recognition.cjs');
const defaults=defaultAreas();
const isPersonal=k=>cfg[k]&&JSON.stringify(cfg[k])!==JSON.stringify(defaults[k]);
const {inspect,scene,readResult,extractResult}=require('./result-reader.cjs').createReader({
 cfg,getDb:()=>db,gray,values,rect,similarity,pick,isPersonal,frame,active,uid,recognize,
 getOCR:async(jp=false)=>jp?(japanese??=await ocrWorker('jpn')):(ocr??=await ocrWorker())
});
const sessions=require('./sessions.cjs'),course=require('./course.cjs'),multi=require('./generations.cjs');
const inf=require('./inf-reader.cjs'),infCourse=require('./inf-course.cjs');
const ANALYSIS_VERSION='22-34-results-3|'+inf.VERSION+'|'+infCourse.VERSION;
function active(){assert(!stop,'任务已停止，已导出的成片不受影响')}
function setStage(stage,fraction,text){
 busy=text;
 progress?.result(stage,fraction,text);
}
async function scan(f,date,waitedForGame=0,options=freezeOptions()){
 f=media(f);
 const {player}=options,d=await info(f),st=fs.statSync(f);
 const source=players.sourceId(f,st),layout=players.layout(player);
 // Keep the key for scored results. Never import a legacy unfiltered scan.
 const key=hash([source,layout,'auto',JSON.stringify(cfg),CUT_VERSION,ANALYSIS_VERSION,multi.VERSION,course.VERSION].join('|'));
 // Custom score markers are independent from the built-in multi-edition
 // and CLASS detectors. Missing markers must not block a whole recording.
 const readScores=!!cfg.result&&!!cfg.game;
 if(!readScores)log('34 代成绩标注不全，可在高级设置中恢复默认标注。无法核实成绩的单曲会跳过，段位仍会分析。');
 active();
 let hits=[];
 const report={total:0,skipped:0,outputs:[],issue:''};
 const cached=state.done[key];
 if(Array.isArray(cached?.hits)&&cached.version===ANALYSIS_VERSION&&!cached.hits.some(h=>h?.boundary)){
  hits=cached.hits;report.issue=cached.issue||'';log('复用该录像的结算时间，逐项检查是否已有成片');
  progress?.scan(d,d,hits.length);
 }else{
  const tick=tracker(r=>hits.push(r)),session=sessions.createTracker(),pixels=640*360;
  let n=0;
  busy='扫描结算画面';progress?.scan(0,d,0);
  let proc=scanChild=cp.spawn(ff,['-nostdin','-v','error','-threads','10','-i',f,'-an','-vf','fps=2,scale=640:360:flags=bilinear,format=gray','-f','rawvideo','pipe:1'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let err='';proc.stderr.on('data',b=>err=(err+b).slice(-300));
  const rc=new Promise(resolve=>{proc.once('error',e=>{err=e.message;resolve(-1)});proc.once('close',resolve)});
  let buf=Buffer.alloc(pixels),used=0;
  try{
   for await(let chunk of proc.stdout){
    for(let i=0;i<chunk.length;){
     let size=Math.min(pixels-used,chunk.length-i);chunk.copy(buf,used,i,i+size);used+=size;i+=size;
     if(used===pixels){
      const t=.25+n/2;
      session.push(buf,t);
      if(readScores){
       const [type,q]=scene(buf,player);
       tick(t,type,q);
      }
      used=0;n++;
      if(n%4===0){
       progress?.scan(n/2,d,session.scanning(hits.length));
       busy=progress?.message||'扫描录像 '+Math.min(100,Math.floor(n*50/d))+'%';
      }
     }
    }
   }
   const code=await rc;active();
   if(code!==0||n===0){
    if(err)log('解码详情 · '+err.trim());
    throw Error('无法解码录像，请检查文件是否完整、能否正常播放。');
   }
  }finally{
   if(proc.exitCode===null&&!proc.killed)proc.kill();
   scanChild=null;
  }
  const tail=tick(d+10,'eof');
  if(tail&&tail.n>=12){report.issue='末段没有结算画面';log(report.issue+'，已略过')}
  if(err.trim()||used||n/2<d-3)report.issue||='源录像可能未完整解码';
  hits=await session.finish(f,d,hits,player,active,log);
  active();
  if(session.unresolved(hits))report.issue||='检测到没有完整结算的打歌片段';
  if(hits.length){state.done[key]={version:ANALYSIS_VERSION,hits,issue:report.issue};persist()}
 }
 report.total=hits.length;
 if(progress)progress.steps=hits.length;
 log('共发现 '+hits.length+' 次结算');
 if(!hits.length){
  const text='未识别到结算画面。请检查录像是否包含完整结算，换过布局可在设置里调整标注。';
  progress?.detail(text);log(text);
 }
 for(let [i,h] of hits.entries()){
  active();
  const position=(i+1)+' / '+hits.length;
  if(progress)progress.step=i+1;
  const detected=players.segmentId(source,h,layout);
  const same=r=>r.segment===detected||((r.source?r.source===source:r.f?.toLowerCase()===f.toLowerCase())&&
    (!!r.dan===!!h.course)&&(!r.layout||r.layout===layout||r.boundary||h.boundary||h.course)&&Math.abs(r.d-d)<.02&&
    (Math.abs(r.at-h.at)<4||!h.course&&r.edit?.resultFirst!=null&&Math.abs(r.edit.resultFirst-h.first)<4));
  const prior=state.rows.find(r=>same(r)&&r.out);
  const previous=state.rows.find(same);
  // A recognizer update may move the first visible frame. Retain the original
  // best-score provenance on re-filter or retry within the same source.
  const segment=previous?.segment||detected;
  // A cleared result is still a real export, but the file may be missing.
  // Never automatically send, overwrite, or count an old clip as a new one.
  let scoreRetry=false;
  if(prior||state.processed[segment]){
   report.issue||='含以前已处理的片段，未重新核对全部成片';
   if(prior){
    if(prior.source===source&&prior.f!==f&&!fs.existsSync(prior.f||''))prior.f=f;
    await auditClip(prior);
    if(prior.cleared&&progress)progress.hiddenClips=(progress.hiddenClips||0)+1;
    if(prior.mediaProblem&&progress)progress.mediaIssues=(progress.mediaIssues||0)+1;
    scoreRetry=prior.boundary&&!h.boundary&&!h.course&&!h.pass&&prior.source===source&&
     !phase(prior)&&!prior.bili?.allowResend&&!prior.submissionAttempted;
   }
   if(!scoreRetry){
    progress?.detail(previousExport(prior),prior||{at:h.at});
    setStage('recognize',1,'已处理 '+position);continue;
   }
   delete prior.scoreCandidate;
  }
  let row;
  try{
   setStage('recognize',0,'读取结算 '+position);
   const day=date||previous?.date||fmt(st.mtime);
   if(h.boundary||h.course||h.multiScore){
    setStage('locate',.18,(h.course?'核对段位选择与合格画面 ':'定位单曲起止 ')+position);
    row=await sessions.prepare({id:uid(),f,d,date:day,h,player,inspect});
   }else row=await inspect(f,d,h,day,player);
   active();
   Object.assign(row,{source,segment,layout,player});
   if(!h.boundary&&!h.multiScore&&!h.course&&!h.pass){
    setStage('locate',.18,'定位进场黑屏与结算转场 '+position);
    Object.assign(row,await refine(f,d,h,row));
    row.gameVersion=Number.isInteger(row.edit?.lastFrame)?34:0;
    if(!row.gameVersion){
     row.ok=false;row.error||=row.edit?.warning||'未能确认游玩代数';
    }
    active();
   }
   if(!h.course&&!h.pass&&!h.boundary&&row.ok&&row.sure&&!row.conflict){
    const check=await checkGameplay(f,h,row,(file,t)=>{active();return frame(file,t)});
    active();
    if(check.conflict){
     row.conflict=true;row.sure=false;row.ok=false;
     row.error=check.reason+'，已跳过并保留原录像';
    }
   }
   if(i===0&&!h.course)checkWaitingScreen(row,waitedForGame);
    if(scoreRetry){
     // Offer a local promotion only. Reading the chart never rewrites a
     // full-song clip or touches the lamp log without an explicit choice.
     row.decision=scoreDecision(row,player);
     const eligible=!!row.key&&row.gameVersion===prior.gameVersion&&!row.error&&!row.conflict&&
      row.sure&&row.ok&&!row.edit?.warning&&!row.decision.reason;
     if(eligible){
      prior.scoreCandidate=row;
      if(progress)progress.scoreOffers=(progress.scoreOffers||0)+1;
     }
     const msg=eligible?'已识别出成绩，可在「成片」按成绩补剪。':('保留旧版成片 · '+(row.error||row.decision.reason||'成绩未能核实'));
     progress?.detail(msg,prior);log(msg);persist();setStage('recognize',1,'已处理 '+position);continue;
    }
   row.decision=players.judge(row,state,player);
   const label=status(row);
   if(!row.error&&row.gameVersion)players.observe(row,state,player);
   if(previous?.cleared&&label!=='保留')row.cleared=true;
   log([row.title||row.dan||'未匹配曲目',row.chart,row.start.toFixed(2)+'–'+row.end.toFixed(2)+' 秒',label].filter(Boolean).join('  '));
   state.rows=state.rows.filter(r=>!(same(r)&&!r.out&&!r.confirmed));
   state.rows.push(row);persist();
   if(label==='保留'&&testMode!=='check'&&!(testMode&&process.env.IIDX_DRY_RUN)){
    setStage('encode',.32,'导出 '+(row.title||row.dan));
    await cut(row,ratio=>progress?.encoding(ratio),options);
    if(row.out){
     if(progress)progress.exported++;
     if(row.audioWarning){
      report.issue||=row.audioWarning;
      if(progress)progress.audioHeld=(progress.audioHeld||0)+1;
     }
    }
    else progress?.detail(reason(row)||'成片检查未通过',row,true);
   }else if(label!=='保留')progress?.detail(label,row);
   scanReport.record(report,row,player);
  }catch(e){
   active();
   const short='本条处理失败 · '+e.message.slice(-175);
   report.issue||=short;
   if(row&&!row.out&&!scoreRetry){
    row.error=short;
    if(!state.rows.includes(row)){
     state.rows=state.rows.filter(r=>!(same(r)&&!r.out&&!r.confirmed));
     state.rows.push(row);
    }
    persist();
   }
   progress?.detail(short,row||{at:h.at},true);
   log(short);
   await closeOCR();
  }
  setStage('recognize',1,'已处理 '+position);
 }
 persist();
 log('录像处理结束');
 return report;
}
async function scanDirect(...args){
 assert(!busy,'正在执行其他操作');
 stop=false;
 try{return await scan(...args)}
 finally{busy=''}
}
async function encode(args,duration,update){
 active();
 const proc=scanChild=cp.spawn(ff,['-nostats','-progress','pipe:1',...args],
  {windowsHide:true,stdio:['ignore','pipe','pipe']});
 let err='',buf='';
 proc.stderr.on('data',b=>err=(err+b).slice(-460));
 proc.stdout.on('data',b=>{
  buf+=b;
  let lines=buf.split(/\r?\n/);buf=lines.pop();
  for(let line of lines){
   if(!line.startsWith('out_time_us='))continue;
   const t=Number(line.slice(12));
   if(Number.isFinite(t))update?.(Math.min(.999,Math.max(0,t/1e6/duration)));
  }
 });
 try{
  const code=await new Promise((ok,bad)=>{proc.once('error',bad);proc.once('close',ok)});
  active();
  if(code!==0){
   if(err)log('编码详情 · '+err.trim());
   if(/no space|disk full|not enough space/i.test(err))throw Error('导出失败，成片所在磁盘空间不足。');
   if(/permission denied|access is denied/i.test(err))throw Error('导出失败，请检查成片目录的写入权限。');
   throw Error('编码失败，请检查磁盘空间和显卡驱动。可在设置中查看运行记录。');
  }
 }finally{scanChild=null}
}

let encoder;
async function getEncoder(){
 if(!encoder){
  encoder=await selectEncoder(args=>run(ff,args));
  if(encoder==='libx264')log('本机未能启用 NVENC，已改用 CPU 导出。');
 }
 return encoder;
}
async function cut(r,update,options=freezeOptions(),repair=false,beforeCommit){
 assert(!r.boundary||repair,'旧版片段缺少成绩，请重新分析原录像');
 assert(repair||!r.segment||!state.processed[r.segment],'该片段已导出');
 assert(!r.out&&(repair&&r.manualExport===true||status(r)==='保留'),'暂不满足剪辑条件');
 assert(r.start>=0&&r.end>r.start&&r.end<=r.d+.1&&r.start<=r.at&&r.end>=r.at,'起止时间需包含结算帧');
 r.posting={...options.posting};
 const m=meta(r,options.publish),{base,file:out,copyIndex}=nextOutput('clips',m.title),source=media(r.f);
 // Two same-day sources can both start at “单曲 01”. Match the distinct file
 // suffix in the draft, without changing the underlying song or score key.
 if(copyIndex)m.title+=' ('+copyIndex+')';
 log('导出 '+m.title);
 const tmp=path.join(path.dirname(out),'.iidx-'+uid()+'.part.mp4');
 const audio=!!(await run(probe,['-v','error','-select_streams','a:'+(r.audioIndex??0),'-show_entries','stream=index','-of','csv=p=0',source])).toString().trim();
 assert(audio||!r.audioIndex,'指定音轨不可用，请重新检查原录像');
 const {args,duration}=encodePlan(r,source,tmp,audio,await getEncoder());
 try{
  await encode(args,duration,update);
  active();
 const validated=snapshotClip(tmp);
 assert(Math.abs(await info(tmp)-duration)<.12,'导出时长异常，未写入灯表');
 const estimated=r.manualExport===true&&r.estimatedRange===true;
 const warning=r.gameVersion==='INF'&&!r.edit?.manual?
   r.dan?await infCourse.checkOutput(tmp,duration,r.edit):await inf.checkOutput(tmp,r.edit,audio,estimated):
   r.edit?.version===multi.VERSION?await multi.checkOutput(tmp,r.edit,audio,estimated):
   [course.VERSION,'course-5'].includes(r.edit?.version)?await course.checkOutput(tmp,duration,r.edit):await checkOutput(tmp,r.edit,audio,estimated);
 if(warning){
   r.ok=false;r.edit.warning=warning;
   log(m.title+' · '+r.edit.warning+'。未更新灯表。');if(!repair)persist();return;
 }
 active();
 r.audioWarning=await inspectSound({file:tmp,duration,hasAudio:audio,ff,run});
 if(r.audioWarning)log(m.title+' · '+r.audioWarning+'。仅保留在本机。');
 active();
 assert(!fs.existsSync(out)&&!fs.existsSync(base+'.json'),'同名成片已存在，已保留原成片');
 const identity=await finalizeClip(tmp,out,validated,active,beforeCommit);
 save(base+'.json',m);Object.assign(r,{out,...identity});
 if(copyIndex)r.copyIndex=copyIndex;
 if(repair)return;
 players.complete(r,state,r.player||options.player);
 persist();
 }finally{
  // Only an incomplete file produced by this invocation can have this random name.
  try{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}catch(e){log('未能清理本次未完成的临时成片')}
 }
}

function scoreDecision(r,player){
 const key=players.historyKey(r);
 return players.evaluate(r,player,state.history,state.personalBest?.[key],!!state.produced?.[key]);
}
function currentScoreOffer(r){
 const candidate=r.scoreCandidate;
 if(!candidate?.title||!r.boundary||phase(r)||r.bili?.allowResend||r.submissionAttempted||
    candidate.source!==r.source||candidate.segment!==r.segment||candidate.gameVersion!==r.gameVersion||
    scoreDecision(candidate,state.player).reason)return null;
 return candidate;
}
function previousExport(r){
 if(!r)return '已处理过这段录像，但没有对应的成片记录';
 if(r.cleared)return '成片记录已隐藏，在「成片」点「找回记录」可恢复列表';
 if(r.mediaProblem)return r.mediaProblem+'。可从「成片」补剪，不会自动重传';
 if(r.audioWarning)return r.audioWarning+'。可从「成片」检查音轨';
 return '这段录像已导出';
}
async function auditClip(r){
 try{await checkRestoredClip(root,r,active);delete r.mediaProblem}
 catch(e){active();r.mediaProblem=e.message.slice(0,130)}
}
function canRebuild(r){
 return !!(r.out&&r.source&&r.f&&(r.ok||r.manualExport)&&!r.cleared&&clearable(r,uploads,state.pending)&&
  !r.submissionAttempted&&(!phase(r)||phase(r)==='done'||phase(r)==='duplicate'));
}
function repairSource(r){
 const file=media(r.f);
 assert(r.source&&players.sourceId(file)===r.source,'原录像与当时记录不符，请重新导入原始录像');
 return file;
}
// The skip list refers to exactly one saved run. Never accept a path, cut
// range, score, upload setting or replacement song from the button request.
let exporting=null;
// Only the three locating failures below have a well-defined alternate
// interval. A failed verification or an incomplete run isn't an estimate.
const estimatedEdges=new Set(['未找到完整进场黑屏','未找到参考转场末帧','未能确认结算结束转场']);
function estimatedRange(r){
 const edit=r?.edit;
 return !!edit?.warning&&typeof edit.warning==='string'&&edit.warning.split('，').every(k=>estimatedEdges.has(k))&&
  Number.isFinite(edit.gameStart)&&edit.gameStart>=r.start&&edit.gameStart<r.at;
}
function exportProblem(r,unique){
 if(!r||r.cleared||!unique.has(r.id))return '请重新选择一条有效记录';
 if(r.out||r.uploaded||phase(r)||r.submissionAttempted||r.bili?.allowResend||state.processed[r.segment])return '该片段已处理';
 if(r.dan||r.course||r.pass)return '未确认完整段位，无法按单曲导出';
 if(!r.f||!r.source||!r.segment)return '原片信息不全，请重新分析录像';
 if(![r.d,r.start,r.end,r.at].every(Number.isFinite)||r.start<0||r.start>=r.at||r.at>r.end||
    r.end>r.d+.1||(!r.ok&&!Number.isFinite(r.edit?.gameStart)))return '未找到可用的起止画面，请重新分析录像';
 if(r.edit?.warning&&!estimatedRange(r))return '片段未通过校验，请重新分析录像';
 return '';
}
async function missingSkipSources(){
 // Query each distinct file once when the list is expanded. Do not open a
 // drive on every polling tick. Export still verifies the original identity.
 const files=new Set(state.rows.filter(r=>!r.out&&!r.cleared&&r.source&&r.f).map(r=>r.f));
 const missing=[];
 for(const file of files){
  try{
   if(!/^[a-z]:[\\/]/i.test(file)||!(await fs.promises.stat(file)).isFile())missing.push(file);
  }catch{missing.push(file)}
 }
 return missing;
}
function manualTitle(r){
 const prefix=editionPrefix(r,'');
 if(r.key&&r.title&&!r.title.includes('\uFFFD')&&!r.conflict){
  if(players.rank(r.lamp)&&/^(SP[BNAHL]|DP[NAHL])$/.test(r.chart))return clipTitle(r);
  return prefix+r.title.trim()+(r.chart?' '+r.chart:'')+(r.lampKind==='FAILED'?' FAILED':'');
 }
 const t=Math.floor(r.at),clock=[Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(x=>String(x).padStart(2,'0')).join('-');
 return prefix+['单曲实录',r.date,clock].filter(Boolean).join(' ');
}
async function exportSkipped(r){
 exporting={id:r.id,percent:0};
 try{
  const file=repairSource(r),stamp=fs.statSync(file,{bigint:true});
  const validate=()=>{
   active();
   const now=fs.statSync(file,{bigint:true});
   assert(['dev','ino','size','mtimeNs','ctimeNs'].every(k=>now[k]===stamp[k])&&repairSource(r)===file,
    '原录像在导出时发生变化，已停止本次导出');
   assert(state.rows.includes(r)&&!exportProblem(r,distinctRows()),'记录已变化，请重新选择');
  };
  assert(Math.abs(await info(file)-r.d)<.15,'录像时长已变化，请重新分析原片');
  const options=freezeOptions();
  options.publish.autoPublish=false;
  const next={...r,manualExport:true,manualTitle:manualTitle(r),skippedReason:reason(r),estimatedRange:estimatedRange(r),
   edit:r.edit?structuredClone(r.edit):undefined};
  for(const key of ['error','skip','copyIndex','mediaProblem','audioWarning','scoreCandidate'])delete next[key];
  const original=state.rows.indexOf(r);
  await cut(next,ratio=>{
   exporting.percent=Math.floor(100*ratio);busy='单独导出 '+exporting.percent+'%';
  },options,true,validate);
  assert(next.out,next.edit?.warning||'未通过成片校验，已保留跳过记录');
  // Keep this row's actual judgement. Only the specific time range is consumed,
  // never the chart's first qualifying play or an entry in the upload queue.
  state.rows.splice(original,1);state.rows.push(next);
  const wasProcessed=state.processed[r.segment];
  state.processed[r.segment]=true;
  try{persist()}catch(e){
   state.rows.pop();state.rows.splice(original,0,r);
   if(wasProcessed===undefined)delete state.processed[r.segment];else state.processed[r.segment]=wasProcessed;
   throw Error('视频已保存到成片目录，但列表保存失败。请先查看 '+path.basename(next.out));
  }
  notice={type:'info',message:'已单独导出 '+path.basename(next.out)+'。'+(next.audioWarning?next.audioWarning+'。':'')+'仅保存在本机。'};
  log(notice.message);
 }finally{exporting=null}
}
async function repairOptions(r){
 assert(canRebuild(r),'这条记录正在投稿、没有原片信息或已锁定，不能补剪');
 const file=repairSource(r);
 const tracks=await listAudio({file,probe,run});
 const offer=currentScoreOffer(r);
 return {tracks,score:offer?meta(offer).title:''};
}
async function rebuildClip(r,b){
 const takeScore=b.score===true;
 const candidate=takeScore?r.scoreCandidate:r;
 const options=freezeOptions();
 assert(candidate&&canRebuild(r)&&(!takeScore||!phase(r)&&!r.bili?.allowResend&&r.boundary&&candidate.source===r.source&&
   candidate.segment===r.segment&&candidate.gameVersion===r.gameVersion),'这条记录已变化，请重新选择要补剪的成片');
 if(takeScore){
  const decision=scoreDecision(candidate,options.player);
  assert(!decision.reason,'当前条件不满足 · '+decision.reason);
 }
 const {tracks}=await repairOptions(r);
 const track=b.audioIndex;
 assert(Number.isInteger(track)&&(tracks.length?tracks.some(t=>t.index===track):track===0),'请重新选择原片音轨');
 const next={...candidate,id:r.id,segment:r.segment,f:r.f,source:r.source,audioIndex:track,
  edit:candidate.edit?{...candidate.edit}:undefined,decision:{reason:'',changes:candidate.decision?.changes||[]}};
 for(const name of ['out','mediaBytes','mediaIdentity','mediaDigest','mediaProblem','audioWarning','copyIndex'])delete next[name];
 if(takeScore)next.player=options.player;
 else options.posting=r.posting||options.posting;
 const sourceStamp=fs.statSync(r.f,{bigint:true});
 active();
 await cut(next,ratio=>{busy='本地补剪 '+Math.floor(100*ratio)+'%'},options,true);
 active();
 assert(next.out,'补剪未通过校验，已保留原记录');
 const after=fs.statSync(r.f,{bigint:true});
 assert(['dev','ino','size','mtimeNs','ctimeNs'].every(k=>sourceStamp[k]===after[k])&&repairSource(r)===r.f,
  '补剪中原片发生变化，保留原记录，请检查成片目录');
 const at=state.rows.indexOf(r);
 assert(at>=0&&canRebuild(r),'记录已变化，未替换原记录');
 const backup=takeScore?structuredClone({history:state.history,personalBest:state.personalBest,produced:state.produced,processed:state.processed}):null;
 state.rows[at]=next;
 try{
  if(takeScore)players.complete(next,state,next.player);
  persist();
 }catch(e){
  state.rows[at]=r;if(backup)Object.assign(state,backup);
  throw e;
 }
 notice={type:'info',message:'已另存 '+path.basename(next.out)+'。'+(next.audioWarning?next.audioWarning+'。':'')+'未上传，未回收原片。'};
 log(notice.message);
}
async function inspectClips(restore){
 const rows=state.rows.filter(r=>r.out&&(restore?!!r.cleared:!r.cleared));
 let missing=0;
 const changed=[];
 try{
  for(const [i,r] of rows.entries()){
   active();
   if(i%15===0){
    busy=(restore?'正在找回':'正在检查')+'成片 '+(i+1)+' / '+rows.length;
    await new Promise(resolve=>setImmediate(resolve));
   }
   await auditClip(r);
   if(r.mediaProblem)missing++;
   if(restore){changed.push(r);delete r.cleared}
  }
  active();persist();
 }catch(e){for(const r of changed)r.cleared=true;throw e}
 notice={type:'info',message:(restore?'已找回 ':'已检查 ')+rows.length+' 条成片记录'+
  (missing?'，其中 '+missing+' 条文件缺失或变化，请在对应行核对。':'，文件均可用。')+'未上传任何文件。'};
 log(notice.message);
}
function bind(row,data){
 assert(!row.out,'已剪辑的条目不能修改');
 let song=db.find(x=>x.key===data.key);
 let r={...row,start:+data.start,end:+data.end,dan:String(data.dan||'').trim(),lamp:+data.lamp,prev:+data.prev,dj:data.dj,score:data.score,bp:data.bp,pass:!!data.dan?.trim(),sure:true,ok:true,confirmed:true,skip:false};
 assert(r.start>=0&&r.start<=r.at&&r.end>=r.at&&r.end<=r.d+.1&&r.end>r.start,'起止时间无效');
 if(r.edit && (r.start!==row.start || r.end!==row.end || r.dan || row.ok===false)){
   const keep=!r.dan&&r.edit.omit&&r.end>r.edit.omit[1];
   const {blackStart,blackEnd,omit}=r.edit;
   const startFrame=frameAt(r.start);
   const opening=!r.dan&&startFrame>=blackStart&&startFrame<blackEnd
     ? {blackStart,blackEnd,startFrame} : {};
   r.edit={manual:true,...opening,omit:keep?omit:undefined};
 }
 if(!r.dan){
   assert(song,'请从曲库选择谱面');Object.assign(r,{key:song.key,title:song.title,level:song.level,chart:song.chart});
   assert([0,...players.lamps].includes(r.lamp)&&[-1,0,...players.lamps].includes(r.prev),'灯色无效');
   r.player=players.settings(state.player);
   r.side??=r.player.side;
   r.prevKind=data.prevKind||'';
   r.conflict=false;
   r.scoreImproved=r.improved=false;
   r.decision=players.judge(r,state,r.player);
 }
 if(r.dan)r.decision=players.judge(r,state,state.player);
 Object.assign(row,r);delete row.error;persist();
}
function report(){
 const days={};
 for(let r of state.rows){
  if(!r.dan&&r.player&&r.chart&&(!r.chart.startsWith(r.player.mode)||r.player.mode==='SP'&&r.side!==r.player.side))continue;
  let a=days[r.date]??={结算:0,白灯:0,闪灯:0,全连:0,合格:0,成片:0,蓝灯:0,绿灯:0,紫灯:0};
  a.结算++;
  if(r.dan&&r.pass)a.合格++;else if(!players.unranked(r)&&players.rank(r.lamp))a[['','紫灯','绿灯','蓝灯','白灯','闪灯','全连'][players.rank(r.lamp)]]++;
  if(r.out)a.成片++;
 }
 fs.writeFileSync('daily.csv','\ufeff日期,检测结算,HC,EXC,FC,段位合格,已剪视频,C,EC,AC\r\n'+Object.keys(days).sort().map(d=>[d,...Object.values(days[d])].join(',')).join('\r\n'));
 return days;
}


const {SubmissionPage}=require('./bili-session.cjs');
const transport=async(command,args)=>{
 assert(!noUpload,'当前为仅本地模式，已禁用 B 站操作');
 if(desktop)return desktop.call(command,args);
 if(!browser)browser=new (require('./bili-browser.cjs').BiliWindow)({onClose:id=>submission.closed(id)});
 return browser.call(command,args);
};
const submission=new SubmissionPage(transport,id=>uploads?.closed(id));
const host=(command,args)=>submission.call(command,args);
const uploads=noUpload?null:new DeliveryQueue({
 state,root,save:()=>{persist();retention.observe()},meta,log,host,receipts:read('upload-receipts.json',[]),
 progress(text,{index,total,percent}){
  busy=text;
  if(progress?.status!=='running')return;
  progress.stage='upload';progress.message=text;
  // The scan and encoder account for 92% of an upload-enabled batch.
  // Keep 100% for an explicit outcome, independent of file-level 100%.
  const overall=92+Math.floor(8*(index+percent/100)/total);
  progress.percent=Math.max(progress.percent,Math.min(99,overall));
 }
});
async function dispatchClips(rows,options){
 const result=await uploads.dispatch(rows,options);
 await retention.uploaded(rows);
 return result;
}
async function verifyClip(row,options){
 const result=await uploads.verify(row,options);
 await retention.uploaded([row]);
 return result;
}
const snapshot=()=>new Set(state.rows.filter(r=>r.out).map(r=>r.id));
const {Recording,waitForFile,checkWaitingScreen}=require('./recording.cjs');
const video=require('./obs-video.cjs');
let obsQuestion=null,expectedVideo=null;
const chooseVideo=(prompt,ws)=>new Promise((resolve,reject)=>{
 if(recorder.session?.ws!==ws)throw Error('OBS 已断开，本次开练已取消。');
 const id=uid();
 const end=(choice,error)=>{
  if(obsQuestion?.id!==id)return;
  ws.off('ConnectionClosed',closed);
  obsQuestion=null;
  if(error)reject(error);else resolve(choice);
 };
 function closed(){end(null,Error('OBS 已断开，本次开练已取消。'))}
 ws.once('ConnectionClosed',closed);
 obsQuestion={id,prompt,end};busy='等待确认 OBS 录像设置';
});
async function prepareVideo(call,ws){
 const result=await video.beforeRecord(call,{
  choose:prompt=>chooseVideo(prompt,ws),
  kept:Array.isArray(state.obsKeep)?state.obsKeep:[],
  remember:sig=>saveSection('obsKeep',[sig,...(Array.isArray(state.obsKeep)?state.obsKeep:[]).filter(x=>x!==sig)].slice(0,32)),
  backup:entry=>saveSection('obsBackup',entry),log
 });
 expectedVideo=result;
 return result;
}
async function inspectRecording(f){
 try{
  const data=await run(probe,['-v','error','-select_streams','v:0','-show_entries','stream=width,height,avg_frame_rate,r_frame_rate','-of','json',f]);
  return video.fileWarning(JSON.parse(data.toString()).streams?.[0],expectedVideo);
 }catch{return '未读到录像的实际视频参数，请在 OBS 核对输出。'}
}
let uploadOnExit=false,lastRecording=null,sessionOptions=null,batchOptions=null;
const recorder=new Recording({port:obsPort,log,onInterrupted:notice=>{lastRecording=notice},onExit(){
 if(!busy)job('游戏退出，正在停止录制',()=>finish(uploadOnExit));
}});
async function begin(request){
 const {exe,upload}=request;
 lastRecording=null;
 sessionOptions=freezeOptions();
 uploadOnExit=!noUpload&&upload===true;
 expectedVideo=null;
 try{if(await obsCredential.use(request,false,auth=>recorder.start({...auth,exe,beforeRecord:prepareVideo}))===false){
   notice={type:'info',message:'已取消本次开练，未开始录制。'};sessionOptions=null;uploadOnExit=false;
  }}
 catch(e){lastRecording={error:e.message,credentialError:e.code===4009||obsCredential.view().needsInput};throw e}
}
let batchUploads=[];
function startBatch(total,upload,options=freezeOptions()){
 batchOptions=options;
 batchUploads=[];
 progress=new Batch(total,!noUpload&&upload===true);
}
// Keep the last batch's outcome separate from older queued items. Read the
// phases again after a manual resume or verification so the summary stays true.
function batchDelivery(){
 if(!batchUploads.length)return;
 const result={total:batchUploads.length,ready:0,check:0,waiting:0,duplicate:0,handled:0,submitted:0};
 for(const r of batchUploads){
  const p=phase(r);
  if(p==='ready')result.ready++;
  else if(p==='manualPublished')result.manualPublished=(result.manualPublished||0)+1;
  else if(['review','uncertain','unconfirmed','cover','prepared'].includes(p))result.check++;
  else if(p==='submitted')result.submitted++;
  else if(p==='duplicate')result.duplicate++;
  else if(p==='done')result.handled++;
  else result.waiting++;
 }
 return result;
}
function finishBatch(error){
 if(!progress||progress.status!=='running')return;
 const p=progress;
 const onlyFailures=p.failed>0&&!p.exported&&!p.skipped&&!p.details.some(d=>!d.failed);
 const outcome=stop?'cancelled':error||onlyFailures?'error':'done';
 const sent=batchDelivery();
 const msg=(stop?'已停止':outcome==='error'?'处理失败':p.failed?'部分完成':sent?'剪辑完成':'处理完成')+' · 导出 '+p.exported+' 条 · 跳过 '+p.skipped+' 条'+(p.failed?' · 失败 '+p.failed+' 条':'')+
  (sent?(sent.submitted?' · 已提交 '+sent.submitted+' 条':'')+' · 待手动发布 '+sent.ready+' 条 · 待检查 '+sent.check+' 条 · 待上传 '+sent.waiting+' 条'+(sent.duplicate?' · 疑似重复 '+sent.duplicate+' 条':''):'')+
  (p.audioHeld?' · '+p.audioHeld+' 条声音待检查，已保留在本机':'');
 p.end(outcome,msg+(error&&!stop?' · '+error.message:''));
 if(p.failed&&!stop)notice={type:'error',message:error?.message||p.lastError||msg};
 else if(!p.steps&&!p.exported&&!p.skipped&&!stop&&p.details.length)notice={type:'info',message:p.details[0].reason};
 log(p.message);
}
async function processFiles(files,date,upload,waiting=0,ticket,warning){
 if(ticket)assert(files.length===1,'未确认原录像对应关系，已取消自动回收');
 const before=snapshot(),verified=new Set();
 for(const [i,f] of files.entries()){
  active();
  progress.begin(i+1,f);
  try{
   const report=await scan(f,date,waiting,batchOptions);
   // A file may already exist when persisting its result fails. Only rows
   // that made it into the completed scan report may be sent automatically.
   for(const row of report.outputs)verified.add(row);
   if(ticket){
    if(warning)report.issue||=warning;
    await retention.finish(ticket,report);
   }
   progress.processed++;
  }catch(e){
   if(ticket)await retention.finish(ticket,{issue:e.message});
   if(stop)throw e;
   progress.detail(e.message,null,true);
   log(progress.file+' · '+e.message);
  }
 }
 active();
 // Old unscored exports remain available in the list for manual use only.
 const fresh=newExports(state.rows,before).filter(row=>verified.has(row)&&!row.boundary&&!row.audioWarning);
 if(progress.upload&&fresh.length){
  progress.move('upload','正在准备新成片的投稿信息',1);
  batchUploads=fresh;
  await closeOCR();
  active();
  await dispatchClips(fresh,{publish:batchOptions.publish,automatic:true,skipUncertain:true});
 }
}
async function finish(upload){
 startBatch(1,upload,sessionOptions||freezeOptions());
 let f,ticket;
 try{
  const waitedForGame=recorder.waitedForGame,session=recorder.session;
  f=await recorder.stop();
  if(session?.split){
   progress.upload=false;
   const message='OBS 已分段，已保留原录像。请按顺序选择全部分段离线剪辑。本场未自动上传或回收。';
   lastRecording={file:f,split:true,error:message};
   progress.detail(message,null,true);log(message);return;
  }
  lastRecording={file:f};
  log('整场源文件 '+f);busy='等待 OBS 写入录像';
  progress.message=busy;
  await waitForFile(f,info);active();
  let warning=await inspectRecording(f);
  if(!session?.sourceConfirmed){
   const note=progress.upload?'OBS 仅返回一次录制路径，已保留原录像。本场只做本地剪辑，确认后可在「成片」中上传。':
    'OBS 仅返回一次录制路径，已保留原录像。';
   warning=[warning,note].filter(Boolean).join(' ');
   progress.upload=false;
  }
  if(warning){lastRecording.warning=warning;log(warning)}
  ticket=await retention.capture({owned:true,file:f,mode:batchOptions.retention,upload:progress.upload,
   startedAt:session?.sourceConfirmed?session.startedAt:null});
  await processFiles([f],undefined,upload,waitedForGame,ticket,warning);
  const {exported,skipped,failed}=progress;
  lastRecording={file:f,total:state.rows.filter(r=>r.f===f).length,exported,skipped,failed,warning};
  if(failed&&!progress.processed)lastRecording.error=progress.lastError;
 }catch(e){
  if(ticket)await retention.finish(ticket,{issue:e.message});
  lastRecording={file:f,error:e.message};throw e;
 }
}
function job(name,fn){
 assert(!busy,'正在执行其他操作');
 busy=name;stop=false;notice=null;
 let error;
 Promise.resolve().then(fn).catch(e=>{
  error=e;notice={type:stop?'info':'error',message:e.message};
  log((stop?'已停止 ':'未完成 ')+e.message);
 }).finally(async()=>{
  await closeOCR();
  finishBatch(error);
  busy='';
  try{report()}catch(e){notice={type:'error',message:'每日统计没有写入，请关闭打开的 daily.csv 后重试。'};log(notice.message)}
 });
}

// The bundled log is read locally. No update service or browser is needed.
const releaseLog=fs.readFileSync(path.join(__dirname,'CHANGELOG.md'),'utf8')
 .split(/^## /m).slice(1).map(section=>{
  const [heading,...lines]=section.trim().split(/\r?\n/);
  const notes=lines.filter(line=>line.startsWith('- ')).map(line=>line.slice(2)
    .replace(/\[[^\]]+\]\([^)]+\)/g,'').replaceAll('`','').trim()).filter(Boolean);
  return {heading,notes};
 });
const version=releaseLog[0]?.heading.split(/\s+/)[0]||'';
const token=crypto.randomBytes(24).toString('hex');
let origin;
// Resolve the list again when the user confirms. Only row IDs cross the
// bridge, never a caller-supplied media path or an implicit "all" request.
function distinctRows(){
 const seen=new Set(state.pending.map(p=>typeof p==='string'?p:p?.id));
 const unique=new Set();
 for(const r of state.rows){
  if(typeof r.id!=='string'||!r.id.trim())continue;
  if(seen.has(r.id))unique.delete(r.id);
  else {seen.add(r.id);unique.add(r.id)}
 }
 return unique;
}
function uploadPreferences(row){
 const saved=!phase(row)&&!row.bili?.allowResend?state.publish:row.publishBatch&&row.publish?row.publish:{};
 return row.audioWarning?{...saved,autoPublish:false}:saved;
}
// A manual action can resume an earlier batch with different saved settings.
// Confirm the exact rows that may publish, even if the current toggle is off.
function verifyManualUpload(rows,request){
 assert(!rows.some(r=>r.submissionAttempted),'该成片已尝试提交，请先在创作中心确认结果。');
 const expected=rows.filter(r=>uploadPreferences(r)?.autoPublish===true).map(r=>r.id);
 const ids=request.publishIds??[];
 assert(Array.isArray(ids)&&ids.length===expected.length&&new Set(ids).size===ids.length&&
   expected.every(id=>ids.includes(id)),'自动发布范围发生变化，请重新核对成片。此次未上传。');
}
function selectableUploads(unique=distinctRows()){
 const candidates=new Map();
 if(noUpload)return candidates;
 for(const r of state.rows){
  if(!unique.has(r.id)||typeof r.out!=='string'||!r.out||r.mediaProblem||r.audioWarning&&!phase(r)||
     r.cleared||r.uploaded||r.submissionAttempted||r.bili?.allowResend||uploads.active===r.id||!['','queued','blocked','login'].includes(phase(r)))continue;
  candidates.set(r.id,r);
 }
 return candidates;
}
function view(){
 const unique=distinctRows(),selectable=selectableUploads(unique),checks=uploads?.needsCheck||[];
 const rows=state.rows.filter(r=>!r.cleared).reverse().map(r=>{
  const label=status(r);
  return {...r,scoreCandidate:undefined,scoreOffer:currentScoreOffer(r)?.title||'',canRebuild:canRebuild(r)&&unique.has(r.id),
   exportProblem:r.out?undefined:exportProblem(r,unique),estimatedRange:r.out?r.estimatedRange:estimatedRange(r),
   publicationStamp:!noUpload&&unique.has(r.id)?publicationStamp(r):'',
   note:phase(r)==='manualPublished'?'':r.note,
   title:r.key||r.dan||r.out||r.boundary?r.title:'',status:label,reason:reason(r),
   clearable:clearable(r,uploads,state.pending),phase:phase(r),canSelectUpload:selectable.has(r.id),
   canContinueSingle:selectable.has(r.id)&&uploads.canContinueSingle(r,checks),
   uploadIdConflict:!unique.has(r.id),pageOpen:!!uploads?.windows.has(r.id),meta:r.out?meta(r,uploadPreferences(r)):null};
 });
 const current=progress&&batchUploads.length?{...progress,delivery:batchDelivery()}:progress;
 return {busy,version,desktop:!!desktop,progress:current,exporting,notice,delivery:uploads?.view,uploadOnExit:recorder.active&&!recorder.session?.split&&uploadOnExit,
  owner:recorder.active,recording:recorder.view(),lastRecording,noUpload,obsPort,obsCredential:obsCredential.view(),
  obsPrompt:obsQuestion?{id:obsQuestion.id,...obsQuestion.prompt}:null,logs,areas:Object.keys(cfg),count:db.length,
  catalog:{...catalogInfo,revision:catalogRevision,result:catalogResult,locked:catalogLocked},
  retention:state.retention,retentionLatest:retention.latest,retentionHistory:retention.history,
  player:state.player,publish:state.publish,uploadDefaults:uploadDefaults(noUpload?null:state.uploadDefaults),
  activeSettings:recorder.active?sessionOptions:progress?.status==='running'?batchOptions:null,
  hiddenClips:state.rows.filter(r=>r.cleared&&r.out).length,
  posting:{...state.posting},known:Object.keys(state.history).length,rows};
}
async function act(b){
 let {op,id}=b,row=state.rows.find(r=>r.id===id);
 if(noUpload){
  assert(!['upload','uploadSelected','login','retry','resume','resumeOne','pause','verify','refill','handled','focus','forget'].includes(op),'当前为仅本地模式，已禁用 B 站操作');
  b.upload=false;
 }
 if(['upload','resumeOne','retry','handled','verify','refill','focus'].includes(op))
  assert(row&&distinctRows().has(id),'未找到唯一的成片记录，已停止本次操作。请核对数据目录里的记录。');
 if(op==='view'){await obsCredential.ready();return view()}
 if(op==='missingSkipSources')return missingSkipSources();
 if(op==='changelog')return releaseLog;
 if(op==='saveUploadDefault'){
  assert(!noUpload,'仅本地模式不能修改自动上传');
  assert(!busy&&!recorder.active&&!uploads?.active,'请等本次任务结束后再调整自动上传');
  assert(['offline','record'].includes(b.entry)&&typeof b.enabled==='boolean','请选择有效的自动上传开关');
  assert(!b.enabled||b.autoPublish===state.publish.autoPublish,'投稿方式已变化，请核对后重新开启自动上传');
  return saveSection('uploadDefaults',{...state.uploadDefaults,[b.entry]:b.enabled});
 }
 if(op==='savePublish'){
  assert(!noUpload,'仅本地模式下不能保存投稿设置');
  assert(b.publish&&typeof b.publish==='object','请检查投稿设置');
  const next=publishFields(b.publish,{checkFolder:true});
  if(!state.publish.autoPublish&&next.autoPublish){
   for(const key of ['offline','record']){
    assert(!state.uploadDefaults[key]||b.confirmUploads?.[key]===true,'已开启自动上传，请重新确认自动发布的范围');
   }
  }
  return saveSection('publish',next);
 }
 if(op==='groups'){
  assert(!noUpload&&!busy&&!recorder.active,'请在空闲时读取助手投稿页中的合集');
  return uploads.groups();
 }
 if(op==='saveRetention'){
  assert(!busy&&!recorder.active,'请等本次录制或处理结束再更改保留方式');
  assert(b.retention===retentionMode(b.retention),'请选择有效的原录像保留方式');
  return saveSection('retention',b.retention);
 }
 if(op==='savePlayer'){
  assert(b.player&&typeof b.player==='object'&&!Array.isArray(b.player),'请确认玩家设置');
  return saveSection('player',players.settings(b.player));
 }
 if(op==='selfcheck'&&desktop&&noUpload&&process.env.IIDX_SELFTEST==='1'){
  const tmp=path.join(root,'check.mp4');
  // A package check can run while the player is using the GPU in another app.
  const codec=b.software===true?'libx264':await getEncoder();
  await run(ff,['-v','error','-n','-f','lavfi','-i','color=black:s=320x180:r=30:d=1','-c:v',codec,tmp]);
  const duration=await info(tmp),im=PNG.sync.read(await frame(tmp,0,320));
  assert(duration>.95&&im.width===320&&im.height===180,'视频自检失败');
  const worker=await ocrWorker();
  await worker.terminate();
  return {ok:true,charts:db.length,areas:Object.keys(cfg).length,obsPort,noUpload,ffmpeg:true,codec,nvenc:codec==='h264_nvenc',ffprobe:true,ocr:['jpn','eng']};
 }
 if(op==='list')return db.map(({key,title,artist,chart,level,notes,alias,platforms,manual})=>({key,title,artist,chart,level,notes,
  platforms:platforms||['34'],manual:manual||undefined,
  alias:alias?.length?alias:undefined,lamp:state.history[key]||0,infLamp:state.history[players.historyKey({key,gameVersion:'INF'})]||0}));
 if(op==='image')return (await frame(media(b.f),+b.t,960,b.tail===true)).toString('base64');
 if(op==='info')return info(media(b.f));
 if(op==='open'||op==='openData')return openFolder(root,op==='open'?'clips':'data',desktop);

 if(op==='obsChoose'){
  const q=obsQuestion;
  assert(q&&id===q.id,'本次 OBS 选择已结束，请重新开练。');
  assert(['keep','cancel'].includes(b.choice)||b.choice==='adjust'&&q.prompt.adjustable,'当前不能调整 OBS 录像设置');
  busy=b.choice==='adjust'?'调整并复查 OBS 录像设置':'核对 OBS 录制状态';
  q.end(b.choice);return true;
 }
 if(op==='cancel'&&obsQuestion){obsQuestion.end('cancel');return}
 if(op==='cancel'){assert(!uploads?.active,'上传时请使用本条后暂停');stop=true;catalogRequest?.abort();scanChild?.kill();return}
 if(op==='pause')return uploads.pause();
 if(op==='focus'){
  assert(!busy||uploads?.active===id,'请等当前稿件核对完成，再切换稿件。');
  return uploads.focus(row);
 }
 assert(!busy,'任务执行中，请稍后再试');
 if(op==='setManualPublication'){
  assert(!noUpload,'仅本地模式未启用投稿管理');
  assert(!recorder.active&&!uploads?.active,'请等待本次录制或投稿完成');
  return setManualPublication(state,b,persist);
 }
 if(op==='auditClips'||op==='restoreClips'){
  assert(!recorder.active&&!uploads?.active,'请等待本次录制或投稿完成');
  if(op==='restoreClips')assert(b.confirm===true,'请先确认找回隐藏记录');
  return job('核对本地成片',()=>inspectClips(op==='restoreClips'));
 }
 if(op==='exportSkipped'){
  assert(!recorder.active&&!uploads?.active,'请等待本次录制或投稿完成');
  assert(b.confirm===true,'请选择要单独导出的记录');
  const problem=exportProblem(row,distinctRows());
  assert(!problem,problem);
  assert(!estimatedRange(row)||b.confirmEstimated===true,'请先确认估算的起止时间');
  assert(!state.rows.some(p=>p.out&&p.segment===row.segment),'该片段已导出，请在成片列表查看');
  return job('单独导出 0%',()=>exportSkipped(row));
 }
 if(op==='repairOptions'||op==='rebuildClip'){
  assert(!recorder.active&&!uploads?.active&&row&&distinctRows().has(id)&&canRebuild(row),'请在空闲时选择一条可补剪的成片');
  if(op==='repairOptions')return repairOptions(row);
  assert(b.confirm===true,'请确认从原录像另存成片');
  return job('本地补剪',()=>rebuildClip(row,b));
 }
 if(op==='clearResults'){
  assert(b.confirm===true,'请先确认清空列表');
  assert(!recorder.active&&!uploads?.active,'任务进行中，请结束后再清空');
  const result=clearResults(state,uploads,b.scope);persist();
  logs=[];progress=null;batchUploads=[];lastRecording=null;notice=null;
  return result;
 }
 if(op==='obsLaunch'){
  assert(desktop,'请在桌面版启动 OBS，或手动打开 OBS Studio。');
  assert(!recorder.active&&!obsQuestion,'正在准备或进行录制，无需重复启动 OBS。');
  return desktop.call('obsLaunch',{});
 }
 if(op==='obsDownload'){
  assert(desktop,'请在浏览器访问 https://obsproject.com/zh-cn/download');
  return desktop.call('obsDownload',{});
 }
 if(op==='obsCheck'||op==='obsClear'){
  assert(!recorder.active,'正在录制，请结束后再操作。');
  if(lastRecording?.credentialError){
   if(notice?.message===lastRecording.error)notice=null;
   lastRecording=null;
  }
  busy=op==='obsCheck'?'测试 OBS 连接':'清除 OBS 密码';
  try{
   await obsCredential.ready();
   if(op==='obsClear')return obsCredential.clear();
   return await obsCredential.use(b,true,auth=>recorder.check(auth));
  }finally{busy=''}
 }
 if(op==='resetAreas'){
  assert(b.confirm===true,'请确认恢复默认标注');
  assert(!recorder.active,'请先结束练习');
  const next=defaultAreas();
  assert(next.layout34&&next.game&&next.result,'默认标注文件损坏');
  save(cfgPath,next);
  for(const key of Object.keys(cfg))delete cfg[key];
  Object.assign(cfg,next);
  return {ok:true};
 }
 if(op==='finish')return job('停止录制',()=>finish(uploadOnExit));
 assert(!recorder.active,'请先结束练习');
 if(op==='mark')return mark(b);
 if(op==='savePosting'){
  assert(!noUpload,'当前为仅本地模式，已禁用 B 站操作');
  const old=state.posting;
  state.posting=postingFields(b);
  try{persist()}catch(e){state.posting=old;throw e}
  return {...state.posting};
 }
 if((op==='scan'||op==='begin')&&b.upload===true&&b.autoPublish!==undefined){
  assert(state.uploadDefaults[op==='scan'?'offline':'record']&&state.publish.autoPublish===b.autoPublish,
   '自动上传或投稿方式已变化，请重新核对后开始');
 }
 if(op==='begin')return job('连接 OBS',()=>begin(b));
 if(op==='update')return job('同步曲库',update);
 if(op==='importCharts'){
  writableCatalog();
  const result=commitCatalog(catalog.importText(db,b.text));
  log('手工补录 · 新增 '+result.added+' 张，补充 '+result.updated+' 张，重复 '+result.duplicates+' 张');
  return result;
 }
 if(op==='scan'){
  const files=Array.isArray(b.files)?[...new Set(b.files.map(f=>String(f).trim()).filter(Boolean))]:[];
  assert(files.length,'请先选择录像');
  assert(!b.date||/^\d{4}-\d{2}-\d{2}$/.test(b.date),'日期无效');
  startBatch(files.length,b.upload);
  return job('离线处理',()=>processFiles(files,b.date,b.upload));
 }
 if(op==='login')return job('打开 B 站扫码登录',()=>uploads.login());
 if(op==='forget'){
  assert(desktop&&b.confirm===true,'请确认清除登录');
  saveSection('uploadDefaults',uploadDefaults());
  return job('清除助手登录',()=>uploads.clear());
 }
 if(op==='upload'){
  assert(!row?.cleared&&row?.out&&!phase(row),'请选择一条未上传的成片');
  assert(!row.mediaProblem,'请先核对本地文件或从原片补剪');
  assert(!row.audioWarning||b.acknowledgeSound===true,'请先确认这条成片的声音');
  verifyManualUpload([row],b);
  const {publish}=freezeOptions();
  if(row.audioWarning)publish.autoPublish=false;
  return job('准备上传',()=>dispatchClips([row],{publish,waitForLogin:b.waitForLogin===true,skipUncertain:true}));
 }
 if(op==='uploadSelected'){
  assert(b.confirm===true,'请先确认要上传的成片');
  const ids=b.ids;
  assert(Array.isArray(ids)&&ids.length&&ids.every(id=>typeof id==='string'&&id.trim()),'请勾选要上传的成片');
  assert(new Set(ids).size===ids.length,'所选成片有重复，请重新勾选');
  assert(!uploads.active&&!uploads.view.review,'请先完成当前上传并核对已上传稿件的表单');
  const candidates=selectableUploads(),rows=ids.map(id=>candidates.get(id));
  assert(rows.every(Boolean),'所选成片已变化或需要单独处理，请重新勾选。此次未上传任何文件。');
  verifyManualUpload(rows,b);
  const {publish}=freezeOptions();
  return job('准备上传所选的 '+rows.length+' 条成片',()=>
   dispatchClips(rows,{publish,selected:true,waitForLogin:true,skipUncertain:true}));
 }
 if(op==='resumeOne'){
  assert(!row?.mediaProblem,'请先检查成片文件，已暂停继续上传');
  assert(row?.out&&!row.cleared&&uploads.waiting.includes(row),'请选择一条尚未发送的排队成片');
  verifyManualUpload([row],b);
  return job('继续这条成片',()=>dispatchClips([row],{resume:true,single:true,skipUncertain:true}));
 }
 if(op==='resume'){
  const candidates=selectableUploads(),rows=uploads.waiting.filter(r=>candidates.get(r.id)===r);
  assert(rows.length,'没有可批量继续的成片。已允许重传的成片请单独点「继续这条」。');
  verifyManualUpload(rows,b);
  return job('继续上传队列',()=>dispatchClips(rows,{resume:true,skipUncertain:true}));
 }
 if(op==='retry')return uploads.reset(row,b.confirm);
 if(op==='handled')return uploads.handled(row);
 if(op==='verify')return job('复核原投稿页',()=>verifyClip(row));
 if(op==='refill'){
  assert(b.confirm===true,'请先确认在原投稿窗口补填信息');
  return job('补填原稿件信息',()=>verifyClip(row,{refill:true}));
 }
 if(op==='daily')return report();
 if(op==='new'){
  let f=media(b.f),d=await info(f),at=+b.t;
  assert(at>=0&&at<=d,'结算时间无效');
  const source=players.sourceId(f),layout=players.layout(state.player),segment=players.segmentId(source,{at},layout);
  assert(!state.rows.some(r=>r.out&&r.source===source&&Math.abs(at-r.at)<4),'该片段已导出');
  row={id:uid(),f,d,at,source,layout,segment,date:b.date||fmt(fs.statSync(f).mtime),title:'手动补录',start:Math.max(0,at-150),end:Math.min(at+3,d),lamp:-1,prev:-1};
  state.rows.push(row);persist();return row.id;
 }
 if(op==='skip'&&row&&!row.out){row.skip=true;persist();return}
 if(op==='bind'&&row&&!row.cleared){
  bind(row,b);
  const options=freezeOptions();
  if(status(row)==='保留')job('导出视频',async()=>{
   await cut(row,undefined,options);
   if(row.out&&!row.audioWarning&&!noUpload&&!stop&&b.upload===true)await dispatchClips([row],{publish:options.publish,automatic:true,skipUncertain:true});
  });
  else log('已处理 · '+status(row));
  return;
 }
 throw Error('操作无效');
}
function initCatalog(){
 if(db.length||!fs.existsSync('iidx34.json'))return;
 let rows=read('iidx34.json');let list=[];
 for(let [id,title,artist,genre,version,gameID,packed] of rows){
  let levels=packed.match(/\.|[a-z0-9]{4}/g);
  assert(levels?.length===9,'离线曲库损坏');
  levels.forEach((s,i)=>{if(s!=='.'){
   let n=parseInt(s,36),chart=charts[i];list.push({key:'S'+id+'-'+chart,title,artist,genre,version,gameID,chart,level:Math.floor(n/10000),notes:n%10000});
  }});
 }
 assert(list.length>=12000,'离线谱面不全');commitCatalog(catalog.merge([],list));
}
const server=http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
 if('http://'+req.headers.host!==origin){res.writeHead(403);res.end();return}
 if(req.method==='GET'&&req.url==='/mascot.png'){
  res.writeHead(200,{'Content-Type':'image/png'});res.end(fs.readFileSync(path.join(__dirname,'mascot.png')));return;
 }
 if(req.method==='GET'&&req.url==='/'+token){
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end(html);return;
 }
 if(req.method!=='POST'||req.url!=='/'+token||req.headers.origin!==origin||req.headers['content-type']!=='application/json'){res.writeHead(403);res.end();return}
 res.setHeader('Content-Type','application/json;charset=utf-8');
 try{
  let data='';req.setEncoding('utf8');for await(let s of req){data+=s;assert(data.length<2000000,'请求太大')}
  res.end(JSON.stringify({value:await act(JSON.parse(data))}));
 }catch(e){res.end(JSON.stringify({error:e.message}))}
});
function start(){
 server.on('error',()=>console.error('服务启动失败，检查是否已经打开或端口 37942 被占用。'));
 server.listen(testCase?0:37942,'127.0.0.1',()=>{
  origin='http://127.0.0.1:'+server.address().port;
  const url=origin+'/'+token+(process.env.IIDX_NO_UPLOAD==='1'?'#practice':'');console.log(url);
  try{initCatalog()}catch(e){log(e.message)}
  if(!db.length)job('首次建立曲库',update);
  if(!process.env.IIDX_HEADLESS)cp.spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true});
 });
}

const html=desktop?'':fs.readFileSync(path.join(__dirname,'workbench.html'),'utf8');
if(require.main===module){
 if(desktop){
  initCatalog();
  desktop.start({act,closed:id=>submission.closed(id),safety:()=>({recording:recorder.active,busy,active:!!uploads?.active})});
 }else start();
}
else module.exports={act,view,scan:scanDirect,scene,inspect,readResult,extractResult,mark,state,cfg,get db(){return db},report,cut,status,decide,tracker,recognize,frame,gray,values,similarity,meta,close:closeOCR};
