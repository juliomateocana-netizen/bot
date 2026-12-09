import asyncio, html, json, os, re, secrets, socket, threading, time
from telegram import (Update, InlineKeyboardButton, InlineKeyboardMarkup, ForceReply,
                      MenuButtonWebApp, WebAppInfo)
from telegram.error import Conflict, NetworkError
from telegram.ext import (Application, CommandHandler, CallbackQueryHandler,
                          MessageHandler, ContextTypes, filters, TypeHandler,
                          ApplicationHandlerStop)
import config, datagen, templates, pdf_gen, mailer, leads, gate
from config import BANK_KEY, BANKS, PLANTILLAS, PREVIEW_DIR

LINEA = "━━━━━━━━━━━━━━━━━━━━"
RE_IBAN = re.compile(r"^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$")
DENEGADO = "Acceso denegado. Introduzca código de vinculación."

def esc(v) -> str:
    return html.escape(str(v if v not in (None, "") else "—"))

def cabecera(titulo: str) -> str:
    return f"<b>{titulo}</b>\n<code>{LINEA}</code>"

def ficha(r: dict) -> str:
    return (
        cabecera("FICHA DEL LEAD") + "\n"
        f"<b>Nombre</b>  {esc(r.get('nombre'))} {esc(r.get('apellidos'))}\n"
        f"<b>Lead</b>  <code>{esc(r.get('nlead'))}</code>   <b>Alta</b>  {esc(r.get('fecha_alta'))}\n"
        f"<b>DNI</b>  <code>{esc(r.get('dni'))}</code>   <b>Nac.</b>  {esc(r.get('nacimiento'))}\n"
        f"<b>Teléfono</b>  <code>{esc(r.get('telefono'))}</code>\n"
        f"<b>Email</b>  <code>{esc(r.get('email'))}</code>\n"
        f"<b>Dirección</b>  {esc(r.get('direccion'))}\n"
        f"<b>CP / Ciudad</b>  {esc(r.get('cp'))} {esc(r.get('ciudad'))}\n"
        f"<b>Provincia</b>  {esc(r.get('provincia'))}\n"
        f"<b>Producto</b>  {esc(r.get('producto'))}"
    )

def etiqueta_banco(k: str) -> str:
    b = BANKS[k]
    return f"🔒 {b['short']}" if config.en_mantenimiento(k) else b["short"]

def kb_bancos(accion: str):
    """Solo los bancos operativos: el bloqueado no se puede elegir."""
    return InlineKeyboardMarkup([
        [InlineKeyboardButton(etiqueta_banco(k), callback_data=f"{accion}:{k}")]
        for k in config.activos()])

def kb_plantillas(accion: str, banco: str):
    return InlineKeyboardMarkup([
        [InlineKeyboardButton(p["short"], callback_data=f"{accion}:{banco}:{k}")]
        for k, p in PLANTILLAS.items()])

def boton_app() -> InlineKeyboardButton | None:
    url = config.app_url()
    return InlineKeyboardButton("📱  Abrir panel", web_app=WebAppInfo(url=url)) if url else None

def kb_app():
    """Teclado con el boton de la app, o None si no hay URL publica."""
    b = boton_app()
    return InlineKeyboardMarkup([[b]]) if b else None

def kb_acciones(bank_key: str = BANK_KEY):
    filas = [
        [InlineKeyboardButton("✉️  Enviar a un correo", callback_data="one")],
        [InlineKeyboardButton("👁  Vistas previas", callback_data="ver"),
         InlineKeyboardButton("🗂  Base de leads", callback_data="leads")],
    ]
    b = boton_app()
    if b:
        filas.append([b])
    return InlineKeyboardMarkup(filas)

def kb_banco(k: str):
    return InlineKeyboardMarkup([
        [InlineKeyboardButton("Aviso de inicio de sesión", callback_data=f"u:{k}")],
        [InlineKeyboardButton("Ficha del agente", callback_data=f"a:{k}")],
        [InlineKeyboardButton("Transferencia retenida", callback_data=f"t:{k}")],
        [InlineKeyboardButton("Bizum retenido", callback_data=f"z:{k}")],
        [InlineKeyboardButton("Volver", callback_data="home")]])

def kb_inicio():
    """Menu de arranque: los cuatro bancos en rejilla y el panel debajo."""
    def btn(k: str, emoji: str) -> InlineKeyboardButton:
        texto = f"{emoji}  {BANKS[k]['short']}"
        if config.en_mantenimiento(k):
            texto += "  🔒"
        return InlineKeyboardButton(texto, callback_data=f"b:{k}")

    filas = [
        [btn("caixabank", "🏦"), btn("santander", "🔴")],
        [btn("kutxabank", "🟠"), btn("unicaja", "🟢")],
    ]
    b = boton_app()
    if b:
        filas.append([b])
    return InlineKeyboardMarkup(filas)

# ------------------------------------------------------------- mensajes
async def borrar(ctx: ContextTypes.DEFAULT_TYPE, chat_id: int, mid: int | None) -> None:
    if not mid:
        return
    try:
        await ctx.bot.delete_message(chat_id, mid)
    except Exception:
        pass

async def pedir(ctx: ContextTypes.DEFAULT_TYPE, chat_id: int, f: dict, texto: str,
                kb=None) -> None:
    """Borra el paso anterior, manda el nuevo y guarda su id para el siguiente."""
    await borrar(ctx, chat_id, f.get("prompt"))
    try:
        m = await ctx.bot.send_message(chat_id, texto, parse_mode="HTML", reply_markup=kb)
    except Exception:
        return
    f["prompt"] = m.message_id
    actualizar_flujo(chat_id, f)

def _flujos() -> dict:
    try:
        return json.loads(config.FLUJO_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}

def _guardar_flujos(d: dict) -> None:
    try:
        config.FLUJO_FILE.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass

def poner_flujo(chat_id: int, uid: int, datos: dict) -> dict:
    d = _flujos()
    datos["uid"] = uid
    d[str(chat_id)] = datos
    _guardar_flujos(d)
    return datos

def flujo_de(chat_id: int, uid: int) -> dict | None:
    f = _flujos().get(str(chat_id))
    return f if f and f.get("uid") == uid else None

def actualizar_flujo(chat_id: int, datos: dict) -> None:
    d = _flujos()
    d[str(chat_id)] = datos
    _guardar_flujos(d)

def borrar_flujo(chat_id: int) -> None:
    d = _flujos()
    d.pop(str(chat_id), None)
    _guardar_flujos(d)

# --------------------------------------------------------------- reintentos
def _reintentos() -> dict:
    try:
        return json.loads(config.REINTENTOS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}

def guardar_reintento(datos: dict) -> str:
    tok = secrets.token_hex(4)
    d = _reintentos()
    d[tok] = datos
    for k in list(d)[:-30]:
        d.pop(k, None)
    try:
        config.REINTENTOS_FILE.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    return tok

def leer_reintento(tok: str) -> dict | None:
    return _reintentos().get(tok)

# ------------------------------------------------------------------ puerta
async def guard(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    """Lista de permitidos. Sin /add no se pasa de aqui."""
    u = update.effective_user
    if u is None:
        return
    if config.owner_id() == 0 and update.effective_chat and update.effective_chat.type == "private":
        config.save_owner(u.id)
        return
    if config.permitido(u.id, u.username):
        config.recordar_id(u.id, u.username)
        return
    if update.effective_message:
        await update.effective_message.reply_text(DENEGADO)
    raise ApplicationHandlerStop

# ------------------------------------------------------------------ red
def _proxy() -> str | None:
    for n in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy"):
        v = (os.environ.get(n) or "").strip()
        if v:
            return v
    return None

def _probar_red() -> bool:
    host = "api.telegram.org"
    try:
        with socket.create_connection((host, 443), timeout=15) as s:
            print(f"TCP {host}:443 OK")
            import ssl
            ctx = ssl.create_default_context()
            with ctx.wrap_socket(s, server_hostname=host) as t:
                print("TLS OK ·", t.version())
        return True
    except Exception as ex:
        print(f"Fallo en {host}:443 -> {type(ex).__name__}: {ex}")
        return False

def _preflight() -> None:
    try:
        import httpx
        print("httpx", httpx.__version__)
    except Exception:
        pass
    try:
        print("api.telegram.org ->", socket.gethostbyname("api.telegram.org"))
    except Exception as ex:
        print("Aviso: no resuelvo api.telegram.org:", ex)
    print("Proxy:", _proxy() or "ninguno")
    if not _probar_red():
        print("Revisa firewall, antivirus con escaneo HTTPS, VPN o cambia de red.")

def _construir():
    b = (Application.builder().token(config.BOT_TOKEN)
         .base_url(os.environ.get("TELEGRAM_API_BASE", "https://api.telegram.org/bot"))
         .post_init(_init))
    for nombre, valor in (("connect_timeout", 20), ("read_timeout", 30), ("write_timeout", 30)):
        if hasattr(b, nombre):
            b = getattr(b, nombre)(valor)
    proxy = _proxy()
    if proxy and hasattr(b, "proxy"):
        b = b.proxy(proxy)
        if hasattr(b, "get_updates_proxy"):
            b = b.get_updates_proxy(proxy)
    return b.build()

def _handlers(app) -> None:
    app.add_handler(TypeHandler(Update, guard), group=-1)
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("app", cmd_app))
    app.add_handler(CommandHandler("add", cmd_add))
    app.add_handler(CommandHandler("del", cmd_del))
    app.add_handler(CommandHandler("lista", cmd_lista))
    app.add_handler(CommandHandler("bancos", cmd_bancos))
    app.add_handler(CommandHandler("setup", cmd_setup))
    app.add_handler(CommandHandler("info", cmd_info))
    app.add_handler(CommandHandler("leads", cmd_leads))
    app.add_handler(CommandHandler("vaciar", cmd_vaciar))
    app.add_handler(CommandHandler("cancelar", cmd_cancelar))
    app.add_handler(CommandHandler("diag", cmd_diag))
    app.add_handler(CommandHandler("probar", cmd_probar))
    app.add_handler(CallbackQueryHandler(actions,
        pattern=r"^(one|html|leads|prev|prevt|uno|unot|cfg|ver|b|u|a|t|z|rey)(:.+)?$"))
    app.add_handler(MessageHandler(filters.Document.ALL, on_doc))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, on_text))
    app.add_error_handler(_errores)

def _arrancar(app) -> None:
    try:
        app.run_polling(drop_pending_updates=True, allowed_updates=Update.ALL_TYPES,
                        bootstrap_retries=0)
    except TypeError:
        app.run_polling(drop_pending_updates=True, allowed_updates=Update.ALL_TYPES)

# ------------------------------------------------------------------ arranque
async def _preview(msg, bank_key: str = BANK_KEY, plantilla: str = config.TPL_SESION):
    demo = {"nombre": "Cliente", "apellidos": "de Muestra",
            "titular": "Cliente de Muestra",
            "iban": "ES9121000418450200051332",
            "iban_benef": "ES7600491500051234567892",
            "benef": "María López Serrano", "importe": 1250.4,
            "tel_tit": "612345678", "tel_benef": "698765432", "_tok": "muestra1"}
    d = datagen.build(bank_key, demo)
    pdf = pdf_gen.build_pdf(bank_key, d, plantilla)
    _, html_ = templates.build(bank_key, d, "muestra@ejemplo.com", plantilla)
    (PREVIEW_DIR / f"{plantilla}_{bank_key}.html").write_text(html_, encoding="utf-8")
    b = config.bank(bank_key)
    estado = " · MANTENIMIENTO" if config.en_mantenimiento(bank_key) else ""
    caption = (
        cabecera(f"{b['name'].upper()} · {PLANTILLAS[plantilla]['name'].upper()}") + "\n"
        f"Origen: {d['ciudad']} · {d['dispositivo']}\n"
        f"Remitente: {config.credenciales(bank_key)['from_email'] or 'sin definir'}{estado}\n"
        "Elige una acción:"
    )
    with open(pdf, "rb") as f:
        await msg.reply_document(f, filename=f"muestra_{plantilla}_{bank_key}.pdf",
                                 caption=caption, parse_mode="HTML",
                                 reply_markup=kb_acciones(bank_key))

async def _init(app):
    try:
        me = await app.bot.get_me()
        config.save_bot_username(me.username)
        print(f"Bot @{me.username} listo")
    except Exception as ex:
        print("Aviso: no pude leer el perfil del bot:", ex)

    url = config.app_url()
    if url:
        try:
            await app.bot.set_chat_menu_button(
                menu_button=MenuButtonWebApp(text="Abrir panel", web_app=WebAppInfo(url=url)))
            print("Menu de la app:", url)
        except Exception as ex:
            print("No pude poner el menu de la app:", ex)
    else:
        print("App sin URL. Arranca tunel.bat y pon la https en GATE_URL del .env")

    for k in BANKS:
        print(f"  {k}: {config.estado_banco(k)}")
    d = config.lista_permitidos()
    print(f"Permitidos: {len(d['ids'])} id · {len(d['nombres'])} nombre")

async def _errores(update: object, ctx: ContextTypes.DEFAULT_TYPE):
    ex = ctx.error
    if isinstance(ex, Conflict):
        print("CONFLICTO: otra instancia del bot con el mismo token.")
        return
    print("ERROR:", type(ex).__name__, ex)

async def start(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    chat = update.effective_chat
    if chat and chat.type == "private" and not config.owner_id():
        config.save_owner(chat.id)

    if ctx.args and ctx.args[0].startswith("agenda_"):
        tok = ctx.args[0].split("_", 1)[1]
        lead = leads.por_token(tok)
        await update.message.reply_text(
            "Llamada agendada. Un agente te contactará en los próximos minutos al teléfono "
            "que tenemos registrado.")
        owner = config.owner_id()
        if lead and owner:
            try:
                await ctx.bot.send_message(
                    owner,
                    cabecera("LLAMADA AGENDADA") + "\n"
                    "Le ha dado a «Agendar llamada»\n" + ficha(lead),
                    parse_mode="HTML")
            except Exception as e:
                print("owner notify:", e)
        return

    borrar_flujo(update.effective_chat.id)
    db = leads.load()
    con_correo = len(leads.con_email())
    es_dueno = update.effective_user and update.effective_user.id == config.owner_id()
    ayuda = ("\n<code>/add</code> · <code>/del</code> · <code>/lista</code>  accesos"
             if es_dueno else "")

    await update.message.reply_text(
        "<b>MASIVEMAIL</b>\n"
        "<i>by @joelempre</i>\n"
        f"<code>{LINEA}</code>\n"
        "Avisos bancarios con justificante en PDF adjunto.\n\n"
        f"<b>{len(db)}</b> leads  ·  <b>{con_correo}</b> con correo\n"
        "Elige el banco:\n\n"
        "<code>/leads</code>  base   <code>/info</code>  ficha   <code>/diag</code>  estado"
        + ayuda,
        parse_mode="HTML", reply_markup=kb_inicio())

async def cmd_add(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    if update.effective_user.id != config.owner_id():
        return await update.message.reply_text("Solo el dueño puede dar acceso.")
    if not ctx.args:
        return await update.message.reply_text(
            "Uso: <code>/add @usuario</code> o <code>/add 123456789</code>", parse_mode="HTML")
    valor = ctx.args[0].strip().lstrip("@")
    if not valor:
        return await update.message.reply_text("Valor no válido.")

    chat_id = update.effective_chat.id
    f = poner_flujo(chat_id, update.effective_user.id, {"step": "add_dias", "valor": valor})
    await pedir(ctx, chat_id, f,
        cabecera("NUEVO ACCESO") + "\n"
        f"Usuario  <code>{esc(valor)}</code>\n\n"
        "¿Cuántos <b>días</b> de acceso? Escribe solo el número (1 a 3650).",
        ForceReply())

async def cmd_del(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    if update.effective_user.id != config.owner_id():
        return await update.message.reply_text("Solo el dueño puede quitarlo.")
    if not ctx.args:
        return await update.message.reply_text("Uso: <code>/del @usuario</code>", parse_mode="HTML")
    v = ctx.args[0].strip().lstrip("@")
    if v.lower() == (update.effective_user.username or "").lower():
        return await update.message.reply_text("No te quites a ti mismo, eres el dueño.")

    # Se revoca siempre: nombre, id vinculado y caducidad.
    tenia = config.permitido(None, v) or v.isdigit()
    config.quitar_permitido(v)
    if tenia:
        await update.message.reply_text(
            f"<b>Acceso revocado</b> a <code>{esc(v)}</code>.\n"
            "Ya no puede usar el bot.", parse_mode="HTML")
    else:
        await update.message.reply_text(
            f"<code>{esc(v)}</code> no estaba en la lista, pero queda limpio.",
            parse_mode="HTML")

async def cmd_lista(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    if update.effective_user.id != config.owner_id():
        return await update.message.reply_text("Solo el dueño puede verla.")
    d = config.lista_permitidos()
    dueno = config.owner_id()
    lineas = [cabecera("ACCESOS"), f"Dueño  <code>{dueno}</code>", ""]
    if d["nombres"]:
        lineas.append("<b>Nombres</b>")
        for n in d["nombres"]:
            dias = config.dias_restantes(n)
            texto = f"@<code>{esc(n)}</code>"
            if dias is not None:
                texto += f" · <b>{dias} d</b> · hasta {config.hasta_cuando(n)}"
            lineas.append(texto)
    if d["ids"]:
        lineas.append("<b>Ids</b>")
        for i in d["ids"]:
            dias = config.dias_restantes(str(i))
            texto = f"<code>{i}</code>"
            if dias is not None:
                texto += f" · <b>{dias} d</b> · hasta {config.hasta_cuando(str(i))}"
            lineas.append(texto)
    if not d["nombres"] and not d["ids"]:
        lineas.append("Nadie más. Usa <code>/add @usuario</code>.")
    await update.message.reply_text("\n".join(lineas), parse_mode="HTML")

async def cmd_app(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    """Destino de la Mini App: /app <accion> [banco]."""
    if not ctx.args:
        return await update.message.reply_text(
            cabecera("PANEL") + "\nAbre el panel o usa los comandos del chat.",
            parse_mode="HTML", reply_markup=kb_app())

    accion = ctx.args[0].lower()
    banco = ctx.args[1].lower() if len(ctx.args) > 1 else BANK_KEY
    if banco not in BANKS:
        banco = BANK_KEY

    if accion == "inicio":
        return await start(update, ctx)
    if accion == "probar":
        return await cmd_probar(update, ctx)
    if accion == "diag":
        return await cmd_diag(update, ctx)
    if accion == "leads":
        return await cmd_leads(update, ctx)
    if accion == "usuarios":
        return await cmd_lista(update, ctx)
    if accion == "setup":
        return await cmd_setup(update, ctx)

    if accion in ("ver", "uno") and config.en_mantenimiento(banco):
        return await update.message.reply_text(
            f"🔒 <b>{BANKS[banco]['name']} está en mantenimiento.</b>\n"
            "Ahora mismo no se puede usar.", parse_mode="HTML")

    if accion == "ver":
        await update.message.reply_text(
            cabecera(f"VISTAS PREVIAS · {BANKS[banco]['name'].upper()}") + "\n¿Qué plantilla?",
            parse_mode="HTML", reply_markup=kb_plantillas("prevt", banco))
        return
    if accion == "uno":
        return await _pedir_email(ctx, update.effective_chat.id, update.effective_user.id,
                                  banco, config.TPL_SESION)

async def _pedir_email(ctx, chat_id: int, uid: int, banco: str, plantilla: str):
    if config.en_mantenimiento(banco):
        return
    f = poner_flujo(chat_id, uid, {"step": "email", "banco": banco, "plantilla": plantilla})
    cred = config.credenciales(banco)
    extra = "" if config.pide_ciudad(plantilla) else "\n<i>Solo informativa: no se pedirá ciudad.</i>"
    await pedir(ctx, chat_id, f,
        cabecera(f"ENVÍO · {BANKS[banco]['name'].upper()} · {PLANTILLAS[plantilla]['name'].upper()}") + "\n"
        f"Desde  <code>{esc(cred['from_email'] or 'sin definir')}</code>\n"
        "Escribe el <b>correo destino</b>:" + extra,
        ForceReply())

async def cmd_bancos(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        cabecera("VISTAS PREVIAS") + "\nElige el banco:",
        parse_mode="HTML", reply_markup=kb_bancos("prev"))

async def cmd_setup(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        cabecera("CONFIGURAR REMITENTE") + "\n¿De qué banco?",
        parse_mode="HTML", reply_markup=kb_bancos("cfg"))

async def cmd_diag(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(f"<code>{esc(config.diagnostico())}</code>",
                                    parse_mode="HTML")

async def cmd_probar(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    m = await update.message.reply_text("Probando la salida de correo…")
    partes = []
    for k in BANKS:
        informe = await asyncio.to_thread(mailer.probar_smtp, k)
        partes.append(f"<b>{BANKS[k]['name']}</b>\n<code>{esc(informe)}</code>")
    await m.edit_text(
        cabecera("PRUEBA DE SALIDA") + "\n" + "\n\n".join(partes) + "\n\n" + esc(mailer.AVISO_RED),
        parse_mode="HTML")

async def cmd_cancelar(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    f = flujo_de(update.effective_chat.id, update.effective_user.id)
    if f:
        await borrar(ctx, update.effective_chat.id, f.get("prompt"))
    borrar_flujo(update.effective_chat.id)
    await update.message.reply_text("Cancelado.")

async def on_doc(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    doc = update.message.document
    if not doc:
        return
    nombre = doc.file_name or ""
    if not nombre.lower().endswith((".xlsx", ".xlsm", ".csv")):
        return await update.message.reply_text("Formato no válido. Sube <b>.xlsx</b> o <b>.csv</b>.",
                                               parse_mode="HTML")
    m = await update.message.reply_text("Procesando archivo…")
    tmp = config.DATA_DIR / f"import_{nombre}"
    f = await doc.get_file()
    await f.download_to_drive(tmp)
    try:
        r = leads.import_file(tmp)
    except Exception as e:
        return await m.edit_text(f"<b>Error</b>\n<code>{esc(e)}</code>", parse_mode="HTML")
    txt = leads.export_txt()
    await m.edit_text(
        cabecera("IMPORTACIÓN COMPLETADA") + "\n"
        f"Nuevos  <b>{r['nuevos']}</b>\n"
        f"Actualizados  <b>{r['actualizados']}</b>\n"
        f"Descartados  <b>{r['descartados']}</b>\n"
        f"Total en base  <b>{r['total']}</b>",
        parse_mode="HTML")
    with open(txt, "rb") as fh:
        await update.message.reply_document(fh, filename="leads.txt",
            caption="Base ordenada. Usa <code>/info teléfono</code> para una ficha.",
            parse_mode="HTML")

async def cmd_leads(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    db = leads.load()
    if not db:
        return await update.message.reply_text("No hay leads. Sube un Excel.")
    txt = leads.export_txt()
    with open(txt, "rb") as fh:
        await update.message.reply_document(fh, filename="leads.txt",
            caption=f"<b>Base</b> · {len(db)} registros · {len(leads.con_email())} con email",
            parse_mode="HTML")

async def cmd_info(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    if not ctx.args:
        return await update.message.reply_text(
            "Uso: <code>/info 600112233</code> (también DNI, nº lead o email)", parse_mode="HTML")
    res = leads.buscar(" ".join(ctx.args))
    if not res:
        return await update.message.reply_text("Sin resultados.")
    for r in res[:5]:
        await update.message.reply_text(ficha(r), parse_mode="HTML")

async def cmd_vaciar(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(f"<b>Base borrada</b> · {leads.vaciar()} registros",
                                    parse_mode="HTML")

def _partes(q) -> list[str]:
    return (q.data or "").split(":")

async def actions(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query; await q.answer()
    p = _partes(q)
    accion = p[0]
    chat_id = q.message.chat_id
    uid = q.from_user.id

    # El mensaje con los botones desaparece y se sustituye por el paso siguiente.
    try:
        await q.message.delete()
    except Exception:
        pass

    if accion == "home":
        return await ctx.bot.send_message(chat_id, "Elige el banco:",
                                          reply_markup=kb_bancos("b"))

    if accion == "rey" and len(p) > 1:
        datos = leer_reintento(p[1])
        if not datos:
            return await ctx.bot.send_message(chat_id, "Ese reintento ya no está guardado.")
        return await _enviar(ctx, chat_id, uid, datos, reintento=True)

    if accion == "leads":
        return await cmd_leads(update, ctx)

    if accion == "ver":
        return await ctx.bot.send_message(
            chat_id, cabecera("VISTAS PREVIAS") + "\nElige el banco:",
            parse_mode="HTML", reply_markup=kb_bancos("prev"))

    if accion == "prev" and len(p) > 1:
        return await ctx.bot.send_message(
            chat_id, f"<b>{BANKS[p[1]]['name']}</b> · ¿qué plantilla?",
            parse_mode="HTML", reply_markup=kb_plantillas("prevt", p[1]))

    if accion == "prevt" and len(p) > 2:
        return await _preview(q.message, p[1], p[2])

    if accion == "html" and len(p) > 2:
        with open(PREVIEW_DIR / f"{p[2]}_{p[1]}.html", "rb") as f:
            return await ctx.bot.send_document(
                chat_id, f, filename=f"{p[2]}_{p[1]}.html",
                caption="Plantilla HTML del correo.")

    if accion == "cfg" and len(p) > 1:
        f = poner_flujo(chat_id, uid, {"step": "cfg_email", "banco": p[1]})
        return await pedir(ctx, chat_id, f,
            cabecera(f"CONFIGURAR {BANKS[p[1]]['name'].upper()}") + "\n"
            "Paso 1 de 2 · escribe el <b>correo remitente</b> de este banco:",
            ForceReply())

    if accion == "b" and len(p) > 1:
        k = p[1]
        if config.en_mantenimiento(k):
            return await ctx.bot.send_message(
                chat_id,
                f"🔒 <b>{BANKS[k]['name']} está en mantenimiento.</b>\n"
                "No se puede usar ahora mismo.",
                parse_mode="HTML", reply_markup=kb_banco(k))
        return await ctx.bot.send_message(
            chat_id, cabecera(BANKS[k]["name"].upper()) + "\n¿Qué documento?",
            parse_mode="HTML", reply_markup=kb_banco(k))

    if accion == "one" and len(p) == 1:
        return await ctx.bot.send_message(
            chat_id, cabecera("ENVÍO INDIVIDUAL") + "\n¿De qué banco?",
            parse_mode="HTML", reply_markup=kb_bancos("uno"))

    if accion == "uno" and len(p) > 1:
        return await _pedir_email(ctx, chat_id, uid, p[1], config.TPL_SESION)

    if accion == "unot" and len(p) > 2:
        return await _pedir_email(ctx, chat_id, uid, p[1], p[2])

    if accion in ("u", "a", "t", "z") and len(p) > 1:
        plantilla = {"u": config.TPL_SESION, "a": config.TPL_AGENTE,
                     "t": config.TPL_TRANSFER, "z": config.TPL_BIZUM}[accion]
        titulo = {"u": "AVISO DE INICIO DE SESIÓN", "a": "FICHA DEL AGENTE",
                  "t": "JUSTIFICANTE DE TRANSFERENCIA RETENIDA",
                  "z": "JUSTIFICANTE DE BIZUM RETENIDO"}[accion]
        extra = {"t": "\n<i>Después pediré IBAN y nombre del titular y del beneficiario.</i>",
                 "z": "\n<i>Después pediré número y nombre del titular y del beneficiario.</i>"}.get(accion, "")
        f = poner_flujo(chat_id, uid, {"step": "email", "banco": p[1], "plantilla": plantilla})
        return await pedir(ctx, chat_id, f,
            cabecera(titulo) + "\nEscribe el <b>correo destino</b>." + extra, ForceReply())

def _importe(txt: str) -> float | None:
    t = txt.replace("€", "").replace("EUR", "").replace(" ", "").strip()
    if not t:
        return None
    if "," in t:
        t = t.replace(".", "").replace(",", ".")
    try:
        v = float(t)
    except ValueError:
        return None
    return v if v > 0 else None

def _iban(txt: str) -> str | None:
    v = re.sub(r"\s", "", txt).upper()
    if not RE_IBAN.match(v) or len(v) < 15:
        return None
    return " ".join(v[i:i + 4] for i in range(0, len(v), 4))

def _telefono(txt: str) -> str | None:
    v = re.sub(r"\D", "", txt)
    if v.startswith("34") and len(v) > 9:
        v = v[2:]
    if len(v) != 9 or v[0] not in "67":
        return None
    return f"{v[:3]} {v[3:5]} {v[5:7]} {v[7:]}"

async def _enviar(ctx, chat_id: int, uid: int, f: dict, reintento: bool = False):
    banco = f.get("banco", BANK_KEY)
    plantilla = f.get("plantilla", config.TPL_SESION)
    borrar_flujo(chat_id)

    email = f["email"]
    nombre = f.get("nombre", "")
    ciudad = f.get("ciudad") or None
    lead = {"email": email, "nombre": nombre}
    if plantilla == config.TPL_TRANSFER:
        lead.update({"iban": f.get("iban", ""), "titular": f.get("titular", ""),
                     "iban_benef": f.get("iban_benef", ""), "benef": f.get("benef", ""),
                     "importe": f.get("importe", 0)})
    elif plantilla == config.TPL_BIZUM:
        lead.update({"tel_tit": f.get("tel_tit", ""), "titular": f.get("titular", ""),
                     "tel_benef": f.get("tel_benef", ""), "benef": f.get("benef", ""),
                     "importe": f.get("importe", 0)})

    cred = config.credenciales(banco)
    resumen = (
        f"Banco  <b>{esc(BANKS[banco]['name'])}</b>\n"
        f"Plantilla  <b>{esc(PLANTILLAS[plantilla]['name'])}</b>\n"
        f"Desde  <code>{esc(cred['from_email'] or 'sin definir')}</code>\n"
        f"Para  <code>{esc(email)}</code>"
    )
    if nombre:
        resumen += f"\nNombre  {esc(nombre)}"
    if plantilla == config.TPL_TRANSFER:
        resumen += (f"\nTitular  {esc(f.get('titular'))}"
                    f"\nIBAN titular  <code>{esc(f.get('iban'))}</code>"
                    f"\nBeneficiario  {esc(f.get('benef'))}"
                    f"\nIBAN destino  <code>{esc(f.get('iban_benef'))}</code>"
                    f"\nImporte  <b>{esc(datagen.eur(float(f.get('importe') or 0)))}</b>"
                    f"\nEstado  <b>RETENIDA</b>")
    elif plantilla == config.TPL_BIZUM:
        resumen += (f"\nTitular  {esc(f.get('titular'))}"
                    f"\nNúmero titular  <code>{esc(f.get('tel_tit'))}</code>"
                    f"\nBeneficiario  {esc(f.get('benef'))}"
                    f"\nNúmero destino  <code>{esc(f.get('tel_benef'))}</code>"
                    f"\nImporte  <b>{esc(datagen.eur(float(f.get('importe') or 0)))}</b>"
                    f"\nEstado  <b>RETENIDO</b>")
    elif ciudad:
        resumen += f"\nAnterior  {esc(ciudad)}"

    await borrar(ctx, chat_id, f.get("prompt"))
    m = await ctx.bot.send_message(
        chat_id, cabecera("REENVIANDO" if reintento else "ENVIANDO") + "\n" + resumen,
        parse_mode="HTML")
    try:
        await asyncio.to_thread(mailer.send_one, lead, banco, ciudad, plantilla)
        await m.edit_text(cabecera("ENVIADO") + "\n" + resumen, parse_mode="HTML")
    except Exception as e:
        tok = guardar_reintento(f)
        kb = InlineKeyboardMarkup([[
            InlineKeyboardButton("🔁  Reintentar", callback_data=f"rey:{tok}")]])
        await m.edit_text(
            f"<b>Error</b>\n<code>{esc(e)}</code>\n\n"
            "<i>Se reintenta igual: mismo banco, misma plantilla, mismos datos.</i>",
            parse_mode="HTML", reply_markup=kb)

async def on_text(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    chat_id = update.effective_chat.id
    uid = update.effective_user.id
    f = flujo_de(chat_id, uid)
    if not f:
        return
    txt = (update.message.text or "").strip()
    if not txt:
        return
    # Se borra el mensaje del usuario y el paso anterior: el chat queda limpio.
    await borrar(ctx, chat_id, update.message.message_id)
    paso = f.get("step")

    if paso == "add_dias":
        if not txt.isdigit() or not (1 <= int(txt) <= 3650):
            return await pedir(ctx, chat_id, f,
                "Dime un número de días entre <b>1</b> y <b>3650</b>:", ForceReply())
        dias = int(txt)
        valor = f["valor"]
        config.anadir_permitido(valor, dias)
        await borrar(ctx, chat_id, f.get("prompt"))
        borrar_flujo(chat_id)
        return await ctx.bot.send_message(
            chat_id,
            cabecera("ACCESO CONCEDIDO") + "\n"
            f"Usuario  <code>{esc(valor)}</code>\n"
            f"Duración  <b>{dias} d</b>\n"
            f"Caduca  <b>{config.hasta_cuando(valor)}</b>\n\n"
            "Ya puede escribir al bot. Al pasar la fecha se revoca solo.",
            parse_mode="HTML")

    if paso == "cfg_email":
        if "@" not in txt or "." not in txt.split("@")[-1]:
            return await pedir(ctx, chat_id, f, "Correo no válido, escríbelo de nuevo:", ForceReply())
        f["email"] = txt
        f["step"] = "cfg_clave"
        return await pedir(ctx, chat_id, f,
            f"Paso 2 de 2 · pega la <b>clave de Brevo</b> (<code>xkeysib-</code>) o la "
            f"<b>contraseña de aplicación</b> de {BANKS[f['banco']]['name']}:", ForceReply())

    if paso == "cfg_clave":
        clave = txt.replace(" ", "")
        if len(clave) < 8:
            return await pedir(ctx, chat_id, f, "Clave demasiado corta, pégala otra vez:", ForceReply())
        banco, email = f["banco"], f["email"]
        if clave.startswith("xkeysib-"):
            config.guardar_ajustes({f"{banco}_from": email, f"{banco}_brevo": clave})
            via = "API Brevo"
        else:
            config.guardar_ajustes({f"{banco}_from": email, f"{banco}_pass": clave,
                                    f"{banco}_brevo": ""})
            via = "SMTP"
        await borrar(ctx, chat_id, f.get("prompt"))
        borrar_flujo(chat_id)
        return await ctx.bot.send_message(
            chat_id, cabecera(f"GUARDADO · {BANKS[banco]['name'].upper()}") + "\n"
            f"Remitente  <code>{esc(email)}</code>\nTransporte  <b>{via}</b>",
            parse_mode="HTML")

    if paso == "email":
        if "@" not in txt or "." not in txt.split("@")[-1]:
            return await pedir(ctx, chat_id, f, "Correo no válido, escríbelo de nuevo:", ForceReply())
        f["email"] = txt
        if f.get("plantilla") == config.TPL_TRANSFER:
            f["step"] = "iban_tit"
            return await pedir(ctx, chat_id, f,
                "Paso <b>1/5</b> · IBAN del <b>titular</b> (la víctima), 24 caracteres.\n"
                "Ejemplo: <code>ES9121000418450200051332</code>", ForceReply())
        if f.get("plantilla") == config.TPL_BIZUM:
            f["step"] = "tel_tit"
            return await pedir(ctx, chat_id, f,
                "Paso <b>1/5</b> · número de móvil del <b>titular</b> (la víctima).\n"
                "Ejemplo: <code>612 34 56 78</code>", ForceReply())
        f["step"] = "nombre"
        return await pedir(ctx, chat_id, f, "Nombre del destinatario:", ForceReply())

    if paso == "iban_tit":
        iban = _iban(txt)
        if not iban:
            return await pedir(ctx, chat_id, f,
                "IBAN del titular no válido. Debe empezar por dos letras y dos dígitos:", ForceReply())
        f["iban"] = iban
        f["step"] = "titular"
        return await pedir(ctx, chat_id, f,
            f"IBAN titular  <code>{esc(iban)}</code>\n"
            "Paso <b>2/5</b> · nombre y apellidos completos del <b>titular</b>:", ForceReply())

    if paso == "tel_tit":
        tel = _telefono(txt)
        if not tel:
            return await pedir(ctx, chat_id, f,
                "Número no válido. Debe ser un móvil español de 9 cifras que empiece por 6 o 7:",
                ForceReply())
        f["tel_tit"] = tel
        f["step"] = "titular"
        return await pedir(ctx, chat_id, f,
            f"Número titular  <code>{esc(tel)}</code>\n"
            "Paso <b>2/5</b> · nombre y apellidos completos del <b>titular</b>:", ForceReply())

    if paso == "titular":
        if len(txt) < 5:
            return await pedir(ctx, chat_id, f, "Nombre demasiado corto, escríbelo completo:",
                               ForceReply())
        f["titular"] = txt
        if f.get("plantilla") == config.TPL_BIZUM:
            f["step"] = "tel_benef"
            return await pedir(ctx, chat_id, f,
                f"Titular  <b>{esc(txt)}</b>\n"
                "Paso <b>3/5</b> · número de móvil del <b>beneficiario</b>:\n"
                "Ejemplo: <code>698 76 54 32</code>", ForceReply())
        f["step"] = "iban_benef"
        return await pedir(ctx, chat_id, f,
            f"Titular  <b>{esc(txt)}</b>\n"
            "Paso <b>3/5</b> · IBAN del <b>beneficiario</b>:\n"
            "Ejemplo: <code>ES7600491500051234567892</code>", ForceReply())

    if paso == "iban_benef":
        iban = _iban(txt)
        if not iban:
            return await pedir(ctx, chat_id, f,
                "IBAN del beneficiario no válido. Debe empezar por dos letras y dos dígitos:",
                ForceReply())
        f["iban_benef"] = iban
        f["step"] = "benef"
        return await pedir(ctx, chat_id, f,
            f"IBAN destino  <code>{esc(iban)}</code>\n"
            "Paso <b>4/5</b> · nombre y apellidos completos del <b>beneficiario</b>:", ForceReply())

    if paso == "tel_benef":
        tel = _telefono(txt)
        if not tel:
            return await pedir(ctx, chat_id, f,
                "Número no válido. Debe ser un móvil español de 9 cifras que empiece por 6 o 7:",
                ForceReply())
        f["tel_benef"] = tel
        f["step"] = "benef"
        return await pedir(ctx, chat_id, f,
            f"Número destino  <code>{esc(tel)}</code>\n"
            "Paso <b>4/5</b> · nombre y apellidos completos del <b>beneficiario</b>:", ForceReply())

    if paso == "benef":
        if len(txt) < 5:
            return await pedir(ctx, chat_id, f, "Nombre demasiado corto, escríbelo completo:",
                               ForceReply())
        f["benef"] = txt
        f["step"] = "importe"
        return await pedir(ctx, chat_id, f,
            f"Beneficiario  <b>{esc(txt)}</b>\n"
            "Paso <b>5/5</b> · <b>importe</b> en euros:", ForceReply())

    if paso == "importe":
        valor = _importe(txt)
        if valor is None:
            return await pedir(ctx, chat_id, f,
                "Importe no válido. Ejemplo: <code>1250,40</code>", ForceReply())
        f["importe"] = valor
        return await _enviar(ctx, chat_id, uid, f)

    if paso == "nombre":
        if len(txt) < 2:
            return await pedir(ctx, chat_id, f, "Nombre demasiado corto, escríbelo de nuevo:",
                               ForceReply())
        f["nombre"] = txt
        if not config.pide_ciudad(f.get("plantilla", config.TPL_SESION)):
            return await _enviar(ctx, chat_id, uid, f)
        f["step"] = "ciudad"
        return await pedir(ctx, chat_id, f, "Ciudad de la conexión anterior:", ForceReply())

    if paso == "ciudad":
        if len(txt) < 2:
            return await pedir(ctx, chat_id, f, "Ciudad demasiado corta, escríbela de nuevo:",
                               ForceReply())
        f["ciudad"] = txt
        return await _enviar(ctx, chat_id, uid, f)

def main():
    asyncio.set_event_loop(asyncio.new_event_loop())
    if not config.BOT_TOKEN:
        print("FALTA BOT_TOKEN. Arranca con run.bat para configurarlo.")
        raise SystemExit(1)

    _preflight()

    puerto = int(os.getenv("PORT") or 8080)
    threading.Thread(target=gate.servir, args=(puerto,), daemon=True).start()
    print(f"Panel y salud en :{puerto}")

    gate.LOOP = asyncio.get_event_loop()

    for intento in range(1, 21):
        try:
            app = _construir()
            _handlers(app)
            gate.APP = app
            print(f"Conectando con Telegram (intento {intento})...")
            _arrancar(app)
            return
        except NetworkError as ex:
            print(f"Fallo de red: {ex}")
            if intento == 20:
                raise
            espera = min(30, 5 * intento)
            print(f"Reintento en {espera}s...")
            time.sleep(espera)

if __name__ == "__main__":
    main()