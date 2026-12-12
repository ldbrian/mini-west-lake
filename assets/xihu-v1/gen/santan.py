"""三潭印月石塔（单座）v2：按实景轮廓——水中宽座、扁球塔身（赤道一圈圆孔）、
托盘、短鼓座、宽伞盖、葫芦顶。python3 santan.py <out>
viewBox 256x256；锚点 (128,248)=水面线中心。scale_ref 1.4（独立水中地标，夸张放大）。"""
import sys; from common import *
out=sys.argv[1]
b=B({'stone-dark':'#5C584F','stone-mid':'#8C877B','stone-light':'#B3AD9F','stone-hi':'#D8D3C6','hole':'#2E2C28','hole-rim':'#C9C3B5','moss':'#7E9160','water-ring':'#D4ECF1'})
cx=128
def disc(y,w,t,up=0):
    # 扁圆盘：上表面亮、侧面中间调、右半暗
    b.P('stone-mid',f"M{cx-w:.1f} {y:.1f} C{cx-w:.1f} {y+t:.1f} {cx+w:.1f} {y+t:.1f} {cx+w:.1f} {y:.1f} L{cx+w:.1f} {y-2:.1f} L{cx-w:.1f} {y-2:.1f} Z")
    b.P('stone-dark',f"M{cx+w*0.2:.1f} {y+t*0.72:.1f} C{cx+w*0.7:.1f} {y+t*0.6:.1f} {cx+w:.1f} {y+t*0.3:.1f} {cx+w:.1f} {y:.1f} L{cx+w:.1f} {y-2:.1f} L{cx+w*0.2:.1f} {y-2:.1f} Z")
    b.E('stone-light',cx,y-2,w,t*0.45+up)
    b.E('stone-hi',cx-w*0.45,y-2-t*0.1,w*0.32,t*0.16+0.6)
def col(y1,y2,w):
    b.R('stone-mid',cx-w,y1,w*2,y2-y1); b.R('stone-dark',cx+w*0.25,y1,w*0.75,y2-y1); b.R('stone-light',cx-w*0.8,y1,w*0.35,y2-y1)
# 水圈
b.E('water-ring',cx,248,70,9,op="0.75")
# 水中座：短鼓 + 宽莲座
b.P('stone-mid',f"M{cx-46} 248 L{cx-42} 230 L{cx+42} 230 L{cx+46} 248 Z")
b.P('stone-dark',f"M{cx+14} 248 L{cx+14} 230 L{cx+42} 230 L{cx+46} 248 Z")
b.E('moss',cx-26,244,14,3,op="0.8")
disc(230,58,12,1)
col(212,226,24)
disc(214,34,7)
# 扁球塔身
b.E('stone-dark',cx+4,176,52,42); b.E('stone-mid',cx-1,173,49,39)
b.E('stone-light',cx-20,158,24,17); b.E('stone-hi',cx-28,151,9,6)
b.P('stone-dark',f"M{cx-50} 178 C{cx-30} 186 {cx+30} 186 {cx+51} 178 L{cx+51} 182 C{cx+30} 190 {cx-30} 190 {cx-50} 182 Z",op="0.55")
for x,rx,ry in [(cx-33,5.5,10),(cx,11,12),(cx+33,5.5,10)]:
    b.E('hole-rim',x-1,173,rx+2.5,ry+2.5); b.E('hole',x,174,rx,ry)
b.E('moss',cx+14,207,16,3,op="0.6")
# 托盘 + 短鼓 + 宽伞盖
disc(136,40,7)
col(114,132,20)
disc(112,46,10,1)
# 葫芦顶
col(96,104,10)
b.E('stone-dark',cx+2,84,19,15); b.E('stone-mid',cx,83,17,14); b.E('stone-light',cx-7,78,6,5)
b.R('stone-mid',cx-6,62,12,8,2)
b.E('stone-dark',cx+1.5,56,12,10); b.E('stone-mid',cx,55,11,9); b.E('stone-light',cx-4,52,4,3)
b.P('stone-mid',f"M{cx-4} 47 L{cx} 28 L{cx+4} 47 Z"); b.P('stone-dark',f"M{cx} 28 L{cx+4} 47 L{cx+1} 47 Z")
open(out,'w').write(svg(256,256,'landmark_santan_tower · v2 · 三潭印月石塔单座 · scale_ref 1.4（夸张） · 锚点 (128,248) 水面线 · 光源左上',b.p))
