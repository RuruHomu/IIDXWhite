'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {browserOffline,desktop,disposable}=require('./lab.cjs');
const songs=require('../../songs.json');
const aa=songs.find(row=>row.title==='AA'&&row.chart==='SPA'&&row.platforms.includes('INF'));
const arcade=new Set(songs.filter(r=>r.platforms.includes('34')).map(r=>r.key.split('-')[0]));
const own=songs.find(r=>r.platforms.includes('INF')&&!arcade.has(r.key.split('-')[0]));
test('INF · 每日记录列出练习次数，变速及 NO PLAY 不增加灯数，段位单独统计',async t=>{
 const date='2027-01-01',song={...aa,gameVersion:'INF',side:'1P',lamp:2,date};
 const rows=[song,{...song,infPractice:true},{...song,lampKind:'NO PLAY'},
  {gameVersion:'INF',date,dan:'SP十段',pass:true},{...song,gameVersion:34,lamp:1}];
 const lab=await disposable(t,{data:{history:{},rows,done:{}},source:process.env.IIDX_INF_QA_SOURCE});
 assert.deepEqual((await lab.ask({op:'daily'}))[date],
  {结算:5,白灯:1,闪灯:1,全连:0,合格:1,成片:0,蓝灯:0,绿灯:0,紫灯:0});
 assert.ok(lab.csv().includes(date+',5,1,1,0,1,0,0,0,0'));
});
let browser;
after(async()=>{await browser?.close()});
test('INF · 本机双平台同谱面灯色并列，筛选、窄窗、重启均保留平台归属',async t=>{
 const history={[aa.key]:1,['INF:'+aa.key]:2,['INF:'+own.key]:3};
 const lab=await desktop(t,browser??=await browserOffline(),{data:{history,rows:[],done:{}},source:process.env.IIDX_INF_QA_SOURCE});
 const {p}=lab;p.setDefaultTimeout(8500);
 const select=(id,value)=>p.selectOption('#'+id,value);
 const open=async()=>{
  assert.match(await p.textContent('#scanScope'),/22–34.*INF/);
  assert.match(await p.textContent('#captureHint'),/INF.*分别记录/);
  await p.locator('#nav [data-tab="曲库与灯表"]').click();
  await p.waitForFunction(()=>document.querySelectorAll('#songList tr').length>0);
  await select('lampFilter','lit');
 };
 const count=()=>p.locator('#songList tr').count();
 const badges=()=>p.locator('#songList .platform-lamps .pill').allTextContents();
 await open();
 assert.equal(await count(),2);
 assert.deepEqual((await badges()).sort(),['街机 白灯 HC','INF 闪灯 EXC','INF 全连 FC'].sort());
 if(process.env.IIDX_INF_UI_PROOF)await p.screenshot({path:require('node:path').join(process.env.IIDX_INF_UI_PROOF,'platforms.png'),animations:'disabled'});
 await select('platformFilter','INF');
 assert.equal(await count(),2);
 assert.ok((await badges()).every(label=>label.startsWith('INF ')));
 await select('lampFilter','1');assert.equal(await count(),0);
 await select('lampFilter','2');assert.equal(await count(),1);
 assert.equal(await p.innerText('#songList b'),'AA');
 await select('platformFilter','34');assert.equal(await count(),0);
 await select('lampFilter','1');assert.deepEqual(await badges(),['街机 白灯 HC']);
 await select('platformFilter','exclusive');await select('lampFilter','lit');
 assert.deepEqual(await badges(),['INF 全连 FC']);
 await select('platformFilter','');
 for(const width of [1214,760,360]){
  await p.setViewportSize({width,height:710});
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'width '+width);
  assert.ok(await p.locator('#songList .platform-lamps .pill').evaluateAll(list=>list.every(x=>x.scrollWidth<=x.clientWidth+1)));
 }
 await lab.restart();await open();
 assert.equal(await count(),2);
 await select('platformFilter','INF');await select('lampFilter','2');
 assert.deepEqual(await badges(),['INF 闪灯 EXC']);
});
