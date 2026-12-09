@echo off
cd /d "%~dp0"
echo == IPv4 ==
".venv\Scripts\python.exe" -c "import socket;print(socket.gethostbyname('smtp.gmail.com'))"
echo == IPv6 ==
".venv\Scripts\python.exe" -c "import socket;print(socket.getaddrinfo('smtp.gmail.com',0,socket.AF_INET6,socket.SOCK_STREAM)[0][4][0])"
echo == puertos por IPv4 ==
".venv\Scripts\python.exe" -c "import socket;h=socket.gethostbyname('smtp.gmail.com');[print(p,'ok') if (lambda s:(s.close(),1))(socket.create_connection((h,p),8)) else 0 for p in (587,465,25)]"
echo == AUTH ==
".venv\Scripts\python.exe" -c "import smtplib,ssl,os,re;from dotenv import load_dotenv;load_dotenv();u=os.getenv('SMTP_USER','');p=re.sub(r'\s','',os.getenv('SMTP_PASS',''));c=ssl.create_default_context();s=smtplib.SMTP('smtp.gmail.com',587,timeout=20);s.ehlo();s.starttls(context=c);s.ehlo();s.login(u,p);print('AUTH OK');s.quit()"
pause