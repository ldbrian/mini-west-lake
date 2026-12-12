"""参数化柳树 SVG 生成器。python3 willow.py <seed> <out.svg>
256x256 viewBox，锚点 (128,252)，光源左上，不含接地投影。颜色用 class，CSS 可覆盖。"""
import sys, random, math
seed=int(sys.argv[1]) if len(sys.argv)>1 else 1; out=sys.argv[2] if len(sys.argv)>2 else 'tree_willow_01.svg'
R=random.Random(seed)
C={'trunk':'#7E5638','trunk-shade':'#5F3F2A','leaf-dark':'#6F9A48','leaf-mid':'#93BF5E','leaf-light':'#B6D67C','leaf-hi':'#D6EAA4'}
def frond(x,y,L,w,bend):
    # 一条下垂柳条：顶部宽 w，向下收尖，末端略向外弯
    x2=x+bend; y2=y+L
    return (f"M{x-w/2:.1f} {y:.1f} C{x-w/2:.1f} {y+L*0.45:.1f} {x2-w*0.25+bend*0.3:.1f} {y+L*0.8:.1f} {x2:.1f} {y2:.1f} "
            f"C{x2+w*0.25+bend*0.3:.1f} {y+L*0.8:.1f} {x+w/2:.1f} {y+L*0.45:.1f} {x+w/2:.1f} {y:.1f} Z")
parts=[]
def P(cls,d,op=None):
    parts.append(f'<path class="{cls}" fill="{C[cls]}"'+(f' opacity="{op}"' if op else '')+f' d="{d}"/>')
# 树干：略斜
P('trunk',"M119 252 C122 228 117 204 121 176 C123 160 128 146 136 134 L145 138 C138 150 135 164 134 180 C132 206 139 230 138 252 Z")
P('trunk-shade',"M130 252 C130 230 127 206 129 180 C130 164 134 150 145 138 C138 150 135 164 134 180 C132 206 139 230 138 252 Z")
P('trunk',"M128 170 C116 160 104 150 96 138 L101 134 C110 146 120 154 131 162 Z")
cx,top=130,58
def crown_y(x):  # 冠顶弧线
    t=(x-cx)/92; return top+20+(t*t)*46
layers=[('leaf-dark',26,0.9,8,0),('leaf-mid',22,1.0,7,6),('leaf-light',12,1.0,6,12)]
for cls,n,op,w,yoff in layers:
    xs=sorted(R.uniform(cx-80,cx+80) for _ in range(n))
    for x in xs:
        if cls=='leaf-light' and x>cx+30: continue  # 亮条只在左侧（光源左上）
        y=crown_y(x)+yoff-14+R.uniform(-3,3)  # 起点藏进冠顶
        edge=abs(x-cx)/90
        L=R.uniform(90,150)*(1-0.35*edge)+(10 if cls=='leaf-dark' else 0)
        bend=(x-cx)*0.12+R.uniform(-4,4)
        P(cls,frond(x,y,L,w*R.uniform(0.8,1.3),bend),op)
# 冠顶：俯视角能看到的一层蓬松顶面
blobs=[(cx-50,top+30,26),(cx-18,top+12,30),(cx+20,top+12,30),(cx+54,top+30,26),(cx,top+30,34),(cx-74,top+52,20),(cx+76,top+54,20)]
for x,y,r in blobs:
    parts.append(f'<ellipse class="leaf-mid" fill="{C["leaf-mid"]}" cx="{x}" cy="{y}" rx="{r}" ry="{r*0.62:.1f}"/>')
for x,y,r in blobs:
    parts.append(f'<ellipse class="leaf-dark" fill="{C["leaf-dark"]}" cx="{x+r*0.18:.1f}" cy="{y+r*0.22:.1f}" rx="{r*0.8:.1f}" ry="{r*0.38:.1f}" opacity="0.55"/>')
for x,y,r in blobs[:3]:
    parts.append(f'<ellipse class="leaf-light" fill="{C["leaf-light"]}" cx="{x-r*0.25:.1f}" cy="{y-r*0.18:.1f}" rx="{r*0.55:.1f}" ry="{r*0.3:.1f}"/>')
parts.append(f'<ellipse class="leaf-hi" fill="{C["leaf-hi"]}" cx="{cx-40}" cy="{top+14}" rx="10" ry="4.5" transform="rotate(-18 {cx-40} {top+14})"/>')
svg=('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">\n'
     f'<!-- tree_willow · seed {seed} · 锚点 (128,252) 树干根部中心 · 光源左上 · 不含接地投影 · class 可调色 -->\n'+'\n'.join(parts)+'\n</svg>\n')
open(out,'w').write(svg)
