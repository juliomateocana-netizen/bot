@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)
".venv\Scripts\python.exe" -c "import telegram, reportlab, openpyxl, dotenv, aiohttp, PIL" >nul 2>&1
if errorlevel 1 ( ".venv\Scripts\python.exe" -m pip install -r requirements.txt )
".venv\Scripts\python.exe" preparar.py
if errorlevel 1 ( echo Fallo la configuracion & pause & exit /b 1 )
echo Arrancando bot...
".venv\Scripts\python.exe" bot.py
pause