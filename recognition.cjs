'use strict';
const {PNG}=require('pngjs');

// Samples are small intensity features of result labels, never full screenshots.
// The two boxes share the same lettering, including when HC/EXC moves to the left.
const boxes={prev:[202,414,150,26],lamp:[364,414,150,26],record:[514,414,48,26],scoreRecord:[514,550,48,26],
 chart:[702,1034,162,26],mode:[928,1038,64,24]};
function signature(im,box,dx=0,dy=0){
 const [x,y,w,h]=boxes[box],a=Buffer.alloc(w*h/4);
 let i=0;
 for(let v=0;v<h;v+=2)for(let u=0;u<w;u+=2){
  let p=((v+y+dy)*im.width+x+u+dx)*4,n=0;
  for(let offset of [0,4,4*im.width,4*im.width+4]){
   const k=p+offset;
   n+=Math.max(im.data[k],im.data[k+1],im.data[k+2]);
  }
  a[i++]=n>>2;
 }
 return a;
}
// Keep the three historical high lamps stable. Zero was "not white" in old
// saves; its precise meaning requires the accompanying label.
const kinds={'NO PLAY':0,FAILED:0,'A-CLEAR':-4,'E-CLEAR':-3,CLEAR:-2,'H-CLEAR':1,'EXH-CLEAR':2,'FULL COMBO':3};
const extra=Object.fromEntries(Object.entries(require('./result-features.json')).map(([k,s])=>[k,require('node:zlib').inflateSync(Buffer.from(s,'base64'))]));
let refs;
function classify(im,box,similarity,dx=0,dy=0,wide=false){
 if(!refs){
  refs=Object.fromEntries(Object.entries(require('./clear-types.json')).map(([k,arr])=>[k,arr.map(([s,v])=>[s,Buffer.from(v,'base64')])]));
  refs.mode.push(['DP',extra.mode]);
  refs.lamp.push(['FULL COMBO',extra.combo]);
 }
 const ref=refs[box==='prev'?'lamp':box==='scoreRecord'?'record':box],scores=new Map();
 // The difficulty name is centred with its level. A single digit and
 // double digit level have different horizontal positions on this ribbon.
 const range=box==='chart'?29:box==='mode'?3:wide?3:1;
 for(let x=-range;x<=range;x++)for(let y=-1;y<=1;y++){
  const sample=signature(im,box,dx+x,dy+y);
  for(const [label,feature] of ref)
   scores.set(label,Math.max(scores.get(label)??-1,similarity(sample,feature)));
 }
 // H-, E- and A-CLEAR share most of their pixels. Resolve near ties only
 // inside this family, and only when the corresponding glyph also matched.
 if((box==='prev'||box==='lamp')&&wide){
  const [x,y,w,h]=boxes[box];
  let r=0,g=0,b=0,n=0;
  for(let j=4;j<h-4;j++)for(let i=18;i<w-18;i++){
   const p=4*((y+j+dy)*im.width+x+i+dx),a=im.data[p],c=im.data[p+1],d=im.data[p+2];
   if(Math.max(a,c,d)>159){r+=a;g+=c;b+=d;n++}
  }
  const colour=n>140&&(r-Math.max(g,b)>n*44?'H-CLEAR':b-Math.max(r,g)>n*34?'A-CLEAR':
   g-r>n*22&&g-b>n*45?'E-CLEAR':'');
  if(colour&&scores.get(colour)>.73)
   for(const s of ['H-CLEAR','A-CLEAR','E-CLEAR'])if(s!==colour)scores.set(s,scores.get(s)-.15);
 }
 const [[label,score],[,second]=['',-1]]=[...scores].sort((a,b)=>b[1]-a[1]);
 return {label,score,gap:score-second};
}
function readLabels(im,sim,layout){
 const match=name=>{
  const [x,y,w,h]=boxes[name];
  const offset=layout?(y>1000?layout.footer:layout.offset(x+w/2,y+h/2)):{x:0,y:0};
  return classify(im,name,sim,offset.x,offset.y,!!layout);
 };
 const prev=match('prev'),lamp=match('lamp'),record=match('record'),scoreRecord=match('scoreRecord'),chart=match('chart'),mode=match('mode');
 const name=r=>r.score>=.78&&r.gap>=.06?r.label:'';
 const prevKind=name(prev),lampKind=name(lamp);
 const style=mode.score>=.78&&mode.gap>=.12?mode.label:'';
 return {prevKind,lampKind,prev:kinds[prevKind]??-1,lamp:kinds[lampKind]??-1,
  stamp:record.label==='new'&&record.score>=.70&&record.gap>.3,
  scoreStamp:scoreRecord.label==='new'&&scoreRecord.score>=.70&&scoreRecord.gap>.3,
  mode:style,chart:style&&chart.score>=.78&&chart.gap>=.09?style+chart.label:''};
}

const fold=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[иη]/g,'n')
 .replace(/[十＋]/g,'+').replace(/〇/g,'0');
const norm=s=>fold(s).replace(/[\s\p{P}\p{S}]/gu,'');
const symbolic=s=>fold(s).replace(/\s/g,'').replace(/≡/g,'=');
function distance(a,b){
 let d=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  let t=[i];for(let j=1;j<=b.length;j++)t.push(Math.min(t[j-1]+1,d[j]+1,d[j-1]+(a[i-1]!==b[j-1]?1:0)));
  d=t;
 }return d[b.length];
}
function similarity(a,b){
 if(!a||!b)return 0;
 if(a===b)return 1;
 if(Math.min(a.length,b.length)<3||Math.min(a.length,b.length)<.48*Math.max(a.length,b.length))return 0;
 return 1-distance(a,b)/Math.max(a.length,b.length);
}
function titleScore(input,song){
 const a=norm(input),special=symbolic(input);
 if(!a)return special.length>=2&&special===symbolic(song.title)?1:0;
 let score=similarity(a,norm(song.title));
 // The arcade's infinity glyph often reads as two joined lower-case o's.
 if(String(song.title).includes('∞'))score=Math.max(score,similarity(a,norm(song.title.replaceAll('∞','oo'))));
 for(const alias of song.alias||[]){
  const b=norm(alias);
  if(b.length>=2&&a===b)score=1;
 }
 return score;
}
function artistScore(raw,expected){
 const a=norm(raw),b=norm(expected);
 if(!a||!b)return 0;
 let score=similarity(a,b);
 // A featured vocalist can be written in a different script. Compare the
 // credited lead separately only if both strings explicitly contain a feature.
 const [lead,guest]=a.split('feat'),[target,other]=b.split('feat');
 if(guest&&other&&lead===target&&target.length>=4)score=Math.max(score,.91);
 if(a.length<3&&score===1)return .84;
 return score;
}
function matchSong({title='',artist='',notes,chart},db){
 if(!chart||!Number.isInteger(notes)||notes<=0)return {};
 const candidates=db.filter(s=>s.chart===chart&&s.notes===notes);
 if(!candidates.length)return {};
 const scores=candidates.map(song=>{
  const t=titleScore(title,song),a=artistScore(artist,song.artist);
  const name=norm(title),enough=name.length>=2||(!name&&symbolic(title).length>=2);
  const byName=enough&&(t===1||(name.length>=5&&t>=.74)||(name.length>=8&&t>=.68));
  const byArtist=a>=.9||(a>=.86&&norm(artist).length>=7)||(a>=.8&&t>=.42);
  const reliable=byName||byArtist||t>=.6&&a>=.66;
  const score=Math.max(t,a*.95)+Math.min(t,a)*.38;
  return {song,score,reliable,t,a,method:byName?(t===1?'title':'similar'):'artist'};
 }).sort((a,b)=>b.score-a.score);
 const [best,next]=scores;
 if(!best||next&&best.score-next.score<.115)return {};
 // An exactly readable title on a different chart outweighs a coincidental
 // artist match. A bad chart read must not silently select another song.
 if(best.t!==1&&db.some(s=>s.notes===notes&&s.chart!==chart&&titleScore(title,s)===1))return {};
 // Refuse contradicting fields even if their weighted scores were far apart.
 if(scores.some(s=>s!==best&&(s.t===1||s.a===1&&best.a<.6)))return {};
 if(!best.reliable){
  // Only a hint. A second frame with the same independent match is required
  // for a long, partly faded Japanese title. Never accept NOTES by itself.
  const name=norm(title),target=norm(best.song.title);
  if(best.t>=.56&&name.length>=10&&target.length>=10&&/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(name)){
   for(let i=0;i<=name.length-4;i++){
    if(target.includes(name.slice(i,i+4)))return {hint:best.song};
   }
  }
  return {};
 }
 return {song:best.song,method:best.method};
}

// Trim empty side margins before scaling. Bright result backgrounds can
// otherwise appear to OCR as a continuous line of text. A percentile-adjusted
// threshold also works through the fade at the end of a result page.
function textImage(im,key,custom,variant=0){
 const [x,y,w,h]=custom||({title:[540,958,840,36],artist:[540,998,840,31],
   lamp:[364,412,148,30],prev:[202,412,148,30]})[key];
 const pixels=new Uint8Array(w*h),hist=new Uint32Array(256);
 let k=0;
 for(let i=0;i<h;i++)for(let j=0;j<w;j++){
  const p=4*((y+i)*im.width+x+j);
  let r=im.data[p],g=im.data[p+1],b=im.data[p+2];
  const c=key==='artist'?Math.min(r,g,b):key==='title'?(variant===2?Math.min(r,g,b):variant===3?Math.max(r,g,b):r):Math.max(r,g,b);
  pixels[k++]=c;hist[c]++;
 }
 function at(p){let n=0;for(let i=0;i<256;i++)if((n+=hist[i])>=p*pixels.length)return i;return 255}
 const base=at(key==='notes' ? .28 : .5),top=at(.999);
 if(top-base<14)return;
 const fraction=key==='artist'?.67:key==='title'?(variant===1?.25:.42):.55;
 const threshold=variant===2&&key==='artist'?175:base+(top-base)*fraction;
 const z=h<=50?3:2;
 let left=w,right=-1;
 const runs=[];
 for(let j=0;j<w;j++){
  let n=0;
  for(let i=0;i<h;i++)if(pixels[i*w+j]>=threshold)n++;
  if(n>=2){
   if(!runs.length||j-right>1.45*h)runs.push({a:j,b:j});
   else runs.at(-1).b=j;
   left=Math.min(left,j);right=j;
  }
 }
 // Decorative strokes sometimes protrude into just one end of the text
 // band. Trim a disjoint island only when the remaining run is centred.
 if((key==='title'||key==='artist')&&runs.length>1){
  const middle=runs.filter(({a,b})=>a<=w/2&&b>=w/2&&b-a>h*.6&&Math.abs(a+b-w)<h*1.3);
  if(middle.length===1){left=middle[0].a;right=middle[0].b}
 }
 if(right-left<3)return;
 const out=new PNG({width:(right-left+1)*z+40,height:h*z+40});out.data.fill(255);
 for(let i=0;i<h;i++)for(let j=left;j<=right;j++){
  if(pixels[i*w+j]<threshold)continue;
  for(let v=0;v<z;v++){
   let p=4*((20+i*z+v)*out.width+20+(j-left)*z);
   for(let u=0;u<z;u++,p+=4)out.data[p]=out.data[p+1]=out.data[p+2]=0;
  }
 }
 return PNG.sync.write(out);
}
function clearName(text){
 const s=String(text||'').normalize('NFKC').toUpperCase().replace(/[\s._-]/g,'');
 return ({NOPLAY:'NO PLAY',FAILED:'FAILED',ACLEAR:'A-CLEAR',ECLEAR:'E-CLEAR',CLEAR:'CLEAR',
  HCLEAR:'H-CLEAR',HARDCLEAR:'H-CLEAR',EXHCLEAR:'EXH-CLEAR',EXHARDCLEAR:'EXH-CLEAR',FCOMBO:'FULL COMBO',FULLCOMBO:'FULL COMBO',
  FCOMBOCLEAR:'FULL COMBO',FULLCOMBOCLEAR:'FULL COMBO'})[s]||'';
}
function chartName(text){
 const s=String(text||'').normalize('NFKC').toUpperCase().replace(/[\s._-]/g,'').replace(/(?:1[0-2]|[1-9])$/,'');
 return ({BEGINNER:'B',NORMAL:'N',HYPER:'H',ANOTHER:'A',LEGGENDARIA:'L'})[s]||'';
}
module.exports={signature,classify,readLabels,kinds,textImage,clearName,matchSong,norm,titleScore,chartName,extra};
