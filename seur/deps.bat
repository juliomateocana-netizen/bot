@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" ( python -m venv .venv )
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install "httpx>=0.27,<0.28"
".venv\Scripts\python.exe" -m pip install -r requirements.txt
".venv\Scripts\python.exe" -c "import telegram, reportlab, openpyxl, dotenv, PIL; print('OK')"
pause