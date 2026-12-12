"""白堤桃树：低矮开展树冠，粉花团簇。python3 peach.py <seed> <out>  viewBox 256x256 锚点(128,252)，scale_ref 0.8"""
import sys,random,math; from common import *
seed=int(sys.argv[1]); out=sys.argv[2]; Rn=random.Random(seed*13+5)
b=B({'trunk':'#6E4630','trunk-shade':'#523323','leaf-dark':'#D97A97','leaf-mid':'#EE9DB4','leaf-light':'#F7C3D1','leaf-hi':'#FFE8EE','leaf-green':'#7FAE5C'})
b.P('trunk',"M120 252 C122 232 118 214 112 198 L122 194 C128 210 131 230 136 252 Z")
b.P('trunk-shade',"M128 252 C127 232 125 214 120 196 L122 194 C128 210 131 230 136 252 Z")
b.P('trunk',"M116 204 C104 192 92 182 80 176 L84 170 C96 176 110 186 122 198 Z")
b.P('trunk',"M120 200 C134 188 150 178 168 172 L170 178 C154 184 140 194 126 206 Z")
cx,cy=128,150; cl=[]
for i in range(16):
    a=Rn.uniform(0,6.283); d=Rn.uniform(0,52); cl.append((cx+math.cos(a)*d*1.45,cy+math.sin(a)*d*0.6,Rn.uniform(28,38)))
cl+=[(cx-72,cy+16,26),(cx+72,cy+18,26),(cx,cy-30,30)]
cl.sort(key=lambda c:c[1])
for x,y,r in cl: b.E('leaf-dark',x+3,y+5,r,r*0.86)
for x,y,r in cl[::3]: b.E('leaf-green',x+r*0.4,y+r*0.35,r*0.4,r*0.25)
for x,y,r in cl: b.E('leaf-mid',x-2,y-2,r*0.88,r*0.76)
for x,y,r in cl:
    if x<cx+24: b.E('leaf-light',x-r*0.28,y-r*0.3,r*0.48,r*0.38)
for x,y,r in cl:
    if x<cx and y<cy: b.E('leaf-hi',x-r*0.36,y-r*0.4,r*0.16,r*0.12)
open(out,'w').write(svg(256,256,f'tree_peach · seed {seed} · scale_ref 0.8 · 锚点 (128,252) · 光源左上 · 白堤间柳间桃',b.p))
