"""Validate real OBS recording and the unassisted exit-to-export path."""
import datetime as dt, json, sys, csv, os, subprocess as sp, functools, re
from pathlib import Path
import numpy as np
from PIL import Image, ImageFont, ImageDraw
sys.stdout.reconfigure(encoding='utf-8')
here=Path(__file__).resolve().parent
os.chdir(here.parents[1])
case=os.getenv('IIDX_OBS_CASE','')
if case:
    assert re.fullmatch('[a-zA-Z0-9_-]{1,32}',case)
    here=here/'cases'/case
probe=sp.check_output(['node','-p',"require('@ffprobe-installer/ffprobe').path"],text=True).strip()
read=lambda p:json.loads(p.read_text(encoding='utf8'))
db=read(here/'practice.json')
refrows=read(Path('test/v3/practice.json'))['rows']
expected={r['key']:r for r in refrows if r.get('out')}
assert not (here/'bili-profile').exists()
assert not any(r.get('uploaded') for r in db['rows'])
@functools.cache
def inspect(file):
    j=json.loads(sp.check_output([probe,'-v','error','-of','json','-show_streams',str(file)]))
    v,a=j['streams']
    assert (v['width'],v['height'],v['r_frame_rate'],a['sample_rate'],a['channels'],a['codec_name'])==(1920,1080,'60/1','48000',2,'aac')
    assert abs(float(v['duration'])-float(a['duration']))<.06
    # B-frame decode order differs from display order. Check every presentation
    # timestamp after sorting, independently of the nominal frame rate.
    pts=np.sort(np.fromstring(sp.check_output([probe,'-v','error','-select_streams','v:0','-show_entries','packet=pts_time','-of','csv=p=0',str(file)]),sep='\n'))
    assert len(pts)==int(v['nb_frames'])
    gaps=np.diff(pts)*60
    missed=int(np.rint(gaps-1).clip(min=0).sum())
    assert np.min(gaps)>.99
    gap_at=pts[:-1][gaps>1.5]
    print('video',file.name,'frames',len(pts),'missing timestamps',missed,'a/v duration difference (ms)',round(1000*abs(float(v['duration'])-float(a['duration'])),2))
    return len(pts),float(v['duration']),missed,gap_at
def ff(*args):
    return sp.check_output(['./ffmpeg.exe','-v','error','-nostdin',*map(str,args)])
def audio(file,start,duration=12):
    raw=ff('-ss',start,'-i',file,'-t',duration,'-vn','-ac',2,'-ar',48000,'-f','f32le','pipe:1')
    return np.frombuffer(raw,dtype='<f4').reshape((-1,2)).astype('float64')
def correlation(a,b):
    return float(min(np.corrcoef(a[:,i],b[:,i])[0,1] for i in range(2)))
def onset(x):
    return int(np.flatnonzero(abs(x).max(1)>.001)[0]//48)
def frame(file,t):
    args=['-sseof','-0.2'] if t is None else ['-ss',t]
    buf=ff(*args,'-i',file,'-an','-frames:v',16 if t is None else 1,'-vf','scale=352:198:flags=area,format=rgb24','-fps_mode','passthrough','-f','rawvideo','pipe:1')
    return Image.frombytes('RGB',(352,198),buf[-352*198*3:])
def delta(a,b):
    return round((dt.datetime.fromisoformat(b['time'])-dt.datetime.fromisoformat(a['time'])).total_seconds(),3)
def check(r):
    f=Path(r['out'])
    src=Path(r['f'])
    ref=expected[r['key']]
    assert not r.get('uploaded') and r['ok'] and r['sure'] and not r['edit']['warning']
    assert all(r[k]==ref[k] for k in ['chart','title','lamp','prev','score','bp','dj'])
    assert db['history'][r['key']]==r['lamp']
    assert f.name==Path(ref['out']).name
    assert read(f.with_suffix('.json'))['title']==f.stem
    _,d,srcgaps,atgaps=inspect(src)
    n,dout,gaps,_=inspect(f)
    affected=int(np.sum((atgaps>=r['start']-1/60)&(atgaps<r['end'])))
    assert gaps==0
    assert n==r['edit']['lastFrame']-r['edit']['startFrame']+1
    s=audio(src,r['start'])
    a=audio(f,0)
    assert np.max(abs(a[:48000]))==0
    o1,o2=onset(s),onset(a)
    assert abs(o1-o2)<=2
    first=slice((o1-50)*48,(o1+1700)*48)
    corrs=[correlation(s[first],a[first])]
    for at in [int(dout/2),int(r['at']-r['start']-12)]:
        corrs.append(correlation(audio(src,r['start']+at,2),audio(f,at,2)))
    assert min(corrs)>.98,corrs
    frames=[frame(f,t) for t in (0,(dout/2),r['at']-r['start'],None)]
    last_error=np.abs(np.asarray(frames[-1],float)-np.asarray(frame(r'D:\IIDX\导出\switch.mp4',None),float)).mean()
    assert last_error<4
    assert np.array(frames[0])[:180].mean()<2
    for p in here.glob('flow-*.json'):
        timeline=read(p)
        if any(x.get('file') and Path(x['file'])==src for x in timeline):break
    else:raise AssertionError('No matching OBS timeline')
    def ev(name):
        matches=[x for x in timeline if x['name']==name]
        assert len(matches)==1,(name,matches)
        return matches[0]
    start,exit,stop,done=map(ev,['OBS OBS_WEBSOCKET_OUTPUT_STARTED','Replay exited','OBS OBS_WEBSOCKET_OUTPUT_STOPPED','Processing ended'])
    assert ev('Recording inactive')['replayBuffer'] and ev('Buffer active')['seconds']=='2000'
    assert done['noUpload'] and not done['streaming'] and not ev('Click Start')['upload']
    assert ev('Record status after process exit')['outputActive']
    scans=[x for x in timeline if '共发现' in x.get('log','')]
    assert len(scans)==1 and delta(stop,scans[0])>0
    assert not any(x['name'].startswith('Safety stop') for x in timeline)
    restarted=any(x['name']=='Brief exit' for x in timeline)
    if restarted:
        assert any('游戏进程已恢复' in x.get('log','') for x in timeline)
        assert 0<delta(ev('Brief exit'),ev('Replay running'))<12
        assert 12<=delta(exit,stop)<16
        ev('Refused to take over existing recording')
    if d>1900:
        assert 12<=delta(exit,stop)<17
        assert ev('Full session verified')['results']==9
    result=[f.name,src.name,d,dout,delta(exit,stop),delta(exit,done),r['score'],r['bp'],o1,o2,*[round(c,6) for c in corrs],round(float(last_error),3),srcgaps,affected,gaps,'未上传']
    print(result)
    return result,frames
rows=[r for r in db['rows'] if r.get('out')]
sheet=Image.new('RGB',(1464,76+258*len(rows)),'#101622')
draw=ImageDraw.Draw(sheet)
font=ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc',18)
for idx,t in enumerate(['成片首帧','游戏与手元','结算','成片末帧']):
    draw.text((14+360*idx,16),t,font=font,fill='#7de4cc')
report=[]
for i,r in enumerate(rows):
    result,frames=check(r);report.append(result)
    y=54+258*i
    draw.text((14,y),result[0],font=font,fill='white')
    draw.text((734,y),f"录制 {result[2]:.2f} 秒    成片 {result[3]:.2f} 秒    退出到整场完成 {result[5]:.1f} 秒",font=font,fill='#b7d0e7')
    for j,img in enumerate(frames):sheet.paste(img,(14+360*j,y+32))
if report:
    sheet.save(here/'OBS首尾核对.jpg',quality=95)
    with (here/'OBS实测.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['成片','OBS原片','原片秒数','成片秒数','进程退出到OBS停止秒数','进程退出到整场完成秒数','EX SCORE','BP','OBS录制起音毫秒（切点起算）','成片起音毫秒','起音波形相关系数','中段波形相关系数','末段波形相关系数','与参考尾帧RGB平均绝对差','整场原片时间戳缺口帧数（含末包）','录制保留区间内缺口处数','成片时间戳缺口帧数','上传状态'])
        w.writerows(report)
if '--full' in sys.argv:
    sessions=[read(p) for p in here.glob('flow-*.json')]
    flow=next(s for s in sessions if any(x['name']=='Full session verified' for x in s))
    event=lambda n:next(x for x in flow if x['name']==n)
    src=Path(event('OBS OBS_WEBSOCKET_OUTPUT_STARTED')['file'])
    live=[x for x in flow if x['name']=='During recording']
    current=[r for r in db['rows'] if Path(r['f'])==src]
    old=set(event('Before recording')['exported'])
    statuses={r['title']:r['status'] for r in event('Processing ended')['rows'][::-1]}
    # The most recent row for a repeated title comes first in the UI.
    ref=[r for r in refrows if Path(r['f']).name=='完整录像.mp4']
    assert len(current)==len(ref)==9
    assert len(live)>=30 and all(x['recordActive'] and x['replayBuffer'] and not (x['processing'] or x['streaming']) for x in live)
    assert all(x['rows']==event('Before recording')['total'] for x in live)
    assert not any(x['name']=='Check failed' for x in flow)
    assert any('录像末段' in x.get('log','') for x in flow)
    assert len(rows)==len(expected)==4 and {r['key'] for r in rows}==set(expected)
    assert not list((here/'clips').glob('*.part.mp4'))
    assert not current[0].get('out')
    assert current[1]['edit']['omit'][1]-current[1]['edit']['omit'][0]>400
    assert 1990<current[0]['d']<2050
    delays=[(a['elapsed']/1000,b['elapsed']/1000,b['skipped']-a['skipped'])
            for a,b in zip(live,live[1:]) if b['skipped']>a['skipped']]
    print('OBS output lag windows (start, end, change)',delays)
    for row in current:
        if row.get('out'):
            assert not any(a<row['end'] and b>row['start'] for a,b,_ in delays),row['title']
    checks=[]
    for r,v in zip(current,ref):
        for field in ['title','chart','key','level','lamp','prev','score','bp','dj','sure']:
            assert r[field]==v[field],(r.get('title'),field,r.get(field),v.get(field))
        assert bool(r.get('out'))==(v['key'] in expected and v['key'] not in old)
        if r['key'] in old:assert statuses[r['title']]=='没有升灯'
        checks.append([r['title'],r['chart'],r['score'],r['bp'],r['dj'],['未白','HC','EXC','FC'][r['lamp']],round(r['at'],3),statuses[r['title']],r['edit'].get('warning',''),Path(r['out']).name if r.get('out') else ''])
    with (here/'整场结算.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['歌名','谱面','EX SCORE','BP','DJ','本次灯色','OBS结算帧秒数','处理结果','提示','本场新增成片'])
        w.writerows(checks)
    with (here/'整场录制状态.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['录制秒数','输出帧数','OBS 输出跳帧计数','正在录制','回放缓存','推流','分析任务','测试灯表累计结算数'])
        for x in live:
            w.writerow([x['elapsed']/1000,x['frames'],x['skipped'],x['recordActive'],x['replayBuffer'],x['streaming'],x['processing'] or '无',x['rows']])
    print('full session',event('Full session verified'))
    print('last sample',live[-1])
