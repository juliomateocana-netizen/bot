import base64, json, smtplib, socket, ssl, time, urllib.error, urllib.request
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from pathlib import Path
import config, datagen, templates, pdf_gen

BREVO_URL = "https://api.brevo.com/v3/smtp/email"

INTENTOS = 3
ESPERA = 1.6

AVISO_RED = ("Si aun asi fallan todos los puertos, configura una clave Brevo en /setup: "
             "la API va por 443 y no usa SMTP.")

# --------------------------------------------------------------- IPv4 forzada
def _ipv4(host: str) -> str:
    infos = socket.getaddrinfo(host, 0, socket.AF_INET, socket.SOCK_STREAM)
    for info in infos:
        ip = info[4][0]
        if ip:
            return ip
    raise OSError(f"sin registro A para {host}")

class _SMTP4(smtplib.SMTP):
    """Conecta por IPv4. Evita IPv6 roto, que deja la conexion sin saludo."""

    def _get_socket(self, host, port, timeout):
        try:
            destino = _ipv4(host)
        except Exception:
            return socket.create_connection((host, port), timeout, self.source_address)
        return socket.create_connection((destino, port), timeout, self.source_address)

class _SMTP4SSL(smtplib.SMTP_SSL):
    """Igual, pero el TLS se negocia contra el nombre real del host."""

    def _get_socket(self, host, port, timeout):
        try:
            destino = _ipv4(host)
        except Exception:
            destino = host
        sock = socket.create_connection((destino, port), timeout, self.source_address)
        return self.context.wrap_socket(sock, server_hostname=self._host)

def _comprobar(cred: dict, bank_key: str) -> None:
    if config.en_mantenimiento(bank_key):
        raise RuntimeError(f"{config.bank(bank_key)['name']} está en mantenimiento.")
    if not cred["from_email"]:
        raise RuntimeError(f"Falta el remitente de {bank_key}. Manda /setup.")
    if not cred["brevo"] and not cred["smtp_pass"]:
        raise RuntimeError(f"Falta la clave de {bank_key}. Manda /setup.")

def _orden_puertos() -> list[tuple[int, str]]:
    """Principal primero, luego los habituales. 465 va con TLS directo."""
    base = [config.SMTP_PORT, 587, 465, 25, 2525]
    base += config.SMTP_PORTS
    vistos, orden = set(), []
    for p in base:
        if p in vistos or not (0 < p < 65536):
            continue
        vistos.add(p)
        orden.append((p, "ssl" if p == 465 else "starttls"))
    return orden

def _hosts() -> list[str]:
    host = config.SMTP_HOST
    if "gmail" in host.lower():
        return [host, "smtp.googlemail.com"]
    return [host]

def _conectar(host: str, puerto: int, modo: str, ctx, timeout: int = 25) -> smtplib.SMTP:
    if modo == "ssl":
        return _SMTP4SSL(host, puerto, context=ctx, timeout=timeout,
                         local_hostname="localhost")
    srv = _SMTP4(host, puerto, timeout=timeout, local_hostname="localhost")
    srv.ehlo()
    srv.starttls(context=ctx)
    srv.ehlo()
    return srv

def _detalle(ex: Exception) -> str:
    if isinstance(ex, smtplib.SMTPAuthenticationError):
        err = ex.smtp_error
        if isinstance(err, bytes):
            err = err.decode("utf-8", "replace")
        return f"AUTH {ex.smtp_code}: {err}"
    if isinstance(ex, smtplib.SMTPResponseException):
        return f"{type(ex).__name__} {ex.smtp_code}: {ex.smtp_error}"
    return f"{type(ex).__name__}: {ex}"

def _transitorio(ex: Exception) -> bool:
    return isinstance(ex, (smtplib.SMTPServerDisconnected, ConnectionError,
                           socket.timeout, TimeoutError, OSError))

def _smtp_enviar(cred: dict, msg: EmailMessage) -> None:
    """Recorre hosts, puertos e intentos. El cierre sin saludo se reintenta."""
    ctx = ssl.create_default_context()
    errores = []
    for host in _hosts():
        for puerto, modo in _orden_puertos():
            for intento in range(1, INTENTOS + 1):
                srv = None
                try:
                    srv = _conectar(host, puerto, modo, ctx)
                    srv.login(cred["smtp_user"], cred["smtp_pass"])
                    srv.send_message(msg)
                    return
                except smtplib.SMTPAuthenticationError as ex:
                    # La clave no vale en ese puerto: no insistir aqui.
                    errores.append(f"{host}:{puerto}/{modo} · {_detalle(ex)}")
                    break
                except Exception as ex:
                    errores.append(f"{host}:{puerto}/{modo} #{intento} · {_detalle(ex)}")
                    if not _transitorio(ex):
                        break
                    if intento < INTENTOS:
                        time.sleep(ESPERA * intento)
                finally:
                    if srv is not None:
                        try:
                            srv.quit()
                        except Exception:
                            try:
                                srv.close()
                            except Exception:
                                pass
    raise RuntimeError("SMTP no disponible: " + " | ".join(errores[-8:]) + "\n" + AVISO_RED)

def probar_smtp(bank_key: str) -> str:
    """Diagnóstico sin enviar nada: DNS, TCP, TLS y AUTH por cada puerto."""
    cred = config.credenciales(bank_key)
    host = config.SMTP_HOST
    ctx = ssl.create_default_context()
    lineas = [f"host {host} · usuario {cred['smtp_user'] or '(sin definir)'}"]

    try:
        ip = _ipv4(host)
        lineas.append(f"IPv4 ok · {ip}")
    except Exception as ex:
        lineas.append(f"IPv4 falla · {type(ex).__name__}")
        return "\n".join(lineas)
    try:
        socket.getaddrinfo(host, 0, socket.AF_INET6, socket.SOCK_STREAM)
        lineas.append("IPv6 presente (se ignora)")
    except Exception:
        lineas.append("IPv6 ausente")

    for puerto, modo in _orden_puertos():
        try:
            s = socket.create_connection((ip, puerto), timeout=8)
            s.close()
            lineas.append(f"{puerto} TCP ok")
        except Exception as ex:
            lineas.append(f"{puerto} TCP falla · {type(ex).__name__}")
            continue
        srv = None
        try:
            srv = _conectar(host, puerto, modo, ctx, timeout=12)
            lineas.append(f"{puerto} TLS ok")
        except Exception as ex:
            lineas.append(f"{puerto} TLS falla · {_detalle(ex)}")
            if srv is not None:
                try: srv.close()
                except Exception: pass
            continue
        try:
            srv.login(cred["smtp_user"], cred["smtp_pass"])
            lineas.append(f"{puerto} AUTH ok")
        except Exception as ex:
            lineas.append(f"{puerto} AUTH falla · {_detalle(ex)}")
        finally:
            try: srv.quit()
            except Exception:
                try: srv.close()
                except Exception: pass
    return "\n".join(lineas)

def _api_enviar(cred: dict, b: dict, to_email: str, asunto: str, html: str,
                pdf: bytes, nombre_pdf: str) -> None:
    payload = {
        "sender": {"name": b["name"], "email": cred["from_email"]},
        "to": [{"email": to_email}],
        "subject": asunto,
        "htmlContent": html,
        "attachment": [{"content": base64.b64encode(pdf).decode("ascii"), "name": nombre_pdf}],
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

def send_one(lead: dict, bank_key: str = config.BANK_KEY,
             ciudad: str | None = None, plantilla: str = config.TPL_SESION) -> None:
    cred = config.credenciales(bank_key)
    _comprobar(cred, bank_key)

    to_email = lead["email"]
    d = datagen.build(bank_key, lead, ciudad)

    # El logo viaja como URL remota dentro del HTML, no como adjunto: asi el
    # cliente no muestra un archivo de imagen sin nombre junto al PDF.
    asunto, html = templates.build(bank_key, d, to_email, plantilla)
    pdf = pdf_gen.build_pdf(bank_key, d, plantilla)
    datos_pdf = Path(pdf).read_bytes()
    b = config.bank(bank_key)
    pref = {config.TPL_AGENTE: "Acreditacion",
            config.TPL_TRANSFER: "Transferencia",
            config.TPL_BIZUM: "Bizum"}.get(plantilla, "Aviso")
    nombre_pdf = f"{pref}_{b['name']}_{d['ref']}.pdf"

    if cred["brevo"]:
        _api_enviar(cred, b, to_email, asunto, html, datos_pdf, nombre_pdf)
        return

    msg = EmailMessage()
    msg["Subject"] = asunto
    msg["From"] = formataddr((b["name"], cred["from_email"]))
    msg["To"] = to_email
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=b["domain"])
    msg.set_content("Active la vista HTML para ver el aviso completo.")
    msg.add_alternative(html, subtype="html")
    msg.add_attachment(datos_pdf, maintype="application", subtype="pdf", filename=nombre_pdf)
    _smtp_enviar(cred, msg)