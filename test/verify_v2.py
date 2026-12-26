"""Run after a local sample batch. Pass v3 to verify quiet openings."""
import json, io, os, csv, sys
from pathlib import Path
import subprocess as sp
import numpy as np
from PIL import Image,ImageDraw,ImageFont
sys.stdout.reconfigure(encoding="utf-8")
os.chdir(Path(__file__).resolve().parents[1])
quiet=sys.argv[1:]==['v3']
folder=Path('test/v3' if quiet else 'test/v2')
previous={r['key']:r for r in json.loads(Path("test/v2/practice.json").read_text(encoding='utf8'))['rows'] if r.get('out')}
data=json.loads((folder/'practice.json').read_text(encoding='utf8'))
rows=[r for r in data['rows'] if r.get('out')]
probe=sp.check_output(['node','-p',"require('@ffprobe-installer/ffprobe').path"],text=True).strip()
def ff(*args):
    return sp.check_output(['./ffmpeg.exe','-nostdin','-v','error',*map(str,args)])
def gray(f,s=None,n=120):
    args=['-sseof','-1'] if s is None else ['-ss',str(s)]
    raw=ff(*args,'-i',f,'-an','-frames:v',n,'-vf','scale=160:90:flags=area,format=gray','-fps_mode','passthrough','-f','rawvideo','pipe:1')
    return np.frombuffer(raw,dtype=np.uint8).reshape((-1,90,160)).astype('float32')
def black(p):
    return ((p[:,:86]>10).mean((1,2))<.001)&(p[:,:86].mean((1,2))<.85)
def audio(f,start):
    raw=ff('-ss',start,'-i',f,'-map','0:a:0','-vn','-t',13,'-ar',48000,'-ac',2,'-f','f32le','pipe:1')
    return np.frombuffer(raw,dtype='<f4').reshape(-1,2).astype('float64')
def onset(x):
    # First peak above -60 dBFS, with 1ms resolution.
    return int(np.flatnonzero(abs(x).max(axis=1)>.001)[0]//48)
def verify_audio(row,n):
    old=previous[row['key']]
    src=audio(row['f'],row['start'])
    out=audio(row['out'],0)
    prev=audio(old['out'],0)
    delta=round(48000*(row['start']-old['start']))
    assert delta==38400 and row['edit']['lastFrame']==old['edit']['lastFrame']
    left,right=np.abs(out[:n*800]).max(axis=0)
    assert left==right==0
    assert np.abs(prev[:delta]).max()>.01
    assert np.count_nonzero(out[:48000])==0
    first=onset(src)
    assert first>1000 and abs(first-onset(out))<=2
    assert abs(first-onset(prev[delta:]))<=2
    # Confirm both channels retain the first two seconds of gameplay audio.
    portion=slice((first-50)*48,(first+1950)*48)
    corr=[np.corrcoef(src[portion,i],out[portion,i])[0,1] for i in range(2)]
    assert min(corr)>.98, corr
    print(row['title'],'max black amplitude',left,right,'music onset (ms)',first,onset(out),'correlation',corr)
    return [delta/48000,n/60,left,right,first,onset(out),round(min(corr),6)]
def thumb(f,t):
    args=['-sseof','-0.15'] if t is None else ['-ss',str(t)]
    raw=ff(*args,'-i',f,'-an','-frames:v',12 if t is None else 1,'-vf','scale=352:198:flags=area,format=rgb24','-fps_mode','passthrough','-f','rawvideo','pipe:1')
    return Image.frombytes('RGB',(352,198),raw[-352*198*3:])
ref=gray(r'D:\IIDX\导出\switch.mp4')[-1]
sheet=Image.new('RGB',(1458,68+len(rows)*252),'#101622')
draw=ImageDraw.Draw(sheet)
font=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',16)
bold=ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc',18)
for j,label in enumerate(['首帧 · 进场黑屏','曲名画面','结算成绩','末帧 · 紫色转场']):
    draw.text((14+360*j,14),label,font=bold,fill='#74e4ce')
report=[]
for i,r in enumerate(rows):
    f=Path(r['out'])
    m=json.loads(sp.check_output([probe,'-v','error','-show_entries','stream=codec_type,avg_frame_rate,channels,start_time,sample_rate,duration,nb_frames,width,height:format_tags=title','-of','json',f]))
    v,a=m['streams']
    d=float(v['duration'])
    expected='【IIDX34】'+r['title']+' '+r['chart']+' HC'
    assert (f.stem,m['format']['tags']['title'],json.loads(f.with_suffix('.json').read_text(encoding='utf8'))['title'])==(expected,)*3
    start_frame=r['edit'].get('startFrame',r['edit']['blackStart'])
    assert int(v['nb_frames'])==r['edit']['lastFrame']-start_frame+1
    assert (v['width'],v['height'],v['avg_frame_rate'],a['channels'],a['sample_rate'])==(1920,1080,'60/1',2,'48000')
    assert float(v['start_time'])==float(a['start_time'])==0
    assert abs(float(a['duration'])-d)<.025
    intro=black(gray(f,0))
    n=int(np.argmax(~intro))
    source=black(gray(r['f'],(r['edit']['blackStart']-2)/60,5))
    last=gray(f)[-1]
    err=float(np.abs(last-ref).mean())
    print(f.name,'seconds',d,'initial black frames',n,'source before/after',source,'last MAE',round(err,3))
    assert n==r['edit']['blackEnd']-start_frame
    assert (12<=n<=14) if quiet else (40<=n<=70)
    assert not source[1] and source[2:].all()
    assert err<1.2
    wav=np.frombuffer(ff('-i',f,'-vn','-ar','8000','-ac','1','-f','s16le','pipe:1'),dtype='<i2').astype(float)
    volume=20*np.log10(np.sqrt((wav**2).mean())/32768)
    assert volume>-55
    extra=verify_audio(r,n) if quiet else []
    report.append([f.name,start_frame,r['edit']['lastFrame'],n,d,round(err,4),round(volume,1),*extra])
    y=50+i*252
    draw.text((14,y),f.stem,font=bold,fill='white')
    draw.text((734,y),('静音' if quiet else '')+f"黑屏 {n} 帧     时长 {d:.3f} 秒     原片第 {start_frame} 至 {r['edit']['lastFrame']} 帧",font=font,fill='#bed0df')
    for j,t in enumerate([0,3.25,r['at']-r['start'],None]):
        sheet.paste(thumb(f,t),(14+360*j,y+32))
sheet.save(folder/'首尾核对.jpg',quality=95)
with (folder/'导出验证.csv').open('w',newline='',encoding='utf-8-sig') as f:
    writer=csv.writer(f)
    fields=['起点后移秒数','黑屏秒数','黑屏左声道峰值','黑屏右声道峰值','原片起音毫秒（新起点起算）','成片起音毫秒','首两秒有声波形相关系数'] if quiet else []
    writer.writerow(['成片','原片首帧（从0计）','原片末帧（含）','黑屏帧数','时长秒','与参考末帧平均灰度差','音频均方根dBFS',*fields])
    writer.writerows(report)
assert len(rows)==4
