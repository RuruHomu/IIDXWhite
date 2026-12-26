process.env.IIDX_DEBUG='1';
process.env.IIDX_TEST='1';
const a=require('./assistant.cjs'),refs=require('./profile.json');
(async()=>{
 for(let [i,at] of [131.02,81.25,297.25,879.1,1033.25,1189.25,1337.75,1547.1,1698.9,1843.9].entries()){
  const f=i?'E:/完整录像.mp4':'E:/爆ゼニ☆がってんワーカー.mp4';
  const x=refs[i].f.title;
  refs[i].f.title=[];
  let r=await a.inspect(f,2000,{at,start:0,end:at},'');
  refs[i].f.title=x;
  console.log(i,r.title,r.lamp,r.prev,r.dj,r.score,r.bp,r.sure,r.key===refs[i].key);
 }
})().finally(a.close);