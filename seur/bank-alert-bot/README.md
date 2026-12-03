# bank-alert-bot

Local: run.bat -> /start -> subir Excel -> boton Campana

La ubicacion del aviso es fija (Fuengirola, Malaga). En el envio individual
solo se piden correo, nombre y ciudad de la conexion anterior.

## Render

1. Sube el repo a GitHub (sin .env).
2. Render -> New -> Web Service -> conecta el repo.
3. Runtime Python 3. Build: pip install -r requirements.txt. Start: python bot.py.
4. Environment: PYTHON_VERSION=3.12.6, BOT_TOKEN, SMTP_HOST, SMTP_PORT,
   SMTP_USER, SMTP_PASS, FROM_EMAIL, DELAY_SECONDS, CIUDAD_HABITUAL.
5. Deploy. Health check en /health.

Plan free: disco efimero (los leads se pierden al reiniciar) y el servicio
se duerme a los 15 min sin trafico. Ping externo cada 10 min a /health.
Plan de pago: descomenta el disco en render.yaml.