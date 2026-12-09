"""Servidor del panel (Mini App) y salud.

Sirve /app/<secreto>: panel dentro de Telegram. /health para el hosting.
El panel inyecta un update real en la cola del bot, asi que todo se comporta
igual que escrito en el chat.
"""
import asyncio, html, json, threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from telegram import Update, Message, Chat, User
import config

APP = None
LOOP = None
_UID = 1

_APP = """<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<title>Panel</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
 *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
 body{margin:0;padding:14px 14px 26px 14px;font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif;
      background:var(--bg);color:var(--fg);font-size:14px}
 h1{font-size:19px;margin:2px 0 4px}
 .sub{font-size:12.5px;color:var(--hint);margin:0 0 16px}
 h2{font-size:11.5px;letter-spacing:.6px;text-transform:uppercase;color:var(--hint);
    margin:20px 0 9px}
 .card{background:var(--card);border:1px solid var(--line);border-radius:12px;
       padding:12px 12px 11px 12px;margin-bottom:10px}
 .card.mtto{opacity:.55}
 .bco{display:flex;align-items:center;gap:8px;margin-bottom:10px}
 .dot{width:9px;height:9px;border-radius:50%;flex:0 0 auto}
 .nm{font-weight:600;font-size:14.5px}
 .tag{font-size:10.5px;color:var(--hint);margin-left:auto}
 .grid{display:grid;grid-template-columns:1fr 1fr;gap:7px}
 button{font:inherit;border:0;border-radius:9px;padding:12px 8px;cursor:pointer;
        background:var(--btn);color:var(--btnfg);text-align:center;line-height:1.25}
 button:active{opacity:.72}
 button.b{font-weight:600}
 button.g{background:var(--btn2);color:var(--fg)}
 .list button{display:block;width:100%;text-align:left;margin-bottom:7px;background:var(--btn2);
              color:var(--fg);padding:13px 14px}
 .list button b{display:block;font-size:14px}
 .list button span{font-size:11.5px;color:var(--hint)}
 .ft{font-size:11px;color:var(--hint);margin-top:22px;line-height:1.6}
 #toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#111;
        color:#fff;font-size:12.5px;padding:9px 14px;border-radius:20px;opacity:0;
        transition:opacity .18s;pointer-events:none;max-width:88%}
 #toast.on{opacity:.94}
</style>
</head>
<body>
<h1>Panel</h1>
<p class="sub">Elige banco y documento. Las opciones abren el flujo en el chat.</p>

<h2>Documentos</h2>
__TARJETAS__

<h2>Sistema</h2>
<div class="list">
  <button onclick="go('probar')"><b>Probar salida de correo</b><span>DNS, TCP, TLS y clave por banco</span></button>
  <button onclick="go('diag')"><b>Estado</b><span>Remitentes, claves y bancos</span></button>
  <button onclick="go('leads')"><b>Base de leads</b><span>Descargar la cartera en txt</span></button>
  <button onclick="go('usuarios')"><b>Usuarios con acceso</b><span>Lista y caducidad</span></button>
  <button onclick="go('setup')"><b>Remitente y clave</b><span>Configurar un banco</span></button>
  <button onclick="go('inicio')"><b>Menú del chat</b><span>Abrir el panel de siempre</span></button>
</div>

<p class="ft">El panel se cierra con la cruz. Lo que pulses aparece en el chat y sigue su curso normal.</p>
<div id="toast"></div>

<script>
var tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
var chat = 0, alias = "";

function tema(){
  var p = (tg && tg.themeParams) || {};
  var oscuro = !!(tg && tg.colorScheme === "dark");
  var r = document.documentElement.style;
  r.setProperty("--bg", p.bg_color || (oscuro ? "#17212b" : "#ffffff"));
  r.setProperty("--fg", p.text_color || (oscuro ? "#ffffff" : "#1f2328"));
  r.setProperty("--hint", p.hint_color || (oscuro ? "#93a4b2" : "#7b858c"));
  r.setProperty("--card", p.secondary_bg_color || (oscuro ? "#1e2a35" : "#f7fafc"));
  r.setProperty("--line", oscuro ? "#2b3a46" : "#e3e8ec");
  r.setProperty("--btn", p.button_color || "#1a4fbf");
  r.setProperty("--btnfg", p.button_text_color || "#ffffff");
  r.setProperty("--btn2", p.secondary_bg_color || (oscuro ? "#25333f" : "#eef2f6"));
}

function toast(t){
  var el = document.getElementById("toast");
  el.textContent = t; el.classList.add("on");
  setTimeout(function(){ el.classList.remove("on"); }, 1800);
}

function go(accion, banco){
  if(!chat){ toast("Abre el panel desde el bot"); return; }
  if(tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred("light");
  fetch(location.pathname + "/accion", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({chat: chat, alias: alias, accion: accion, banco: banco || ""})
  }).then(function(r){
    if(r.status === 403) { toast("Acceso denegado"); return; }
    if(!r.ok) throw new Error("HTTP " + r.status);
    toast("Enviado al chat");
    if(tg) tg.close();
  }).catch(function(e){ toast("Fallo: " + e.message); });
}

(function(){
  tema();
  if(tg){
    tg.ready(); tg.expand();
    if(tg.setHeaderColor) try{ tg.setHeaderColor("secondary_bg_color"); }catch(e){}
    if(tg.onEvent) tg.onEvent("themeChanged", tema);
    var u = (tg.initDataUnsafe && tg.initDataUnsafe.user) || {};
    chat = u.id || 0;
    alias = u.username || "";
  }
})();
</script>
</body>
</html>"""

def _tarjetas() -> str:
    e = html.escape
    trozos = []
    for k, b in config.BANKS.items():
        mant = config.en_mantenimiento(k)
        clase = "card mtto" if mant else "card"
        etiqueta = " · mantenimiento" if mant else ""
        trozos.append(f"""<div class="{clase}">
  <div class="bco">
    <span class="dot" style="background:{b['color']}"></span>
    <span class="nm">{e(b['name'])}</span>
    <span class="tag">{e(b['ref'])}{etiqueta}</span>
  </div>
  <div class="grid">
    <button class="g" onclick="go('ver','{k}')">Vista previa</button>
    <button class="b" onclick="go('uno','{k}')">Enviar</button>
  </div>
</div>""")
    return "\n".join(trozos)

def _app() -> str:
    return _APP.replace("__TARJETAS__", _tarjetas())

def _despachar(chat: int, alias: str, accion: str, banco: str) -> bool:
    """Inyecta un update real en la cola del bot, como si el usuario escribiera."""
    global _UID
    if APP is None or LOOP is None or not chat:
        return False
    texto = " ".join(x for x in ("/app", accion or "inicio", banco) if x)
    try:
        _UID += 1
        usuario = User(id=chat, first_name="Panel", is_bot=False,
                       username=alias or None)
        mensaje = Message(message_id=_UID, date=datetime.now(),
                          chat=Chat(id=chat, type="private"),
                          from_user=usuario, text=texto)
        update = Update(update_id=_UID, message=mensaje)

        async def _poner():
            await APP.update_queue.put(update)

        asyncio.run_coroutine_threadsafe(_poner(), LOOP).result(timeout=12)
        return True
    except Exception as ex:
        print("despachar:", ex)
        return False

class H(BaseHTTPRequestHandler):
    server_version = "gate"

    def log_message(self, *a):
        pass

    def _html(self, codigo: int, cuerpo: str) -> None:
        b = cuerpo.encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def _json(self, codigo: int, datos: dict) -> None:
        b = json.dumps(datos, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        ruta = self.path.split("?")[0].rstrip("/") or "/"

        if ruta == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"ok")
            return

        if ruta == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return

        if ruta.startswith("/app/"):
            partes = ruta.split("/")
            if len(partes) < 3 or partes[2] != config.puerta_secreto():
                return self._html(403, "<h3>403</h3>")
            return self._html(200, _app())

        return self._html(404, "<h3>404</h3>")

    def do_POST(self):
        ruta = self.path.split("?")[0].rstrip("/")
        if not (ruta.startswith("/app/") and ruta.endswith("/accion")):
            return self._html(404, "")
        partes = ruta.split("/")
        if len(partes) < 4 or partes[2] != config.puerta_secreto():
            return self._json(403, {"ok": False})
        try:
            largo = int(self.headers.get("Content-Length") or 0)
            datos = json.loads(self.rfile.read(min(largo, 4000)).decode("utf-8", "replace"))
        except Exception:
            datos = {}
        chat = datos.get("chat")
        chat = int(chat) if str(chat).lstrip("-").isdigit() else 0
        alias = str(datos.get("alias") or "")
        if not config.permitido(chat, alias):
            return self._json(403, {"ok": False, "motivo": "denegado"})
        ok = _despachar(chat, alias, str(datos.get("accion") or "inicio"),
                        str(datos.get("banco") or ""))
        return self._json(200 if ok else 503, {"ok": ok})

def servir(puerto: int) -> None:
    ThreadingHTTPServer.allow_reuse_address = True
    try:
        with ThreadingHTTPServer(("", puerto), H) as s:
            s.serve_forever()
    except Exception as ex:
        print("puerta:", ex)