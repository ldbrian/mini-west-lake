"""松树（圆润层叠塔形，层底为团簇边）。python3 pine.py <seed> <out>  viewBox 256x256 锚点(128,252)"""
import sys,random; from common import *
seed=int(sys.argv[1]); out=sys.argv[2]; Rn=random.Random(seed*7+3)
b=B({'trunk':'#7A5034','trunk-shade':'#5C3B27','leaf-dark':'#2F6B4F','leaf-mid':'#3F8660','leaf-light':'#5FA578','leaf-hi':'#8CC79A'})
tiers=Rn.choice([3,4,4,5]); top=Rn.uniform(34,62); base=Rn.uniform(206,218); wf=Rn.uniform(0.8,1.15); lean=Rn.uniform(-6,6)
b.P('trunk',f"M121 252 C122 238 123 224 123 {base-6:.0f} L134 {base-6:.0f} C134 224 135 238 136 252 Z")
b.P('trunk-shade',f"M129 252 C129 238 130 224 130 {base-6:.0f} L134 {base-6:.0f} C134 224 135 238 136 252 Z")
h=(base-top)/tiers
for i in range(tiers):
    f=(i+1)/tiers; cx=128+lean*(1-f); yt=top+h*i-h*0.45*(i>0); yb=top+h*(i+1); w=min(100,(26+f*66)*wf)
    n=max(2,int(w/22))
    def tier(cls,dx,dy,k):
        ww=w*k
        b.P(cls,f"M{cx+dx:.1f} {yt+dy:.1f} C{cx+dx-ww*0.3:.1f} {yt+dy+h*0.4:.1f} {cx+dx-ww*0.8:.1f} {yb+dy-h*0.45:.1f} {cx+dx-ww:.1f} {yb+dy-h*0.1:.1f} L{cx+dx+ww:.1f} {yb+dy-h*0.1:.1f} C{cx+dx+ww*0.8:.1f} {yb+dy-h*0.45:.1f} {cx+dx+ww*0.3:.1f} {yt+dy+h*0.4:.1f} {cx+dx:.1f} {yt+dy:.1f} Z")
        r=ww/(n+1)
        for j in range(n+1):
            x=cx+dx-ww+r+(2*ww-2*r)*j/n; b.E(cls,x,yb+dy-h*0.18,r*1.1,min(r*0.8,h*0.3))
    tier('leaf-dark',3,4,1.0); tier('leaf-mid',-1,0,0.94)
    b.P('leaf-light',f"M{cx-2:.1f} {yt+3:.1f} C{cx-w*0.25:.1f} {yt+h*0.45:.1f} {cx-w*0.6:.1f} {yb-h*0.45:.1f} {cx-w*0.82:.1f} {yb-h*0.2:.1f} C{cx-w*0.5:.1f} {yb-h*0.22:.1f} {cx-w*0.25:.1f} {yb-h*0.4:.1f} {cx-w*0.08:.1f} {yt+h*0.5:.1f} Z")
    b.E('leaf-hi',cx-w*0.42,yb-h*0.28,w*0.09,h*0.08)
open(out,'w').write(svg(256,256,f'tree_pine · seed {seed} · 1.15 单位 · 锚点 (128,252) · 光源左上',b.p))
