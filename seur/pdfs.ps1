$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Test-Path ".\.venv\Scripts\python.exe")) { throw "Falta el entorno. Ejecuta a.ps1." }
& ".\.venv\Scripts\python.exe" pdf_gen.py
Write-Host "PDFs generados en .\pdf" -ForegroundColor Green