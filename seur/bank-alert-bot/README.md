# bank-alert-bot

Arranque: run.bat. Configuracion de correo con /setup.

## Logo

El logo se descarga una vez a assets/logo_caixa.png y se incrusta en el correo
como imagen en linea (cid), asi que se ve aunque el cliente bloquee imagenes
externas. Si la descarga falla o no devuelve PNG, se dibuja uno al vuelo.

## Avatar del remitente

El circulo junto a "CaixaBank" NO es el logo del correo: es el avatar de la
cuenta remitente. Con @gmail.com solo se cambia poniendo foto de perfil a esa
cuenta de Google. Con dominio propio haria falta BIMI y DMARC.

## Regla: una sola instancia

Local y Render a la vez = mensajes repetidos. Para probar en local, suspende
Render.

## Render

Free bloquea SMTP: usa BREVO_API_KEY + FROM_EMAIL verificado, o plan Starter.