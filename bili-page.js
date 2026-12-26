// Runs inside the assistant's Bilibili view only. No host objects or HTTP calls.
// Each invocation is synchronous, so navigation never leaves a script running.
(function iidxForm(args) {
 'use strict';
 const {op,meta:m}=args;
 if(location.protocol!=='https:'||location.host!=='member.bilibili.com'||
    !/^\/platform\/upload\/video(?:\/frame)?\/?$/.test(location.pathname))return {phase:'outside'};
 const norm=s=>String(s??'').replace(/\u200b/g,'').replace(/\u00a0/g,' ').replace(/\r/g,'').trim();
 const visible=n=>!!(n&&n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden');
 const items=css=>Array.from(document.querySelectorAll(css)).filter(visible);
 const one=(css,text)=>{const xs=items(css).filter(x=>text==null||norm(x.innerText)===text);return xs.length===1?xs[0]:null};
 const click=n=>{
  if(!n||n.closest('a[href],button[type=submit],input[type=submit]')||n.closest('form')&&n.closest('button:not([type])'))return false;
  n.click();return true;
 };
 const inputCSS='input[name="buploader"][type="file"][accept*=".mp4" i]';
 const inputs=Array.from(document.querySelectorAll(inputCSS));
 const tasks=items('.task-status'),secondary=items('.file-item-content-status-text .success');
 const title=one('input[placeholder="请输入稿件标题"]');
 const gate=items('iframe').some(n=>{try{return new URL(n.src).hostname==='passport.bilibili.com'}catch{return false}})||
  /(?:^|\n)\s*(扫码登录|请先登录|登录后投稿|登录后上传|密码登录|请登录后再试|请先完成验证|哔哩哔哩客户端扫码登录)\s*(?:\n|$)/.test(document.body?.innerText||'');
 if(gate)return {phase:'login'};
 if(tasks.length>1||secondary.length>1||inputs.length>1)return {phase:'ambiguous'};
 const task=tasks[0];
 if(!task){
  if(title||secondary.length||items('.file-item-content-status-text').length)return {phase:'occupied'};
  if(inputs.length===1&&!inputs[0].disabled&&!inputs[0].files.length&&items('.upload-area').length===1)return {phase:'ready'};
  return {phase:'loading'};
 }
 const t=norm(task.querySelector('.text')?.innerText),text=norm(task.innerText);
 if(/失败|重试|已取消|上传错误|禁止上传/.test(text)||/status-(error|fail)/.test(task.className))return {phase:'failed'};
 if(!task.classList.contains('task-status-success')||t!=='上传完成'||(secondary[0]&&norm(secondary[0].innerText)!=='上传完成')){
  const pct=(text+' '+items('.file-item-content-status-text').map(n=>n.innerText).join(' ')).match(/(\d{1,3}(?:\.\d+)?)\s*%/);
  return {phase:'sending',percent:pct?Math.min(100,Number(pct[1])):null};
 }
 const result={phase:'uploaded',form:!!title};
 if(!title||!m)return result;
 const setValue=(el,s)=>{
  if(!el||el.disabled||el.readOnly)return false;
  el.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,s);
  el.dispatchEvent(new Event('input',{bubbles:true}));
  el.dispatchEvent(new Event('change',{bubbles:true}));
  return true;
 };
 const desc=one('.archive-info-editor .ql-editor[contenteditable="true"]');
 const descText=desc?norm(desc.children.length&&Array.from(desc.children).every(x=>x.tagName==='P')?
  Array.from(desc.children).map(p=>p.innerText).join('\n'):desc.innerText):null;
 const category=one('.select-controller .select-item-cont');
 const game=one('.drop-list-v2-item-cont .item-cont-main','游戏');
 const tagInput=one('input[placeholder="按回车键Enter创建标签"]');
 const tags=items('.tag-pre-wrp .label-item-v2-content').map(x=>norm(x.innerText).toLowerCase());
 const missing=m.tags.filter(x=>!tags.includes(x.toLowerCase()));
 const chosen=items('.season-select .season-enter-text-name');
 const season=one('.season-select .season-enter-text-default','请选择合集');
 const groupValid=m.group==='IIDX-11'||m.group==='IIDX-12';
 const option=groupValid?one('.season-item .season-item-title',m.group):null;
 const groupOk=m.group?groupValid&&chosen.length===1&&norm(chosen[0].innerText)===m.group:!chosen.length&&!!season;
 const quietLabel=one('.video-season-checkbox-item .bcc-checkbox-label','此稿件不生成更新推送');
 const boxes=quietLabel?.parentElement?.querySelectorAll('input[type=checkbox]');
 const box=boxes?.length===1?boxes[0]:null;
 const flags={
  title:norm(title.value)===norm(m.title),desc:descText===norm(m.desc),
  category:!!category&&norm(category.innerText)==='游戏',
  tags:!missing.length&&tags.length===m.tags.length,group:groupOk,quiet:box?.checked===true
 };
 Object.assign(result,{flags,missing,categoryChoice:!!game,groupChoice:!!option,canOpenGroup:!!season&&!chosen.length,
  canSetQuiet:!!box&&box.checked===false&&!box.disabled});
 if(op==='read')return result;
 let acted=false;
 switch(op){
  case 'title':
   if(!flags.title&&setValue(title,m.title)){title.blur();acted=true}break;
  case 'desc':
   if(desc&&!flags.desc&&!descText){
    desc.focus();
    const range=document.createRange(),sel=getSelection();
    range.selectNodeContents(desc);sel.removeAllRanges();sel.addRange(range);
    acted=document.execCommand('insertText',false,m.desc);
    desc.blur();
   }break;
  case 'openCategory':if(!flags.category&&!game)acted=click(category);break;
  case 'category':if(!flags.category)acted=click(game);break;
  case 'tag':{
   const tag=args.tag;
   if(!tagInput||tagInput.form||!missing.includes(tag)||tagInput.value.trim())break;
   if(!setValue(tagInput,tag))break;
   for(const type of ['keydown','keyup']){
    tagInput.dispatchEvent(new KeyboardEvent(type,{bubbles:true,cancelable:true,key:'Enter',code:'Enter',keyCode:13,which:13}));
   }
   acted=true;break;
  }
  case 'openGroup':if(groupValid&&!chosen.length&&!option)acted=click(season);break;
  case 'group':if(groupValid&&!chosen.length)acted=click(option);break;
  case 'quiet':if(groupOk&&result.canSetQuiet)acted=click(quietLabel);break;
 }
 return {phase:'uploaded',acted};
})