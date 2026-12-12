"""参数化单孔石拱桥 v2：与地图同视角（地面俯视 + 南立面挤出）。
桥面为可见的顶面带（北沿在上、南沿在下），南立面露出拱券，南北两侧都有栏板。桥轴东西向。
python3 archbridge.py <out> <name> <length_px> <rise_px> <arch_r> <depth_px>
viewBox (L+40)x256；锚点 (W/2,236)=南立面拱脚水面线中心；接岸点见注释。"""
import sys,math; from common import *
out,name=sys.argv[1],sys.argv[2]; L=int(sys.argv[3]); rise=int(sys.argv[4]); ar=int(sys.argv[5]); dp=int(sys.argv[6])
W=L+40; cx=W/2; base=236; deck=206; top=deck-rise; e0,e1=20,W-20; ry=base-top-26
b=B({'stone-dark':'#857F74','stone-mid':'#B5AFA2','stone-light':'#D4CEC0','stone-hi':'#EEEAE0','deck':'#CFC8B8','deck-shade':'#B8B1A1','rail':'#A29C8F','rail-shade':'#7C7669','water-shade':'#3F7F8F'})
def C(y0,yt,off=0,xa=e0,xb=e1):
    m=(xa+xb)/2; k=xb-xa
    return [(xa,y0+off),(xa+k*0.28,y0+off),(m-k*0.2,yt+off),(m,yt+off),(m+k*0.2,yt+off),(xb-k*0.28,y0+off),(xb,y0+off)]
def fwd(p): return f"M{p[0][0]:.1f} {p[0][1]:.1f} C{p[1][0]:.1f} {p[1][1]:.1f} {p[2][0]:.1f} {p[2][1]:.1f} {p[3][0]:.1f} {p[3][1]:.1f} C{p[4][0]:.1f} {p[4][1]:.1f} {p[5][0]:.1f} {p[5][1]:.1f} {p[6][0]:.1f} {p[6][1]:.1f}"
def back(p):
    p=p[::-1]; return f" L{p[0][0]:.1f} {p[0][1]:.1f} C{p[1][0]:.1f} {p[1][1]:.1f} {p[2][0]:.1f} {p[2][1]:.1f} {p[3][0]:.1f} {p[3][1]:.1f} C{p[4][0]:.1f} {p[4][1]:.1f} {p[5][0]:.1f} {p[5][1]:.1f} {p[6][0]:.1f} {p[6][1]:.1f}"
def sample(p,x):
    best=None
    for P in (p[:4],p[3:]):
        for s in range(201):
            t=s/200; px=(1-t)**3*P[0][0]+3*(1-t)**2*t*P[1][0]+3*(1-t)*t*t*P[2][0]+t**3*P[3][0]
            py=(1-t)**3*P[0][1]+3*(1-t)**2*t*P[1][1]+3*(1-t)*t*t*P[2][1]+t**3*P[3][1]
            if best is None or abs(px-x)<best[0]: best=(abs(px-x),py)
    return best[1]
def rail(y0,yt,cls_band,cls_post,cls_hi):
    R0=C(y0-12,yt-12); R1=C(y0-2,yt-2)
    b.P(cls_band,fwd(R0)+back(R1)+" Z"); b.P(cls_hi,fwd(R0)+back(C(y0-15,yt-15))+" Z")
    n=max(4,L//60)
    for i in range(n+1):
        x=e0+(e1-e0)*i/n; y=sample(R0,x); b.R(cls_post,x-4,y-4,8,14,2); b.R(cls_hi,x-4,y-6,8,4,2)
# 1 北侧（远）栏板
rail(deck-dp,top-dp,'rail-shade','rail-shade','rail')
# 2 桥面顶面带：北沿到南沿
b.P('deck',fwd(C(deck-dp,top-dp))+back(C(deck,top))+" Z")
b.P('deck-shade',fwd(C(deck-dp,top-dp))+back(C(deck-dp+5,top-dp+5))+" Z")
# 台阶纹（桥面横线）
for i in range(1,18):
    x=e0+(e1-e0)*i/18; y1=sample(C(deck-dp,top-dp),x); y2=sample(C(deck,top),x)
    b.p.append(f'<line class="deck-shade" stroke="{b.C["deck-shade"]}" stroke-width="1.5" x1="{x:.1f}" y1="{y1+3:.1f}" x2="{x:.1f}" y2="{y2-2:.1f}"/>')
# 3 南立面
b.P('stone-mid',f"M{e0-12} {base} L{e0} {deck} "+fwd(C(deck,top))[fwd(C(deck,top)).index('C'):]+f" L{e1+12} {base} L{cx+ar} {base} A{ar} {ry:.1f} 0 0 0 {cx-ar} {base} Z")
b.P('stone-dark',f"M{cx+ar*0.2:.1f} {base} L{cx+ar} {base} A{ar} {ry:.1f} 0 0 0 {cx:.1f} {base-ry:.1f} Z",op="0.0")
b.P('stone-dark',f"M{cx-ar} {base} A{ar} {ry:.1f} 0 0 1 {cx+ar} {base} L{cx+ar-14} {base} A{ar-14} {ry-12:.1f} 0 0 0 {cx-ar+14} {base} Z")
b.P('water-shade',f"M{cx-ar+14} {base} A{ar-14} {ry-12:.1f} 0 0 1 {cx+ar-14} {base} Z",op="0.6")
for i in range(15):
    a=math.pi*i/14
    b.p.append(f'<line class="stone-dark" stroke="{b.C["stone-dark"]}" stroke-width="2" x1="{cx-math.cos(a)*ar:.1f}" y1="{base-math.sin(a)*ry:.1f}" x2="{cx-math.cos(a)*(ar-14):.1f}" y2="{base-math.sin(a)*(ry-12):.1f}"/>')
b.P('stone-light',fwd(C(deck,top))+back(C(deck,top,6))+" Z")
# 4 南侧（近）栏板
rail(deck+2,top+2,'rail','rail-shade','stone-hi')
open(out,'w').write(svg(W,256,f'{name} · v2 地图同视角（顶面+南立面） · 桥轴东西向 · viewBox {W}x256 · 锚点 ({cx:.0f},{base}) 南立面水面线中心 · 桥面中线接岸点 ({e0},{deck-dp//2})/({e1},{deck-dp//2}) · 256 高 = 1.0 单位 · 光源左上',b.p))
