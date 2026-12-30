'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {detect,inspect}=require('../goukaku.cjs');
const W=640,H=360;

// 手画笔画和四行成绩表供干净仓库测试，避免把机台照片打入源码或程序。
const paths={
  合:[[7,1,6,4,3,8,1,9],[7,2,10,6,15,9],[4,8,10,8],[4,11,5,15],[4,11,10,10,9,14,5,14]],
  格:[[4,2,4,14],[1,6,6,5],[4,6,1,11],[4,8,6,10],[9,2,7,6],[8,4,12,4,10,7,7,10],
    [8,6,11,9,15,10],[7,11,8,14],[7,11,12,11,11,13,8,14]],
  不:[[2,3,13,1],[9,2,6,6,1,11],[7,6,7,14],[10,8,14,10]]
};
function draw(g,symbol,x,y,d=44){
  for(const points of paths[symbol])for(let i=2;i<points.length;i+=2){
    for(let t=0;t<=32;t++){
      const u=x+((points[i-2]*(32-t)+points[i]*t)/32-8)*d/16;
      const v=y+((points[i-1]*(32-t)+points[i+1]*t)/32-8)*d/16;
      for(let yy=Math.floor(v-3);yy<=v+3;yy++)for(let xx=Math.floor(u-3);xx<=u+3;xx++){
        if((xx-u)**2+(yy-v)**2<=7)g[yy*W+xx]=236;
      }
    }
  }
}
function board(g,right=false,failed=false){
  const offset=right?412:0;
  for(let row=0;row<4;row++)for(let y=45+row*42;y<77+row*42;y++){
    const start=y*W+offset+32;
    g.fill((y-45)%42<4?230:90,start,start+167);
  }
  const x=offset+(failed?111:79);
  if(failed)draw(g,'不',x-44,286);
  draw(g,'合',x,286);
  draw(g,'格',x+(failed?48:59),286);
  return g;
}

test('段位 · 空帧、错误尺寸和孤立的合格字样均不算通过',()=>{
  for(const g of [undefined,null,Buffer.alloc(200),Buffer.alloc(W*H),Buffer.alloc(W*H,255)])assert.equal(detect(g),'');
  const g=board(new Uint8Array(W*H));
  g.fill(0,0,W*230);
  assert.equal(detect(g),'');
  assert.equal(detect(board(new Uint8Array(W*H)).fill(0,W*225)),'');
});
test('段位 · 同时复核合、格、不和成绩表，左右区域独立',()=>{
  for(const right of [false,true])for(const failed of [false,true]){
    const g=board(Buffer.alloc(W*H),right,failed);
    const r=inspect(g);
    assert.equal(r.kind,failed?'fail':'pass',JSON.stringify(r));
    assert.equal(r.side,right?'2P':'1P');
  }
  assert.equal(detect(board(board(Buffer.alloc(W*H)),true,true)),'');
});

// 可选的本地实图回归。没有照片时仅运行可分发的独立用例。
const dir=path.join(__dirname,'../.verify/goukaku35');
const groups={
  pass:'22a 22b 23a 23b 24a 24b 25a 25b 26a 27a 28a 28b 29a 29b 30a 31a 31b 31c 31d 32a 33a 33b 33c 34a',
  fail:'24f 24g 26f 27f 27g 28f 31f 31g',
  '':'23f'
};
if(fs.existsSync(path.join(dir,'cases.json')))test('段位 · 22 至 34 代实图、完整不合格和残缺滚动字幕',()=>{
  // 23 代不合格滚动至画面边缘时，“不”可能出现在“格”的右边。
  const scrolling=fs.readFileSync(path.join(dir,'23f.gray'));
  for(const shift of [0,16,43,80,102,104,109,114,120,129]){
    const frame=Buffer.from(scrolling);
    for(let y=263;y<302;y++)for(let x=45;x<180;x++)
      frame[y*W+x]=scrolling[y*W+45+(x-45+shift)%135];
    assert.notEqual(detect(frame),'pass','滚动偏移 '+shift);
  }
  for(const [expected,names] of Object.entries(groups))for(const name of names.split(' ')){
    const raw=fs.readFileSync(path.join(dir,name+'.gray'));
    const side=['23b','27f','31b','31c','31d','31f','31g'].includes(name)?'2P':'1P';
    for(const gray of [raw,raw.map(p=>Math.round(16+.85*p))]){
      const r=inspect(gray);
      assert.equal(r.kind,expected,name+' '+JSON.stringify(r));
      if(expected)assert.equal(r.side,side,name);
    }
  }
});
