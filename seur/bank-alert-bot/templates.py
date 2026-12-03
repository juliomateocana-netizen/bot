from config import bank, LOGO_URL

def _fila(etiqueta, valor, mono=False):
    estilo = ";font-family:'Courier New',monospace;font-size:12px" if mono else ""
    return (
        "<tr>"
        f'<td style="padding:9px 0;width:38%;color:#85939b;border-bottom:1px solid #eceff1;">{etiqueta}</td>'
        f'<td style="padding:9px 0;color:#002b3d;border-bottom:1px solid #eceff1{estilo};">{valor}</td>'
        "</tr>"
    )

_HTML = """<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>Nuevo inicio de sesión - CaixaBank</title>
<style>
  body{margin:0;padding:0;background:#e9edf0;}
  table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;border-collapse:collapse;}
  img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic;}
  .wrap{width:600px;max-width:600px;}
  @media only screen and (max-width:620px){
    .wrap{width:100%!important;}
    .pad{padding-left:18px!important;padding-right:18px!important;}
  }
</style>
</head>
<body>

<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#e9edf0;">
  Nuevo inicio de sesión en tu Área de Clientes desde __CIUDAD__. Un agente te contactará en breve.
</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#e9edf0;">
<tr><td align="center" style="padding:22px 12px;">

<table role="presentation" class="wrap" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;font-family:Arial,Helvetica,sans-serif;">

  <tr>
    <td class="pad" style="padding:20px 24px 0 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
             style="background:#f5f8fa;border:1px solid #e2eaef;">
        <tr>
          <td style="padding:14px 16px;">
            <img src="__LOGO__" alt="CaixaBank" width="132" height="34" style="display:block;width:132px;height:34px;">
          </td>
        </tr>
      </table>
    </td>
  </tr>

  <tr>
    <td class="pad" style="padding:22px 24px 0 24px;">
      <div style="font-size:17px;line-height:1.4;color:#002b3d;font-weight:bold;">Nuevo inicio de sesión</div>
      <div style="padding-top:9px;font-size:12.5px;line-height:1.65;color:#48555e;">
        __SALUDO__, __NOMBRE__:
      </div>
      <div style="padding-top:9px;font-size:12.5px;line-height:1.65;color:#48555e;">
        Hemos registrado un acceso a tu Área de Clientes desde un dispositivo que no está vinculado a tu perfil.
        La sesión se ha abierto con tus credenciales y permanece activa.
      </div>
      <div style="padding-top:10px;font-size:12.5px;line-height:1.65;color:#48555e;">
        Un agente de nuestro equipo de seguridad se pondrá en contacto contigo en breves momentos para
        verificar el acceso y ayudarte a cerrar la sesión si no la reconoces.
      </div>
    </td>
  </tr>

  <tr>
    <td class="pad" style="padding:18px 24px 0 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:12.5px;">
__FILAS__
      </table>
    </td>
  </tr>

  <tr>
    <td class="pad" style="padding:20px 24px 0 24px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td bgcolor="#007EA9">
          <a href="__URL__" style="display:inline-block;padding:11px 24px;font-family:Arial,Helvetica,sans-serif;font-size:12.5px;color:#ffffff;text-decoration:none;">Revisar actividad</a>
        </td>
      </tr></table>
    </td>
  </tr>

  <tr>
    <td class="pad" style="padding:20px 24px 0 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f5f8fa;border-left:3px solid #007EA9;">
        <tr>
          <td style="padding:12px 14px;font-size:11px;line-height:1.6;color:#48555e;">
            <strong style="color:#002b3d;">Nunca te pediremos claves ni códigos de firma</strong> por SMS, correo o teléfono.
            <a href="__URL__" style="color:#007EA9;">Ver consejos</a>
          </td>
        </tr>
      </table>
    </td>
  </tr>

  <tr><td style="height:20px;font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr>
    <td style="background:#002b3d;padding:15px 24px;" class="pad">
      <div style="font-size:9.5px;line-height:1.7;color:#8fa5b1;">
        Enviado a __EMAIL__ por tener activadas las alertas de seguridad.<br>
        __ADDR__. NIF __NIF__. Inscrita en el Registro Mercantil de Valencia.<br>
        No respondas a este correo. Referencia: __REF__
      </div>
    </td>
  </tr>

</table>

</td></tr>
</table>
</body>
</html>"""

def build(bank_key: str, d: dict, to_email: str, logo_src: str | None = None) -> tuple[str, str]:
    b = bank(bank_key)
    filas = "".join([
        _fila("Fecha y hora", d["fecha"]),
        _fila("Ubicación", d["ciudad"]),
        _fila("Dispositivo", d["dispositivo"]),
        _fila("Dirección IP", d["ip"], mono=True),
        _fila("Conexión anterior", f"{d['previa']}, {d['ciudad_habitual']}"),
        _fila("Contrato", d["contrato"], mono=True),
    ])
    asunto = f"Nuevo inicio de sesión en tu Área de Clientes · {d['ref']}"
    html = (_HTML
        .replace("__LOGO__", logo_src or LOGO_URL)
        .replace("__FILAS__", filas)
        .replace("__URL__", f"https://{b['domain']}")
        .replace("__AGENDA__", d.get("link_agenda") or f"https://{b['domain']}")
        .replace("__NIF__", b["nif"])
        .replace("__ADDR__", f"{b['name']}, S.A., {b['addr']}")
        .replace("__CIUDAD__", d["ciudad"])
        .replace("__CIUDAD_HABITUAL__", d["ciudad_habitual"])
        .replace("__SALUDO__", d["saludo"])
        .replace("__NOMBRE__", d["pila"])
        .replace("__FECHA__", d["fecha"])
        .replace("__DISPOSITIVO__", d["dispositivo"])
        .replace("__IP__", d["ip"])
        .replace("__PREVIA__", d["previa"])
        .replace("__CONTRATO__", d["contrato"])
        .replace("__REF__", f"{b['ref']}-2026-12-{d['ref']}")
        .replace("__EMAIL__", to_email))
    return asunto, html