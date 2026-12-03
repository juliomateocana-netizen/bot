import smtplib, ssl
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
import config, datagen, templates, pdf_gen

def send_one(lead: dict, bank_key: str = config.BANK_KEY, ciudad: str | None = None) -> None:
    to_email = lead["email"]
    d = datagen.build(bank_key, lead, ciudad)
    asunto, html = templates.build(bank_key, d, to_email)
    pdf = pdf_gen.build_pdf(bank_key, d)
    b = config.bank(bank_key)

    msg = EmailMessage()
    msg["Subject"] = asunto
    msg["From"] = formataddr((b["name"], config.FROM_EMAIL))
    msg["To"] = to_email
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain="caixabank.es")
    msg.set_content("Active la vista HTML para ver el aviso completo.")
    msg.add_alternative(html, subtype="html")

    with open(pdf, "rb") as f:
        msg.add_attachment(f.read(), maintype="application", subtype="pdf",
                           filename=f"Aviso_{b['name']}_{d['ref']}.pdf")

    ctx = ssl.create_default_context()
    if config.SMTP_PORT == 465:
        srv = smtplib.SMTP_SSL(config.SMTP_HOST, config.SMTP_PORT, context=ctx, timeout=30)
    else:
        srv = smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=30)
        srv.starttls(context=ctx)
    try:
        srv.login(config.SMTP_USER, config.SMTP_PASS)
        srv.send_message(msg)
    finally:
        srv.quit()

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