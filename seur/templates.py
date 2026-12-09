from config import bank, AGENTE, TPL_AGENTE, TPL_TRANSFER, TPL_BIZUM

# Correo simple: solo mensaje. Los datos van en el PDF adjunto.
# El logo va solo, sin texto al lado, y por URL remota: asi no viaja como
# adjunto y el cliente no muestra un archivo de imagen sin nombre.
_SIMPLE = """<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>__TITULO__</title>
<style>
  body{margin:0;padding:0;background:#ffffff;}
  .w{max-width:600px;margin:0 auto;padding:20px 18px;font-family:Arial,Helvetica,sans-serif;
     font-size:14px;line-height:1.7;color:#1f2328;background:#ffffff;}
  .lg{display:block;width:158px;max-width:158px;height:auto;border:0;margin:0 0 20px 0;}
  .t{font-size:16px;font-weight:bold;color:#161e24;padding:0 0 14px 0;}
  .p{padding-top:11px;}
  .ref{padding-top:14px;font-size:13px;color:#5a666e;}
  .ft{margin-top:22px;font-size:11px;line-height:1.6;color:#6b7378;}
  @media (prefers-color-scheme:dark){
    body,.w{background:#ffffff!important;color:#1f2328!important;}
    .t{color:#161e24!important;}
    .ref{color:#5a666e!important;}
    .ft{color:#6b7378!important;}
  }
</style>
</head>
<body>
<div class="w">

  <img class="lg" src="__LOGO__" alt="__BANCO__" width="158">

  <div class="t">__CABECERA__</div>
  __CUERPO__

  <div class="ref">Referencia __REF__ · __FECHA__</div>

  <div class="ft">
    Mensaje remitido a __EMAIL__ por tener activadas las alertas del contrato.<br>
    __BANCO__, S.A. · __ADDR__ · NIF __NIF__<br>
    No responda a este correo.
  </div>

</div>
</body>
</html>
"""

def _cuerpo_sesion(d: dict) -> str:
    return (
        "<div>__SALUDO__, __NOMBRE__:</div>"
        '<div class="p">Hemos registrado un acceso a su Área de Clientes desde un dispositivo '
        "que no está vinculado a su perfil. La sesión se ha abierto con sus credenciales y "
        "permanece activa.</div>"
        '<div class="p">Un agente del equipo de seguridad se pondrá en contacto en breves '
        "momentos para verificar el acceso y cerrar la sesión si no la reconoce.</div>"
        '<div class="p">En el justificante adjunto encontrará la fecha, la ubicación, el '
        "dispositivo y la dirección IP desde la que se ha abierto la sesión.</div>"
        '<div class="p">Si reconoce el acceso no tiene que hacer nada. La entidad no solicita '
        "claves ni códigos de firma por teléfono, correo o mensaje.</div>"
    )

def _cuerpo_agente(d: dict) -> str:
    return (
        "<div>__SALUDO__, __NOMBRE__:</div>"
        '<div class="p">La persona que ha contactado con usted por teléfono figura acreditada '
        "en el expediente adjunto, adscrita al apartado de prevención de seguridad de tarjetas "
        "del grupo.</div>"
        '<div class="p">La llamada se enmarca en una revisión de seguridad abierta sobre la '
        "tarjeta y los accesos del contrato. Los datos del adjunto permiten contrastar la "
        "identidad del interlocutor y la unidad de supervisión antes de continuar.</div>"
        '<div class="p">Durante la llamada no se solicitan claves ni códigos de firma.</div>'
    )

def _cuerpo_transfer(d: dict) -> str:
    return (
        "<div>__SALUDO__, __NOMBRE__:</div>"
        '<div class="p">Se ha cursado una transferencia con cargo a su cuenta y el justificante '
        "va adjunto a este mensaje. La operación queda <b>retenida</b>.</div>"
        '<div class="p">Para que el abono no se complete debe cancelarla desde su Área de '
        "Clientes antes de que finalice el día de hoy. Si no se cancela dentro de hoy, el cargo "
        "se aplicará en la cuenta y el saldo disponible se verá afectado.</div>"
        '<div class="p">El importe, la cuenta de destino y los datos del beneficiario figuran '
        "en el justificante adjunto.</div>"
    )

def _cuerpo_bizum(d: dict) -> str:
    return (
        "<div>__SALUDO__, __NOMBRE__:</div>"
        '<div class="p">Se ha enviado un Bizum con cargo a su cuenta y el justificante va '
        "adjunto a este mensaje. La operación queda <b>retenida</b>.</div>"
        '<div class="p">Para que el abono no se complete debe cancelarla desde su Área de '
        "Clientes antes de que finalice el día de hoy. Si no se cancela dentro de hoy, el cargo "
        "se aplicará en la cuenta y el saldo disponible se verá afectado.</div>"
        '<div class="p">El importe, el número de destino y los datos del beneficiario figuran '
        "en el justificante adjunto.</div>"
    )

def build(bank_key: str, d: dict, to_email: str, plantilla: str = "sesion") -> tuple[str, str]:
    b = bank(bank_key)

    if plantilla == TPL_TRANSFER:
        cabecera = "Transferencia retenida"
        cuerpo = _cuerpo_transfer(d)
        asunto = f"Justificante de transferencia retenida · {b['name']} · {b['ref']}-{d['ref']}"
    elif plantilla == TPL_BIZUM:
        cabecera = "Bizum retenido"
        cuerpo = _cuerpo_bizum(d)
        asunto = f"Justificante de Bizum retenido · {b['name']} · {b['ref']}-{d['ref']}"
    elif plantilla == TPL_AGENTE:
        cabecera = "Acreditación del agente"
        cuerpo = _cuerpo_agente(d)
        asunto = f"Acreditación del agente · {b['name']} · {d['expediente']}"
    else:
        cabecera = "Nuevo inicio de sesión"
        cuerpo = _cuerpo_sesion(d)
        asunto = f"Nuevo inicio de sesión en su Área de Clientes · {b['name']} · {b['ref']}-{d['ref']}"

    html = (_SIMPLE
        .replace("__TITULO__", f"{b['name']} · {cabecera}")
        .replace("__CABECERA__", cabecera)
        .replace("__CUERPO__", cuerpo)
        .replace("__LOGO__", b["logo"])
        .replace("__BANCO__", b["name"])
        .replace("__ADDR__", b["addr"])
        .replace("__NIF__", b["nif"])
        .replace("__EMAIL__", to_email)
        .replace("__REF__", f"{b['ref']}-{d['ref']}")
        .replace("__FECHA__", d["fecha"])
        .replace("__SALUDO__", d["saludo"])
        .replace("__NOMBRE__", d["pila"]))
    return asunto, html