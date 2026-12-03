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