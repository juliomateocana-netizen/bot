@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" ( echo Falta .env & pause & exit /b 1 )
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)
".venv\Scripts\python.exe" -c "import telegram, reportlab, openpyxl, dotenv" >nul 2>&1
if errorlevel 1 ( ".venv\Scripts\python.exe" -m pip install -r requirements.txt )
echo Arrancando bot...
".venv\Scripts\python.exe" bot.py
pause