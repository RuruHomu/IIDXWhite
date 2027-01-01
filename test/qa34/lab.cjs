'use strict';
// Process-isolated, offline desktop tests. The real native Node protocol, settings,
// validation and persistence run against a unique throwaway IIDX_DATA directory.
// The synthetic bridge replaces Windows file dialogs only. It never calls OBS or Bilibili.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const root = path.resolve(__dirname, '../..');
const allow = new Set(['view','list','daily','changelog','savePlayer','saveRetention','savePublish','savePosting','saveUploadDefault','missingSkipSources','importCharts','setManualPublication','clearResults']);
const guard = path.join(__dirname, 'deny-network.cjs');

async function disposable(t, {source = root, data = null, localOnly=false} = {}) {
  const dir = fs.mkdtempSync(path.join(__dirname, 'run-'));
  const file = path.join(dir, 'practice.json');
  const folder = path.join(dir, '封面 目录');
  const makeSource = name => path.join(source, name);
  fs.mkdirSync(folder);
  if(data) fs.writeFileSync(file, JSON.stringify(data));
  const ops = [], refused = [], errors = [];
  let app, closed, pending = new Map(), serial = 0;
  function ask(body) {
    if (!allow.has(body.op)) {
      refused.push(body.op);
      return Promise.reject(new Error('Operation not permitted during QA34: '+body.op));
    }
    if(body.op !== 'view' && body.op !== 'list') ops.push(body);
    return new Promise((resolve,reject) => {
      const id = ++serial;
      const timer = setTimeout(() => {
        pending.delete(id); reject(new Error('QA34 no reply for '+body.op));
      }, 5000);
      pending.set(id, reply => {
        clearTimeout(timer);
        if (reply.error) reject(new Error(reply.error));
        else resolve(reply.value);
      });
      app.stdin.write(JSON.stringify({t:'api',id,body})+'\n');
    });
  }
  async function stop() {
    if(!app) return;
    if(app.exitCode === null && app.signalCode === null) {
      app.stdin.end();
      const timeout = setTimeout(() => app.kill(), 2500);
      try { await closed; } finally { clearTimeout(timeout); }
    }
    app = null;
  }
  async function boot() {
    await stop();
    const env = {...process.env};
    for (const k of Object.keys(env)) if (/^(IIDX_|NODE_OPTIONS$)/i.test(k)) delete env[k];
    Object.assign(env, {IIDX_DESKTOP:'1', IIDX_DATA:dir, IIDX_NO_UPLOAD:localOnly?'1':'0',
      IIDX_HEADLESS:'1', NODE_PATH:path.join(root,'node_modules')});
    const runtime=source!==root&&fs.existsSync(makeSource('node.exe'))?makeSource('node.exe'):process.execPath;
    app = spawn(runtime,['--require',guard,makeSource('assistant.cjs')], {
      windowsHide:true,cwd:dir,env,stdio:['pipe','pipe','pipe']
    });
    app.stderr.setEncoding('utf8');
    app.stderr.on('data', s => errors.push(s));
    closed = once(app, 'close');
    const lines = createInterface({input:app.stdout,crlfDelay:Infinity});
    await new Promise((resolve, reject) => {
      const time = setTimeout(() => reject(new Error('QA34 backend startup timeout')), 6000);
      app.once('close', code => {
        clearTimeout(time);
        for(const done of pending.values()) done({error:'Backend closed'});
        pending.clear();
        reject(new Error('Backend exited '+code+' '+errors.join('')));
      });
      lines.on('line', line => {
        if (!line.startsWith('@iidx@')) return;
        const msg = JSON.parse(line.slice(6));
        if (msg.t === 'started') {clearTimeout(time);resolve();return;}
        if (msg.t === 'native') {
          refused.push(msg.command);
          app.stdin.write(JSON.stringify({t:'answer',seq:msg.seq,error:'Native calls disabled in QA34'})+'\n');
          return;
        }
        if (msg.t === 'reply') {
          pending.get(msg.id)?.(msg);
          pending.delete(msg.id);
        }
      });
    });
  }
  t.after(async () => {
    await stop();
    // Delete only known files from this test's own freshly generated folder.
    assert.equal(path.dirname(fs.realpathSync(dir)), fs.realpathSync(__dirname));
    assert.match(path.basename(dir), /^run-[A-Za-z0-9_-]+$/);
    for (const f of ['practice.json','practice.previous.json','areas.json','daily.csv','songs.json']) {
      const candidate=path.join(dir,f);
      if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
    }
    for (const f of [folder,path.join(dir,'clips'),dir]) {
      if(fs.existsSync(f)) fs.rmdirSync(f);
    }
    assert.deepEqual(refused, [], 'Unexpected native or destructive operation');
    assert.deepEqual(errors, [], 'Unexpected backend errors');
  });
  await boot();
  return {ask,boot,source,folder,ops,view:()=>ask({op:'view'}),
    csv:()=>fs.readFileSync(path.join(dir,'daily.csv'),'utf8'),
    saved:()=>JSON.parse(fs.readFileSync(file,'utf8'))};
}

async function desktop(t,browser,options={}) {
  const lab = await disposable(t,options);
  const {source} = lab;
  const errors = [], external = [];
  const context = await browser.newContext({
    offline:true, serviceWorkers:'block', deviceScaleFactor:options.scale||1.5, viewport:options.viewport||{width:1220,height:800}
  });
  await context.route('**/*', async route => {
    const u=new URL(route.request().url());
    if (u.origin === 'https://iidx.local' && ['/workbench.html','/mascot.png'].includes(u.pathname)) {
      const web=fs.existsSync(path.join(source,'web','workbench.html'))?path.join(source,'web'):source;
      return route.fulfill({path:path.join(web,u.pathname.slice(1)),
        contentType:u.pathname.endsWith('html')?'text/html; charset=utf-8':'image/png'});
    }
    external.push(u.href);
    return route.abort();
  });
  await context.routeWebSocket('**/*', ws => {external.push(ws.url());ws.close()});
  const p = await context.newPage();
  p.setDefaultTimeout(3500);
  p.on('pageerror', e=>errors.push(e.message));
  p.on('dialog', d=>{errors.push(d.message());d.dismiss()});
  let picked = lab.folder;
  await p.exposeFunction('qa34request', body => {
    if(body.op === 'pickFolder') {lab.ops.push(body);return picked;}
    if(body.op === 'obsLaunch' && options.onLaunch) {lab.ops.push(body);return options.onLaunch(body);}
    return lab.ask(body);
  });
  await p.addInitScript(() => {
    let send;
    window.chrome.webview={
      addEventListener(e,handler) { if(e==='message')send=handler; },
      async postMessage({id,body}) {
        const data = {t:'reply',id};
        try { data.value=await window.qa34request(body); }
        catch(e) { data.error=e.message; }
        send({data});
      }
    };
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(external, [], 'Unexpected network request');
    assert.deepEqual(errors, [], 'UI errors');
  });
  const settings = async () => {
    await p.goto('https://iidx.local/workbench.html');
    try {
      await p.waitForFunction(() => typeof latest!=='undefined' && latest?.desktop);
    }catch(e){
      throw Error(e.message+' UI '+JSON.stringify(errors)+' '+(await p.innerText('body')).slice(0,800));
    }
    await p.locator('#nav [data-tab="设置"]').click();
  };
  await settings();
  return {...lab,p,choose:path=>picked=path,async restart(){
    await p.goto('about:blank');await lab.boot();await settings();
  }};
}

async function browserOffline() {
  return require('playwright-core').chromium.launch({
    headless:true,channel:'msedge',
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-gpu','--disable-extensions','--disable-sync','--no-first-run','--mute-audio']
  });
}
module.exports = {root,disposable,desktop,browserOffline};
