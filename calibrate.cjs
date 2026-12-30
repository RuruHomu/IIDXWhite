'use strict';
// Developer tool. Input is a PRIVATE JSON array of {key, png, score, bp}
// or the original calibration file. Neither it nor its source frames belong
// in a build. The only public outputs are the chart ribbon, title and two
// normalized fonts. Each vector represents one digit, never an entire score.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PNG}=require('pngjs');
const {features}=require('./vision.cjs');
const songs=new Map(require('./songs.json').map(s=>[s.key,s]));
function font(w,h){
 const n=Math.ceil(w/2)*Math.ceil(h/2);
 const bank=Array.from({length:10},()=>new Float32Array(n));
 function add(value,images){
  const text=String(value);
  assert.match(text,/^\d{1,4}$/,'数字标签不完整');
  assert.equal(images.length,4,'缺少数字区域');
  for(let j=0;j<text.length;j++){
   const slot=bank[Number(text[j])],pixels=images[4-text.length+j];
   assert.equal(pixels.length,w*h);
   let i=0;
   for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2)slot[i++]+=pixels[y*w+x];
  }
 }
 function finish(){
  return bank.map((a,digit)=>{
   const avg=a.reduce((s,x)=>s+x,0)/n;
   let t=0;
   for(let i=0;i<n;i++){a[i]-=avg;t+=a[i]*a[i]}
   assert.ok(t>0&&Number.isFinite(t),'缺少数字 '+digit+' 的有效字形');
   for(let i=0;i<n;i++)a[i]/=Math.sqrt(t);
   return Array.from(a);
  });
 }
 return {add,finish};
}
function sample(file){
 const im=PNG.sync.read(fs.readFileSync(file));
 assert.equal(im.width,1920);assert.equal(im.height,1080);
 const g=Buffer.alloc(im.width*im.height);
 for(let i=0;i<g.length;i++)g[i]=(77*im.data[4*i]+150*im.data[4*i+1]+29*im.data[4*i+2])>>8;
 const crop=(pixels,W,H,a)=>{
  const x=Math.floor(a[0]*W),y=Math.floor(a[1]*H),w=Math.round(a[2]*W),h=Math.round(a[3]*H);
  const out=[];
  for(let i=0;i<h;i+=Math.ceil(h/32))for(let j=0;j<w;j+=Math.ceil(w/96))out.push(pixels[(y+i)*W+x+j]);
  return out;
 };
 const digits=(x,y,w,h,stride)=>Array.from({length:4},(_,i)=>
  crop(g,1920,1080,[Math.round(x-(4-i)*stride)/1920,y/1080,w/1920,h/1080]));
 return {...features(im,crop,()=>g),count:digits(1085,1035,21,23,21),
  score:digits(507,548,36,30,36.2),bp:digits(507,616,36,30,36.2)};
}
function compile(rows,dir){
 const small=font(21,23),large=font(36,30),charts=new Map();
 for(const row of rows){
  const song=songs.get(row.key);
  assert.ok(song,'曲库没有对应谱面');
  const f=row.png?sample(path.resolve(dir,row.png)):row.f;
  small.add(song.notes,f.count);large.add(row.score,f.score);large.add(row.bp,f.bp);
  const fields={};
  for(const [k,n] of [['title',1710],['chart',1501],['notes',2100]]){
   assert.ok(Array.isArray(f[k])&&f[k].length===n&&f[k].every(x=>Number.isInteger(x)&&x>=0&&x<=255),'谱面特征格式有误');
   fields[k]=f[k];
  }
  charts.set(song.key,{key:song.key,f:fields});
 }
 // Omit sample order, per-digit frequencies, source paths and player fields.
 return {format:'iidx34-glyphs-v2',digits:{small:small.finish(),large:large.finish()},
  charts:[...charts.values()].sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0)};
}
if(require.main===module){
 const [source,target]=process.argv.slice(2);
 if(!source||!target)throw Error('用法 node calibrate.cjs <私有样本清单.json> <输出模板.json>');
 const input=path.resolve(source),output=path.resolve(target);
 assert.notEqual(input.toLowerCase(),output.toLowerCase(),'输入清单与模板必须使用不同路径');
 const rows=JSON.parse(fs.readFileSync(input,'utf8').replace(/^\uFEFF/,''));
 const profile=compile(rows,path.dirname(input));
 fs.writeFileSync(output,JSON.stringify(profile)+'\n');
 console.log('已生成 '+profile.charts.length+' 条谱面特征和两套独立数字字形');
}
module.exports={compile};
