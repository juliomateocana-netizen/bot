import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

BOT_TOKEN   = os.getenv("BOT_TOKEN", "")
SMTP_HOST   = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT   = int(os.getenv("SMTP_PORT", "465"))
SMTP_USER   = os.getenv("SMTP_USER", "")
SMTP_PASS   = os.getenv("SMTP_PASS", "")
FROM_EMAIL  = os.getenv("FROM_EMAIL", SMTP_USER)
DELAY       = float(os.getenv("DELAY_SECONDS", "6"))
CIUDAD_HABITUAL = os.getenv("CIUDAD_HABITUAL", "Madrid, España")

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