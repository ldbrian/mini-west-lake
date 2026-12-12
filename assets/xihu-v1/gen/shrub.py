"""灌木（低矮团簇，可选花点）。python3 shrub.py <seed> <out> [flower]  viewBox 256x256 锚点(128,252)，团簇铺满宽度"""
import sys,random,math; from common import *
seed=int(sys.argv[1]); out=sys.argv[2]; fl=len(sys.argv)>3; Rn=random.Random(seed)
b=B({'leaf-dark':'#4A7F42','leaf-mid':'#679E50','leaf-light':'#8DBE66','leaf-hi':'#B5D98A','flower':'#F2B8C6','flower-hi':'#FFF1F3'})
cl=[]
for i in range(7):
    x=128+Rn.uniform(-70,70); r=Rn.uniform(34,48)*(1-abs(x-128)/220); cl.append((x,252-r*0.95-Rn.uniform(0,30)*(1-abs(x-128)/90),r))
cl+= [(128,170,48),(78,205,40),(178,205,40)]
cl.sort(key=lambda c:c[1])
for x,y,r in cl: b.E('leaf-dark',x+3,y+5,r,r*0.88)
for x,y,r in cl: b.E('leaf-mid',x-2,y-2,r*0.9,r*0.8)
for x,y,r in cl:
    if x<150: b.E('leaf-light',x-r*0.3,y-r*0.3,r*0.48,r*0.38)
for x,y,r in cl:
    if x<120 and y<210: b.E('leaf-hi',x-r*0.38,y-r*0.42,r*0.16,r*0.12)
if fl:
    for i in range(16):
        x,y,r=Rn.choice(cl); a=Rn.uniform(3.4,6.0); d=Rn.uniform(0.3,0.8)*r
        px,py=x+math.cos(a)*d,y+math.sin(a)*d*0.8
        b.E('flower',px,py,5.5,4.6); b.E('flower-hi',px-1.5,py-1.5,2,1.6)
# 底边收平到锚点
open(out,'w').write(svg(256,256,f'shrub · seed {seed}{" · 花" if fl else ""} · 0.35 单位 · 锚点 (128,252) · 光源左上',b.p))
