'use strict';
// Local pre-1.2 regression snapshot only. This file is deliberately outside the regular release tests.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {desktop,browserOffline,root} = require('./lab.cjs');
const source=path.join(root,'.verify','pre-1.2-20261229');
const common={key:'test-SPA',title:'数据样本',chart:'SPA',level:12,side:'1P',lamp:1,prev:1,
  dj:'AAA',prevDj:'AAA',prevScore:2270,score:2271,bp:15,sure:true,ok:true,date:'2026-12-29'};
const rows = [
  {...common,id:'same'},
  {...common,id:'low',level:10,lamp:3,prev:0},
  {...common,id:'meta',out:'历史成片.mp4'}
];

test('旧版基线：设置入口、升灯限制、低等级全连、合集和禁推',async t=>{
  const browser=await browserOffline();
  try {
    const {view,p} = await desktop(t,browser,{source,data:{rows,history:{},done:{}}});
    const v=await view();
    assert.equal(v.desktop,true);
    assert.equal(v.noUpload,false);
    assert.equal(v.player,undefined);
    assert.equal(v.publish,undefined);
    assert.equal(await p.locator('#settingsPlayer').count(),0);
    assert.equal(await p.isVisible('#advanced'),true);
    const byId=Object.fromEntries(v.rows.map(r=>[r.id,r]));
    assert.equal(byId.same.reason,'没有升灯');
    assert.equal(byId.low.status,'保留');
    assert.equal(byId.meta.meta.group,'IIDX-12');
    assert.equal(byId.meta.meta.quiet,true);
    assert.equal(byId.meta.meta.tags.length,5);
    t.diagnostic(JSON.stringify({same:byId.same.reason,low:byId.low.status,group:byId.meta.meta.group,
      quiet:byId.meta.meta.quiet,tags:byId.meta.meta.tags.length,charts:v.count}));
  } finally {await browser.close()}
});
