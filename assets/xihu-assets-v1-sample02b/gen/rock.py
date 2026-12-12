"""岩石（圆润块面，左上亮右下暗）。python3 rock.py <seed> <out>  viewBox 256x256 锚点(128,252)"""
import sys,random,math; from common import *
seed=int(sys.argv[1]); out=sys.argv[2]; Rn=random.Random(seed)
b=B({'rock-dark':'#7D7A74','rock-mid':'#A6A39B','rock-light':'#C9C6BD','rock-hi':'#E6E3DA','moss':'#8DB26A'})
def blob(cx,base,w,h,k):
    n=9; pts=[]
    for i in range(n):
        a=math.pi+math.pi*i/(n-1); rr=1+Rn.uniform(-0.12,0.1)
        pts.append((cx+math.cos(a)*w*rr, base+math.sin(a)*h*rr*(1 if 0<i<n-1 else 0)))
    mids=[((pts[i][0]+pts[i+1][0])/2,(pts[i][1]+pts[i+1][1])/2) for i in range(n-1)]
    d=f"M{pts[0][0]:.1f} {base:.1f} L{mids[0][0]:.1f} {mids[0][1]:.1f} "
    for i in range(1,n-1): d+=f"Q{pts[i][0]:.1f} {pts[i][1]:.1f} {mids[i][0]:.1f} {mids[i][1]:.1f} "
    d+=f"L{pts[-1][0]:.1f} {base:.1f} "
    return d+f"C{cx+w*0.6:.1f} {base+6:.1f} {cx-w*0.6:.1f} {base+6:.1f} {pts[0][0]:.1f} {base:.1f} Z"
rocks=[(128,250,92,118)]
if Rn.random()<0.7: rocks.append((128+Rn.choice([-1,1])*78,252,40,46))
for cx,base,w,h in sorted(rocks,key=lambda r:-r[3]):
    b.P('rock-dark',blob(cx+4,base,w,h,0))
    b.P('rock-mid',blob(cx-3,base-4,w*0.9,h*0.92,0))
    b.P('rock-light',f"M{cx-w*0.75:.1f} {base-h*0.25:.1f} C{cx-w*0.7:.1f} {base-h*0.85:.1f} {cx-w*0.1:.1f} {base-h*0.98:.1f} {cx+w*0.15:.1f} {base-h*0.86:.1f} C{cx-w*0.25:.1f} {base-h*0.7:.1f} {cx-w*0.45:.1f} {base-h*0.45:.1f} {cx-w*0.75:.1f} {base-h*0.25:.1f} Z")
    b.E('rock-hi',cx-w*0.35,base-h*0.72,w*0.13,h*0.06)
    if Rn.random()<0.6: b.E('moss',cx-w*0.1,base-h*0.88,w*0.28,h*0.07)
open(out,'w').write(svg(256,256,f'rock · seed {seed} · 0.25 单位 · 锚点 (128,252) · 光源左上 · 湖石可用于岸边/山石',b.p))
