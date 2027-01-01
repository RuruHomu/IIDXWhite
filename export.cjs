'use strict';
const fs = require('node:fs');
const path = require('node:path');

const codes = Object.freeze({'-4':'AC','-3':'EC','-2':'C',1:'HC',2:'EXC',3:'FC'});

function editionPrefix(row,fallback=34) {
  if(row.gameVersion==='INF')return '【IIDX INFINITAS】';
  const edition=Number.isInteger(row.gameVersion)&&row.gameVersion>=22&&row.gameVersion<=34?row.gameVersion:row.gameVersion===0?'':fallback;
  return '【IIDX'+edition+'】';
}

function clipTitle(row) {
  if (row.manualExport===true && typeof row.manualTitle==='string' && row.manualTitle.trim()) return row.manualTitle;
  const prefix=editionPrefix(row);
  if (row.dan) {
    const dan=row.dan.trim().replace(/\s+/gu,'');
    if (/^(?:SP|DP)?(?:[初二三四五六七八九十]段|[一二三四五六七][级級]|[中皆][传伝])$/u.test(dan))
      return prefix+dan.replace('級','级').replace('伝','传')+'通过';
    return prefix+row.dan.trim()+' 合格';
  }
  if (row.boundary) return prefix+(row.title||'单曲');
  if (!row.title || !/^(SP[BNAHL]|DP[NAHL])$/.test(row.chart) || !Number.isInteger(row.lamp) || !codes[row.lamp])
    throw new Error('未能确认成片的曲名、谱面或灯色，已跳过');
  return prefix+row.title.trim()+' '+row.chart+' '+codes[row.lamp];
}

function safeName(title) {
  const alt={'<':'＜','>':'＞',':':'：','"':'＂','/':'／','\\':'＼','|':'｜','?':'？','*':'＊'};
  return title.replace(/[<>:"/\\|?*]/g,k=>alt[k]).replace(/[\x00-\x1f]/g,' ').trim();
}

function nextOutput(folder,title) {
  const name=safeName(title);
  for(let i=1; i<=9999; i++) {
    const base=path.resolve(folder,name+(i===1?'':' ('+i+')'));
    if (!['.mp4','.json','.part.mp4'].some(ext=>fs.existsSync(base+ext)))
      return {base,file:base+'.mp4',tmp:base+'.part.mp4',...(i>1?{copyIndex:i}:{})};
  }
  throw new Error('同名文件太多，请检查输出目录');
}

function segments(row) {
  const {start,end,at}=row;
  const skip=row.edit?.omit;
  if (!skip) return [[start,end]];
  if (!(skip[0]>at && skip[1]>skip[0] && skip[1]<end))
    throw new Error('结算等待区间不在剪辑范围内，请核对起止时间');
  return [[start,skip[0]],[skip[1],end]];
}

const stamp=n=>n.toFixed(8);
function introFilter(row) {
  const e=row.edit;
  if (e?.startFrame==null || e.blackEnd==null || e.blackEnd<=e.startFrame ||
      Math.round(row.start*60)!==e.startFrame) return '';
  // Silence the black lead without removing samples or shifting the track.
  // One AAC packet of guard time keeps encoder pre-echo outside black.
  const silence=(e.blackEnd-e.startFrame)/60+.025;
  return 'afade=t=in:st='+stamp(silence)+':d=0.015';
}
async function selectEncoder(check) {
  for(const name of ['h264_nvenc','libx264']){
    try{
      await check(['-hide_banner','-nostdin','-v','error','-f','lavfi','-i','color=black:s=1920x1080:r=30:d=0.1',
        '-frames:v','1','-c:v',name,'-pix_fmt','yuv420p','-f','null','-']);
      return name;
    }catch{}
  }
  throw new Error('显卡和 CPU 均无法编码 H.264，请检查 FFmpeg 是否完整。');
}
function encodePlan(row,source,tmp,audio=true,encoder='h264_nvenc') {
  const track=row.audioIndex??0;
  if(!Number.isInteger(track)||track<0||track>31)throw Error('请选择有效的录像音轨');
  const ranges=segments(row);
  const intro=audio && introFilter(row);
  const duration=ranges.reduce((n,[a,b])=>n+b-a,0);
  const args=['-hide_banner','-nostdin','-v','error','-n'];
  if (ranges.length===1) {
    args.push('-ss',stamp(row.start),'-i',source,'-t',stamp(duration),
      '-map','0:v:0','-map','0:a:'+track+(track?'':'?'));
    if (intro) args.push('-af',intro);
  } else {
    // Input-side seeks skip idle minutes without decoding them. The fade
    // applies only at the audio splice; the original video frames are intact.
    const filter=[],inputs=[];
    for(const [i,[a,b]] of ranges.entries()){
      args.push('-ss',stamp(a),'-t',stamp(b-a),'-i',source);
      filter.push('['+i+':v:0]setpts=PTS-STARTPTS[v'+i+']');
      inputs.push('[v'+i+']');
      if(audio) {
        const fade=i===0?'out:st='+stamp(b-a-.025):'in:st=0';
        const opening=(i===0 && intro) ? intro+',' : '';
        filter.push('['+i+':a:'+track+']asetpts=PTS-STARTPTS,'+opening+'afade=t='+fade+':d=0.025[a'+i+']');
        inputs.push('[a'+i+']');
      }
    }
    filter.push(inputs.join('')+'concat=n=2:v=1:a='+(audio?'1[v][a]':'0[v]'));
    args.push('-filter_complex',filter.join(';'),'-map','[v]');
    if(audio)args.push('-map','[a]');
    args.push('-t',stamp(duration));
  }
  if(encoder==='libx264')args.push('-c:v','libx264','-preset','veryfast','-crf','17','-threads','8');
  else args.push('-c:v','h264_nvenc','-preset','p5','-rc','vbr','-cq','17','-b:v','0');
  args.push(
    '-pix_fmt','yuv420p','-c:a','aac','-b:a','256k','-metadata','title='+clipTitle(row),
    '-movflags','+faststart',tmp);
  return {args,duration};
}
module.exports={editionPrefix,clipTitle,safeName,nextOutput,segments,encodePlan,selectEncoder};
