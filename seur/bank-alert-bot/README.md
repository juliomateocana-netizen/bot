# bank-alert-bot

Arranque: run.bat (pide la configuracion la primera vez y la guarda en .env)

## REGLA DE ORO: una sola instancia

Telegram solo admite un proceso haciendo getUpdates por token. Si corres el
bot en local y en Render a la vez, los mensajes se reparten entre los dos y
hay que repetirlos para que los pille el que tiene el flujo.
Para probar en local, para el servicio de Render.

## Grupos

BotFather -> /mybots -> tu bot -> Bot Settings -> Group Privacy -> Turn off.
Sin eso el bot no recibe texto normal en grupos y el flujo se corta.
Haz /start en privado antes, para que quede guardado el propietario.

## Diagnostico

/diag muestra que variables hay cargadas. /cancelar sale de un envio.

## Render

Los servicios gratuitos bloquean los puertos SMTP 25, 465 y 587.
O usas BREVO_API_KEY (gratis, 300/dia, remitente verificado en Brevo)
o pasas a plan Starter de 7 $/mes.

1. Repo a GitHub sin .env.
2. New -> Web Service. Runtime Python 3. Root Directory: bank-alert-bot.
   Build: pip install -r requirements.txt. Start: python bot.py.
3. Environment: PYTHON_VERSION=3.12.6, BOT_TOKEN, BREVO_API_KEY,
   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, FROM_EMAIL,
   DELAY_SECONDS, CIUDAD_HABITUAL.
4. Health Check Path: /health.