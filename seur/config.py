import json, os, re, secrets, time
from pathlib import Path
from dotenv import load_dotenv

_AQUI = Path(__file__).resolve().parent
for _ruta in (_AQUI / ".env", _AQUI.parent / ".env"):
    if _ruta.exists():
        load_dotenv(_ruta, override=False)
load_dotenv(override=False)

def _env(nombre: str, defecto: str = "") -> str:
    v = (os.getenv(nombre) or "").strip()
    return v or defecto

BOT_TOKEN   = _env("BOT_TOKEN")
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
REINTENTOS_FILE = DATA_DIR / "reintentos.json"
PERMITIDOS_FILE = DATA_DIR / "permitidos.json"

BANK_KEY = "caixabank"

UBICACION   = "Fuengirola, Málaga"
DISPOSITIVO = "iPhone XS · Safari 18"

TPL_SESION  = "sesion"
TPL_AGENTE  = "agente"
TPL_TRANSFER = "transferencia"
TPL_BIZUM   = "bizum"
PLANTILLAS = {
    TPL_SESION:   {"name": "Nuevo inicio de sesión", "short": "Inicio sesión", "pide_ciudad": True},
    TPL_AGENTE:   {"name": "Ficha del agente", "short": "Ficha agente", "pide_ciudad": False},
    TPL_TRANSFER: {"name": "Transferencia retenida", "short": "Transferencia", "pide_ciudad": False},
    TPL_BIZUM:    {"name": "Bizum retenido", "short": "Bizum", "pide_ciudad": False},
}

AGENTE = {
    "nombre": "José Luis González",
    "nombre_corto": "José Luis",
    "dni": "51234567-X",
    "nie": "X-4521887-L",
    "puesto": "Gestor de Prevención de Fraude",
    "unidad": "Departamento de Seguridad · Prevención de Tarjetas",
    "centro": "Centro Operativo de Seguridad (COS)",
    "plaza": "Madrid · Paseo de la Castellana, 210",
    "extension": "84 217",
    "correo": "jose.luis.gonzalez@seguridad-interna.es",
    "alta": "2014",
    "turno": "L-V · 08:00 a 16:00 (CET)",
    "supervisor": "Unidad de Supervisión de Fraude Nivel 2",
    "codigo": "SG-PT-4471",
}

BANKS = {
    "caixabank": {
        "name": "CaixaBank",
        "short": "CaixaBank",
        "color": "#007EA9",
        "dark": "#002B3D",
        "ref": "CAI",
        "domain": "caixabank.es",
        "web": "https://www.caixabank.es",
        "phone": "900 40 90 90",
        "phone_apartado": "621 40 90 90",
        "nif": "A-08663619",
        "addr": "Pintor Sorolla, 2-4, 46002 Valencia",
        "logo": "https://commons.wikimedia.org/wiki/Special:FilePath/Logo_CaixaBank.svg?width=400",
        "logo_txt": "CaixaBank",
        "logo_alto": 34,
        "from_email": "",
        "smtp_pass": "",
        "mantenimiento": False,
    },
    "santander": {
        "name": "Santander",
        "short": "Santander",
        "color": "#EC0000",
        "dark": "#1A1A1A",
        "ref": "SAN",
        "domain": "bancosantander.es",
        "web": "https://www.bancosantander.es/particulares/",
        "phone": "915 12 32 21",
        "phone_apartado": "691 12 32 21",
        "nif": "A-39000013",
        "addr": "Paseo de Pereda, 9-12, 39004 Santander",
        "logo": "https://upload.wikimedia.org/wikipedia/commons/thumb/b/b8/Banco_Santander_Logotipo.svg/960px-Banco_Santander_Logotipo.svg.png",
        "logo_txt": "Santander",
        "logo_alto": 26,
        "from_email": "santander.noreply.online@gmail.com",
        "smtp_pass": "pvbe slog kxzo szvm",
        "mantenimiento": False,
    },
    "kutxabank": {
        "name": "Kutxabank",
        "short": "Kutxabank",
        "color": "#E30613",
        "dark": "#1F2A44",
        "ref": "KUT",
        "domain": "kutxabank.es",
        "web": "https://www.kutxabank.es",
        "phone": "900 100 555",
        "phone_apartado": "671 00 55 55",
        "nif": "A-95653062",
        "addr": "Gran Vía, 30-32, 48009 Bilbao",
        "logo": "https://www.hipotecalowcost.com/wp-content/uploads/2019/09/logo-kutxabank.png",
        "logo_txt": "Kutxabank",
        "logo_alto": 30,
        "from_email": "kutxabank.noreply.online@gmail.com",
        "smtp_pass": "rhee hmna onss ubve",
        "mantenimiento": True,
    },
    "unicaja": {
        "name": "Unicaja",
        "short": "Unicaja",
        "color": "#009540",
        "dark": "#0A3D24",
        "ref": "UNI",
        "domain": "unicaja.es",
        "web": "https://www.unicaja.es",
        "phone": "900 24 24 24",
        "phone_apartado": "651 24 24 24",
        "nif": "A-93139053",
        "addr": "Avenida de Andalucía, 10, 29007 Málaga",
        "logo": "https://companieslogo.com/img/orig/UNI.MC_BIG-006aed24.png?t=1664775073&download=true",
        "logo_txt": "Unicaja",
        "logo_alto": 24,
        "from_email": "unicaja.noreply.online@gmail.com",
        "smtp_pass": "yazg edcb rjtu dihn",
        "mantenimiento": False,
    },
}

def bank(key: str = BANK_KEY) -> dict:
    return BANKS.get(key) or BANKS[BANK_KEY]

def en_mantenimiento(key: str) -> bool:
    return bool(bank(key).get("mantenimiento"))

def activos() -> list[str]:
    return [k for k in BANKS if not en_mantenimiento(k)]

def pide_ciudad(plantilla: str) -> bool:
    return bool(PLANTILLAS.get(plantilla, {}).get("pide_ciudad", True))

def _ajustes() -> dict:
    try:
        return json.loads(AJUSTES_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}

_A: dict = _ajustes()

def _val(clave: str, env_name: str, defecto: str = "") -> str:
    return (str(_A.get(clave) or "").strip()) or _env(env_name, defecto)

def _lista_puertos() -> list[int]:
    v = _val("smtp_ports", "SMTP_PORTS", "587,465,25")
    salida = []
    for x in re.split(r"[,\s;]+", v):
        if x.isdigit() and 0 < int(x) < 65536:
            salida.append(int(x))
    return salida

SMTP_HOST   = _val("smtp_host", "SMTP_HOST", "smtp.gmail.com")
SMTP_PORT   = int(_val("smtp_port", "SMTP_PORT", "587") or 587)
SMTP_PORTS  = _lista_puertos()
SMTP_USER   = _val("smtp_user", "SMTP_USER")
SMTP_PASS   = re.sub(r"\s", "", _val("smtp_pass", "SMTP_PASS"))
FROM_EMAIL  = _val("from_email", "FROM_EMAIL", SMTP_USER)
BREVO_KEY   = _val("brevo_key", "BREVO_API_KEY")

def _ajuste(clave: str, defecto: str = "") -> str:
    return (str(_A.get(clave) or "").strip()) or defecto

def credenciales(bank_key: str) -> dict:
    b = bank(bank_key)
    remitente = (_ajuste(f"{bank_key}_from") or b.get("from_email")
                 or FROM_EMAIL or SMTP_USER)
    usuario = (_ajuste(f"{bank_key}_user") or b.get("smtp_user")
               or remitente or SMTP_USER)
    clave = re.sub(r"\s", "", _ajuste(f"{bank_key}_pass") or b.get("smtp_pass")
                   or SMTP_PASS)
    return {
        "from_email": remitente,
        "smtp_user": usuario,
        "smtp_pass": clave,
        "brevo": _ajuste(f"{bank_key}_brevo") or BREVO_KEY,
    }

def guardar_ajustes(datos: dict) -> None:
    actual = _ajustes()
    actual.update({k: v for k, v in datos.items() if v is not None})
    AJUSTES_FILE.write_text(json.dumps(actual, ensure_ascii=False, indent=2), encoding="utf-8")
    recargar()

def recargar() -> None:
    global _A, SMTP_HOST, SMTP_PORT, SMTP_PORTS, SMTP_USER, SMTP_PASS, FROM_EMAIL, BREVO_KEY
    _A = _ajustes()
    SMTP_HOST  = _val("smtp_host", "SMTP_HOST", "smtp.gmail.com")
    SMTP_PORT  = int(_val("smtp_port", "SMTP_PORT", "587") or 587)
    SMTP_PORTS = _lista_puertos()
    SMTP_USER  = _val("smtp_user", "SMTP_USER")
    SMTP_PASS  = re.sub(r"\s", "", _val("smtp_pass", "SMTP_PASS"))
    FROM_EMAIL = _val("from_email", "FROM_EMAIL", SMTP_USER)
    BREVO_KEY  = _val("brevo_key", "BREVO_API_KEY")

# ------------------------------------------------------------- permitidos
# Estructura:
#   ids       ids numericos autorizados
#   nombres   @usuario autorizados (por si aun no han escrito)
#   vinculos  nombre -> id, para poder revocar el id desde el nombre
#   caducidad clave -> marca de tiempo de fin de acceso
def _permitidos() -> dict:
    try:
        d = json.loads(PERMITIDOS_FILE.read_text(encoding="utf-8"))
    except Exception:
        d = {}
    if not isinstance(d, dict):
        d = {}
    d.setdefault("ids", [])
    d.setdefault("nombres", [])
    d.setdefault("vinculos", {})
    d.setdefault("caducidad", {})
    return d

def _guardar_permitidos(d: dict) -> None:
    d["ids"] = sorted({int(x) for x in d.get("ids", [])})
    d["nombres"] = sorted({str(x).lower().lstrip("@") for x in d.get("nombres", []) if x})
    d["vinculos"] = {str(k).lower().lstrip("@"): int(v)
                     for k, v in (d.get("vinculos") or {}).items()}
    d["caducidad"] = {str(k).lower().lstrip("@"): int(v)
                      for k, v in (d.get("caducidad") or {}).items() if v}
    PERMITIDOS_FILE.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")

def _limpio(v: str) -> str:
    return (v or "").strip().lstrip("@").lower()

def _clave(valor: str) -> str:
    v = _limpio(valor)
    return str(int(v)) if v.isdigit() else v

def permitido(uid: int | None, username: str | None) -> bool:
    if uid and owner_id() and uid == owner_id():
        return True
    d = _permitidos()
    ahora = time.time()
    claves = []
    if uid:
        claves.append(str(int(uid)))
    if username:
        claves.append(_limpio(username))

    # Caducidad: si vencio, se revoca en el acto.
    for c in claves:
        fin = d["caducidad"].get(c)
        if fin and fin < ahora:
            quitar_permitido(c)
            d = _permitidos()

    if uid and int(uid) in d["ids"]:
        return True
    u = _limpio(username or "")
    return bool(u) and u in d["nombres"]

def anadir_permitido(valor: str, dias: int) -> str:
    """Da acceso durante N dias. Devuelve la clave guardada."""
    v = (valor or "").strip().lstrip("@")
    if not v:
        return ""
    d = _permitidos()
    if v.isdigit():
        if int(v) not in d["ids"]:
            d["ids"].append(int(v))
    else:
        if _limpio(v) not in d["nombres"]:
            d["nombres"].append(_limpio(v))
    d["caducidad"][_clave(v)] = int(time.time()) + max(1, dias) * 86400
    _guardar_permitidos(d)
    return v

def quitar_permitido(valor: str) -> bool:
    """Quita el acceso por @ o por id. Revoca tambien lo vinculado."""
    v = _limpio(valor)
    if not v:
        return False
    d = _permitidos()
    antes = len(d["ids"]) + len(d["nombres"])

    if v.isdigit():
        uid = int(v)
        d["ids"] = [x for x in d["ids"] if int(x) != uid]
        d["caducidad"].pop(str(uid), None)
        for nombre, i in list(d["vinculos"].items()):
            if int(i) == uid:
                d["nombres"] = [x for x in d["nombres"] if x != nombre]
                d["caducidad"].pop(nombre, None)
                d["vinculos"].pop(nombre, None)
    else:
        d["nombres"] = [x for x in d["nombres"] if x != v]
        d["caducidad"].pop(v, None)
        uid = d["vinculos"].pop(v, None)
        if uid:
            d["ids"] = [x for x in d["ids"] if int(x) != int(uid)]
            d["caducidad"].pop(str(int(uid)), None)

    _guardar_permitidos(d)
    return len(d["ids"]) + len(d["nombres"]) < antes

def dias_restantes(valor: str) -> int | None:
    fin = _permitidos()["caducidad"].get(_clave(valor))
    if not fin:
        return None
    return max(0, int((fin - time.time()) // 86400))

def hasta_cuando(valor: str) -> str:
    fin = _permitidos()["caducidad"].get(_clave(valor))
    if not fin:
        return "sin fecha"
    return time.strftime("%d/%m/%Y", time.localtime(fin))

def lista_permitidos() -> dict:
    return _permitidos()

def recordar_id(uid: int | None, username: str | None) -> None:
    """Si el nombre esta autorizado, vincula su id y hereda la caducidad."""
    if not uid:
        return
    u = _limpio(username or "")
    if not u:
        return
    d = _permitidos()
    if u not in d["nombres"]:
        return
    if d["vinculos"].get(u) == int(uid) and int(uid) in d["ids"]:
        return
    d["vinculos"][u] = int(uid)
    if int(uid) not in d["ids"]:
        d["ids"].append(int(uid))
    if u in d["caducidad"] and str(int(uid)) not in d["caducidad"]:
        d["caducidad"][str(int(uid))] = d["caducidad"][u]
    _guardar_permitidos(d)

# ------------------------------------------------------- panel (Mini App)
def puerta_url() -> str:
    return (_ajuste("gate_url") or _env("GATE_URL")
            or _env("RENDER_EXTERNAL_URL")).rstrip("/")

def puerta_secreto() -> str:
    s = _ajuste("gate_secret")
    if not s:
        s = secrets.token_hex(8)
        guardar_ajustes({"gate_secret": s})
    return s

def app_url() -> str:
    base = puerta_url()
    return f"{base}/app/{puerta_secreto()}" if base else ""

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

def estado_banco(bank_key: str) -> str:
    if en_mantenimiento(bank_key):
        return "en mantenimiento"
    c = credenciales(bank_key)
    if not c["from_email"]:
        return "sin remitente"
    if c["brevo"]:
        return f"OK · API · {c['from_email']}"
    if c["smtp_pass"]:
        return f"OK · SMTP · {c['from_email']}"
    return f"falta clave · {c['from_email']}"

def diagnostico() -> str:
    def oculto(v: str) -> str:
        return f"ok ({v[:4]}...{len(v)})" if v else "VACIO"
    d = _permitidos()
    lineas = [f"global: {oculto(FROM_EMAIL)} · brevo {oculto(BREVO_KEY)}",
              f"smtp: {SMTP_HOST} · puertos {SMTP_PORTS} · ipv4 + reintentos",
              f"permitidos: {len(d['ids'])} id · {len(d['nombres'])} nombre", ""]
    for k in BANKS:
        lineas.append(f"{k}: {estado_banco(k)}")
    lineas.append("")
    lineas.append("avatar: Gmail usa la foto de la cuenta de Google del remitente.")
    lineas.append("")
    lineas.append(f"app: {app_url() or 'sin URL (ejecuta tunel.bat y pon GATE_URL)'}")
    return "\n".join(lineas)