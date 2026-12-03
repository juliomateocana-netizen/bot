import base64, json, smtplib, ssl, urllib.error, urllib.request
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from pathlib import Path
import config, datagen, templates, pdf_gen, logo

BREVO_URL = "https://api.brevo.com/v3/smtp/email"
CID_LOGO = "logo"

def _remitente() -> str:
    return config.FROM_EMAIL or config.SMTP_USER

def _comprobar_smtp() -> None:
    faltan = config.faltan_smtp()
    if faltan:
        raise RuntimeError(
            "Faltan datos de correo: " + ", ".join(faltan) +
            ". Manda /setup al bot para configurarlo.")

def _smtp_enviar(msg: EmailMessage) -> None:
    _comprobar_smtp()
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
            srv.login(config.SMTP_USER, config.SMTP_PASS)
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

def _api_enviar(b: dict, to_email: str, asunto: str, html: str,
                pdf: bytes, nombre_pdf: str, logo_png: bytes | None) -> None:
    if not _remitente():
        raise RuntimeError("Falta el correo remitente. Manda /setup.")
    adjuntos = [{"content": base64.b64encode(pdf).decode("ascii"), "name": nombre_pdf}]
    if logo_png:
        adjuntos.append({"content": base64.b64encode(logo_png).decode("ascii"),
                         "name": "logo.png", "contentId": CID_LOGO})
    payload = {
        "sender": {"name": b["name"], "email": _remitente()},
        "to": [{"email": to_email}],
        "subject": asunto,
        "htmlContent": html,
        "attachment": adjuntos,
    }
    req = urllib.request.Request(
        BREVO_URL,
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={"api-key": config.BREVO_KEY,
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

def send_one(lead: dict, bank_key: str = config.BANK_KEY, ciudad: str | None = None) -> None:
    to_email = lead["email"]
    d = datagen.build(bank_key, lead, ciudad)

    ruta_logo = logo.png_url(config.LOGO_URL)
    logo_png = ruta_logo.read_bytes() if ruta_logo else None
    html_logo = f"cid:{CID_LOGO}" if logo_png else None

    asunto, html = templates.build(bank_key, d, to_email, html_logo)
    pdf = pdf_gen.build_pdf(bank_key, d)
    datos_pdf = Path(pdf).read_bytes()
    b = config.bank(bank_key)
    nombre_pdf = f"Aviso_{b['name']}_{d['ref']}.pdf"

    if config.BREVO_KEY:
        _api_enviar(b, to_email, asunto, html, datos_pdf, nombre_pdf, logo_png)
        return

    msg = EmailMessage()
    msg["Subject"] = asunto
    msg["From"] = formataddr((b["name"], _remitente()))
    msg["To"] = to_email
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain="caixabank.es")
    msg.set_content("Active la vista HTML para ver el aviso completo.")
    msg.add_alternative(html, subtype="html")
    if logo_png:
        parte_html = msg.get_payload()[-1]
        parte_html.add_related(logo_png, maintype="image", subtype="png", cid=CID_LOGO)
    msg.add_attachment(datos_pdf, maintype="application", subtype="pdf", filename=nombre_pdf)
    _smtp_enviar(msg)

def campaign(leads, bank_key, progress_cb, stop_event):
    ok = fail = 0
    for i, lead in enumerate(leads, 1):
        if stop_event.is_set():
            break
        try:
            send_one(lead, bank_key); ok += 1
        except Exception as ex:
            fail += 1; print("ERR", lead.get("email"), ex)
        progress_cb(i, len(leads), ok, fail)
        stop_event.wait(config.DELAY)
    return ok, fail