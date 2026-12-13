"""单孔石拱桥 v5：bridge3d 的「拱高可调」版——拱顶高度与桥面剖面解耦。

bridge3d 的拱顶高度写死成 ry = hd + rise*0.9 - 14：桥面一压平（rise=0）拱就只剩
4 px，路面桥读不出拱洞。v5 把拱顶高度提成显式参数 archH，其余几何、投影、绘制顺序
与 bridge3d 完全一致，所以同一个方位角下两版素材可以混用。

投影（与 V0.1 一致）：屏幕 x = 东，屏幕 y = -北 - z*K（高度向屏幕上方，K 默认 0.8）。
python3 bridge5.py <out> <name> <bearing_deg> [L=360] [Wd=56] [rise=40] [hd=18] [ar=96] [archH=auto] [K=0.8]

  L      桥全长（源图 px，沿桥轴）
  Wd     桥面宽（源图 px）——路面桥要盖住路缘 + 堤肩，取真实路宽
  rise   桥面中段拱起（源图 px）；两端恒为 hd
  hd     桥面离水面的高度（源图 px）——ends 就取在这个高度上，
         渲染器把 ends 对到世界端点，所以桥面两端正好落在路面/岸面上
  ar     拱洞半跨（源图 px）
  archH  拱顶离水面的高度（源图 px），缺省沿用 bridge3d 的 hd + rise*0.9 - 14

单位为源图 px；输出 viewBox 自适应；锚点 = 桥中心在水面(z=0)的投影；
ends = 桥面中线两端(z=hd)投影。"""
import sys, math, json
from common import *

a = sys.argv
out, name = a[1], a[2]
brg = float(a[3])
_defaults = ['360', '56', '40', '18', '96', '', '0.8']
_vals = (a[4:] + _defaults[len(a[4:]):])[:7]
L, Wd, rise, hd, ar = [float(_vals[i]) for i in range(5)]
archH = float(_vals[5]) if _vals[5] != '' else hd + rise * 0.9 - 14
K = float(_vals[6])

th = math.radians(brg)
ux, uy = math.sin(th), math.cos(th)      # 桥轴单位向量（东, 北）
vx, vy = math.cos(th), -math.sin(th)     # 横向（轴右侧）


def H(u):   # 桥面高度剖面
    t = max(0, 1 - (u / (L / 2)) ** 2)
    return hd + rise * t ** 0.9


def Z_arch(u):
    return archH * math.sqrt(max(0, 1 - (u / ar) ** 2)) if abs(u) < ar else 0


def P(u, v, z):
    e = u * ux + v * vx
    n = u * uy + v * vy
    return (e, -n - z * K)


C = {'stone-dark': '#857F74', 'stone-mid': '#B5AFA2', 'stone-light': '#D4CEC0',
     'stone-hi': '#EEEAE0', 'deck': '#CFC8B8', 'deck-shade': '#C6BFAE',
     'rail': '#A29C8F', 'rail-shade': '#7C7669', 'water-shade': '#3F7F8F'}
polys = []


def poly(cls, pts, op=None):
    polys.append((cls, pts, op))


N = 40
us = [-L / 2 + L * i / N for i in range(N + 1)]
# 哪一侧立面朝向镜头：法向北分量为负（朝南）的一侧
near = 1 if vy < 0 else -1
far = -near
if abs(vy) < 1e-6:
    near, far = 1, -1


def facade(side, cls, dark):
    v = side * Wd / 2
    top = [P(u, v, H(u)) for u in us]
    bot = []
    for u in reversed(us):
        z = Z_arch(u)
        bot.append(P(u, v, z))
    poly(cls, top + bot)
    # 拱洞内壁（暗）+ 拱下水影 + 拱券石
    au = [-ar + 2 * ar * i / 30 for i in range(31)]
    poly(dark, [P(u, v, Z_arch(u)) for u in au] + [P(u, v, 0) for u in reversed(au)], "0.9")
    poly('water-shade', [P(u, v, max(0, Z_arch(u) - 12)) for u in au] + [P(u, v, 0) for u in reversed(au)], "0.75")
    ring_o = [P(u, v, Z_arch(u)) for u in au]
    ring_i = [P(u * 0.86, v, max(0, Z_arch(u * 0.86) - 12)) for u in reversed(au)]
    poly('stone-dark', ring_o + ring_i)


def rail(side, band, post, hi):
    v = side * Wd / 2
    poly(band, [P(u, v, H(u) + 12) for u in us] + [P(u, v, H(u)) for u in reversed(us)])
    poly(hi, [P(u, v, H(u) + 12) for u in us] + [P(u, v, H(u) + 9) for u in reversed(us)])
    for i in range(0, N + 1, 4):
        u = us[i]
        x, y = P(u, v, H(u) + 16)
        polys.append(('rect', (post, x - 3.5, y, 7, 14)))


# 绘制顺序：远侧立面 → 远侧栏板 → 桥面 → 近侧立面 → 近侧栏板
facade(far, 'stone-dark', 'stone-dark')
rail(far, 'rail-shade', 'rail-shade', 'rail')
for i in range(N):
    u0, u1 = us[i], us[i + 1]
    poly('deck' if i % 2 else 'deck-shade',
         [P(u0, -Wd / 2, H(u0)), P(u1, -Wd / 2, H(u1)), P(u1, Wd / 2, H(u1)), P(u0, Wd / 2, H(u0))])
facade(near, 'stone-mid', 'stone-dark')
poly('stone-light', [P(u, near * Wd / 2, H(u)) for u in us] + [P(u, near * Wd / 2, H(u) - 6) for u in reversed(us)])
rail(near, 'rail', 'rail-shade', 'stone-hi')

# 包围盒
xs = []
ys = []
for p in polys:
    if p[0] == 'rect':
        _, (c, x, y, w, h) = p
        xs += [x, x + w]
        ys += [y, y + h]
    else:
        xs += [q[0] for q in p[1]]
        ys += [q[1] for q in p[1]]
pad = 8
ox = -min(xs) + pad
oy = -min(ys) + pad
W = math.ceil(max(xs) - min(xs) + 2 * pad)
Ht = math.ceil(max(ys) - min(ys) + 2 * pad)
b = B(C)
for p in polys:
    if p[0] == 'rect':
        _, (c, x, y, w, h) = p
        b.R(c, x + ox, y + oy, w, h, 2)
    else:
        cls, pts, op = p
        b.P(cls, "M" + " L".join(f"{x + ox:.1f} {y + oy:.1f}" for x, y in pts) + " Z", op)

anc = P(0, 0, 0)
e0 = P(-L / 2, 0, hd)
e1 = P(L / 2, 0, hd)
meta = {
    'viewBox': [W, Ht],
    'anchor': [round(anc[0] + ox, 1), round(anc[1] + oy, 1)],
    'ends': [[round(e0[0] + ox, 1), round(e0[1] + oy, 1)], [round(e1[0] + ox, 1), round(e1[1] + oy, 1)]],
    'bearing': brg, 'K': K,
    'end_width_px': Wd, 'deck_height_px': hd, 'rise_px': rise, 'arch_px': round(archH, 1),
}
open(out, 'w').write(svg(
    W, Ht,
    f'{name} · v5 按方位角 {brg:.2f}° 生成 · 投影 x=东 y=-北-z*{K} · 锚点 {meta["anchor"]} 桥心水面 · '
    f'两端 {meta["ends"]} 桥面中线(z=hd={hd:g}) · 桥面宽 {Wd:g} 拱高 {archH:g} · 光源左上',
    b.p))
print(json.dumps(meta))
