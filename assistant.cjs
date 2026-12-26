
const {refine,checkOutput,frameAt,CUT_VERSION}=require('./boundaries.cjs');
const {nextOutput,encodePlan}=require('./export.cjs');

const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
const charts=['SPB','SPN','SPH','SPA','SPL','DPN','DPH','DPA','DPL'];
function build(songs,sp,dp){
 const by=new Map(songs.map(s=>[s.id,s])), dict=new Map();
 for(const [prefix,list] of [['SP',sp],['DP',dp]])for(const c of list){
  if(!c.versions.some(v=>String(v)==='34')) continue;
  const s=by.get(c.songID),chart=prefix+({BEGINNER:'B',NORMAL:'N',HYPER:'H',ANOTHER:'A',LEGGENDARIA:'L'})[c.difficulty];
  if(!s||!charts.includes(chart)||!c.levelNum)continue;
  const key=s.id+'-'+chart;
  if(!dict.has(key)||c.isPrimary)dict.set(key,{key,title:s.title,artist:s.artist,genre:s.data.genre,version:s.data.displayVersion,chart,level:c.levelNum,notes:c.data.notecount,gameID:c.data.inGameID,alias:[...s.altTitles,...s.searchTerms]});
 }
 return [...dict.values()];
}
function decide(r,h){
 if(r.dan)return r.pass===true?'保留':'未合格';
 if(![1,2,3].includes(r.lamp))return r.lamp===0?'未白':'核对灯色';
 if(!r.key||!charts.includes(r.chart)||!(r.level>=1&&r.level<=12))return '核对谱面';
 if(r.lamp<3&&![11,12].includes(r.level))return '等级不符';
 let old=Math.max(h[r.key]??-1,r.prev??-1);
 if(old>=r.lamp)return '没有升灯';
 if(old<0)return '确认旧灯';
 return '保留';
}
function distance(a,b){
 let d=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  let t=[i];for(let j=1;j<=b.length;j++)t.push(Math.min(t[j-1]+1,d[j]+1,d[j-1]+(a[i-1]!==b[j-1]?1:0)));
  d=t;
 }return d[b.length];
}
function matchTitle(raw,chart,db){
 let a=norm(raw);if(!a||!chart)return {};
 let best=Infinity,next=Infinity,song;
 for(let s of db)if(s.chart===chart){
  let b=norm(s.title),n=distance(a,b)/Math.max(a.length,b.length);
  if(n<best){next=best;best=n;song=s}else next=Math.min(next,n);
 }
 return best<=.38?{song,exact:best===0&&next>0&&a.length>=2}:{};
}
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
   if(!run||t-run.last>8||run.kind!==state)run={start:t,kind:state,n:0,last:t};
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
const {meta,DeliveryQueue,phase,labels,newExports}=require('./bili.cjs');
const testMode=process.env.IIDX_TEST;
const obsTest=testMode==='obs';
const testCase=obsTest?process.env.IIDX_OBS_CASE||'':'';
if(testCase&&!/^[a-z0-9_-]{1,32}$/i.test(testCase))throw Error('测试目录名称无效');
const root=testMode?path.join(__dirname,'test',['check','v2','v3','obs'].includes(testMode)?testMode:'',testCase?'cases':'',testCase):desktop?path.resolve(process.env.IIDX_DATA):__dirname;
const noUpload=!!testMode||process.env.IIDX_NO_UPLOAD==='1';
const obsPort=obsTest?44656:4455;
fs.mkdirSync(path.join(root,'clips'),{recursive:true});process.chdir(root);
const read=(f,d)=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):d;
function save(f,x){fs.writeFileSync(f+'.tmp',JSON.stringify(x));fs.renameSync(f+'.tmp',f)}
if(fs.existsSync('practice.json'))fs.copyFileSync('practice.json','practice.previous.json');
if(desktop&&!fs.existsSync('areas.json'))fs.copyFileSync(path.join(__dirname,'areas.json'),'areas.json',fs.constants.COPYFILE_EXCL);
const state=read('practice.json',{history:{},rows:[],done:{},pending:[]}),cfg=read('areas.json',{}),persist=()=>save('practice.json',state);
let db=read(desktop&&fs.existsSync('songs.json')?'songs.json':path.join(__dirname,'songs.json'),[]),busy='',logs=[],ocr,scanChild,stop=false,browser;
const log=m=>{logs.push(new Date().toLocaleTimeString()+'  '+m);if(logs.length>60)logs.shift();console.log(m)};
const assert=(b,m)=>{if(!b)throw Error(m)};
const fmt=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex').slice(0,20);
const uid=()=>crypto.randomUUID();
async function update(){
 let out=[];
 for(let name of ['songs-iidx','charts-iidx-sp','charts-iidx-dp']){
  let file=name+'.json';log('读取 '+file);
  if(fs.existsSync(file)){out.push(read(file));continue}
  let res=await fetch('https://raw.githubusercontent.com/zkldi/Tachi/main/db/seeds/'+file,{signal:AbortSignal.timeout(90000)});
  assert(res.ok,'曲库请求失败 '+res.status);out.push(await res.json());
 }
 let next=build(...out);
 for(let prefix of ['SP','DP'])assert(next.filter(s=>s.chart.startsWith(prefix)).length>3000,'34 代数据不全，保留原库');
 save('songs.json',next);db=next;log('曲库已更新，共 '+new Set(db.map(d=>d.key.split('-')[0])).size+' 首，'+db.length+' 张谱面');
}
const types=['game','result','stage','pass','lamp0','lamp1','lamp2','lamp3','old0','old1','old2','old3',...charts,'title','dj','score','bp','rank'];
const field=k=>['title','dj','score','bp','rank'].includes(k);
function media(f){
 f=String(f||'').trim().replace(/^"|"$/g,'');
 assert(/^[a-z]:[\\/]/i.test(f)&&/\.(mp4|mkv|mov|flv|ts|m4v|webm)$/i.test(f)&&fs.statSync(f).isFile(),'请填写本机录像完整路径');return f;
}
const run=(exe,args)=>new Promise((resolve,reject)=>cp.execFile(exe,args,{encoding:'buffer',maxBuffer:48*1024*1024,windowsHide:true},(err,res,stderr)=>err?reject(Error((stderr?.toString()||err.message).slice(-450))):resolve(res)));
async function info(f){
 let dur=Number((await run(probe,['-v','error','-show_entries','format=duration','-of','csv=p=0',f])).toString().trim());
 assert(dur>0,'无法读取时长');return dur;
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
 if(!a){delete cfg[k];save('areas.json',cfg);return}
 assert(a.length===4&&a.every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&a[2]>.009&&a[3]>.009&&a[0]+a[2]<=1.001&&a[1]+a[3]<=1.001,'选区太小');
 let W=['game','result','pass','stage'].includes(k)?640:1920,H=W*9/16;
 let sample=field(k)?[]:values(gray(PNG.sync.read(await frame(media(f),t,W))),W,H,a);
 assert(field(k)||similarity(sample,sample)>.99,'请框有明显图案的区域');cfg[k]={a,sample};save('areas.json',cfg);
}
async function ocrWorker(){
 const langPath=path.join(root,'ocr');
 fs.mkdirSync(langPath,{recursive:true});
 for(let lang of ['jpn','eng']){
  const file=lang+'.traineddata.gz';
  fs.copyFileSync(path.join(__dirname,'node_modules/@tesseract.js-data',lang,'4.0.0_best_int',file),path.join(langPath,file));
 }
 return require('tesseract.js').createWorker('jpn+eng',1,{langPath,cacheMethod:'none'});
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


function status(r){
 if(r.out)return noUpload?'已导出':labels[phase(r)]||'待上传';
 if(r.skip)return '已忽略';
 let x=decide(r,state.history);
 if(!r.ok&&r.start===0)return '核对起止';
 if(['等级不符','没有升灯','未白'].includes(x))return x;
 if(!r.ok)return '核对起止';
 if(!r.sure)return '核对识别';
 return x;
}
async function inspect(f,d,hit,day){
 let {at,start,end,pass,ok}=hit;
 let pic=await frame(f,at),im=PNG.sync.read(pic),g=gray(im),choose=keys=>pick(g,1920,1080,keys,.87,.045)[0];
 let row={id:uid(),f,date:day,d,at,start:+start.toFixed(2),end:+Math.min(end+.24,d).toFixed(2),ok,pass,sure:false,prev:-1,lamp:-1};
 let found;
 if(!pass&&cfg.layout34){
  found=require('./vision.cjs').identify(im,db,values,similarity,gray);
  // A known chart can later earn a different lamp. Check the user's own EX/FC
  // and previous-lamp samples even when the title already has a strong match.
  if(found){
   for(const [key,prefix] of [['lamp','lamp'],['prev','old']]){
    const [sample]=pick(g,1920,1080,[0,1,2,3].map(i=>prefix+i),.92,.06);
    if(!sample)continue;
    const value=Number(sample.slice(-1));
    if(found[key]>=0&&found[key]!==value)found.conflict=true;
    else found[key]=value;
   }
   if(found.key)return Object.assign(row,found,{sure:found.lamp>=0&&!found.conflict});
  }
 }
 if(pass){
  row.dan=(await recognize(im,'rank'))||'段位认定';row.sure=true;
 }else{
  let l=choose(['lamp0','lamp1','lamp2','lamp3']),p=choose(['old0','old1','old2','old3']);
  row.lamp=l?+l.slice(-1):-1;row.prev=p?+p.slice(-1):-1;
  row.chart=choose(charts);row.title=await recognize(im,'title');
  if(found){
   for(let k of ['lamp','prev'])if(found[k]>=0)row[k]=found[k];
   if(found.chart)row.chart=found.chart;
   row.notes=found.notes;
  }
  const candidates=found?.notes?db.filter(s=>s.notes===found.notes):db;
  let {song,exact}=matchTitle(row.title,row.chart,candidates);
  if(!song&&found?.notes){song=matchTitle(row.title,row.chart,db).song;exact=false}
  if(process.env.IIDX_DEBUG)console.log('OCR',row.title,row.chart,row.notes,song?.title,exact);
  if(song)Object.assign(row,{title:song.title,key:song.key,chart:song.chart,level:song.level});
  row.sure=!!(exact&&found?.notes&&song?.notes===found.notes&&found.lamp>=0&&found.chart===song.chart)||!!(exact&&l&&cfg.lamp1&&cfg.lamp2&&cfg.lamp3&&charts.filter(c=>cfg[c]).length>=2);
  if(found?.conflict)row.sure=false;
  for(let k of ['dj','score','bp'])row[k]=found?.[k]||await recognize(im,k,k!=='dj');
  if(!row.title)row.title='待确认';
 }
 return row;
}
async function scan(f,date,waitedForGame=0){
 f=media(f);let d=await info(f),st=fs.statSync(f),key=hash([f,st.size,st.mtimeMs,JSON.stringify(cfg),CUT_VERSION].join('|'));
 assert((cfg.result&&cfg.game)||(cfg.pass&&cfg.stage),'先标注游戏和结算区域，或段位游戏和合格区域');
 assert(!state.done[key],'此录像已扫描，标注改变后可重扫');
 let hits=[],tick=tracker(r=>hits.push(r)),n=0,pixels=640*360;
 let proc=scanChild=cp.spawn(ff,['-v','error','-threads','10','-i',f,'-an','-vf','fps=2,scale=640:360:flags=bilinear,format=gray','-f','rawvideo','pipe:1'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 let err='';proc.stderr.on('data',b=>err=(err+b).slice(-300));
 const rc=new Promise(resolve=>{proc.once('error',e=>{err=e.message;resolve(-1)});proc.once('close',resolve)});
 let buf=Buffer.alloc(pixels),used=0;
 for await(let chunk of proc.stdout){
  for(let i=0;i<chunk.length;){
   let size=Math.min(pixels-used,chunk.length-i);chunk.copy(buf,used,i,i+size);used+=size;i+=size;
   if(used===pixels){
    let [type,q]=pick(buf,640,360,['pass','result'],cfg.layout34 ? .73 : .81);
    if(!type)[type,q]=pick(buf,640,360,['stage','game'],.81,.01);
    tick(.25+n/2,type,q);used=0;n++;
    if(n%20===0)busy='分析录像 '+Math.min(100,Math.floor(n*50/d))+'% · 已找到 '+hits.length+' 次结算';
   }
  }
 }
 let code=await rc;scanChild=null;assert(!stop,'已停止');assert(code===0&&n>0,'解码失败 '+err);const tail=tick(d+10,'eof');if(tail&&tail.n>=12)log('录像末段从 '+tail.start+' 秒起未找到结算，未自动导出');
 log('共发现 '+hits.length+' 次结算');
 for(let [i,h] of hits.entries()){
  busy='读取成绩 '+(i+1)+' / '+hits.length;assert(!stop,'已停止');
  if(state.rows.some(r=>r.f===f&&r.d===d&&Math.abs(r.at-h.at)<4&&(r.out||r.confirmed)))continue;
  let row=await inspect(f,d,h,date||fmt(st.mtime));
  if(!h.pass&&cfg.layout34){
   busy='定位黑屏与转场 '+(i+1)+' / '+hits.length;
   Object.assign(row,await refine(f,d,h));
   if(i===0)checkWaitingScreen(row,waitedForGame);
   if(row.edit.warning)log(row.title+' · '+row.edit.warning);
   assert(!stop,'已停止');
  }
  log([row.title||row.dan,row.chart,row.start.toFixed(3)+'–'+row.end.toFixed(3)+' 秒',status(row)].join('  '));
  state.rows=state.rows.filter(r=>!(r.f===f&&r.d===d&&Math.abs(r.at-h.at)<4));
  state.rows.push(row);persist();
  if(status(row)==='保留'&&testMode!=='check'&&!(testMode&&process.env.IIDX_DRY_RUN))await cut(row);
 }
 if(hits.length)state.done[key]=true;
 persist();log(hits.length?'扫描结束，检查待核对项':'没有识别到结算，请检查模板，或用手动补录');
}
async function cut(r){
 assert(!r.out&&status(r)==='保留','暂不满足剪辑条件');
 assert(r.start>=0&&r.end>r.start&&r.end<=r.d+.1&&r.start<=r.at&&r.end>=r.at,'起止时间需包含结算帧');
 const m=meta(r),{base,file:out,tmp}=nextOutput('clips',m.title),source=media(r.f);
 log('导出 '+m.title);
 const audio=!!(await run(probe,['-v','error','-select_streams','a:0','-show_entries','stream=index','-of','csv=p=0',source])).toString().trim();
 const {args,duration}=encodePlan(r,source,tmp,audio);
 await run(ff,args);
 assert(Math.abs(await info(tmp)-duration)<.12,'导出时长异常，未写入灯表');
 const warning=await checkOutput(tmp,r.edit,audio);
 if(warning){
   r.ok=false;r.edit.warning=warning+'，请重新核对起止时间';
   log(m.title+' · '+r.edit.warning+'。未更新灯表。');persist();return;
 }
 assert(!fs.existsSync(out)&&!fs.existsSync(base+'.json'),'同名成片已存在，保留临时文件');
 fs.renameSync(tmp,out);save(base+'.json',m);r.out=out;r.mediaBytes=fs.statSync(out).size;
 if(!r.dan)state.history[r.key]=r.lamp;
 persist();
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
   assert([0,1,2,3].includes(r.lamp)&&[-1,0,1,2,3].includes(r.prev),'灯色无效');
   if(r.prev>=0)state.history[r.key]=Math.max(r.prev,state.history[r.key]??-1);
 }
 Object.assign(row,r);persist();
}
function history(t){
 let entries=[];
 for(let line of t.trim().split(/\r?\n/)){
  let [title,chart,l,...rest]=line.split('\t').map(x=>x.trim());
  let songs=db.filter(x=>(x.title===title||x.key===title)&&x.chart===chart);
  assert(!rest.length&&songs.length===1&&/^[0123]$/.test(l),'请核对曲名、谱面和灯色，未导入 '+line);
  entries.push([songs[0].key,Number(l)]);
 }
 for(let [k,v] of entries)state.history[k]=Math.max(state.history[k]??-1,v);
 persist();log('导入 '+entries.length+' 条旧灯');
}
function report(){
 const days={};
 for(let r of state.rows){
  let a=days[r.date]??={结算:0,白灯:0,硬白:0,全连:0,合格:0,成片:0};
  a.结算++;
  if(r.dan&&r.pass)a.合格++;else if(r.lamp>0)a[['','白灯','硬白','全连'][r.lamp]]++;
  if(r.out)a.成片++;
 }
 fs.writeFileSync('daily.csv','\ufeff日期,检测结算,HC,EXHC,FC,段位合格,已剪视频\r\n'+Object.keys(days).sort().map(d=>[d,...Object.values(days[d])].join(',')).join('\r\n'));
 return days;
}


const host=async(command,args)=>{
 assert(!noUpload,'当前为仅本地模式，已禁用 B 站操作');
 if(desktop)return desktop.call(command,args);
 if(!browser)browser=new (require('./bili-browser.cjs').BiliWindow)({onClose:id=>uploads?.closed(id)});
 return browser.call(command,args);
};
const uploads=noUpload?null:new DeliveryQueue({
 state,root,save:persist,meta,log,host,progress:text=>busy=text,receipts:read('upload-receipts.json',[])
});
const snapshot=()=>new Set(state.rows.filter(r=>r.out).map(r=>r.id));
const {Recording,waitForFile,checkWaitingScreen}=require('./recording.cjs');
let uploadOnExit=false,lastRecording=null;
const recorder=new Recording({port:obsPort,log,onInterrupted:notice=>{lastRecording=notice},onExit(){
 if(!busy)job('游戏退出，正在停止录制',()=>finish(uploadOnExit));
}});
async function begin({password,exe,upload}){
 lastRecording=null;
 uploadOnExit=!noUpload&&upload===true;
 try{await recorder.start({password,exe})}
 catch(e){lastRecording={error:e.message};throw e}
}
async function finish(upload){
 const before=snapshot();
 let f;
 try{
  const waitedForGame=recorder.waitedForGame;
  f=await recorder.stop();
  lastRecording={file:f};
  log('整场源文件 '+f);busy='等待 OBS 写入录像';
  await waitForFile(f,info);
  if(stop)throw Error('已取消处理，原录像已保留');
  busy='分析整场录像';await scan(f,undefined,waitedForGame);
  const rows=state.rows.filter(r=>r.f===f);
  const exported=rows.filter(r=>r.out).length;
  const review=rows.filter(r=>!r.out&&/核对|确认|保留/.test(status(r))).length;
  lastRecording={file:f,total:rows.length,exported,review};
  log('本场处理完成 · '+rows.length+' 次结算 · 导出 '+exported+' 首 · 待核对 '+review+' 条');
 }catch(e){
  lastRecording={file:f,error:e.message};throw e;
 }
 if(!noUpload&&!stop&&upload===true)await uploads.dispatch(newExports(state.rows,before));
}
function job(name,fn){
 assert(!busy,'正在执行其他操作');busy=name;stop=false;
 Promise.resolve().then(fn).catch(e=>log('未完成 '+e.message)).finally(async()=>{
  if(ocr){await ocr.terminate().catch(()=>{});ocr=null}
  busy='';report();
 });
}


const token=crypto.randomBytes(24).toString('hex');
let origin;
function view(){
 return {busy,desktop:!!desktop,delivery:uploads?.view,uploadOnExit:recorder.active&&uploadOnExit,owner:recorder.active,recording:recorder.view(),lastRecording,noUpload,obsPort,logs,areas:Object.keys(cfg),count:db.length,known:Object.keys(state.history).length,rows:state.rows.slice().reverse().map(r=>({...r,status:status(r),phase:phase(r),pageOpen:uploads?.windows.has(r.id),meta:r.out?meta(r):null}))};
}
async function act(b){
 let {op,id}=b,row=state.rows.find(r=>r.id===id);
 if(noUpload){
  assert(!['upload','login','retry','resume','pause','verify','handled','focus','forget'].includes(op),'当前为仅本地模式，已禁用 B 站操作');
  b.upload=false;
 }
 if(op==='view')return view();
 if(op==='selfcheck'&&desktop&&noUpload&&process.env.IIDX_SELFTEST==='1'){
  const tmp=path.join(root,'check.mp4');
  await run(ff,['-v','error','-n','-f','lavfi','-i','color=black:s=320x180:r=30:d=1','-c:v','h264_nvenc','-preset','p5',tmp]);
  const duration=await info(tmp),im=PNG.sync.read(await frame(tmp,0,320));
  assert(duration>.95&&im.width===320&&im.height===180,'视频自检失败');
  const worker=await ocrWorker();
  await worker.terminate();
  return {ok:true,charts:db.length,areas:Object.keys(cfg).length,obsPort,noUpload,ffmpeg:true,nvenc:true,ffprobe:true,ocr:['jpn','eng']};
 }
 if(op==='list')return db.map(({key,title,artist,chart,level,notes})=>({key,title,artist,chart,level,notes}));
 if(op==='image')return (await frame(media(b.f),+b.t,960,b.tail===true)).toString('base64');
 if(op==='info')return info(media(b.f));
 if(op==='open')return void cp.spawn('explorer.exe',[path.resolve('clips')],{windowsHide:true});
 if(op==='openData')return void cp.spawn('explorer.exe',[root],{windowsHide:true});
 if(op==='cancel'){assert(!uploads?.active,'上传时请使用本条后暂停');stop=true;scanChild?.kill();return}
 if(op==='pause')return uploads.pause();
 if(op==='focus')return uploads.focus(row);
 assert(!busy,'任务执行中，请稍后再试');
 if(op==='finish')return job('停止录制',()=>finish(uploadOnExit));
 assert(!recorder.active,'请先结束练习');
 if(op==='mark')return mark(b);
 if(op==='begin')return job('连接 OBS',()=>begin(b));
 if(op==='update')return job('同步曲库',update);
 if(op==='scan')return job('离线处理',async()=>{
  const before=snapshot();
  for(let f of b.files){if(stop)break;try{await scan(f,b.date)}catch(e){log(f+' '+e.message)}}
  if(!stop&&!noUpload&&b.upload===true)await uploads.dispatch(newExports(state.rows,before));
 });
 if(op==='login')return job('打开 B 站扫码登录',()=>uploads.login());
 if(op==='forget'){
  assert(desktop&&b.confirm===true,'请确认清除登录');
  return job('清除助手登录',()=>uploads.clear());
 }
 if(op==='upload'){
  assert(row?.out&&!phase(row),'请选择一条未上传的成片');
  return job('准备上传',()=>uploads.dispatch([row]));
 }
 if(op==='resume')return job('继续上传队列',()=>uploads.dispatch(uploads.waiting,{resume:true}));
 if(op==='retry')return uploads.reset(row,b.confirm);
 if(op==='handled')return uploads.handled(row);
 if(op==='verify')return job('复核原投稿页',()=>uploads.verify(row));
 if(op==='history')return history(b.text);
 if(op==='daily')return report();
 if(op==='new'){
  let f=media(b.f),d=await info(f),at=+b.t;
  assert(at>=0&&at<=d,'结算时间无效');
  row={id:uid(),f,d,at,date:b.date||fmt(fs.statSync(f).mtime),title:'手动补录',start:Math.max(0,at-150),end:Math.min(at+3,d),lamp:-1,prev:-1};
  state.rows.push(row);persist();return row.id;
 }
 if(op==='skip'&&row&&!row.out){row.skip=true;persist();return}
 if(op==='bind'&&row){
  bind(row,b);
  if(status(row)==='保留')job('导出视频',async()=>{
   await cut(row);
   if(row.out&&!noUpload&&!stop&&b.upload===true)await uploads.dispatch([row]);
  });
  else log('已核对 · '+status(row));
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
 assert(list.length>=12000,'离线谱面不全');db=list;save('songs.json',db);
}
const server=http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
 if('http://'+req.headers.host!==origin){res.writeHead(403);res.end();return}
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
  desktop.start({act,closed:id=>uploads?.closed(id),safety:()=>({recording:recorder.active,busy,active:!!uploads?.active})});
 }else start();
}
else module.exports={scan,inspect,mark,state,cfg,db,report,cut,status,decide,tracker,recognize,frame,gray,values,similarity,meta,close:async()=>ocr?.terminate()};
