process.env.IIDX_TEST='1';
const fs=require('fs'),{PNG}=require('pngjs'),a=require('./assistant.cjs'),{features}=require('./vision.cjs');
const labels=[
 [131,'SPA',1391,1,'A','1883','51'],
 [81,'SPA',1481,0,'B','1771','77'],
 [300,'SPA',1453,0,'B','1796','56'],
 [879,'SPA',1516,1,'B','1983','58'],
 [1035,'SPA',1714,1,'B','2273','36'],
 [1190,'SPA',1447,0,'B','1797','54'],
 [1340,'SPH',1258,0,'B','1581','108'],
 [1547,'SPL',1470,1,'B','1941','48'],
 [1698,'SPA',1461,0,'B','1804','83'],
 [1843.5,'SPA',1365,1,'B','1599','38']
];
const profile=labels.map(([t,c,n,lamp,dj,score,bp])=>{
 const matches=a.db.filter(x=>x.chart===c&&x.level===11&&x.notes===n);
 console.log(t,matches.map(x=>x.title));
 let song=matches.find(x=>/爆ゼニ|Catch ya Getcha|ChaserXX|CODE -CRiMSON-|Cookie Bouquets|Crazy Jackpot|EMERALDAS|Flash Back 90|^diagram$|Discloze/.test(x.title));
 return {key:song.key,count:String(n),lamp,prev:0,dj,score,bp,f:features(PNG.sync.read(fs.readFileSync('r'+t+'.png')),a.values,a.gray)};
});
fs.writeFileSync('../profile.json',JSON.stringify(profile));
(async()=>{
 const f='E:/完整录像.mp4';
 for(let [k,t,x,y,w,h] of [['game',20,550,870,405,48],['result',300,29,409,155,235],['title',300,600,958,720,36],['SPA',300,710,1034,285,30],['SPL',1547,710,1034,285,30],['SPH',1340,710,1034,285,30],['lamp1',879,373,407,132,40],['lamp0',300,373,407,132,40],['old0',300,207,407,138,40],['score',300,360,546,150,34],['bp',300,360,614,150,34]]){
 await a.mark({k,t,f,a:[x/1920,y/1080,w/1920,h/1080]});
 }
 a.cfg.layout34=true;fs.writeFileSync('areas.json',JSON.stringify(a.cfg));
})();
