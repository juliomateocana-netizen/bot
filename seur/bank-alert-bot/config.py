import json, os, re
from pathlib import Path
from dotenv import load_dotenv

# El .env se busca JUNTO a este archivo, no en el directorio de trabajo.
_AQUI = Path(__file__).resolve().parent
for _ruta in (_AQUI / ".env", _AQUI.parent / ".env"):
    if _ruta.exists():
        load_dotenv(_ruta, override=False)
load_dotenv(override=False)

def _env(nombre: str, defecto: str = "") -> str:
    v = (os.getenv(nombre) or "").strip()
    return v or defecto

BOT_TOKEN   = _env("BOT_TOKEN")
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
FLUJO_FILE = DATA_DIR / "flujo.json"
AJUSTES_FILE = DATA_DIR / "ajustes.json"

BANK_KEY = "caixabank"

LOGO_URL = "https://commons.wikimedia.org/wiki/Special:FilePath/Logo_CaixaBank.svg?width=400"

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

# ---------------------------------------------------------------- ajustes en disco
# Lo que se configure con /setup manda sobre las variables de entorno.
def _ajustes() -> dict:
    try:
        return json.loads(AJUSTES_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}

_A: dict = _ajustes()

def _val(clave: str, env_name: str, defecto: str = "") -> str:
    return (str(_A.get(clave) or "").strip()) or _env(env_name, defecto)

SMTP_HOST   = _val("smtp_host", "SMTP_HOST", "smtp.gmail.com")
SMTP_PORT   = int(_val("smtp_port", "SMTP_PORT", "465") or 465)
SMTP_USER   = _val("smtp_user", "SMTP_USER")
SMTP_PASS   = re.sub(r"\s", "", _val("smtp_pass", "SMTP_PASS"))
FROM_EMAIL  = _val("from_email", "FROM_EMAIL", SMTP_USER)
BREVO_KEY   = _val("brevo_key", "BREVO_API_KEY")

def guardar_ajustes(datos: dict) -> None:
    actual = _ajustes()
    actual.update({k: v for k, v in datos.items() if v is not None})
    AJUSTES_FILE.write_text(json.dumps(actual, ensure_ascii=False, indent=2), encoding="utf-8")
    recargar()

def recargar() -> None:
    global _A, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, FROM_EMAIL, BREVO_KEY
    _A = _ajustes()
    SMTP_HOST  = _val("smtp_host", "SMTP_HOST", "smtp.gmail.com")
    SMTP_PORT  = int(_val("smtp_port", "SMTP_PORT", "465") or 465)
    SMTP_USER  = _val("smtp_user", "SMTP_USER")
    SMTP_PASS  = re.sub(r"\s", "", _val("smtp_pass", "SMTP_PASS"))
    FROM_EMAIL = _val("from_email", "FROM_EMAIL", SMTP_USER)
    BREVO_KEY  = _val("brevo_key", "BREVO_API_KEY")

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
        ("SMTP_PASS", SMTP_PASS)) if not v]

def transporte() -> str:
    return "API" if BREVO_KEY else "SMTP"

def configurado() -> bool:
    return bool(BREVO_KEY) or not faltan_smtp()

def diagnostico() -> str:
    def estado(v: str, oculto: bool = False) -> str:
        if not v:
            return "VACIO"
        return "ok (" + v[:4] + "..." + str(len(v)) + ")" if oculto else "ok"
    return (
        f"origen ajustes: {'si' if _A else 'no'}\n"
        f"BOT_TOKEN: {estado(BOT_TOKEN, True)}\n"
        f"SMTP_HOST: {SMTP_HOST or 'VACIO'}\n"
        f"SMTP_USER: {estado(SMTP_USER)}\n"
        f"SMTP_PASS: {estado(SMTP_PASS, True)}\n"
        f"FROM_EMAIL: {estado(FROM_EMAIL)}\n"
        f"BREVO_API_KEY: {estado(BREVO_KEY, True)}\n"
        f"transporte: {transporte()}"
    )