process.env.IIDX_TEST='check';
const a=require('./assistant.cjs');
(async()=>{
 for(let f of process.argv.slice(2))await a.scan(f);
 console.log(a.report());
})().catch(e=>{console.error(e);process.exitCode=1}).finally(a.close);
