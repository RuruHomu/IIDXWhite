'use strict';
// A capture can be renamed between runs. Require an exact cache-key match
// for the original pathname, byte size, mtime, layout and cut version.
// Never rename a capture, patch test/v2 data or trust an unrelated "4.mp4".
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function sourceFor(r,prior){
  if(fs.existsSync(r.f))return r.f;
  const files=[process.env.IIDX_TEST_FULL,path.join(path.dirname(r.f),'4.mp4')].filter(Boolean);
  const config=JSON.stringify(require('../areas.json'));
  for(const f of files){
    if(!fs.existsSync(f))continue;
    const st=fs.statSync(f);
    const key=crypto.createHash('sha256')
      .update([r.f,st.size,st.mtimeMs,config,r.edit.version].join('|')).digest('hex').slice(0,20);
    if(st.isFile()&&prior.done?.[key]===true)return path.resolve(f);
  }
  throw Error('找不到与原测试录像指纹一致的文件，设置 IIDX_TEST_FULL 指向同一份录像');
}
function fullRecording(){
  const original='E:\\完整录像.mp4';
  if(fs.existsSync(original))return original;
  const previous=require('./v2/practice.json');
  const row=previous.rows.find(r=>r.f===original&&r.edit?.version);
  if(!row)throw Error('缺少原始整场录像的校验记录');
  return sourceFor(row,previous);
}
module.exports={sourceFor,fullRecording};
if(require.main===module)console.log(fullRecording());
