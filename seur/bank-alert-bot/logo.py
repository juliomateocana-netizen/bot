import urllib.request
from pathlib import Path
from config import ASSETS_DIR

def png_url(url: str, name: str = "caixa") -> Path | None:
    out = ASSETS_DIR / f"logo_{name}.png"
    if out.exists() and out.stat().st_size > 1000:
        return out
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=20) as r:
            data = r.read()
        if len(data) > 1000:
            out.write_bytes(data)
            return out
    except Exception:
        return None
    return None