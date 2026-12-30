'use strict';
const {spawn}=require('child_process');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const version=process.argv[2]==='v3'?'v3':'v2';
const fs=require('node:fs');
const name='preview-'+version+'-'+process.pid+'-'+Date.now();
const room=path.join(__dirname,'obs','cases',name);
fs.mkdirSync(room,{recursive:true});
// Keep the original snapshots read-only. The player previews the finished MP4.
fs.copyFileSync(path.join(__dirname,version,'practice.json'),path.join(room,'practice.json'),fs.constants.COPYFILE_EXCL);
const child=spawn(process.execPath,['assistant.cjs'],{cwd:root,env:{...process.env,IIDX_HEADLESS:'1',IIDX_TEST:'obs',IIDX_OBS_CASE:name,IIDX_NO_UPLOAD:''},windowsHide:true});
child.stderr.pipe(process.stderr);
const timeout=setTimeout(()=>{child.kill();process.exit(1)},35000);
child.stdout.once('data',async chunk=>{
 let browser;
 try{
  browser=await require('playwright-core').chromium.launch({channel:'msedge',headless:true});
  const p=await browser.newPage({viewport:{width:1280,height:960}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>{errors.push(d.message());d.dismiss()});
  await p.goto(chunk.toString().trim());
  await p.waitForFunction(()=>typeof catalog!='undefined'&&catalog.length>12000&&latest?.rows.length===11);
  assert.equal(await p.isVisible('#results'),false);
  await p.locator('#nav button').nth(2).click();
  assert.equal(await p.isVisible('#results'),true);
  const previews=p.getByRole('button',{name:'首尾预览'});
  assert.equal(await previews.count(),4);
  const imageReady=async(which)=>p.waitForFunction(which=>{
   const img=document.getElementById('pic');
   return document.querySelector('button[data-shot="'+which+'"].on')&&img.complete&&img.naturalWidth===960&&document.getElementById('pictureTime').textContent!=='读取中…';
  },which);
  await previews.first().click();
  await imageReady('last');
  assert.equal(await p.locator('#fields').isVisible(),false);
  if(version==='v3')assert.match(await p.locator('#cutNote').textContent(),/静音黑屏 1[234] 帧/);
  await p.locator('#editor').screenshot({path:path.join(room,'预览检查.png')});
  for(let which of ['first','intro','score','last']){
   await p.locator('button[data-shot="'+which+'"]').click();
   await imageReady(which);
   console.log(which,await p.locator('#pictureTime').textContent());
   let [red,green,blue]=await p.locator('#pic').evaluate(img=>{
     const cv=document.createElement('canvas');cv.width=80;cv.height=45;
     const g=cv.getContext('2d');g.drawImage(img,0,0,80,45);
     const pic=g.getImageData(0,0,80,42).data;
     let rgb=[0,0,0];for(let i=0;i<pic.length;i+=4)for(let j=0;j<3;j++)rgb[j]+=pic[i+j]/(80*42);
     return rgb;
   });
   if(which==='first')assert.ok(Math.max(red,green,blue)<2);
   else if(which==='last')assert.ok(blue>green+25 && red>green+12);
   else assert.ok(blue+green+red>80);
  }
  await p.locator('#close').click();
  assert.equal(await p.locator('#all').evaluate(el=>el.open),false);
  await p.locator('#all summary').click();
  await p.waitForFunction(()=>document.getElementById('skipped').textContent.includes('switch'));
  assert.match(await p.locator('#skipped').textContent(),/未找到完整进场黑屏/);
  assert.equal(await p.getByRole('button',{name:/核对/}).count(),0);
  assert.equal(await p.getByRole('button',{name:'首尾预览'}).count(),4);
  assert.deepEqual(errors,[]);
  console.log('Edge preview passed');
 }finally{await browser?.close();child.kill();clearTimeout(timeout)}
});
