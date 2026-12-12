"""断桥残雪碑亭：方亭，灰瓦歇山顶起翘，内立石碑，正面朝南。python3 beiting.py <out>
viewBox 256x256；锚点 (128,248)=台基底面中心；scale_ref 1.1"""
import sys; from common import *
out=sys.argv[1]
b=B({'base-dark':'#8A8478','base-mid':'#B9B3A6','base-light':'#D8D2C4','pillar':'#9C3B2E','pillar-shade':'#7A2C22','beam':'#5D6B5E','roof-dark':'#3E4447','roof-mid':'#5A6266','roof-light':'#7D878B','roof-hi':'#A8B1B4','stele':'#CFC9BB','stele-shade':'#A7A194','text':'#3A3A36'})
# 台基
b.P('base-mid',"M48 248 L52 222 L204 222 L208 248 Z"); b.P('base-dark',"M160 248 L162 222 L204 222 L208 248 Z")
b.R('base-light',44,214,168,10,2)
for x in [92,112,132,152]: b.R('base-dark',x,236,14,1.5)
# 石碑
b.R('stele-shade',112,150,34,64,2); b.R('stele',110,148,32,66,2); b.R('stele-shade',106,206,44,8,1)
for y in [160,172,184,196]: b.R('text',122,y,8,6,1)
# 柱
for x,cls in [(64,'pillar'),(84,'pillar'),(168,'pillar-shade'),(186,'pillar-shade')]:
    b.R(cls,x,128,9,86,1)
b.R('beam',58,122,140,10,1); b.R('pillar',58,132,140,4)
# 歇山顶（正视）：下檐起翘 + 山花 + 正脊
b.P('roof-dark',"M22 120 C40 118 52 112 62 100 L194 100 C204 112 216 118 234 120 C220 130 200 132 128 132 C56 132 36 130 22 120 Z")
b.P('roof-mid',"M30 116 C46 112 58 104 68 88 L188 88 C198 104 210 112 226 116 C206 122 180 124 128 124 C76 124 50 122 30 116 Z")
b.P('roof-light',"M30 116 C46 112 58 104 68 88 L128 88 L128 124 C76 124 50 122 30 116 Z")
for x in range(40,220,10): b.R('roof-dark',x,104+abs(x-128)*-0.02,1.4,16)
b.P('roof-dark',"M86 88 L98 60 L158 60 L170 88 Z"); b.P('roof-mid',"M92 88 L102 64 L154 64 L164 88 Z"); b.P('roof-light',"M92 88 L102 64 L128 64 L128 88 Z")
b.R('roof-dark',94,56,68,7,3); b.R('roof-hi',96,56,30,2.5,1)
b.P('roof-dark',"M92 58 C88 54 86 48 86 44 L92 50 Z"); b.P('roof-dark',"M164 58 C168 54 170 48 170 44 L164 50 Z")
b.P('roof-hi',"M30 116 C46 112 58 104 68 88 L72 88 C62 104 50 113 36 117 Z")
open(out,'w').write(svg(256,256,'landmark_duanqiao_beiting · 断桥残雪碑亭 · scale_ref 1.1 · 锚点 (128,248) 台基底面中心 · 正面朝南 · 光源左上',b.p))
