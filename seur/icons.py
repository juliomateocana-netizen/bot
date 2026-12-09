from reportlab.graphics import renderPM
from reportlab.graphics.shapes import Drawing, Circle, Line, Rect, Polygon, Ellipse
from reportlab.lib.colors import HexColor
from config import ASSETS_DIR

S = 40
BLUE = HexColor("#007EA9")
BG = HexColor("#E4F1F7")

def _base():
    d = Drawing(S, S)
    d.add(Circle(S / 2, S / 2, S / 2, fillColor=BG, strokeColor=None))
    return d

def clock():
    d = _base()
    d.add(Circle(20, 20, 12, strokeColor=BLUE, fillColor=None, strokeWidth=2))
    d.add(Line(20, 20, 20, 27, strokeColor=BLUE, strokeWidth=2))
    d.add(Line(20, 20, 26, 20, strokeColor=BLUE, strokeWidth=2))
    return d

def pin():
    d = _base()
    d.add(Polygon([20, 7, 29, 19, 20, 32, 11, 19], fillColor=BLUE, strokeColor=None))
    d.add(Circle(20, 20, 4, fillColor=BG, strokeColor=None))
    return d

def device():
    d = _base()
    d.add(Rect(13, 8, 14, 24, strokeColor=BLUE, fillColor=None, strokeWidth=2))
    d.add(Line(17, 12, 23, 12, strokeColor=BLUE, strokeWidth=2))
    d.add(Line(18, 28, 22, 28, strokeColor=BLUE, strokeWidth=2))
    return d

def ip():
    d = _base()
    d.add(Circle(20, 20, 12, strokeColor=BLUE, fillColor=None, strokeWidth=2))
    d.add(Line(20, 8, 20, 32, strokeColor=BLUE, strokeWidth=2))
    d.add(Ellipse(12, 8, 28, 32, strokeColor=BLUE, fillColor=None, strokeWidth=2))
    return d

def history():
    d = _base()
    d.add(Line(10, 20, 30, 20, strokeColor=BLUE, strokeWidth=2))
    d.add(Polygon([9, 20, 16, 15, 16, 25], fillColor=BLUE, strokeColor=None))
    d.add(Line(30, 20, 30, 27, strokeColor=BLUE, strokeWidth=2))
    return d

def doc():
    d = _base()
    d.add(Rect(13, 8, 14, 24, strokeColor=BLUE, fillColor=None, strokeWidth=2))
    d.add(Line(16, 26, 24, 26, strokeColor=BLUE, strokeWidth=2))
    d.add(Line(16, 21, 24, 21, strokeColor=BLUE, strokeWidth=2))
    d.add(Line(16, 16, 21, 16, strokeColor=BLUE, strokeWidth=2))
    return d

ICONS = {"clock": clock, "pin": pin, "device": device, "ip": ip, "history": history, "doc": doc}

def build_all() -> dict:
    out = {}
    for name, fn in ICONS.items():
        p = ASSETS_DIR / f"ic_{name}.png"
        try:
            renderPM.drawToFile(fn(), str(p), fmt="PNG", dpi=300)
            out[name] = p
        except Exception:
            pass
    return out