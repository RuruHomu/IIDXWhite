'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {desktop,disposable,browserOffline,root}=require('./lab.cjs');
const shipped=require('../../songs.json');
const arcade=new Set(shipped.filter(r=>r.platforms.includes('34')).map(r=>r.key.split('-')[0]));
const exclusive=shipped.filter(r=>r.platforms.includes('INF')&&!arcade.has(r.key.split('-')[0]));
const fresh='星空のステップ';
const two=fresh+' | SPA | 11 | 1378 | Blue Station | INF\n'+fresh+' | DPA | 12 | 1680 | Blue Station | 34+INF';
const third='雨上がりのリズム\tSPH\t8\t652\tStudio Echo\tINF';
const nav=(p,tab)=>p.locator('#nav [data-tab="'+tab+'"]').click();
const read=(p,id)=>p.locator('#'+id).innerText();
const library=async p=>{
 await nav(p,'曲库与灯表');
 await p.waitForFunction(()=>document.querySelectorAll('#songList tr').length>0);
};
const manual=async p=>{
 await p.click('#settingsGeneral');
 await p.click('#advanced > summary');
 await p.click('#manualCatalog > summary');
 await p.waitForSelector('#manualCharts');
};
const fill=async(p,value)=>{
 await p.fill('#manualCharts',value);
 await p.click('#importCharts');
 await p.locator('#manualResult').waitFor({state:'visible'});
 return read(p,'manualResult');
};
const count=async p=>parseInt(await read(p,'songPager'),10);
const checkViewport=async(p,ids)=>{
 const overflow=await p.evaluate(ids=>{
  const problems=[];
  if(document.documentElement.scrollWidth>window.innerWidth+1)problems.push('page');
  for(const id of ids){
   const x=document.getElementById(id);
   const b=x.getBoundingClientRect();
   if(!b.width||!b.height||b.left< -1||b.right>window.innerWidth+1)problems.push(id);
  }
  return problems;
 },ids);
 assert.deepEqual(overflow,[]);
};
const shot=async(p,name)=>{
 if(process.env.IIDX_QA35_SHOTS!=='1')return;
 const dir=path.join(root,'.verify','ui35');
 fs.mkdirSync(dir,{recursive:true});
 await p.evaluate(()=>window.scrollTo(0,0));
 await p.screenshot({path:path.join(dir,name+'.png'),fullPage:name!=='library',animations:'disabled',scale:'css'});
};
let browser;
const open=async t=>desktop(t,browser??=await browserOffline());
after(async()=>{await browser?.close()});

test('1.3 · 手工补录支持多行、报错保留文本、重启、搜索、手工及平台交叉筛选',async t=>{
 const lab=await open(t),{p}=lab;
 p.setDefaultTimeout(9000);
 const initial=await lab.view();
 await manual(p);
 assert.ok(await p.isDisabled('#importCharts'));
 await p.click('#manualCatalog [data-help="manualCatalog"]');
 for(const requirement of [/曲师/,/一行|分隔/,/INF/,/保存/])assert.match(await read(p,'helpBody'),requirement);
 await p.keyboard.press('Escape');
 await p.fill('#manualCharts',two);
 await shot(p,'manual');
 const invalid=two.replace('12 | 1680','15 | 1680');
 assert.match(await fill(p,invalid),/第\s*2\s*行/);
 assert.equal(await p.inputValue('#manualCharts'),invalid);
 assert.equal((await lab.view()).count,initial.count);
 const valid=two+'\n'+third;
 assert.match(await fill(p,valid),/新增\s*3/);
 assert.equal(await p.inputValue('#manualCharts'),'');
 assert.match(await fill(p,valid),/重复\s*3/);
 assert.equal((await lab.view()).count,initial.count+3);
 const literal='<b>Blue song</b>';
 assert.match(await fill(p,literal+' | SPN | 4 | 198'),/新增\s*1/);
 await lab.restart();
 await library(p);
 await p.selectOption('#platformFilter','manual');
 assert.equal(await count(p),4);
 assert.equal(await p.locator('#songList b b').count(),0);
 assert.ok((await read(p,'songList')).includes(literal));
 await p.fill('#search','BLUE STATION');
 assert.equal(await count(p),2);
 await p.fill('#search',fresh);
 await p.selectOption('#platformFilter','34');
 assert.equal(await count(p),1);
 assert.match(await read(p,'songList'),/DPA/);
 await p.selectOption('#platformFilter','INF');
 assert.equal(await count(p),2);
 await p.selectOption('#chartFilter','SPA');
 assert.equal(await count(p),1);
 await p.selectOption('#platformFilter','exclusive');
 // An INF-only chart on a shared song does not make the song INF-exclusive.
 assert.equal(await count(p),0);
 await p.selectOption('#chartFilter','');
 await p.fill('#search','雨上がり');
 assert.equal(await count(p),1);
 await p.fill('#search','');
 assert.equal(await count(p),exclusive.length+1);
 const restored=await lab.view();
 assert.equal(restored.catalog.manual,4);
 assert.equal(restored.catalog.songs,initial.catalog.songs+3);
 assert.equal(restored.known,initial.known);
});

test('1.3 · 原生曲库按平台及别名查询，桌面与 360 px 窄窗可操作',async t=>{
 const {p}=await open(t);
 p.setDefaultTimeout(9000);
 await library(p);
 assert.match(await read(p,'update'),/检查更新/);
 assert.equal(await count(p),shipped.length);
 for(const platform of ['34','INF']){
  await p.selectOption('#platformFilter',platform);
  assert.equal(await count(p),shipped.filter(r=>r.platforms.includes(platform)).length);
 }
 await p.selectOption('#platformFilter','exclusive');
 assert.equal(await count(p),exclusive.length);
 assert.ok(exclusive.length>0);
 const groups=new Set(exclusive.map(x=>x.key.split('-')[0]));
 const summary=(await read(p,'db')).replaceAll(',','');
 assert.ok(summary.includes(groups.size+' 首')&&summary.includes(exclusive.length+' 张谱面'),summary);
 await checkViewport(p,['search','chartFilter','platformFilter','lampFilter','update']);
 await shot(p,'library');
 await p.click('.lookup [data-help="search"]');
 assert.match(await read(p,'helpBody'),/仅 INF 收录.*34 代/);
 await p.keyboard.press('Escape');
 // Exercise the status area from the UI's real rendering function. No
 // request to any site is allowed by this test's isolated desktop bridge.
 const reports=await p.evaluate(()=>{
  const sources=[{name:'Tachi',ok:false,error:'连接超时'},{name:'TexTage',ok:true},{name:'IIDX.directory',ok:false,error:'不可用'}];
  const read=(busy,result)=>{
   renderCatalogStatus({...latest,busy,catalog:{...latest.catalog,result}});
   const area=document.getElementById('sourceStatus');
   return area.hidden?'':area.innerText;
  };
  const values=[read('同步曲库'),read('',{sources,added:3,updated:4}),
   read('',{sources:sources.map(s=>({...s,ok:false})),error:true})];
  renderCatalogStatus(latest);
  return values;
 });
 assert.match(reports[0],/检查三个来源/);
 assert.match(reports[1],/新增 3.*补充 4.*Tachi.*连接超时.*TexTage.*✓.*IIDX.directory/s);
 assert.match(reports[2],/已保留原曲库/);
 const item=exclusive.find(r=>r.alias?.length&&r.alias[0].length>=6);
 assert.ok(item);
 await p.fill('#search',item.alias[0]);
 assert.ok((await read(p,'songList')).includes(item.title));
 await p.setViewportSize({width:360,height:740});
 await checkViewport(p,['search','chartFilter','platformFilter','lampFilter','update']);
 await p.selectOption('#platformFilter','manual');
 assert.equal(await count(p),0);
 await nav(p,'设置');
 await checkViewport(p,['captureHint','minLamp','minGrade','savePlayer']);
 await manual(p);
 await p.fill('#manualCharts',two);
 await checkViewport(p,['manualCharts','importCharts']);
 await shot(p,'manual-360');
 assert.match(await fill(p,two),/新增\s*2/);
 await checkViewport(p,['manualResult']);
});

test('1.4 · 所有代共用成绩条件，重启后开练和离线保持同步',async t=>{
 const lab=await open(t),{p}=lab;
 p.setDefaultTimeout(9000);
 const save=async grade=>{
  await p.click('#savePlayer');
  await p.waitForFunction(grade=>!writingPrefs&&latest?.player?.minGrade===grade,grade);
  const saved=lab.saved().player;
  assert.equal('capture' in saved,false);
  assert.equal(saved.side,'2P');
  assert.equal(saved.minGrade,grade);
 };
 assert.equal(await p.locator('#captureMode').count(),0);
 await shot(p,'player');
 await nav(p,'离线剪辑');
 await shot(p,'offline');
 await p.click('#auto');
 await p.waitForFunction(()=>!savingUpload);
 assert.match(await read(p,'deliveryHint'),/自动上传 22–34 代.*单曲.*段位.*已记住/);
 await p.click('#auto');
 await nav(p,'设置');
 await p.click('#side2P');
 await p.selectOption('#minGrade','AAA');
 assert.ok(await p.isVisible('#scoreModes')&&await p.isVisible('#scoreThreshold'));
 await save('AAA');
 await lab.restart();
 assert.equal(await p.locator('#captureMode').count(),0);
 for(const [tab,id] of [['离线剪辑','offlineSummary'],['开练','recordSummary']]){
  await nav(p,tab);
  assert.match(await read(p,id),/按成绩筛选.*2P.*AAA/);
  await p.click('#auto');
  await p.waitForFunction(()=>!savingUpload);
  assert.match(await read(p,'deliveryHint'),/自动上传 22–34 代.*单曲.*段位.*已记住/);
  await p.click('#auto');
 }
 await nav(p,'设置');
 assert.ok(await p.isVisible('#scoreModes')&&await p.isVisible('#scoreThreshold'));
 assert.equal(await p.isChecked('#side2P'),true);
 assert.equal(await p.inputValue('#minGrade'),'AAA');
 await p.selectOption('#minGrade','AA');
 await save('AA');
 await lab.restart();
 assert.equal(await p.inputValue('#minGrade'),'AA');
 await nav(p,'离线剪辑');
 assert.match(await read(p,'offlineSummary'),/2P.*AA 及以上/);
 assert.deepEqual(lab.ops.map(o=>o.op),['saveUploadDefault','saveUploadDefault','savePlayer',
  'saveUploadDefault','saveUploadDefault','saveUploadDefault','saveUploadDefault','savePlayer']);
});

test('1.3 · 旧库离线叠加内置清单，保留灯表，坏文件禁止覆盖',async t=>{
 const old=shipped.filter(x=>x.platforms.includes('34')).slice(0,80).map(({platforms,...x})=>x);
 const chart=old[0];
 const lab=await disposable(t,{data:{rows:[],history:{[chart.key]:2},done:{}}});
 const f=path.join(path.dirname(lab.folder),'songs.json');
 const raw=JSON.stringify(old);
 fs.writeFileSync(f,raw);
 await lab.boot();
 const merged=await lab.view();
 assert.equal(merged.count,shipped.length);
 assert.equal(merged.catalog.inf,shipped.filter(x=>x.platforms.includes('INF')).length);
 assert.equal((await lab.ask({op:'list'})).find(x=>x.key===chart.key).lamp,2);
 assert.equal(fs.readFileSync(f,'utf8'),raw);
 fs.writeFileSync(f,'{"incomplete":');
 await lab.boot();
 const damaged=await lab.view();
 assert.equal(damaged.catalog.locked,true);
 assert.equal(damaged.count,shipped.length);
 await assert.rejects(lab.ask({op:'importCharts',text:two}),/曲库异常|保护原文件/);
 assert.equal(fs.readFileSync(f,'utf8'),'{"incomplete":');
});

test('1.3 · 先省略曲师，后续新谱面补曲师，重启后仍可区分同名异曲',async t=>{
 const lab=await disposable(t);
 const song='同名异曲测试 Neons';
 const add=text=>lab.ask({op:'importCharts',text:song+text});
 await add('|SPA|11|1000');
 await add('|DPH|9|500|ABC|INF');
 await lab.boot();
 await add('|DPH|9|500|DEF|INF');
 const all=(await lab.ask({op:'list'})).filter(x=>x.title===song);
 const dph=all.filter(x=>x.chart==='DPH');
 assert.deepEqual(dph.map(x=>x.artist).sort(),['ABC','DEF']);
 assert.notEqual(dph[0].key.split('-')[0],dph[1].key.split('-')[0]);
 await assert.rejects(add('|SPN|5|248'),/同名歌曲.*曲师/);
});
