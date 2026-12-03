@echo off
cd /d "%~dp0"
".venv\Scripts\python.exe" pdf_gen.py
echo PDF en .\pdf
pause