'use strict';
// IIDX 34. Fine scans use a common 60 Hz timeline in two short windows.
// Start is inclusive, end is exclusive. Keep both as frame numbers until export.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {promisify} = require('node:util');
const execute = promisify(require('node:child_process').execFile);
const ff = path.join(__dirname, 'ffmpeg.exe');
const preset = path.join(__dirname, 'switch-end.json');
const FPS = 60, W = 160, H = 90, N = W * H;
const scale = 'scale=160:90:flags=area,format=gray';
const seconds = i => +(i / FPS).toFixed(8);
const frameAt = t => Math.round(t * FPS);
const CUT_VERSION = '34-switch-2-quiet';
// The menu sound trails into black for 0.71–0.73 s in these captures. Keep
// at least 12 frames of the actual screen, even on a short load.
const SKIP_FRAMES = 48, MIN_LEAD = 12;
function quietStart(blackStart, blackEnd) {
  return Math.max(blackStart, Math.min(blackStart+SKIP_FRAMES, blackEnd-MIN_LEAD));
}

async function decode(file, seek, vf) {
  const {stdout} = await execute(ff, [
    '-v','error','-nostdin',...seek,'-i',file,'-an','-sn','-dn',
    '-vf',vf,'-fps_mode','passthrough','-f','rawvideo','pipe:1'
  ], {encoding:'buffer', windowsHide:true, maxBuffer:20*1024*1024});
  if (stdout.length % N) throw new Error('局部解码帧不完整');
  return stdout;
}

// Use the last DECODED picture, never a duration-derived frame (MP4 edit lists).
async function calibrate(file) {
  const raw = await decode(file, ['-sseof','-2'], scale);
  if (raw.length < N) throw new Error('参考视频没有可解码的尾帧');
  const picture = raw.subarray(-N);
  if (black(picture)) throw new Error('参考末帧全黑，请检查视频');
  const data = {source:path.basename(file),width:W,height:H,
    last:zlib.deflateSync(picture).toString('base64')};
  fs.writeFileSync(preset, JSON.stringify(data) + '\n');
}
let target;
function reference() {
  if (!target) {
    const data = require('./switch-end.json');
    target = zlib.inflateSync(Buffer.from(data.last,'base64'));
    if (target.length !== N || data.width !== W || data.height !== H)
      throw new Error('片尾特征与采样尺寸不符');
  }
  return target;
}

async function windowAt(file, start, length) {
  // Seek on whole seconds. Normalize VFR captures and 59.94/60 Hz inputs alike.
  const from = Math.max(0, Math.floor(start));
  const raw = await decode(file, ['-ss',String(from),'-t',String(length)],
    'fps=60:start_time=0:round=near,'+scale);
  return {offset:from*FPS,frames:Array.from({length:raw.length/N},
    (_,i)=>raw.subarray(i*N,(i+1)*N))};
}

// Camera overlays can persist through loading and the final transition.
// Try the full picture first. Each fallback removes a single bounded area
// of the lower edge, keeping the title, playfield and transition centre.
const masks=Object.freeze({__proto__:null,left:[0,66,57],right:[94,160,57],center:[42,118,56]});
function black(pic,mask) {
  // PASELI / credits remain visible at the bottom even on the black screen.
  const [x0,x1,y0]=masks[mask]||[0,0,H];
  const area = W*(H-4)-(x1-x0)*Math.max(0,H-4-y0);
  let sum=0, bright=0;
  for (let i=0; i<W*(H-4); i++) {
    if (i>=y0*W&&i%W>=x0&&i%W<x1) continue;
    sum += pic[i];
    if (pic[i]>10 && ++bright>area*.001) return false;
    if (sum>area*.85) return false;
  }
  return true;
}

function blackInterval({frames,offset},gameFrame,mask) {
  let mark = -1, chosen;
  for (let i=0; i<=frames.length; i++) {
    if (i<frames.length && black(frames[i],mask)) {
      if (mark<0) mark=i;
    } else if (mark>=0) {
      // A fade-to-black must actually open into the playfield, not simply
      // reach the end of the probe window. Discard flashes and earlier menus.
      const start=offset+mark, exit=offset+i;
      if (i-mark>=9 && i<frames.length && start<gameFrame &&
          exit>=gameFrame-1.4*FPS && exit<=gameFrame+.5*FPS) {
        chosen = {start,exit,complete:mark>0 || offset===0};
      }
      mark=-1;
    }
  }
  return chosen;
}
function findBlack(window,gameFrame) {
  const hit=blackInterval(window,gameFrame);
  if (hit) return hit;
  for (const mask of Object.keys(masks)) {
    const found=blackInterval(window,gameFrame,mask);
    if (found) return {...found,mask};
  }
}

function difference(pic, ref, mask) {
  const [x0,x1,y0]=masks[mask]||[0,0,H];
  let sum=0;
  for (let i=0; i<N; i++) {
    if (i>=y0*W&&i%W>=x0&&i%W<x1) continue;
    sum += Math.abs(pic[i]-ref[i]);
  }
  return sum/(N-(x1-x0)*(H-y0));
}

function transition({frames,offset},after,ref,mask) {
  // The character is still a silhouette at the beginning of the wipe.
  // Match the illustrated pose and moving side lights, not just the logo.
  let best, streak=0;
  for (let i=0; i<frames.length; i++) {
    const error=difference(frames[i],ref,mask);
    streak = error<9 ? streak+1 : 0;
    if (offset+i<=after || streak<5 || error>(mask?2.5:4.5)) continue;
    if (!best || error<best.error)
      best = {last:offset+i, error, end:offset+i+1};
  }
  return best;
}
function findTransition(window,after,ref=reference()) {
  const hit=transition(window,after,ref);
  if (hit) return hit;
  for (const mask of Object.keys(masks)) {
    const found=transition(window,after,ref,mask);
    if (found) return {...found,mask};
  }
}

async function refine(file, duration, hit, observed) {
  const game = hit.gameStart;
  const finalResult = hit.resultLast ?? hit.end;
  let intro;
  if (Number.isFinite(game) && game>0) {
    const clip = await windowAt(file,game-4,6);
    intro = findBlack(clip,frameAt(game));
    if (intro && !intro.complete) {
      // Slow loading. Extend backwards once rather than cutting at an arbitrary
      // seek boundary. Anything longer still goes to manual review.
      intro = findBlack(await windowAt(file,game-12,14),frameAt(game));
    }
  }
  const tail = await windowAt(file,finalResult-.5,6);
  const outro = findTransition(tail,frameAt(hit.at));
  const startFrame = intro && quietStart(intro.start,intro.exit);
  const start = intro ? seconds(startFrame) : Math.max(0, hit.start);
  const end = outro ? Math.min(duration,seconds(outro.end)) :
    Math.min(duration,finalResult+3.5>=duration ? duration : hit.end+.24);
  const edit = {
    version:CUT_VERSION,gameStart:game,resultFirst:hit.first,resultLast:finalResult,
    blackStart:intro?.start,blackEnd:intro?.exit,startFrame,
    lastFrame:outro?.last,matchError:outro && +outro.error.toFixed(4),
    headMask:intro?.mask,tailMask:outro?.mask
  };
  const warnings=[];
  if (!intro?.complete) warnings.push('未找到完整进场黑屏');
  if (!outro) warnings.push('未找到参考转场末帧');
  // Do not include minutes of inactivity in a clip. Preserve the animation,
  // score display and final transition, dropping only the middle of a long hold.
  if (outro && finalResult-hit.first>15) {
    const leave=frameAt(Math.max(hit.at+1,hit.first+6));
    const resume=outro.end-4*FPS;
    if (resume>leave) edit.omit=[seconds(leave),seconds(resume)];
  }
  edit.warning=warnings.join('，');
  // A recording may start on the actual black screen with less than four
  // seconds of lead-in. Require the full run and at least two result samples.
  // A single coarse result hit is also safe if a denser scan independently
  // identified the same chart and lamp in at least two separate frames.
  const repeated=hit.n>=2||hit.n===1&&observed?.sure===true&&observed.resultSamples>=2;
  const valid = hit.validRun===undefined ? hit.ok : hit.validRun && repeated;
  return {start,end,edit,ok:!!valid && !warnings.length};
}

// Verify actual encoded pictures before recording a successful automatic cut.
// Manual cuts can intentionally start or end elsewhere.
async function checkOutput(file,edit,audio=true,estimated=false) {
  if (!edit || edit.manual || ![CUT_VERSION,'34-switch-1'].includes(edit.version)) return;
  if (edit.blackStart!=null || estimated) {
    const head=await decode(file,['-t','0.15'],scale);
    if (head.length<N) return '成片首帧无法解码';
    if (edit.blackStart!=null && !black(head.subarray(0,N),edit.headMask)) return '成片首帧未保留黑屏';
  }
  if (edit.lastFrame!=null || estimated) {
    const tail=await decode(file,['-sseof','-0.4'],scale);
    if (tail.length<N) return '成片末帧无法解码';
    if (edit.lastFrame!=null && difference(tail.subarray(-N),reference(),edit.tailMask)>edit.matchError+1.2)
      return '成片末帧与参考转场不符';
  }
  if (audio && edit.startFrame!=null && edit.blackEnd>edit.startFrame) {
    const samples=(edit.blackEnd-edit.startFrame)*800; // 48 kHz per channel at 60 fps
    const {stdout}=await execute(ff,[
      '-v','error','-nostdin','-i',file,'-map','0:a:0','-vn','-ar','48000','-ac','2',
      '-t',String(samples/48000),'-f','s16le','pipe:1'
    ],{encoding:'buffer',windowsHide:true,maxBuffer:8*1024*1024});
    if (stdout.length<samples*4 || stdout.some(byte=>byte!==0))
      return '片头黑屏音频未通过静音检查';
  }
}

module.exports={refine,quietStart,checkOutput,windowAt,findBlack,findTransition,difference,reference,
  black,frameAt,seconds,CUT_VERSION,FPS};
if (require.main===module) {
  if (!process.argv[2]) throw new Error('请指定参考视频的路径');
  calibrate(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1});
}
