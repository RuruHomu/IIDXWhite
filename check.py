import subprocess as sp,imageio_ffmpeg as ff
from PIL import Image
import io,sys
times=sys.argv[1:]
b=Image.new('RGB',(1140,145*len(times)))
for i,t in enumerate(times):
 f='E:/完整录像.mp4' if t!='131' else 'E:/爆ゼニ☆がってんワーカー.mp4'
 p=Image.open(io.BytesIO(sp.check_output([ff.get_ffmpeg_exe(),'-loglevel','error','-ss',t,'-i',f,'-frames:v','1','-f','image2pipe','-vcodec','png','-'])))
 p.save('test/r'+t+'.png',compress_level=1)
 b.paste(p.crop((190,404,511,450)),(0,i*145))
 b.paste(p.crop((355,467,510,509)),(0,i*145+46))
 b.paste(p.crop((365,541,510,579)),(160,i*145+46))
 b.paste(p.crop((365,610,510,650)),(160,i*145+85))
 b.paste(p.crop((560,950,1370,1080)),(325,i*145))
b.save('results.jpg',quality=95)