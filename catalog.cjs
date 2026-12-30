'use strict';

// Imports are pure. The caller persists the complete result using a temporary
// file and rename, then swaps the live database. No user records are read here.
const {createHash}=require('node:crypto');
const {gunzipSync}=require('node:zlib');
const chartPattern=/^(?:SP[BNAHL]|DP[NAHL])$/;
const platforms=['34','INF'];
const labels={BEGINNER:'B',NORMAL:'N',HYPER:'H',ANOTHER:'A',LEGGENDARIA:'L'};
const styles=['','SPB','SPN','SPH','SPA','SPL','','DPN','DPH','DPA','DPL'];
const format='歌名 | 谱面 | 等级 | 音符数 | 曲师 | 平台';
const badText=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uFFFD]/u;
const plain=(value,max=250)=>typeof value==='string'&&value.length<=max&&!badText.test(value);
const word=(value,max)=>plain(value,max)?value.trim():'';
const goodChart=r=>chartPattern.test(r.chart)&&Number.isInteger(r.level)&&r.level>=1&&r.level<=12&&
 Number.isSafeInteger(r.notes)&&r.notes>0&&r.notes<=9999;
const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,20);
const groupOf=row=>row.key.split('-')[0];
const folded=value=>(value||'').normalize('NFKC').toLowerCase()
 .replace(/[\s\u200b\uFEFF]+/gu,'').replace(/[’‘\x60]/gu,"'").replace(/[‐‑−–—]/gu,'-').replace(/[〜～]/gu,'~');
const artistToken=foldedName=>foldedName.replace(/[^\p{L}\p{N}]/gu,'');
const songKey=(prefix,title,artist)=>prefix+hash(JSON.stringify([folded(title),folded(artist)]));
const kindOf=r=>r.chart+':'+r.notes;
const manualLines=new WeakMap();
// Same-title works by different artists and equally long charts by the
// same artist exist. Permit close credit spellings and alternate punctuation,
// but never infer an alias from matching note counts alone.
const comparable=value=>artistToken(value.normalize('NFKD').replace(/\p{M}/gu,'').replace(/ƒ/gu,'f'));
function closeLabel(left,right,credit){
 let a=comparable(left),b=comparable(right);
 if(!a||!b)return false;
 if(a===b)return true;
 if(a.length>b.length)[a,b]=[b,a];
 if(a.length>=3&&b.includes(a))return true;
 if(credit){
  let overlap=0;
  for(let i=2;i<a.length;i++)if(b.includes(a.slice(i-2,i+1)))overlap++;
  return overlap>=2&&overlap*3>=a.length-2;
 }
 // A single replaced, lost or undecodable glyph in an otherwise equal title.
 if(a.length<2||b.length-a.length>1)return false;
 let i=0;
 while(a[i]===b[i])i++;
 return a.slice(i+Number(a.length===b.length))===b.slice(i+1);
}
const variantKey=(group,r)=>group+'-n'+r.notes+'-'+r.chart;
const platformList=p=>platforms.filter(x=>p?.includes(x));
const distinct=values=>[...new Set(values)];
const aliases=(values,title)=>distinct(values.map(x=>word(x)).filter(x=>x&&x!==title)).slice(0,48);
function check(ok,error){if(!ok)throw new Error(error)}
function stats(rows){
 const counts={songs:0,charts:rows.length,ac:0,inf:0,manual:0},keys=new Set();
 for(const r of rows){
  keys.add(groupOf(r));
  if((r.platforms||['34']).includes('34'))counts.ac++;
  if(r.platforms?.includes('INF'))counts.inf++;
  if(r.manual)counts.manual++;
 }
 counts.songs=keys.size;
 return counts;
}

// Always use the 34 key for the arcade chart if INF uses a different number
// of notes. This keeps the lamp and score history from 1.2 linked to it.
function fromTachi(songs,sp,dp){
 check([songs,sp,dp].every(Array.isArray),'Tachi 曲库格式已变更');
 const music=new Map(songs.map(s=>[s.id,s])),variants=new Map();
 for(const [mode,records] of [['SP',sp],['DP',dp]])for(const c of records){
  if(!Array.isArray(c.versions))continue;
  const ac=c.versions.some(x=>x===34||x==='34'),inf=c.versions.includes('inf');
  if(!ac&&!inf)continue;
  const s=music.get(c.songID),chart=mode+labels[c.difficulty];
  if(!s||!/^S[a-z0-9]{1,48}$/i.test(s.id))continue;
  const title=word(s.title),artist=word(s.artist),notes=c.data?.notecount,level=c.levelNum;
  if(!title||!goodChart({chart,notes,level}))continue;
  const key=s.id+'-'+chart;
  const gameID=[c.data.inGameID].flat().filter(x=>Number.isSafeInteger(x)&&x>=0);
  const alias=aliases([s.altTitles,s.searchTerms].flat(),title);
  const row={key,title,artist,genre:word(s.data?.genre),version:word(String(s.data?.displayVersion??''),40),
   chart,level,notes,gameID,alias,platforms:[...(ac?['34']:[]),...(inf?['INF']:[])]};
  if(!variants.has(key))variants.set(key,new Map());
  const charts=variants.get(key),same=charts.get(notes),priority=Number(ac)*2+Number(!!c.isPrimary);
  if(same){
   const best=priority>=same.priority?row:same.row;
   best.platforms=platformList([...same.row.platforms,...row.platforms]);
   charts.set(notes,{row:best,priority:Math.max(priority,same.priority)});
  }else charts.set(notes,{row,priority});
 }
 const out=[];
 for(const group of variants.values()){
  const all=[...group.values()].sort((a,b)=>b.priority-a.priority);
  for(const [i,{row}] of all.entries()){
   if(i)row.key=variantKey(groupOf(row),row);
   out.push(row);
  }
 }
 return out;
}

// TexTage publishes data tables inside JavaScript files. Read only flat
// arrays of string/number literals. Never run downloaded scripts.
const entities={hearts:'♥',sup2:'²',Oslash:'Ø',oslash:'ø',eacute:'é',Uuml:'Ü',ecirc:'ê',Euml:'Ë',
 auml:'ä',ouml:'ö',AElig:'Æ',iexcl:'¡',atilde:'ã',Eacute:'É',aelig:'æ',amp:'&',quot:'"',lt:'<',gt:'>',nbsp:' '};
function display(value){
 if(!plain(value,1024))return '';
 const str=value.replace(/<br\s*\/?>/gi,' ').replace(/<\/?(?:b|span|font|i)(?:\s[^>]*)?>/gi,'')
  .replace(/&(#[xX][a-f\d]{1,6}|#\d{1,7}|[a-z\d]+);/gi,(match,k)=>{
   if(k[0]!=='#')return Object.hasOwn(entities,k)?entities[k]:match;
   const n=k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):Number(k.slice(1));
   return n>31&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'';
  });
 return str.replace(/\s+/gu,' ').trim();
}
function table(buf,id){
 const input=typeof buf==='string'?buf:new TextDecoder('shift_jis').decode(buf);
 const header=new RegExp('(?:^|\\n)\\s*'+id+'\\s*=\\s*\\{','m').exec(input);
 check(header,'TexTage 缺少 '+id+' 数据表');
 const result=new Map();let end=false;
 for(const line of input.slice(header.index+header[0].length).split('\n')){
  if(/^\s*};/.test(line)){end=true;break}
  if(line.length>4096)continue;
  const item=/^\s*'([a-z\d_]{1,48})'\s*:\s*(\[.*\])\s*,?\s*(?:\/\/.*)?$/i.exec(line);
  if(!item)continue;
  const literal=item[2].replace(/"(?:\\.|[^"\\])*"|\/\*.*?\*\/|\.fontcolor\("[#\da-fA-F]+"\)|\b(?:SS|[A-F])\b/g,t=>{
   if(t[0]==='"')return t;
   if(t==='SS')return '"substream"';
   return t.length===1?String(parseInt(t,16)):'';
  });
  let row;
  try{row=JSON.parse(literal)}catch{continue}
  if(row.length<=32&&row.every(v=>typeof v==='string'||Number.isInteger(v)))result.set(item[1],row);
 }
 check(end&&result.size,'TexTage 数据表不完整');
 return result;
}
function fromTextage(titles,flags,notes){
 const t=table(titles,'titletbl'),a=table(flags,'actbl'),n=table(notes,'datatbl'),out=[];
 // Do not mistake a future game's active cabinet flags for the 34 list.
 const version=Math.max(...Array.from(t.values(),r=>Number.isInteger(r[0])&&r[0]<90?r[0]:0));
 const occupied=new Set();
 for(const [id,levels] of a){
  const m=t.get(id),totals=n.get(id),mask=levels[0];
  if(!m||!totals||!Number.isInteger(mask)||mask===5||!(mask&3))continue;
  const title=display((m[5]||'')+(m[6]||'')),artist=display(m[4]);
  if(!word(title)||!word(artist))continue;
  const group=songKey('T',title,artist);
  for(const [i,chart] of styles.entries()){
   if(!chart)continue;
   const level=levels[i*2+1],flag=levels[i*2+2],notes=totals[i];
   if(!goodChart({chart,level,notes})||!Number.isInteger(flag))continue;
   const ac=version===34&&(mask&1)&&(flag&4);
   const inf=(mask&2)&&((flag&4)||(mask&8))&&(i!==1||(mask&4))&&
    ((i!==5&&i!==10)||(mask&8));
   if(!ac&&!inf)continue;
   let key=group+'-'+chart;
   if(occupied.has(key))key=variantKey(group,{notes,chart});
   occupied.add(key);
   out.push({key,title,artist,genre:word(display(m[3])),version:String(m[0]),chart,level,notes,
    gameID:[],alias:[],platforms:[...(ac?['34']:[]),...(inf?['INF']:[])]});
  }
 }
 return out;
}

// IIDX.directory's compact public index is a gzipped SQLite database.
// Read only the expected columns in memory and do not execute remote SQL.
function fromDirectory(gzip){
 const data=gunzipSync(gzip,{maxOutputLength:8*1024*1024});
 check(data.subarray(0,16).toString('ascii')==='SQLite format 3\0','IIDX.directory 数据格式错误');
 const {DatabaseSync,constants}=require('node:sqlite');
 const db=new DatabaseSync(':memory:',{allowExtension:false,defensive:true});
 try{
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;');
  db.deserialize(data,{readOnly:true});
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('song','chart') AND rootpage>0").all();
  check(tables.length===2,'IIDX.directory 缺少 song 或 chart 表');
  db.setAuthorizer((action,table)=>action===constants.SQLITE_SELECT||
    action===constants.SQLITE_READ&&(table==='song'||table==='chart')?constants.SQLITE_OK:constants.SQLITE_DENY);
  const rows=db.prepare('SELECT s.english_title, s.japanese_title, s.artist, s.genre, c.chart_type, c.difficulty, c.level, c.note_count FROM song s JOIN chart c ON s.id=c.id_song LIMIT 50000');
  const out=[];
  for(const r of rows.iterate()){
   const artist=word(r.artist),title=word(r.japanese_title)||word(r.english_title),chart=
    (r.chart_type===0?'SP':r.chart_type===1?'DP':'')+'BNHAL'[r.difficulty];
   const level=r.level,notes=r.note_count;
   if(!title||!goodChart({chart,level,notes}))continue;
   out.push({key:songKey('D',title,artist)+'-'+chart,title,artist,genre:word(r.genre),version:'INF',
    chart,level,notes,gameID:[],alias:aliases([r.english_title],title),platforms:['INF']});
  }
  return out;
 }finally{db.close()}
}

// Keep existing keys and order. A chart is identified by song, difficulty and
// NOTES, never by the position of an item in someone else's database.
function verifyRow(r){
 check(r&&typeof r.key==='string'&&/^[a-z0-9_][a-z0-9_.:-]{0,119}$/i.test(r.key)&&!Object.hasOwn(Object.prototype,r.key)&&
  word(r.title)&&plain(r.artist??'')&&goodChart(r)&&
  (!r.alias||Array.isArray(r.alias)&&r.alias.every(a=>plain(a)))&&
  (r.platforms==null||Array.isArray(r.platforms)&&r.platforms.every(p=>platforms.includes(p))),
  '曲库含无效记录，保留原文件');
}
function index(map,key,group){
 if(!key)return;
 if(!map.has(key))map.set(key,new Set());
 map.get(key).add(group);
}
function merge(existing,incoming){
 check(Array.isArray(existing)&&Array.isArray(incoming),'无法读取曲库，保留原文件');
 const rows=[],keys=new Set(),groups=new Map(),byTitle=new Map(),byArtist=new Map(),imports=new Map();
 const manualCredits=new Map();
 const changed=new Set();let added=0,conflicts=0,duplicates=0;
 function addGroup(id,r){
  const group={id,t:folded(r.title),a:folded(r.artist),artist:r.artist||'',charts:new Map(),manual:!!r.manual};
  groups.set(id,group);
  index(byTitle,group.t,group);index(byArtist,artistToken(group.a),group);
  return group;
 }
 // An omitted credit can be filled by a different chart of the same song.
 // Keep its original ID and update every copy, including the first chart
 // which will seed the group when a saved catalogue is loaded again.
 function fillCredit(group,artist){
  if(group.a||!artist)return;
  group.a=folded(artist);group.artist=artist;
  index(byArtist,artistToken(group.a),group);
  const filled=new Set();
  for(const old of group.charts.values())if(!old.artist){
   old.artist=artist;changed.add(old.key);filled.add(old.key);
  }
  return filled;
 }
 function append(group,r){
  check(!keys.has(r.key),'曲库出现重复谱面编号，保留原文件');
  keys.add(r.key);rows.push(r);
  group.charts.set(kindOf(r),r);
 }
 for(const r of existing){
  verifyRow(r);
  const id=groupOf(r),group=groups.get(id)||addGroup(id,r);
  fillCredit(group,r.artist);
  // All released catalogues prior to platform metadata were 34-only.
  const alias=aliases(r.alias||[],r.title);
  if(!r.platforms||r.alias?.join('\n')!==alias.join('\n')||(!r.artist&&group.artist))changed.add(r.key);
  append(group,{...r,artist:r.artist||group.artist,alias,platforms:platformList(r.platforms||['34'])});
 }
 for(const r of incoming){
  verifyRow(r);
  if(r.manual&&r.artist)index(manualCredits,folded(r.title),folded(r.artist));
  const k=groupOf(r);
  if(!imports.has(k))imports.set(k,[]);
  imports.get(k).push(r);
 }
 function resolve(id,members,first){
  const t=folded(first.title),a=folded(first.artist);
  check(!members.some(r=>folded(r.title)!==t||(r.artist&&folded(r.artist)!==a)),
   '曲库内同一编号出现不同曲名或曲师');
  const titles=[...(byTitle.get(t)||[])];
  if(!a&&first.manual){
   const known=new Set([...(manualCredits.get(t)||[]),...titles.map(g=>g.a).filter(Boolean)]);
   if(titles.length>1||known.size>1){
    const line=manualLines.get(first);
    throw Error((line?'第 '+line+' 行':'')+'曲库中有同名歌曲，请填写曲师以区分');
   }
  }
  const sameArtist=titles.filter(g=>g.a===a);
  const native=groups.get(id);
  if(native&&native.t===t&&(native.a===a||!a||!native.a))return native;
  // A remote entry with no credit can still identify a previously known
  // song by its native ID. Otherwise skip an ambiguous group, not the site.
  if(!a&&titles.length>1)return null;
  if(sameArtist.length===1)return sameArtist[0];
  if(titles.length===1&&(!titles[0].a||!a))return titles[0];
  // Alternate spellings (Ø / 0, hearts, Japanese subtitles) differ across
  // sites. Require the same title OR artist plus two distinct chart matches.
  // Never merge a manually entered homonym on a fuzzy match.
  if(!first.manual&&members.length>=2){
   const candidates=new Set([...titles,...(byArtist.get(artistToken(a))||[])]);
   const evidence=new Set(members.map(kindOf));
   const matches=[...candidates].filter(g=>{
    if(g.manual||g.id[0]===id[0])return false;
    if(!(g.t===t?closeLabel(g.a,a,true):closeLabel(g.t,t,false)))return false;
    let n=0;for(const k of evidence)if(g.charts.has(k)&&++n>=2)return true;
    return false;
   });
   if(matches.length===1)return matches[0];
  }
  // Never repurpose an old identifier for an unrelated song.
  let fresh=id;
  if(groups.has(fresh)){
   fresh=songKey('R',first.title,first.artist);
   if(groups.has(fresh))throw Error('曲库中的曲目编号发生冲突，保留原文件');
  }
  return addGroup(fresh,first);
 }
 for(const [id,members] of imports){
  const first=members.find(r=>r.artist)||members[0],group=resolve(id,members,first);
  if(!group){conflicts+=members.length;continue}
  const filled=fillCredit(group,first.artist);
  for(const r of members){
   const key=kindOf(r),old=group.charts.get(key);
   if(old){
    if(r.level!==old.level)conflicts++;
    const p=platformList([...old.platforms,...r.platforms||['34']]);
    const alias=aliases([...(old.alias||[]),...r.alias||[],r.title],old.title);
    let modified=filled?.delete(old.key)||false;
    if(!old.genre&&r.genre){old.genre=r.genre;modified=true}
    if((old.alias||[]).join('\n')!==alias.join('\n')){old.alias=alias;modified=true}
    if(old.platforms.join('+')!==p.join('+')){old.platforms=p;modified=true}
    if(modified)changed.add(old.key);
    else duplicates++;
    continue;
   }
   let nextKey=group.id+'-'+r.chart;
   if(keys.has(nextKey)){nextKey=variantKey(group.id,r);conflicts++}
   const lead=group.charts.values().next().value;
   const title=lead?.title||r.title,artist=group.artist||r.artist||'';
   const alias=aliases([...(r.alias||[]),r.title],title);
   append(group,{...r,key:nextKey,title,artist,alias,platforms:platformList(r.platforms||['34'])});
   added++;
  }
 }
 const updated=existing.reduce((n,r)=>n+Number(changed.has(r.key)),0);
 return {rows,added,updated,conflicts,duplicates,stats:stats(rows)};
}

function parseText(text){
 check(typeof text==='string'&&text.trim(),'请先填写曲库。格式为「'+format+'」，前四项必填');
 check(text.length<=131072,'每次最多输入 131072 个字符，请分批添加');
 const rows=[],lines=text.replace(/^\uFEFF/,'').split(/\r\n?|\n/);
 for(const [i,line] of lines.entries()){
  if(!line.trim())continue;
  const prefix='第 '+(i+1)+' 行';
  const parts=line.split(line.includes('\t')?'\t':/[|｜]/u).map(s=>s.trim());
  check(parts.length>=4&&parts.length<=6,prefix+'请按「'+format+'」填写，前四项必填，后两项可省略');
  let [title,chart,lv,n,artist='',platform='']=parts;
  check(word(title,160),prefix+'歌名不能为空，最多 160 字且不能含控制符');
  if(parts.length===5&&/^(34|inf(?:initas)?|34\+inf)$/i.test(artist)){platform=artist;artist=''}
  check(plain(artist,160),prefix+'曲师最多 160 字且不能含控制符');
  chart=chart.normalize('NFKC').replace(/\s/g,'').toUpperCase();
  check(chartPattern.test(chart),prefix+'谱面请填 SPB、SPN、SPH、SPA、SPL、DPN、DPH、DPA 或 DPL');
  lv=lv.normalize('NFKC').replace(/级$/,'');
  check(/^(?:[1-9]|1[012])$/.test(lv),prefix+'等级请填 1 到 12 的整数');
  n=n.normalize('NFKC');
  check(/^\d{1,4}$/.test(n)&&+n>0,prefix+'音符数请填 1 到 9999 的整数');
  platform=platform.normalize('NFKC').toUpperCase().replace(/\s/g,'').replace('INFINITAS','INF');
  check(['','34','INF','34+INF','INF+34'].includes(platform),prefix+'平台请填写 34、INF、34+INF 或留空');
  const p=platformList(platform.split('+'));
  check(rows.length<1000,'一次最多补录 1000 张谱面，请分批添加');
  rows.push({key:songKey('M',title,artist)+'-'+chart,title,artist,genre:'',version:p[0]||'',
   chart,level:+lv,notes:+n,alias:[],gameID:[],manual:true,platforms:p});
  manualLines.set(rows.at(-1),i+1);
 }
 return rows;
}
function importText(existing,text){return merge(existing,parseText(text))}

// Requests to these three public sites are independent. No redirects,
// dynamic hosts, login state, fallback proxy, local file or script execution.
const sources=Object.freeze([
 Object.freeze({id:'tachi',name:'Tachi',url:'https://raw.githubusercontent.com/zkldi/Tachi/main/db/seeds/'}),
 Object.freeze({id:'textage',name:'TexTage',url:'https://textage.cc/score/'}),
 Object.freeze({id:'directory',name:'IIDX.directory',url:'https://iidx.directory/db.sqlite3.gzipped'})
]);
async function receive(url,limit,signal,fetchImpl){
 signal.throwIfAborted();
 const response=await fetchImpl(url,{signal,redirect:'error',credentials:'omit'});
 check(response.status===200&&response.body,'请求失败（HTTP '+response.status+'）');
 check(!response.url||response.url===url,'来源地址发生变化');
 check(!(Number(response.headers?.get('content-length'))>limit),'数据超出大小限制');
 const chunks=[];let size=0;
 for await(const part of response.body){
  size+=part.length;
  check(size<=limit,'数据超出大小限制');
  signal.throwIfAborted();
  chunks.push(part);
 }
 check(size>0,'数据为空');
 return Buffer.concat(chunks,size);
}
async function download(url,limit,signal,fetchImpl){
 try{return await receive(url,limit,signal,fetchImpl)}
 catch(e){
  // Retry only a dropped transfer, once, inside the same overall deadline.
  if(!signal.aborted&&['UND_ERR_SOCKET','ECONNRESET','ETIMEDOUT','EAI_AGAIN'].includes(e.cause?.code))
   return receive(url,limit,signal,fetchImpl);
  throw e;
 }
}
async function readSite(source,signal,fetchImpl){
 const get=(file,max)=>download(source.url+file,max*1024*1024,signal,fetchImpl);
 let items;
 if(source.id==='tachi'){
  const entries=await Promise.all(['songs-iidx','charts-iidx-sp','charts-iidx-dp'].map(async(name,i)=>{
   const buf=await get(name+'.json',i?32:4);signal.throwIfAborted();
   return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/,''));
  }));
  items=fromTachi(...entries);
 }else if(source.id==='textage'){
  const entries=await Promise.all(['titletbl.js','actbl.js','datatbl.js'].map(f=>get(f,2)));
  signal.throwIfAborted();
  items=fromTextage(...entries);
 }else if(source.id==='directory'){
  const bin=await get('',3);signal.throwIfAborted();
  items=fromDirectory(bin);
 }else throw Error('来源无效');
 const counts=stats(items);
 check(counts.songs>=1000&&counts.charts<50000&&counts.inf>=5000&&
  (source.id==='directory'||counts.ac>=5000)&&
  items.filter(r=>r.chart.startsWith('SP')).length>3000&&items.filter(r=>r.chart.startsWith('DP')).length>3000,
  '来源未返回完整谱面');
 return items;
}
function shortError(e){
 if(e instanceof SyntaxError)return '数据格式变化';
 if(e?.message==='fetch failed'||e?.name==='TypeError')return '网络不可用';
 if(e?.code==='ERR_UNKNOWN_BUILTIN_MODULE')return '需要新版 Node.js 运行库';
 return /^(?:请求失败|来源|数据|曲库|TexTage|IIDX\.directory|Tachi)/.test(e?.message)?e.message.slice(0,80):'数据不可用';
}
function combine(existing,batches){
 let rows=existing,conflicts=0;
 const rejected=[];
 for(const [i,batch] of batches.entries()){
  if(!batch)continue;
  // merge only modifies its own copies. A bad source cannot undo an earlier
  // success or prevent another independent source from being processed.
  try{
   const result=merge(rows,batch);
   conflicts+=result.conflicts;
   rows=result.rows;
  }catch(e){rejected.push({index:i,error:shortError(e)})}
 }
 // A row can receive aliases from two sources. Count it as changed only once.
 const updated=existing.reduce((n,r,i)=>n+Number(JSON.stringify(r)!==JSON.stringify(rows[i])),0);
 return {rows,added:rows.length-existing.length,updated,conflicts,stats:stats(rows),rejected};
}
async function update(existing,{log=()=>{},signal:external,fetchImpl=globalThis.fetch,timeoutMs=25000,graceMs=7000}={}){
 function checkStopped(){
  if(external?.aborted)throw Object.assign(Error('已取消更新，原曲库未改变'),{name:'AbortError'});
 }
 checkStopped();
 const batches=[],controllers=sources.map(()=>new AbortController());
 const abort=reason=>controllers.forEach(c=>{if(!c.signal.aborted)c.abort(reason)});
 const onCancel=()=>abort('已取消');
 external?.addEventListener('abort',onCancel,{once:true});
 const limit=setTimeout(()=>abort('连接超时'),timeoutMs);
 let grace,reports;
 try{
  reports=await Promise.all(sources.map(async(source,i)=>{
   const controller=controllers[i],signal=controller.signal;
   const {id,name}=source;
   const refused=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('已停止')),{once:true}));
   try{
    const items=await Promise.race([readSite(source,signal,fetchImpl),refused]);
    checkStopped();
    if(!grace)grace=setTimeout(()=>abort('已从其他来源完成同步'),graceMs);
    batches[i]=items;
    log(name+' · 已读取 '+items.length+' 张谱面');
    return {id,name,ok:true,count:items.length};
   }catch(e){
    const error=signal.aborted?signal.reason:shortError(e);
    if(!signal.aborted)controller.abort('停止该站其余请求');
    if(!external?.aborted)log(name+' · '+error);
    return {id,name,ok:false,count:0,error};
   }
  }));
 }finally{
  clearTimeout(limit);clearTimeout(grace);
  external?.removeEventListener('abort',onCancel);
 }
 checkStopped();
 // Apply sources in fixed priority order even when the network finishes in
 // another order. Discard an entire malformed batch and correct its report.
 const {rejected,...result}=combine(existing,batches);
 for(const {index,error} of rejected){
  const site=reports[index];
  reports[index]={...site,ok:false,count:0,error};
  log(site.name+' · '+error);
 }
 checkStopped();
 if(!reports.some(s=>s.ok)){
  const e=Error('三个来源均未能完成更新，已保留原曲库。请检查网络后重试。');e.sources=reports;throw e;
 }
 return {...result,sources:reports};
}
module.exports={sources,fromTachi,fromTextage,fromDirectory,stats,parseText,importText,merge,combine,update};
