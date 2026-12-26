const {spawn}=require('child_process'),assert=require('assert/strict');
const child=spawn(process.execPath,['assistant.cjs'],{env:{...process.env,IIDX_HEADLESS:'1',IIDX_TEST:'check'}});
child.stderr.pipe(process.stderr);
const timeout=setTimeout(()=>{child.kill();process.exit(1)},25000);
child.stdout.once('data',async chunk=>{
 let browser;
 try{
 browser=await require('playwright-core').chromium.launch({channel:'msedge',headless:true});
 let p=await browser.newPage();p.on('pageerror',console.error);
 await p.goto(chunk.toString().trim());
 await p.waitForFunction(()=>typeof catalog!='undefined'&&catalog.length>12000&&latest?.rows.length===10);
 console.log(await p.evaluate(()=>[catalog.length,latest.rows.length,latest.known,document.title]));
 await p.evaluate(()=>edit(latest.rows[0]));
 assert(await p.locator('#pic').evaluate(x=>x.naturalWidth===960));
 console.log('preview OK');
 }finally{await browser?.close();child.kill();clearTimeout(timeout)}
});