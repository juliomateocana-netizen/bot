# bank-alert-bot

Local: run.bat -> /start -> subir Excel -> boton Campana
Local usa SMTP (Gmail, puerto 465).

La ubicacion del aviso es fija (Fuengirola, Malaga). En el envio individual
solo se piden correo, nombre y ciudad de la conexion anterior.

## IMPORTANTE: Render bloquea SMTP

Los servicios gratuitos de Render bloquean los puertos 25, 465 y 587.
Con SMTP a secas NUNCA se envia alli. Dos salidas:

A) Usar la API HTTP de Brevo (gratis, 300 correos/dia):
   1. Cuenta en brevo.com -> SMTP & API -> API Keys -> crear clave.
   2. Verificar el remitente en Senders.
   3. En Render: BREVO_API_KEY = la clave, FROM_EMAIL = el remitente verificado.
   Con BREVO_API_KEY presente el bot envia por API y se salta el SMTP.

B) Pasar el servicio a plan Starter (7 $/mes): los puertos SMTP dejan de
   estar bloqueados y el SMTP directo funciona.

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