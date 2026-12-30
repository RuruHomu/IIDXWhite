'use strict';
// Run from IIDXWhite with: node --test test/qa34/settings.test.cjs
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {desktop,browserOffline} = require('./lab.cjs');
const player = {mode:'SP',side:'1P',levels:[12,11],minLamp:1,minGrade:'',upgrade:true,record:false};
const tags = ['IIDX','BEMANI','音游','beatmania','手元'];
const publish = {autoPublish:false,cover:'recommend',folder:'',join:false,group:'',quiet:false,tags};
const settings = 'main > section[data-t="设置"]';
const read = p => p.locator(settings).innerText();
const click = (p,id) => p.locator('#'+id).click();
const visible = (p,id) => p.locator('#'+id).isVisible();
const value = (p,id) => p.locator('#'+id).inputValue();

async function selected(p,id) {
  return p.locator('#'+id).evaluate(el => {
    const control=el.matches('input') ? el : el.querySelector('input');
    if (control) return control.checked;
    const attr=el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed') ?? el.getAttribute('aria-selected');
    if (attr!=null) return attr==='true';
    return /(?:^|\s)(?:on|active|checked|selected)(?:$|\s)/.test(el.className);
  });
}
async function save(lab,id) {
  const {p,ops} = lab;
  const n=ops.length;
  const reply = p.waitForFunction(() => {
    const b=document.querySelector('main > section[data-t="设置"]');
    return b && !b.hidden && b.querySelector('button[id^="save"]');
  });
  await click(p,id);
  await reply;
  await assert.doesNotReject(async () => {
    const deadline=Date.now()+3000;
    while(ops.length===n && Date.now()<deadline) await new Promise(res=>setTimeout(res,25));
    assert.equal(ops.length,n+1, 'Each save must perform one local write only');
    assert.equal(ops[n].op,id);
  });
  // view() uses the same backend protocol, so the preceding save has finished.
  return lab.view();
}
async function invalidSave(lab,id,message) {
  const {p,ops}=lab,n=ops.length;
  if(!await p.locator('#'+id).isDisabled()) await click(p,id);
  await p.getByText(message).first().waitFor({state:'visible'});
  assert.equal(ops.length,n,'Invalid values should be rejected before persistence');
}
async function helpText(p,scope) {
  const buttons=p.locator(scope+' button[data-help]:visible');
  const seen=new Map();
  for(const b of await buttons.all()) {
    const key=await b.getAttribute('data-help');
    if(seen.has(key)) continue;
    assert.equal(await b.getAttribute('aria-haspopup'),'dialog');
    assert.match(await b.getAttribute('aria-label'),/帮助/);
    await b.press('Enter');
    await p.locator('#helpDialog').waitFor({state:'visible'});
    seen.set(key,await p.locator('#helpBody').innerText());
    await p.keyboard.press('Escape');
    await p.locator('#helpDialog').waitFor({state:'hidden'});
  }
  return [...seen.values()];
}
async function noHorizontalOverflow(p) {
  const overflow = await p.evaluate(()=>{
    const bad=[];
    if(document.documentElement.scrollWidth>innerWidth+1)bad.push('window');
    for(const el of document.querySelectorAll('main > section[data-t="设置"] button,main > section[data-t="设置"] select,main > section[data-t="设置"] input')) {
      const r=el.getBoundingClientRect();
      if(r.width>1 && r.height>1 && (r.left < -1 || r.right>innerWidth+1))bad.push(el.id||el.innerText);
    }
    return bad;
  });
  assert.deepEqual(overflow,[],'Settings have controls outside the window');
}
let browser;
before(async()=>{browser=await browserOffline()});
after(async()=>{await browser?.close()});

test('Q01 新装与旧版升级，玩家及投稿默认值安全，保留旧资料及未传稿件', async t => {
  const prior={id:'old-clip',key:'demo-SPA',title:'测试曲',chart:'SPA',lamp:1,score:2800,bp:20,
    level:12,date:'2026-12-26',at:136,start:4,end:140,out:'旧片.mp4',bili:{phase:'queued'}};
  for(const data of [null,{rows:[prior],history:{'demo-SPA':1},done:{},pending:[],posting:{device:'控制器',style:'2P'}}]) {
    const {p,view,ops}=await desktop(t,browser,{data});
    const v=await view();
    assert.deepEqual(v.player,player);
    for (const [k,expected] of Object.entries(publish)) assert.deepEqual(v.publish[k],expected,'default '+k);
    assert.equal(v.delivery.active,null);
    assert.equal(v.delivery.waiting,data?1:0);
    if(data) {
      assert.deepEqual(v.posting,data.posting);
      assert.equal(v.rows[0].out,prior.out);
      assert.equal(v.rows[0].phase,'queued');
    }
    assert.equal(await p.locator('#nav [data-tab="设置"]').getAttribute('aria-current'),'page');
    assert.equal(await visible(p,'savePlayer'),true);
    assert.equal(await visible(p,'savePublish'),false);
    assert.equal(await visible(p,'advanced'),false);
    assert.equal(await selected(p,'modeSP'),true);
    assert.equal(await selected(p,'side1P'),true);
    assert.equal(await selected(p,'upgrade'),true);
    assert.equal(await selected(p,'recordScore'),false);
    const levels = await p.locator(settings+' [id^="level"]').evaluateAll(
        els=>els.map(e=>e.id).filter(id=>/^level\d+$/.test(id)));
    assert.deepEqual(levels,Array.from({length:12},(_,i)=>'level'+(12-i)));
    for(let i=12;i>=1;i--)assert.equal(await selected(p,'level'+i),i>=11);
    assert.equal(await value(p,'minLamp'),'1');
    assert.equal(await value(p,'minGrade'),'');
    assert.deepEqual(await p.locator('#minLamp option').evaluateAll(os=>os.map(o=>+o.value)),[3,2,1,-2,-3,-4]);
    assert.deepEqual(await p.locator('#minGrade option').evaluateAll(os=>os.map(o=>o.value)),['AAA','AA','A','']);
    assert.doesNotMatch(await read(p),/硬白|自动识别游玩侧|试算|方案[一二12]/);
    await click(p,'settingsPublish');
    assert.equal(await selected(p,'autoPublish'),false);
    assert.equal(await visible(p,'coverLocal'),false);
    assert.equal(await visible(p,'coverFolder'),false);
    assert.equal(await visible(p,'groupName'),false);
    assert.equal(await selected(p,'joinGroup'),false);
    assert.equal(await p.isDisabled('#quiet'),true);
    assert.equal(await selected(p,'quiet'),false);
    assert.equal(await p.locator('#customTags').evaluate(e=>e.tagName),'INPUT');
    assert.deepEqual((await value(p,'customTags')).split(/[,，、]/).map(s=>s.trim()),tags);
    assert.match(await read(p),/5\s*\/\s*10/);
    assert.match(await read(p),/仅上传[^。\n]*由你发布/);
    assert.equal(await selected(p,'auto'),false);
    assert.deepEqual(ops,[]);
  }
});

test('Q02 侧位恢复、不相邻等级、空选阻止保存、门槛与独立追加开关真正写盘并重启',async t=>{
  const lab=await desktop(t,browser),{p,ops}=lab;
  await click(p,'side2P');
  await click(p,'modeDP');
  assert.equal(await visible(p,'side2P'),false);
  await click(p,'modeSP');
  assert.equal(await selected(p,'side2P'),true);
  await click(p,'level12');await click(p,'level11');
  await invalidSave(lab,'savePlayer',/请至少选择一个谱面等级/);
  await click(p,'level12');await click(p,'level9');
  await click(p,'upgrade');await click(p,'recordScore');
  await p.selectOption('#minLamp','-2');
  await p.selectOption('#minGrade','A');
  const text=(await read(p)).replaceAll(/\s+/g,'');
  assert.match(text,/FC.{0,5}闪灯.{0,5}白灯.{0,5}蓝灯/);
  assert.match(text,/AAA.{1,5}AA.{1,5}A/);
  assert.equal(await selected(p,'recordScore'),true);
  assert.equal(await selected(p,'upgrade'),false);
  const expected={...player,side:'2P',levels:[12,9],minLamp:-2,minGrade:'A',upgrade:false,record:true};
  const v=await save(lab,'savePlayer');
  assert.deepEqual(v.player,expected);
  assert.deepEqual(lab.saved().player,expected);
  await lab.restart();
  assert.equal(await selected(p,'side2P'),true);
  assert.equal(await selected(p,'level9'),true);
  assert.equal(await selected(p,'level11'),false);
  assert.equal(await selected(p,'upgrade'),false);
  assert.equal(await selected(p,'recordScore'),true);
  assert.equal(await value(p,'minLamp'),'-2');
  assert.equal(await value(p,'minGrade'),'A');
  for(const tab of ['离线剪辑','开练']) {
    await p.locator('#nav [data-tab="'+tab+'"]').click();
    const active=await p.locator('main > section:visible').innerText();
    for(const re of [/SP/,/2P/,/12/,/9/,/蓝灯/,/A\s*及以上/])assert.match(active,re);
    assert.equal(await selected(p,'auto'),false);
  }
  assert.deepEqual(ops.map(o=>o.op),['savePlayer']);
});

test('Q03 推荐封面与本地目录、合集全名、禁推复位、取消目录和重启',async t=>{
  const lab=await desktop(t,browser),{p,folder}=lab;
  await click(p,'settingsPublish');
  await click(p,'autoPublish');
  assert.match(await read(p),/上传后会自动发布/);
  assert.equal(await selected(p,'coverRecommend'),true);
  assert.equal(await visible(p,'coverFolder'),false);
  assert.doesNotMatch(await read(p),/当前封面/);
  await click(p,'coverLocal');
  assert.equal(await visible(p,'coverFolder'),true);
  assert.equal(await visible(p,'pickCoverFolder'),true);
  await invalidSave(lab,'savePublish',/请.*(?:目录|文件夹)/);
  await click(p,'pickCoverFolder');
  await p.waitForFunction(dir=>document.getElementById('coverFolder').value===dir,folder);
  lab.choose('');
  await click(p,'pickCoverFolder');
  assert.equal(await value(p,'coverFolder'),folder);
  await click(p,'coverRecommend');
  assert.equal(await visible(p,'coverFolder'),false);
  await click(p,'coverLocal');
  await p.fill('#coverFolder',folder);
  await click(p,'joinGroup');
  assert.equal(await value(p,'groupName'),'');
  const examples=await p.locator(settings).evaluate(panel=>panel.textContent);
  assert.match(examples,/IIDX-12\s*.{0,10}IIDX-11\s*.{0,10}IIDX-10\s*.{0,10}IIDX-AAA/s);
  await invalidSave(lab,'savePublish',/请.*合集/);
  await p.fill('#groupName','专用 合集 01');
  await click(p,'quiet');
  assert.equal(await selected(p,'quiet'),true);
  await click(p,'joinGroup');
  assert.equal(await selected(p,'quiet'),false);
  assert.equal(await p.isDisabled('#quiet'),true);
  await click(p,'joinGroup');
  assert.equal(await selected(p,'quiet'),false);
  await p.fill('#groupName','专用 合集 01');
  await click(p,'quiet');
  const v=await save(lab,'savePublish');
  for(const [k,expected] of Object.entries({...publish,autoPublish:true,cover:'local',folder,join:true,group:'专用 合集 01',quiet:true}))assert.deepEqual(v.publish[k],expected,k);
  assert.equal(v.delivery.active,null);
  assert.equal(v.delivery.waiting,0);
  await lab.restart();
  await click(p,'settingsPublish');
  assert.equal(await selected(p,'autoPublish'),true);
  assert.equal(await value(p,'coverFolder'),folder);
  assert.equal(await value(p,'groupName'),'专用 合集 01');
  assert.equal(await selected(p,'quiet'),true);
  await p.fill('#coverFolder','');
  await click(p,'autoPublish');
  assert.equal(await visible(p,'coverFolder'),false);
  assert.equal((await save(lab,'savePublish')).publish.autoPublish,false);
  assert.deepEqual(lab.ops.map(o=>o.op),['pickFolder','pickFolder','savePublish','savePublish']);
});

test('Q04 标签去重、空项、词内空格、超限保留原文、清空不还原，旧队列不启动',async t=>{
  const prior={id:'old',out:'旧成片.mp4',key:'old-SPA',title:'测试曲',level:11,lamp:1,chart:'SPA',bili:{phase:'queued'}};
  const lab=await desktop(t,browser,{data:{rows:[prior],history:{},done:{}}}),{p}=lab;
  await click(p,'settingsPublish');
  const names=['IIDX','新 手','A','B','C','D','E','F','G','H'];
  const raw=' IIDX， iidx, 新 手 、  ，'+names.slice(2).join(',');
  await p.fill('#customTags',raw);
  assert.match(await read(p),/10\s*\/\s*10/);
  const extra=raw+', 第十一';
  await p.fill('#customTags',extra);
  await invalidSave(lab,'savePublish',/最多\s*10\s*个标签/);
  assert.equal(await value(p,'customTags'),extra);
  await p.fill('#customTags',raw);
  const v=await save(lab,'savePublish');
  assert.deepEqual(v.publish.tags,names);
  assert.equal(v.delivery.active,null);
  assert.equal(v.delivery.waiting,1);
  await p.fill('#customTags','');
  assert.match(await read(p),/0\s*\/\s*10/);
  assert.deepEqual((await save(lab,'savePublish')).publish.tags,[]);
  await lab.restart();
  await click(p,'settingsPublish');
  assert.equal(await value(p,'customTags'),'');
  assert.deepEqual((await lab.view()).publish.tags,[]);
  assert.equal((await lab.view()).delivery.waiting,1);
  assert.deepEqual(lab.ops.map(o=>o.op),['savePublish','savePublish']);
});

test('Q05 问号支持键盘与 Esc，升级说明、封面轮次和旧版自标注提示齐全',async t=>{
  const {p}=await desktop(t,browser);
  const body=await helpText(p,settings);
  assert.ok(body.length>=6);
  assert.ok(body.includes('按本次游玩的谱面等级筛选，可多选，等级不必相邻。'));
  assert.equal(body.filter(s=>s.includes('为了避免产生大量不必要的成片和投稿')).length,2);
  assert.ok(body.some(s=>s.includes('EX SCORE') && /1\s*分/.test(s)));
  await click(p,'settingsPublish');
  await click(p,'autoPublish');await click(p,'coverLocal');await click(p,'joinGroup');
  const hints=await helpText(p,settings);
  assert.ok(hints.length>=6);
  assert.ok(hints.some(s=>/16[:：]9/.test(s) && /随机/.test(s) && /不会重复|不重复/.test(s)
      && /新增|新图/.test(s) && /下一轮/.test(s)));
  await click(p,'settingsGeneral');
  assert.equal(await visible(p,'advanced'),true);
  assert.equal(await visible(p,'calibration'),false);
  await p.locator('#advanced > summary').click();
  await p.locator('#calibration button[data-help="calibrate"]').click();
  assert.match(await p.innerText('#helpBody'),/使用其他版本的 IIDX 时，也可以尝试自行标注画面进行适配，但不保证识别及剪辑效果。/);
  await p.keyboard.press('Escape');
  await p.locator('#calibration > summary').click();
  assert.equal(await visible(p,'resetAreas'),true);
});

test('Q06 宽屏横排、窄屏折行，最窄 360 px，切换与轮询不抹去未保存输入',async t=>{
  const lab=await desktop(t,browser),{p}=lab;
  for(const [width,height] of [[1220,840],[824,580],[676,504],[360,700]]) {
    await p.setViewportSize({width,height});
    await click(p,'settingsPlayer');
    await noHorizontalOverflow(p);
    const a=await p.locator('#minLamp').boundingBox(),b=await p.locator('#minGrade').boundingBox();
    if(width===1220)assert.ok(Math.abs(a.y-b.y)<10 && b.x>a.x,'wide layout');
    if(width===360)assert.ok(b.y>a.y+a.height,'narrow layout');
    await click(p,'settingsPublish');
    if(!await selected(p,'autoPublish'))await click(p,'autoPublish');
    if(!await selected(p,'coverLocal'))await click(p,'coverLocal');
    if(!await selected(p,'joinGroup'))await click(p,'joinGroup');
    await p.fill('#coverFolder',lab.folder);
    await p.fill('#groupName','自定义合集第二期');
    await p.fill('#customTags','名 称，值，第三个标签');
    await noHorizontalOverflow(p);
    await click(p,'settingsGeneral');
    await noHorizontalOverflow(p);
    await click(p,'settingsPublish');
    assert.equal(await value(p,'customTags'),'名 称，值，第三个标签');
  }
  // Wait for the regular 1650 ms idle UI poll, not an injected internal UI call.
  await p.waitForTimeout(1900);
  assert.equal(await value(p,'groupName'),'自定义合集第二期');
  assert.equal(await value(p,'customTags'),'名 称，值，第三个标签');
  assert.equal(await value(p,'coverFolder'),lab.folder);
  assert.deepEqual(lab.ops,[]);
});
