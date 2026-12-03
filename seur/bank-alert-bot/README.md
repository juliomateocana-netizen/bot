# bank-alert-bot

Arranque: run.bat. La configuracion de correo se hace con /setup dentro del bot.

## /setup

Paso 1: correo remitente. Paso 2: clave de Brevo (xkeysib-...) o contrasena
de aplicacion de Gmail. Se guarda en datos/ajustes.json y manda sobre el .env.
/diag muestra el estado. /cancelar sale.

## REGLA: una sola instancia

Telegram solo admite un getUpdates por token. Local y Render a la vez = mensajes
repartidos y repetidos. Para probar en local, suspende Render.

## Grupos

BotFather -> /mybots -> bot -> Bot Settings -> Group Privacy -> Turn off.

## Render

Free bloquea SMTP 25/465/587: usa BREVO_API_KEY + FROM_EMAIL verificado, o plan
Starter de 7 $/mes. En Render, ajustes.json se pierde al reiniciar (disco
efimero), asi que alli conviene tener las variables de entorno puestas.