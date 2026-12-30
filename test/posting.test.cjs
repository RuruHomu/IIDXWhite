'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const {meta,postingFields,legacyPosting}=require('../bili.cjs');
const row={id:'sample',title:'测试',lamp:1,chart:'SPH',level:11,at:34,key:'demo',date:'2026-01-01',out:'sample.mp4'};
test('投稿简介 · 新生成的成片可以省略或自定义设备和手法',()=>{
 assert.doesNotMatch(meta({...row,posting:postingFields()}).desc,/设备|手法/);
 assert.match(meta({...row,posting:postingFields({device:'  手台 ',style:'  2P  '})}).desc,/设备：手台\n手法：2P\n日期：2026-01-01/);
 assert.throws(()=>postingFields({device:'a'.repeat(61)}),/最多 60/);
 assert.throws(()=>postingFields({style:'1P\n第二行'}),/一行/);
 assert.equal(meta(row).desc,meta({...row,posting:legacyPosting}).desc);
});
test('投稿简介 · 升级保留个人旧模板，保存后重启可用，历史稿件不受改动',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'IIDX-简介-'));
 t.after(()=>{
  for(const f of ['areas.json','practice.json','practice.previous.json']){
   const target=path.join(dir,f);if(fs.existsSync(target))fs.unlinkSync(target);
  }
  fs.rmdirSync(path.join(dir,'clips'));fs.rmdirSync(dir);
 });
 const script=String.raw`const app=require('./assistant.cjs');
 (async()=>{
  const before=app.view();
  if(process.env.WANT_SAVE)await app.act({op:'savePosting',device:'  街机  ',style:''});
  const after=app.view();
  console.log(JSON.stringify([before.posting,after.posting,after.rows[0]?.meta.desc]));
 })().catch(e=>{console.error(e);process.exitCode=1})`;
 const run=save=>JSON.parse(cp.execFileSync(process.execPath,['-e',script],{
  windowsHide:true,cwd:path.resolve(__dirname,'..'),encoding:'utf8',env:{...process.env,IIDX_TEST:'',IIDX_DATA:dir,IIDX_DESKTOP:'1',IIDX_NO_UPLOAD:'0',WANT_SAVE:save?'yes':''}
 }));
 const blank=postingFields(),user={device:'街机',style:''};
 assert.deepEqual(run(),[blank,blank,null]);
 fs.writeFileSync(path.join(dir,'practice.json'),JSON.stringify({rows:[row],history:{},done:{},pending:[]}));
 assert.deepEqual(run(true),[legacyPosting,user,meta(row).desc]);
 assert.deepEqual(run(),[user,user,meta(row).desc]);
});
