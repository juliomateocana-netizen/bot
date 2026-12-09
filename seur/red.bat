@echo off
cd /d "%~dp0"
echo == DNS ==
nslookup api.telegram.org
echo == TCP 443 ==
powershell -NoProfile -Command "Test-NetConnection api.telegram.org -Port 443 | Select-Object -ExpandProperty TcpTestSucceeded"
echo == HTTPS ==
curl.exe -sS -o NUL -w "HTTP %%{http_code}\n" https://api.telegram.org
echo == TLS con Python ==
".venv\Scripts\python.exe" -c "import socket,ssl;h='api.telegram.org';s=socket.create_connection((h,443),15);c=ssl.create_default_context();t=c.wrap_socket(s,server_hostname=h);print('TLS OK',t.version())"
pause