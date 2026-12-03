import os, re
from pathlib import Path
from dotenv import load_dotenv

# El .env se busca JUNTO a este archivo, no en el directorio de trabajo.
# Asi da igual desde donde se lance el bot.
_AQUI = Path(__file__).resolve().parent
for _ruta in (_AQUI / ".env", _AQUI.parent / ".env"):
    if _ruta.exists():
        load_dotenv(_ruta, override=False)
load_dotenv(override=False)

def _env(nombre: str, defecto: str = "") -> str:
    """Valor limpio, o el defecto si la variable falta o esta vacia."""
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
    """Solo lo imprescindible. FROM_EMAIL cae a SMTP_USER."""
    return [k for k, v in (
        ("SMTP_HOST", SMTP_HOST), ("SMTP_USER", SMTP_USER),
        ("SMTP_PASS", SMTP_PASS)) if not v]

def transporte() -> str:
    return "API" if BREVO_KEY else "SMTP"

def diagnostico() -> str:
    def estado(v: str, oculto: bool = False) -> str:
        if not v:
            return "VACIO"
        if oculto:
            return "ok (" + v[:4] + "..." + str(len(v)) + ")"
        return "ok"
    return (
        f"cwd: {os.getcwd()}\n"
        f".env: {'si' if (_AQUI / '.env').exists() else 'NO'}\n"
        f"BOT_TOKEN: {estado(BOT_TOKEN, True)}\n"
        f"SMTP_HOST: {SMTP_HOST or 'VACIO'}\n"
        f"SMTP_USER: {estado(SMTP_USER)}\n"
        f"SMTP_PASS: {estado(SMTP_PASS, True)}\n"
        f"FROM_EMAIL: {estado(FROM_EMAIL)}\n"
        f"BREVO_API_KEY: {estado(BREVO_KEY, True)}\n"
        f"transporte: {transporte()}"
    )