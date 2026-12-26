// 1080p ZINRAI SP. Each feature is scored separately to reject partial animations.
const regions={
 title:[630,958,660,35],chart:[680,1033,315,37],notes:[1001,1032,208,30],
 lamp:[373,407,132,40],prev:[207,407,138,40],dj:[433,474,52,37]
};
function features(im,values,gray){
 const g=gray(im);
 function crop([x,y,w,h]){return values(g,1920,1080,[x/1920,y/1080,w/1920,h/1080])}
 const digits=(y,n)=>Array.from({length:n},(_,i)=>crop([Math.round(507-(n-i)*36.2),y,36,30]));
 return {...Object.fromEntries(Object.entries(regions).map(([k,a])=>[k,crop(a)])),count:Array.from({length:4},(_,i)=>crop([1001+21*i,1035,21,23])),score:digits(548,4),bp:digits(616,4)};
}
function identify(im,db,values,sim,gray){
 const refs=require('./profile.json'), f=features(im,values,gray);
 function best(k){
  return refs.map(r=>[sim(f[k],r.f[k]),r]).sort((a,b)=>b[0]-a[0])[0]
 }
 let [q,r]=best('title'),song=db.find(x=>x.key===r.key);
 const known=song&&q>=.84&&sim(f.chart,r.f.chart)>=.87&&sim(f.notes,r.f.notes)>=.94;
 function read(k,min){
  let [v,t]=best(k);
  return v>=min?t[k]:-1;
 }
 function number(k){
  let s='';
  for(let a of f[k]){
   if(!s&&Math.max(...a)-Math.min(...a)<65)continue;
   const scores=Array(10).fill(-1);
   for(let t of refs)for(let j of k==='count'?['count']:['score','bp']){
    [...t[j]].forEach((d,i)=>scores[d]=Math.max(scores[d],sim(a,t.f[j][4-t[j].length+i])));
   }
   let v=Math.max(...scores),d=scores.indexOf(v);
   scores[d]=-1;
   if(v<.74||v-Math.max(...scores)<.015)return '';
   s+=d;
  }
  return s;
 }
 const lamp=read('lamp',.90),prev=read('prev',.89),dj=read('dj',.90);
 let [match,c]=best('chart');
 const chart=match>.85?c.key.split('-').at(-1):'';
 const notes=+number('count');
 const fields={chart,notes,score:number('score'),bp:number('bp'),dj:dj===-1?'':dj,lamp,prev};
 if(!known||notes!==song.notes)return fields;
 return {...fields,title:song.title,key:song.key,chart:song.chart,level:song.level,sure:lamp>=0};
}
module.exports={identify,features};
