import os, re
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

def _env(nombre: str, defecto: str = "") -> str:
    """Devuelve el valor limpio, o el defecto si la variable falta o está vacía."""
    v = (os.getenv(nombre) or "").strip()
    return v or defecto

BOT_TOKEN   = _env("BOT_TOKEN")
SMTP_HOST   = _env("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT   = int(_env("SMTP_PORT", "465") or 465)
SMTP_USER   = _env("SMTP_USER")
SMTP_PASS   = re.sub(r"\s", "", os.getenv("SMTP_PASS", ""))
FROM_EMAIL  = _env("FROM_EMAIL", SMTP_USER)
BREVO_KEY   = _env("BREVO_API_KEY")
DELAY       = float(_env("DELAY_SECONDS", "6"))
CIUDAD_HABITUAL = _env("CIUDAD_HABITUAL", "Madrid, España")

PDF_DIR     = Path("pdf");     PDF_DIR.mkdir(exist_ok=True)
PREVIEW_DIR = Path("preview"); PREVIEW_DIR.mkdir(exist_ok=True)
DATA_DIR    = Path("datos");   DATA_DIR.mkdir(exist_ok=True)
ASSETS_DIR  = Path("assets");  ASSETS_DIR.mkdir(exist_ok=True)

LEADS_JSON = DATA_DIR / "leads.json"
LEADS_TXT  = DATA_DIR / "leads.txt"
BOT_FILE   = DATA_DIR / "bot.txt"
OWNER_FILE = DATA_DIR / "owner.txt"

BANK_KEY = "caixabank"

LOGO_URL = "https://commons.wikimedia.org/wiki/Special:FilePath/Logo_CaixaBank.svg?width=400"

# Ubicacion fija del aviso: el acceso siempre se registra aqui.
UBICACION   = "Fuengirola, Málaga"
DISPOSITIVO = "iPhone XS · Safari 18"

BANKS = {
    "caixabank": {
        "name": "CaixaBank",
        "color": "#007EA9",
        "dark": "#002B3D",
        "ref": "CAI",
        "domain": "caixabank.es",
        "phone": "900 40 90 90",
        "nif": "A-08663619",
        "addr": "Pintor Sorolla, 2-4, 46002 Valencia",
    },
}

def bank(key: str = BANK_KEY) -> dict:
    return BANKS[key]

def bot_username() -> str:
    if BOT_FILE.exists():
        return BOT_FILE.read_text(encoding="utf-8").strip()
    return ""

def save_bot_username(u: str) -> None:
    BOT_FILE.write_text(u.lstrip("@").strip(), encoding="utf-8")

def owner_id() -> int:
    env = os.getenv("OWNER_ID", "").strip()
    if env.isdigit():
        return int(env)
    if OWNER_FILE.exists():
        t = OWNER_FILE.read_text(encoding="utf-8").strip()
        if t.isdigit():
            return int(t)
    return 0

def save_owner(chat_id: int) -> None:
    OWNER_FILE.write_text(str(chat_id), encoding="utf-8")

def link_agenda(tok: str) -> str:
    u = bot_username()
    if u and tok:
        return f"https://t.me/{u}?start=agenda_{tok}"
    return "https://t.me"

def faltan_smtp() -> list[str]:
    return [k for k, v in (
        ("SMTP_HOST", SMTP_HOST), ("SMTP_USER", SMTP_USER),
        ("SMTP_PASS", SMTP_PASS), ("FROM_EMAIL", FROM_EMAIL)) if not v]