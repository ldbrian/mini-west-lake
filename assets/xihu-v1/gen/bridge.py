"""小型单孔石拱桥，侧视（东西向跨，正对屏幕）。python3 bridge.py <out>
viewBox 512x256；锚点 (256,236)=桥中水面线；两端接岸点 (40,214)、(472,214)。"""
import sys; from common import *
out=sys.argv[1]
b=B({'stone-dark':'#8E8A80','stone-mid':'#BDB8AC','stone-light':'#DAD5C8','stone-hi':'#F1EDE3','rail':'#A9A396','rail-shade':'#857F73','water-shade':'#3F7F8F'})
# 桥身
b.P('stone-mid',"M30 236 L40 214 C120 206 170 140 256 132 C342 140 392 206 472 214 L482 236 L360 236 C350 190 310 162 256 162 C202 162 162 190 152 236 Z")
b.P('stone-dark',"M360 236 C350 190 310 162 256 162 C202 162 162 190 152 236 L170 236 C178 198 212 176 256 176 C300 176 334 198 342 236 Z")
b.P('water-shade',"M170 236 C178 198 212 176 256 176 C300 176 334 198 342 236 Z",op="0.55")
# 拱券石
for i in range(13):
    import math; a=math.pi*(i/12)
    x1=256-math.cos(a)*104; y1=236-math.sin(a)*74; x2=256-math.cos(a)*88; y2=236-math.sin(a)*60
    b.p.append(f'<line class="stone-dark" stroke="{b.C["stone-dark"]}" stroke-width="2" x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}"/>')
b.P('stone-light',"M40 214 C120 206 170 140 256 132 C342 140 392 206 472 214 L472 222 C392 214 342 150 256 142 C170 150 120 214 40 222 Z")
# 栏板
b.P('rail',"M44 214 C122 205 170 128 256 118 C342 128 390 205 468 214 L468 204 C390 194 342 112 256 102 C170 112 122 194 44 204 Z")
b.P('stone-hi',"M44 204 C122 194 170 112 256 102 C342 112 390 194 468 204 L468 200 C390 190 342 108 256 98 C170 108 122 190 44 200 Z")
import math
def rail_y(x):
    # 栏板上沿：两段三次贝塞尔近似，二分求 y
    segs=[((44,204),(122,194),(170,112),(256,102)),((256,102),(342,112),(390,194),(468,204))]
    for P0,P1,P2,P3 in segs:
        if P0[0]<=x<=P3[0]:
            lo,hi=0,1
            for _ in range(40):
                m=(lo+hi)/2; bx=(1-m)**3*P0[0]+3*(1-m)**2*m*P1[0]+3*(1-m)*m*m*P2[0]+m**3*P3[0]
                lo,hi=(m,hi) if bx<x else (lo,m)
            return (1-m)**3*P0[1]+3*(1-m)**2*m*P1[1]+3*(1-m)*m*m*P2[1]+m**3*P3[1]+14
for t in [0.06,0.2,0.34,0.5,0.66,0.8,0.94]:
    x=44+t*424; y=(256-118) * (1-math.sin(math.pi*t)) + 118 if False else None
    # 沿桥面曲线取高度（近似）
    yy=( (214 if t<0.5 else 214) - 0)  # placeholder
    import bisect
    yy=rail_y(x)
    b.R('rail-shade',x-4,yy-20,8,18,2); b.R('stone-hi',x-4,yy-22,8,4,2)
open(out,'w').write(svg(512,256,'bridge_arch_small · 侧视东西向 · 桥长约 1.4 单位 · 锚点 (256,236) 桥中水面线 · 接岸点 (40,214)/(472,214) · 光源左上',b.p))
