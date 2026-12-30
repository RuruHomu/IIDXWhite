'use strict';
// Explicit network check, outside npm test. Never writes the active database.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const catalog=require('../catalog.cjs');
const dir=path.join(__dirname,'..','.verify','catalog35');
async function main(){
 assert.equal(process.argv[2],'--live','Run node test/catalog-sync.cjs --live to contact public catalogues.');
 fs.mkdirSync(dir,{recursive:true});
 const before=path.join(dir,'songs-before.json');
 const input=fs.existsSync(before)?before:path.join(__dirname,'..','songs.json');
 const existing=JSON.parse(fs.readFileSync(input,'utf8'));
 const checks=[];
 const full=process.argv.includes('--full');
 for(const id of full?['all']:[...catalog.sources.map(x=>x.id),'all']){
  const start=Date.now(),requests=[];
  const result=await catalog.update(existing,{...(full?{graceMs:30000,timeoutMs:45000}:{}),fetchImpl:async(url,options)=>{
   const source=catalog.sources.find(s=>url.startsWith(s.url));
   assert.ok(source);
   if(id!=='all'&&id!==source.id)throw Error('offline');
   try{
    const r=await fetch(url,options);
    requests.push({url,status:r.status});
    console.log(id,new URL(url).pathname,r.status,Date.now()-start,'ms');return r;
   }catch(e){
    console.log(id,new URL(url).pathname,e.cause?.code||'stopped');throw e;
   }
  }});
  const {rows,...details}=result;
  if(id!=='all'){
   assert.equal(result.sources.filter(s=>s.ok).length,1);
   assert.equal(result.sources.find(s=>s.ok).id,id);
  }else{
   fs.writeFileSync(path.join(dir,'candidate.json'),JSON.stringify(rows));
  }
  const byKey=new Map(rows.map(r=>[r.key,r]));
  assert.equal(byKey.size,rows.length);
  assert.ok(existing.every(r=>byKey.get(r.key)?.notes===r.notes&&byKey.get(r.key)?.title===r.title));
  const ms=Date.now()-start;
  console.log(id,ms,'ms',details.stats,details.sources.filter(s=>!s.ok).map(s=>s.name));
  const repeated=catalog.merge(rows,rows);
  assert.equal(repeated.added,0);
  assert.deepEqual(repeated.rows,rows);
  checks.push({id,ms,requests,...details});
  fs.writeFileSync(path.join(dir,full?'live-all.json':'live.json'),JSON.stringify(checks,null,2));
  if(full)assert.equal(result.sources.filter(s=>s.ok).length,catalog.sources.length,'未能收齐三站完整数据');
 }
}
main().catch(e=>{console.error(e.message.slice(0,200),e.sources);process.exitCode=1});
