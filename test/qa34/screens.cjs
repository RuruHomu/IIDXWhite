'use strict';
// Optional local screenshots. No source images or private account data are used.
const {test}=require('node:test');
const {browserOffline,desktop,root}=require('./lab.cjs');
const fs=require('node:fs'),path=require('node:path');
const output=path.join(root,'.verify','qa34');
test('独立验收界面截图',async t=>{
  const browser=await browserOffline();
  fs.mkdirSync(output,{recursive:true});
  try{
    const {p}=await desktop(t,browser);
    for(const [width,height] of [[1220,840],[824,580],[360,700]]) {
      const shot=async name=>{
        await p.evaluate(()=>window.scrollTo(0,0));
        await p.screenshot({path:path.join(output,name+'-'+width+'.png'),fullPage:true,scale:'css',animations:'disabled'});
      };
      await p.setViewportSize({width,height});
      if(width===1220){
        await p.locator('#nav [data-tab="离线剪辑"]').click();await shot('offline');
        await p.locator('#nav [data-tab="开练"]').click();await shot('obs');
        await p.locator('#nav [data-tab="设置"]').click();
      }
      await p.click('#settingsPlayer');
      await shot('player');
      await p.click('#settingsPublish');
      if(await p.isChecked('#autoPublish'))await p.click('#autoPublish');
      if(await p.isChecked('#joinGroup'))await p.click('#joinGroup');
      await shot('publish-default');
      await p.click('#autoPublish');
      if(!await p.isChecked('#coverLocal'))await p.click('#coverLocal');
      await p.fill('#coverFolder','D:\\IIDX\\示例封面');
      await p.click('#joinGroup');
      await p.fill('#groupName','IIDX-12');
      await p.click('#quiet');
      await shot('publish-expanded');
      await p.click('#settingsGeneral');
      await shot('general');
      await p.click('#releaseNotes');await p.locator('#releaseDialog').waitFor();
      await shot('release');await p.keyboard.press('Escape');
    }
  }finally{await browser.close()}
});
