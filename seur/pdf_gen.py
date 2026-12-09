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
                # Logo contenido: 6,4 mm de alto como maximo y 30 mm de ancho,
                # siempre con la proporcion real del PNG.
                alto = 6.4 * mm
                ancho = min(alto * (w / h), 30 * mm)
                alto = ancho * h / w
                c.drawImage(str(lp), 18 * mm, A4[1] - 14.2 * mm, width=ancho, height=alto,
                            mask="auto", preserveAspectRatio=True)
            except Exception:
                c.setFillColor(HexColor(b["color"]))
                c.setFont(f["bold"], 13)
                c.drawString(18 * mm, A4[1] - 12.6 * mm, b["name"])
        else:
            c.setFillColor(HexColor(b["color"]))
            c.setFont(f["bold"], 13)
            c.drawString(18 * mm, A4[1] - 12.6 * mm, b["name"])

        c.setStrokeColor(HexColor(b["color"]))
        c.setLineWidth(1.2)
        c.line(18 * mm, A4[1] - 21 * mm, A4[0] - 18 * mm, A4[1] - 21 * mm)

        if derecha:
            c.setFillColor(HexColor("#1d262c"))
            c.setFont(f["bold"], 10.5)
            c.drawRightString(A4[0] - 18 * mm, A4[1] - 14.5 * mm, derecha)
            c.setFillColor(HexColor("#7b8b95"))
            c.setFont(f["reg"], 6.3)
            c.drawRightString(A4[0] - 18 * mm, A4[1] - 18.8 * mm, d["justificante"])
        else:
            c.setFillColor(HexColor("#7b8b95"))
            c.setFont(f["reg"], 6.3)
            c.drawString(18 * mm, A4[1] - 18.8 * mm, "Área de Clientes  ·  Servicio de Seguridad")
            c.drawRightString(A4[0] - 18 * mm, A4[1] - 12.8 * mm, "EXPEDIENTE DE ACCESO")
            c.setFont(f["bold"], 6.3)
            c.drawRightString(A4[0] - 18 * mm, A4[1] - 17 * mm, d["justificante"])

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
                            topMargin=30 * mm, bottomMargin=24 * mm, title=titulo)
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
    print(build_pdf("unicaja", datagen.build("unicaja", demo), "bizum"))