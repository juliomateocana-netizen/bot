const QRCode = require("qrcode");

const TELEGRAM_API_BASE = "https://api.telegram.org";

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (mins > 0 || hours > 0 || days > 0) parts.push(`${mins}m`);
  parts.push(`${secs}s`);
  return parts.join(" ");
}

function createTelegramBridge({
  token,
  adminUsername = "nebyzzz",
  adminChatId = "",
  botName = "Masa Universitaria Bot",
  store,
  saveStore,
  onUnauthorizedAccess = null,
  actions
}) {
  const cleanToken = String(token || "").trim();
  const cleanAdminUsername = String(adminUsername || "nebyzzz")
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
  const envChatId = String(adminChatId || "").trim();

  let pollingActive = false;
  let pollingOffset = 0;
  let lastQrRaw = "";
  let lastQrMessageId = null;
  let lastQrSentAt = 0;
  let hadDisconnectOrQr = false;
  let sentInitialReady = false;
  let awaitingDbRestoreUntil = 0;
  const startedAt = Date.now();

  function isConfigured() {
    return Boolean(cleanToken);
  }

  function getAdminChatId() {
    if (envChatId) return envChatId;
    if (store && store.telegramAdminChatId) return String(store.telegramAdminChatId).trim();
    return "";
  }

  function setAdminChatId(chatId) {
    const idStr = String(chatId || "").trim();
    if (!idStr) return;
    if (store && store.telegramAdminChatId !== idStr) {
      store.telegramAdminChatId = idStr;
      try {
        saveStore(store);
      } catch (err) {
        console.error("[TELEGRAM] Error guardando telegramAdminChatId:", err.message || err);
      }
    }
  }

  function isAuthorizedUser(msg) {
    if (!msg) return false;
    const chatId = msg.chat && msg.chat.id ? String(msg.chat.id) : "";
    const username = (msg.from && msg.from.username ? String(msg.from.username) : "")
      .replace(/^@/, "")
      .trim()
      .toLowerCase();

    if (envChatId && chatId === envChatId) return true;
    if (cleanAdminUsername && username && username === cleanAdminUsername) return true;
    if (!cleanAdminUsername && store && store.telegramAdminChatId && chatId === String(store.telegramAdminChatId)) {
      return true;
    }
    return false;
  }

  async function tgRequest(method, payload = null, options = {}) {
    if (!cleanToken) return null;
    const url = `${TELEGRAM_API_BASE}/bot${cleanToken}/${method}`;
    const timeoutMs = options.timeoutMs || 25000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const fetchOpts = {
        method: "POST",
        signal: controller.signal
      };

      if (payload instanceof FormData) {
        fetchOpts.body = payload;
      } else if (payload) {
        fetchOpts.headers = { "Content-Type": "application/json" };
        fetchOpts.body = JSON.stringify(payload);
      }

      const res = await fetch(url, fetchOpts);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok === false) {
        const desc = (data && data.description) || `HTTP ${res.status}`;
        const err = new Error(`Telegram ${method}: ${desc}`);
        err.statusCode = res.status;
        err.errorCode = data && data.error_code;
        throw err;
      }
      return data.result;
    } finally {
      clearTimeout(timer);
    }
  }

  async function sendMessage(chatId, htmlText, extra = {}) {
    const target = String(chatId || getAdminChatId() || "").trim();
    if (!target || !cleanToken) return null;

    // Telegram max message length is 4096 chars
    const text = String(htmlText || "");
    const chunks = [];
    if (text.length <= 3900) {
      chunks.push(text);
    } else {
      let remaining = text;
      while (remaining.length > 0) {
        if (remaining.length <= 3900) {
          chunks.push(remaining);
          break;
        }
        let splitAt = remaining.lastIndexOf("\n", 3900);
        if (splitAt < 500) splitAt = 3900;
        chunks.push(remaining.slice(0, splitAt));
        remaining = remaining.slice(splitAt).trimStart();
      }
    }

    let lastRes = null;
    for (const chunk of chunks) {
      try {
        lastRes = await tgRequest("sendMessage", {
          chat_id: target,
          text: chunk,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          ...extra
        });
      } catch (err) {
        // Fallback to plain text if HTML fails for any reason
        console.error("[TELEGRAM] Error sendMessage HTML, reintentando texto plano:", err.message || err);
        lastRes = await tgRequest("sendMessage", {
          chat_id: target,
          text: chunk.replace(/<[^>]+>/g, ""),
          disable_web_page_preview: true
        }).catch(() => null);
      }
    }
    return lastRes;
  }

  async function sendPhotoBuffer(chatId, buffer, captionHtml = "", filename = "qr.png") {
    const target = String(chatId || getAdminChatId() || "").trim();
    if (!target || !cleanToken || !buffer) return null;

    const form = new FormData();
    form.append("chat_id", target);
    form.append("photo", new Blob([buffer], { type: "image/png" }), filename);
    if (captionHtml) {
      form.append("caption", captionHtml.slice(0, 1020));
      form.append("parse_mode", "HTML");
    }
    return await tgRequest("sendPhoto", form);
  }

  async function sendDocumentBuffer(chatId, buffer, filename = "archivo.pdf", mimetype = "application/pdf", captionHtml = "") {
    const target = String(chatId || getAdminChatId() || "").trim();
    if (!target || !cleanToken || !buffer) return null;

    const form = new FormData();
    form.append("chat_id", target);
    form.append("document", new Blob([buffer], { type: mimetype || "application/octet-stream" }), filename);
    if (captionHtml) {
      form.append("caption", captionHtml.slice(0, 1020));
      form.append("parse_mode", "HTML");
    }
    return await tgRequest("sendDocument", form);
  }

  async function downloadTelegramFile(fileId) {
    if (!cleanToken || !fileId) throw new Error("Falta file_id de Telegram.");
    const fileMeta = await tgRequest("getFile", { file_id: fileId });
    if (!fileMeta || !fileMeta.file_path) {
      throw new Error("Telegram no devolvió file_path para este archivo.");
    }
    const downloadUrl = `${TELEGRAM_API_BASE}/file/bot${cleanToken}/${fileMeta.file_path}`;
    const res = await fetch(downloadUrl);
    if (!res.ok) {
      throw new Error(`Error descargando archivo de Telegram (HTTP ${res.status}).`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async function editMessageText(chatId, messageId, htmlText, replyMarkup = null) {
    if (!chatId || !messageId || !cleanToken) return null;
    try {
      const payload = {
        chat_id: chatId,
        message_id: messageId,
        text: String(htmlText || "").slice(0, 4000),
        parse_mode: "HTML",
        disable_web_page_preview: true
      };
      if (replyMarkup) payload.reply_markup = replyMarkup;
      return await tgRequest("editMessageText", payload);
    } catch (err) {
      // Ignore "message is not modified" harmless Telegram error
      if (err && String(err.message || "").includes("message is not modified")) return null;
      throw err;
    }
  }

  async function answerCallbackQuery(callbackQueryId, text = "") {
    if (!callbackQueryId || !cleanToken) return;
    await tgRequest("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      text: text ? String(text).slice(0, 180) : undefined
    }).catch(() => {});
  }

  async function deleteMessageSafe(chatId, messageId) {
    if (!chatId || !messageId || !cleanToken) return;
    try {
      await tgRequest("deleteMessage", { chat_id: chatId, message_id: messageId });
    } catch (_) {}
  }

  async function sendQrToChat(chatId, qrString, reasonText = "") {
    const target = String(chatId || getAdminChatId() || "").trim();
    if (!target || !qrString) return false;

    try {
      const pngBuffer = await QRCode.toBuffer(qrString, {
        type: "png",
        margin: 2,
        width: 420
      });

      // Remove previous expired QR message so chat stays clean
      if (lastQrMessageId && target === getAdminChatId()) {
        await deleteMessageSafe(target, lastQrMessageId);
        lastQrMessageId = null;
      }

      const header = reasonText
        ? `${escapeHtml(reasonText)}\n\n`
        : "";
      const caption =
        `${header}📱 <b>QR de WhatsApp — ${escapeHtml(botName)}</b>\n` +
        `Abre WhatsApp → <b>Dispositivos vinculados</b> → <b>Vincular un dispositivo</b> y escanea este código.\n` +
        `<i>Si caduca antes de escanearlo, te mandaré el siguiente automáticamente.</i>`;

      const sent = await sendPhotoBuffer(target, pngBuffer, caption, "whatsapp-qr.png");
      if (sent && sent.message_id && target === getAdminChatId()) {
        lastQrMessageId = sent.message_id;
      }
      lastQrSentAt = Date.now();
      console.log(`[TELEGRAM] QR enviado correctamente a chat_id=${target}`);
      return true;
    } catch (err) {
      console.error("[TELEGRAM] Error enviando QR por Telegram:", err.message || err);
      return false;
    }
  }

  function buildHelpMessage() {
    return [
      `🛠️ <b>PANEL DE ADMIN — ${escapeHtml(botName)}</b>`,
      `Solo autorizado para <b>@${escapeHtml(cleanAdminUsername)}</b>.`,
      ``,
      `📡 <b>CONEXIÓN Y PANEL</b>`,
      `• <code>/panel</code> — 🎛️ Panel completo con BOTONES clicables`,
      `• <code>/web</code> — 📱 Generar enlace cifrado (1 uso) para abrir la web móvil /admin`,
      `• <code>/informe</code> — 📊 Informe semanal de ventas y comisiones por grupo`,
      `• <code>/estado</code> — Estado del bot, WhatsApp, grupos y compras`,
      `• <code>/qr</code> — Envía el QR actual si WhatsApp no está vinculado`,
      `• <code>/reconectar</code> — Reinicia la conexión de WhatsApp sin borrar sesión`,
      `• <code>/desvincular</code> — Cierra la sesión actual y genera un nuevo QR`,
      ``,
      `🎟️ <b>COMPRAS SEGURAS (ESCROW)</b>`,
      `• <code>/list</code> (o <code>/pendientes</code>) — Ver compras pendientes de pago/confirmación`,
      `• <code>/ventas [grupo]</code> — Ver lista de todas las ventas completadas y totales`,
      `• <code>/confirm &lt;CS-X o teléfono&gt;</code> — Confirmar Bizum y entregar PDF al comprador`,
      `• <code>/rechazar &lt;CS-X&gt;</code> — Rechazar pago y avisar al comprador`,
      `• <code>/cancelar &lt;CS-X&gt;</code> — Cancelar una compra activa`,
      `• <code>/id &lt;CS-X&gt;</code> — Ver informe completo + PDF + captura de Bizum`,
      ``,
      `🛡️ <b>MODERACIÓN Y USUARIOS</b>`,
      `• <code>/ig &lt;teléfono o nombre&gt;</code> — Ficha completa del usuario (IG, compras, alertas)`,
      `• <code>/sospechosos</code> — Ver usuarios con alertas o reportes`,
      `• <code>/verify todos</code> o <code>/verify &lt;teléfono&gt;</code> — Desbloquear saludo obligatorio`,
      `• <code>/fiable &lt;teléfono&gt;</code> — Marcar vendedor como fiable`,
      `• <code>/fiable quitar &lt;teléfono&gt;</code> — Quitar verificación de fiable`,
      `• <code>/limpiar &lt;teléfono&gt;</code> — Borrar reportes de un usuario`,
      `• <code>/ban &lt;teléfono&gt; [motivo]</code> — Expulsar de los grupos y añadir a lista negra`,
      `• <code>/unban &lt;teléfono&gt;</code> — Quitar teléfono de la lista negra`,
      `• <code>/blacklist</code> — Ver la lista negra actual`,
      ``,
      `⚙️ <b>UTILIDADES Y BACKUP</b>`,
      `• <code>/logs</code> — Descargar backup completo (.json) con todos los logs, grupos, entradas, compras y ventas`,
      `• <code>/db</code> — Restaurar el backup (.json/.js) que descargaste con /logs`,
      `• <code>/grupos</code> — Ver grupos activos y número de miembros`,
      `• <code>/chatid</code> — Ver tu chat_id para fijarlo en Render`,
      `• <code>/help</code> — Mostrar este menú de comandos`
    ].join("\n");
  }

  function buildInlineMainPanel() {
    const st = actions.getStatus();
    const html =
      `🎛️ <b>PANEL DE CONTROL — ${escapeHtml(botName)}</b>\n` +
      `• WhatsApp: <b>${st.botStatus === "ready" ? "🟢 Conectado" : "🟡 " + escapeHtml(st.botStatus)}</b>\n` +
      `• Grupos: <b>${st.groupCount}</b> · Compras abiertas: <b>${st.openEscrowsCount}</b>\n\n` +
      `<i>Toca cualquier botón (el mensaje se edita sin enviar spam):</i>`;
    const keyboard = {
      inline_keyboard: [
        [
          { text: `📋 Grupos (${st.groupCount})`, callback_data: "p:groups" },
          { text: `💳 Pendientes (${st.openEscrowsCount})`, callback_data: "p:pending" }
        ],
        [
          { text: "💰 Ventas totales", callback_data: "p:sales" },
          { text: "🚨 Sospechosos", callback_data: "p:susp" }
        ],
        [
          { text: "✅ Verificar saludos", callback_data: "p:verifyall" },
          { text: "📱 Web Móvil /web", callback_data: "p:web" }
        ],
        [
          { text: "📊 Informe semanal", callback_data: "p:report" },
          { text: "💾 Backup /logs", callback_data: "p:logs" }
        ],
        [
          { text: "📲 Enviar QR", callback_data: "p:qr" },
          { text: "🔄 Reconectar WA", callback_data: "p:reconnect" }
        ]
      ]
    };
    return { html, keyboard };
  }

  function buildInlineGroupsPanel() {
    const groups = actions.getPanelGroups ? actions.getPanelGroups() : [];
    const rows = groups.slice(0, 12).map((g) => [
      {
        text: `#${g.index} ${g.enabled ? "🟢" : "🔴"} ${g.brandName.slice(0, 30)} (${g.commissionPct}%)`,
        callback_data: `p:grp:${g.index}`
      }
    ]);
    rows.push([{ text: "⬅️ Volver al panel", callback_data: "p:main" }]);
    const html =
      groups.length === 0
        ? "📋 <b>GRUPOS</b>\n<i>No hay grupos registrados todavía.</i>"
        : `📋 <b>GESTIÓN DE GRUPOS (${groups.length})</b>\nToca un grupo para configurarlo:`;
    return { html, keyboard: { inline_keyboard: rows } };
  }

  function buildInlineGroupDetailPanel(groupIndex) {
    const groups = actions.getPanelGroups ? actions.getPanelGroups() : [];
    const g = groups.find((x) => x.index === Number(groupIndex));
    if (!g) return buildInlineGroupsPanel();

    const html =
      `🎛️ <b>GRUPO #${g.index} — ${escapeHtml(g.brandName)}</b>\n` +
      `• Estado: <b>${g.enabled ? "🟢 Activo" : "🔴 Desactivado"}</b>\n` +
      `• Licencia: <b>${escapeHtml(g.licenseLabel)}</b>\n` +
      `• Admins locales: <code>${escapeHtml(g.adminsLabel)}</code>\n` +
      `• Bizum: <code>${escapeHtml(g.bizumsLabel || "Por defecto")}</code>\n` +
      `• Comisión: <b>${g.commissionPct}%</b>`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: g.enabled ? "🔴 Desactivar bot" : "🟢 Activar bot", callback_data: `p:gtog:${g.index}` },
          { text: "⏳ +30 días licencia", callback_data: `p:glic30:${g.index}` }
        ],
        [
          { text: "♾️ Licencia ilimitada", callback_data: `p:glic0:${g.index}` },
          { text: "🚪 Sacar bot del grupo", callback_data: `p:gleaveask:${g.index}` }
        ],
        [
          { text: "💶 5%", callback_data: `p:gfee:${g.index}:5` },
          { text: "💶 10%", callback_data: `p:gfee:${g.index}:10` },
          { text: "💶 15%", callback_data: `p:gfee:${g.index}:15` }
        ],
        [
          { text: "⬅️ Volver a grupos", callback_data: "p:groups" },
          { text: "🏠 Menú", callback_data: "p:main" }
        ]
      ]
    };
    return { html, keyboard };
  }

  async function handleCallbackQuery(cq) {
    const chatId = cq.message && cq.message.chat ? String(cq.message.chat.id) : "";
    const messageId = cq.message ? cq.message.message_id : null;
    const data = String(cq.data || "");

    const fakeMsg = { chat: cq.message && cq.message.chat, from: cq.from };
    if (!isAuthorizedUser(fakeMsg)) {
      await answerCallbackQuery(cq.id, "🔒 Acceso denegado.");
      return;
    }
    setAdminChatId(chatId);

    const parts = data.split(":");
    const action = parts[1] || "main";

    if (action === "main") {
      const { html, keyboard } = buildInlineMainPanel();
      await editMessageText(chatId, messageId, html, keyboard);
      await answerCallbackQuery(cq.id);
      return;
    }

    if (action === "groups") {
      const { html, keyboard } = buildInlineGroupsPanel();
      await editMessageText(chatId, messageId, html, keyboard);
      await answerCallbackQuery(cq.id);
      return;
    }

    if (action === "grp") {
      const { html, keyboard } = buildInlineGroupDetailPanel(parts[2]);
      await editMessageText(chatId, messageId, html, keyboard);
      await answerCallbackQuery(cq.id);
      return;
    }

    if (action === "gtog" && actions.panelGroupAction) {
      const msg = await actions.panelGroupAction({ type: "toggle", index: Number(parts[2]) });
      const { html, keyboard } = buildInlineGroupDetailPanel(parts[2]);
      await editMessageText(chatId, messageId, `${escapeHtml(msg)}\n\n${html}`, keyboard);
      await answerCallbackQuery(cq.id, msg);
      return;
    }

    if ((action === "glic30" || action === "glic0") && actions.panelGroupAction) {
      const days = action === "glic30" ? 30 : 0;
      const msg = await actions.panelGroupAction({ type: "license", index: Number(parts[2]), days });
      const { html, keyboard } = buildInlineGroupDetailPanel(parts[2]);
      await editMessageText(chatId, messageId, `${escapeHtml(msg)}\n\n${html}`, keyboard);
      await answerCallbackQuery(cq.id, msg);
      return;
    }

    if (action === "gpay" && actions.panelGroupAction) {
      const msg = await actions.panelGroupAction({ type: "pay", index: Number(parts[2]), mode: parts[3] });
      const { html, keyboard } = buildInlineGroupDetailPanel(parts[2]);
      await editMessageText(chatId, messageId, `${escapeHtml(msg)}\n\n${html}`, keyboard);
      await answerCallbackQuery(cq.id, msg);
      return;
    }

    if (action === "gfee" && actions.panelGroupAction) {
      const msg = await actions.panelGroupAction({ type: "fee", index: Number(parts[2]), pct: Number(parts[3]) });
      const { html, keyboard } = buildInlineGroupDetailPanel(parts[2]);
      await editMessageText(chatId, messageId, `${escapeHtml(msg)}\n\n${html}`, keyboard);
      await answerCallbackQuery(cq.id, msg);
      return;
    }

    if (action === "gleaveask") {
      const idx = Number(parts[2]);
      await editMessageText(
        chatId,
        messageId,
        `⚠️ <b>¿Seguro que quieres sacar el bot del grupo #${idx} y borrarlo del panel?</b>`,
        {
          inline_keyboard: [
            [
              { text: "🚪 Sí, sacar bot", callback_data: `p:gleaveyes:${idx}` },
              { text: "❌ Cancelar", callback_data: `p:grp:${idx}` }
            ]
          ]
        }
      );
      await answerCallbackQuery(cq.id);
      return;
    }

    if (action === "gleaveyes" && actions.panelGroupAction) {
      const msg = await actions.panelGroupAction({ type: "leave", index: Number(parts[2]) });
      const { html, keyboard } = buildInlineGroupsPanel();
      await editMessageText(chatId, messageId, `${escapeHtml(msg)}\n\n${html}`, keyboard);
      await answerCallbackQuery(cq.id, msg);
      return;
    }

    if (action === "pending") {
      const openList = actions.getOpenEscrowsCompact ? actions.getOpenEscrowsCompact() : [];
      const rows = openList.slice(0, 10).map((e) => [
        { text: `✅ Confirmar ${e.id} (${e.total} · ${e.buyer.slice(0, 16)})`, callback_data: `p:conf:${e.id}` }
      ]);
      rows.push([{ text: "⬅️ Volver al panel", callback_data: "p:main" }]);
      const html = openList.length === 0
        ? "✅ <b>No hay compras pendientes.</b>"
        : `💳 <b>COMPRAS PENDIENTES (${openList.length})</b>\nToca una para confirmar y entregar el PDF:`;
      await editMessageText(chatId, messageId, html, { inline_keyboard: rows });
      await answerCallbackQuery(cq.id);
      return;
    }

    if (action === "conf") {
      const resText = await actions.confirmEscrow(parts[2]);
      await answerCallbackQuery(cq.id, resText);
      const { html, keyboard } = buildInlineMainPanel();
      await editMessageText(chatId, messageId, `${escapeHtml(resText)}\n\n${html}`, keyboard);
      return;
    }

    if (action === "sales") {
      const text = actions.listSales("");
      await editMessageText(chatId, messageId, escapeHtml(text).slice(0, 3900), {
        inline_keyboard: [[{ text: "⬅️ Volver al panel", callback_data: "p:main" }]]
      });
      await answerCallbackQuery(cq.id);
      return;
    }

    if (action === "susp") {
      const text = actions.getSuspiciousReport();
      await editMessageText(chatId, messageId, escapeHtml(text).slice(0, 3900), {
        inline_keyboard: [[{ text: "⬅️ Volver al panel", callback_data: "p:main" }]]
      });
      await answerCallbackQuery(cq.id);
      return;
    }

    if (action === "verifyall") {
      const resText = await actions.verifyGreeting("todos");
      await answerCallbackQuery(cq.id, resText);
      const { html, keyboard } = buildInlineMainPanel();
      await editMessageText(chatId, messageId, `${escapeHtml(resText)}\n\n${html}`, keyboard);
      return;
    }

    if (action === "qr") {
      await answerCallbackQuery(cq.id, "Comprobando QR...");
      const st = actions.getStatus();
      if (st.botStatus === "ready") {
        await editMessageText(chatId, messageId, `✅ WhatsApp ya está conectado.`, {
          inline_keyboard: [[{ text: "⬅️ Volver al panel", callback_data: "p:main" }]]
        });
      } else if (lastQrRaw) {
        await sendQrToChat(chatId, lastQrRaw, "📲 Aquí tienes el QR actual:");
      } else {
        await actions.reconnectWhatsApp();
      }
      return;
    }

    if (action === "reconnect") {
      await answerCallbackQuery(cq.id, "Reiniciando WhatsApp...");
      await actions.reconnectWhatsApp();
      const { html, keyboard } = buildInlineMainPanel();
      await editMessageText(chatId, messageId, `🔄 Reconexión iniciada.\n\n${html}`, keyboard);
      return;
    }

    if (action === "logs") {
      await answerCallbackQuery(cq.id, "Generando backup...");
      const backup = actions.exportFullBackupJson();
      await sendDocumentBuffer(chatId, backup.buffer, backup.filename, "application/json", `💾 <b>Backup completo</b>`);
      return;
    }

    if (action === "web" && actions.createWebLoginLink) {
      const link = actions.createWebLoginLink();
      await answerCallbackQuery(cq.id, "Enlace privado creado");
      await sendMessage(
        chatId,
        `📱 <b>Acceso Web Móvil Privado (/admin)</b>\n` +
          `👉 ${escapeHtml(link)}\n\n` +
          `<i>🔒 Enlace cifrado de UN SOLO USO (caduca en 5 min). Solo abre desde tu móvil.</i>`
      );
      return;
    }

    if (action === "report" && actions.getWeeklyReport) {
      const text = actions.getWeeklyReport();
      await editMessageText(chatId, messageId, escapeHtml(text).slice(0, 3900), {
        inline_keyboard: [[{ text: "⬅️ Volver al panel", callback_data: "p:main" }]]
      });
      await answerCallbackQuery(cq.id);
      return;
    }

    await answerCallbackQuery(cq.id);
  }

  async function handleCommand(msg) {
    const chatId = String(msg.chat.id);
    const rawText = String(msg.text || "").trim();
    if (!rawText) return;

    if (!isAuthorizedUser(msg)) {
      if (typeof onUnauthorizedAccess === "function") {
        try {
          onUnauthorizedAccess({
            chatId,
            username: (msg.from && msg.from.username) || "",
            text: rawText
          });
        } catch (_) {}
      }
      await sendMessage(chatId, "🔒 Acceso denegado. Este bot es privado del administrador.");
      return;
    }

    // Remember admin's numeric chat_id automatically
    const wasUnknown = !getAdminChatId();
    setAdminChatId(chatId);

    const parts = rawText.split(/\s+/);
    const cmd = parts[0].toLowerCase().replace(/@[\w_]+$/, ""); // strip @botname suffix
    const args = parts.slice(1).join(" ").trim();

    if (cmd === "/start") {
      const renderHint = envChatId
        ? ""
        : `\n\n💡 <b>Consejo para Render:</b> añade la variable <code>TELEGRAM_ADMIN_CHAT_ID=${escapeHtml(chatId)}</code> en Render → Environment Variables para que te lleguen los QRs automáticamente incluso si Render reinicia sin disco persistente.`;

      await sendMessage(
        chatId,
        `👋 <b>¡Hola @${escapeHtml(cleanAdminUsername)}!</b>\n` +
          `✅ Chat vinculado correctamente (ID: <code>${escapeHtml(chatId)}</code>).\n` +
          `A partir de ahora te enviaré aquí los códigos QR automáticamente siempre que WhatsApp no esté vinculado o se cierre la sesión.\n\n` +
          `Escribe <code>/help</code> para ver todos los comandos de administrador.${renderHint}`
      );

      // If there's already a pending QR right now, send it immediately
      if (lastQrRaw && actions.getStatus().botStatus === "qr") {
        await sendQrToChat(chatId, lastQrRaw, "⚠️ WhatsApp está esperando vinculación ahora mismo:");
      }
      return;
    }

    if (wasUnknown && lastQrRaw && actions.getStatus().botStatus === "qr" && cmd !== "/qr") {
      await sendQrToChat(chatId, lastQrRaw, "⚠️ WhatsApp está esperando vinculación ahora mismo:");
    }

    if (cmd === "/panel" || cmd === "/botones") {
      const { html, keyboard } = buildInlineMainPanel();
      await sendMessage(chatId, html, { reply_markup: keyboard });
      return;
    }

    if (cmd === "/web" || cmd === "/admin") {
      if (actions.createWebLoginLink) {
        const link = actions.createWebLoginLink();
        await sendMessage(
          chatId,
          `📱 <b>Acceso Web Móvil Privado (/admin)</b>\n` +
            `👉 ${escapeHtml(link)}\n\n` +
            `<i>🔒 Enlace cifrado de UN SOLO USO (caduca en 5 min). Solo funciona desde móvil.</i>`
        );
      }
      return;
    }

    if (cmd === "/informe" || cmd === "/reporte") {
      const text = actions.getWeeklyReport ? actions.getWeeklyReport() : actions.listSales("");
      await sendMessage(chatId, escapeHtml(text));
      return;
    }

    if (cmd === "/help" || cmd === "/ayuda" || cmd === "/menu") {
      await sendMessage(chatId, buildHelpMessage());
      return;
    }

    if (cmd === "/chatid") {
      await sendMessage(
        chatId,
        `🆔 Tu Telegram <code>chat_id</code> es: <code>${escapeHtml(chatId)}</code>\n` +
          `Puedes ponerlo en Render como <code>TELEGRAM_ADMIN_CHAT_ID=${escapeHtml(chatId)}</code>.`
      );
      return;
    }

    if (cmd === "/estado" || cmd === "/status") {
      const st = actions.getStatus();
      const statusMap = {
        ready: "🟢 Conectado",
        qr: "🟡 Esperando escaneo de QR",
        reconnecting: "🟠 Reconectando...",
        logged_out: "🔴 Sesión cerrada (desvinculado)",
        starting: "⚪ Iniciando..."
      };
      const statusLabel = statusMap[st.botStatus] || st.botStatus;
      const lines = [
        `📊 <b>ESTADO — ${escapeHtml(botName)}</b>`,
        `• WhatsApp: <b>${statusLabel}</b>`,
        st.botPhone ? `• Número bot: <code>+${escapeHtml(st.botPhone)}</code>` : null,
        `• Grupos registrados: <b>${st.groupCount}</b>`,
        `• Compras abiertas: <b>${st.openEscrowsCount}</b> (por confirmar: <b>${st.pendingConfirmCount}</b>)`,
        `• Lista negra: <b>${st.blacklistCount}</b>`,
        `• Stripe: ${st.stripeConfigured ? "🟢 Configurado" : "⚪ No configurado"}`,
        `• Uptime: <code>${formatDuration(Date.now() - startedAt)}</code>`,
        `• URL web QR: ${escapeHtml(st.publicBaseUrl)}/qr`
      ].filter(Boolean);
      await sendMessage(chatId, lines.join("\n"));
      return;
    }

    if (cmd === "/qr") {
      const st = actions.getStatus();
      if (st.botStatus === "ready") {
        await sendMessage(
          chatId,
          `✅ WhatsApp ya está conectado${st.botPhone ? ` (<code>+${escapeHtml(st.botPhone)}</code>)` : ""}.\nSi quieres vincular otra cuenta o forzar un QR nuevo, usa <code>/desvincular</code>.`
        );
        return;
      }
      if (lastQrRaw) {
        await sendQrToChat(chatId, lastQrRaw, "📲 Aquí tienes el QR actual:");
        return;
      }
      await sendMessage(chatId, "⏳ Aún no hay un QR generado. Forzando reconexión para obtener uno...");
      await actions.reconnectWhatsApp();
      return;
    }

    if (cmd === "/reconectar") {
      await sendMessage(chatId, "🔄 Reiniciando conexión de WhatsApp...");
      await actions.reconnectWhatsApp();
      return;
    }

    if (cmd === "/desvincular") {
      await sendMessage(chatId, "🔌 Cerrando sesión actual de WhatsApp y borrando credenciales para generar un nuevo QR...");
      await actions.unlinkWhatsApp();
      return;
    }

    if (cmd === "/list" || cmd === "/pendientes") {
      const text = actions.listPendingEscrows();
      await sendMessage(chatId, escapeHtml(text));
      return;
    }

    if (cmd === "/ventas" || cmd === "/sales") {
      const text = actions.listSales(args);
      await sendMessage(chatId, escapeHtml(text));
      return;
    }

    if (cmd === "/confirm" || cmd === "/confirmar") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/confirm CS-1</code> o <code>/confirm 612345678</code>");
        return;
      }
      const resText = await actions.confirmEscrow(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/rechazar") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/rechazar CS-1</code>");
        return;
      }
      const resText = await actions.rejectEscrow(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/cancelar") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/cancelar CS-1</code>");
        return;
      }
      const resText = await actions.cancelEscrow(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/id") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/id CS-1</code> (o <code>/id 1</code>)");
        return;
      }
      const report = await actions.getEscrowReport(args);
      if (!report) {
        await sendMessage(chatId, `❌ No existe ninguna compra con código <b>${escapeHtml(args)}</b>.`);
        return;
      }
      await sendMessage(chatId, escapeHtml(report.summaryText));
      if (report.proof && report.proof.buffer) {
        await sendPhotoBuffer(
          chatId,
          report.proof.buffer,
          `📸 Captura de Bizum — <b>${escapeHtml(report.escrowId)}</b>`,
          `bizum-${report.escrowId}.jpg`
        );
      }
      for (let i = 0; i < (report.tickets || []).length; i++) {
        const t = report.tickets[i];
        await sendDocumentBuffer(
          chatId,
          t.buffer,
          t.filename || `entrada-${report.escrowId}-${i + 1}.pdf`,
          t.mimetype || "application/pdf",
          `📄 Entrada ${i + 1}/${report.tickets.length} — <b>${escapeHtml(report.escrowId)}</b>`
        );
      }
      return;
    }

    if (cmd === "/ig") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/ig 612345678</code> o <code>/ig nombre</code>");
        return;
      }
      const resText = actions.lookupUserIg(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/sospechosos") {
      const resText = actions.getSuspiciousReport();
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/verify") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/verify todos</code> o <code>/verify 612345678</code>");
        return;
      }
      const resText = await actions.verifyGreeting(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/fiable") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/fiable 612345678</code> o <code>/fiable quitar 612345678</code>");
        return;
      }
      const resText = actions.setVerifiedSeller(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/limpiar") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/limpiar 612345678</code>");
        return;
      }
      const resText = actions.clearUserReports(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/ban") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/ban 612345678 [motivo]</code>");
        return;
      }
      const resText = await actions.banPhone(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/unban") {
      if (!args) {
        await sendMessage(chatId, "❗ Uso: <code>/unban 612345678</code>");
        return;
      }
      const resText = actions.unbanPhone(args);
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/blacklist") {
      const resText = actions.listBlacklist();
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/grupos") {
      const resText = actions.listGroups();
      await sendMessage(chatId, escapeHtml(resText));
      return;
    }

    if (cmd === "/logs" || cmd === "/backup") {
      await sendMessage(chatId, "📦 Generando backup completo (grupos, compras, ventas, usuarios, entradas y logs)...");
      const backup = actions.exportFullBackupJson();
      const s = backup.summary || {};
      const caption =
        `💾 <b>Backup completo — ${escapeHtml(botName)}</b>\n` +
        `• Grupos: <b>${s.groups || 0}</b> · Perfiles: <b>${s.profiles || 0}</b>\n` +
        `• Compras/Escrows: <b>${s.escrows || 0}</b> · Ventas: <b>${s.sales || 0}</b>\n` +
        `• Lista negra: <b>${s.blacklist || 0}</b> · Archivos PDF/Bizum: <b>${s.ticketFiles || 0}</b>\n\n` +
        `<i>Guarda este archivo. Si el bot se reinicia, usa <code>/db</code> y envíamelo para restaurar todo.</i>`;
      await sendDocumentBuffer(chatId, backup.buffer, backup.filename, "application/json", caption);
      return;
    }

    if (cmd === "/db" || cmd === "/restore") {
      awaitingDbRestoreUntil = Date.now() + 10 * 60 * 1000;
      await sendMessage(
        chatId,
        `📥 <b>Restaurar base de datos y logs</b>\n` +
          `Envíame ahora el archivo <code>.json</code> (o <code>.js</code>) que descargaste con <code>/logs</code>.\n` +
          `<i>Tienes 10 minutos para adjuntarlo. Escribe <code>/cancelar_db</code> para cancelar.</i>`
      );
      return;
    }

    if (cmd === "/cancelar_db") {
      awaitingDbRestoreUntil = 0;
      await sendMessage(chatId, "❌ Restauración cancelada.");
      return;
    }

    await sendMessage(
      chatId,
      `❓ Comando no reconocido: <code>${escapeHtml(cmd)}</code>\nUsa <code>/help</code> para ver todos los comandos de admin.`
    );
  }

  async function handleDocument(msg) {
    const chatId = String(msg.chat.id);
    if (!isAuthorizedUser(msg)) {
      if (typeof onUnauthorizedAccess === "function") {
        try {
          onUnauthorizedAccess({
            chatId,
            username: (msg.from && msg.from.username) || "",
            text: `[documento: ${(msg.document && msg.document.file_name) || "archivo"}]`
          });
        } catch (_) {}
      }
      await sendMessage(chatId, "🔒 Acceso denegado. Este bot es privado del administrador.");
      return;
    }
    setAdminChatId(chatId);

    const doc = msg.document;
    const captionCmd = String(msg.caption || "").trim().toLowerCase();
    const isDirectDbCaption = captionCmd === "/db" || captionCmd === "/restore";
    const isAwaiting = awaitingDbRestoreUntil > Date.now();

    if (!isAwaiting && !isDirectDbCaption) {
      await sendMessage(
        chatId,
        `📄 Recibí <code>${escapeHtml((doc && doc.file_name) || "archivo")}</code>.\nSi quieres restaurarlo como base de datos, escribe primero <code>/db</code> y luego reenvíame el archivo.`
      );
      return;
    }

    const fileName = String((doc && doc.file_name) || "");
    if (!/\.(json|js)$/i.test(fileName) && !(doc && doc.mime_type && doc.mime_type.includes("json"))) {
      await sendMessage(chatId, "❗ Envía un archivo <code>.json</code> o <code>.js</code> generado con <code>/logs</code>.");
      return;
    }

    awaitingDbRestoreUntil = 0;
    await sendMessage(chatId, `⏳ Descargando y cargando <code>${escapeHtml(fileName || "backup.json")}</code>...`);
    try {
      const buf = await downloadTelegramFile(doc.file_id);
      const resultText = actions.importFullBackupJson(buf);
      await sendMessage(chatId, escapeHtml(resultText));
    } catch (err) {
      await sendMessage(chatId, `❌ Error restaurando la base de datos: ${escapeHtml(err.message || String(err))}`);
    }
  }

  async function registerBotCommands() {
    try {
      await tgRequest("setMyCommands", {
        commands: [
          { command: "panel", description: "🎛️ Panel interactivo con botones reales" },
          { command: "web", description: "📱 Enlace cifrado a la web móvil /admin" },
          { command: "informe", description: "📊 Informe semanal de ventas por grupo" },
          { command: "help", description: "Ver todos los comandos de admin" },
          { command: "estado", description: "Estado del bot y WhatsApp" },
          { command: "qr", description: "Enviar código QR actual de WhatsApp" },
          { command: "list", description: "Compras pendientes de Bizum/confirmación" },
          { command: "ventas", description: "Lista de ventas completadas por grupo" },
          { command: "logs", description: "Descargar backup completo (.json)" },
          { command: "db", description: "Restaurar backup (.json/.js) de /logs" },
          { command: "confirm", description: "Confirmar pago de una compra (CS-X o tel)" },
          { command: "id", description: "Ver informe, PDF y Bizum de una compra" },
          { command: "ig", description: "Buscar ficha e Instagram de un usuario" },
          { command: "sospechosos", description: "Ver cuentas sospechosas o reportadas" },
          { command: "reconectar", description: "Reiniciar conexión de WhatsApp" },
          { command: "desvincular", description: "Cerrar sesión de WhatsApp y pedir QR nuevo" }
        ]
      });
    } catch (err) {
      console.error("[TELEGRAM] No se pudieron registrar los comandos en menú:", err.message || err);
    }
  }

  async function pollLoop() {
    while (pollingActive) {
      try {
        const updates = await tgRequest(
          "getUpdates",
          {
            offset: pollingOffset,
            timeout: 25,
            allowed_updates: ["message", "callback_query"]
          },
          { timeoutMs: 35000 }
        );

        if (Array.isArray(updates)) {
          for (const upd of updates) {
            if (typeof upd.update_id === "number") {
              pollingOffset = Math.max(pollingOffset, upd.update_id + 1);
            }
            if (upd.callback_query) {
              try {
                await handleCallbackQuery(upd.callback_query);
              } catch (err) {
                console.error("[TELEGRAM] Error procesando botón callback:", err.message || err);
              }
            } else if (upd.message && upd.message.document) {
              try {
                await handleDocument(upd.message);
              } catch (err) {
                console.error("[TELEGRAM] Error procesando documento:", err.message || err);
                if (upd.message.chat && upd.message.chat.id) {
                  await sendMessage(
                    String(upd.message.chat.id),
                    `❌ Error procesando el archivo: ${escapeHtml(err.message || String(err))}`
                  ).catch(() => {});
                }
              }
            } else if (upd.message && upd.message.text) {
              try {
                await handleCommand(upd.message);
              } catch (err) {
                console.error("[TELEGRAM] Error procesando comando:", err.message || err);
                if (upd.message.chat && upd.message.chat.id) {
                  await sendMessage(
                    String(upd.message.chat.id),
                    `❌ Error ejecutando el comando: ${escapeHtml(err.message || String(err))}`
                  ).catch(() => {});
                }
              }
            }
          }
        }
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        if (err && err.errorCode === 409) {
          // Another Render instance is briefly polling during zero-downtime deploy
          await new Promise((r) => setTimeout(r, 8000));
        } else if (err && err.name === "AbortError") {
          await new Promise((r) => setTimeout(r, 1500));
        } else {
          console.error("[TELEGRAM] Error en getUpdates:", msg);
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    }
  }

  async function start() {
    if (!cleanToken) {
      console.log("[TELEGRAM] TELEGRAM_BOT_TOKEN no configurado. Puente Telegram desactivado.");
      return;
    }
    if (pollingActive) return;
    pollingActive = true;

    try {
      await tgRequest("deleteWebhook", { drop_pending_updates: false }).catch(() => {});
      const me = await tgRequest("getMe");
      console.log(
        `[TELEGRAM] Bot activo: @${me && me.username ? me.username : "bot"} (admin: @${cleanAdminUsername}${getAdminChatId() ? `, chat_id=${getAdminChatId()}` : ", esperando /start"})`
      );
      await registerBotCommands();
    } catch (err) {
      console.error("[TELEGRAM] Error conectando con Telegram API:", err.message || err);
    }

    pollLoop().catch((err) => {
      console.error("[TELEGRAM] Loop detenido inesperadamente:", err.message || err);
    });
  }

  async function notifyQr(qrString, reasonText = "") {
    if (!qrString) return;
    lastQrRaw = qrString;
    hadDisconnectOrQr = true;

    if (!cleanToken) return;
    const chatId = getAdminChatId();
    if (!chatId) {
      console.log(
        `[TELEGRAM] QR disponible, pero aún no conozco el chat_id de @${cleanAdminUsername}. Envía /start al bot de Telegram para recibirlo.`
      );
      return;
    }

    // Avoid sending duplicate identical QR within 5 seconds
    if (Date.now() - lastQrSentAt < 4000) return;
    await sendQrToChat(chatId, qrString, reasonText);
  }

  async function notifyConnected(botPhone = "") {
    lastQrRaw = "";
    if (!cleanToken) return;
    const chatId = getAdminChatId();
    if (!chatId) return;

    if (lastQrMessageId) {
      await deleteMessageSafe(chatId, lastQrMessageId);
      lastQrMessageId = null;
    }

    if (hadDisconnectOrQr || !sentInitialReady) {
      sentInitialReady = true;
      hadDisconnectOrQr = false;
      await sendMessage(
        chatId,
        `✅ <b>WhatsApp conectado correctamente</b>\n` +
          `🤖 Bot: <b>${escapeHtml(botName)}</b>` +
          (botPhone ? `\n📱 Número: <code>+${escapeHtml(botPhone)}</code>` : "")
      );
    }
  }

  async function notifyDisconnected({ loggedOut = false, statusCode = 0 } = {}) {
    if (!cleanToken) return;
    if (!loggedOut) return;

    hadDisconnectOrQr = true;
    const chatId = getAdminChatId();
    if (!chatId) return;

    await sendMessage(
      chatId,
      `⚠️ <b>WhatsApp se ha desvinculado</b> (código ${escapeHtml(String(statusCode))}).\n` +
        `🔄 Generando un nuevo código QR para volver a vincularlo...`
    );
  }

  async function notifySale(sale) {
    if (!cleanToken || !sale) return;
    const chatId = getAdminChatId();
    if (!chatId) return;

    const lines = [
      `💰 <b>NUEVA VENTA COMPLETADA — ${escapeHtml(sale.id)}</b>`,
      `🏷️ <b>Grupo:</b> ${escapeHtml(sale.groupName || "Grupo")}`,
      `💳 <b>Método:</b> ${escapeHtml(sale.paymentMethod || "Bizum")}`,
      `🛒 <b>Comprador:</b> ${escapeHtml(sale.buyer || "-")}`,
      `🎟️ <b>Vendedor:</b> ${escapeHtml(sale.seller || "-")}`,
      `🎫 <b>Entradas:</b> ${escapeHtml(String(sale.quantity || 1))}`,
      sale.eventName ? `🎉 <b>Evento:</b> ${escapeHtml(sale.eventName)}` : null,
      sale.eventDate ? `📅 <b>Fecha:</b> ${escapeHtml(sale.eventDate)}` : null,
      `💶 <b>Total:</b> ${Number(sale.totalEur || 0).toFixed(2)} € (Vendedor: ${Number(sale.basePriceEur || 0).toFixed(2)} € · Comisión: ${Number(sale.feeEur || 0).toFixed(2)} €)`
    ].filter(Boolean);

    await sendMessage(chatId, lines.join("\n"));
  }

  return {
    isConfigured,
    getAdminChatId,
    start,
    notifyQr,
    notifyConnected,
    notifyDisconnected,
    notifySale,
    sendMessage,
    sendDocumentBuffer
  };
}

module.exports = {
  createTelegramBridge
};
