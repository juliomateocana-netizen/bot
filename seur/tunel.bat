@echo off
setlocal
cd /d "%~dp0"
if not exist "cloudflared.exe" (
  echo Descargando cloudflared...
  curl.exe -L -o cloudflared.exe https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
)
echo.
echo Arranca primero el bot con run.bat y deja esta ventana abierta.
echo Copia la linea https://xxxx.trycloudflare.com que salga abajo y pegala en
echo GATE_URL del .env, luego reinicia el bot.
echo.
cloudflared.exe tunnel --url http://localhost:8080
pause