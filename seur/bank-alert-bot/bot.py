import asyncio, html, json, os, threading
from aiohttp import web
from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup, ForceReply
from telegram.error import Conflict
from telegram.ext import (Application, CommandHandler, CallbackQueryHandler,
                          MessageHandler, ContextTypes, filters)
import config, datagen, templates, pdf_gen, mailer, leads
from config import BANK_KEY, PREVIEW_DIR

BAR = "─" * 26

def esc(v) -> str:
    return html.escape(str(v if v not in (None, "") else "—"))

def ficha(r: dict) -> str:
    return (
        "<b>FICHA DEL LEAD</b>\n"
        f"<code>{BAR}</code>\n"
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

def kb_acciones():
    n = len(leads.con_email())
    return InlineKeyboardMarkup([
        [InlineKeyboardButton("Enviar a un correo", callback_data="one"),
         InlineKeyboardButton(f"Campaña · {n}", callback_data="mass")],
        [InlineKeyboardButton("Ver HTML", callback_data="html"),
         InlineKeyboardButton("Base de leads", callback_data="leads")]])

# ------------------------------------------------------------------ flujo persistente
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

def poner_flujo(chat_id: int, uid: int, step: str) -> dict:
    d = _flujos()
    d[str(chat_id)] = {"uid": uid, "step": step}
    _guardar_flujos(d)
    return d[str(chat_id)]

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

# ------------------------------------------------------------------ salud
async def _health(request):
    return web.Response(text="ok")

def _serve_health():
    port = int(os.getenv("PORT", "8080"))
    app = web.Application()
    app.router.add_get("/", _health)
    app.router.add_get("/health", _health)
    web.run_app(app, host="0.0.0.0", port=port, print=None)

async def _preview(msg):
    d = datagen.build(BANK_KEY)
    pdf = pdf_gen.build_pdf(BANK_KEY, d)
    _, html_ = templates.build(BANK_KEY, d, "muestra@ejemplo.com")
    (PREVIEW_DIR / "alerta_caixabank.html").write_text(html_, encoding="utf-8")
    caption = (
        "<b>CAIXABANK · AVISO DE ACCESO</b>\n"
        f"<code>{BAR}</code>\n"
        f"Origen: {d['ciudad']} · {d['dispositivo']}\n"
        f"Anterior: {d['previa']}, {d['ciudad_habitual']}\n"
        f"<code>{BAR}</code>\n"
        "Elige una acción:"
    )
    with open(pdf, "rb") as f:
        await msg.reply_document(f, filename="muestra_caixabank.pdf",
                                 caption=caption, parse_mode="HTML",
                                 reply_markup=kb_acciones())

async def _init(app):
    me = await app.bot.get_me()
    config.save_bot_username(me.username)
    print(f"Bot @{me.username} listo")
    print("Transporte:", config.transporte())
    print("Configurado:", "si" if config.configurado() else "NO -> usa /setup")

async def _errores(update: object, ctx: ContextTypes.DEFAULT_TYPE):
    ex = ctx.error
    if isinstance(ex, Conflict):
        print("CONFLICTO: otra instancia del bot con el mismo token. "
              "Para la de Render o la local.")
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
                    "<b>LLAMADA AGENDADA</b>\n"
                    f"<code>{BAR}</code>\n"
                    f"Le ha dado a «Agendar llamada»\n"
                    f"<code>{BAR}</code>\n" + ficha(lead),
                    parse_mode="HTML")
            except Exception as e:
                print("owner notify:", e)
        return

    borrar_flujo(update.effective_chat.id)
    db = leads.load()
    estado = "OK" if config.configurado() else "sin configurar (/setup)"
    await update.message.reply_text(
        "<b>CAIXABANK · SERVICIO DE ALERTAS</b>\n"
        f"<code>{BAR}</code>\n"
        f"Leads en base  <b>{len(db)}</b>\n"
        f"Con email  <b>{len(leads.con_email())}</b>\n"
        f"Transporte  <b>{config.transporte()}</b> · <b>{estado}</b>\n"
        f"<code>{BAR}</code>\n"
        "<b>Sube el Excel de la cartera</b> (.xlsx o .csv) y lo ordeno en un txt.\n\n"
        "<code>/setup</code>  configurar el correo\n"
        "<code>/info 600112233</code>  ficha del lead\n"
        "<code>/leads</code>  base en txt\n"
        "<code>/vaciar</code>  borrar base\n"
        "<code>/parar</code>  cortar envío\n"
        "<code>/cancelar</code>  salir del envío\n"
        "<code>/diag</code>  estado",
        parse_mode="HTML")
    await _preview(update.message)

async def cmd_setup(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    chat_id = update.effective_chat.id
    poner_flujo(chat_id, update.effective_user.id, "setup_email")
    await update.message.reply_text(
        "<b>CONFIGURACIÓN DE CORREO</b>\n"
        f"<code>{BAR}</code>\n"
        "Paso 1 de 2 · escribe el <b>correo remitente</b>\n"
        "(el que enviará los avisos, ya verificado en Brevo si usas API):",
        parse_mode="HTML", reply_markup=ForceReply())

async def cmd_diag(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(f"<code>{esc(config.diagnostico())}</code>",
                                    parse_mode="HTML")

async def cmd_cancelar(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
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
        "<b>IMPORTACIÓN COMPLETADA</b>\n"
        f"<code>{BAR}</code>\n"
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

async def actions(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query; await q.answer()
    if q.data == "leads":
        return await cmd_leads(update, ctx)
    if q.data == "html":
        with open(PREVIEW_DIR / "alerta_caixabank.html", "rb") as f:
            return await q.message.reply_document(f, filename="alerta_caixabank.html",
                                                  caption="Plantilla HTML del correo.")
    if q.data == "one":
        poner_flujo(q.message.chat_id, q.from_user.id, "email")
        return await q.message.reply_text(
            "<b>ENVÍO INDIVIDUAL</b>\n"
            f"<code>{BAR}</code>\n"
            f"Acceso desde {config.UBICACION}\n"
            "Escribe el <b>correo destino</b>:",
            parse_mode="HTML", reply_markup=ForceReply())
    if q.data == "mass":
        n = len(leads.con_email())
        if not n:
            return await q.message.reply_text("No hay leads con email.")
        return await q.message.reply_text(
            "<b>CONFIRMAR CAMPAÑA</b>\n"
            f"<code>{BAR}</code>\n"
            f"Destinatarios  <b>{n}</b>\n"
            f"Entidad  <b>CaixaBank</b>\n"
            f"Pausa  <b>{int(config.DELAY)} s</b> entre envíos\n"
            f"<code>{BAR}</code>\n"
            "¿Lanzo?",
            parse_mode="HTML",
            reply_markup=InlineKeyboardMarkup([[
                InlineKeyboardButton("Lanzar", callback_data="go"),
                InlineKeyboardButton("Cancelar", callback_data="no")]]))
    if q.data == "no":
        borrar_flujo(q.message.chat_id)
        return await q.message.reply_text("Cancelado.")
    if q.data == "go":
        await q.message.reply_text("<b>Campaña en curso</b>", parse_mode="HTML")
        asyncio.create_task(run_campaign(q.message, ctx))

async def on_text(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    chat_id = update.effective_chat.id
    uid = update.effective_user.id
    f = flujo_de(chat_id, uid)
    if not f:
        return
    txt = (update.message.text or "").strip()
    if not txt:
        return

    paso = f.get("step")

    # -------------------------------------------------- setup
    if paso == "setup_email":
        if "@" not in txt or "." not in txt.split("@")[-1]:
            return await update.message.reply_text("Correo no válido, escríbelo de nuevo:",
                                                   reply_markup=ForceReply())
        f["email"] = txt
        f["step"] = "setup_clave"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text(
            "Paso 2 de 2 · pega la <b>clave de Brevo</b> (empieza por <code>xkeysib-</code>) "
            "o, si usas SMTP, la <b>contraseña de aplicación</b> de Gmail:",
            parse_mode="HTML", reply_markup=ForceReply())

    if paso == "setup_clave":
        clave = txt.replace(" ", "")
        if len(clave) < 8:
            return await update.message.reply_text("Clave demasiado corta, pégala otra vez:",
                                                   reply_markup=ForceReply())
        email = f["email"]
        if clave.startswith("xkeysib-"):
            config.guardar_ajustes({"from_email": email, "smtp_user": email,
                                    "brevo_key": clave})
            via = "API Brevo"
        else:
            config.guardar_ajustes({"from_email": email, "smtp_user": email,
                                    "smtp_pass": clave, "brevo_key": ""})
            via = "SMTP"
        borrar_flujo(chat_id)
        return await update.message.reply_text(
            f"<b>Guardado</b>\n"
            f"Remitente  <code>{esc(email)}</code>\n"
            f"Transporte  <b>{via}</b>\n\n"
            "Prueba con «Enviar a un correo».",
            parse_mode="HTML")

    # -------------------------------------------------- envio individual
    if paso == "email":
        if "@" not in txt or "." not in txt.split("@")[-1]:
            return await update.message.reply_text("Correo no válido, escríbelo de nuevo:",
                                                   reply_markup=ForceReply())
        f["email"] = txt
        f["step"] = "nombre"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text("Nombre del destinatario:",
                                               reply_markup=ForceReply())

    if paso == "nombre":
        if len(txt) < 2:
            return await update.message.reply_text("Nombre demasiado corto, escríbelo de nuevo:",
                                                   reply_markup=ForceReply())
        f["nombre"] = txt
        f["step"] = "ciudad"
        actualizar_flujo(chat_id, f)
        return await update.message.reply_text("Ciudad de la conexión anterior:",
                                               reply_markup=ForceReply())

    if paso == "ciudad":
        if len(txt) < 2:
            return await update.message.reply_text("Ciudad demasiado corta, escríbela de nuevo:",
                                                   reply_markup=ForceReply())
        f["ciudad"] = txt
        borrar_flujo(chat_id)

        email, nombre, ciudad = f["email"], f["nombre"], f["ciudad"]
        resumen = (
            f"Para  <code>{esc(email)}</code>\n"
            f"Nombre  {esc(nombre)}\n"
            f"Acceso  {esc(config.UBICACION)}\n"
            f"Anterior  {esc(ciudad)}"
        )
        m = await update.message.reply_text(
            f"<b>ENVIANDO</b>\n<code>{BAR}</code>\n{resumen}", parse_mode="HTML")
        try:
            await asyncio.to_thread(mailer.send_one,
                                    {"email": email, "nombre": nombre}, BANK_KEY, ciudad)
            await m.edit_text(f"<b>ENVIADO</b>\n<code>{BAR}</code>\n{resumen}", parse_mode="HTML")
        except Exception as e:
            await m.edit_text(f"<b>Error</b>\n<code>{esc(e)}</code>", parse_mode="HTML")

async def run_campaign(message, ctx):
    lista = leads.con_email()
    stop = threading.Event()
    ctx.chat_data["stop"] = stop
    m = await message.reply_text(f"<b>0</b>/{len(lista)}", parse_mode="HTML")
    loop = asyncio.get_running_loop()

    def cb(i, total, ok, fail):
        if i % 5 == 0 or i == total:
            pct = int(i * 100 / total)
            asyncio.run_coroutine_threadsafe(
                m.edit_text(f"<b>{pct}%</b>  {i}/{total}\n"
                            f"<code>ok {ok} · fallos {fail}</code>", parse_mode="HTML"), loop)

    ok, fail = await asyncio.to_thread(mailer.campaign, lista, BANK_KEY, cb, stop)
    await m.edit_text("<b>CAMPAÑA FINALIZADA</b>\n"
                      f"<code>{BAR}</code>\n"
                      f"Enviados  <b>{ok}</b>\n"
                      f"Fallos  <b>{fail}</b>", parse_mode="HTML")

async def parar(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    s = ctx.chat_data.get("stop")
    if s:
        s.set(); await update.message.reply_text("Deteniendo…")
    else:
        await update.message.reply_text("No hay campaña activa.")

def main():
    if not config.BOT_TOKEN:
        print("FALTA BOT_TOKEN. Arranca con run.bat para configurarlo.")
        raise SystemExit(1)

    asyncio.set_event_loop(asyncio.new_event_loop())

    if os.getenv("PORT"):
        threading.Thread(target=_serve_health, daemon=True).start()
        print(f"Salud en :{os.getenv('PORT')}")

    app = Application.builder().token(config.BOT_TOKEN).post_init(_init).build()
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("setup", cmd_setup))
    app.add_handler(CommandHandler("info", cmd_info))
    app.add_handler(CommandHandler("leads", cmd_leads))
    app.add_handler(CommandHandler("vaciar", cmd_vaciar))
    app.add_handler(CommandHandler("parar", parar))
    app.add_handler(CommandHandler("cancelar", cmd_cancelar))
    app.add_handler(CommandHandler("diag", cmd_diag))
    app.add_handler(CallbackQueryHandler(actions, pattern=r"^(one|mass|go|html|leads|no)$"))
    app.add_handler(MessageHandler(filters.Document.ALL, on_doc))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, on_text))
    app.add_error_handler(_errores)
    print("Bot escuchando...")
    app.run_polling(drop_pending_updates=True, allowed_updates=Update.ALL_TYPES)

if __name__ == "__main__":
    main()