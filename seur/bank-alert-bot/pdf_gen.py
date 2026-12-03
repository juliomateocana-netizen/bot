import os
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table,
                                TableStyle, PageBreak, Image)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from config import BANKS, PDF_DIR, ASSETS_DIR, LOGO_URL
import logo

_F = {}
TOTAL_PAG = 3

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

def _logo_path() -> Path | None:
    p = logo.png_url(LOGO_URL)
    if p and p.exists() and p.stat().st_size > 1000:
        return p
    return None

def build_pdf(bank_key: str, d: dict) -> str:
    b = BANKS[bank_key]
    f = _fonts()
    lp = _logo_path()
    path = PDF_DIR / f"justificante_{bank_key}.pdf"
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

    def deco(c, doc):
        c.saveState()
        if lp:
            try:
                img = Image(str(lp))
                w = img.imageWidth or 400
                h = img.imageHeight or 84
                alto = 8.2 * mm
                ancho = alto * (w / h)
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

        c.setFillColor(HexColor("#7b8b95"))
        c.setFont(f["reg"], 6.3)
        c.drawString(18 * mm, A4[1] - 19.6 * mm, "Área de Clientes  ·  Servicio de Seguridad")
        c.setStrokeColor(HexColor(b["color"]))
        c.setLineWidth(1.2)
        c.line(18 * mm, A4[1] - 22 * mm, A4[0] - 18 * mm, A4[1] - 22 * mm)

        c.setFillColor(HexColor("#7b8b95"))
        c.setFont(f["reg"], 6.3)
        c.drawRightString(A4[0] - 18 * mm, A4[1] - 13.2 * mm, "EXPEDIENTE DE ACCESO")
        c.setFont(f["bold"], 6.3)
        c.drawRightString(A4[0] - 18 * mm, A4[1] - 17.6 * mm, d["justificante"])

        c.setStrokeColor(HexColor("#dde5ea"))
        c.setLineWidth(0.6)
        c.line(18 * mm, 17 * mm, A4[0] - 18 * mm, 17 * mm)
        c.setFillColor(HexColor("#8b9aa3"))
        c.setFont(f["reg"], 6.4)
        c.drawString(18 * mm, 13.2 * mm, f"CaixaBank, S.A. · {b['addr']} · NIF {b['nif']}")
        c.drawString(18 * mm, 10.4 * mm, "Documento informativo generado automáticamente. No requiere firma.")
        c.drawRightString(A4[0] - 18 * mm, 13.2 * mm, f"Página {doc.page} de {TOTAL_PAG}")
        c.drawRightString(A4[0] - 18 * mm, 10.4 * mm, d["oficina"])
        c.restoreState()

    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm,
                            topMargin=31 * mm, bottomMargin=22 * mm,
                            title=f"Nuevo inicio de sesión {b['name']}")

    # ---------------------------------------------------------------- pagina 1
    story = [
        Paragraph("AVISO DE SEGURIDAD", kicker),
        Paragraph("Nuevo inicio de sesión detectado", h1),
        Paragraph(f"Acceso registrado el {d['fecha_pdf']} desde {d['ciudad']}.", p),
        Spacer(1, 11),
    ]

    cab = Table([
        ["Titular", f"{d['nombre']} {d['apellidos']}".strip(), "Contrato", d["contrato"]],
        ["Dispositivo", d["dispositivo"], "Dirección IP", d["ip"]],
        ["Conexión anterior", f"{d['previa']} · {d['habitual']}", "Estado", "Sesión activa"],
        ["Canal", "Área de Clientes (web)", "Oficina gestora", d["oficina"]],
    ], colWidths=[27 * mm, 62 * mm, 27 * mm, 49 * mm])
    cab.setStyle(TableStyle([
        ("FONT", (0, 0), (0, -1), f["bold"], 7.2),
        ("FONT", (2, 0), (2, -1), f["bold"], 7.2),
        ("FONT", (1, 0), (1, -1), f["reg"], 8),
        ("FONT", (3, 0), (3, -1), f["reg"], 8),
        ("TEXTCOLOR", (0, 0), (0, -1), colors.HexColor("#7b8b95")),
        ("TEXTCOLOR", (2, 0), (2, -1), colors.HexColor("#7b8b95")),
        ("TEXTCOLOR", (1, 0), (1, -1), colors.HexColor("#1d262c")),
        ("TEXTCOLOR", (3, 0), (3, -1), colors.HexColor("#1d262c")),
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f7fafc")),
        ("LINEBELOW", (0, 0), (-1, -2), 0.4, colors.HexColor("#e2ebf0")),
        ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#d9e5ec")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ]))
    story += [cab, Spacer(1, 14)]

    story += [Paragraph(
        "La sesión se ha abierto con las credenciales del titular desde un dispositivo que no figura "
        "entre los vinculados al contrato. En las páginas siguientes se recogen las normas de seguridad "
        "del Área de Clientes y el procedimiento para cerrar la sesión y proteger el contrato.", p),
        Spacer(1, 12)]

    aviso = Table([[Paragraph(
        "<b>1.</b> Si reconoce el dispositivo, no es necesario hacer nada.<br/>"
        "<b>2.</b> Si no lo reconoce, cierre la sesión y cambie la clave hoy mismo.<br/>"
        f"<b>3.</b> Atención telefónica 24 h: <b>{b['phone']}</b>.", small)]],
        colWidths=[165 * mm])
    aviso.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fdf6e7")),
        ("LINEBEFORE", (0, 0), (0, -1), 2.2, colors.HexColor("#e0a200")),
        ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    story += [aviso, Spacer(1, 14),
              Paragraph("Continúa con la política de seguridad del Área de Clientes.", small)]

    # ---------------------------------------------------------------- pagina 2
    story += [PageBreak(),
              Paragraph("POLÍTICA DE SEGURIDAD", kicker),
              Paragraph("Reglas de uso del Área de Clientes", h2),
              Paragraph("CaixaBank aplica un modelo de seguridad por capas sobre el acceso a distancia. "
                        "El titular asume las siguientes obligaciones de uso, recogidas en el contrato "
                        "de banca a distancia:", p),
              Spacer(1, 8)]

    reglas = [
        ("Credenciales", "Las claves son personales e intransferibles. No deben anotarse en el navegador ni compartirse."),
        ("Doble factor", "El acceso requiere confirmación en el móvil vinculado. Conviene mantener la firma en app activa."),
        ("Dispositivos", "El titular debe revisar periódicamente los dispositivos vinculados y eliminar los que no reconozca."),
        ("Redes", "Se desaconsejan las redes públicas y los equipos compartidos. Al terminar, cierre sesión con el botón correspondiente."),
        ("Navegador", "Se recomienda desactivar el guardado automático de contraseñas y el autorrelleno de formularios."),
        ("Correo y SMS", "No deben abrirse enlaces de remitentes desconocidos ni ejecutar adjuntos no solicitados."),
        ("Software", "El equipo debe tener antivirus actualizado y el sistema operativo al día."),
        ("Verificación", "CaixaBank nunca solicita claves ni códigos de firma por teléfono, correo o SMS."),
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
    story += [tr, Spacer(1, 12)]

    story += [Paragraph(
        "El incumplimiento de estas reglas puede suponer la traslación de responsabilidad al titular "
        "en los términos pactados. CaixaBank dispone de un equipo especializado de prevención del fraude "
        "y de un sistema de alertas automáticas como el que ha originado este documento.", small)]

    # ---------------------------------------------------------------- pagina 3
    story += [PageBreak(),
              Paragraph("ACTUACIÓN ANTE UN ACCESO NO RECONOCIDO", kicker),
              Paragraph("Procedimiento recomendado", h2),
              Paragraph("Ejecute los pasos en este orden, desde un dispositivo propio y con conexión segura:", p),
              Spacer(1, 8)]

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

    story += [Spacer(1, 12)]

    comp = Table([[Paragraph(
        "<b>Compromisos de CaixaBank</b><br/>"
        "Autenticación reforzada en el acceso, cifrado de las comunicaciones, monitorización "
        "de sesiones anómalas y atención telefónica de fraude 24 horas. Las claves nunca se "
        "solicitan por canales distintos del propio Área de Clientes.", small)]], colWidths=[165 * mm])
    comp.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f7fafc")),
        ("LINEBEFORE", (0, 0), (0, -1), 2.2, HexColor(b["color"])),
        ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 9), ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
    ]))
    story += [comp, Spacer(1, 12),
              Paragraph(
                  "Documento informativo emitido a partir del aviso automático de seguridad. No sustituye "
                  "al extracto periódico ni a la comunicación fehaciente de operaciones.", small),
              Spacer(1, 16),
              Paragraph("Unidad de Prevención del Fraude", ParagraphStyle(
                  "firma", parent=p, fontName=f["bold"], fontSize=8.4)),
              Paragraph(f"{b['name']}, S.A.", small)]

    doc.build(story, onFirstPage=deco, onLaterPages=deco)
    return str(path)

if __name__ == "__main__":
    import datagen
    print(build_pdf("caixabank", datagen.build("caixabank")))