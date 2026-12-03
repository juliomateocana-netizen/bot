"""Completa el .env si falta algo. Se llama desde run.bat."""
import getpass
from pathlib import Path

ENV = Path(__file__).resolve().with_name(".env")

BASE = {
    "BOT_TOKEN": "",
    "SMTP_HOST": "smtp.gmail.com",
    "SMTP_PORT": "465",
    "SMTP_USER": "",
    "SMTP_PASS": "",
    "FROM_EMAIL": "",
    "BREVO_API_KEY": "",
    "DELAY_SECONDS": "6",
    "CIUDAD_HABITUAL": "Madrid, España",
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
    print("(si prefieres, dejalo vacio y usa /setup dentro del bot)")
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