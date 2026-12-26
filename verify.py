import subprocess as sp,io,json,pathlib,re
from PIL import Image
p=pathlib.Path('test')
rows=[r for r in json.loads((p/'practice.json').read_text(encoding='utf8'))['rows'] if r.get('out')]
sheet=Image.new('RGB',(1080,len(rows)*202))
probe=sp.check_output(['node','-p',"require('@ffprobe-installer/ffprobe').path"],text=True).strip()
for i,r in enumerate(rows):
 f=r['out']
 v,a=json.loads(sp.check_output([probe,'-v','error','-show_streams','-of','json',f]))['streams']
 d=float(v['duration'])
 assert abs(d-r['end']+r['start'])<.05 and abs(float(a['duration'])-d)<.05
 assert (v['width'],v['height'],v['r_frame_rate'],a['channels'],a['sample_rate'])==(1920,1080,'60/1',2,'48000')
 log=sp.run(['./ffmpeg.exe','-hide_banner','-i',f,'-vn','-af','volumedetect','-f','null','-'],capture_output=True).stderr
 vol=float(re.search(rb'mean_volume: ([-.0-9]+)',log)[1])
 assert vol>-60
 print(r['title'],d,vol)
 for j,t in enumerate([3,d/2,r['at']-r['start']]):
  img=sp.check_output(['./ffmpeg.exe','-v','error','-ss',str(t),'-i',f,'-frames:v','1','-vf','scale=360:202','-vcodec','png','-f','image2pipe','-'])
  sheet.paste(Image.open(io.BytesIO(img)),(360*j,202*i))
sheet.save('test/verified.jpg',quality=92)
assert len(rows)==5