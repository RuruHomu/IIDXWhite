'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {gzipSync}=require('node:zlib');
const c=require('../catalog.cjs');
const shipped=require('../songs.json');
const fixture=(key='Sold-SPA',title='曲名',artist='作者',notes=1314,level=11,chart='SPA')=>
 ({key,title,artist,notes,level,chart,gameID:[],alias:[]});
const rawChart=(notes,versions,primary=true,levelNum=11)=>({songID:'Sabc',isPrimary:primary,
 difficulty:'ANOTHER',levelNum,versions,data:{notecount:notes,inGameID:[1]}});
const music={id:'Sabc',title:'曲名',artist:'作者',data:{displayVersion:'25',genre:'GENRE'},searchTerms:['曲別名']};

test('内置 34 和 INF 共享键，保留各自物量及独有曲',()=>{
 const info=c.stats(shipped),keys=new Set(shipped.map(r=>r.key));
 assert.equal(keys.size,info.charts);assert.ok(info.songs>=2255&&info.ac>=12154&&info.inf>=11000);
 assert.ok(shipped.some(r=>r.title==='Lagrangian Point Ø'&&r.platforms.includes('INF')));
 const vj=shipped.filter(r=>r.title==='VJ ARMY'&&r.chart==='SPA');
 assert.ok(vj.some(r=>r.notes===1149&&r.key==='S19d35e0afaa7475bc05-SPA'&&r.platforms.includes('34')));
 assert.ok(vj.some(r=>r.notes===972&&r.key!==vj.find(x=>x.notes===1149).key&&r.platforms.includes('INF')));
 assert.ok(shipped.some(r=>r.chart==='SPB'&&r.platforms.includes('INF')));
 const names=shipped.filter(r=>r.title.toLowerCase()==='shooting star');
 assert.equal(new Set(names.map(r=>r.key.split('-')[0])).size,2);
 assert.equal(shipped.filter(r=>/ギョギョっと人魚/.test(r.title)&&r.chart==='SPA'&&r.notes===1209).length,1);
});

test('Tachi 保留两平台的不同物量，同物量等级冲突优先街机',()=>{
 const rows=c.fromTachi([music],[rawChart(1200,['inf'],false,10),rawChart(1350,['34']),rawChart(1100,['33'])],
 [rawChart(1440,['inf'],false,10),rawChart(1440,[34],true,11)]);
 assert.equal(rows.length,3);
 assert.equal(rows.find(r=>r.key==='Sabc-SPA').notes,1350);
 assert.equal(rows.find(r=>r.key==='Sabc-n1200-SPA').level,10);
 const dp=rows.find(r=>r.chart==='DPA');assert.equal(dp.level,11);
 assert.deepEqual(dp.platforms,['34','INF']);assert.deepEqual(dp.alias,['曲別名']);
});
function txFixture(count=1){
 const titles=['titletbl={'],flags=['actbl={'],notes=['datatbl={'];
 for(let i=0;i<count;i++){
  const id="'"+"k"+i+"':";
  titles.push(id+'[34,'+i+',0,"genre"/*comment*/,"作者","Song &Oslash; '+i+'".fontcolor("#008000"),"<br>Part"],');
  flags.push(id+'[3,0,0,1,7,5,7,9,7,A,F,C,F,0,0,5,7,9,7,B,7,C,F],');
  notes.push(id+'[0,125,400,800,1250,1450,0,420,810,1350,1580,"130~160"],');
 }
 return [titles,flags,notes].map(arr=>arr.concat('};').join('\n'));
}
test('TexTage 读取静态日文数据，区分平台位、字幕与零物量',()=>{
 const rows=c.fromTextage(...txFixture());
 const spa=rows.find(r=>r.chart==='SPA');
 assert.equal(spa.title,'Song Ø 0 Part');assert.equal(spa.level,10);assert.equal(spa.notes,1250);
 assert.deepEqual(spa.platforms,['34','INF']);
 assert.deepEqual(rows.find(r=>r.chart==='SPB').platforms,['34']);
 assert.deepEqual(rows.find(r=>r.chart==='DPL').platforms,['34']);
 const kit=txFixture();kit[2]=kit[2].replace('1250','0');
 assert.ok(!c.fromTextage(...kit).some(r=>r.chart==='SPA'));
});
test('TexTage 不执行远端脚本或把下一代误标为 34',()=>{
 const kit=txFixture(2);kit[0]=kit[0].replace('34,0','35,0').replace('34,1','globalThis._unexpected35=true,1');
 const rows=c.fromTextage(...kit);
 assert.ok(rows.length>0&&rows.every(r=>r.platforms.join()==='INF'));
 assert.equal(globalThis._unexpected35,undefined);
 assert.throws(()=>c.fromTextage(...kit.map(x=>x.slice(0,-2))),/不完整/);
});
test('旧灯表键不变，补充别名与平台。同名异曲和历史物量互不覆盖',()=>{
 const old=fixture(),before=structuredClone(old);
 const added=[{...fixture('Tnew-SPA'),alias:['alias'],platforms:['INF']},
  {...fixture('Tnew-n1500-SPA','曲名','作者',1500),platforms:['INF']},
  {...fixture('Tother-SPA','曲名','另一个作者',1314),platforms:['INF']}];
 const {rows,stats,added:count}=c.merge([old],added);
 assert.equal(count,2);assert.equal(stats.songs,2);
 assert.deepEqual(old,before);assert.deepEqual(rows[0].platforms,['34','INF']);
 assert.equal(rows[0].key,old.key);assert.deepEqual(rows[0].alias,['alias']);
 assert.equal(rows[1].key,'Sold-n1500-SPA');assert.equal(rows[2].artist,'另一个作者');
 assert.deepEqual(c.merge(rows,added).rows,rows);
});
test('跨库别名要有曲师或曲名及至少两张相同谱面佐证',()=>{
 const old=[fixture('s-SPA'),fixture('s-DPA','曲名','作者',1430,11,'DPA')];
 const alt=old.map(r=>({...r,title:'別名',key:'x-'+r.chart,platforms:['INF']}));
 assert.equal(c.merge(old,alt.slice(0,1)).stats.songs,2);
 const {rows,stats}=c.merge(old,alt);assert.equal(stats.songs,1);
 assert.ok(rows.every(r=>r.alias.includes('別名')));
 const other=alt.map(r=>({...r,artist:'不同'}));assert.equal(c.merge(old,other).stats.songs,2);
});
test('同曲师同物量的不同曲、同名同物量的不同作者均不被相互覆盖',()=>{
 const old=[fixture('s-SPA'),fixture('s-DPA','曲名','作者',1430,11,'DPA')];
 for(const changes of [{artist:'另一位艺术家'},{title:'另一个曲目'}]){
  const alt=old.map(r=>({...r,...changes,key:'x-'+r.chart,platforms:['INF']}));
  const {stats,rows}=c.merge(old,alt);
  assert.equal(stats.songs,2);assert.equal(stats.charts,4);
  assert.deepEqual(c.merge(rows,alt).rows,rows);
 }
});
test('同名异曲未填曲师时指出输入行号，指定曲师后只命中对应谱面',()=>{
 const homonyms=shipped.filter(r=>r.title.toLowerCase()==='shooting star'&&r.chart==='SPA');
 assert.equal(homonyms.length,2);
 assert.throws(()=>c.importText(homonyms,'新曲 | SPN | 3 | 128\nshooting star | SPA | 10 | 999'),/第 2 行.*曲师/);
 const r=homonyms[0];
 const result=c.importText(homonyms,[r.title,r.chart,r.level,r.notes,r.artist].join('|'));
 assert.equal(result.added,0);assert.deepEqual(result.rows,homonyms);
});
const initialChart='测歌|SPA|11|1000',creditA='测歌|DPH|9|500|ABC|INF',creditB='测歌|DPH|9|500|DEF|INF';
test('单批补曲师会填满该曲全部谱面，缺曲师且有两个候选时整批退回',()=>{
 const source=[initialChart,'测歌|SPL|12|1600',creditA].join('\n');
 const added=c.importText([],source);
 assert.equal(added.added,3);assert.equal(added.updated,0);assert.equal(added.stats.songs,1);
 assert.ok(added.rows.every(r=>r.artist==='ABC'));
 assert.deepEqual(c.importText(added.rows,source).rows,added.rows);
 const prior=[fixture()],before=structuredClone(prior);
 assert.throws(()=>c.importText(prior,[initialChart,creditA,creditB].join('\n')),/第 1 行.*同名歌曲.*曲师/);
 assert.throws(()=>c.importText(prior,[creditB,'',initialChart,creditA].join('\n')),/第 3 行.*同名歌曲.*曲师/);
 assert.deepEqual(prior,before);
 const fixed=c.importText(prior,[initialChart+'|ABC',creditA,creditB].join('\n'));
 assert.equal(fixed.added,3);assert.equal(fixed.stats.songs,3);
});
test('分批补录时新谱面会回填首张曲师，同名同物量的另一作者独立入库',()=>{
 const original=c.importText([],initialChart).rows;
 const a=c.importText(original,creditA);
 assert.equal(original[0].artist,'');assert.equal(a.added,1);assert.equal(a.updated,1);
 assert.equal(a.rows[0].key,original[0].key);assert.ok(a.rows.every(r=>r.artist==='ABC'));
 const b=c.importText(a.rows,creditB);
 assert.equal(b.added,1);assert.equal(b.duplicates,0);
 assert.deepEqual(b.rows.map(r=>r.artist),['ABC','ABC','DEF']);
 assert.notEqual(b.rows[1].key.split('-')[0],b.rows[2].key.split('-')[0]);
 assert.deepEqual(c.importText(b.rows,creditA+'\n'+creditB).rows,b.rows);
 assert.throws(()=>c.importText(b.rows,initialChart),/第 1 行.*曲师/);
 const same=c.importText(original,initialChart+'|ABC');
 assert.equal(same.added,0);assert.equal(same.updated,1);assert.equal(same.duplicates,0);
});
test('重载时修复首张曲师为空的历史分组，合并内置库与再次重载不膨胀',()=>{
 const old=c.importText([],initialChart+'\n'+creditA).rows;
 old[0].artist='';
 const restored=c.merge(JSON.parse(JSON.stringify(old)),shipped);
 assert.equal(old[0].artist,'');assert.equal(restored.rows[0].artist,'ABC');
 assert.equal(restored.rows[0].key,old[0].key);assert.equal(restored.updated,1);
 const imported=c.importText(restored.rows,creditB);
 const again=c.merge(JSON.parse(JSON.stringify(imported.rows)),shipped);
 assert.equal(again.added,0);assert.equal(again.updated,0);
 assert.equal(again.stats.songs,c.stats(shipped).songs+2);
 assert.equal(again.rows.length,shipped.length+3);
 assert.deepEqual(again.rows,imported.rows);
 assert.deepEqual(again.rows.filter(r=>r.title==='测歌').map(r=>r.artist),['ABC','ABC','DEF']);
});
test('远端缺曲师的同名记录仅匹配已知来源编号，跳过歧义记录且不阻塞其余源',()=>{
 const originals=[fixture('Sa-SPA','测歌','ABC'),fixture('Sb-SPA','测歌','DEF')];
 const prior=structuredClone(originals);
 const known=fixture('Sb-DPH','测歌','',500,9,'DPH');
 const unknown=fixture('Sc-SPH','测歌','',600,10,'SPH');
 const one=fixture('Sd-SPA','第一站新歌'),two=fixture('Te-SPA','第二站新歌');
 const result=c.combine(originals,[[unknown,known,one],[two]]);
 assert.deepEqual(originals,prior);assert.equal(result.rejected.length,0);
 assert.equal(result.conflicts,1);assert.equal(result.added,3);
 assert.ok(!result.rows.some(r=>r.key==='Sc-SPH'));
 assert.equal(result.rows.find(r=>r.key==='Sb-DPH').artist,'DEF');
 assert.ok(result.rows.some(r=>r.title===one.title));assert.ok(result.rows.some(r=>r.title===two.title));
});
test('同一来源把不同歌曲绑定到同编号时隔离整批，其他来源的先后顺序不影响合并',()=>{
 const valid=[fixture('Sa-SPA','有效站')],bad=[fixture('Tb-SPA','应回滚'),fixture('Tc-SPA','冲突甲'),
  fixture('Tc-DPH','冲突乙','其他',500,9,'DPH')];
 for(const batches of [[bad,valid],[valid,bad]]){
  const result=c.combine([],batches);
  assert.equal(result.rejected.length,1);assert.match(result.rejected[0].error,/同一编号/);
  assert.equal(result.rejected[0].index,batches.indexOf(bad));
  assert.deepEqual(result.rows.map(r=>r.title),['有效站']);
 }
});
test('手工多行、日文、制表符、重复及离线持久化',()=>{
 const data='新しい Song | spa | １１ | 1350 | 日本語 | INF\r\n'+
  '新しい Song\tDPH\t10\t1234\t日本語\t34+INF\n\n新人｜SPN｜5｜360\n新人 | SPN | 5 | 360';
 const imported=c.importText([],data);assert.equal(imported.added,3);assert.equal(imported.duplicates,1);
 assert.deepEqual(imported.stats,{songs:2,charts:3,ac:1,inf:2,manual:3});
 const disk=JSON.parse(JSON.stringify(imported.rows));
 assert.deepEqual(c.importText(disk,data).rows,disk);
 const {rows}=c.merge(disk,shipped);assert.deepEqual(rows.slice(0,3),disk);
 assert.equal(c.importText(rows,'新しい Song | SPA | 11 | 1350 | 日本語 | INF').added,0);
});
test('错误包含行号且整批取消，不保存半份数据',()=>{
 const current=[fixture()],source=structuredClone(current);
 for(const bad of ['仅有曲名','x|SPX|10|800','x|SPN|15|400','x|SPA|0|420','x|DPA|11|3e3','x|SPB|4|-1',
  'x|SPN|11|420|dj|AC33','\u0000x|SPH|10|1148','x|DPL|12|0000','x|SPA|11|1500|dj|34|bad']){
  assert.throws(()=>c.importText(current,'good|SPN|5|298\n\n'+bad),/第 3 行/);
  assert.deepEqual(current,source);
 }
 assert.throws(()=>c.importText(current,''),/前四项/);
});
test('手工补录按普通字符处理，不能指定系统键',()=>{
 const text='<img src=x onerror=bad()> | SPH | 9 | 990 | __proto__ | 34';
 const {rows}=c.importText([],text);
 assert.match(rows[0].key,/^M[a-f0-9]+-SPH$/);assert.equal(rows[0].title,'<img src=x onerror=bad()>');
 assert.equal(Object.prototype.bad,undefined);
 assert.throws(()=>c.merge([fixture('__proto__')],[]),/无效记录/);
});

function dbFixture(){
 const {DatabaseSync}=require('node:sqlite');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE song(id INTEGER PRIMARY KEY, english_title TEXT, japanese_title TEXT, artist TEXT, genre TEXT);'+
   'CREATE TABLE chart(id_song INTEGER, difficulty INTEGER, chart_type INTEGER, level INTEGER, note_count INTEGER);');
  const names=db.prepare('INSERT INTO song VALUES(?,?,?,?,?)');
  const charts=db.prepare('INSERT INTO chart VALUES(?,?,?,?,?)');
  db.exec('BEGIN');
  for(let i=0;i<1001;i++){
   names.run(i,'Title '+i,i===0?'日文曲名':null,'歌手','POP');
   for(const mode of [0,1])for(const level of [1,2,3])charts.run(i,level,mode,level+2,level*200);
  }
  db.exec('COMMIT');
  return gzipSync(db.serialize());
 }finally{db.close()}
}
const packed=dbFixture();
const mockDb=url=>url===c.sources[2].url?new Response(packed):new Response('',{status:503});
test('来源下载成功但合并冲突时修正站点报告，另一站有效仍成功，全失败保留原库',async()=>{
 const key=c.fromDirectory(packed)[0].key;
 const existing=[fixture(key,'已占用的来源编号'),fixture('R'+key.slice(1),'已占用的备用编号')];
 const before=structuredClone(existing);
 const [t,a,n]=txFixture(1001),stubs={'titletbl.js':t,'actbl.js':a,'datatbl.js':n};
 const result=await c.update(existing,{fetchImpl:async url=>{
  if(url.startsWith(c.sources[1].url))return new Response(stubs[url.split('/').at(-1)].replaceAll('作者','Artist'));
  return mockDb(url);
 }});
 assert.deepEqual(result.sources.map(s=>s.ok),[false,true,false]);
 assert.match(result.sources[2].error,/编号发生冲突/);
 assert.equal(result.added,result.sources[1].count);
 assert.deepEqual(result.rows.slice(0,2),c.merge(existing,[]).rows);
 await assert.rejects(c.update(existing,{fetchImpl:mockDb}),e=>e.sources.every(s=>!s.ok)&&/保留原曲库/.test(e.message));
 assert.deepEqual(existing,before);
});
test('独立的 INF 站只读当前谱面信息，日文优先，保留英文搜索别名',()=>{
 const rows=c.fromDirectory(packed);
 assert.equal(rows.length,6006);assert.equal(c.stats(rows).ac,0);
 const row=rows.find(r=>r.title==='日文曲名'&&r.chart==='DPA');
 assert.equal(row.notes,600);assert.deepEqual(row.alias,['Title 0']);
 assert.throws(()=>c.fromDirectory(gzipSync(Buffer.from('<html>web error</html>'))));
});
test('只有一个站正常也能同步，旧平台、手工曲目保留，二次更新无改动',async()=>{
 const initial=c.importText([fixture()],'自制歌 | SPH | 10 | 1212 | DJ | INF').rows;
 const a=await c.update(initial,{fetchImpl:mockDb});
 assert.deepEqual(a.sources.map(s=>s.ok),[false,false,true]);
 assert.equal(a.added,6006);assert.equal(a.stats.manual,1);
 assert.deepEqual(a.rows.slice(0,2),initial);
 const b=await c.update(a.rows,{fetchImpl:mockDb});
 assert.equal(b.added,0);assert.equal(b.updated,0);assert.deepEqual(b.rows,a.rows);
});
test('无 GitHub 可用时，TexTage 仍可提供 34 和 INF',async()=>{
 const [t,a,n]=txFixture(1001),stubs={'titletbl.js':t,'actbl.js':a,'datatbl.js':n};
 const result=await c.update([],{fetchImpl:async(url,opts)=>{
  assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
  if(!url.startsWith(c.sources[1].url))throw Error('blocked');
  const body=stubs[url.split('/').at(-1)].replaceAll('作者','Artist');
  return new Response(body);
 }});
 assert.deepEqual(result.sources.map(s=>s.ok),[false,true,false]);
 assert.ok(result.stats.ac>5000&&result.stats.inf>5000);
});
test('超时来源不阻塞，所有站失败保留原数组',async()=>{
 const existing=[fixture()],before=structuredClone(existing);
 const hanging=()=>new Promise(()=>{});
 const a=await c.update(existing,{fetchImpl:url=>url===c.sources[2].url?mockDb(url):hanging(),graceMs:15,timeoutMs:5000});
 assert.equal(a.added,6006);
 await assert.rejects(c.update(existing,{fetchImpl:hanging,timeoutMs:20}),/保留原曲库/);
 assert.deepEqual(existing,before);
});
test('拒绝异常响应、空库与过小数据，失败不破坏已有记录',async()=>{
 const current=[fixture()];
 for(const stub of [()=>new Response('[]'),()=>new Response('<html>busy</html>'),
  ()=>new Response('200',{headers:{'Content-Length':'10000000000'}}),()=>new Response('')]){
  await assert.rejects(c.update(current,{fetchImpl:stub}),e=>e.sources.every(s=>!s.ok)&&/保留原曲库/.test(e.message));
  assert.deepEqual(current,[fixture()]);
 }
});
test('启动前取消或已有来源成功后取消均不得提交',async()=>{
 const original=[fixture()];let requests=0;
 const fail=async()=>{requests++;throw Error('offline')};
 const a=new AbortController();a.abort();
 await assert.rejects(c.update(original,{fetchImpl:fail,signal:a.signal}),{name:'AbortError'});
 assert.equal(requests,0);
 const b=new AbortController();
 await assert.rejects(c.update(original,{fetchImpl:url=>url===c.sources[2].url?mockDb(url):new Promise(()=>{}),
  signal:b.signal,log:line=>{if(line.includes('已读取'))b.abort()}}),{name:'AbortError'});
 assert.deepEqual(original,[fixture()]);
});
test('已有库再次叠加内置增量不改变次序或膨胀',()=>{
 const before=JSON.stringify(shipped);
 const result=c.merge(shipped,shipped);
 assert.equal(result.updated,0);assert.equal(result.added,0);
 assert.equal(JSON.stringify(result.rows),before);
});
