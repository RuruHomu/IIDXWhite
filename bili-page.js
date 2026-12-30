// Runs inside the assistant's Bilibili view only. No host objects or HTTP calls.
// Each invocation is synchronous. The host rereads the page between edits.
(function iidxForm(args) {
 'use strict';
 const {op,meta:m}=args;
 if(location.protocol!=='https:'||location.host!=='member.bilibili.com'||
    !/^\/platform\/upload\/video(?:\/frame)?\/?$/.test(location.pathname))return {phase:'outside'};
 const norm=s=>String(s??'').replace(/\u200b/g,'').replace(/\u00a0/g,' ').replace(/\r/g,'').trim();
 const visible=n=>!!(n&&n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden');
 const items=css=>Array.from(document.querySelectorAll(css)).filter(visible);
 const one=(css,text)=>{const xs=items(css).filter(x=>text==null||norm(x.innerText)===text);return xs.length===1?xs[0]:null};
 const unique=xs=>xs.length===1?xs[0]:null;
 const live=n=>!!(visible(n)&&!n.closest(':disabled,[aria-disabled="true"],.disabled,.is-disabled,[inert]')&&getComputedStyle(n).pointerEvents!=='none');
 const click=n=>{
  if(!live(n)||n.closest('a[href],button[type=submit],input[type=submit]')||n.closest('form')&&n.closest('button:not([type])'))return false;
  n.click();return true;
 };
 // The current site has two MP4 inputs. The blue upload button opens the
 // unnamed one in its own wrapper. The detached buploader does not start it.
 const videoCSS='input[type="file"][accept*=".mp4" i]';
 // Some controls create a temporary input during their click handler.
 // Keep its change listener intact, cancel the native picker and reject
 // multiple or unexpected input types rather than guessing an owner.
 function detachedInput(button,trigger,attr,valid){
  const create=document.createElement,own=Object.getOwnPropertyDescriptor(document,'createElement');
  if(own&&!own.configurable)return {phase:'noEntry',reason:'locked'};
  const created=[],hits=[];
  const capture=e=>{
   const n=e.currentTarget;
   if(n.type!=='file')return;
   e.preventDefault();
   if(!e.isTrusted&&e.cancelable&&n.ownerDocument===document&&!n.isConnected)hits.push(n);
  };
  const observe=function(...params){
   const n=Reflect.apply(create,this,params);
   if(n instanceof HTMLInputElement&&n.ownerDocument===document){
    created.push(n);
    n.addEventListener('click',capture,true);
   }
   return n;
  };
  button.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  const r=button.getBoundingClientRect();
  const cancelNative=e=>{if(e.target instanceof HTMLInputElement&&e.target.type==='file')e.preventDefault()};
  document.addEventListener('click',cancelNative,true);
  try{
   Object.defineProperty(document,'createElement',{value:observe,writable:true,configurable:true});
   trigger.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window,
    clientX:r.left+r.width/2,clientY:r.top+r.height/2}));
  }catch{return {phase:'noEntry',reason:'button'}}
  finally{
   document.removeEventListener('click',cancelNative,true);
   if(own)Object.defineProperty(document,'createElement',own);else delete document.createElement;
   for(const n of created)n.removeEventListener('click',capture,true);
  }
  if(hits.length!==1||created.length!==1)return {phase:'noEntry',reason:hits.length?'multiple':'absent'};
  const actual=hits[0];
  if(actual.isConnected||actual.parentNode||actual.disabled||actual.files?.length!==0||
     actual.webkitdirectory||!button.isConnected||!valid(actual))
   return {phase:'noEntry',reason:'unexpected'};
  // Attach the page's original input, with its own change listener intact,
  // just long enough for the native chooser. Never clone it or fake change.
  actual.hidden=true;
  actual.setAttribute(attr,args.nonce);
  const release=()=>{clearTimeout(expire);actual.remove();actual.removeAttribute(attr)};
  const expire=setTimeout(release,15000);
  actual.addEventListener('change',()=>setTimeout(release,0),{once:true});
  document.body.appendChild(actual);
  return {phase:'ready'};
 }
 const wrapperCSS='.bcc-upload-wrapper:has(> .upload-area)';
 const areas=items('.upload-area');
 const wrapped=!!document.querySelector(wrapperCSS);
 const inputs=Array.from(document.querySelectorAll(wrapped?wrapperCSS+' > '+videoCSS:videoCSS));
 const tasks=items('.task-status'),files=items('.file-item-content-status-text'),rows=items('.file-item');
 const titles=items('input[placeholder="请输入稿件标题"]'),title=titles[0];
 const gate=items('iframe').some(n=>{try{return new URL(n.src).hostname==='passport.bilibili.com'||/captcha|geetest/i.test(n.src)}catch{return false}})||
  items('.geetest_panel,.geetest_box,.bili-captcha, .bili-captcha-modal').length>0||
  /(?:^|\n)\s*(扫码登录|请先登录|登录后投稿|登录后上传|密码登录|请登录后再试|请先完成验证|哔哩哔哩客户端扫码登录)\s*(?:\n|$)/.test(document.body?.innerText||'');
 if(gate)return {phase:'login'};
 if(op==='groups'){
  // Only options already rendered by this signed-in creator view. Never
  // navigate, open a dropdown, query another account or create a collection.
  const names=Array.from(document.querySelectorAll('.season-item .season-item-title'),n=>norm(n.textContent)).filter(Boolean);
  return {phase:'groups',groups:names.filter((x,i)=>names.indexOf(x)===i&&names.lastIndexOf(x)===i)};
 }
 const filename=norm(args.filename||m?.title);
 const shortName=s=>norm(s).normalize('NFC').replace(/\.mp4$/i,'');
 const matches=s=>!!filename&&shortName(s)===shortName(filename);
 const sheet=Array.isArray(args.sheet)?args.sheet:[];
 const slot=args.slot;
 const auditing=op==='audit'||op==='submit';
 const batch=sheet.length>0&&Array.isArray(args.scope)&&args.scope.length===sheet.length&&
   args.scope[slot]===args.clipId&&m?.autoPublish===true&&!!args.coverKey;
 function confirmedCount(){
  const status=items('[role=alert],[role=status],.submit-success,.success-tip,.success-title,.upload-success-title,.post-success,.success-msg,.bcc-message-content,.bcc-toast-content,.submit-result,.success-text');
  const reports=status.map(n=>norm(n.innerText).replace(/\s+/g,'')).filter(t=>
   /^(?:稿件|视频)?(?:已成功提交|投稿成功|提交成功|已提交审核|发布成功)(?:[！!。]?|[，,]?(?:请)?等待审核[！!。]?)$/.test(t)||
   /^(?:本次)?(?:共)?\d+个(?:稿件|视频)(?:均|全部)?(?:投稿|提交|发布)成功[！!。]?$/.test(t));
  if(reports.length!==1)return 0;
  return Number(reports[0].match(/\d+/)?.[0]||1);
 }
 if(op==='receipt'){
  if(!batch)return {phase:'held'};
  const count=confirmedCount();
  if(count===sheet.length)return {phase:'submitted',count};
  return {phase:count?'unknown':'pending'};
 }
 // A hidden file row can still be part of the payload. Before each audit
 // and immediately before clicking, require the actual DOM and the visible
 // controls to describe the exact same single file and independent cards.
 function scopeIntact(){
  const same=(css,nodes)=>{
   const raw=document.querySelectorAll(css);
   return raw.length===nodes.length&&nodes.every((n,i)=>n===raw[i]&&visible(n)&&
    !n.closest('[hidden],[aria-hidden=true]')&&(!n.checkVisibility||n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})));
  };
  if(rows.length!==1||files.length!==1||titles.length!==1||!rows[0].contains(files[0])||
     !same('.file-item',rows)||!same('.file-item-content-status-text',files)||
     !same('input[placeholder="请输入稿件标题"]',titles)||!same('.task-status',tasks))return false;
  const nameCSS=rows[0].querySelector('.file-item-content .title-text')?'.file-item-content .title-text':
   '.file-item-content-name,.file-item-name,.file-name';
  const names=rows[0].querySelectorAll(nameCSS);
  if(names.length!==1||!visible(names[0])||!matches(names[0].getAttribute('title')||names[0].innerText))return false;
  const cardCSS='.task-list-content .task',cards=items(cardCSS);
  if(!same(cardCSS,cards)||!same('.task-title-text',items('.task-title-text')))return false;
  if(!cards.length)return sheet.length===1&&!tasks.length&&!document.querySelector('.task-title-text');
  return cards.length===sheet.length&&tasks.length===cards.length&&
    document.querySelectorAll('.task-title-text').length===cards.length&&
    cards.every(c=>c.querySelectorAll('.task-status').length===1&&c.querySelectorAll('.task-title-text').length===1);
 }
 if(auditing&&!scopeIntact())return {phase:'held',reason:'稿件或文件行不唯一，可能含隐藏分 P 或其他稿件'};
 const routing=op==='activate'||op==='locate';
 const preparing=sheet.length>0&&slot===-1;
 const success=s=>/^(上传完成|上传成功)$/.test(norm(s));
 const isDone=n=>!!n&&n.classList.contains('task-status-success')&&success(n.querySelector('.text')?.innerText||n.innerText);
 if(files.length>1||rows.length>1||titles.length>1)return {phase:'ambiguous'};
 let task=tasks[0];
 const file=files[0];
 const multi=sheet.length>1||preparing;
 if(multi||(routing||auditing)&&items('.task-list-content .task').length){
  // Each top-level task is an independent submission. Only the active task
  // may have its file row and form read/written. Never use a part selector.
  const cards=items('.task-list-content .task');
  if(cards.length!==sheet.length||tasks.length!==cards.length){
   if(!preparing&&op==='read'&&slot===sheet.length-1&&cards.length<sheet.length)
    return {phase:'loading',reason:'selected'};
   return {phase:'changed'};
  }
  const assigned=new Map();
  for(const card of cards){
   const names=Array.from(card.querySelectorAll('.task-title-text')).filter(visible);
   const statuses=Array.from(card.querySelectorAll('.task-status')).filter(visible);
   if(names.length!==1||statuses.length!==1)return {phase:'ambiguous'};
   const label=shortName(names[0].getAttribute('title')||names[0].innerText);
   if(!label)return {phase:'loading',reason:'identity'};
   const found=sheet.filter(x=>label===shortName(x.filename)||label===shortName(x.title));
   if(found.length!==1||assigned.has(found[0]))return {phase:'changed'};
   assigned.set(found[0],{card,label:names[0],status:statuses[0]});
  }
  const selected=cards.filter(c=>c.classList.contains('task-selected'));
  if(selected.length!==1)return {phase:'ambiguous'};
  if(preparing){
   if(args.clipId==='login')return {phase:'ready',entry:'existing'};
   if(!filename||!title||!file||!rows.length||!tasks.every(isDone))return {phase:'changed'};
   const from=sheet.find(x=>assigned.get(x).card===selected[0]);
   const current=one('.file-item-content .title-text');
   if(!from||!current||shortName(current.getAttribute('title')||current.innerText)!==shortName(from.filename))
    return {phase:'changed'};
   const target=[filename,m?.title||args.title].filter(Boolean).map(shortName);
   if(sheet.some(x=>target.includes(shortName(x.filename))||target.includes(shortName(x.title))))return {phase:'sameTitle'};
   const buttons=items('.task-list-content > .task-list-content-btn').filter(n=>
    norm(n.innerText)==='添加视频'&&n.parentElement===selected[0].closest('.task-list-content'));
   if(buttons.length!==1||buttons[0].matches(':disabled,[aria-disabled="true"],.disabled')||
      getComputedStyle(buttons[0]).pointerEvents==='none')return {phase:'capacity'};
   if(op==='pinAdd'){
    // The official Add Video handler creates and clicks a NEW detached
    // input on the same call stack. Neither resident input owns this action.
    // Observe only nodes created by this exact top-level button synchronously.
    if(!/^[a-f0-9]{32}$/.test(args.nonce||''))return {phase:'ambiguous'};
    const button=buttons[0],icons=button.querySelectorAll('svg.icon-sprite-add');
    if(icons.length!==1||button.closest('a,button,form,label'))return {phase:'noEntry',reason:'button'};
    const pinned=detachedInput(button,icons[0],'data-iidx-next',actual=>
     actual.matches(videoCSS)&&actual.multiple&&selected[0].classList.contains('task-selected'));
    if(pinned.phase!=='ready')return pinned;
    return {phase:'ready',entry:'add',input:'detached'};
   }
   if(op!=='read')return {phase:'occupied'};
   return {phase:'ready',entry:'add'};
  }
  const target=assigned.get(sheet[slot]);
  if(!target||!matches(sheet[slot].filename))return {phase:'mismatch'};
  if(target.card!==selected[0]){
   if(op==='activate'&&click(target.label))return {phase:'switching'};
   return {phase:'inactive'};
  }
  task=target.status;
 }else if(tasks.length>1)return {phase:'ambiguous'};
 if(!task&&!file){
  if(sheet.length||routing)return {phase:'loading',reason:'selected'};
  if(title||rows.length)return {phase:'occupied',reason:'form'};
  if(inputs.length>1||areas.length>1)return {phase:'ambiguous'};
  const input=inputs[0],area=areas[0];
  const target=input&&area&&(wrapped?input.parentElement===area.parentElement:input.name==='buploader');
  if(target&&!input.disabled&&!input.files.length){
   if(wrapped)return {phase:'ready',entry:'area'};
   return {phase:'ready'};
  }
  return {phase:'loading',reason:inputs[0]?.files?.length?'selected':'waiting'};
 }
 // Some layouts show only the per-file status row. This is useful evidence
 // only when it belongs to the one file we actually selected. A draft from
 // a previous session or a progress value of 100% is not a completion signal.
 let namedFile=false;
 if(file||rows.length){
  const row=rows[0]||file.closest('.file-item-content')||file.parentElement;
  if(file&&rows.length&&!row.contains(file))return {phase:'ambiguous'};
  let named=Array.from(row?.querySelectorAll('.file-item-content .title-text')||[]).filter(visible);
  if(!named.length)named=Array.from(row?.querySelectorAll('.file-item-content-name,.file-item-name,.file-name')||[]).filter(visible);
  const names=named.map(el=>norm(el.getAttribute('title')||el.innerText)).filter(Boolean);
  if(names.length>1)return {phase:'ambiguous'};
  if(filename&&names.length&&!matches(names[0])){
   // A card can be selected before the old file row is unmounted. Only
   // tolerate that transient on reads, for a known sibling of this file.
   const sibling=sheet.some((x,i)=>i!==slot&&shortName(x.filename)===shortName(names[0]));
   if(routing&&sibling)return {phase:'switching'};
   if(multi&&sibling&&op==='read'&&!args.confirmedFile)return {phase:'loading',reason:'identity'};
   return {phase:'mismatch'};
  }
  namedFile=names.length===1&&matches(names[0]);
  const edited=args.confirmedFile&&m?.title&&norm(title?.value)===norm(m.title);
  if(!task&&(!filename||!names.length&&!matches(title?.value)&&!edited))return {phase:'occupied',reason:'identity'};
 }
 // When the site swaps cards, the previous form can persist briefly.
 const otherForm=multi&&title&&sheet.some((x,i)=>i!==slot&&[x.title,x.filename].map(shortName).includes(shortName(title.value)));
 if(routing)return {phase:namedFile&&title&&!otherForm?'active':'switching'};
 if(multi&&(!namedFile||otherForm))return {phase:'loading',reason:'identity'};
 // A user-edited title on another card may not equal its original label.
 // Fresh file rows alone cannot authorize edits in a shared form.
 if(multi&&op!=='read'&&(!title||!matches(title.value)&&norm(title.value)!==norm(m?.title)))
  return {phase:'mismatch'};
 const bar=rows[0]?.querySelector('.file-item-content-operate .progress-text');
 const text=[task,file,visible(bar)?bar:null].filter(Boolean).map(n=>norm(n.innerText)).join(' ');
 if(/失败|重试|已取消|上传错误|禁止上传|上传中断/.test(text)||
    [task,file].some(n=>n&&/status-(error|fail)/.test(n.className)))return {phase:'failed'};
 const successLabels=file?Array.from(file.querySelectorAll('.success')).filter(visible):[];
 if(successLabels.length>1)return {phase:'ambiguous'};
 const taskDone=isDone(task);
 const fileDone=!!file&&success(successLabels[0]?.innerText||file.innerText);
 // A collapsed task and its file row can update on different frames.
 // A 100% label on one must not hide an incomplete percentage on the other.
 const percentages=Array.from(text.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%/g),match=>Number(match[1]));
 const pct=percentages.length?Math.min(...percentages):null;
 if(pct>100)return {phase:'occupied',reason:'status'};
 const moving=/(上传中|正在上传|等待上传|正在准备|正在校验|处理中|排队中)/.test(text);
 if(task&&!taskDone||file&&!fileDone||moving||pct!=null&&pct<100){
  if(!moving&&pct==null)return {phase:'occupied',reason:'status'};
  return {phase:'sending',percent:pct};
 }
 const result={phase:'uploaded',form:!!title};
 if(!m)return result;
 result.namedFile=namedFile;
 result.confirmedName=namedFile||matches(title?.value)||!!(title&&args.confirmedFile&&norm(title.value)===norm(m.title));
 // Re-check identity on every call, including the write itself. A user can
 // navigate to another draft while this window is waiting for a response.
 if(filename&&!result.confirmedName)return {phase:'occupied',form:false,reason:'identity'};
 if(!title)return result;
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
 const tagNodes=items('.tag-pre-wrp .label-item-v2-content');
 const tagName=n=>norm(n.innerText).toLowerCase();
 const tags=tagNodes.map(tagName),expected=new Set(m.tags.map(t=>t.toLowerCase()));
 const absent=m.tags.filter(x=>!tags.includes(x.toLowerCase()));
 // The uploader preselects tags, then refreshes its suggested list when
 // the category changes. Read the actual chips, never that rotating list.
 // Only a new upload or an explicitly confirmed refill issues a tag edit.
 const extra=tagNodes.filter(n=>!expected.has(tagName(n)));
 const extraTag=extra.length?tagName(extra.at(-1)):'';
 const chosen=items('.season-select .season-enter-text-name');
 const season=one('.season-select .season-enter-text-default','请选择合集');
 const groupValid=typeof m.group==='string'&&!!m.group&&m.group===norm(m.group);
 const option=groupValid?one('.season-item .season-item-title',m.group):null;
 const sameNames=groupValid?Array.from(document.querySelectorAll('.season-item .season-item-title'))
  .filter(n=>norm(n.textContent)===m.group):[];
 const groupOk=m.group?groupValid&&sameNames.length<=1&&chosen.length===1&&norm(chosen[0].innerText)===m.group:
   !chosen.length&&(!!season||!items('.season-select').length);
 const quietLabel=one('.video-season-checkbox-item .bcc-checkbox-label','此稿件不生成更新推送');
 const boxes=quietLabel?.parentElement?.querySelectorAll('input[type=checkbox]');
 const box=boxes?.length===1?boxes[0]:null;
 // Only a selection bound to this declaration field counts. The menu can
 // be a sibling of the input, or a separate layer above or below the field.
 const statement='内容无需标注';
 function declarationField(){
  const offLimits='aside,nav,[contenteditable=true],.tag-pre-wrp,.season-item,.season-select,.task-title-text,.archive-info-editor,.file-item,.tag-container,[inert],[hidden],[aria-hidden=true]';
  const allowed=n=>visible(n)&&!n.closest(offLimits);
  const clean=s=>norm(s).replace(/[\s\u200b-\u200d\ufeff]/g,'');
  const label=n=>clean(n.innerText);
  const exact=n=>label(n)===statement;
  const optionCSS='[role=option],.bcc-select-option,.bcc-select-list-item,.bcc-select-item,.bcc-dropdown-item,.bcc-select-option-item,.bcc-select-option-content,.declaration-item,.declare-item';
  const menuCSS='[role=listbox],[role=menu],.bcc-select-list,.bcc-select-dropdown,.bcc-dropdown-menu,.bcc-select-options';
  const fieldCSS='.declaration,.declare,.bcc-select,[role=combobox],[class*="declaration-select"],[class*="declare-select"]';
  const hints=/创作声明/;
  const otherLabel=s=>/(含AI生成|由AI生成|含有?虚构|营销信息|个人观点|内容为转载|仅供娱乐|含有?广告|转载声明|原创声明)/i.test(s);
  const accessible=n=>clean(n.getAttribute('aria-label'))+(n.getAttribute('aria-labelledby')||'').split(/\s+/)
   .map(k=>k&&clean(document.getElementById(k)?.innerText)).join('');
  const scoped=n=>{
   if(!allowed(n))return false;
   for(let b=n;b&&b!==document.body;b=b.parentElement){
    if(hints.test(accessible(b))||b.matches('.declaration,.declare,[class*="declaration-"],[class*="declare-"]'))return true;
    if(b.tagName==='FORM'||b.querySelectorAll('input:not([type=radio]),[role=combobox]').length>2)break;
    if(Array.from(b.children).some(c=>!c.contains(n)&&/^[*＊]?创作声明[：:]?[*＊]?$/.test(label(c))))return true;
   }
   return false;
  };
  const result={input:null,valueNode:null,radio:null,button:null,option:null,ok:false,conflict:false,expanded:false};
  const inputs=items('input[placeholder*="创作声明"],input[aria-label*="创作声明"]').filter(n=>
   allowed(n)&&['text','search'].includes(n.type));
  const combos=items('[role=combobox]').filter(n=>!n.matches('input')&&
    !inputs.some(i=>n.contains(i))&&scoped(n));
  const fields=[...inputs,...combos];
  const radios=items('label,.bcc-radio,[role=radio]').filter(n=>allowed(n)&&exact(n)&&
   (n.matches('.bcc-radio,[role=radio]')||n.querySelector('input[type=radio]'))&&scoped(n));
  const singles=radios.filter(n=>!radios.some(child=>n!==child&&n.contains(child)));
  if(fields.length+singles.length!==1||m.declaration!==statement)return result;
  if(singles.length){
   const radio=result.radio=singles[0],control=radio.querySelector('input[type=radio]');
   const group=radio.closest('[role=radiogroup],.bcc-radio-group,.declaration,.declare')||radio.parentElement;
   const checked=el=>el.matches('[aria-checked=true],.is-checked,.bcc-radio-checked');
   result.valueNode=control||radio;
   result.ok=control?control.checked:checked(radio);
   const selection=Array.from(group.querySelectorAll('input[type=radio]:checked,[role=radio][aria-checked=true],.bcc-radio-checked,.bcc-radio.is-checked'));
   result.conflict=selection.some(n=>n!==radio&&!n.contains(radio)&&!radio.contains(n));
   if(control?.name&&Array.from(document.getElementsByName(control.name)).some(n=>
    n!==control&&n.type==='radio'&&n.form===control.form&&n.checked))result.conflict=true;
   if(result.conflict)result.ok=false;
   if(!result.ok&&!result.conflict&&live(radio)&&!control?.disabled)result.option=radio;
   return result;
  }
  const input=result.input=fields[0],box=input.closest(fieldCSS)||input.parentElement;
  const owner=input.closest('[role=combobox]')||input;
  const owns=[...new Set([input,owner,box].flatMap(n=>['aria-controls','aria-owns'].flatMap(a=>
   (n?.getAttribute(a)||'').split(/\s+/).filter(Boolean))))];
  const popups=owns.map(id=>document.getElementById(id)).filter(n=>n&&allowed(n)&&n!==document.body&&!n.contains(input));
  result.expanded=[input,owner,box].some(n=>n?.getAttribute('aria-expanded')==='true')||popups.length>0;
  const current=n=>clean(n?.value||n?.getAttribute('aria-valuetext'));
  let value=current(input);
  result.valueNode=input;
  if(!value&&!input.matches('input')){
   // Never treat the visible text of an open list as the saved selection.
   const copy=input.cloneNode(true);
   for(const n of copy.querySelectorAll(menuCSS+','+optionCSS+',[hidden],[aria-hidden=true]'))n.remove();
   value=clean(copy.textContent);
  }
  if(!value&&box&&box!==document.body){
   const shown=unique(Array.from(box.querySelectorAll('.bcc-select-selection-selected-value,.bcc-select-selection-item,.bcc-select-value,.bcc-select-selection-label,.selected-value'))
    .filter(n=>allowed(n)&&!n.closest(menuCSS+','+optionCSS)));
   if(shown){result.valueNode=shown;value=label(shown)}
  }
  if(/^(?:请选择|选择).*创作声明/.test(value))value='';
  result.ok=value===statement;
  // A deliberate refill can restore a damaged free-form value, but it
  // must never replace a different real content disclosure.
  result.conflict=!!value&&!result.ok&&(!args.restoreDeclaration||otherLabel(value));
  if(result.ok||result.conflict||!live(input))return result;
  const anchor=input.getBoundingClientRect();
  const adjacent=n=>{
   const rect=n.getBoundingClientRect();
   const overlap=Math.min(anchor.right,rect.right)-Math.max(anchor.left,rect.left);
   return overlap>=Math.min(rect.width,anchor.width)*.48&&
    Math.max(anchor.top-rect.bottom,rect.top-anchor.bottom)<=Math.max(72,anchor.height*2);
  };
  const owned=n=>popups.some(p=>p===n||p.contains(n));
  const local=n=>box&&box.matches(fieldCSS)&&box.contains(n)&&n!==input;
  // Inspect only small groups of rows related to the field. Newer site
  // builds use plain nested divs, often without a class on the text node.
  // Other declaration choices identify this menu independently of class.
  const signature=n=>{
   if(!n||n===document.body||n===document.documentElement||n.contains(input)||!allowed(n))return false;
   const s=label(n);
   return s.length<720&&[/(含AI生成|由AI生成)/i,/含有?虚构/,/含营销信息|含有营销信息/,
    /个人观点[，,]?仅供参考/,/内容为转载/,/内容仅供娱乐/].filter(x=>x.test(s)).length>=2;
  };
  const matchingRow=n=>{
   if(owns.length&&!owned(n))return null;
   // Find the full sibling row before comparing its label. An inner span
   // alone cannot distinguish the desired value from "取消 …".
   for(let row=n;row&&row!==document.body&&!row.contains(input);row=row.parentElement){
    const menu=row.parentElement;
    if(!menu||menu===document.body)break;
    if(owned(row)&&(menu.matches(menuCSS)||popups.includes(menu)))return row;
    if(signature(menu)&&(local(menu)||adjacent(menu)||owned(row)))return row;
    if(local(row)&&menu.matches(menuCSS))return row;
   }
   // Legacy select with only one row, no surrounding list semantics.
   const row=n.closest('li,[role=option],button')||n.closest(optionCSS);
   return row&&(owned(row)||local(row)&&row.matches(optionCSS))?row:null;
  };
  const found=new Set(),walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  let text;
  while((text=walker.nextNode())){
   if(!text.nodeValue.includes('标'))continue;
   let el=text.parentElement;
   while(el&&el!==document.body&&el!==box){
    if(!allowed(el)||el.closest('script,style,template,a[href],button[type=submit],label:has(input[type=checkbox]),[role=checkbox]'))break;
    const s=label(el);
    if(s===statement){
     const row=matchingRow(el);
     if(row){
      result.expanded=true;
      // The handler is usually on the option row. Activate its nested label
      // so the click bubbles to that row just as a normal pointer click does.
      while(el.parentElement&&!live(el)&&exact(el.parentElement))el=el.parentElement;
      if(exact(row)&&live(el)&&live(row)&&!row.querySelector('a[href],button[type=submit],input[type=checkbox],input[type=submit]')&&
         !row.matches('[aria-selected=true]'))found.add(el);
     }
     break;
    }
    if(!statement.includes(s))break;
    el=el.parentElement;
   }
  }
  result.option=unique([...found]);
  if(!result.expanded&&!result.option)result.button=input;
  return result;
 }
 const declaration=declarationField();
 const declarationInput=declaration.input,radio=declaration.radio;
 const declarationOption=declaration.option,declarationOk=declaration.ok;
 const requiredTags=!m.tags.length&&(
   !tagInput||tagInput.required||tagInput.closest('[aria-required=true],.required,.is-required')||
   items('.error-tip,.form-error,.bcc-form-item-error,.error-text,.tag-error,.validate-error').some(n=>/标签/.test(n.innerText)));
 const flags={
  title:norm(title.value)===norm(m.title),desc:descText===norm(m.desc),
  category:!!category&&norm(category.innerText)==='游戏',
  tags:!requiredTags&&!absent.length&&tags.length===m.tags.length,declaration:declarationOk,group:groupOk,
  quiet:!m.group||(m.quiet?box?.checked===true:!box?.checked)
 };
 Object.assign(result,{flags,missing:absent,extraTag,categoryChoice:!!game,groupChoice:!!option,canOpenGroup:!!season&&!chosen.length,
  declarationChoice:!!declarationOption,canOpenDeclaration:!!declaration.button,
  declarationExpanded:declaration.expanded,declarationConflict:declaration.conflict,
  canSetQuiet:!!m.group&&m.quiet===true&&!!box&&box.checked===false&&!box.disabled});
 // Restrict all cover actions to the active form's own cover pane. An
 // arbitrary image input elsewhere (e.g. the description editor) is unsafe.
 if(m.autoPublish===true&&['local','recommend'].includes(m.cover)&&
    (op==='read'||op.startsWith('cover')||op==='pinCover'||auditing)){
  const container='.cover-v2,.cover-uploader,.cover-upload,.cover-upload-wrap,.cover-wrapper,.cover-wrp,.cover-container,.cover-controller,.cover-setting,.video-cover,.cover-select,.cover-panel,.cover-editor,.cover-box';
  const dialogs=items('.cover-dialog,.cover-modal,.cover-popup,.cover-selector-dialog,.cover-editor-dialog,[role=dialog]').filter(n=>
   n.matches('[class*=cover]')||/封面/.test(n.innerText));
  const pane=n=>n.closest(container)||dialogs.find(d=>d.contains(n));
  const within=css=>items(css).filter(pane);
  const control=(css,labels)=>unique(within(css).filter(n=>live(n)&&labels.includes(norm(n.innerText))));
  const imageKey=n=>{
   if(!n||!visible(n))return '';
   const img=n.tagName==='IMG'?n:n.querySelector('img');
   let value='';
   if(img){
    if(!img.complete||!img.naturalWidth)return '';
    value=img.currentSrc||img.src;
   }else value=getComputedStyle(n).backgroundImage.match(/^url\(["']?(.+?)["']?\)$/)?.[1]||'';
   if(!/^(https:|blob:|data:image\/(?:png|jpeg|webp);base64,)/i.test(value)||/placeholder|cover-default|default-cover/i.test(value))return '';
   // For long data URLs only retain a short, per-document equality token.
   // No image bytes or image file paths are returned to the workbench.
   if(value.startsWith('data:')||value.length>2048){
    const key=Symbol.for('iidx.cover.keys');
    if(!(document[key] instanceof Map))document[key]=new Map();
    if(!document[key].has(value))document[key].set(value,crypto.randomUUID());
    return document[key].get(value);
   }
   return value;
  };
  const available=within('.cover-recommend-item,.recommend-cover-item,.cover-list-item,.recommend-item,.cover-item,.cover-recommend img,.recommend-list img,.recommend-cover img')
   .filter(n=>live(n)&&imageKey(n)&&!n.closest('[class*=placeholder],.cover-preview,[class*=crop],.add-cover'));
  const recommended=available[0];
  const selected=!!recommended?.closest('.selected,.is-selected,.active,[aria-selected=true]');
  const previews=within('.cover-preview,.cover-img,.cover-image,.cover-show,.cover-display,.cover-upload-img,.cover-thumb,.uploaded-cover')
   .filter(n=>!dialogs.some(d=>d.contains(n))&&!n.closest('.cover-list,.recommend-list,.cover-recommend'));
  const images=[...new Set(previews.map(imageKey).filter(Boolean))];
  const preview=images.length===1?images[0]:'';
  const crop=within('.cropper-canvas img,.cropper-view-box img,.cropper-container img,.cover-crop img,.cover-editor-preview img')
    .map(imageKey).find(Boolean)||'';
  const opener=control('button,[role=button],.cover-btn,.cover-edit,.cover-trigger,.cover-upload-btn',
   ['设置封面','编辑封面','更换封面','添加封面','制作封面','修改封面']);
  const mode=control('[role=tab],.tab,.tab-item,.cover-tab,.cover-tab-item',m.cover==='local'?
   ['本地图片','本地上传','上传图片','上传封面']:['推荐封面','系统推荐','视频推荐']);
  const confirm=control('button,[role=button],.bcc-button,.cover-confirm',['确认','确定','完成','确认使用','应用','保存封面']);
  const acceptsImage=n=>!n.disabled&&!n.webkitdirectory&&!n.multiple&&
   /(?:image\/(?:\*|png|jpeg|webp)|\.(?:png|jpe?g|webp))/i.test(n.accept)&&!/video\/|\.mp4/i.test(n.accept);
  const imageInputs=Array.from(document.querySelectorAll('input[type=file]')).filter(n=>
   visible(pane(n))&&!n.parentElement?.closest('[hidden]')&&acceptsImage(n)&&!n.closest('[contenteditable=true],.archive-info-editor'));
  const imageInput=unique(imageInputs);
  const upload=!imageInputs.length&&!mode&&control('button,[role=button],.cover-upload-btn,.upload-local,.cover-file-btn',
    ['本地上传','上传本地图片','上传封面','上传图片','本地图片']);
  const problem=within('.error-tip,.error-msg,.upload-error,.bcc-form-item-error').map(n=>norm(n.innerText)).find(Boolean);
  const busy=within('.uploading,.loading,.cover-loading,.bcc-loading,[aria-busy=true]').length>0;
  const open=!!dialogs.length;
  const cover=result.cover={open,canOpen:!!opener,canApply:!!confirm&&open,canSwitch:!!mode,
   local:!!imageInput||!!upload,recommend:!!recommended,selected,preview,crop,busy,problem:problem?'封面上传失败，请检查原投稿页':''};
  const valid=namedFile&&args.confirmedFile&&Object.values(flags).every(v=>v===true);
  if(auditing){
   const hold=reason=>({phase:'held',reason});
   if(!batch||!valid||!title||!file||!rows.length||tasks.some(t=>!isDone(t))||
      !matches(sheet[slot]?.filename)||m.title!==sheet[slot]?.title)return hold('稿件数量、文件或表单未通过核对');
   if(!preview||preview!==args.coverKey||open||busy||cover.problem)return hold('封面未就绪或已更换');
   if(confirmedCount()||items('[role=dialog],.bcc-dialog,.bcc-modal,.submit-error,.error-tip,.validate-error,.bcc-form-item-error,.form-error')
     .some(n=>norm(n.innerText)))return hold('页面存在提示或其他提交结果');
   // Discard the entire pass if a user edits an earlier card, switches
   // manually or interacts with the page between the first and last check.
   // Native focus changes and the driver's own .click() are not user edits.
   const token=Symbol.for('iidx.cover.audit');
   if(op==='audit'&&slot===0&&args.auditId){
    document[token]?.controller?.abort();
    const controller=new AbortController();
    const pass={controller,id:args.auditId,next:0,fields:new Map(),filePanes:new Map()};
    document[token]=pass;
    for(const type of ['input','change','click','pointerdown','keydown','paste','drop']){
     document.addEventListener(type,event=>{if(event.isTrusted)controller.abort()},{capture:true,signal:controller.signal});
    }
    const timeout=setTimeout(()=>controller.abort(),180000);
    controller.signal.addEventListener('abort',()=>{clearTimeout(timeout);if(document[token]===pass)delete document[token]},{once:true});
   }
   const pass=document[token];
   if(!pass||pass.id!==args.auditId||pass.next!==(op==='audit'?slot:sheet.length))
    return hold('逐稿核对期间页面被操作或已变更');
   // Card switches can detach (rather than destroy) the preceding form.
   // Keep the last audited values for each distinct control until submission
   // so even a silent change without an input event invalidates the pass.
   const fingerprint=n=>JSON.stringify([n.value,n.checked,n.textContent,n.title,n.getAttribute('src'),
     n.getAttribute('aria-checked'),n.getAttribute('aria-valuetext'),n.style.backgroundImage]);
   if(op==='audit'){
    const row=rows[0],name=row.querySelector('.file-item-content .title-text')||
      row.querySelector('.file-item-content-name,.file-item-name,.file-name');
    for(const n of [row,name,file,title,declarationInput,radio,declaration.valueNode,desc,category,box,...chosen,
        ...items('.tag-pre-wrp'),...previews,...previews.flatMap(n=>Array.from(n.querySelectorAll('img')))]){
     if(n)pass.fields.set(n,fingerprint(n));
    }
    // Keep the row's containers too. A framework may retain the preceding
    // card's entire form off-document, including any subsequently added P.
    const binding={row,name,file,status:file.className};
    for(let pane=row.parentElement;pane&&pane!==document.body;pane=pane.parentElement)
     pass.filePanes.set(pane,binding);
    ++pass.next;return {phase:'verified'};
   }
   // A page-wide button is safe only after the session audited every
   // independent card. Never click a draft, part or secondary confirmation.
   const controls=items('button,[role=button],.submit-btn,.submit-add,.submit-add-v2,.submit-button,.bcc-button');
   const targets=controls.filter(n=>{
    const label=norm(n.innerText).replace(/\s+/g,'');
    const match=label.match(/^(立即投稿|全部投稿|批量投稿|一键投稿)(?:[（(](\d+)(?:个稿件|条)?[)）])?$/);
    return match&&(!match[2]||Number(match[2])===sheet.length)&&live(n)&&
     !n.closest('a[href],.task,.file-item,.archive-info-editor,.tag-pre-wrp,.season-item,[role=dialog]');
   });
   const submit=unique(targets.filter(n=>!targets.some(child=>n!==child&&n.contains(child))));
   if(!submit)return hold('投稿按钮不可用或无法确认提交范围');
   for(const [pane,prior] of pass.filePanes){
    if(pane.isConnected)continue;
    const parts=pane.querySelectorAll('.file-item'),statuses=pane.querySelectorAll('.file-item-content-status-text');
    if(parts.length!==1||parts[0]!==prior.row||statuses.length!==1||statuses[0]!==prior.file||
       !prior.row.contains(prior.name)||!prior.row.contains(prior.file)||prior.file.className!==prior.status)
     return hold('先前核对的稿件已更换文件、状态或分 P');
   }
   if(pass.controller.signal.aborted||!scopeIntact()||
      [...pass.fields].some(([n,stamp])=>fingerprint(n)!==stamp))
    return hold('核对后有稿件或文件发生变化');
   pass.controller.abort();
   submit.click();
   return {phase:'submitting'};
  }
  if(op!=='read'){
   let acted=false;
   if(valid&&!problem&&!busy&&dialogs.length<=1){
    if(op==='coverOpen'&&!open)acted=click(opener);
    if(op==='coverTab'&&open)acted=click(mode);
    if(op==='coverRecommend'&&m.cover==='recommend'&&recommended){
     const source=imageKey(recommended);
     acted=click(recommended);
     return {phase:'uploaded',acted,source};
    }
    if(op==='coverConfirm'&&cover.canApply&&dialogs.some(d=>d.contains(confirm)))acted=click(confirm);
    if(op==='pinCover'&&m.cover==='local'&&/^[a-f0-9]{32}$/.test(args.nonce||'')){
     if(imageInput&&!imageInput.files.length){
      imageInput.setAttribute('data-iidx-cover',args.nonce);acted=true;
      setTimeout(()=>{if(imageInput.getAttribute('data-iidx-cover')===args.nonce)imageInput.removeAttribute('data-iidx-cover')},15000);
     }else if(upload&&!upload.closest('form,a[href],label,button[type=submit],.archive-info-editor')){
      const owner=task?.closest('.task');
      const pinned=detachedInput(upload,upload,'data-iidx-cover',actual=>acceptsImage(actual)&&
       title.isConnected&&norm(title.value)===norm(m.title)&&file?.isConnected&&(!owner||owner.classList.contains('task-selected')));
      acted=pinned.phase==='ready';
     }
    }
   }
   return {phase:'uploaded',acted};
  }
 }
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
  case 'removeTag':
  case 'tag':{
   const tag=args.tag;
   if(!result.confirmedName||!flags.category||!flags.title||!tagInput||tagInput.form||
      tagInput.value.trim()||expected.size>10||expected.size!==m.tags.length||tagNodes.length>10)break;
   if(op==='removeTag'){
    if(!extraTag||tag!==extraTag||tags.filter(t=>t===tag).length!==1)break;
    const chip=extra.at(-1);
    const box=chip.parentElement,labels=box?.querySelectorAll('.label-item-v2-content');
    const buttons=box?.querySelectorAll('svg.close');
    if(!chip.isConnected||!box.matches('.tag-pre-wrp > .label-item-v2-container')||
       labels.length!==1||buttons.length!==1||!tagName(chip)||expected.has(tagName(chip))||
       !visible(buttons[0])||buttons[0].closest('button,a,form,[type=submit]'))break;
    // The only removal control allowed is this exact tag's own close icon.
    buttons[0].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
    acted=true;
    break;
   }
   if(extra.length||!absent.includes(tag))break;
   if(!setValue(tagInput,tag))break;
   for(const type of ['keydown','keyup']){
    tagInput.dispatchEvent(new KeyboardEvent(type,{bubbles:true,cancelable:true,key:'Enter',code:'Enter',keyCode:13,which:13}));
   }
   acted=true;break;
  }
  case 'openGroup':if(groupValid&&!chosen.length&&!option)acted=click(season);break;
  case 'group':if(groupValid&&sameNames.length===1&&!chosen.length)acted=click(option);break;
  case 'quiet':if(groupOk&&result.canSetQuiet)acted=click(quietLabel);break;
  case 'openDeclaration':if(!flags.declaration&&result.confirmedName&&flags.title)acted=click(declaration.button);break;
  case 'declaration':if(!flags.declaration&&result.confirmedName&&flags.title&&m.declaration===statement)acted=click(declarationOption);break;
 }
 return {phase:'uploaded',acted};
})
