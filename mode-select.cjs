'use strict';

// The heading identifies the layout. Only the enlarged current selection
// counts, never a small CLASS icon in the row of available choices.
// Extract DC-free horizontal/vertical differences, not screen captures.
const W=640;
function descriptor(g,[x,y,w,h,p,q],offset=0){
 const n=p*q, a=new Float32Array(n);
 for(let j=0,k=0;j<q;j++){
  const top=y+Math.floor(h*j/q),bottom=y+Math.floor(h*(j+1)/q);
  for(let i=0;i<p;i++,k++){
   const left=x+Math.floor(w*i/p),right=x+Math.floor(w*(i+1)/p);
   let v=0;
   for(let r=top;r<bottom;r++)for(let c=left;c<right;c++)v+=g[r*W+c+offset];
   a[k]=v/((right-left)*(bottom-top));
  }
 }
 const data=Buffer.alloc(n);let sum=0;
 for(let j=0,k=0;j<q;j++)for(let i=0;i<p;i++,k++){
  const v=a[k]-.25*((i?a[k-1]:a[k])+(i<p-1?a[k+1]:a[k])+(j?a[k-p]:a[k])+(j<q-1?a[k+p]:a[k]));
  const value=Math.max(-127,Math.min(127,Math.round(v)));
  data[k]=128+value;sum+=value*value;
 }
 return {data,norm:Math.sqrt(sum)};
}
function similarity(a,b){
 if(a.norm<15||b.norm<15)return 0;
 let sum=0;for(let i=0;i<a.data.length;i++)sum+=(a.data[i]-128)*(b.data[i]-128);
 return sum/(a.norm*b.norm);
}
// Pick high-contrast neighbour pairs once. Most frames are not a menu,
// so checking the polarity of those pairs is much cheaper than building
// a feature vector at every possible alignment of all 13 headings.
function anchors([x,y,w,h,p,q],data){
 const pairs=[];
 const center=i=>(y+Math.floor(h*(Math.floor(i/p)+.5)/q))*W+x+Math.floor(w*(i%p+.5)/p);
 function add(a,b){
  if(data[a]<data[b])[a,b]=[b,a];
  pairs.push([data[a]-data[b],center(a),center(b)]);
 }
 for(let k=0;k<data.length;k++){
  if(k%p)add(k,k-1);
  if(k>=p)add(k,k-p);
 }
 pairs.sort((a,b)=>b[0]-a[0]);
 const used=new Set(),points=[];
 for(const [,a,b] of pairs){
  if(used.has(a)||used.has(b))continue;
  used.add(a);used.add(b);
  points.push(a,b);
  if(points.length>=64)break;
 }
 return Int32Array.from(points);
}
function possible(g,points,offset){
 let n=0;
 for(let k=0;k<points.length;k+=2){
  const a=points[k]+offset,b=points[k+1]+offset;
  if(g[a]+g[a-1]+g[a-W]+g[a-W-1]-g[b]-g[b-1]-g[b-W]-g[b-W-1]>24)n++;
  if(k===22&&n<5)return false;
 }
 return n>=20;
}
function make(sets){
 return sets.map(({version,header,label,exit,card,crest,courseHeader})=>({
  version,header:prepare(header),label:prepare(label),exit:exit&&prepare(exit),
  card:card&&prepare(card),crest:crest&&prepare(crest),courseHeader:courseHeader&&prepare(courseHeader)
 }));
 function prepare({rect,list}){
  return {rect,list:list.map(v=>{
   const data=Buffer.from(v,'base64');
   let sum=0;for(const x of data)sum+=(x-128)**2;
   return {data,norm:Math.sqrt(sum),points:anchors(rect,data)};
  })};
 }
}
function match(g,part,minRatio=0,offset=0){
 const desc=descriptor(g,part.rect,offset);
 let top=-1;
 for(const sample of part.list)if(desc.norm>minRatio*sample.norm)top=Math.max(top,similarity(desc,sample));
 return top;
}
const offsets=[0];
for(let r=1;r<=2;r++)for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++)
 if(Math.max(Math.abs(x),Math.abs(y))===r)offsets.push(y*W+x);
function aligned(g,part,ratio,threshold){
 let high=threshold,offset;
 for(const pos of offsets){
  if(!part.list.some(sample=>possible(g,sample.points,pos)))continue;
  const value=match(g,part,ratio,pos);
  if(value>high){high=value;offset=pos}
  if(high>.97)break;
 }
 return offset===undefined?null:{high,offset};
}
let models;
// The Japanese and English 34 menus share a moving illustration, but the
// lettering on the selected card changes with the language. Check two scales
// at the *enlarged* position only. The small unselected cards are elsewhere.
function activeCard(g,model,offset){
 const whole=match(g,model.card,.22,offset);
 const top=match(g,model.crest,.22,offset);
 // A central payment dialog can cover the caption and lower half. Only
 // accept a partial card if its upper part is an especially close match.
 if(top>=.85&&whole>=.40)return top;
 if(whole>=.70&&top>=.60)return whole*.65+top*.35;
 return -1;
}
function identify(gray){
 models??=make(require('./mode-select.json'));
 let high=.84,model,offset;
 for(const m of models){
  const h=aligned(gray,m.header,.37,high);
  if(h){high=h.high;offset=h.offset;model=m}
 }
 if(!model)return null;
 // Use the same offset for the selection as the heading. Never search
 // the entire row, which would also match a neighbouring CLASS icon.
 let score=match(gray,model.label,.32,offset);
 if(model.card&&score<.69){
  const art=activeCard(gray,model,offset);
  // A still-visible heading over a blanked-out card is not a new choice.
  // A legible following option, even for a single frame, still cancels it.
  if(art<0&&score===-1&&match(gray,model.card,.18,offset)===-1)return null;
  score=Math.max(score,art);
 }
 // PENDUAL has light and dark phases. While fading, the dimmer heading
 // can win one pixel off and wrongly clear a real CLASS selection. Accept
 // fainter edges only if BOTH parts match more strictly at one offset.
 if(model.version===22&&score<.69&&high<.96){
  for(const pos of offsets){
   const heading=match(gray,model.header,.20,pos);
   if(heading<=.97)continue;
   const selected=match(gray,model.label,.20,pos);
   if(selected>.80){high=heading;score=selected;break}
  }
 }
 return {version:model.version,heading:high,score,selected:score>=.69};
}
// CLASS SELECT follows MODE SELECT and must never count as the selected
// mode or as a pass. It can corroborate a sub-second final confirmation.
function classSelect34(gray){
 if(!(gray instanceof Uint8Array)||gray.length!==W*360)return false;
 models??=make(require('./mode-select.json'));
 const part=models.find(m=>m.version===34)?.courseHeader;
 if(!part)return false;
 if(aligned(gray,part,.43,.89))return true;
 // Slight cropping plus a fade can defeat the cheap bright-pair gate.
 // Retry just this heading at stricter correlation without that gate.
 // Only used in the short menu window, never to identify a pass.
 for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++)
  if(match(gray,part,.38,dy*W+dx)>.92)return true;
 return false;
}
function gameOver(gray,version){
 models??=make(require('./mode-select.json'));
 const model=models.find(m=>m.version===version);
 return !!model?.exit&&!!aligned(gray,model.exit,.18,.66);
}
module.exports={descriptor,make,match,identify,gameOver,classSelect34};
