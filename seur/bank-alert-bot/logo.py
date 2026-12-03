"""Logo en PNG, cacheado. Si la descarga falla o no es PNG, se dibuja uno."""
import urllib.request
from pathlib import Path
from config import ASSETS_DIR

PNG = b"\x89PNG\r\n\x1a\n"

def _valido(p: Path) -> bool:
    try:
        if not p.exists() or p.stat().st_size < 800:
            return False
        with open(p, "rb") as f:
            return f.read(8) == PNG
    except Exception:
        return False

def _dibujar(out: Path) -> Path | None:
    try:
        from PIL import Image, ImageDraw, ImageFont
    except Exception:
        return None
    ancho, alto = 660, 170
    img = Image.new("RGB", (ancho, alto), "white")
    d = ImageDraw.Draw(img)
    fuente = None
    for ruta in ("C:/Windows/Fonts/arialbd.ttf",
                 "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                 "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"):
        try:
            fuente = ImageFont.truetype(ruta, 96)
            break
        except Exception:
            continue
    if fuente is None:
        fuente = ImageFont.load_default()
    d.rectangle([0, 0, 26, alto], fill="#007EA9")
    d.text((54, alto // 2), "CaixaBank", font=fuente, fill="#007EA9", anchor="lm")
    img.save(out, "PNG")
    return out if _valido(out) else None

def png_url(url: str, name: str = "caixa") -> Path | None:
    out = ASSETS_DIR / f"logo_{name}.png"
    if _valido(out):
        return out
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=20) as r:
            data = r.read()
        if len(data) > 800 and data[:8] == PNG:
            out.write_bytes(data)
            return out
    except Exception:
        pass
    return _dibujar(out)