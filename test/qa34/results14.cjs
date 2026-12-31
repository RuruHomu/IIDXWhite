'use strict';
// Optional offline regression for the 20 local SP 2P reference recordings.
// node test/qa34/results14.cjs "D:\IIDX\适配"
// This checks the detector on individual frames, not the edition or the
// boundaries (test/generations-real.cjs checks those from the full stream).
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{PNG}=require('pngjs'),{randomUUID}=require('node:crypto');
const {truth}=require('../cross-acceptance.test.cjs');
const seconds={
 24:513.75,25:320.25,26:503.25,'26b':664.75,27:574.25,28:272.75,29:245.75,
 30:243.75,31:249.75,32:265.75,33:267.45,34:710.25,35:660.75,36:673.25,
 37:632.75,38:625.25,39:539.75,40:468.75,41:380.25,42:433.25,43:411.25
};
if(!process.argv[2])throw Error('请指定存放 20 份参考实录的目录');
const root=path.resolve(__dirname,'../..'),media=fs.realpathSync(process.argv[2]),names=fs.readdirSync(media);
const files=truth.map(({id})=>{
 const choices=names.filter(n=>n.startsWith(parseInt(id,10)+'.')&&/\.mp4$/i.test(n));
 assert.equal(choices.length,1,'样本编号应唯一 '+id);
 const file=fs.realpathSync(path.join(media,choices[0]));
 assert.equal(path.dirname(file),media);
 assert.ok(Number.isFinite(seconds[id]));
 return file;
});
const ff=path.join(root,'ffmpeg.exe'),run='stills-'+randomUUID().slice(0,12);
const dir=path.join(root,'test','obs','cases',run);
assert.ok(!fs.existsSync(dir));
for(const key in process.env)if(key.startsWith('IIDX_'))delete process.env[key];
Object.assign(process.env,{IIDX_TEST:'obs',IIDX_OBS_CASE:run,IIDX_NO_UPLOAD:'1',IIDX_DRY_RUN:'1'});
const deny=()=>{throw Error('仅允许本地识别')};
require('node:net').Socket.prototype.connect=deny;
require('node:net').Server.prototype.listen=deny;
globalThis.fetch=deny;
const app=require('../../assistant.cjs');
assert.ok(app.view().noUpload);
assert.equal(fs.realpathSync(dir),dir);
const options={windowsHide:true,maxBuffer:20*1024*1024};
function frame(args,input){
 return execFileSync(ff,['-nostdin','-v','error','-threads','2',...args,'-an','-frames:v','1',
  '-threads','1','-compression_level','2','-c:v','png','-f','image2pipe','pipe:1'],{...options,input});
}
const fields=['title','chart','notes','level','side','mode','prev','lamp','prevKind','lampKind',
 'prevDj','dj','prevScore','score','prevBp','bp'];
async function check(){
 const mismatches=[];
 for(const [i,expected] of truth.entries()){
  const source=frame(['-ss',String(seconds[expected.id]),'-i',files[i]]);
  for(const height of [1080,720,540]){
   const png=height===1080?source:frame(['-i','pipe:0','-vf','scale=-2:'+height+':flags=area'],source);
   const im=PNG.sync.read(png);assert.equal(im.height,height);
   const result=await app.readResult(im,{mode:'SP',side:'2P'},expected.gameVersion);
   for(const field of fields)if(result[field]!==expected[field])
    mismatches.push({sample:expected.id,height,field,expected:expected[field],actual:result[field]});
  }
 }
 assert.deepEqual(mismatches,[]);
 assert.equal(fs.readdirSync(path.join(dir,'clips')).length,0);
 console.log('Verified '+truth.length+' results at 1080p, 720p and 540p. No exports or uploads.');
}
check().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
 await app.close();
 process.chdir(root);
 // The only scratch files are copies of the two offline OCR dictionaries.
 for(const lang of ['jpn','eng']){
  const leaf=lang+'.traineddata.gz',temp=path.join(dir,'ocr',leaf);
  if(!fs.existsSync(temp))continue;
  assert.equal(fs.realpathSync(temp),temp);
  const original=path.join(root,'node_modules/@tesseract.js-data',lang,'4.0.0_best_int',leaf);
  assert.ok(fs.readFileSync(original).equals(fs.readFileSync(temp)));
  fs.unlinkSync(temp);
 }
 for(const target of [path.join(dir,'ocr'),path.join(dir,'clips'),dir])
  if(fs.existsSync(target)&&fs.realpathSync(target)===target&&!fs.readdirSync(target).length)fs.rmdirSync(target);
});
