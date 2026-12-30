'use strict';

// 640 × 360 灰度图。只识别段位结算面板，是否实际选择过段位、是否连续多帧由调用方判断。
// 合、格、不各自的 16 × 16 明暗特征。旧式方体和细体另存，所有样式按同一规则匹配。
// 数据来源、留出测试和可识别的边界见 docs/1.3-段位样本.md。
const glyphs={
  go:'0000127741111111000003898211111100001499731111110000279996211111000159857962111100138963589521110027975456996322016987788768875326866898864799976764466667656665334777888997322201268765599741120014873259852112000388678983111100027999988411110001686443321111',
  kaku:'0113431133100000012786226851000001268733787310001126863588886300113786578688631035788877658731005888876788853210357886546886432124799866767876423588977765787765478787877789753257577568867986202247745864697311113874488899621111377337866642101125522432211000',
  fu:'0000012234566521112345667778883136778888998777412688756899544431023345689621121100025789621111110001568941111111001467996543211001467689557765302467536851588863567532675114798547521178511135633321027851011221111002885100100011000178510000001110004631000010',
  go22:'0000344444444420000236777777764100147999999999330345983222239953036994111212899203589999999997511433777777775000034211111111111023799999999995103599776666787300359600000017720235840111123880023666555666797002477889989998300122111111110000111000000000000231',
  kaku22:'0000133345897644000034457899986500334846899999650037998899999985024899999999998403238745999996400268987479996541017898657999855212677767768985323466775664786102357778598889600116786758425940001768766700492000675786772268100073554578878600000020002221100000',
  go23:'3322225994222111111111699300000000000279831000000000178679731000000268313799742201579522259989995799998899996797785478877765323211144222222364100017866777778720001775444434850000166100000274000016610000017500001784334456960000189999999998100028986665569711',
  kaku23:'0049931698114400003961179745982012596249999999307899988973259500346965768548500000597221599710000189961038961000028976346646640005675466510256632647545666667631331640276444570000064017300037000006501852226910000870299999992000188129965579200016512542223421'
};

const W=640,H=360;
const styles=[
  {id:'brush',min:26,max:55,top:208,bottom:314,dx:[.88,1.61]},
  {id:'block',min:35,max:49,top:260,bottom:310,dx:[.90,1.23]},
  {id:'thin',min:24,max:35,top:262,bottom:319,dx:[.87,1.25]}
];

// 归一化相关系数，不依赖绝对亮度。先按 7 × 7 的稀疏点搜索，再按完整特征复核。
function prepare(glyph,d,n) {
  const offsets=new Int32Array(n*n), weights=new Float32Array(n*n);
  let sum=0,ss=0;
  for(let j=0,k=0;j<n;j++)for(let i=0;i<n;i++,k++){
    const x=(i+.5)/n,y=(j+.5)/n;
    offsets[k]=Math.round((y-.5)*d)*W+Math.round((x-.5)*d);
    const v=+glyph[Math.floor(y*16)*16+Math.floor(x*16)];
    sum+=v;ss+=v*v;weights[k]=v;
  }
  const norm=Math.sqrt(ss-sum*sum/weights.length);
  for(let k=0;k<weights.length;k++)weights[k]=(weights[k]-sum/weights.length)/norm;
  if(n===7){
    const order=Array.from(weights.keys()).sort((a,b)=>weights[b]-weights[a]);
    const gate=order.slice(0,4).concat(order.slice(-4)).map(i=>offsets[i]);
    return {offsets,weights,gate};
  }
  const edges=new Int32Array(n*n*4),strokes=new Float32Array(n*n);
  let length=0;
  for(let k=0;k<n*n;k++){
    const x=k%n,y=Math.floor(k/n),i=4*k;
    const left=x>=2?k-2:k-x,right=x<=13?k+2:k+15-x;
    const top=y>=2?k-32:x,bottom=y<=13?k+32:x+240;
    edges[i]=offsets[left];edges[i+1]=offsets[right];
    edges[i+2]=offsets[top];edges[i+3]=offsets[bottom];
    const v=4*weights[k]-weights[left]-weights[right]-weights[top]-weights[bottom];
    strokes[k]=v;length+=v*v;
  }
  length=Math.sqrt(length);
  for(let k=0;k<strokes.length;k++)strokes[k]/=length;
  return {offsets,weights,edges,strokes};
}
for(const s of styles){
  const suffix=s.id==='brush'?'':s.id==='block'?'22':'23';
  s.bank=[];
  for(let d=s.min-4;d<=s.max+5;d++)s.bank[d]={
    coarse:prepare(glyphs['go'+suffix],d,7),
    go:prepare(glyphs['go'+suffix],d,16),
    kaku:prepare(glyphs['kaku'+suffix],d,16),
    fu:prepare(glyphs.fu,d,16)
  };
}

function ncc(gray,p,{offsets,weights}){
  let sum=0,ss=0,cross=0;
  const n=offsets.length;
  for(let k=0;k<n;k++){
    const v=gray[p+offsets[k]];
    sum+=v;ss+=v*v;cross+=weights[k]*v;
  }
  const variance=ss-sum*sum/n;
  return variance>100*n?cross/Math.sqrt(variance):0;
}

// 局部高通对齐笔画，抑制转盘、按键和圆形背景等同样“中心亮、周围暗”的误报。
function stroke(gray,s,match,key){
  const {x,y,d}=match,p=y*W+x;
  const {offsets,edges,strokes}=s.bank[d][key];
  let ss=0,cross=0;
  for(let k=0;k<256;k++){
    const i=4*k;
    const v=4*gray[p+offsets[k]]-gray[p+edges[i]]-gray[p+edges[i+1]]-gray[p+edges[i+2]]-gray[p+edges[i+3]];
    ss+=v*v;cross+=v*strokes[k];
  }
  return ss?cross/Math.sqrt(ss):0;
}
function smooth(gray){
  // 只平滑左右两侧落款附近的笔画，降低视频压缩噪声。
  const out=new Uint8Array(W*H);
  for(let y=173;y<=352;y++)for(let x=1;x<W-1;x++){
    if(x===246)x=W-246;
    const p=y*W+x;
    out[p]=(4+gray[p-1-W]+gray[p-W]+gray[p+1-W]+gray[p-1]+gray[p]+gray[p+1]+
      gray[p-1+W]+gray[p+W]+gray[p+1+W])/9;
  }
  return out;
}

// 上方还须出现四首曲目的成绩表。用相邻行的横向边缘重复度，避开背景、称号、角落水印。
function rows(gray,center){
  const begin=Math.max(2,center-80),end=Math.min(W-2,center+80);
  const bands=new Float64Array(221);
  let sum=0,ss=0;
  for(let y=30;y<=220;y++){
    let contrast=0;
    for(let x=begin;x<end;x+=2){
      const p=y*W+x;
      contrast+=Math.min(100,Math.abs(gray[p-W]-gray[p+W]));
    }
    const a=contrast*2/(end-begin);
    bands[y]=a;sum+=a;ss+=a*a;
  }
  const mean=sum/191;
  if(mean<3.5||ss/191-mean*mean<4)return 0;
  let best=0;
  for(let step=20;step<=55;step++){
    let cross=0,a=0,b=0;
    for(let y=30+step;y<=220;y++){
      const u=bands[y]-mean,v=bands[y-step]-mean;
      cross+=u*v;a+=u*u;b+=v*v;
    }
    best=Math.max(best,cross/Math.sqrt(a*b||1));
  }
  return best;
}

function find(gray,s,x,y,d,key,left,right,up,down,span,step){
  let best=0,ax=x,ay=y,ad=d;
  for(let size=d-span;size<=d+span;size+=step){
    const filter=s.bank[size]?.[key];
    if(!filter)continue;
    for(let iy=y+up;iy<=y+down;iy+=step)for(let ix=x+left;ix<=x+right;ix+=step){
      if(ix<size/2+1||ix>W-size/2-1)continue;
      const r=ncc(gray,iy*W+ix,filter);
      if(r>best){best=r;ax=ix;ay=iy;ad=size;}
    }
  }
  return {x:ax,y:ay,d:ad,value:best};
}
function neighbors(gray,s,{x,y,d},key,left,right){
  const delta=Math.round(.105*d);
  const seed=find(gray,s,x,y,d,key,Math.round(left*d),Math.round(right*d),-delta,delta,4,2);
  return seed.value?find(gray,s,seed.x,seed.y,seed.d,key,-1,1,-1,1,1,1):seed;
}
// 旧字形和滚动字幕可能出现未经验证的“不”字形态。完整字对左侧应有留白。
// 对照“合”字内部的边缘密度，避免发光背景、机台曝光差异被误计作字。
function prefixEmpty(gray,go){
  const {x,y,d}=go,r=Math.round(.37*d);
  let before=0,inside=0;
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
    const p=(y+dy)*W+x+dx,q=p-d;
    before+=Math.abs(gray[q-1]-gray[q+1])+Math.abs(gray[q-W]-gray[q+W]);
    inside+=Math.abs(gray[p-1]-gray[p+1])+Math.abs(gray[p-W]-gray[p+W]);
  }
  return before<inside*.63;
}
// 细体灯箱会循环滚动“不合格”，即使“不”暂时绕到了最右端也不能判成通过。
function isolatedBanner(gray,side,go,kaku){
  const center=side==='1P'?112:533;
  if(Math.abs((go.x+kaku.x)/2-center)>go.d)return false;
  const r=Math.round(go.d*.34);
  let letters=0,extra=0;
  for(let y=go.y-r;y<=go.y+r;y++)for(let x=center-65;x<=center+65;x++){
    const p=y*W+x,edge=Math.abs(gray[p-W]-gray[p+W]);
    if(x<go.x-.62*go.d||x>kaku.x+.62*kaku.d)extra+=edge;
    else letters+=edge;
  }
  return extra<letters*.25;
}
function bestSide(gray,original,side){
  const offset=side==='1P'?0:W-219;
  let top=null;
  for(const s of styles){
    const options=[];
    for(let d=s.min;d<=s.max;d+=5){
      const filter=s.bank[d].coarse;
      const [a,b,c,e,f,g,h,i]=filter.gate;
      for(let y=s.top;y<=s.bottom;y+=3)for(let x=offset+50;x<=offset+172;x+=3){
        const p=y*W+x;
        // 仅 8 次采样，排除没有字形明暗差异的区域，再计算相关系数。
        if(gray[p+a]+gray[p+b]+gray[p+c]+gray[p+e]-gray[p+f]-gray[p+g]-gray[p+h]-gray[p+i]<72)continue;
        const r=ncc(gray,p,filter);
        if(r>.50)options.push({x,y,d,value:r});
      }
    }
    options.sort((a,b)=>b.value-a.value);
    const used=[];
    for(const seed of options){
      if(used.some(a=>Math.abs(a.x-seed.x)+Math.abs(a.y-seed.y)<6))continue;
      if(used.length>=5)break;
      used.push(seed);
      const near=find(gray,s,seed.x,seed.y,seed.d,'go',-2,2,-2,2,3,2);
      if(near.value<.45)continue;
      const go=find(gray,s,near.x,near.y,near.d,'go',-1,1,-1,1,1,1);
      if(go.value<.54)continue;
      go.stroke=stroke(gray,s,go,'go');
      if(go.stroke<.48)continue;
      const kaku=neighbors(gray,s,go,'kaku',...s.dx);
      if(kaku.value<.42)continue;
      kaku.stroke=stroke(gray,s,kaku,'kaku');
      if(kaku.stroke<.42||go.stroke+kaku.stroke<1.075)continue;
      const fu=neighbors(gray,s,go,'fu',-1.32,-.75);
      fu.stroke=stroke(gray,s,fu,'fu');
      const board=rows(original,Math.round((go.x+kaku.x)/2));
      const score=(go.value+kaku.value)*.5;
      let kind='';
      if(board>.17||(score>.82&&board>.05)){
        if(fu.value>.55&&fu.stroke>.44&&score>.565)kind='fail';
        else if(fu.value<.5&&fu.stroke<.47&&score>.60&&go.value>.59&&kaku.value>.46&&
                (s.id==='brush'||prefixEmpty(original,go))&&
                (s.id!=='thin'||isolatedBanner(original,side,go,kaku)))kind='pass';
      }
      if(!top||score>top.score)top={side,kind,score,board,style:s.id,go,kaku,fu};
    }
  }
  return top;
}
function inspect(gray){
  const unknown={kind:'',side:'',score:0};
  if(!(gray instanceof Uint8Array)||gray.length!==W*H)return unknown;
  const blurred=smooth(gray);
  const a=bestSide(blurred,gray,'1P'),b=bestSide(blurred,gray,'2P');
  if(a?.kind&&b?.kind&&a.kind!==b.kind)return unknown;
  if(!a||!b)return a||b||unknown;
  if(Boolean(a.kind)!==Boolean(b.kind))return a.kind?a:b;
  return a.score>b.score?a:b;
}
function detect(gray){return inspect(gray).kind;}
module.exports={detect,inspect};
