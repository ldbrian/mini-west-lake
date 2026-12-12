"""三潭印月石塔（单座）：球形塔身开五圆孔，葫芦顶，立于水中基座。python3 santan.py <out>
viewBox 256x256；锚点 (128,248)=水面线中心。夸张比例约 0.9 单位（实物约 2 米）。"""
import sys; from common import *
out=sys.argv[1]
b=B({'stone-dark':'#7F7B72','stone-mid':'#B3AEA2','stone-light':'#D3CEC1','stone-hi':'#EEEADF','hole':'#3B3A36','water-ring':'#CFE8EE'})
# 水中基座（露出水面一截）
b.E('water-ring',128,248,46,7,op="0.7")
b.P('stone-mid',"M104 248 L106 214 L150 214 L152 248 Z"); b.P('stone-dark',"M136 248 L138 214 L150 214 L152 248 Z")
b.R('stone-light',100,206,56,10,3)
# 颈
b.P('stone-mid',"M114 206 L118 190 L138 190 L142 206 Z")
# 球形塔身
b.E('stone-dark',131,150,48,44); b.E('stone-mid',127,146,45,41); b.E('stone-light',115,132,22,18); b.E('stone-hi',108,124,7,5)
for x,y,r in [(100,152,7),(127,156,8),(154,152,7)]:
    b.E('hole',x,y,r*0.9,r); b.E('stone-hi',x-1,y-r-1.5,r*0.7,1.6)
# 帽
b.P('stone-mid',"M88 110 C104 98 152 98 168 110 C152 116 104 116 88 110 Z"); b.P('stone-dark',"M128 116 C150 116 160 114 168 110 C160 118 140 120 128 118 Z")
b.P('stone-light',"M92 108 C108 100 128 99 128 99 L128 104 C112 104 100 106 92 108 Z")
# 葫芦顶
b.E('stone-mid',128,94,13,11); b.E('stone-light',124,90,5,4)
b.E('stone-mid',128,74,9,9); b.E('stone-light',125,71,3.5,3)
b.R('stone-dark',125.5,58,5,10,2)
open(out,'w').write(svg(256,256,'landmark_santan_tower · 三潭印月石塔单座 · 约 0.9 单位（夸张） · 锚点 (128,248) 水面线 · 光源左上',b.p))
