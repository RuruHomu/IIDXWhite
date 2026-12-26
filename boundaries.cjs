'use strict';
// IIDX 34 / 1P. Fine scans use a common 60 Hz timeline in two short windows.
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

function black(pic) {
  // PASELI / credits remain visible at the bottom even on the black screen.
  const area = W*(H-4);
  let sum=0, bright=0;
  for (let i=0; i<area; i++) {
    sum += pic[i];
    if (pic[i]>10 && ++bright>area*.001) return false;
    if (sum>area*.85) return false;
  }
  return true;
}

function findBlack({frames,offset},gameFrame) {
  let mark = -1, chosen;
  for (let i=0; i<=frames.length; i++) {
    if (i<frames.length && black(frames[i])) {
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

function difference(pic, ref) {
  let sum=0;
  for (let i=0; i<N; i++) sum += Math.abs(pic[i]-ref[i]);
  return sum/N;
}

function findTransition({frames,offset},after,ref=reference()) {
  // The character is still a silhouette at the beginning of the wipe.
  // Match the illustrated pose and moving side lights, not just the logo.
  let best, streak=0;
  for (let i=0; i<frames.length; i++) {
    const error=difference(frames[i],ref);
    streak = error<9 ? streak+1 : 0;
    if (offset+i<=after || streak<5 || error>4.5) continue;
    if (!best || error<best.error)
      best = {last:offset+i, error, end:offset+i+1};
  }
  return best;
}

async function refine(file, duration, hit) {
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
    lastFrame:outro?.last,matchError:outro && +outro.error.toFixed(4)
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
  const valid = hit.validRun===undefined ? hit.ok : hit.validRun && hit.n>=2;
  return {start,end,edit,ok:!!valid && !warnings.length};
}

// Verify actual encoded pictures before recording a successful automatic cut.
// Manual cuts can intentionally start or end elsewhere.
async function checkOutput(file,edit,audio=true) {
  if (!edit || edit.manual || ![CUT_VERSION,'34-switch-1'].includes(edit.version)) return;
  if (edit.blackStart!=null) {
    const head=await decode(file,['-t','0.15'],scale);
    if (head.length<N || !black(head.subarray(0,N))) return '成片首帧未保留黑屏';
  }
  if (edit.lastFrame!=null) {
    const tail=await decode(file,['-sseof','-0.4'],scale);
    if (tail.length<N || difference(tail.subarray(-N),reference())>edit.matchError+1.2)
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
