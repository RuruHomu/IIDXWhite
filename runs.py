from PIL import Image
import glob,numpy as np
files=sorted(glob.glob('test/*.jpg'))
a=np.array([np.asarray(Image.open(f).convert("L")) for f in files],dtype=np.float32)
def runs(b):
 for i,j in np.diff(np.r_[0,b,0]).nonzero()[0].reshape(-1,2):
  if j-i>1: print(i/2,j/2,end='; ')
 print()
def corr(r,x,y,w,h):
 b=a[:,y:y+h,x:x+w].reshape(len(a),-1)
 b=b-b.mean(1)[:,None]
 return b@b[r]/(np.linalg.norm(b,axis=1)*np.linalg.norm(b[r])+1)
runs(corr(158,8,102,38,61)>.76)
runs(corr(0,138,218,96,10)>.75)
if len(files)>200:
 b=Image.new("RGB",(960,135*((len(files)+159)//160)))
 for i,f in enumerate(files[::40]): b.paste(Image.open(f).resize((240,135)),(i%4*240,i//4*135))
 b.save('sheet.jpg')
