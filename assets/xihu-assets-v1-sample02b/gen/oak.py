"""参数化普通乔木 SVG 生成器（比例基准树）。python3 oak.py <seed> <out.svg>
256x256 viewBox，锚点 (128,252)，光源左上，不含接地投影。"""
import sys, random
seed=int(sys.argv[1]) if len(sys.argv)>1 else 1; out=sys.argv[2] if len(sys.argv)>2 else 'tree_oak_01.svg'
R=random.Random(seed)
C={'trunk':'#86573A','trunk-shade':'#66422C','leaf-dark':'#4E8645','leaf-mid':'#6CA455','leaf-light':'#8FC46B','leaf-hi':'#B9DD8C'}
p=[]
def E(cls,cx,cy,rx,ry,op=None): p.append(f'<ellipse class="{cls}" fill="{C[cls]}" cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx:.1f}" ry="{ry:.1f}"'+(f' opacity="{op}"' if op else '')+'/>')
def P(cls,d): p.append(f'<path class="{cls}" fill="{C[cls]}" d="{d}"/>')
P('trunk',"M119 252 C121 226 121 206 118 186 L138 186 C135 206 135 226 137 252 Z")
P('trunk-shade',"M129 252 C130 226 130 206 130 186 L138 186 C135 206 135 226 137 252 Z")
P('trunk',"M122 200 C112 192 106 184 101 174 L107 171 C112 180 118 187 126 193 Z")
P('trunk',"M133 196 C142 190 148 182 152 172 L158 175 C153 186 146 194 137 200 Z")
# 树冠：一圈团簇，先暗底，再主色，再左上亮面——团簇本身形成柔和体积
cx,cy=128,112
clusters=[]
for i in range(9):
    a=R.uniform(0,6.283); d=R.uniform(0,48)
    import math
    clusters.append((cx+math.cos(a)*d*1.25, cy+math.sin(a)*d*0.85, R.uniform(30,42)))
clusters += [(cx-58,cy+22,30),(cx+58,cy+24,30),(cx,cy-46,34),(cx-30,cy+40,30),(cx+30,cy+42,30)]
clusters.sort(key=lambda c:c[1])
for x,y,r in clusters: E('leaf-dark',x+3,y+6,r,r*0.92)
for x,y,r in clusters: E('leaf-mid',x-2,y-2,r*0.9,r*0.82)
for x,y,r in clusters:
    if x<cx+20 and y<cy+20: E('leaf-light',x-r*0.28,y-r*0.3,r*0.5,r*0.42)
for x,y,r in clusters:
    if x<cx-10 and y<cy-10: E('leaf-hi',x-r*0.35,y-r*0.4,r*0.18,r*0.14)
svg=('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">\n'
     f'<!-- tree_oak · seed {seed} · 比例基准 1.0 单位 · 锚点 (128,252) 树干根部中心 · 光源左上 · 不含接地投影 · class 可调色 -->\n'+'\n'.join(p)+'\n</svg>\n')
open(out,'w').write(svg)
