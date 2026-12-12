"""共用：class 可调色的 SVG 拼装。光源左上，不含接地投影。"""
def svg(w,h,comment,parts):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">\n'
            f'<!-- {comment} -->\n'+'\n'.join(parts)+'\n</svg>\n')
class B:
    def __init__(s,C): s.C=C; s.p=[]
    def P(s,cls,d,op=None): s.p.append(f'<path class="{cls}" fill="{s.C[cls]}"'+(f' opacity="{op}"' if op else '')+f' d="{d}"/>')
    def E(s,cls,cx,cy,rx,ry,op=None): s.p.append(f'<ellipse class="{cls}" fill="{s.C[cls]}" cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx:.1f}" ry="{ry:.1f}"'+(f' opacity="{op}"' if op else '')+'/>')
    def R(s,cls,x,y,w,h,rx=0): s.p.append(f'<rect class="{cls}" fill="{s.C[cls]}" x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}"/>')
