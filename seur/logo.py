"""Logo por banco en PNG, cacheado por URL. Si la descarga falla, se dibuja uno."""
import hashlib
import urllib.request
from pathlib import Path
from config import ASSETS_DIR, BANKS, BANK_KEY

PNG = b"\x89PNG\r\n\x1a\n"

def _valido(p: Path) -> bool:
    try:
        if not p.exists() or p.stat().st_size < 800:
            return False
        with open(p, "rb") as f:
            return f.read(8) == PNG
    except Exception:
        return False

def _dibujar(out: Path, texto: str, color: str) -> Path | None:
    try:
        from PIL import Image, ImageDraw, ImageFont
    except Exception:
        return None
    ancho, alto = 660, 170
    img = Image.new("RGBA", (ancho, alto), (255, 255, 255, 0))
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
    d.rectangle([0, 0, 26, alto], fill=color)
    d.text((54, alto // 2), texto, font=fuente, fill=color, anchor="lm")
    img.save(out, "PNG")
    return out if _valido(out) else None

def png_url(bank_key: str = BANK_KEY) -> Path | None:
    b = BANKS.get(bank_key) or BANKS[BANK_KEY]
    # El nombre incluye un hash de la URL: si cambias el logo en config.py,
    # el archivo cacheado cambia y no se sirve el viejo.
    marca = hashlib.sha1(b["logo"].encode("utf-8")).hexdigest()[:10]
    out = ASSETS_DIR / f"logo_{bank_key}_{marca}.png"
    if _valido(out):
        return out
    try:
        req = urllib.request.Request(b["logo"], headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=25) as r:
            data = r.read()
        if len(data) > 800 and data[:8] == PNG:
            out.write_bytes(data)
            return out
    except Exception:
        pass
    return _dibujar(ASSETS_DIR / f"logo_{bank_key}_fallback.png", b["logo_txt"], b["color"])