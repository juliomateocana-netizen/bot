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