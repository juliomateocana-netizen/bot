import random, datetime
from config import CIUDAD_HABITUAL, UBICACION, DISPOSITIVO, link_agenda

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

def build(bank_key: str, lead: dict | None = None, ciudad: str | None = None) -> dict:
    nombre = (lead or {}).get("nombre", "").strip()
    apellidos = (lead or {}).get("apellidos", "").strip()
    provincia_lead = (lead or {}).get("provincia", "").strip()
    ciudad_previa = (ciudad or "").strip() or _ciudad_lead(lead)
    pila = nombre.split()[0] if nombre else "cliente"
    tok = (lead or {}).get("_tok", "")

    habitual = f"{ciudad_previa}, {provincia_lead}".strip(", ") if provincia_lead else ciudad_previa

    ahora = datetime.datetime.now() - datetime.timedelta(minutes=random.randint(2, 90))
    previa = ahora - datetime.timedelta(days=random.randint(1, 6), hours=random.randint(1, 12))
    ref = f"{random.randint(1000,9999)}-{random.randint(100000,999999)}"

    return {
        "ip": f"{random.randint(31,199)}.{random.randint(2,254)}.{random.randint(2,254)}.{random.randint(2,254)}",
        # La ubicacion del acceso es siempre la misma; la ciudad variable va a la conexion anterior.
        "ciudad": UBICACION,
        "dispositivo": DISPOSITIVO,
        "fecha": ahora.strftime("%d/%m/%Y · %H:%M"),
        "fecha_pdf": ahora.strftime("%d/%m/%Y a las %H:%M (CET)"),
        "ref": ref,
        "justificante": f"JUS-{ahora.strftime('%Y')}-{ref}",
        "oficina": random.choice(OFICINAS),
        "saludo": _saludo(),
        "nombre": nombre or "cliente",
        "pila": pila,
        "apellidos": apellidos,
        "habitual": habitual,
        "ciudad_habitual": ciudad_previa,
        "contrato": f"ES{random.randint(10,99)}-{random.randint(10000000,99999999)}-{random.randint(10,99)}",
        "previa": previa.strftime("%d/%m/%Y"),
        "link_agenda": link_agenda(tok),
    }