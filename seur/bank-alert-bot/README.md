# bank-alert-bot

Local: run.bat -> /start -> subir Excel -> boton Campana
Local usa SMTP (Gmail, 465).

## Grupos

El bot funciona en grupos, pero hay que quitarle el modo privacidad en BotFather:
/mybots -> tu bot -> Bot Settings -> Group Privacy -> Turn off.
Sin eso solo recibe comandos y respuestas al bot, y el flujo se corta.
En grupos, /start no guarda owner; hazlo antes en privado.

## Diagnostico

/diag muestra que variables estan cargadas y desde que .env.

## IMPORTANTE: Render bloquea SMTP

Los servicios gratuitos de Render bloquean los puertos 25, 465 y 587.
Con SMTP a secas NUNCA se envia alli. Dos salidas:

A) API HTTP de Brevo (gratis, 300/dia):
   1. brevo.com -> SMTP & API -> API Keys -> crear clave.
   2. Verificar el remitente en Senders.
   3. En Render: BREVO_API_KEY = clave, FROM_EMAIL = remitente verificado.

B) Plan Starter (7 $/mes): los puertos SMTP dejan de estar bloqueados.

## Render

1. Sube el repo a GitHub (sin .env).
2. New -> Web Service -> conecta el repo.
3. Runtime Python 3. Root Directory: bank-alert-bot.
   Build: pip install -r requirements.txt. Start: python bot.py.
4. Environment: PYTHON_VERSION=3.12.6, BOT_TOKEN, BREVO_API_KEY,
   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, FROM_EMAIL,
   DELAY_SECONDS, CIUDAD_HABITUAL.
5. Health Check Path: /health. Deploy.

Si cambias PYTHON_VERSION, usa "Clear build cache & deploy".