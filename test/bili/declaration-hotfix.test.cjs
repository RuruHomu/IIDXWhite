'use strict';
// Inject the production page driver into an already uploaded, local-only
// form. No profile, file chooser, real media or submission command is used.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {browserOffline}=require('../qa34/lab.cjs');
const {BiliWindow,uploadURL}=require('../../bili-browser.cjs');
const {fillAndVerify}=require('../../bili-form.cjs');

const statement='内容无需标注',filename='离线测试曲 SPL HC.mp4';
const meta={title:'离线测试曲 SPL HC',category:'游戏',desc:'本机测试',tags:[statement],
 declaration:statement,group:'',quiet:false,autoPublish:false};
const timing={stepMs:280,settle:60,pollMs:18,formMs:450};
let browser;
before(async()=>{browser=await browserOffline()});
after(async()=>{await browser?.close()});

const html=`<!doctype html><html lang="zh"><meta charset="utf-8">
<style>
 body{font:15px sans-serif;margin:24px} section{position:absolute;left:130px;top:490px}
 #selector{display:inline-block;width:410px;margin:0 12px;vertical-align:middle}
 #selector>*{box-sizing:border-box;display:block;width:100%;height:42px;padding:8px;
  background:white;border:1px solid grey;cursor:pointer}
 #popup{position:fixed;margin:0;padding:0;background:white;list-style:none;border:1px solid #aaa}
 #popup>*{box-sizing:border-box;cursor:pointer;min-height:38px;padding:8px}
 #licence{display:block;margin:16px} aside{position:absolute;left:850px;top:80px}
</style>
<div class="file-item"><span class="file-item-content-name">${filename}</span>
 <div class="file-item-content-status-text"><span class="success">上传完成</span></div></div>
<input placeholder="请输入稿件标题" value="${meta.title}">
<div class="archive-info-editor"><div class="ql-editor" contenteditable="true"><p>${meta.desc}</p></div></div>
<div class="select-controller"><span class="select-item-cont">游戏</span></div>
<div class="tag-pre-wrp" data-trap><span class="label-item-v2-content">${statement}</span></div>
<input placeholder="按回车键Enter创建标签">
<div class="season-item" data-trap><button class="season-item-title">${statement}</button></div>
<div class="task-title-text" data-trap>${statement}</div>
<aside data-trap>推荐内容<button>${statement}</button></aside>
<section><strong>* 创作声明</strong><div id="selector"></div>
 <label id="licence" data-trap><input type="checkbox">我同意另外授权本作品</label></section>
<button type="submit" data-trap>立即投稿</button></html>`;

async function fixture(t,config={}){
 const ctx=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:1280,height:760}});
 const external=[],errors=[],actions=[];
 t.after(async()=>{
  await ctx.close();
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
 });
 await ctx.route('**/*',r=>{
  if(r.request().url()===uploadURL&&r.request().isNavigationRequest())
   return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
  external.push(r.request().url());return r.abort();
 });
 await ctx.routeWebSocket('**/*',ws=>{external.push(ws.url());ws.close()});
 const app=new BiliWindow({open:async()=>ctx});
 const p=await ctx.newPage();
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto(uploadURL,{waitUntil:'domcontentloaded'});
 app.tabs.set('offline',p);
 await p.evaluate(({spec,want})=>{
  const box=document.querySelector('#selector');
  const hint='请选择符合您视频内容的创作声明';
  const status=window.stats={opens:0,choices:0,traps:[],above:false};
  document.addEventListener('click',ev=>{
   const trap=ev.target.closest('[data-trap]');
   if(trap){ev.preventDefault();status.traps.push(trap.innerText||trap.tagName)}
  },true);
  if(spec.recommendation)document.querySelector('aside button').setAttribute('role','option');
  function render(value=''){
   if(spec.noField){box.parentElement.remove();return}
   const input=document.createElement(spec.text?'div':'input');
   if(spec.text){
    input.setAttribute('role','combobox');input.setAttribute('aria-label','创作声明');
    input.innerHTML='<span></span>';input.firstChild.textContent=value||hint;
   }else{
    input.readOnly=true;input.placeholder=hint;input.value=value;
   }
   if(spec.aria||spec.text){
    input.setAttribute('aria-controls','popup');
    input.setAttribute('aria-expanded','false');
   }
   input.addEventListener('click',()=>{status.opens++;show()});
   box.replaceChildren(input);
  }
  function show(){
   document.querySelector('#popup')?.remove();
   if(spec.rerender)render();
   const trigger=box.firstChild;
   const r=trigger.getBoundingClientRect();
   if(trigger.hasAttribute('aria-expanded'))trigger.setAttribute('aria-expanded','true');
   const popup=document.createElement(spec.plain?'div':'ul');
   popup.id='popup';
   if(spec.aria||spec.text)popup.setAttribute('role','listbox');
   Object.assign(popup.style,{left:r.left+'px',width:r.width+'px',bottom:innerHeight-r.top+5+'px'});
   const add=(value,valid=false)=>{
    const row=document.createElement(spec.plain?'div':'li');
    if(spec.aria||spec.text)row.setAttribute('role','option');
    row.innerHTML='<div><span><em></em></span></div>';
    row.querySelector('em').textContent=value;
    if(!valid)row.setAttribute('data-trap','');
    popup.append(row);return row;
   };
   if(!spec.near){
    const entry=add(want,!spec.duplicate&&!spec.disabled&&!spec.hidden);
    if(spec.split)entry.querySelector('em').innerHTML='<span>内容无</span><span>需标注</span>';
    if(spec.duplicate)add(want);
    if(spec.hidden)entry.hidden=true;
    if(spec.highlight)entry.setAttribute('aria-selected','true');
    if(spec.disabled)entry.setAttribute('aria-disabled','true');
    entry.addEventListener('click',()=>{
     status.choices++;
     if(spec.ignore)return;
     popup.remove();
     if(spec.rerender)setTimeout(()=>render(want),34);
     else render(want);
    });
   }
   for(const s of ['内容由 AI 生成','内容含有虚构演绎','内容仅供娱乐','个人观点，仅供参考'])add(s);
   if(spec.near)add('内容无需标注（测试）');
   if(spec.prefixed)add(want).prepend('取消');
   document.body.append(popup);
   status.above=popup.getBoundingClientRect().bottom<r.top;
  }
  render(spec.initial);
  if(spec.open)show();
 },{spec:config,want:statement});
 const act=(op,extra)=>{
  assert.ok(['read','openDeclaration','declaration'].includes(op),'Unexpected operation '+op);
  actions.push(op);
  return app.call('page',{id:'offline',filename,confirmedFile:true,op,meta,...extra});
 };
 const check=(write=true)=>fillAndVerify(act,meta,{...timing,write});
 const stats=()=>p.evaluate(()=>({...window.stats,grant:document.querySelector('#licence input')?.checked,
  value:document.querySelector('#selector input')?.value??document.querySelector('#selector')?.innerText}));
 return {act,check,p,stats,actions};
}
const missing=fields=>assert.ok(fields.length===1&&fields[0].includes('创作声明'),JSON.stringify(fields));
async function safe(f){
 const s=await f.stats();
 assert.deepEqual(s.traps,[]);
 assert.notEqual(s.grant,true);
 return s;
}
for(const [name,spec] of [
 ['无组件类名且向上展开的 div 菜单',{plain:true}],
 ['嵌套 li 且控件异步重绘',{rerender:true}],
 ['同一选项的文字分布在两个元素',{split:true,aria:true}],
 ['已展开的带语义菜单',{aria:true,open:true}],
 ['无 input 的组合框',{text:true}],
 ['页面有同名的推荐项',{recommendation:true,aria:true}]
])test('创作声明 · '+name+'，仅选择正确选项一次并回读',async t=>{
 const f=await fixture(t,spec);
 const fields=await f.check();
 const s=await safe(f);
 assert.deepEqual(fields,[]);
 assert.equal(s.value,statement);assert.equal(s.above,true);
 assert.equal(s.choices,1);assert.equal(s.opens,spec.open?0:1);
 assert.deepEqual(await f.check(false),[]);
 assert.equal((await safe(f)).choices,1);
});
test('创作声明 · 菜单中显示文字不等于已选，只核对时不得改动',async t=>{
 const f=await fixture(t,{aria:true,open:true,highlight:true});
 const before=await f.stats();
 missing(await f.check(false));
 assert.deepEqual(await safe(f),before);
 assert.ok(f.actions.every(op=>op==='read'));
});
test('创作声明 · 点击后仍未回写时保留缺项',async t=>{
 const f=await fixture(t,{ignore:true,aria:true});
 missing(await f.check());
 const s=await safe(f);
 assert.equal(s.value,'');assert.equal(s.choices,1);
});
for(const [name,spec] of [
 ['仅有近似文字',{near:true}],
 ['语义菜单的子节点精确但整项是「取消内容无需标注」',{near:true,prefixed:true,aria:true}],
 ['普通菜单的子节点精确但整项是「取消内容无需标注」',{near:true,prefixed:true,plain:true}],
 ['列表中有两个相同选项',{duplicate:true,aria:true}],
 ['选项不可用',{disabled:true,aria:true}],
 ['隐藏选项',{hidden:true,aria:true}],
 ['无声明字段的同名推荐项',{noField:true,recommendation:true}],
 ['已选择其他声明',{initial:'内容含有虚构演绎',aria:true}],
 ['只有不相关的同名推荐项',{near:true,recommendation:true}]
])test('创作声明 · '+name+'，不得误选',async t=>{
 const f=await fixture(t,spec);
 missing(await f.check());
 const s=await safe(f);
 assert.equal(s.choices,0);assert.equal(s.value,spec.noField?undefined:spec.initial||'');
});
test('创作声明 · 稿件在回读与写入之间切换时停止',async t=>{
 const f=await fixture(t,{aria:true,open:true});
 assert.equal((await f.act('read')).phase,'uploaded');
 await f.p.locator('.file-item-content-name').evaluate(n=>{n.textContent='另一条稿件.mp4'});
 assert.equal((await f.act('declaration')).phase,'mismatch');
 assert.equal((await safe(f)).choices,0);
});
test('创作声明 · 正确值已存在时不重复操作',async t=>{
 const f=await fixture(t,{initial:statement,aria:true});
 const before=await f.stats();
 assert.deepEqual(await f.check(),[]);
 assert.deepEqual(await safe(f),before);
 assert.ok(f.actions.every(op=>op==='read'));
});
for(const other of [false,true])test('创作声明 · 单选组件'+(other?'保留用户原选项':'读取实际选中值'),async t=>{
 const f=await fixture(t);
 await f.p.locator('#selector').evaluate((box,occupied)=>{
  box.innerHTML='<div role="radiogroup" aria-label="创作声明">'+
    '<label><input type="radio" name="statement" value="none">内容无需标注</label>'+
    '<label data-trap><input type="radio" name="statement" value="other">内容含有虚构演绎</label></div>';
  box.querySelector('[value=other]').checked=occupied;
 },other);
 const fields=await f.check();
 if(other)missing(fields);else assert.deepEqual(fields,[]);
 assert.equal(await f.p.locator('#selector input:checked').getAttribute('value'),other?'other':'none');
 await safe(f);
});
test('创作声明 · 其它区域同名单选无法代替声明字段',async t=>{
 const f=await fixture(t,{noField:true});
 await f.p.locator('aside').evaluate(n=>{
  n.innerHTML='推荐内容<label><input type="radio" checked>内容无需标注</label>';
 });
 missing(await f.check(false));
 await safe(f);
});
test('创作声明 · 选项打开后用户改选时不覆盖',async t=>{
 const f=await fixture(t,{aria:true,open:true});
 assert.equal((await f.act('read')).declarationChoice,true);
 await f.p.locator('#selector input').evaluate(n=>{n.value='内容仅供娱乐'});
 const result=await f.act('declaration');
 assert.notEqual(result.acted,true);
 const s=await safe(f);
 assert.equal(s.choices,0);assert.equal(s.value,'内容仅供娱乐');
});
test('创作声明 · 选项被移除时不对同名推荐项重试',async t=>{
 const f=await fixture(t,{aria:true,open:true});
 assert.equal((await f.act('read')).declarationChoice,true);
 await f.p.evaluate(()=>{
  document.querySelector('#popup').remove();
  document.querySelector('aside button').setAttribute('role','option');
 });
 assert.notEqual((await f.act('declaration')).acted,true);
 await safe(f);
});
test('创作声明 · 已展开的空菜单稍后才渲染，等候期间不能再次开关',async t=>{
 const f=await fixture(t,{aria:true,open:true});
 await f.p.evaluate(()=>{
  const popup=document.querySelector('#popup');
  const entries=[...popup.children];
  popup.replaceChildren();
  window.finishRender=()=>popup.replaceChildren(...entries);
 });
 let started=false;
 const action=async(op,extra)=>{
  const result=await f.act(op,extra);
  if(!started&&op==='read'){
   started=true;
   await f.p.evaluate(()=>{setTimeout(window.finishRender,70)});
  }
  return result;
 };
 assert.deepEqual(await fillAndVerify(action,meta,timing),[]);
 const s=await safe(f);
 assert.equal(s.opens,0);assert.equal(s.choices,1);assert.equal(s.value,statement);
});
test('创作声明 · 页面短暂显示成功又撤销，最终核对应保留缺项',async t=>{
 const f=await fixture(t,{aria:true});
 let seen=false;
 const action=async(op,extra)=>{
  const result=await f.act(op,extra);
  if(op==='read'&&result.flags?.declaration&&!seen){
   seen=true;
   await f.p.locator('#selector input').evaluate(n=>{n.value=''});
  }
  return result;
 };
 missing(await fillAndVerify(action,meta,timing));
 const s=await safe(f);
 assert.ok(seen);assert.equal(s.value,'');assert.equal(s.choices,1);
});
