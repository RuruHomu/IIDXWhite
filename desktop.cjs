'use strict';
// Private pipes inherited from the Windows host. No HTTP listener is needed.
const readline=require('node:readline');
let serial=0;
const pending=new Map();
function write(data){process.stdout.write('@iidx@'+JSON.stringify(data)+'\n')}
function call(command,args){
 return new Promise((resolve,reject)=>{
  const seq=++serial;
  const timer=setTimeout(()=>{pending.delete(seq);reject(Error('应用窗口未响应，请检查原窗口'))},command==='obsLaunch'?300000:65000);
  pending.set(seq,{resolve,reject,timer});
  write({t:'native',command,args,seq});
 });
}
function start({act,closed,safety}){
 const reader=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
 reader.on('close',()=>process.exit(0));
 reader.on('line',async line=>{
  let msg;
  try{msg=JSON.parse(line)}catch{return}
  const {t,id,seq}=msg;
  if(t==='answer'){
   const item=pending.get(seq);
   if(item){
    clearTimeout(item.timer);pending.delete(seq);
    msg.error?item.reject(Error(msg.error)):item.resolve(msg.value);
   }
   return;
  }
  if(t==='closed'){closed(id);return}
  if(t==='safety'){write({t:'safety',...safety()});return}
  if(t!=='api'||!Number.isSafeInteger(id))return;
  try{
   if(line.length>2000000)throw Error('请求太大');
   const value=await act(msg.body);
   write({t:'reply',id,value});
  }catch(err){write({t:'reply',id,error:err.message})}
 });
 write({t:'started'});
}
module.exports={call,start};
