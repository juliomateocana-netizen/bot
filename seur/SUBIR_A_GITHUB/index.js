require("dotenv").config();

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const pino = require("pino");
const qrcode = require("qrcode-terminal");
const QRCode = require("qrcode");
const {
  loadStore,
  saveStore,
  flushStore,
  ensureGroup,
  ensureGroupConfig,
  getGroupBrandName,
  phonesMatch,
  getGroupAdminPhones,
  isPhoneGroupAdmin,
  getGroupsManagedByPhone,
  recordSaleLog,
  getSalesLog,
  cleanPhone,
  normalizeMemberDefaults,
  upsertMember,
  markMemberLeft,
  recordMessageActivity,
  addReport,
  clearReports,
  recordFakeTicketAttempt,
  addToBlacklist,
  isBlacklisted,
  findPossibleAltOfBlacklisted,
  findDuplicateTicket,
  registerUsedTicket,
  unlockMemberGreeting,
  unlockAllPendingGreetings,
  updateUserProfile,
  findUserProfile,
  recordCompletedTrade,
  syncHistoricalTradeStats,
  recordUserRating,
  getUserTradeStats,
  getSellerTag,
  setMemberVerified,
  recordInvite,
  formatDate
} = require("./store");
const {
  analyzeMember,
  detectSuspiciousMessage
} = require("./antiscam");
const {
  ESCROW_STATUS,
  ensureEscrowStore,
  createEscrow,
  getEscrowById,
  matchesUser,
  getPendingTicketEscrowsForSeller,
  getPendingPaymentEscrowsForBuyer,
  getPendingProofEscrowsForBuyer,
  getActiveEscrowsForUser,
  getPendingAdminConfirmEscrows,
  getEscrowByAdminPollId,
  getEscrowByBuyerPollId,
  getPendingStripeEscrows,
  getEscrowByStripeSessionId,
  saveTicketMedia,
  saveProofMedia,
  loadProofBuffer,
  loadTicketBuffers,
  formatParty,
  formatEscrowStatusText
} = require("./escrow");
const {
  analyzeTicketPdf,
  computePdfFingerprint,
  formatEventDetailsBlock,
  formatPdfCheckShort
} = require("./pdfcheck");
const {
  getStripeKey,
  getPublicBaseUrl,
  parsePriceEur,
  calculateCommission,
  createEscrowCheckoutSession,
  getCheckoutSession
} = require("./stripepay");
const {
  classifyTradeIntent,
  recordBuyRequest,
  findInterestedBuyers,
  formatInterestedBuyersDm
} = require("./matchmaker");
const { createTelegramBridge } = require("./telegram");
const {
  encryptSecret,
  decryptSecret,
  escapeHtmlSafe,
  createSecurityGuard
} = require("./security");
const { createAdminMenuController } = require("./adminmenu");
const { createWebAdminHandler } = require("./webadmin");
const {
  isGeminiConfigured,
  isAiAvailable,
  isAiManuallyStopped,
  setAiManuallyStopped,
  analyzeTicketPdfWithAI,
  analyzeBizumProofWithAI
} = require("./ai_support");
const { createHelpTicketManager } = require("./help_tickets");

const GROUP_NAME_FILTER = (process.env.GROUP_NAME || "").trim().toLowerCase();
const COOLDOWN_MS = Number(process.env.COOLDOWN_SECONDS || 3) * 1000;
const DEFAULT_COUNTRY_CODE = cleanPhone(process.env.DEFAULT_COUNTRY_CODE || "34");
const AUTO_ANTI_SCAM = (process.env.AUTO_ANTI_SCAM || "true").toLowerCase() !== "false";
const AUTO_WARN_COOLDOWN_MS = 10 * 60 * 1000;
const ESCROW_ADMIN_PHONE = cleanPhone(process.env.ESCROW_ADMIN_PHONE || "34694311723");
const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_ADMIN_USERNAME = (process.env.TELEGRAM_ADMIN_USERNAME || "nebyzzz").trim();
const TELEGRAM_ADMIN_CHAT_ID = (process.env.TELEGRAM_ADMIN_CHAT_ID || "").trim();
const ADMIN_WEB_PASSWORD = (process.env.ADMIN_WEB_PASSWORD || "").trim();
const SECRET_ENCRYPTION_SEED = (
  process.env.ENCRYPTION_KEY ||
  `${TELEGRAM_BOT_TOKEN}:${ESCROW_ADMIN_PHONE}` ||
  "bot-default-seed"
).trim();

const securityGuard = createSecurityGuard({
  onAlert: async (event) => {
    const waText = [
      `🚨 *ALERTA DE SEGURIDAD — ${event.type}*`,
      `📍 *Origen:* ${event.source}`,
      `📌 *Detalle:* ${event.details}`
    ].join("\n");

    // 1) Alert via Telegram (@nebyzzz)
    if (typeof telegramBridge !== "undefined" && telegramBridge && typeof telegramBridge.sendMessage === "function") {
      const tgHtml =
        `🚨 <b>ALERTA DE SEGURIDAD — ${escapeHtmlSafe(event.type)}</b>\n` +
        `📍 <b>Origen:</b> ${escapeHtmlSafe(event.source)}\n` +
        `📌 <b>Detalle:</b> ${escapeHtmlSafe(event.details)}`;
      telegramBridge.sendMessage("", tgHtml).catch(() => {});
    }

    // 2) Alert via WhatsApp (694311723) if connected
    if (sock && botStatus === "ready" && ESCROW_ADMIN_PHONE) {
      sendPrivateText(ESCROW_ADMIN_PHONE, waText).catch(() => {});
    }
  }
});
const BIZUM_NUMBERS = (process.env.BIZUM_NUMBERS || "694 311 723, 711 516 311")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const BOT_NAME = (process.env.BOT_NAME || "Masa Universitaria Bot").trim();
const BOT_LOGO_PATH = path.join(__dirname, "logo.png");
const BANNER_PAGO_PATH = path.join(__dirname, "banner_pago.jpg");
const TUTORIAL_VIDEO_PATH = path.join(__dirname, "tutorial.mp4");
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const AUTH_DIR = path.join(DATA_DIR, "baileys_auth_v7");
const PORT = Number(process.env.PORT || 3000);
const FAKE_TICKET_BAN_THRESHOLD = 7;
const PROCESS_STARTED_AT = Date.now();

// Capture live server logs (last 200 entries) so /admin mobile web shows real-time Render logs
const liveServerLogs = [];
function pushServerLog(level, args) {
  const text = args
    .map((a) => (typeof a === "string" ? a : a instanceof Error ? a.message : (() => { try { return JSON.stringify(a); } catch (_) { return String(a); } })()))
    .join(" ")
    .slice(0, 500);
  if (!text.trim() || text.includes("▄") || text.includes("▀")) return; // skip huge ASCII QR art
  liveServerLogs.push({ ts: Date.now(), level, text });
  if (liveServerLogs.length > 200) liveServerLogs.shift();
}
const _origLog = console.log.bind(console);
const _origWarn = console.warn.bind(console);
const _origError = console.error.bind(console);
console.log = (...args) => { pushServerLog("info", args); _origLog(...args); };
console.warn = (...args) => { pushServerLog("warn", args); _origWarn(...args); };
console.error = (...args) => { pushServerLog("error", args); _origError(...args); };

const store = ensureEscrowStore(loadStore());
if (store && store.aiDisabled) {
  setAiManuallyStopped(true);
}
if (syncHistoricalTradeStats(store) > 0) {
  saveStore(store);
}
const lastReplyByUser = new Map();
const lastAutoWarnByUser = new Map();
const lastMatchDmByUser = new Map();
const lastGreetingRemindByUser = new Map();
const MATCH_DM_COOLDOWN_MS = 2 * 60 * 1000;
const GREETING_REMIND_COOLDOWN_MS = 60 * 1000;
const banPolls = new Map(); // pollId -> { groupId, groupName, target }
const ratingPolls = new Map(); // pollId -> { escrowId, seller, buyer, groupName }
const pendingDisputes = new Map(); // buyerKey -> { escrowId, groupId, groupName, seller, buyer, createdAt }
const pollMessageStore = new Map(); // pollId -> WAMessage.message
const pendingCompraWizards = []; // [{ step, groupId, groupName, buyer, seller, quantity, createdAt }]
const COMPRA_WIZARD_TTL_MS = 15 * 60 * 1000;
const processedMessageIds = new Set(); // Prevent duplicate command processing
const lidToPhoneCache = new Map(); // lid -> phone digits
const phoneToLidCache = new Map(); // phone digits -> lid

const helpTicketManager = createHelpTicketManager({
  sendPrivateMessage: (jid, text) => sendText(jid, text),
  getBotName: () => BOT_NAME,
  getPublicBaseUrl,
  getBotPhone: () => getBotPhoneDigits()
});

let sock = null;
let baileysApi = null;
let botStatus = "starting";
let latestQrDataUrl = "";
let reconnectTimer = null;

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Lightweight HTTP server for Render health checks (/health), QR scan (/qr), Redsys and Stripe
const server = http.createServer(async (req, res) => {
  securityGuard.applySecurityHeaders(res);
  const httpCheck = securityGuard.inspectHttpRequest(req);
  if (!httpCheck.allowed) {
    res.writeHead(httpCheck.status || 403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(httpCheck.reason || "Blocked");
    return;
  }

  const parsedUrl = new URL(req.url || "/", `http://localhost:${PORT}`);
  const urlPath = parsedUrl.pathname;

  // Mobile-only encrypted Admin Web Panel (/admin)
  if (urlPath.startsWith("/admin")) {
    await webAdminHandler.handleRequest(req, res, parsedUrl);
    return;
  }

  // Interactive 1-click AI Voice Call for !help tickets (/call/<token> & /api/call/<token>/...)
  if (urlPath.startsWith("/call/") || urlPath.startsWith("/api/call/")) {
    const handled = await helpTicketManager.handleCallHttpRequest(req, res, parsedUrl);
    if (handled) return;
  }

  if (urlPath === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        ok: true,
        status: botStatus,
        bot: BOT_NAME,
        stripeConfigured: Boolean(getStripeKey()),
        telegramConfigured: Boolean(TELEGRAM_BOT_TOKEN),
        telegramLinked: Boolean(TELEGRAM_ADMIN_CHAT_ID || (store && store.telegramAdminChatId)),
        geminiConfigured: Boolean(isGeminiConfigured()),
        geminiAvailable: Boolean(isAiAvailable()),
        geminiManuallyStopped: Boolean(isAiManuallyStopped()),
        activeHelpTickets: helpTicketManager.getActiveTicketCount()
      })
    );
    return;
  }

  // Short branded payment link redirect: /p/CS-1 -> full Stripe Checkout URL
  if (urlPath.startsWith("/p/")) {
    const escrowId = decodeURIComponent(urlPath.slice(3)).trim().toUpperCase();
    const escrow = getEscrowById(store, escrowId);
    if (escrow && escrow.stripeCheckoutUrl && escrow.status === ESCROW_STATUS.TICKET_RECEIVED) {
      res.writeHead(302, { Location: escrow.stripeCheckoutUrl });
      res.end();
      return;
    }
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${BOT_NAME}</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;}</style></head><body><h2>❌ Este enlace de pago ya no está activo o la compra ya fue completada.</h2></body></html>`
    );
    return;
  }

  if (urlPath === "/pago-ok") {
    const sessionId = parsedUrl.searchParams.get("session_id") || "";
    const escrowParam = parsedUrl.searchParams.get("escrow") || "";
    let delivered = false;

    try {
      if (sessionId) {
        const session = await getCheckoutSession(sessionId);
        if (session && session.payment_status === "paid") {
          const escrow =
            getEscrowByStripeSessionId(store, sessionId) ||
            getEscrowById(store, (session.metadata && session.metadata.escrowId) || escrowParam);
          if (escrow) {
            delivered = await completeEscrowByStripe(escrow, session);
          }
        }
      }
    } catch (err) {
      console.error("Error verificando /pago-ok:", err.message || err);
    }

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Pago completado — ${BOT_NAME}</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:20px;}</style></head><body><h1 style="color:#4ade80;">✅ ¡Pago confirmado!</h1><p>${delivered ? "Ya te hemos enviado tu entrada en PDF por WhatsApp." : "Estamos enviando tu entrada en PDF por WhatsApp ahora mismo. Revisa tu chat."}</p></body></html>`
    );
    return;
  }

  if (urlPath === "/pago-cancelado") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Pago cancelado — ${BOT_NAME}</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:20px;}</style></head><body><h1 style="color:#f87171;">❌ Pago cancelado</h1><p>Puedes volver a WhatsApp para reintentar el pago o escribir <b>!cancelar</b>.</p></body></html>`
    );
    return;
  }

  if (urlPath === "/stripe-webhook" && req.method === "POST") {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      try {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const event = JSON.parse(rawBody);
        if (event && event.type === "checkout.session.completed" && event.data && event.data.object && event.data.object.id) {
          const sessionId = event.data.object.id;
          // Always verify directly with Stripe API
          const verifiedSession = await getCheckoutSession(sessionId);
          if (verifiedSession && verifiedSession.payment_status === "paid") {
            const escrow =
              getEscrowByStripeSessionId(store, sessionId) ||
              getEscrowById(store, verifiedSession.metadata && verifiedSession.metadata.escrowId);
            if (escrow) {
              await completeEscrowByStripe(escrow, verifiedSession);
            }
          }
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ received: true }));
      } catch (err) {
        console.error("Error en /stripe-webhook:", err.message || err);
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid payload" }));
      }
    });
    return;
  }

  if (urlPath === "/" || urlPath === "/qr") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    const refreshMeta = botStatus === "ready" ? "" : '<meta http-equiv="refresh" content="5">';
    let bodyHtml = "<p>Iniciando WhatsApp... espera unos segundos.</p>";

    if (botStatus === "ready") {
      bodyHtml = '<p style="color:#4ade80;font-size:1.2rem;">✅ Bot conectado y activo.</p>';
    } else if (latestQrDataUrl) {
      bodyHtml = `<p>Escanea este QR en WhatsApp &gt; Dispositivos vinculados:</p><img src="${latestQrDataUrl}" alt="QR WhatsApp" style="background:#fff;padding:12px;border-radius:12px;max-width:300px;" />`;
    }

    res.end(
      `<!doctype html><html lang="es"><head><meta charset="utf-8">${refreshMeta}<title>${escapeHtmlSafe(BOT_NAME)}</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:20px;}</style></head><body><h1>${escapeHtmlSafe(BOT_NAME)}</h1>${bodyHtml}</body></html>`
    );
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor HTTP activo en puerto ${PORT} (salud: /health, QR público: /qr, panel móvil: /admin)`);
});

function isAllowedGroupName(groupName) {
  if (!GROUP_NAME_FILTER) return true;
  return String(groupName || "").trim().toLowerCase() === GROUP_NAME_FILTER;
}

function jidUser(jid) {
  if (!jid) return "";
  return String(jid).split("@")[0].split(":")[0];
}

function isGroupJid(jid) {
  return String(jid || "").endsWith("@g.us");
}

function isLidJid(jid) {
  return String(jid || "").endsWith("@lid");
}

function phoneToJid(phone) {
  const digits = cleanPhone(phone);
  return digits ? `${digits}@s.whatsapp.net` : "";
}

function cacheLidPhone(lid, phone) {
  const cleanP = cleanPhone(phone);
  if (lid && isLidJid(lid) && cleanP) {
    lidToPhoneCache.set(lid, cleanP);
    phoneToLidCache.set(cleanP, lid);
  }
}

function identityFromJid(jid, extra = {}) {
  const normalized = jid ? String(jid) : "";
  let phone = cleanPhone(extra.phone || "");
  let lid = isLidJid(normalized) ? normalized : (extra.lid || "");

  if (!phone && normalized.endsWith("@s.whatsapp.net")) {
    phone = cleanPhone(jidUser(normalized));
  }
  if (!phone && extra.altJid && String(extra.altJid).endsWith("@s.whatsapp.net")) {
    phone = cleanPhone(jidUser(extra.altJid));
  }
  if (!lid && extra.altJid && isLidJid(extra.altJid)) {
    lid = String(extra.altJid);
  }

  // Enrich from global LID <-> Phone cache
  if (!phone && lid && lidToPhoneCache.has(lid)) {
    phone = lidToPhoneCache.get(lid);
  }
  if (!lid && phone && phoneToLidCache.has(phone)) {
    lid = phoneToLidCache.get(phone);
  }
  if (lid && phone) {
    cacheLidPhone(lid, phone);
  }

  const key = phone || lid || normalized;
  const rawId = phone ? `${phone}@s.whatsapp.net` : normalized;
  return {
    key,
    phone,
    lid,
    name: extra.name || "",
    rawId
  };
}

function formatDisplayName(identity) {
  const displayPhone = identity.phone ? `+${identity.phone}` : identity.key;
  return identity.name ? `${identity.name} (${displayPhone})` : displayPhone;
}

function detectDeviceLabel(msgId) {
  if (!msgId || !baileysApi || typeof baileysApi.getDevice !== "function") return "";
  try {
    const dev = baileysApi.getDevice(msgId);
    const map = {
      ios: "iPhone (iOS)",
      android: "Android",
      web: "WhatsApp Web",
      desktop: "WhatsApp Desktop"
    };
    return map[dev] || dev || "";
  } catch (_) {
    return "";
  }
}

function formatUserIgCard(found, storeObj) {
  const { profile, stats } = found;
  const phone = profile.phone ? `+${profile.phone}` : "Desconocido";
  const name = profile.name || "Sin nombre";
  const ig = profile.instagram || "No registrado";
  const device = profile.device || "No detectado aún";
  const banned = isBlacklisted(storeObj, profile);

  const tradeStats = getUserTradeStats(storeObj, profile);
  const sellerTag = getSellerTag(tradeStats.ticketsSold, tradeStats.sales);
  const ticketsSoldCount = Math.max(tradeStats.ticketsSold, tradeStats.sales);
  const ratingStr = tradeStats.ratingPct !== null
    ? ` · ⭐ ${tradeStats.ratingPct}% (${tradeStats.ratingsPositive}👍/${tradeStats.ratingsNegative}⚠️)`
    : "";
  const verifiedGreetingStr = stats
    ? (stats.verifiedGreeting !== false ? "✅ Verificado en el grupo" : "⏳ Pendiente de verificación")
    : "ℹ️ Sin registro en grupo";

  const lines = [
    `🔎 *PERFIL COMPLETO DE USUARIO (ADMIN)*`,
    `👤 *Nombre:* ${name}`,
    `📱 *Teléfono:* ${phone}`,
    profile.lid ? `🆔 *LID:* ${profile.lid}` : null,
    `📸 *Instagram:* ${ig}`,
    `💻 *Dispositivo:* ${device}`,
    `🛡️ *Verificación:* ${verifiedGreetingStr}`,
    sellerTag ? `🏷️ *Rango:* ${sellerTag.badge} (${ticketsSoldCount} ent. vendidas)` : `🏷️ *Rango:* Sin ventas aún`,
    `🛒 *Compras:* ${tradeStats.purchases} · 🎟️ *Ventas:* ${tradeStats.sales}${ratingStr}`
  ].filter(Boolean);

  if (stats) {
    const since = stats.joinedAt ? formatDate(stats.joinedAt) : "-";
    lines.push(
      `📊 *Historial:* ${stats.messageCount} msgs · ${stats.reports} rep. · ${stats.fakeTicketAttempts} PDF falso · Desde ${since}`
    );
    if (stats.verified) lines.push("✅ Marcado como *vendedor fiable* por admins");
  }
  if (banned) {
    lines.push("🔨 *ESTADO: EN LISTA NEGRA*");
  }
  return lines.join("\n");
}

function formatPublicProfileCard(targetIdentity, storeObj, groupObj, mentionTag) {
  const tradeStats = getUserTradeStats(storeObj, targetIdentity);
  const sellerTag = getSellerTag(tradeStats.ticketsSold, tradeStats.sales);
  const ticketsSoldCount = Math.max(tradeStats.ticketsSold, tradeStats.sales);
  const memberRec =
    groupObj && groupObj.members
      ? (groupObj.members[targetIdentity.key] ||
          (targetIdentity.lid && groupObj.lidToKey && groupObj.members[groupObj.lidToKey[targetIdentity.lid]]) ||
          Object.values(groupObj.members).find(
            (m) =>
              m &&
              ((targetIdentity.lid && m.lid === targetIdentity.lid) ||
                (targetIdentity.phone && m.phone && phonesMatch(m.phone, targetIdentity.phone)))
          ))
      : null;

  const lines = [`📊 *Perfil de ${mentionTag}*`];
  if (sellerTag) {
    lines.push(`🏷️ Rango: *${sellerTag.badge}*`);
  }
  if (memberRec && memberRec.verified) {
    lines.push(`🛡️ *Verificado por admins*`);
  }
  lines.push(`🛒 Compras realizadas: *${tradeStats.purchases}*`);
  lines.push(
    ticketsSoldCount > tradeStats.sales
      ? `🎟️ Ventas realizadas: *${tradeStats.sales}* (${ticketsSoldCount} entradas)`
      : `🎟️ Ventas realizadas: *${tradeStats.sales}*`
  );
  if (tradeStats.ratingPct !== null) {
    lines.push(`⭐ Fiabilidad: *${tradeStats.ratingPct}%* (${tradeStats.ratingsPositive} 👍 / ${tradeStats.ratingsNegative} ⚠️)`);
  }
  if (memberRec && Array.isArray(memberRec.reports) && memberRec.reports.length > 0) {
    lines.push(`⚠️ Alertas/reportes activos: *${memberRec.reports.length}*`);
  }
  return lines.join("\n");
}

function buildHelpText(brandName, { isGroupAdmin = false, isSuper = false } = {}) {
  const lines = [
    `🎟️ *${brandName}* — Comandos disponibles:`,
    ``,
    `📌 *En el grupo:*`,
    `• \`!compra @vendedor\` — Compra segura guiada por privado`,
    `• \`!compra @vendedor <precio> [cantidad]\` — Compra segura directa`,
    `• \`!perfil\` / \`!perfil @usuario\` — Ver tu perfil o el de otro usuario (rango, verificación y ventas)`,
    `• \`!yo\` — Ver tu historial de compras, ventas y rango`,
    `• \`!sospechosos\` — Ver cuentas con alertas o reportes`,
    `• \`!reportar @usuario motivo\` — Reportar a un posible estafador`,
    `• \`!help\` — Ver esta lista de comandos`,
    ``,
    `💬 *Por privado con el bot:*`,
    `• \`!estado\` — Ver tus compras activas`,
    `• \`!pagado\` — Avisar de que ya enviaste el Bizum`,
    `• \`!cancelar\` — Cancelar una compra activa`,
    ...(isAiAvailable() ? [`• \`!cerrar\` — Cerrar tu ticket de ayuda abierto`] : [])
  ];

  if (isGroupAdmin || isSuper) {
    lines.push(
      ``,
      `👮 *Comandos de Admin (en tu grupo):*`,
      `• \`!perfil @usuario\` — Recibir por privado la ficha completa del usuario`,
      `• \`!verify @todos\` / \`!verify @usuario\` — Verificar miembros pendientes`,
      `• \`!fiable @usuario\` / \`!fiable quitar @usuario\` — Marcar o quitar vendedor fiable`,
      `• \`!limpiar @usuario\` — Borrar reportes de un usuario`,
      `• \`!ig @usuario\` — Consultar Instagram y ficha del usuario`,
      `• \`!id <código>\` — Recibir informe completo de una compra (PDF + Bizum)`,
      ``,
      `🔐 *Comandos de Admin (por privado):*`,
      `• \`!list\` / \`!pendientes\` — Ver compras pendientes de tu grupo`,
      `• \`!confirm <CS-X o teléfono>\` — Confirmar Bizum y entregar PDF`,
      `• \`SI\` / \`NO\` — Aprobar o rechazar una compra pendiente`,
      `• \`!perfil <teléfono o nombre>\` / \`!ig <teléfono>\` — Ficha completa de un usuario`,
      `• \`!id <código>\` — Ver informe de una compra`
    );
  }

  if (isSuper) {
    lines.push(
      ``,
      `🎛️ *Super Admin (por privado):*`,
      `• \`menu\` / \`!panel\` — Abrir panel interactivo multi-grupo`,
      `• \`!stopai\` / \`!startai\` — Desactivar o reactivar la IA en todo el bot`
    );
  }

  return lines.join("\n");
}

function isEscrowAdmin(identity) {
  if (!ESCROW_ADMIN_PHONE || !identity) return false;
  const cachedAdminLid = phoneToLidCache.get(ESCROW_ADMIN_PHONE);
  if (cachedAdminLid && (identity.lid === cachedAdminLid || identity.key === cachedAdminLid || identity.rawId === cachedAdminLid)) {
    return true;
  }
  const phone = cleanPhone(identity.phone || (identity.lid && lidToPhoneCache.get(identity.lid)) || "");
  if (phone) {
    if (
      phone === ESCROW_ADMIN_PHONE ||
      (phone.length >= 9 && (phone.endsWith(ESCROW_ADMIN_PHONE) || ESCROW_ADMIN_PHONE.endsWith(phone)))
    ) {
      if (identity.lid) cacheLidPhone(identity.lid, ESCROW_ADMIN_PHONE);
      return true;
    }
  }
  // Fallback: check persisted userProfiles for admin's LID mapping across restarts
  if (identity.lid && store && store.userProfiles) {
    for (const p of Object.values(store.userProfiles)) {
      if (!p || p.lid !== identity.lid || !p.phone) continue;
      if (phonesMatch(p.phone, ESCROW_ADMIN_PHONE)) {
        cacheLidPhone(identity.lid, ESCROW_ADMIN_PHONE);
        return true;
      }
    }
  }
  return false;
}

function isSuperAdmin(identity) {
  return isEscrowAdmin(identity);
}

function getIdentityResolvedPhone(identity) {
  if (!identity) return "";
  const direct = cleanPhone(identity.phone || (identity.lid && lidToPhoneCache.get(identity.lid)) || "");
  if (direct) return direct;
  if (identity.lid && store) {
    if (store.userProfiles) {
      for (const p of Object.values(store.userProfiles)) {
        if (!p || p.lid !== identity.lid || !p.phone) continue;
        const resolved = cleanPhone(p.phone);
        if (resolved) {
          cacheLidPhone(identity.lid, resolved);
          return resolved;
        }
      }
    }
    if (store.groups) {
      for (const g of Object.values(store.groups)) {
        if (!g) continue;
        const mappedKey = g.lidToKey && g.lidToKey[identity.lid];
        const m =
          (mappedKey && g.members && g.members[mappedKey]) ||
          (g.members && Object.values(g.members).find((x) => x && x.lid === identity.lid && x.phone));
        if (m && m.phone) {
          const resolved = cleanPhone(m.phone);
          if (resolved) {
            cacheLidPhone(identity.lid, resolved);
            return resolved;
          }
        }
      }
    }
  }
  return "";
}

function isGroupOwnerOrAdmin(groupId, identity) {
  if (!identity) return false;
  if (isSuperAdmin(identity)) return true;
  if (!groupId) return false;
  const phone = getIdentityResolvedPhone(identity);
  if (!phone) return false;
  return isPhoneGroupAdmin(store, groupId, phone);
}

function getManagedGroupIdsForIdentity(identity) {
  if (!identity) return [];
  if (isSuperAdmin(identity)) return Object.keys(store.groups || {});
  const phone = getIdentityResolvedPhone(identity);
  if (!phone) return [];
  return getGroupsManagedByPhone(store, phone);
}

function getNotificationAdminsForGroup(groupId) {
  const localAdmins = groupId ? getGroupAdminPhones(store, groupId) : [];
  if (localAdmins.length > 0) return localAdmins;
  return ESCROW_ADMIN_PHONE ? [ESCROW_ADMIN_PHONE] : [];
}

function isGroupEnabled(groupId) {
  if (!groupId) return true;
  const group = store && store.groups && store.groups[groupId];
  if (!group || !group.config) return true;
  return group.config.enabled !== false;
}

function getOrderedGroupEntries() {
  return Object.entries(store.groups || {}).map(([groupId, group], idx) => {
    const config = ensureGroupConfig(store, groupId, group.name || "");
    return {
      index: idx + 1,
      groupId,
      group,
      config,
      brandName: getGroupBrandName(store, groupId, group.name || groupId)
    };
  });
}

function resolveGroupBySelector(selector) {
  const clean = String(selector || "").trim();
  if (!clean) return null;
  const entries = getOrderedGroupEntries();

  // Match by #1 or 1
  const numMatch = clean.match(/^#?(\d+)$/);
  if (numMatch) {
    const idx = Number(numMatch[1]);
    return entries.find((e) => e.index === idx) || null;
  }

  // Exact groupId
  const exact = entries.find((e) => e.groupId === clean);
  if (exact) return exact;

  // Partial name or brandName match
  const lower = clean.toLowerCase();
  return (
    entries.find(
      (e) =>
        String(e.brandName || "").toLowerCase().includes(lower) ||
        String((e.group && e.group.name) || "").toLowerCase().includes(lower)
    ) || null
  );
}

function normalizePhoneWithCountry(raw) {
  const digits = cleanPhone(raw);
  if (!digits) return "";
  if (digits.length === 9 && DEFAULT_COUNTRY_CODE) {
    return `${DEFAULT_COUNTRY_CODE}${digits}`;
  }
  return digits;
}

function parsePhoneListInput(rawText) {
  const cleaned = String(rawText || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if (!cleaned) return [];
  const results = [];
  for (const chunk of cleaned.split(/[,;\n]+/)) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const allDigits = cleanPhone(trimmed);
    if (allDigits.length > 15) {
      for (const part of trimmed.split(/\s+/).filter(Boolean)) {
        const norm = normalizePhoneWithCountry(part);
        if (norm.length >= 9) results.push(norm);
      }
    } else {
      const norm = normalizePhoneWithCountry(trimmed);
      if (norm.length >= 9) results.push(norm);
    }
  }
  return results;
}

function maskSecret(secret) {
  const s = String(secret || "").trim();
  if (!s) return "No configurada";
  if (s.length <= 8) return "****";
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

function recordAndNotifySale(escrow, paymentMethodLabel = "Bizum") {
  if (!escrow) return;
  const brandName = getGroupBrandName(store, escrow.sourceGroupId, escrow.sourceGroupName || "Grupo");
  const pricing = escrow.pricing || { basePriceEur: 0, feeEur: 0, totalEur: 0 };
  const eventInfo = escrow.eventInfo || (escrow.pdfCheck && escrow.pdfCheck.eventInfo) || {};

  const sale = {
    id: escrow.id,
    groupId: escrow.sourceGroupId || "",
    groupName: brandName,
    buyer: formatParty(escrow.buyer),
    seller: formatParty(escrow.seller),
    quantity: escrow.quantity || 1,
    basePriceEur: pricing.basePriceEur || 0,
    feeEur: pricing.feeEur || 0,
    totalEur: pricing.totalEur || 0,
    paymentMethod: paymentMethodLabel,
    eventName: eventInfo.eventName || "",
    eventDate: eventInfo.eventDate || "",
    completedAt: escrow.completedAt || Date.now()
  };

  const added = recordSaleLog(store, sale);
  if (added) {
    saveStore(store, { immediate: true });
    if (typeof telegramBridge !== "undefined" && telegramBridge && typeof telegramBridge.notifySale === "function") {
      telegramBridge.notifySale(sale).catch((err) => {
        console.error("[TELEGRAM] Error notificando venta:", err.message || err);
      });
    }
  }

  // Announce seller rank upgrade automatically in the group
  if (escrow._sellerTagUpgraded && escrow.sourceGroupId && sock && botStatus === "ready") {
    const { newTag, ticketsSold } = escrow._sellerTagUpgraded;
    delete escrow._sellerTagUpgraded;
    const mentionJid =
      (escrow.seller && (escrow.seller.rawId || escrow.seller.lid || (escrow.seller.phone ? phoneToJid(escrow.seller.phone) : ""))) || "";
    const mentionTag = mentionJid ? `@${jidUser(mentionJid)}` : formatParty(escrow.seller);
    const qtyText = ticketsSold === 1 ? "1 entrada vendida" : `${ticketsSold} entradas vendidas`;
    sock.sendMessage(escrow.sourceGroupId, {
      text: `🎉 *¡Nuevo rango de vendedor!*\n${mentionTag} ha obtenido el tag *${newTag.badge}* (${qtyText} por Compra Segura).`,
      mentions: mentionJid ? [mentionJid] : []
    }).catch((err) => {
      console.error("[TAG] Error anunciando nuevo rango:", err.message || err);
    });
  }
}

function formatSalesListText(filterQuery = "") {
  const sales = getSalesLog(store, filterQuery);
  if (sales.length === 0) {
    return filterQuery
      ? `ℹ️ No hay ventas registradas que coincidan con "${filterQuery}".`
      : "ℹ️ Todavía no hay ventas registradas.";
  }

  let totalVolume = 0;
  let totalFees = 0;
  let totalTickets = 0;
  const byGroup = new Map();

  for (const s of sales) {
    totalVolume += Number(s.totalEur) || 0;
    totalFees += Number(s.feeEur) || 0;
    totalTickets += Number(s.quantity) || 1;
    const gName = s.groupName || "Grupo";
    if (!byGroup.has(gName)) byGroup.set(gName, { count: 0, total: 0, fees: 0 });
    const stat = byGroup.get(gName);
    stat.count += 1;
    stat.total += Number(s.totalEur) || 0;
    stat.fees += Number(s.feeEur) || 0;
  }

  const lines = [
    `💰 REGISTRO DE VENTAS${filterQuery ? ` (${filterQuery})` : ""}`,
    `📊 Total: ${sales.length} venta(s) · ${totalTickets} entrada(s)`,
    `💶 Volumen: ${totalVolume.toFixed(2)} € · Comisiones: ${totalFees.toFixed(2)} €`
  ];

  if (byGroup.size > 1) {
    lines.push("", "🏷️ Por grupo:");
    for (const [gName, st] of byGroup.entries()) {
      lines.push(`• ${gName}: ${st.count} venta(s) · ${st.total.toFixed(2)} € (com: ${st.fees.toFixed(2)} €)`);
    }
  }

  lines.push("", "🧾 Últimas ventas:");
  const recent = sales.slice(-15).reverse();
  for (const s of recent) {
    const ev = s.eventName ? ` · ${s.eventName}` : "";
    lines.push(
      `• ${s.id} [${s.groupName}] (${s.paymentMethod}) — ${Number(s.totalEur || 0).toFixed(2)} € (com: ${Number(s.feeEur || 0).toFixed(2)} €)\n  🛒 ${s.buyer} → 🎟️ ${s.seller} · ${s.quantity} ent.${ev} · ${formatDate(s.completedAt)}`
    );
  }
  return lines.join("\n");
}

function buildWeeklyReportText() {
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const cutoff = Date.now() - weekMs;
  const recent = getSalesLog(store, "").filter((s) => s && (s.completedAt || 0) >= cutoff);

  if (recent.length === 0) {
    return "📊 INFORME SEMANAL (últimos 7 días)\nℹ️ No hubo ventas completadas esta semana.";
  }

  let vol = 0;
  let fees = 0;
  let tickets = 0;
  const byGroup = new Map();
  for (const s of recent) {
    vol += Number(s.totalEur) || 0;
    fees += Number(s.feeEur) || 0;
    tickets += Number(s.quantity) || 1;
    const g = s.groupName || "Grupo";
    if (!byGroup.has(g)) byGroup.set(g, { count: 0, vol: 0, fees: 0 });
    const st = byGroup.get(g);
    st.count += 1;
    st.vol += Number(s.totalEur) || 0;
    st.fees += Number(s.feeEur) || 0;
  }

  const lines = [
    "📊 INFORME SEMANAL (últimos 7 días)",
    `• Ventas: ${recent.length} · Entradas: ${tickets}`,
    `• Volumen total: ${vol.toFixed(2)} €`,
    `• Comisiones ganadas: ${fees.toFixed(2)} €`,
    "",
    "🏷️ Desglose por grupo:"
  ];
  for (const [g, st] of byGroup.entries()) {
    lines.push(`• ${g}: ${st.count} venta(s) · ${st.vol.toFixed(2)} € (com: ${st.fees.toFixed(2)} €)`);
  }
  return lines.join("\n");
}

function buildSuperAdminPanelHelp() {
  const entries = getOrderedGroupEntries();
  const groupSummary = entries.length === 0
    ? "_(Ningún grupo registrado aún)_"
    : entries
        .map((e) => {
          const st = e.config.enabled ? "🟢" : "🔴";
          const adminsStr = e.config.admins.length > 0 ? e.config.admins.map((a) => `+${a}`).join(", ") : "Solo tú";
          const licStr = e.config.licenseExpiresAt
            ? ` · ⏳ ${formatDate(e.config.licenseExpiresAt)}`
            : " · ♾️";
          return `*#${e.index}* ${st} *${e.brandName}*\n   👮 Admins: ${adminsStr} · 💶 ${Math.round((e.config.commissionRate ?? 0.1) * 100)}%${licStr}`;
        })
        .join("\n");

  return [
    `🎛️ *PANEL SUPER ADMIN (Solo 694311723)*`,
    ``,
    `📋 *Grupos registrados:*`,
    groupSummary,
    ``,
    `⚙️ *Comandos del panel:*`,
    `• \`!panel grupos\` — Listar todos los grupos`,
    `• \`!panel añadir <link_whatsapp>\` — Unir el bot a un grupo nuevo`,
    `• \`!panel quitar <#>\` — Sacar el bot del grupo y eliminarlo del panel`,
    `• \`!panel info <#>\` — Ver configuración completa del grupo`,
    `• \`!panel activar <#>\` / \`!panel desactivar <#>\` — Encender o apagar bot en ese grupo`,
    `• \`!panel licencia <#> <días|ilimitada>\` — Dar días de suscripción a un grupo`,
    `• \`!panel nombre <#> <Nuevo Nombre>\` — Adaptar el nombre/marca del bot en ese grupo`,
    `• \`!panel bienvenida <#> <texto|defecto>\` — Bienvenida personalizada del grupo`,
    `• \`!panel admin <#> <teléfono>\` — Dar poderes de admin SOLO en ese grupo`,
    `• \`!panel quitaradmin <#> <teléfono>\` — Quitar admin de ese grupo`,
    `• \`!panel bizum <#> <num1, num2>\` — Configurar números Bizum de ese grupo`,
    `• \`!panel comision <#> <porcentaje>\` — Cambiar % comisión (ej: \`10\`)`,
    `• \`!panel ventas [grupo]\` — Ver historial y totales de ventas`
  ].join("\n");
}

async function handleSuperAdminPanel(senderJid, rawArgs) {
  const args = String(rawArgs || "").trim();
  if (!args || args.toLowerCase() === "help" || args.toLowerCase() === "menu") {
    await sendText(senderJid, buildSuperAdminPanelHelp());
    return;
  }

  const tokens = args.split(/\s+/);
  const sub = tokens[0].toLowerCase();
  const rest = tokens.slice(1);

  if (sub === "grupos" || sub === "list") {
    await sendText(senderJid, buildSuperAdminPanelHelp());
    return;
  }

  if (sub === "ventas" || sub === "sales") {
    await sendText(senderJid, formatSalesListText(rest.join(" ")));
    return;
  }

  if (sub === "añadir" || sub === "anadir" || sub === "unirse" || sub === "add" || sub === "join") {
    const link = rest.join(" ").trim();
    const codeMatch = link.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
    const inviteCode = codeMatch ? codeMatch[1] : (!link.includes(" ") && link.length >= 15 ? link : "");
    if (!inviteCode) {
      await sendText(senderJid, "❗ Uso: `!panel añadir https://chat.whatsapp.com/XXXXXXX`");
      return;
    }
    try {
      const joinedGroupId = await sock.groupAcceptInvite(inviteCode);
      let joinedName = "Nuevo Grupo";
      try {
        const meta = await sock.groupMetadata(joinedGroupId);
        joinedName = meta.subject || joinedName;
      } catch (_) {}

      const g = ensureGroup(store, joinedGroupId, joinedName);
      g.config.enabled = true;
      g.config.brandName = joinedName;
      saveStore(store);

      const entry = getOrderedGroupEntries().find((e) => e.groupId === joinedGroupId);
      const idxTag = entry ? `#${entry.index}` : joinedGroupId;
      await sendText(
        senderJid,
        [
          `✅ *Bot añadido y activado en el grupo ${idxTag}: ${joinedName}*`,
          `🏷️ Nombre/marca adaptado automáticamente a: *${joinedName}*`,
          ``,
          `Ahora puedes configurarlo SOLO para este grupo:`,
          `• \`!panel admin ${entry ? entry.index : 1} <teléfono>\``,
          `• \`!panel bizum ${entry ? entry.index : 1} <600111222, 600333444>\``,
          `• \`!panel nombre ${entry ? entry.index : 1} <Marca>\``
        ].join("\n")
      );
    } catch (err) {
      await sendText(senderJid, `❌ No pude unirme al grupo: ${err.message || err}`);
    }
    return;
  }

  // Commands targeting a specific group: <#> ...
  const targetEntry = resolveGroupBySelector(rest[0]);
  if (!targetEntry) {
    await sendText(
      senderJid,
      `❌ Grupo no encontrado ("${rest[0] || ""}"). Usa \`!panel\` para ver el número \`#\` de cada grupo.`
    );
    return;
  }

  const { index, groupId, config, brandName } = targetEntry;

  if (sub === "info" || sub === "ver") {
    const bizums = config.bizumNumbers.length > 0 ? config.bizumNumbers.join(", ") : `${BIZUM_NUMBERS.join(", ")} (por defecto)`;
    const admins = config.admins.length > 0 ? config.admins.map((a) => `+${a}`).join(", ") : "Ninguno (solo 694311723)";
    const licenseInfo = config.licenseExpiresAt
      ? (() => {
          const daysLeft = Math.ceil((config.licenseExpiresAt - Date.now()) / (24 * 60 * 60 * 1000));
          return daysLeft >= 0
            ? `⏳ Caduca el ${formatDate(config.licenseExpiresAt)} (${daysLeft} día/s)`
            : `🔴 Caducada el ${formatDate(config.licenseExpiresAt)}`;
        })()
      : "♾️ Ilimitada";

    await sendText(
      senderJid,
      [
        `🎛️ *CONFIGURACIÓN GRUPO #${index}*`,
        `• *Nombre WhatsApp:* ${targetEntry.group.name || groupId}`,
        `• *Marca del bot:* ${brandName}`,
        `• *Estado:* ${config.enabled ? "🟢 Activo" : "🔴 Desactivado"}`,
        `• *Licencia:* ${licenseInfo}`,
        `• *Admins locales:* ${admins}`,
        `• *Comisión:* ${Math.round((config.commissionRate ?? 0.1) * 100)}%`,
        `• *Bizums:* ${bizums}`,
        `• *Bienvenida:* ${config.welcomeMessage ? "✅ Personalizada" : "Por defecto"}`
      ].join("\n")
    );
    return;
  }

  if (sub === "licencia" || sub === "license" || sub === "renovar") {
    const valRaw = (rest[1] || "").trim().toLowerCase();
    if (!valRaw) {
      await sendText(senderJid, `❗ Uso: \`!panel licencia ${index} 30\` (días) o \`!panel licencia ${index} ilimitada\``);
      return;
    }
    if (["ilimitada", "infinita", "quitar", "none", "0"].includes(valRaw)) {
      config.licenseExpiresAt = null;
      config.licenseWarnedAt = null;
      config.enabled = true;
      saveStore(store, { immediate: true });
      await sendText(senderJid, `♾️ Licencia de *#${index} ${brandName}* cambiada a *ilimitada* (grupo activo).`);
      return;
    }
    const days = Number(valRaw);
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      await sendText(senderJid, `❗ Indica un número válido de días (1–3650) o \`ilimitada\`.`);
      return;
    }
    const baseTs = config.licenseExpiresAt && config.licenseExpiresAt > Date.now()
      ? config.licenseExpiresAt
      : Date.now();
    config.licenseExpiresAt = baseTs + days * 24 * 60 * 60 * 1000;
    config.licenseWarnedAt = null;
    config.enabled = true;
    saveStore(store, { immediate: true });
    await sendText(
      senderJid,
      `⏳ Licencia de *#${index} ${brandName}* activada por *${days} días* (vence el *${formatDate(config.licenseExpiresAt)}*).\nTe avisaré 3 días antes por Telegram y WhatsApp.`
    );
    return;
  }

  if (sub === "quitar" || sub === "salir" || sub === "eliminar" || sub === "leave" || sub === "remove") {
    let leftGroup = false;
    if (sock && botStatus === "ready") {
      try {
        await sock.groupLeave(groupId);
        leftGroup = true;
      } catch (err) {
        console.error(`Error saliendo del grupo ${groupId}:`, err.message || err);
      }
    }
    delete store.groups[groupId];
    saveStore(store);
    await sendText(
      senderJid,
      leftGroup
        ? `🚪 El bot ha salido de *#${index} ${brandName}* y el grupo ha sido eliminado del panel.`
        : `🗑️ Grupo *#${index} ${brandName}* eliminado del panel (si el bot seguía dentro, no pudo salir automáticamente).`
    );
    return;
  }

  if (sub === "activar" || sub === "enable") {
    config.enabled = true;
    saveStore(store);
    await sendText(senderJid, `🟢 Bot *activado* en *#${index} ${brandName}*.`);
    return;
  }

  if (sub === "desactivar" || sub === "disable") {
    config.enabled = false;
    saveStore(store);
    await sendText(senderJid, `🔴 Bot *desactivado* en *#${index} ${brandName}*.`);
    return;
  }

  if (sub === "nombre" || sub === "marca" || sub === "brand") {
    const newName = rest.slice(1).join(" ").trim();
    if (!newName) {
      await sendText(senderJid, `❗ Uso: \`!panel nombre ${index} Nuevo Nombre\``);
      return;
    }
    config.brandName = newName;
    saveStore(store);
    await sendText(senderJid, `🏷️ Marca del grupo *#${index}* actualizada a: *${newName}*.\nTodo lo que hable y ejecute el bot en ese grupo usará ese nombre.`);
    return;
  }

  if (sub === "admin" || sub === "addadmin") {
    const rawText = rest.slice(1).join(" ").trim();
    if (!rawText) {
      await sendText(senderJid, `❗ Uso: \`!panel admin ${index} 612345678\` (puedes poner varios separados por coma)`);
      return;
    }
    const parsedPhones = parsePhoneListInput(rawText);
    const added = [];
    for (const normalized of parsedPhones) {
      if (!config.admins.some((existing) => phonesMatch(existing, normalized))) {
        config.admins.push(normalized);
        added.push(`+${normalized}`);
      }
    }
    saveStore(store, { immediate: true });
    await sendText(
      senderJid,
      added.length > 0
        ? `👮 Añadido(s) como admin *SOLO en #${index} ${brandName}*: ${added.join(", ")}.`
        : `ℹ️ Esos números ya eran admin en *#${index} ${brandName}* o no eran válidos.`
    );
    return;
  }

  if (sub === "quitaradmin" || sub === "deladmin" || sub === "removeadmin") {
    const rawPhone = rest.slice(1).join(" ").trim();
    const normalized = normalizePhoneWithCountry(rawPhone);
    if (!normalized) {
      await sendText(senderJid, `❗ Uso: \`!panel quitaradmin ${index} 612345678\``);
      return;
    }
    const before = config.admins.length;
    config.admins = config.admins.filter((a) => !phonesMatch(a, normalized));
    saveStore(store, { immediate: true });
    await sendText(
      senderJid,
      config.admins.length < before
        ? `✅ Quitados permisos de admin a *+${normalized}* en *#${index} ${brandName}*.`
        : `❌ *+${normalized}* no estaba en la lista de admins de *#${index} ${brandName}*.`
    );
    return;
  }

  if (sub === "bizum" || sub === "bizums") {
    const rawList = rest.slice(1).join(" ").trim();
    if (!rawList) {
      await sendText(senderJid, `❗ Uso: \`!panel bizum ${index} 612 345 678, 699 888 777\``);
      return;
    }
    const nums = rawList.split(",").map((s) => s.trim()).filter(Boolean);
    config.bizumNumbers = nums;
    saveStore(store, { immediate: true });
    await sendText(
      senderJid,
      `📱 Bizums configurados para *#${index} ${brandName}*:\n${nums.map((n) => `• *${n}*`).join("\n")}`
    );
    return;
  }

  if (sub === "bienvenida" || sub === "welcome") {
    const msg = rest.slice(1).join(" ").trim();
    if (!msg) {
      await sendText(senderJid, `❗ Uso: \`!panel bienvenida ${index} ¡Bienvenido @user a ${brandName}!\` (o \`defecto\`)`);
      return;
    }
    config.welcomeMessage = msg.toLowerCase() === "defecto" || msg.toLowerCase() === "default" ? "" : msg;
    saveStore(store, { immediate: true });
    await sendText(
      senderJid,
      config.welcomeMessage
        ? `💬 Bienvenida personalizada guardada para *#${index} ${brandName}*.`
        : `💬 Bienvenida restablecida por defecto en *#${index} ${brandName}*.`
    );
    return;
  }

  if (sub === "comision" || sub === "fee") {
    const pct = Number(String(rest[1] || "").replace("%", "").replace(",", "."));
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) {
      await sendText(senderJid, `❗ Uso: \`!panel comision ${index} 10\` (número entre 0 y 50)`);
      return;
    }
    config.commissionRate = Math.round(pct * 100) / 10000;
    saveStore(store);
    await sendText(senderJid, `💶 Comisión de *#${index} ${brandName}* actualizada al *${pct}%*.`);
    return;
  }

  await sendText(senderJid, `❓ Subcomando desconocido: \`${sub}\`. Escribe \`!panel\` para ver las opciones.`);
}

function getCandidatePrivateJids(partyOrPhone) {
  const list = [];
  const push = (j) => {
    if (j && !list.includes(j)) list.push(j);
  };
  if (!partyOrPhone) return list;

  if (typeof partyOrPhone === "string") {
    const digits = cleanPhone(partyOrPhone);
    push(partyOrPhone.includes("@") ? partyOrPhone : phoneToJid(partyOrPhone));
    const cachedLid = digits && phoneToLidCache.get(digits);
    if (cachedLid) push(cachedLid);
    return list;
  }

  const phone = partyOrPhone.phone || (partyOrPhone.lid && lidToPhoneCache.get(partyOrPhone.lid)) || "";
  const lid = partyOrPhone.lid || (phone && phoneToLidCache.get(phone)) || "";

  // Baileys v7 natively resolves PN -> LID via signalRepository.lidMapping; try PN first, then LID
  if (phone) push(phoneToJid(phone));
  if (lid) push(lid);
  if (partyOrPhone.rawId) push(partyOrPhone.rawId);
  if (partyOrPhone.participantJid) push(partyOrPhone.participantJid);
  return list;
}

function getPrivateJid(partyOrPhone) {
  const candidates = getCandidatePrivateJids(partyOrPhone);
  return candidates[0] || "";
}

async function sendPrivateContent(partyOrPhone, content) {
  const candidates = getCandidatePrivateJids(partyOrPhone);

  // Use Baileys v7 lidMapping if available to enrich candidates
  if (sock && sock.signalRepository && sock.signalRepository.lidMapping) {
    const firstPn = candidates.find((j) => j.endsWith("@s.whatsapp.net"));
    if (firstPn) {
      try {
        const mappedLid = await sock.signalRepository.lidMapping.getLIDForPN(firstPn);
        if (mappedLid && !candidates.includes(mappedLid)) {
          cacheLidPhone(mappedLid, jidUser(firstPn));
          candidates.push(mappedLid);
        }
      } catch (_) {}
    }
  }

  let lastErr = null;
  for (const jid of candidates) {
    try {
      const res = await sock.sendMessage(jid, content);
      console.log(`[PRIVADO OK] -> ${jid}`);
      return { jid, res };
    } catch (err) {
      lastErr = err;
      console.error(`Fallo enviando privado a ${jid}:`, err.message || err);
    }
  }
  if (lastErr) throw lastErr;
  throw new Error("No valid private JID");
}

async function sendPrivateText(partyOrPhone, text) {
  const { jid } = await sendPrivateContent(partyOrPhone, { text });
  return jid;
}

async function sendPrivateWelcomePackage(memberIdentity, groupId, groupName) {
  const brandName = getGroupBrandName(store, groupId, groupName);
  const gCfg = ensureGroupConfig(store, groupId, groupName);
  const customWelcome = gCfg && gCfg.welcomeMessage ? gCfg.welcomeMessage.trim() : "";
  const headerLine = customWelcome
    ? customWelcome.replace(/@user\b/gi, "").replace(/\s{2,}/g, " ").trim()
    : `👋 *¡Bienvenido/a a ${brandName}!*`;

  const welcomeText = [
    headerLine,
    "",
    `🛡️ *¿Qué hace este bot?*`,
    `Hacemos de *intermediario seguro* para comprar y vender entradas sin estafas:`,
    `1️⃣ Pon *!compra @vendedor <precio>* en el grupo.`,
    `2️⃣ El vendedor nos pasa el *PDF original* y comprobamos que sea real y no esté duplicado.`,
    `3️⃣ Pagas por Bizum con el concepto del ticket, mandas la captura y al confirmarse recibes el PDF al instante.`,
    "",
    `💡 Usa *!help* en el grupo para ver todos los comandos.`
  ].join("\n");

  const { jid: privateJid } = await enqueueOutgoing(() =>
    sendPrivateContent(memberIdentity, { text: welcomeText })
  );

  const tutorialText = [
    "‼️ *TE ADJUNTO EL VÍDEO TUTORIAL DE COMO SE HACEN LAS COMPRAS-VENTAS EN ESTE GRUPO PARA QUE NADIE SALGA ESTAFADO JAMÁS*",
    "",
    "➡️ *Siempre que quieras comprar entradas más baratas por este grupo, siempre hazlo con el bot porque 100% vuestro dinero está seguro y la entrada está más que asegurada y entrega inmediata una vez el pago, que les den a eso de las esperas impertinentes, todo rápido y sencillo.*"
  ].join("\n");

  try {
    if (fs.existsSync(TUTORIAL_VIDEO_PATH)) {
      await enqueueOutgoing(() =>
        sock.sendMessage(privateJid, {
          video: { url: TUTORIAL_VIDEO_PATH },
          mimetype: "video/mp4",
          caption: tutorialText
        })
      );
    } else {
      await sendText(privateJid, tutorialText);
    }
  } catch (err) {
    console.error("Error enviando tutorial.mp4 por privado:", err.message || err);
    await sendText(privateJid, tutorialText);
  }

  await sendText(
    privateJid,
    `📸 *(Opcional)* Si quieres, respóndeme con tu *@instagram* (ej: \`@tu_usuario\`) para dejar tu perfil registrado en *${brandName}*.`
  );
  console.log(`[BIENVENIDA PRIVADA OK] grupo="${groupName}" -> ${privateJid}`);
}

async function sendPrivatePoll(partyOrPhone, name, values) {
  const { res } = await sendPrivateContent(partyOrPhone, {
    poll: { name, values, selectableCount: 1 }
  });
  if (res && res.key && res.key.id && res.message) {
    pollMessageStore.set(res.key.id, res.message);
    if (pollMessageStore.size > 300) {
      const oldest = pollMessageStore.keys().next().value;
      pollMessageStore.delete(oldest);
    }
  }
  return res;
}

function getBotPhoneDigits() {
  if (!sock || !sock.user || !sock.user.id) return "";
  return cleanPhone(jidUser(sock.user.id));
}

function unwrapMessage(message) {
  if (!message) return null;
  let m = message;
  for (let i = 0; i < 4; i++) {
    if (m.ephemeralMessage && m.ephemeralMessage.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage && m.viewOnceMessage.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2 && m.viewOnceMessageV2.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension && m.viewOnceMessageV2Extension.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage && m.documentWithCaptionMessage.message) m = m.documentWithCaptionMessage.message;
    else if (m.deviceSentMessage && m.deviceSentMessage.message) m = m.deviceSentMessage.message;
    else break;
  }
  return m;
}

function getMessageText(rawMsg) {
  const m = unwrapMessage(rawMsg && rawMsg.message);
  if (!m) return "";
  return (
    m.conversation ||
    (m.extendedTextMessage && m.extendedTextMessage.text) ||
    (m.imageMessage && m.imageMessage.caption) ||
    (m.videoMessage && m.videoMessage.caption) ||
    (m.documentMessage && m.documentMessage.caption) ||
    ""
  ).trim();
}

function getMentionedJids(rawMsg) {
  const m = unwrapMessage(rawMsg && rawMsg.message);
  if (!m) return [];
  const ctx =
    (m.extendedTextMessage && m.extendedTextMessage.contextInfo) ||
    (m.imageMessage && m.imageMessage.contextInfo) ||
    (m.documentMessage && m.documentMessage.contextInfo) ||
    null;
  return ctx && Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : [];
}

function getMediaPart(rawMsg) {
  const m = unwrapMessage(rawMsg && rawMsg.message);
  if (!m) return null;
  if (m.documentMessage) {
    return {
      kind: "document",
      mimetype: m.documentMessage.mimetype || "application/octet-stream",
      fileName: m.documentMessage.fileName || "archivo.pdf"
    };
  }
  if (m.imageMessage) {
    return {
      kind: "image",
      mimetype: m.imageMessage.mimetype || "image/jpeg",
      fileName: "imagen.jpg"
    };
  }
  if (m.videoMessage) {
    return {
      kind: "video",
      mimetype: m.videoMessage.mimetype || "video/mp4",
      fileName: "video.mp4"
    };
  }
  return null;
}

let outgoingQueueTail = Promise.resolve();
let lastOutgoingSendAt = 0;

function enqueueOutgoing(taskFn) {
  const run = async () => {
    const minSpacingMs = 350 + Math.floor(Math.random() * 250);
    const elapsed = Date.now() - lastOutgoingSendAt;
    if (elapsed < minSpacingMs) {
      await new Promise((r) => setTimeout(r, minSpacingMs - elapsed));
    }
    try {
      return await taskFn();
    } finally {
      lastOutgoingSendAt = Date.now();
    }
  };
  const next = outgoingQueueTail.then(run, run);
  outgoingQueueTail = next.catch(() => {});
  return next;
}

async function sendText(jid, text, quoted = null) {
  if (!sock || !jid) return null;
  const opts = quoted ? { quoted } : undefined;
  return await enqueueOutgoing(() => sock.sendMessage(jid, { text }, opts));
}

async function sendPoll(jid, name, values) {
  if (!sock || !jid) return null;
  const sent = await enqueueOutgoing(() =>
    sock.sendMessage(jid, {
      poll: {
        name,
        values,
        selectableCount: 1
      }
    })
  );
  if (sent && sent.key && sent.key.id && sent.message) {
    pollMessageStore.set(sent.key.id, sent.message);
    if (pollMessageStore.size > 300) {
      const oldest = pollMessageStore.keys().next().value;
      pollMessageStore.delete(oldest);
    }
  }
  return sent;
}

async function replyPrivately(rawMsg, sender, text) {
  try {
    const sentJid = await sendPrivateText(sender, text);
    try {
      await sock.sendMessage(rawMsg.key.remoteJid, {
        react: { text: "📩", key: rawMsg.key }
      });
    } catch (_) {}
    return sentJid;
  } catch (error) {
    console.error("No se pudo responder por privado:", error.message || error);
  }
  await sendText(rawMsg.key.remoteJid, text, rawMsg);
  return "";
}

async function fetchContactProfileInfo(jid) {
  const info = { hasProfilePic: null, about: null, isBusiness: false };
  if (!sock || !jid) return info;

  try {
    const picUrl = await sock.profilePictureUrl(jid, "preview");
    info.hasProfilePic = Boolean(picUrl);
  } catch (_) {
    info.hasProfilePic = false;
  }

  try {
    const statusRes = await sock.fetchStatus(jid);
    const entry = Array.isArray(statusRes) ? statusRes[0] : statusRes;
    if (entry && typeof entry.status === "string") {
      info.about = entry.status;
    }
  } catch (_) {
    info.about = "";
  }

  return info;
}

async function configureBotProfile() {
  if (!sock || !sock.user) return;

  if (BOT_NAME && typeof sock.updateProfileName === "function") {
    try {
      await sock.updateProfileName(BOT_NAME);
      console.log(`Nombre del bot: ${BOT_NAME}`);
    } catch (error) {
      console.error("Error cambiando nombre:", error.message || error);
    }
  }

  if (fs.existsSync(BOT_LOGO_PATH) && typeof sock.updateProfilePicture === "function") {
    try {
      const myJid = baileysApi.jidNormalizedUser(sock.user.id);
      await sock.updateProfilePicture(myJid, fs.readFileSync(BOT_LOGO_PATH));
      console.log("Logo del bot actualizado desde logo.png.");
    } catch (error) {
      console.error("No se pudo cambiar el logo automáticamente:", error.message || error);
    }
  }
}

function participantToIdentity(p) {
  const phoneJid =
    (p.jid && String(p.jid).endsWith("@s.whatsapp.net") && p.jid) ||
    (p.phoneNumber && String(p.phoneNumber).endsWith("@s.whatsapp.net") && p.phoneNumber) ||
    (p.id && String(p.id).endsWith("@s.whatsapp.net") && p.id) ||
    "";
  const lidJid =
    (p.lid && isLidJid(p.lid) && p.lid) ||
    (p.id && isLidJid(p.id) && p.id) ||
    "";

  return identityFromJid(phoneJid || p.id, {
    phone: phoneJid ? jidUser(phoneJid) : (p.phoneNumber ? jidUser(p.phoneNumber) : ""),
    lid: lidJid,
    altJid: phoneJid || p.phoneNumber || "",
    name: p.notify || p.name || ""
  });
}

async function syncGroupMetadata(meta) {
  if (!meta || !meta.id || !isAllowedGroupName(meta.subject)) return;

  const groupId = meta.id;
  const groupName = meta.subject || "";
  const participants = Array.isArray(meta.participants) ? meta.participants : [];
  const now = Date.now();

  ensureGroup(store, groupId, groupName);
  const activeKeys = new Set();

  for (const p of participants) {
    const identity = participantToIdentity(p);
    if (!identity.key) continue;
    upsertMember(store, groupId, groupName, identity, {
      timestamp: now,
      exactJoin: false,
      joinType: "sync"
    });
    activeKeys.add(identity.key);
  }

  const group = store.groups[groupId];
  if (group) {
    group.syncedOnce = true;
  }
  if (group && group.members && activeKeys.size > 0) {
    for (const [key, member] of Object.entries(group.members)) {
      if (member.active && !activeKeys.has(key)) {
        member.active = false;
        member.leftAt = now;
      }
    }
  }

  saveStore(store);
}

async function syncAllGroups() {
  try {
    const groupsMap = await sock.groupFetchAllParticipating();
    let count = 0;
    for (const meta of Object.values(groupsMap || {})) {
      if (isAllowedGroupName(meta.subject)) {
        await syncGroupMetadata(meta);
        count += 1;
      }
    }
    console.log(`Sincronizados ${count} grupo(s).`);
  } catch (error) {
    console.error("Error sincronizando grupos:", error.message || error);
  }
}

function isSenderAdminInMeta(meta, senderIdentity) {
  const participants = Array.isArray(meta && meta.participants) ? meta.participants : [];
  for (const p of participants) {
    if (p.admin !== "admin" && p.admin !== "superadmin") continue;
    const pId = participantToIdentity(p);
    if (matchesUser(pId, senderIdentity)) return true;
  }
  return false;
}

function findParticipantInMeta(meta, rawQuery, mentionedJids = []) {
  const groupId = meta.id;
  const groupName = meta.subject || "";
  const participants = Array.isArray(meta.participants) ? meta.participants : [];

  const resolved = participants.map((p) => {
    const identity = participantToIdentity(p);
    if (identity.key) {
      upsertMember(store, groupId, groupName, identity, {
        timestamp: Date.now(),
        exactJoin: false
      });
    }
    return { ...identity, participantJid: p.id };
  });
  saveStore(store);

  if (mentionedJids.length > 0) {
    const targetMention = mentionedJids[0];
    const mentioned = identityFromJid(targetMention);
    const match = resolved.find(
      (p) =>
        matchesUser(p, mentioned) ||
        p.participantJid === targetMention ||
        (p.lid && p.lid === targetMention) ||
        (p.rawId && p.rawId === targetMention)
    );
    if (match) return { status: "found", participant: match };
    // Fallback: use the mentioned JID directly if WhatsApp didn't list it in participants
    if (mentioned.key) return { status: "found", participant: { ...mentioned, participantJid: targetMention } };
    return { status: "not_found" };
  }

  const queryDigits = cleanPhone(rawQuery);
  if (!queryDigits || queryDigits.length < 5) return { status: "invalid" };

  let matches = resolved.filter((p) => p.phone === queryDigits);
  if (matches.length === 0 && DEFAULT_COUNTRY_CODE && !queryDigits.startsWith(DEFAULT_COUNTRY_CODE)) {
    const withCountry = `${DEFAULT_COUNTRY_CODE}${queryDigits}`;
    matches = resolved.filter((p) => p.phone === withCountry);
  }
  if (matches.length === 0) {
    matches = resolved.filter(
      (p) => p.phone && (p.phone.endsWith(queryDigits) || queryDigits.endsWith(p.phone))
    );
  }

  if (matches.length === 1) return { status: "found", participant: matches[0] };
  if (matches.length > 1) return { status: "ambiguous", matches };
  return { status: "not_found" };
}

function buildSuspiciousText(groupId, groupName) {
  const group = ensureGroup(store, groupId, groupName);
  const flagged = [];

  for (const [key, rawMember] of Object.entries(group.members)) {
    if (!rawMember || !rawMember.active) continue;
    const member = normalizeMemberDefaults(rawMember);
    if (member.verified && member.reports.length === 0) continue;

    const analysis = analyzeMember({
      memberRecord: member,
      participant: { key, phone: member.phone, name: member.name },
      contactInfo: {},
      defaultCountryCode: DEFAULT_COUNTRY_CODE
    });

    if (analysis.score >= 25 || member.reports.length > 0 || member.fakeTicketAttempts > 0) {
      flagged.push({ key, member, analysis });
    }
  }

  flagged.sort((a, b) => b.analysis.score - a.analysis.score);

  if (flagged.length === 0) {
    return "✅ Sin sospechosos activos.";
  }

  const lines = [`🚨 *Sospechosos (${flagged.length}):*`];
  for (const item of flagged.slice(0, 12)) {
    const phoneStr = item.member.phone ? `+${item.member.phone}` : item.key;
    const label = item.member.name ? `${item.member.name} (${phoneStr})` : phoneStr;
    const fakeTag = item.member.fakeTicketAttempts > 0 ? ` · ${item.member.fakeTicketAttempts} PDF falso` : "";
    lines.push(`• ${item.analysis.emoji} ${label} — ${item.analysis.level} (${item.analysis.score}/100)${fakeTag}`);
  }
  return lines.join("\n");
}

async function sendAdminBanAlert({ groupId, groupName, target, reasonText }) {
  const brandName = getGroupBrandName(store, groupId, groupName);
  const adminPhones = getNotificationAdminsForGroup(groupId);
  for (const adminPhone of adminPhones) {
    try {
      await sendPrivateText(
        adminPhone,
        `🚨 *ALERTA DE EXPULSIÓN — ${brandName}*\n👤 *${formatParty(target)}*\n📌 ${reasonText}`
      );
      const pollMsg = await sendPrivatePoll(
        adminPhone,
        `¿Expulsar y banear a ${formatParty(target)} de ${brandName}?`,
        ["🔨 Expulsar del grupo y banear", "ℹ️ Ignorar"]
      );
      if (pollMsg && pollMsg.key && pollMsg.key.id) {
        banPolls.set(pollMsg.key.id, { groupId, groupName: brandName, target, adminPhone });
      }
    } catch (err) {
      console.error(`Error enviando alerta de expulsión a ${adminPhone}:`, err.message || err);
    }
  }
}

async function kickAndBlacklistUser({ groupId, target, reason, adminJid }) {
  addToBlacklist(store, target, reason, Date.now());
  saveStore(store);

  let kicked = false;
  try {
    const meta = await sock.groupMetadata(groupId);
    const targetJids = [];
    for (const p of meta.participants || []) {
      const pId = participantToIdentity(p);
      if (matchesUser(target, pId)) {
        targetJids.push(p.id);
      }
    }
    if (targetJids.length > 0) {
      await sock.groupParticipantsUpdate(groupId, targetJids, "remove");
      kicked = true;
    }
  } catch (err) {
    console.error("Error expulsando del grupo:", err.message || err);
  }

  if (adminJid) {
    await sendText(
      adminJid,
      kicked
        ? `🔨 *${formatParty(target)}* expulsado del grupo y añadido a la lista negra.`
        : `⚠️ *${formatParty(target)}* añadido a la lista negra, pero no pude expulsarlo (haz admin al bot).`
    );
  }
}

async function requestAdminConfirmation(escrow, buyerJid, proofBuffer = null, proofMime = "image/jpeg") {
  const brandName = getGroupBrandName(store, escrow.sourceGroupId, escrow.sourceGroupName);
  const pricing = escrow.pricing || { basePriceEur: 0, feeEur: 0, totalEur: 0 };
  const qty = escrow.quantity || 1;
  const qtyLabel = qty === 1 ? "1 entrada" : `${qty} entradas`;
  const groupCfg = escrow.sourceGroupId ? ensureGroupConfig(store, escrow.sourceGroupId, escrow.sourceGroupName) : null;
  const groupBizums = groupCfg && Array.isArray(groupCfg.bizumNumbers) && groupCfg.bizumNumbers.length > 0
    ? groupCfg.bizumNumbers
    : BIZUM_NUMBERS;

  // Optional AI verification of the Bizum screenshot (runs ONLY if AI is available & has quota; skipped if !stopai or quota exhausted)
  let bizumAi = null;
  if (proofBuffer && isAiAvailable()) {
    const aiRes = await analyzeBizumProofWithAI({
      imageBuffer: proofBuffer,
      mimeType: proofMime,
      expectedAmountEur: pricing.totalEur,
      expectedConcept: escrow.id,
      allowedBizumNumbers: groupBizums
    });
    if (aiRes && aiRes.ok) {
      bizumAi = aiRes;
      escrow.bizumAiCheck = aiRes;

      const shouldReject =
        aiRes.isBizumScreenshot === false ||
        (aiRes.verdict === "RECHAZADO" && aiRes.confidence >= 75);

      if (shouldReject) {
        escrow.status = ESCROW_STATUS.WAITING_PROOF;
        saveStore(store);

        const issueList = aiRes.issues.length > 0
          ? aiRes.issues.map((i) => `• ${i}`).join("\n")
          : `• ${aiRes.reason || "La captura no cumple los requisitos del Bizum."}`;

        const reqHint = pricing.totalEur > 0
          ? `💶 Importe exacto: *${pricing.totalEur.toFixed(2)} €*\n📝 Concepto obligatorio: *${escrow.id}*`
          : `📝 Concepto obligatorio: *${escrow.id}*`;

        if (buyerJid) {
          await sendText(
            buyerJid,
            [
              `❌ *Captura de Bizum no válida (${escrow.id})*`,
              issueList,
              ``,
              reqHint,
              `📸 Envía de nuevo la captura correcta del Bizum completado para que pueda pasar a confirmación.`
            ].join("\n")
          );
        }
        return false;
      }
    }
  }

  if (proofBuffer) {
    try {
      saveProofMedia(escrow, proofBuffer, proofMime);
    } catch (err) {
      console.error("Error guardando captura de Bizum:", err.message || err);
    }
  }

  const pdfLine = escrow.pdfCheck ? `\n${formatPdfCheckShort(escrow.pdfCheck)}` : "";
  let bizumAiLine = "";
  if (bizumAi) {
    if (bizumAi.verdict === "VALIDO") {
      const amtText = bizumAi.detectedAmountEur !== null ? `${bizumAi.detectedAmountEur.toFixed(2)} €` : "importe OK";
      const conceptText = bizumAi.detectedConcept || escrow.id;
      bizumAiLine = `\n🤖 IA Bizum: ✅ *CORRECTO* (${amtText} · concepto ${conceptText})`;
    } else {
      const warnReason = bizumAi.issues[0] || bizumAi.reason || "Revisar captura manualmente";
      bizumAiLine = `\n🤖 IA Bizum: ⚠️ *REVISAR* — ${warnReason}`;
    }
  }
  const priceLine = pricing.totalEur > 0
    ? `\n💵 Total Bizum: *${pricing.totalEur.toFixed(2)} €* (Concepto: *${escrow.id}*)\n📤 Vendedor: *${pricing.basePriceEur.toFixed(2)} €* · Comisión: *${pricing.feeEur.toFixed(2)} €*`
    : `\n📝 Concepto: *${escrow.id}*`;

  const summary = `💳 *CONFIRMAR BIZUM — ${escrow.id}* (${brandName} · ${qtyLabel})\n🛒 ${formatParty(escrow.buyer)} → 🎟️ ${formatParty(escrow.seller)}${priceLine}${pdfLine}${bizumAiLine}`;
  const adminPhones = getNotificationAdminsForGroup(escrow.sourceGroupId);

  try {
    const pollTitle = pricing.totalEur > 0
      ? `¿Confirmar Bizum ${escrow.id} (${pricing.totalEur.toFixed(2)} €)?`
      : `¿Confirmar Bizum ${escrow.id}?`;

    const pollIds = [];
    for (const adminPhone of adminPhones) {
      try {
        if (proofBuffer) {
          await sendPrivateContent(adminPhone, { image: proofBuffer, mimetype: proofMime, caption: summary });
        } else {
          await sendPrivateText(adminPhone, summary);
        }

        const pollMsg = await sendPrivatePoll(
          adminPhone,
          pollTitle,
          ["✅ SÍ, confirmar y entregar entrada", "❌ NO, rechazar pago"]
        );
        if (pollMsg && pollMsg.key && pollMsg.key.id) {
          pollIds.push(pollMsg.key.id);
        }
      } catch (innerErr) {
        console.error(`Error notificando confirmación al admin ${adminPhone}:`, innerErr.message || innerErr);
      }
    }

    escrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
    escrow.buyerPollMsgId = null;
    escrow.adminPollMsgId = pollIds[0] || null;
    escrow.adminPollMsgIds = pollIds;
    saveStore(store);

    if (buyerJid) {
      await sendText(
        buyerJid,
        `⏳ *Captura enviada (${escrow.id}).* En cuanto el administrador de *${brandName}* confirme el Bizum, te mando ${qty === 1 ? "el PDF" : `los ${qty} PDFs`} aquí.`
      );
    }
    return true;
  } catch (err) {
    console.error("Error enviando confirmación al admin:", err.message || err);
    if (buyerJid) await sendText(buyerJid, "❌ No pude contactar con el administrador.");
    return false;
  }
}

async function sendEscrowFullReport(targetPartyOrJid, escrow) {
  const statusLabels = {
    WAITING_TICKET: "⏳ Esperando PDF del vendedor",
    TICKET_RECEIVED: "🎟️ PDF recibido — Esperando Bizum",
    WAITING_PROOF: "📸 Esperando captura de Bizum",
    WAITING_ADMIN_CONFIRM: "🔍 Pendiente de confirmar Bizum",
    COMPLETED: "✅ Completada",
    CANCELLED: "❌ Cancelada"
  };

  const qty = escrow.quantity || 1;
  const pricing = escrow.pricing || { basePriceEur: 0, feeEur: 0, totalEur: 0 };
  const tickets = loadTicketBuffers(escrow);
  const proof = loadProofBuffer(escrow);

  const eventBlock = formatEventDetailsBlock(escrow.eventInfo || (escrow.pdfCheck && escrow.pdfCheck.eventInfo));
  const lines = [
    `📋 *RESUMEN DE COMPRA ${escrow.id}*`,
    `📌 *Estado:* ${statusLabels[escrow.status] || escrow.status}`,
    eventBlock || null,
    `🛒 *Comprador:* ${formatParty(escrow.buyer)}`,
    `🎟️ *Vendedor:* ${formatParty(escrow.seller)}`,
    `🎫 *Entradas:* ${qty} (${tickets.length} PDF guardado/s)`,
    pricing.totalEur > 0
      ? `💶 *Importe:* ${pricing.totalEur.toFixed(2)} € (Vendedor: ${pricing.basePriceEur.toFixed(2)} € · Tu 10%: ${pricing.feeEur.toFixed(2)} €)`
      : null,
    escrow.pdfCheck ? formatPdfCheckShort(escrow.pdfCheck) : null,
    `📅 *Creada:* ${formatDate(escrow.createdAt)}`,
    escrow.completedAt ? `✅ *Completada:* ${formatDate(escrow.completedAt)}` : null,
    escrow.cancelledAt ? `❌ *Cancelada:* ${formatDate(escrow.cancelledAt)}` : null,
    `📸 *Captura Bizum:* ${proof ? "Adjunta abajo" : "No enviada"}`
  ].filter(Boolean);

  await sendPrivateText(targetPartyOrJid, lines.join("\n"));

  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i];
    try {
      await sendPrivateContent(targetPartyOrJid, {
        document: t.buffer,
        mimetype: t.mimetype,
        fileName: t.filename,
        caption: `📄 PDF ${i + 1}/${tickets.length} de *${escrow.id}*`
      });
    } catch (err) {
      console.error(`Error adjuntando PDF en !id (${escrow.id}):`, err.message || err);
    }
  }

  if (proof) {
    try {
      await sendPrivateContent(targetPartyOrJid, {
        image: proof.buffer,
        mimetype: proof.mimetype,
        caption: `💳 Captura Bizum de *${escrow.id}*`
      });
    } catch (err) {
      console.error(`Error adjuntando Bizum en !id (${escrow.id}):`, err.message || err);
    }
  }
}

async function sendBuyerBizumInstructions(escrow, pdfCheck = null) {
  const pricing = escrow.pricing || { basePriceEur: 0, feeEur: 0, totalEur: 0 };
  const neededQty = escrow.quantity || 1;
  const eventInfo = escrow.eventInfo || (pdfCheck && pdfCheck.eventInfo) || null;
  const eventBlock = formatEventDetailsBlock(eventInfo);

  const groupCfg = escrow.sourceGroupId ? ensureGroupConfig(store, escrow.sourceGroupId, escrow.sourceGroupName) : null;
  const brandName = getGroupBrandName(store, escrow.sourceGroupId, escrow.sourceGroupName);
  const feePct = Math.round(((groupCfg && typeof groupCfg.commissionRate === "number" ? groupCfg.commissionRate : 0.1) * 100));
  const groupBizums = groupCfg && Array.isArray(groupCfg.bizumNumbers) && groupCfg.bizumNumbers.length > 0
    ? groupCfg.bizumNumbers
    : BIZUM_NUMBERS;

  const headerLine =
    pdfCheck && pdfCheck.verdict === "SOSPECHOSO"
      ? `⚠️ *${brandName} — El vendedor ya mandó ${neededQty > 1 ? `las ${neededQty} entradas` : "la entrada"} con alertas (${escrow.id})*`
      : `✅ *${brandName} — ¡El vendedor ya mandó ${neededQty > 1 ? `las ${neededQty} entradas verificadas` : "la entrada verificada"}! (${escrow.id})*`;

  const totalLine = pricing.totalEur > 0
    ? `💳 Total Bizum: *${pricing.totalEur.toFixed(2)} €* (${pricing.basePriceEur.toFixed(2)} € + ${feePct}% gestión)`
    : `💳 Realiza el Bizum del importe acordado (+${feePct}% gestión)`;

  const bizumList = groupBizums.map((n) => `• *${n}*`).join("\n");

  const captionLines = [
    headerLine,
    eventBlock || null,
    pdfCheck && pdfCheck.verdict === "SOSPECHOSO" ? formatPdfCheckShort(pdfCheck) : null,
    totalLine,
    `📱 *Haz Bizum a uno de estos números:*\n${bizumList}`,
    `📝 Concepto obligatorio: *${escrow.id}*`
  ].filter(Boolean).join("\n");

  if (fs.existsSync(BANNER_PAGO_PATH)) {
    await sendPrivateContent(escrow.buyer, {
      image: fs.readFileSync(BANNER_PAGO_PATH),
      mimetype: "image/jpeg",
      caption: captionLines
    });
  } else {
    await sendPrivateText(escrow.buyer, captionLines);
  }

  const pollMsg = await sendPrivatePoll(
    escrow.buyer,
    `💳 ${escrow.id} — Cuando hagas el Bizum, pulsa abajo:`,
    ["💳 Ya he pagado", "❌ Cancelar compra"]
  );
  escrow.buyerPollMsgId = pollMsg && pollMsg.key ? pollMsg.key.id : null;
  saveStore(store);
}

async function cancelEscrowByParty(escrow, actorIdentity, actorJid) {
  if (!escrow || escrow.status === ESCROW_STATUS.COMPLETED || escrow.status === ESCROW_STATUS.CANCELLED) {
    return false;
  }

  escrow.status = ESCROW_STATUS.CANCELLED;
  escrow.cancelledAt = Date.now();
  escrow.buyerPollMsgId = null;
  escrow.adminPollMsgId = null;
  saveStore(store);

  if (actorJid) {
    await sendText(actorJid, `❌ *${escrow.id}* cancelada.`);
  }

  const otherParty = matchesUser(escrow.buyer, actorIdentity) ? escrow.seller : escrow.buyer;
  const otherJid = getPrivateJid(otherParty);
  if (otherJid) {
    try {
      await sendText(otherJid, `❌ *${escrow.id}* cancelada por *${formatDisplayName(actorIdentity)}*.`);
    } catch (_) {}
  }
  return true;
}

async function completeEscrowByStripe(escrow, session) {
  if (!escrow) return false;
  if (escrow.status === ESCROW_STATUS.COMPLETED) return true;
  if (escrow.status === ESCROW_STATUS.CANCELLED) return false;

  const tickets = loadTicketBuffers(escrow);
  if (tickets.length === 0) {
    console.error(`[STRIPE] Falta el PDF para entregar en ${escrow.id}`);
    return false;
  }

  // Mark completed immediately to prevent duplicate delivery
  escrow.status = ESCROW_STATUS.COMPLETED;
  escrow.completedAt = Date.now();
  escrow.paidViaStripe = true;
  escrow.stripePaymentIntent = (session && session.payment_intent) || null;
  escrow.buyerPollMsgId = null;
  escrow.adminPollMsgId = null;
  recordCompletedTrade(store, escrow);
  saveStore(store);
  recordAndNotifySale(escrow, "Stripe");

  const pricing = escrow.pricing || { basePriceEur: 0, feeEur: 0, totalEur: 0 };
  const qty = escrow.quantity || tickets.length || 1;

  try {
    for (let i = 0; i < tickets.length; i++) {
      const t = tickets[i];
      const caption =
        tickets.length === 1
          ? `🎟️ *¡Pago confirmado (${escrow.id})!*\nAquí tienes tu entrada en PDF. ¡Disfruta!`
          : `🎟️ *Entrada ${i + 1}/${tickets.length} (${escrow.id})* — ¡Pago confirmado!`;
      await sendPrivateContent(escrow.buyer, {
        document: t.buffer,
        mimetype: t.mimetype,
        fileName: t.filename,
        caption
      });
    }
  } catch (error) {
    console.error(`[STRIPE] Error enviando PDF al comprador (${escrow.id}):`, error.message || error);
  }

  try {
    await sendPrivateText(
      escrow.seller,
      `✅ *Compra ${escrow.id} pagada* (${qty} ${qty === 1 ? "entrada" : "entradas"}).\nEl comprador ya pagó y recibió el PDF. El admin te enviará tus *${pricing.basePriceEur.toFixed(2)} €* en breve.`
    );
  } catch (_) {}

  try {
    await sendPrivateText(
      ESCROW_ADMIN_PHONE,
      [
        `💰 *PAGO STRIPE RECIBIDO (${escrow.id})* (${qty} ${qty === 1 ? "entrada" : "entradas"})`,
        `✅ PDF entregado automáticamente a *${formatParty(escrow.buyer)}*`,
        `💵 Cobrado: *${pricing.totalEur.toFixed(2)} €* (Tu 10%: *${pricing.feeEur.toFixed(2)} €*)`,
        `📤 Enviar al vendedor (*${formatParty(escrow.seller)}*): *${pricing.basePriceEur.toFixed(2)} €*`
      ].join("\n")
    );
  } catch (_) {}

  console.log(`[STRIPE OK] ${escrow.id} pagada (${pricing.totalEur.toFixed(2)} €) y ${tickets.length} PDF(s) entregados.`);
  sendBuyerRatingPoll(escrow).catch(() => {});
  return true;
}

async function sendBuyerRatingPoll(escrow) {
  if (!escrow || !escrow.buyer || !escrow.seller || !sock || botStatus !== "ready") return;
  try {
    const brandName = getGroupBrandName(store, escrow.sourceGroupId, escrow.sourceGroupName);
    const pollMsg = await sendPrivatePoll(
      escrow.buyer,
      `⭐ ¿Cómo ha ido tu compra ${escrow.id} con ${formatParty(escrow.seller)}?`,
      ["⭐ Todo perfecto", "⚠️ Tuve un problema"]
    );
    if (pollMsg && pollMsg.key && pollMsg.key.id) {
      ratingPolls.set(pollMsg.key.id, {
        escrowId: escrow.id,
        seller: escrow.seller,
        buyer: escrow.buyer,
        groupName: brandName
      });
    }
  } catch (err) {
    console.error("Error enviando encuesta de valoración:", err.message || err);
  }
}

// Background Stripe verification every 15s (works even if buyer closes browser before /pago-ok)
setInterval(async () => {
  if (!sock || botStatus !== "ready" || !getStripeKey()) return;
  const pending = getPendingStripeEscrows(store);
  for (const escrow of pending) {
    try {
      const session = await getCheckoutSession(escrow.stripeSessionId);
      if (session && session.payment_status === "paid") {
        await completeEscrowByStripe(escrow, session);
      }
    } catch (err) {
      console.error(`Error consultando Stripe para ${escrow.id}:`, err.message || err);
    }
  }
}, 15000);

async function confirmEscrowPayment(escrow, adminJid = "") {
  if (!escrow || escrow.status !== ESCROW_STATUS.WAITING_ADMIN_CONFIRM) return false;

  const tickets = loadTicketBuffers(escrow);
  if (tickets.length === 0) {
    if (adminJid) await sendText(adminJid, `❌ Falta el PDF de *${escrow.id}*.`);
    return false;
  }

  escrow.status = ESCROW_STATUS.COMPLETED;
  escrow.completedAt = Date.now();
  escrow.adminPollMsgId = null;
  recordCompletedTrade(store, escrow);
  saveStore(store);
  recordAndNotifySale(escrow, "Bizum");

  try {
    for (let i = 0; i < tickets.length; i++) {
      const t = tickets[i];
      const caption =
        tickets.length === 1
          ? `🎟️ *¡Pago confirmado (${escrow.id})!* Aquí tienes tu entrada en PDF.`
          : `🎟️ *Entrada ${i + 1}/${tickets.length} (${escrow.id})* — ¡Pago confirmado!`;
      await sendPrivateContent(escrow.buyer, {
        document: t.buffer,
        mimetype: t.mimetype,
        fileName: t.filename,
        caption
      });
    }
  } catch (error) {
    console.error("Error enviando PDF al comprador:", error.message || error);
    if (adminJid) {
      await sendText(adminJid, `⚠️ Confirmado *${escrow.id}*, pero falló el envío al comprador.`);
    }
    return false;
  }

  const pricing = escrow.pricing || { basePriceEur: 0, feeEur: 0, totalEur: 0 };

  try {
    await sendPrivateText(
      escrow.seller,
      pricing.basePriceEur > 0
        ? `✅ *${escrow.id}* completada. Pago confirmado y entrada entregada. El admin te enviará tus *${pricing.basePriceEur.toFixed(2)} €* en breve.`
        : `✅ *${escrow.id}* completada. Pago confirmado y entrada entregada.`
    );
  } catch (_) {}

  if (adminJid) {
    const payoutNote = pricing.basePriceEur > 0
      ? `\n📤 Recuerda enviar *${pricing.basePriceEur.toFixed(2)} €* a *${formatParty(escrow.seller)}* (tu 10%: *${pricing.feeEur.toFixed(2)} €*).`
      : "";
    await sendText(adminJid, `✅ *${escrow.id}* confirmada y PDF entregado al comprador.${payoutNote}`);
  }
  sendBuyerRatingPoll(escrow).catch(() => {});
  return true;
}

async function rejectEscrowPayment(escrow, adminJid = "") {
  if (!escrow || escrow.status !== ESCROW_STATUS.WAITING_ADMIN_CONFIRM) return false;

  escrow.status = ESCROW_STATUS.TICKET_RECEIVED;
  escrow.adminPollMsgId = null;
  saveStore(store);

  try {
    await sendPrivateText(
      escrow.buyer,
      `❌ Bizum no confirmado (*${escrow.id}*). Revisa el envío (concepto *${escrow.id}*) y vuelve a intentarlo:`
    );
    await sendBuyerBizumInstructions(escrow, escrow.pdfCheck || null);
  } catch (_) {}

  if (adminJid) {
    await sendText(adminJid, `❌ *${escrow.id}* rechazada. Comprador avisado.`);
  }
  return true;
}

async function enrichIdentityWithLidMapping(identity) {
  if (!identity || !sock || !sock.signalRepository || !sock.signalRepository.lidMapping) {
    return identity;
  }
  const lidMapping = sock.signalRepository.lidMapping;
  try {
    if (identity.lid && !identity.phone && typeof lidMapping.getPNForLID === "function") {
      const pnJid = await lidMapping.getPNForLID(identity.lid);
      if (pnJid) {
        const digits = cleanPhone(jidUser(pnJid));
        if (digits) {
          identity.phone = digits;
          identity.key = digits;
          identity.rawId = phoneToJid(digits);
          cacheLidPhone(identity.lid, digits);
        }
      }
    } else if (identity.phone && !identity.lid && typeof lidMapping.getLIDForPN === "function") {
      const lidJid = await lidMapping.getLIDForPN(phoneToJid(identity.phone));
      if (lidJid) {
        identity.lid = lidJid;
        cacheLidPhone(lidJid, identity.phone);
      }
    }
  } catch (_) {}
  return identity;
}

function pruneExpiredCompraWizards() {
  const now = Date.now();
  for (let i = pendingCompraWizards.length - 1; i >= 0; i--) {
    if (now - pendingCompraWizards[i].createdAt > COMPRA_WIZARD_TTL_MS) {
      pendingCompraWizards.splice(i, 1);
    }
  }
}

function setCompraWizard(wizard) {
  pruneExpiredCompraWizards();
  for (let i = pendingCompraWizards.length - 1; i >= 0; i--) {
    if (matchesUser(pendingCompraWizards[i].buyer, wizard.buyer)) {
      pendingCompraWizards.splice(i, 1);
    }
  }
  pendingCompraWizards.push(wizard);
}

function findCompraWizard(sender, senderJid = "", altJid = "") {
  pruneExpiredCompraWizards();
  if (pendingCompraWizards.length === 0) return null;

  const sPhone = cleanPhone((sender && sender.phone) || "");
  const sLid = (sender && sender.lid) || (isLidJid(senderJid) ? senderJid : "");
  const sName = String((sender && sender.name) || "").trim().toLowerCase();
  const sJidUser = jidUser(senderJid);
  const altJidUser = jidUser(altJid);

  // 1) Exact / strong identity match (key, phone, lid, rawId, buyerChatJid, cache)
  for (let i = pendingCompraWizards.length - 1; i >= 0; i--) {
    const w = pendingCompraWizards[i];
    if (matchesUser(w.buyer, sender)) return w;

    if (w.buyerChatJid) {
      if (w.buyerChatJid === senderJid || (altJid && w.buyerChatJid === altJid)) return w;
      const wChatUser = jidUser(w.buyerChatJid);
      if (wChatUser && (wChatUser === sJidUser || (altJidUser && wChatUser === altJidUser))) return w;
    }

    const wPhone = cleanPhone((w.buyer && w.buyer.phone) || "");
    const wLid = (w.buyer && w.buyer.lid) || "";

    if (wPhone && sPhone && (wPhone === sPhone || (wPhone.length >= 9 && sPhone.length >= 9 && (wPhone.endsWith(sPhone) || sPhone.endsWith(wPhone))))) {
      return w;
    }

    // Cross-match via lidToPhoneCache
    if (wLid && sPhone && lidToPhoneCache.get(wLid) === sPhone) return w;
    if (sLid && wPhone && lidToPhoneCache.get(sLid) === wPhone) return w;

    // Cross-match via group's stored lidToKey
    const g = w.groupId && store.groups && store.groups[w.groupId];
    if (g && g.lidToKey) {
      if (sLid && g.lidToKey[sLid] && g.lidToKey[sLid] === w.buyer.key) return w;
      if (wLid && g.lidToKey[wLid] && g.lidToKey[wLid] === sender.key) return w;
    }
  }

  // 2) Fallback: exact pushName match for a recent wizard (< 15 min) when WhatsApp hides phone/LID linkage
  if (sName && sName.length >= 2) {
    for (let i = pendingCompraWizards.length - 1; i >= 0; i--) {
      const w = pendingCompraWizards[i];
      const wName = String((w.buyer && w.buyer.name) || "").trim().toLowerCase();
      if (wName && wName === sName) return w;
    }
  }

  return null;
}

function removeCompraWizard(wizard) {
  const idx = pendingCompraWizards.indexOf(wizard);
  if (idx !== -1) pendingCompraWizards.splice(idx, 1);
}

async function launchEscrowPurchase({
  groupId,
  groupName,
  buyer,
  seller,
  basePriceEur,
  quantity,
  unitPriceEur = null,
  rawGroupMsg = null,
  buyerPrivateJid = ""
}) {
  const sellerJid = getPrivateJid(seller);
  const groupCfg = groupId ? ensureGroupConfig(store, groupId, groupName) : null;
  const brandName = getGroupBrandName(store, groupId, groupName);
  const feeRate = groupCfg && typeof groupCfg.commissionRate === "number" ? groupCfg.commissionRate : 0.1;
  const feePct = Math.round(feeRate * 100);
  const pricing = calculateCommission(basePriceEur, feeRate);
  const qtyLabel = quantity === 1 ? "1 entrada" : `${quantity} entradas`;
  console.log(`[COMPRA] grupo="${brandName}" comprador=${buyer.key} vendedor=${seller.key} (${sellerJid}) qty=${quantity} precio=${pricing.basePriceEur}€ total=${pricing.totalEur}€`);

  const replyBuyer = async (text) => {
    if (buyerPrivateJid) {
      await sendText(buyerPrivateJid, text);
    } else if (rawGroupMsg) {
      await replyPrivately(rawGroupMsg, buyer, text);
    } else {
      await sendPrivateText(buyer, text);
    }
  };

  if (!sellerJid) {
    await replyBuyer("❌ No pude abrir privado con el vendedor.");
    return null;
  }

  const escrow = createEscrow(store, {
    sourceGroupId: groupId,
    sourceGroupName: brandName,
    buyer,
    seller,
    pricing,
    quantity
  });
  escrow.brandName = brandName;
  saveStore(store);

  const sellerPrompt = quantity === 1
    ? `🎟️ *${brandName} — Compra Segura ${escrow.id}* (*1 entrada · ${pricing.basePriceEur.toFixed(2)} €*)\n*${formatParty(escrow.buyer)}* quiere tu entrada.\n📄 Adjunta aquí la entrada en *PDF original* (obligatorio PDF). _(O escribe \`!cancelar\`)_`
    : `🎟️ *${brandName} — Compra Segura ${escrow.id}* (*${qtyLabel} · ${pricing.basePriceEur.toFixed(2)} €*)\n*${formatParty(escrow.buyer)}* quiere *${qtyLabel}*.\n📄 Adjunta aquí los *${quantity} PDFs originales* uno a uno. _(O escribe \`!cancelar\`)_`;

  let sellerNotifiedPrivately = false;
  try {
    await sendPrivateText(seller, sellerPrompt);
    sellerNotifiedPrivately = true;
  } catch (err) {
    console.error("No se pudo abrir privado frío al vendedor:", err.message || err);
  }

  const priceBreakdown =
    unitPriceEur !== null && quantity > 1
      ? `*${quantity} × ${unitPriceEur.toFixed(2)} € = ${pricing.basePriceEur.toFixed(2)} €* (+${feePct}% gestión = *${pricing.totalEur.toFixed(2)} €*)`
      : `*${pricing.basePriceEur.toFixed(2)} €* (+${feePct}% gestión = *${pricing.totalEur.toFixed(2)} €*)`;

  if (sellerNotifiedPrivately) {
    await replyBuyer(
      `🛡️ *${brandName} — ${escrow.id} iniciada* (${qtyLabel}) con *${formatParty(escrow.seller)}*.\n💶 Precio: ${priceBreakdown}.\n📩 Ya le pedí ${quantity === 1 ? "el *PDF*" : `los *${quantity} PDFs*`} al vendedor. Te mandaré los datos de pago aquí cuando pasen la verificación.`
    );
  } else {
    const botPhone = getBotPhoneDigits();
    const waLink = botPhone ? `\n👉 https://wa.me/${botPhone}?text=${escrow.id}` : "";
    const sellerMentionJid = seller.participantJid || seller.rawId || seller.lid;
    const mentionTag = sellerMentionJid ? `@${jidUser(sellerMentionJid)}` : formatParty(escrow.seller);

    await sock.sendMessage(
      groupId,
      {
        text: `🛡️ *${brandName} — Compra Segura ${escrow.id} abierta* (${qtyLabel} · ${pricing.basePriceEur.toFixed(2)} €)\n${mentionTag}, ábreme privado y mándame ${quantity === 1 ? "el *PDF original*" : `los *${quantity} PDFs originales*`}.${waLink}`,
        mentions: sellerMentionJid ? [sellerMentionJid] : []
      },
      rawGroupMsg ? { quoted: rawGroupMsg } : undefined
    );

    if (buyerPrivateJid) {
      await sendText(
        buyerPrivateJid,
        `🛡️ *${brandName} — ${escrow.id} abierta* (${qtyLabel}) con *${formatParty(escrow.seller)}*.\n💶 Precio: ${priceBreakdown}.\n📩 He avisado al vendedor en el grupo para que me envíe ${quantity === 1 ? "el *PDF*" : `los *${quantity} PDFs*`}.`
      );
    }
  }

  return escrow;
}

async function handlePrivateMessage(rawMsg) {
  const senderJid = rawMsg.key.remoteJid;
  const sender = await enrichIdentityWithLidMapping(
    identityFromJid(senderJid, {
      altJid: rawMsg.key.remoteJidAlt,
      name: rawMsg.pushName || ""
    })
  );

  // Always capture latest device type & profile info
  const detectedDevice = detectDeviceLabel(rawMsg.key && rawMsg.key.id);
  updateUserProfile(store, sender, { device: detectedDevice });
  saveStore(store);

  const body = getMessageText(rawMsg);
  const waGuard = securityGuard.inspectWhatsAppMessage({
    userKey: sender.key || senderJid,
    displayLabel: formatParty(sender),
    body,
    isSuperAdmin: isSuperAdmin(sender)
  });
  if (!waGuard.allowed) return;

  const incomingMedia = getMediaPart(rawMsg);
  if (incomingMedia) {
    console.log(`[DM MEDIA] from=${senderJid} phone=${sender.phone} lid=${sender.lid} kind=${incomingMedia.kind} mime=${incomingMedia.mimetype}`);
  }
  const tokens = body ? body.split(/\s+/) : [];
  const first = tokens[0] ? tokens[0].toLowerCase() : "";
  const maybeId = tokens[1] ? tokens[1].toUpperCase().replace(/^#/, "") : "";

  // 0) Friendly response when a user greets the bot privately (no verification gate)
  //    Skip if the user already has an open !help ticket so the ticket flow handles their message.
  const hasActiveHelpTicket = Boolean(helpTicketManager.findHelpTicketForUser(sender, senderJid));
  const isGreetingMsg = Boolean(body && (/^(hola+|hoola+|ola+|holi+|buenas|buenos|hey|hi)\b/i.test(body) || /\bhola+\b/i.test(body)));
  if (isGreetingMsg) {
    updateUserProfile(store, sender, { greetedAt: Date.now(), device: detectedDevice });
    unlockMemberGreeting(store, sender);
    saveStore(store);

    const hasOpenEscrow = getActiveEscrowsForUser(store, sender).length > 0;
    if (!hasOpenEscrow && !hasActiveHelpTicket) {
      const greetingLines = [
        `👋 *¡Hola!* Soy el bot intermediario del grupo.`,
        isAiAvailable()
          ? `💡 Usa *!help* (aquí o en el grupo) para ver los comandos y abrir un ticket de ayuda con asistencia IA.`
          : `💡 Usa *!help* en el grupo para ver todos los comandos o *!compra @vendedor <precio>* para comprar una entrada de forma segura.`,
        `📸 *(Opcional)* Si quieres, respóndeme con tu *@instagram* (ej: \`@tu_usuario\`) para dejarlo registrado en tu perfil.`
      ];
      await sendText(senderJid, greetingLines.join("\n"));
      return;
    }
  }

  // 0b) Optional Instagram handle registration in private chat (e.g. "@usuario_ig")
  if (body && /^@[a-zA-Z0-9._]{2,30}$/.test(body)) {
    updateUserProfile(store, sender, { instagram: body, device: detectedDevice });
    saveStore(store);
    await sendText(senderJid, `✅ Instagram *${body}* guardado en tu perfil.`);
    return;
  }

  // 0c) Pending post-purchase dispute explanation from buyer
  if (body && pendingDisputes.size > 0) {
    let matchedDisputeKey = null;
    for (const [dKey, dCtx] of pendingDisputes.entries()) {
      if (Date.now() - dCtx.createdAt > 15 * 60 * 1000) {
        pendingDisputes.delete(dKey);
        continue;
      }
      if (matchesUser(dCtx.buyer, sender) || dKey === senderJid) {
        matchedDisputeKey = dKey;
        break;
      }
    }
    if (matchedDisputeKey) {
      const dCtx = pendingDisputes.get(matchedDisputeKey);
      pendingDisputes.delete(matchedDisputeKey);
      const escrow = getEscrowById(store, dCtx.escrowId);
      if (escrow) {
        escrow.disputed = true;
        escrow.disputeReason = body;
        escrow.disputedAt = Date.now();
        saveStore(store, { immediate: true });
      }
      await sendText(senderJid, `📩 *Incidencia registrada (${dCtx.escrowId}).* El administrador ha recibido tu mensaje y revisará el caso cuanto antes.`);

      const reportText = [
        `🚨 *DISPUTA / INCIDENCIA ABIERTA (${dCtx.escrowId})*`,
        `🏷️ *Grupo:* ${dCtx.groupName}`,
        `🛒 *Comprador:* ${formatParty(dCtx.buyer)}`,
        `🎟️ *Vendedor:* ${formatParty(dCtx.seller)}`,
        `📝 *Motivo del comprador:* ${body}`
      ].join("\n");

      for (const adminPhone of getNotificationAdminsForGroup(dCtx.groupId)) {
        sendPrivateText(adminPhone, reportText).catch(() => {});
      }
      if (typeof telegramBridge !== "undefined" && telegramBridge) {
        telegramBridge.sendMessage("", escapeHtmlSafe(reportText.replace(/\*/g, ""))).catch(() => {});
      }
      return;
    }
  }

  // 1a) Native WhatsApp Interactive Reply Buttons for Super Admin (694311723)
  if (isSuperAdmin(sender)) {
    const interactiveResp =
      baileysApi && typeof baileysApi.getInteractiveResponse === "function"
        ? baileysApi.getInteractiveResponse(rawMsg)
        : null;
    if (interactiveResp && interactiveResp.id) {
      if (await adminMenu.handleButtonClick(senderJid, interactiveResp.id)) {
        return;
      }
    }
    if (body && (await adminMenu.handleTextReply(senderJid, body))) {
      return;
    }
  }

  // 1a-cli) Super-Admin ONLY Multi-Group Panel CLI shortcut (694311723): !panel <subcomando> ...
  if (first === "!panel") {
    if (!isSuperAdmin(sender)) {
      securityGuard.triggerAlert({
        key: sender.key || senderJid,
        type: "INTENTO NO AUTORIZADO !PANEL",
        source: formatParty(sender),
        details: `Intentó ejecutar: ${body.slice(0, 120)}`
      });
      await sendText(senderJid, "🔒 Solo el propietario principal (694311723) puede usar `!panel`.");
      return;
    }
    const panelArgs = body.slice(tokens[0].length).trim();
    await handleSuperAdminPanel(senderJid, panelArgs);
    return;
  }

  // 1a-ai) Super-Admin ONLY (694311723): !stopai / !startai — kill switch for ALL Gemini AI features
  if (first === "!stopai" || first === "!startai") {
    if (!isSuperAdmin(sender)) {
      await sendText(senderJid, "🔒 Solo el propietario principal (694311723) puede usar este comando.");
      return;
    }
    if (first === "!stopai") {
      setAiManuallyStopped(true);
      store.aiDisabled = true;
      saveStore(store, { immediate: true });
      const closedCount = await helpTicketManager.closeAllTickets("stopped");
      await sendText(
        senderJid,
        [
          `🛑 *IA desactivada en todo el bot.*`,
          `• \`!help\` mostrará solo la lista de comandos (sin chat ni llamada IA).`,
          `• Las entradas PDF se verificarán únicamente con el checker normal.`,
          closedCount > 0 ? `• Tickets de ayuda abiertos cerrados: *${closedCount}*.` : "",
          `💡 Usa \`!startai\` cuando quieras volver a activarla.`
        ].filter(Boolean).join("\n")
      );
      return;
    }
    setAiManuallyStopped(false);
    store.aiDisabled = false;
    saveStore(store, { immediate: true });
    await sendText(
      senderJid,
      isGeminiConfigured()
        ? "✅ *IA reactivada en todo el bot* (`!help` con chat/llamada IA y doble análisis de PDFs)."
        : "⚠️ IA desbloqueada, pero falta configurar `GEMINI_API_KEY` para que funcione."
    );
    return;
  }

  // 1) Super-Admin OR Group-Admin private commands: !list, !confirm, !id, !ig, !pendientes, SI/NO
  //    (Group admins ONLY see and manage escrows from their assigned group(s)!)
  const managedGroupIds = getManagedGroupIdsForIdentity(sender);
  const hasAnyAdminPower = isSuperAdmin(sender) || managedGroupIds.length > 0;
  const canManageEscrow = (escrow) =>
    isSuperAdmin(sender) || Boolean(escrow && escrow.sourceGroupId && managedGroupIds.includes(escrow.sourceGroupId));

  if (hasAnyAdminPower && body) {
    // !list -> list all pending Bizum confirmations + buyers still pending to pay/send screenshot
    if (first === "!list" || first === "!pendientes" || first === "pendientes") {
      const allOpen = Object.values(store.escrows || {}).filter((e) =>
        canManageEscrow(e) &&
        [
          ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
          ESCROW_STATUS.WAITING_PROOF,
          ESCROW_STATUS.TICKET_RECEIVED
        ].includes(e.status)
      );

      if (allOpen.length === 0) {
        await sendText(senderJid, "✅ No hay ninguna compra pendiente de Bizum ni de confirmación.");
        return;
      }

      const toConfirm = allOpen.filter((e) => e.status === ESCROW_STATUS.WAITING_ADMIN_CONFIRM);
      const toPay = allOpen.filter(
        (e) => e.status === ESCROW_STATUS.TICKET_RECEIVED || e.status === ESCROW_STATUS.WAITING_PROOF
      );

      const lines = ["📋 *LISTA DE COMPRAS PENDIENTES*"];

      if (toConfirm.length > 0) {
        lines.push("", `🔍 *Por confirmar Bizum (${toConfirm.length}):*`);
        for (const e of toConfirm) {
          const total = e.pricing ? `${e.pricing.totalEur.toFixed(2)} €` : "-";
          const sellerAmt = e.pricing ? `${e.pricing.basePriceEur.toFixed(2)} €` : "-";
          const gLabel = getGroupBrandName(store, e.sourceGroupId, e.sourceGroupName);
          lines.push(`• *${e.id}* [${gLabel}] | 🛒 ${formatParty(e.buyer)} → 🎟️ ${formatParty(e.seller)}\n  💵 Bizum: *${total}* (vendedor: ${sellerAmt})`);
        }
      }

      if (toPay.length > 0) {
        lines.push("", `⏳ *Pendientes de enviar Bizum / captura (${toPay.length}):*`);
        for (const e of toPay) {
          const total = e.pricing ? `${e.pricing.totalEur.toFixed(2)} €` : "-";
          const sub = e.status === ESCROW_STATUS.WAITING_PROOF ? "falta captura" : "sin pagar";
          const gLabel = getGroupBrandName(store, e.sourceGroupId, e.sourceGroupName);
          lines.push(`• *${e.id}* [${gLabel}] (${sub}) | 🛒 ${formatParty(e.buyer)} → 🎟️ ${formatParty(e.seller)}\n  💵 Debe enviar: *${total}*`);
        }
      }

      lines.push("", "💡 Usa `!confirm <teléfono / CS-X>` para confirmar manualmente.");
      await sendText(senderJid, lines.join("\n"));
      return;
    }

    // !confirm <@comprador / teléfono / CS-X>
    if (first === "!confirm") {
      const query = tokens.slice(1).join(" ").trim();
      const mentionedJids = getMentionedJids(rawMsg);
      if (!query && mentionedJids.length === 0) {
        await sendText(senderJid, "❗ Uso: `!confirm <CS-X o teléfono del comprador>`\nEjemplo: `!confirm CS-1` o `!confirm 612345678`");
        return;
      }

      const openEscrows = Object.values(store.escrows || {})
        .filter((e) =>
          canManageEscrow(e) &&
          [
            ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
            ESCROW_STATUS.WAITING_PROOF,
            ESCROW_STATUS.TICKET_RECEIVED
          ].includes(e.status)
        )
        .sort((a, b) => b.createdAt - a.createdAt);

      let targetEscrow = getEscrowById(store, query);
      if (!targetEscrow || !openEscrows.includes(targetEscrow)) {
        const qDigits = cleanPhone(query);
        const qLower = query.replace(/^@/, "").toLowerCase();
        const mentionId = mentionedJids.length > 0 ? identityFromJid(mentionedJids[0]) : null;

        targetEscrow = openEscrows.find((e) => {
          if (mentionId && matchesUser(e.buyer, mentionId)) return true;
          if (qDigits && qDigits.length >= 5 && e.buyer.phone) {
            if (e.buyer.phone === qDigits || e.buyer.phone.endsWith(qDigits) || qDigits.endsWith(e.buyer.phone)) {
              return true;
            }
          }
          if (qLower && e.buyer.name && e.buyer.name.toLowerCase().includes(qLower)) return true;
          return false;
        });
      }

      if (!targetEscrow) {
        await sendText(senderJid, `❌ No encuentro ninguna compra pendiente para *${query}* en tu(s) grupo(s). Usa \`!list\` para verlas.`);
        return;
      }

      // Allow manual confirmation even if buyer didn't click the button/send screenshot
      targetEscrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
      await confirmEscrowPayment(targetEscrow, senderJid);
      return;
    }

    // !id <código> in private chat -> full purchase report + PDF + Bizum screenshot
    if (first === "!id") {
      const code = tokens.slice(1).join(" ").trim();
      if (!code) {
        await sendText(senderJid, "❗ Uso: `!id CS-1` (o `!id 1`)");
        return;
      }
      const escrow = getEscrowById(store, code);
      if (!escrow || !canManageEscrow(escrow)) {
        await sendText(senderJid, `❌ No existe ninguna compra accesible con código *${code}*.`);
        return;
      }
      await sendEscrowFullReport(senderJid, escrow);
      return;
    }

    // !ig / !perfil <número / @user> in private chat (Admins)
    if (first === "!ig" || first === "!perfil") {
      const query = tokens.slice(1).join(" ").trim();
      const mentionedJids = getMentionedJids(rawMsg);
      if (!query && mentionedJids.length === 0) {
        await sendText(senderJid, `❗ Uso: \`${first} <número o nombre>\``);
        return;
      }
      const mentionId = mentionedJids.length > 0 ? identityFromJid(mentionedJids[0]) : null;
      const found = findUserProfile(store, query, mentionId);
      if (!found) {
        await sendText(senderJid, `❌ No tengo datos guardados de *${query}*.`);
        return;
      }
      await sendText(senderJid, formatUserIgCard(found, store));
      return;
    }

    const isApprove = ["si", "sí", "confirmar", "!confirmar", "ok"].includes(first);
    const isReject = ["no", "rechazar", "!rechazar"].includes(first);

    if (isApprove || isReject) {
      let targetEscrow = maybeId ? getEscrowById(store, maybeId) : null;
      if (targetEscrow && !canManageEscrow(targetEscrow)) {
        targetEscrow = null;
      }
      if (!targetEscrow) {
        const pending = getPendingAdminConfirmEscrows(store).filter(canManageEscrow);
        if (pending.length === 1) targetEscrow = pending[0];
        else if (pending.length > 1) {
          const list = pending.map((e) => `• *${e.id}*`).join(", ");
          await sendText(senderJid, `⚠️ Indica cuál: ${list} (ej: \`SI ${pending[0].id}\`)`);
          return;
        }
      }

      if (!targetEscrow || targetEscrow.status !== ESCROW_STATUS.WAITING_ADMIN_CONFIRM) {
        await sendText(senderJid, "❗ No hay compra esperando confirmación.");
        return;
      }

      if (isApprove) await confirmEscrowPayment(targetEscrow, senderJid);
      else await rejectEscrowPayment(targetEscrow, senderJid);
      return;
    }
  }

  // 1b) Guided private !compra wizard (ASK_QUANTITY -> ASK_UNIT_PRICE -> launch escrow)
  const activeWizard = findCompraWizard(sender, senderJid, rawMsg.key && rawMsg.key.remoteJidAlt);
  if (activeWizard && body) {
    console.log(`[WIZARD STEP] step=${activeWizard.step} from=${senderJid} body="${body}"`);
    const cleanLower = body.trim().toLowerCase();
    if ((first === "!cancelar" || cleanLower === "cancelar") && !maybeId) {
      removeCompraWizard(activeWizard);
      await sendText(senderJid, "❌ Compra guiada cancelada.");
      return;
    }

    if (activeWizard.step === "ASK_QUANTITY" && !body.startsWith("!")) {
      const wordToNum = { una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
      const qtyMatch = body.match(/\b(\d{1,2})\b/);
      let parsedQty = qtyMatch ? Number(qtyMatch[1]) : NaN;
      if (Number.isNaN(parsedQty)) {
        const firstWord = cleanLower.split(/\s+/)[0];
        if (wordToNum[firstWord]) parsedQty = wordToNum[firstWord];
      }
      if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 20) {
        await sendText(
          senderJid,
          "❗ Responde con un número entero entre *1* y *20* indicando cuántas entradas vas a comprar (ej: `1` o `2`).\n_(O escribe `!cancelar` para cancelar)_"
        );
        return;
      }

      activeWizard.quantity = parsedQty;
      activeWizard.step = "ASK_UNIT_PRICE";
      activeWizard.buyerChatJid = senderJid;
      activeWizard.createdAt = Date.now();

      if (parsedQty === 1) {
        await sendText(
          senderJid,
          `💶 Perfecto (*1 entrada*).\n¿A cuánto habéis acordado *la entrada* (en euros)?\n_(Ejemplo: \`20\` o \`25.50\`)_`
        );
      } else {
        await sendText(
          senderJid,
          `💶 Perfecto (*${parsedQty} entradas*).\n¿A cuánto habéis acordado *cada entrada* (precio de 1 entrada en euros)?\n_(Ejemplo: \`20\`. Yo multiplicaré por ${parsedQty} automáticamente)_`
        );
      }
      return;
    }

    if (activeWizard.step === "ASK_UNIT_PRICE" && !body.startsWith("!")) {
      let unitPriceEur = parsePriceEur(body);
      if (unitPriceEur === null) {
        const numMatch = body.match(/(\d+(?:[.,]\d{1,2})?)/);
        if (numMatch) {
          unitPriceEur = parsePriceEur(numMatch[1]);
        }
      }

      if (unitPriceEur === null) {
        await sendText(
          senderJid,
          "❗ Indica el precio de *1 entrada* en euros (ej: `20` o `25.50`).\n_(O escribe `!cancelar` para cancelar)_"
        );
        return;
      }

      const totalBasePriceEur = Math.round(unitPriceEur * activeWizard.quantity * 100) / 100;
      const wizardCopy = { ...activeWizard };
      removeCompraWizard(activeWizard);

      await launchEscrowPurchase({
        groupId: wizardCopy.groupId,
        groupName: wizardCopy.groupName,
        buyer: sender,
        seller: wizardCopy.seller,
        basePriceEur: totalBasePriceEur,
        quantity: wizardCopy.quantity,
        unitPriceEur,
        buyerPrivateJid: senderJid
      });
      return;
    }
  }

  // 2) !help in private chat -> send command list + open AI help ticket (Chat / Call)
  if (first === "!help") {
    await sendText(
      senderJid,
      buildHelpText(BOT_NAME, {
        isGroupAdmin: managedGroupIds.length > 0,
        isSuper: isSuperAdmin(sender)
      })
    );
    if (isAiAvailable()) {
      await helpTicketManager.openHelpTicket({ sender, privateJid: senderJid });
    }
    return;
  }

  // 2b) !cerrar -> close active AI help ticket manually
  if (first === "!cerrar") {
    const openTicket = helpTicketManager.findHelpTicketForUser(sender, senderJid);
    if (openTicket) {
      await helpTicketManager.closeHelpTicket(openTicket, "manual");
    } else {
      await sendText(senderJid, "ℹ️ No tienes ningún ticket de ayuda abierto.");
    }
    return;
  }

  // 2) !estado
  if (first === "!estado") {
    const active = getActiveEscrowsForUser(store, sender);
    await sendText(
      senderJid,
      active.length === 0 ? "ℹ️ Sin compras activas." : active.map(formatEscrowStatusText).join("\n\n")
    );
    return;
  }

  // 3) !cancelar
  if (first === "!cancelar") {
    let targetEscrow = maybeId ? getEscrowById(store, maybeId) : null;
    if (!targetEscrow) {
      const active = getActiveEscrowsForUser(store, sender);
      if (active.length === 1) targetEscrow = active[0];
      else if (active.length > 1) {
        await sendText(senderJid, `⚠️ Indica cuál: \`!cancelar ${active[0].id}\``);
        return;
      }
    }
    if (!targetEscrow) {
      await sendText(senderJid, "❗ Sin compras activas para cancelar.");
      return;
    }
    const canCancel =
      matchesUser(targetEscrow.buyer, sender) ||
      matchesUser(targetEscrow.seller, sender) ||
      isEscrowAdmin(sender);
    if (!canCancel) {
      await sendText(senderJid, "🔒 Sin permiso.");
      return;
    }
    await cancelEscrowByParty(targetEscrow, sender, senderJid);
    return;
  }

  // 4) Buyer !pagado in private (with or without screenshot)
  if (first === "!pagado" || first === "pagado") {
    const buyerPending = getPendingPaymentEscrowsForBuyer(store, sender);
    if (buyerPending.length === 0) {
      await sendText(senderJid, "ℹ️ No tienes ninguna compra lista para pagar.");
      return;
    }

    const targetEscrow = maybeId
      ? buyerPending.find((e) => e.id === maybeId)
      : buyerPending[0];

    if (!targetEscrow) {
      await sendText(senderJid, "❗ Código de compra no encontrado.");
      return;
    }

    const mediaPart = getMediaPart(rawMsg);
    if (mediaPart && mediaPart.kind === "image") {
      try {
        const proofBuffer = await baileysApi.downloadMediaMessage(rawMsg, "buffer", {});
        await requestAdminConfirmation(targetEscrow, senderJid, proofBuffer, mediaPart.mimetype);
      } catch (_) {
        await sendText(senderJid, "❌ Error descargando la captura. Envíala de nuevo.");
      }
      return;
    }

    targetEscrow.status = ESCROW_STATUS.WAITING_PROOF;
    targetEscrow.buyerPollMsgId = null;
    saveStore(store);
    await sendText(
      senderJid,
      `📸 *Perfecto (${targetEscrow.id}).*\nEnvíame ahora aquí la *captura del Bizum* (foto) para que el administrador lo confirme y te mande la entrada.`
    );
    return;
  }

  // 4b) Buyer sending Bizum screenshot (works in WAITING_PROOF and also if they send the photo directly in TICKET_RECEIVED)
  const proofEscrows = getPendingProofEscrowsForBuyer(store, sender);
  const buyerPayEscrows = proofEscrows.length > 0
    ? proofEscrows
    : (incomingMedia && incomingMedia.kind === "image" ? getPendingPaymentEscrowsForBuyer(store, sender) : []);

  if (buyerPayEscrows.length > 0) {
    const mediaPart = incomingMedia;
    if (!mediaPart || mediaPart.kind !== "image") {
      await sendText(
        senderJid,
        `📸 Envíame la *captura del Bizum* (como foto/imagen) para *${buyerPayEscrows[0].id}*.`
      );
      return;
    }

    let targetEscrow = buyerPayEscrows[0];
    if (buyerPayEscrows.length > 1) {
      const matchInCaption = body.match(/CS-\d+/i);
      if (matchInCaption) {
        const matched = buyerPayEscrows.find((e) => e.id === matchInCaption[0].toUpperCase());
        if (matched) targetEscrow = matched;
      }
    }

    try {
      const proofBuffer = await baileysApi.downloadMediaMessage(rawMsg, "buffer", {});
      await requestAdminConfirmation(targetEscrow, senderJid, proofBuffer, mediaPart.mimetype);
    } catch (err) {
      console.error("Error descargando captura de Bizum:", err.message || err);
      await sendText(senderJid, "❌ Error descargando la captura. Envíala de nuevo.");
    }
    return;
  }

  // 5) Seller uploading ticket in private — MUST BE PDF + FORENSIC CHECK
  let pendingEscrows = getPendingTicketEscrowsForSeller(store, sender);

  // If seller tapped the wa.me link with "CS-X" and their phone wasn't resolved in the group yet
  const codeMatch = body.match(/\bCS-\d+\b/i);
  if (pendingEscrows.length === 0 && codeMatch) {
    const byCode = getEscrowById(store, codeMatch[0]);
    if (byCode && byCode.status === ESCROW_STATUS.WAITING_TICKET && !byCode.seller.phone && !matchesUser(byCode.buyer, sender)) {
      if (byCode.seller.lid && sender.phone) {
        cacheLidPhone(byCode.seller.lid, sender.phone);
      }
      byCode.seller.phone = sender.phone || byCode.seller.phone;
      byCode.seller.rawId = sender.rawId || byCode.seller.rawId;
      if (sender.name && !byCode.seller.name) byCode.seller.name = sender.name;
      saveStore(store);
      pendingEscrows = [byCode];
    }
  }

  if (pendingEscrows.length === 0) {
    // 6) Private-only AI Help Ticket handler (ONLY responds when user opened a ticket via !help, NEVER in groups)
    if (!isGroupJid(senderJid) && body && isAiAvailable()) {
      await helpTicketManager.handlePrivateTicketMessage({
        sender,
        senderJid,
        body
      });
    }
    return;
  }

  const mediaPart = getMediaPart(rawMsg);
  if (!mediaPart) {
    await sendText(senderJid, `📄 Adjunta aquí la entrada en formato *PDF* para *${pendingEscrows[0].id}*.`);
    return;
  }

  let targetEscrow = pendingEscrows[0];
  if (pendingEscrows.length > 1) {
    const matchInCaption = body.match(/CS-\d+/i);
    if (matchInCaption) {
      const matched = pendingEscrows.find((e) => e.id === matchInCaption[0].toUpperCase());
      if (matched) targetEscrow = matched;
    }
  }

  let pdfBuffer = null;
  try {
    pdfBuffer = await baileysApi.downloadMediaMessage(rawMsg, "buffer", {});
  } catch (err) {
    console.error("Error descargando archivo:", err.message || err);
    await sendText(senderJid, "❌ Error descargando el archivo. Envíalo de nuevo.");
    return;
  }

  if (Buffer.isBuffer(pdfBuffer) && pdfBuffer.length > 15 * 1024 * 1024) {
    securityGuard.triggerAlert({
      key: sender.key || senderJid,
      type: "ARCHIVO BOMBA PDF",
      source: formatParty(sender),
      details: `Intentó subir un archivo de ${(pdfBuffer.length / (1024 * 1024)).toFixed(1)} MB en ${targetEscrow.id}.`
    });
    await sendText(senderJid, "❌ El archivo supera el tamaño máximo permitido (15 MB).");
    return;
  }

  const mimeLower = String(mediaPart.mimetype || "").split(";")[0].trim().toLowerCase();
  const hasPdfHeader = Buffer.isBuffer(pdfBuffer) && pdfBuffer.subarray(0, 5).toString("latin1") === "%PDF-";
  const pdfCheck = (mimeLower === "application/pdf" && hasPdfHeader)
    ? analyzeTicketPdf(pdfBuffer)
    : { isValidPdf: false, verdict: "RECHAZADO", emoji: "🔴", riskScore: 100, redFlags: ["Archivo no es PDF"], warnings: [] };

  // Second-layer Gemini AI PDF verification (automatically skipped when free tier quota is exhausted -> uses normal checker only)
  if (pdfCheck.isValidPdf && pdfCheck.verdict !== "RECHAZADO" && isAiAvailable()) {
    const aiPdf = await analyzeTicketPdfWithAI({ pdfBuffer, pdfCheck });
    if (aiPdf && aiPdf.ok) {
      pdfCheck.aiAnalysis = aiPdf;
      pdfCheck.redFlags = Array.isArray(pdfCheck.redFlags) ? pdfCheck.redFlags : [];
      pdfCheck.warnings = Array.isArray(pdfCheck.warnings) ? pdfCheck.warnings : [];
      pdfCheck.eventInfo = pdfCheck.eventInfo || { eventName: "", eventDate: "", eventLocation: "", eventDateTs: null, isExpired: false };

      if (!pdfCheck.eventInfo.eventName && aiPdf.eventName) pdfCheck.eventInfo.eventName = aiPdf.eventName;
      if (!pdfCheck.eventInfo.eventDate && aiPdf.eventDate) pdfCheck.eventInfo.eventDate = aiPdf.eventDate;
      if (!pdfCheck.eventInfo.eventLocation && aiPdf.eventLocation) pdfCheck.eventInfo.eventLocation = aiPdf.eventLocation;

      // Double-check AI expiration strictly allowing TODAY and YESTERDAY (for 2 AM next-day resales)
      if (!pdfCheck.eventInfo.isExpired && aiPdf.isExpired && aiPdf.eventDate) {
        const isoMatch = aiPdf.eventDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (isoMatch) {
          const evUtc = Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
          const nowD = new Date();
          const yesterdayUtc = Date.UTC(nowD.getFullYear(), nowD.getMonth(), nowD.getDate()) - 24 * 60 * 60 * 1000;
          if (evUtc < yesterdayUtc) {
            pdfCheck.eventInfo.isExpired = true;
            pdfCheck.eventInfo.eventDateTs = evUtc;
          }
        }
      }

      if (aiPdf.isEventTicket === false || (aiPdf.verdict === "RECHAZADO" && aiPdf.confidence >= 75)) {
        pdfCheck.verdict = "RECHAZADO";
        pdfCheck.emoji = "🔴";
        pdfCheck.riskScore = Math.max(pdfCheck.riskScore || 0, 85);
        pdfCheck.redFlags.push(`IA: ${aiPdf.reason || "No parece una entrada auténtica"}`);
      } else if (aiPdf.verdict === "SOSPECHOSO") {
        pdfCheck.verdict = "SOSPECHOSO";
        pdfCheck.emoji = "🟡";
        pdfCheck.riskScore = Math.max(pdfCheck.riskScore || 0, 45);
        pdfCheck.warnings.push(`IA: ${aiPdf.reason || "Indicios sospechosos"}`);
      }
    }
  }

  // Invalid / forged PDF -> reply ONLY "Entrada falsa", log small auto-report, alert admin if > 7 attempts
  if (!pdfCheck.isValidPdf || pdfCheck.verdict === "RECHAZADO") {
    await sendText(senderJid, "❌ Entrada falsa.");

    const attempts = recordFakeTicketAttempt(
      store,
      targetEscrow.sourceGroupId,
      targetEscrow.sourceGroupName,
      targetEscrow.seller,
      Date.now()
    );
    saveStore(store);

    if (attempts > FAKE_TICKET_BAN_THRESHOLD) {
      await sendAdminBanAlert({
        groupId: targetEscrow.sourceGroupId,
        groupName: targetEscrow.sourceGroupName,
        target: targetEscrow.seller,
        reasonText: `Ha subido *${attempts} entradas falsas* (${formatPdfCheckShort(pdfCheck)}).`
      });
    }
    return;
  }

  // Expired event date check -> tell seller the ticket is already expired
  if (pdfCheck.eventInfo && pdfCheck.eventInfo.isExpired) {
    await sendText(
      senderJid,
      `❌ *Esta entrada está vencida.*\n📅 La fecha del evento detectada en el PDF (*${pdfCheck.eventInfo.eventDate}*) es anterior al día de hoy.\nEnvía una entrada vigente o escribe \`!cancelar\`.`
    );
    return;
  }

  // Duplicate ticket check (3-layer fingerprint: file + text/locator + QR/images)
  const pdfFingerprint = computePdfFingerprint(pdfBuffer);
  const duplicate = findDuplicateTicket(store, pdfFingerprint);
  if (duplicate) {
    await sendText(senderJid, "❌ Entrada ya registrada. No se permite enviar entradas duplicadas.");

    const attempts = recordFakeTicketAttempt(
      store,
      targetEscrow.sourceGroupId,
      targetEscrow.sourceGroupName,
      targetEscrow.seller,
      Date.now()
    );
    saveStore(store);

    if (attempts > FAKE_TICKET_BAN_THRESHOLD) {
      await sendAdminBanAlert({
        groupId: targetEscrow.sourceGroupId,
        groupName: targetEscrow.sourceGroupName,
        target: targetEscrow.seller,
        reasonText: `Intento repetido de reenviar entrada duplicada (${duplicate.reason}, original: ${duplicate.entry.escrowId || "previa"}; ${attempts} intentos).`
      });
    }
    return;
  }

  // Register ticket permanently so it can NEVER be reused again
  registerUsedTicket(store, pdfFingerprint, {
    escrowId: targetEscrow.id,
    sellerKey: targetEscrow.seller.key,
    sellerPhone: targetEscrow.seller.phone
  });

  saveTicketMedia(targetEscrow, {
    mimetype: "application/pdf",
    data: pdfBuffer.toString("base64"),
    filename: mediaPart.fileName || `entrada_${targetEscrow.id}.pdf`
  });
  targetEscrow.pdfCheck = pdfCheck;
  if (pdfCheck.eventInfo && (pdfCheck.eventInfo.eventName || pdfCheck.eventInfo.eventDate || pdfCheck.eventInfo.eventLocation)) {
    targetEscrow.eventInfo = pdfCheck.eventInfo;
  }

  const neededQty = targetEscrow.quantity || 1;
  const receivedQty = Array.isArray(targetEscrow.tickets) ? targetEscrow.tickets.length : 1;

  // If multi-ticket escrow still needs more PDFs, wait for the rest before sending payment link
  if (receivedQty < neededQty) {
    saveStore(store);
    const remaining = neededQty - receivedQty;
    await sendText(
      senderJid,
      `✅ Entrada *${receivedQty}/${neededQty}* verificada y guardada (*${targetEscrow.id}*).\n📄 Envía el siguiente PDF (${remaining === 1 ? "falta 1" : `faltan ${remaining}`}).`
    );
    return;
  }

  targetEscrow.status = ESCROW_STATUS.TICKET_RECEIVED;
  saveStore(store);

  const qtyText = neededQty > 1 ? `${neededQty} PDFs` : "PDF";

  if (pdfCheck.verdict === "SOSPECHOSO") {
    await sendText(
      senderJid,
      `⚠️ ${qtyText} guardados (*${targetEscrow.id}*), pero con alertas:\n${formatPdfCheckShort(pdfCheck)}\nSe ha avisado al comprador y al admin.`
    );
  } else {
    await sendText(
      senderJid,
      `✅ *${qtyText} verificados y guardados (${targetEscrow.id})*\n${formatPdfCheckShort(pdfCheck)}\nYa avisé al comprador para que pague.`
    );
  }

  // Notify buyer privately with banner + Bizum numbers (+10% fee) + concepto CS-X + button
  try {
    await sendBuyerBizumInstructions(targetEscrow, pdfCheck);
  } catch (error) {
    console.error("Error avisando al comprador:", error.message || error);
  }
}

async function handleGroupMessage(rawMsg) {
  const groupId = rawMsg.key.remoteJid;
  let meta;
  try {
    meta = await sock.groupMetadata(groupId);
  } catch (_) {
    return;
  }

  const groupName = meta.subject || "Compra Segura";
  if (!isAllowedGroupName(groupName)) return;

  const body = getMessageText(rawMsg);
  if (!body) return;

  const participantJid = rawMsg.key.participant || "";
  const participantMeta = (meta.participants || []).find(
    (p) => p.id === participantJid || p.jid === participantJid || p.lid === participantJid
  );
  const metaPhoneJid = participantMeta
    ? ((participantMeta.jid && String(participantMeta.jid).endsWith("@s.whatsapp.net") && participantMeta.jid) ||
       (participantMeta.phoneNumber && String(participantMeta.phoneNumber).endsWith("@s.whatsapp.net") && participantMeta.phoneNumber) ||
       (participantMeta.id && String(participantMeta.id).endsWith("@s.whatsapp.net") && participantMeta.id) ||
       "")
    : "";
  const metaLidJid = participantMeta
    ? ((participantMeta.lid && isLidJid(participantMeta.lid) && participantMeta.lid) ||
       (participantMeta.id && isLidJid(participantMeta.id) && participantMeta.id) ||
       "")
    : "";

  const sender = identityFromJid(metaPhoneJid || participantJid, {
    phone: metaPhoneJid ? jidUser(metaPhoneJid) : "",
    lid: metaLidJid,
    altJid: rawMsg.key.participantAlt || metaPhoneJid || "",
    name: rawMsg.pushName || ""
  });

  const groupObjBefore = ensureGroup(store, groupId, groupName);
  const brandName = getGroupBrandName(store, groupId, groupName);

  // If this group is disabled in !panel, ignore everyone except Super Admin (694311723)
  if (!isGroupEnabled(groupId) && !isSuperAdmin(sender)) return;

  const groupWaGuard = securityGuard.inspectWhatsAppMessage({
    userKey: `${groupId}:${sender.key}`,
    displayLabel: `${formatParty(sender)} en ${brandName}`,
    body,
    isSuperAdmin: isSuperAdmin(sender)
  });
  if (!groupWaGuard.allowed) return;
  const existedBefore = Boolean(
    groupObjBefore.members[sender.key] ||
    (sender.lid && groupObjBefore.lidToKey && groupObjBefore.lidToKey[sender.lid]) ||
    (sender.phone && groupObjBefore.members[sender.phone])
  );

  // If the group was already synced and this user was not registered yet, register them as a member
  if (!existedBefore && groupObjBefore.syncedOnce && !isSenderAdminInMeta(meta, sender)) {
    upsertMember(store, groupId, groupName, sender, {
      timestamp: Date.now(),
      exactJoin: true,
      joinType: "join",
      requireGreeting: false
    });
  }

  recordMessageActivity(store, groupId, groupName, sender, Date.now());
  updateUserProfile(store, sender, { device: detectDeviceLabel(rawMsg.key && rawMsg.key.id) });
  saveStore(store);

  // Non-command group messages -> Matchmaker (compro <-> vendo) only (no public risk warnings in group)
  if (!body.startsWith("!")) {
    const groupObj = ensureGroup(store, groupId, groupName);
    const tradeIntent = classifyTradeIntent(body);

    if (tradeIntent === "buy") {
      recordBuyRequest(groupObj, { sender, text: body, timestamp: Date.now() });
      saveStore(store);
    } else if (tradeIntent === "sell") {
      const { matches } = findInterestedBuyers(groupObj, {
        sellerKey: sender.key,
        text: body,
        now: Date.now()
      });

      if (matches.length > 0) {
        const matchKey = `${groupId}:${sender.key}`;
        const lastDm = lastMatchDmByUser.get(matchKey) || 0;
        if (Date.now() - lastDm >= MATCH_DM_COOLDOWN_MS) {
          lastMatchDmByUser.set(matchKey, Date.now());
          try {
            await sendPrivateText(sender, formatInterestedBuyersDm(matches, Date.now()));
          } catch (err) {
            console.error("Error enviando aviso de compradores interesados:", err.message || err);
          }
        }
      }
    }
    return;
  }

  const parts = body.split(/\s+/);
  const command = parts[0].toLowerCase();
  const args = parts.slice(1).join(" ").trim();

  const supportedCommands = ["!help", "!yo", "!perfil", "!compra", "!sospechosos", "!reportar", "!fiable", "!limpiar", "!verify", "!ig", "!id", "!stopai", "!startai"];
  if (!supportedCommands.includes(command)) return;

  const cooldownKey = `${groupId}:${sender.key}`;
  const now = Date.now();
  const previous = lastReplyByUser.get(cooldownKey) || 0;
  if (now - previous < COOLDOWN_MS) return;
  lastReplyByUser.set(cooldownKey, now);

  const mentionedJids = getMentionedJids(rawMsg);

  // 0. !help
  if (command === "!help") {
    const isAdminHere = isGroupOwnerOrAdmin(groupId, sender) || isSenderAdminInMeta(meta, sender);
    const sentPrivateJid = await replyPrivately(
      rawMsg,
      sender,
      buildHelpText(brandName, {
        isGroupAdmin: isAdminHere,
        isSuper: isSuperAdmin(sender)
      })
    );
    if (sentPrivateJid && isAiAvailable()) {
      await helpTicketManager.openHelpTicket({ sender, privateJid: sentPrivateJid });
    }
    return;
  }

  // 0b. !stopai / !startai (Super Admin 694311723 ONLY)
  if (command === "!stopai" || command === "!startai") {
    if (!isSuperAdmin(sender)) {
      await replyPrivately(rawMsg, sender, "🔒 Solo el propietario principal (694311723) puede usar este comando.");
      return;
    }
    if (command === "!stopai") {
      setAiManuallyStopped(true);
      store.aiDisabled = true;
      saveStore(store, { immediate: true });
      const closedCount = await helpTicketManager.closeAllTickets("stopped");
      await replyPrivately(
        rawMsg,
        sender,
        [
          `🛑 *IA desactivada en todo el bot.*`,
          `• \`!help\` mostrará solo la lista de comandos (sin chat ni llamada IA).`,
          `• Las entradas PDF se verificarán únicamente con el checker normal.`,
          closedCount > 0 ? `• Tickets de ayuda abiertos cerrados: *${closedCount}*.` : "",
          `💡 Usa \`!startai\` cuando quieras volver a activarla.`
        ].filter(Boolean).join("\n")
      );
      return;
    }
    setAiManuallyStopped(false);
    store.aiDisabled = false;
    saveStore(store, { immediate: true });
    await replyPrivately(
      rawMsg,
      sender,
      isGeminiConfigured()
        ? "✅ *IA reactivada en todo el bot* (`!help` con chat/llamada IA y doble análisis de PDFs)."
        : "⚠️ IA desbloqueada, pero falta configurar `GEMINI_API_KEY` para que funcione."
    );
    return;
  }

  // 0a. !yo -> replies publicly in the group with the user's completed purchases, sales, tag & verification
  if (command === "!yo") {
    const mentionJid = rawMsg.key.participant || sender.rawId || sender.lid || "";
    const mentionTag = mentionJid ? `@${jidUser(mentionJid)}` : formatDisplayName(sender);
    const groupObj = ensureGroup(store, groupId, groupName);
    const msgText = formatPublicProfileCard(sender, store, groupObj, mentionTag);

    await sock.sendMessage(
      groupId,
      {
        text: msgText,
        mentions: mentionJid ? [mentionJid] : []
      },
      { quoted: rawMsg }
    );
    return;
  }

  // 0a2. !perfil [@usuario]
  //   - Without target: shows sender's own public profile in the group
  //   - With target & sender is Admin: sends FULL user info card to admin's DM
  //   - With target & regular user: shows target's public profile in the group
  if (command === "!perfil") {
    const groupObj = ensureGroup(store, groupId, groupName);
    const hasTarget = Boolean(args) || mentionedJids.length > 0;

    if (!hasTarget) {
      const mentionJid = rawMsg.key.participant || sender.rawId || sender.lid || "";
      const mentionTag = mentionJid ? `@${jidUser(mentionJid)}` : formatDisplayName(sender);
      const msgText = formatPublicProfileCard(sender, store, groupObj, mentionTag);
      await sock.sendMessage(
        groupId,
        {
          text: msgText,
          mentions: mentionJid ? [mentionJid] : []
        },
        { quoted: rawMsg }
      );
      return;
    }

    const lookup = findParticipantInMeta(meta, args, mentionedJids);
    const targetIdentity = lookup.status === "found" ? lookup.participant : null;
    const isAdminHere = isGroupOwnerOrAdmin(groupId, sender) || isSenderAdminInMeta(meta, sender);

    if (isAdminHere) {
      const found = findUserProfile(store, args, targetIdentity);
      if (!found) {
        await replyPrivately(rawMsg, sender, `❌ No tengo datos guardados de *${args || "ese usuario"}*.`);
        return;
      }
      try {
        await sock.sendMessage(groupId, { react: { text: "📩", key: rawMsg.key } });
      } catch (_) {}
      await replyPrivately(rawMsg, sender, formatUserIgCard(found, store));
      return;
    }

    if (!targetIdentity) {
      await replyPrivately(rawMsg, sender, "❌ Usuario no encontrado en el grupo. Uso: `!perfil @usuario`");
      return;
    }

    const targetMentionJid = targetIdentity.rawId || targetIdentity.lid || (targetIdentity.phone ? phoneToJid(targetIdentity.phone) : "");
    const targetTag = targetMentionJid ? `@${jidUser(targetMentionJid)}` : formatDisplayName(targetIdentity);
    const msgText = formatPublicProfileCard(targetIdentity, store, groupObj, targetTag);
    await sock.sendMessage(
      groupId,
      {
        text: msgText,
        mentions: targetMentionJid ? [targetMentionJid] : []
      },
      { quoted: rawMsg }
    );
    return;
  }

  // 0b. !verify @todos (Super Admin or local admin of THIS group only)
  if (command === "!verify") {
    if (!isGroupOwnerOrAdmin(groupId, sender)) {
      await replyPrivately(rawMsg, sender, "🔒 Solo los administradores de este grupo pueden usar `!verify`.");
      return;
    }

    const argLower = args.trim().toLowerCase();
    if (argLower === "@todos" || argLower === "todos" || argLower === "all") {
      const unlocked = unlockAllPendingGreetings(store, groupId);
      saveStore(store);

      for (const item of unlocked) {
        if (item.welcomeMsg && item.welcomeMsg.key) {
          try {
            const mentionJid = item.welcomeMsg.mentionJid || (item.phone ? phoneToJid(item.phone) : item.lid);
            await sock.sendMessage(groupId, {
              text: `✅ ¡Bienvenido/a @${jidUser(mentionJid)}!`,
              mentions: mentionJid ? [mentionJid] : [],
              edit: item.welcomeMsg.key
            });
          } catch (_) {}
        }
      }

      await replyPrivately(
        rawMsg,
        sender,
        unlocked.length > 0
          ? `✅ Verificados *${unlocked.length}* miembro(s) pendientes en *${groupName}*.`
          : `ℹ️ No había ningún miembro pendiente de verificar en *${groupName}*.`
      );
      return;
    }

    const lookup = findParticipantInMeta(meta, args, mentionedJids);
    if (lookup.status !== "found") {
      await replyPrivately(rawMsg, sender, "❗ Uso: `!verify @todos` o `!verify @usuario`");
      return;
    }

    const unlockedList = unlockMemberGreeting(store, lookup.participant);
    saveStore(store);
    for (const item of unlockedList) {
      if (item.welcomeMsg && item.welcomeMsg.key) {
        try {
          const mentionJid = item.welcomeMsg.mentionJid || lookup.participant.rawId;
          await sock.sendMessage(item.groupId, {
            text: `✅ ¡Bienvenido/a @${jidUser(mentionJid)}!`,
            mentions: mentionJid ? [mentionJid] : [],
            edit: item.welcomeMsg.key
          });
        } catch (_) {}
      }
    }

    await replyPrivately(rawMsg, sender, `✅ *${formatDisplayName(lookup.participant)}* verificado.`);
    return;
  }

  // 0c. !ig <número o @user> (Super Admin or local admin of THIS group only)
  if (command === "!ig") {
    if (!isGroupOwnerOrAdmin(groupId, sender)) {
      await replyPrivately(rawMsg, sender, "🔒 Solo los administradores de este grupo pueden usar `!ig`.");
      return;
    }

    if (!args && mentionedJids.length === 0) {
      await replyPrivately(rawMsg, sender, "❗ Uso: `!ig @usuario` o `!ig 612345678`");
      return;
    }

    const lookup = findParticipantInMeta(meta, args, mentionedJids);
    const mentionedIdentity = lookup.status === "found" ? lookup.participant : null;
    const found = findUserProfile(store, args, mentionedIdentity);

    if (!found) {
      await replyPrivately(rawMsg, sender, `❌ No tengo datos guardados de *${args}*.`);
      return;
    }

    await replyPrivately(rawMsg, sender, formatUserIgCard(found, store));
    return;
  }

  // 0d. !id <código> (Super Admin or local admin of THIS group only)
  if (command === "!id") {
    if (!isGroupOwnerOrAdmin(groupId, sender)) {
      await replyPrivately(rawMsg, sender, "🔒 Solo los administradores de este grupo pueden usar `!id`.");
      return;
    }
    if (!args) {
      await replyPrivately(rawMsg, sender, "❗ Uso: `!id CS-1` (o `!id 1`)");
      return;
    }
    const escrow = getEscrowById(store, args);
    if (!escrow) {
      await replyPrivately(rawMsg, sender, `❌ No existe ninguna compra con código *${args}*.`);
      return;
    }
    try {
      await sock.sendMessage(groupId, { react: { text: "📩", key: rawMsg.key } });
    } catch (_) {}
    await sendEscrowFullReport(sender, escrow);
    return;
  }

  // 1. !compra @vendedor  (guided private wizard)  OR  !compra @vendedor <precio> [cantidad] (direct)
  if (command === "!compra") {
    const argTokens = args.split(/\s+/).filter(Boolean);
    if (!args && mentionedJids.length === 0) {
      await replyPrivately(
        rawMsg,
        sender,
        "❗ Uso:\n• `!compra @vendedor` _(te pregunto cantidad y precio por privado)_\n• `!compra @vendedor <precio> [cantidad]` _(ej: `!compra @vendedor 20` o `!compra @vendedor 40 2`)_"
      );
      return;
    }

    let sellerQuery = "";
    const extraTokens = mentionedJids.length > 0
      ? argTokens.filter((t) => !t.startsWith("@"))
      : argTokens.slice(1);

    if (mentionedJids.length === 0) {
      sellerQuery = argTokens[0] || "";
    }

    const lookup = findParticipantInMeta(meta, sellerQuery, mentionedJids);
    if (lookup.status !== "found") {
      await replyPrivately(rawMsg, sender, "❌ Usuario no encontrado en el grupo.");
      return;
    }

    const seller = lookup.participant;
    if (matchesUser(seller, sender)) {
      await replyPrivately(rawMsg, sender, "❗ No puedes comprarte a ti mismo.");
      return;
    }

    // Mode A: Guided private flow -> "!compra @vendedor" (no price/quantity given)
    if (extraTokens.length === 0) {
      const enrichedBuyer = await enrichIdentityWithLidMapping({ ...sender });
      const sellerTrade = getUserTradeStats(store, seller);
      const sellerTag = getSellerTag(sellerTrade.ticketsSold, sellerTrade.sales);
      const sellerBadgeLine = sellerTag ? `🏷️ Rango del vendedor: *${sellerTag.badge}*\n` : "";
      const sentJid = await replyPrivately(
        rawMsg,
        enrichedBuyer,
        `🎟️ *${brandName} — Compra Segura con ${formatParty(seller)}*\n${sellerBadgeLine}¿Cuántas entradas le vas a comprar a *${formatParty(seller)}*?\n_(Responde aquí con un número, ej: \`1\` o \`2\`, o escribe \`!cancelar\`)_`
      );

      setCompraWizard({
        step: "ASK_QUANTITY",
        groupId,
        groupName: brandName,
        buyer: enrichedBuyer,
        buyerChatJid: sentJid || "",
        seller,
        quantity: null,
        createdAt: Date.now()
      });
      console.log(`[WIZARD START] buyer=${enrichedBuyer.key} phone=${enrichedBuyer.phone} lid=${enrichedBuyer.lid} sentJid=${sentJid} seller=${seller.key}`);
      return;
    }

    // Mode B: Direct flow -> "!compra @vendedor <precio> [cantidad]"
    const priceEur = parsePriceEur(extraTokens[0]);
    let quantity = 1;

    if (extraTokens.length >= 2) {
      const parsedQty = Number(extraTokens[1]);
      if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 20) {
        await replyPrivately(rawMsg, sender, "❗ La cantidad de entradas debe ser un número entero entre 1 y 20.");
        return;
      }
      quantity = parsedQty;
    }

    if (priceEur === null) {
      await replyPrivately(
        rawMsg,
        sender,
        "❗ Indica el precio acordado en euros, o pon solo `!compra @vendedor` para hacerlo guiado por privado.\nEjemplos: `!compra @vendedor 20` o `!compra @vendedor 40 2`"
      );
      return;
    }

    await launchEscrowPurchase({
      groupId,
      groupName,
      buyer: sender,
      seller,
      basePriceEur: priceEur,
      quantity,
      rawGroupMsg: rawMsg
    });
    return;
  }

  // 2. !sospechosos
  if (command === "!sospechosos") {
    await replyPrivately(rawMsg, sender, buildSuspiciousText(groupId, groupName));
    return;
  }

  // 3. !reportar
  if (command === "!reportar") {
    if (!args && mentionedJids.length === 0) {
      await replyPrivately(rawMsg, sender, "❗ Uso: `!reportar @user motivo`");
      return;
    }

    const argTokens = args.split(/\s+/).filter(Boolean);
    const targetQuery = mentionedJids.length > 0 ? "" : (argTokens[0] || "");
    const reasonTokens = mentionedJids.length > 0
      ? argTokens.filter((t) => !t.startsWith("@"))
      : argTokens.slice(1);
    const reason = reasonTokens.join(" ").trim() || "Posible estafa";

    const lookup = findParticipantInMeta(meta, targetQuery, mentionedJids);
    if (lookup.status !== "found") {
      await replyPrivately(rawMsg, sender, "❌ Usuario no encontrado.");
      return;
    }

    const { participant } = lookup;
    if (matchesUser(participant, sender)) {
      await replyPrivately(rawMsg, sender, "❗ No puedes reportarte a ti mismo.");
      return;
    }

    const result = addReport(store, groupId, groupName, participant, sender.key, reason, Date.now());
    saveStore(store);

    await replyPrivately(
      rawMsg,
      sender,
      `🚨 Reporte guardado contra *${formatDisplayName(participant)}* (${result.total} en total).`
    );
    return;
  }

  // 4. !fiable (Admin)
  if (command === "!fiable") {
    if (!isSenderAdminInMeta(meta, sender) && !isGroupOwnerOrAdmin(groupId, sender)) {
      await replyPrivately(rawMsg, sender, "🔒 Solo admins.");
      return;
    }

    const tokens = args.split(/\s+/).filter(Boolean);
    const removeMode = tokens[0] && tokens[0].toLowerCase() === "quitar";
    const targetQuery = removeMode ? (tokens[1] || "") : (tokens[0] || "");

    if (!targetQuery && mentionedJids.length === 0) {
      await replyPrivately(rawMsg, sender, "❗ Uso: `!fiable @user` o `!fiable quitar @user`");
      return;
    }

    const lookup = findParticipantInMeta(meta, targetQuery, mentionedJids);
    if (lookup.status !== "found") {
      await replyPrivately(rawMsg, sender, "❌ Usuario no encontrado.");
      return;
    }

    const { participant } = lookup;
    setMemberVerified(store, groupId, groupName, participant, !removeMode, sender.key, Date.now());
    saveStore(store);

    await replyPrivately(
      rawMsg,
      sender,
      removeMode
        ? `ℹ️ Verificación quitada a *${formatDisplayName(participant)}*.`
        : `✅ *${formatDisplayName(participant)}* verificado como fiable.`
    );
    return;
  }

  // 5. !limpiar (Admin)
  if (command === "!limpiar") {
    if (!isSenderAdminInMeta(meta, sender) && !isGroupOwnerOrAdmin(groupId, sender)) {
      await replyPrivately(rawMsg, sender, "🔒 Solo admins.");
      return;
    }

    if (!args && mentionedJids.length === 0) {
      await replyPrivately(rawMsg, sender, "❗ Uso: `!limpiar @user`");
      return;
    }

    const lookup = findParticipantInMeta(meta, args, mentionedJids);
    if (lookup.status !== "found") {
      await replyPrivately(rawMsg, sender, "❌ Usuario no encontrado.");
      return;
    }

    const { participant } = lookup;
    const cleared = clearReports(store, groupId, participant.key, participant.lid);
    saveStore(store);

    await replyPrivately(
      rawMsg,
      sender,
      `🧹 Borrados *${cleared}* reporte(s) de *${formatDisplayName(participant)}*.`
    );
  }
}

function resolvePollSelectedIndex(pollCreation, pollUpdates) {
  const opts =
    (pollCreation && pollCreation.pollCreationMessage && pollCreation.pollCreationMessage.options) ||
    (pollCreation && pollCreation.pollCreationMessageV2 && pollCreation.pollCreationMessageV2.options) ||
    (pollCreation && pollCreation.pollCreationMessageV3 && pollCreation.pollCreationMessageV3.options) ||
    [];

  const optionHashes = opts.map((opt) =>
    crypto.createHash("sha256").update(Buffer.from(opt.optionName || "", "utf8")).digest("hex")
  );

  for (let i = pollUpdates.length - 1; i >= 0; i--) {
    const vote = pollUpdates[i] && pollUpdates[i].vote;
    if (!vote || !Array.isArray(vote.selectedOptions) || vote.selectedOptions.length === 0) continue;
    for (const rawOpt of vote.selectedOptions) {
      const hex = Buffer.from(rawOpt).toString("hex");
      const idx = optionHashes.indexOf(hex);
      if (idx !== -1) return idx;
    }
  }
  return -1;
}

async function handlePollUpdate(key, pollUpdates) {
  const pollId = key && key.id;
  if (!pollId || !Array.isArray(pollUpdates) || pollUpdates.length === 0) return;

  const pollCreation = pollMessageStore.get(pollId);
  if (!pollCreation) {
    console.log(`[POLL] pollId=${pollId} no encontrado en memoria`);
    return;
  }

  // Ignore votes sent by the bot itself
  const latestUpdate = pollUpdates[pollUpdates.length - 1];
  if (latestUpdate && latestUpdate.pollUpdateMessageKey && latestUpdate.pollUpdateMessageKey.fromMe) {
    return;
  }

  const selectedIndex = resolvePollSelectedIndex(pollCreation, pollUpdates);
  console.log(`[POLL VOTE] pollId=${pollId} selectedIndex=${selectedIndex}`);
  if (selectedIndex === -1) return;

  const voterJid = (latestUpdate && latestUpdate.pollUpdateMessageKey && (latestUpdate.pollUpdateMessageKey.participant || latestUpdate.pollUpdateMessageKey.remoteJid)) || "";
  const voterIdentity = identityFromJid(voterJid);

  // -1) Super Admin interactive button menu polls
  if (await adminMenu.handlePollVote(pollId, selectedIndex)) {
    return;
  }

  // 0) Buyer post-purchase rating poll
  if (ratingPolls.has(pollId)) {
    const ctx = ratingPolls.get(pollId);
    ratingPolls.delete(pollId);
    const isPositive = selectedIndex === 0;
    recordUserRating(store, ctx.seller, isPositive);
    saveStore(store);

    try {
      await sendPrivateText(
        ctx.buyer,
        isPositive
          ? `🙏 ¡Gracias por tu valoración positiva de *${formatParty(ctx.seller)}* (${ctx.escrowId})!`
          : `⚠️ *Incidencia abierta (${ctx.escrowId}).*\nPor favor, respóndeme aquí brevemente qué ocurrió (ej: entrada no válida, fallo al entrar...) para pasárselo al administrador inmediatamente.`
      );
    } catch (_) {}

    if (!isPositive) {
      const buyerKey = (ctx.buyer && (ctx.buyer.key || ctx.buyer.phone || ctx.buyer.lid)) || ctx.escrowId;
      const escrow = getEscrowById(store, ctx.escrowId);
      if (escrow) {
        escrow.disputed = true;
        saveStore(store, { immediate: true });
      }
      pendingDisputes.set(buyerKey, {
        escrowId: ctx.escrowId,
        groupId: escrow ? escrow.sourceGroupId : "",
        groupName: ctx.groupName,
        seller: ctx.seller,
        buyer: ctx.buyer,
        createdAt: Date.now()
      });
      const alertMsg = `⚠️ *INCIDENCIA REPORTADA EN VALORACIÓN (${ctx.escrowId})*\n🏷️ Grupo: *${ctx.groupName}*\n🛒 Comprador: *${formatParty(ctx.buyer)}*\n🎟️ Vendedor: *${formatParty(ctx.seller)}*\n_(Esperando explicación del comprador...)_`;
      if (ESCROW_ADMIN_PHONE) sendPrivateText(ESCROW_ADMIN_PHONE, alertMsg).catch(() => {});
      if (typeof telegramBridge !== "undefined" && telegramBridge) {
        telegramBridge.sendMessage("", escapeHtmlSafe(alertMsg.replace(/\*/g, ""))).catch(() => {});
      }
    }
    return;
  }

  // A) Admin ban/kick Poll (1:1 private chat with admin)
  if (banPolls.has(pollId)) {
    const ctx = banPolls.get(pollId);
    banPolls.delete(pollId);
    const adminJid = getPrivateJid(ESCROW_ADMIN_PHONE);

    if (selectedIndex === 0) {
      await kickAndBlacklistUser({
        groupId: ctx.groupId,
        target: ctx.target,
        reason: "Expulsado por falsificación reiterada de entradas",
        adminJid
      });
    } else if (selectedIndex === 1 && adminJid) {
      await sendPrivateText(ESCROW_ADMIN_PHONE, `ℹ️ Expulsión ignorada para *${formatParty(ctx.target)}*.`);
    }
    return;
  }

  // B) Admin payment confirmation Poll (1:1 private chat with admin)
  const adminEscrow = getEscrowByAdminPollId(store, pollId);
  if (adminEscrow) {
    const adminJid = (latestUpdate && latestUpdate.pollUpdateMessageKey && latestUpdate.pollUpdateMessageKey.remoteJid) || getPrivateJid(ESCROW_ADMIN_PHONE);
    if (selectedIndex === 0) await confirmEscrowPayment(adminEscrow, adminJid);
    else if (selectedIndex === 1) await rejectEscrowPayment(adminEscrow, adminJid);
    return;
  }

  // C) Buyer "Ya he pagado / Cancelar" Poll (1:1 private chat with buyer)
  const buyerEscrow = getEscrowByBuyerPollId(store, pollId);
  if (buyerEscrow) {
    const buyerJid = (latestUpdate && latestUpdate.pollUpdateMessageKey && latestUpdate.pollUpdateMessageKey.remoteJid) || getPrivateJid(buyerEscrow.buyer);
    if (selectedIndex === 0) {
      buyerEscrow.status = ESCROW_STATUS.WAITING_PROOF;
      buyerEscrow.buyerPollMsgId = null;
      saveStore(store);
      await sendText(
        buyerJid,
        `📸 *Perfecto (${buyerEscrow.id}).*\nEnvíame ahora aquí la *captura del Bizum* (foto) para que el administrador lo confirme y te entregue ${buyerEscrow.quantity > 1 ? `las ${buyerEscrow.quantity} entradas` : "la entrada"}.`
      );
    } else if (selectedIndex === 1) {
      await cancelEscrowByParty(buyerEscrow, buyerEscrow.buyer || voterIdentity, buyerJid);
    }
  }
}

let isStartingBot = false;
let profileConfiguredOnce = false;

async function startBot() {
  if (isStartingBot) return;
  isStartingBot = true;
  try {
    if (!baileysApi) {
      baileysApi = await import("@whiskeysockets/baileys");
    }

    const makeWASocket = baileysApi.default || baileysApi.makeWASocket;
    const { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion, Browsers } = baileysApi;

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    if (sock) {
      try { sock.ev.removeAllListeners(); } catch (_) {}
      try { sock.end(undefined); } catch (_) {}
      sock = null;
    }

    const browserTuple = Browsers && typeof Browsers.macOS === "function"
      ? Browsers.macOS("Chrome")
      : ["Ubuntu", "Chrome", "20.0.04"];

    const mySock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: "silent" }),
      browser: browserTuple,
      syncFullHistory: false,
      markOnlineOnConnect: false,
      keepAliveIntervalMs: 25000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 2000,
      getMessage: async (key) => {
        if (key && key.id && pollMessageStore.has(key.id)) {
          return pollMessageStore.get(key.id);
        }
        return undefined;
      }
    });
    sock = mySock;

    mySock.ev.on("creds.update", saveCreds);

    // Learn LID <-> Phone mappings automatically from WhatsApp contacts sync
    const ingestContacts = (contacts) => {
      if (sock !== mySock) return;
      for (const c of contacts || []) {
        const pJid = (c.jid && String(c.jid).endsWith("@s.whatsapp.net") && c.jid) ||
          (c.id && String(c.id).endsWith("@s.whatsapp.net") && c.id) || "";
        const lJid = (c.lid && isLidJid(c.lid) && c.lid) ||
          (c.id && isLidJid(c.id) && c.id) || "";
        if (lJid && pJid) {
          cacheLidPhone(lJid, jidUser(pJid));
        }
      }
    };
    mySock.ev.on("contacts.upsert", ingestContacts);
    mySock.ev.on("contacts.update", ingestContacts);

    mySock.ev.on("connection.update", async (update) => {
      // Ignore stale events from any previously replaced socket (prevents reconnect loops!)
      if (sock !== mySock) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        botStatus = "qr";
        try {
          latestQrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 320 });
        } catch (_) {}
        console.log("\nEscanea este QR en /qr o desde la terminal:\n");
        qrcode.generate(qr, { small: true });
        telegramBridge.notifyQr(qr).catch(() => {});
      }

      if (connection === "open") {
        botStatus = "ready";
        latestQrDataUrl = "";
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        console.log(`${BOT_NAME} conectado con Baileys (sesión estable).`);
        console.log(`Admin Compra Segura: +${ESCROW_ADMIN_PHONE}`);
        console.log("Comandos activos: !help, !yo, !compra, !sospechosos, !reportar, !fiable, !limpiar, !verify");
        telegramBridge.notifyConnected(getBotPhoneDigits()).catch(() => {});
        // Delay group sync slightly so WhatsApp completes initial key/creds handshake cleanly
        setTimeout(() => {
          if (sock === mySock && botStatus === "ready") {
            syncAllGroups().catch((err) => console.error("Error sincronizando grupos:", err.message || err));
          }
        }, 8000);
      }

      if (connection === "close") {
        const statusCode =
          lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
            ? lastDisconnect.error.output.statusCode
            : 0;
        const errMsg = (lastDisconnect && lastDisconnect.error && lastDisconnect.error.message) || "";
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        const isConflict = statusCode === 440;
        botStatus = loggedOut ? "logged_out" : "reconnecting";
        console.log(`Conexión cerrada (código ${statusCode}${errMsg ? `: ${errMsg}` : ""}). ${loggedOut ? "Sesión cerrada por WhatsApp." : "Reconectando sin borrar sesión..."}`);
        telegramBridge.notifyDisconnected({ loggedOut, statusCode }).catch(() => {});

        // ONLY wipe auth credentials on genuine 401 loggedOut (never on 408/428/440/515/500)
        if (loggedOut) {
          try {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          } catch (_) {}
        }

        const delayMs = isConflict ? 15000 : (loggedOut ? 4000 : 5000);
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          startBot().catch((err) => console.error("Error reconectando:", err.message || err));
        }, delayMs);
      }
    });
  } finally {
    isStartingBot = false;
  }

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const rawMsg of messages || []) {
      try {
        if (!rawMsg || !rawMsg.message || rawMsg.key.fromMe) continue;
        const msgId = rawMsg.key && rawMsg.key.id;
        if (msgId) {
          if (processedMessageIds.has(msgId)) continue;
          processedMessageIds.add(msgId);
          if (processedMessageIds.size > 1000) {
            const firstId = processedMessageIds.values().next().value;
            processedMessageIds.delete(firstId);
          }
        }
        const remoteJid = rawMsg.key.remoteJid;
        if (!remoteJid || remoteJid === "status@broadcast") continue;

        const previewText = getMessageText(rawMsg);
        if (previewText && (previewText.startsWith("!") || /^(menu|menú|panel|admin|hola)$/i.test(previewText))) {
          console.log(`[MSG IN] chat=${remoteJid} participant=${rawMsg.key.participant || "-"} text="${previewText.slice(0, 60)}"`);
        }

        if (isGroupJid(remoteJid)) {
          await handleGroupMessage(rawMsg);
        } else {
          await handlePrivateMessage(rawMsg);
        }
      } catch (error) {
        console.error("Error procesando mensaje:", error.message || error);
      }
    }
  });

  sock.ev.on("messages.update", async (updates) => {
    for (const { key, update } of updates || []) {
      try {
        if (update && update.pollUpdates) {
          await handlePollUpdate(key, update.pollUpdates);
        }
      } catch (error) {
        console.error("Error procesando voto de encuesta:", error.message || error);
      }
    }
  });

  sock.ev.on("group-participants.update", async (ev) => {
    try {
      const groupId = ev.id;
      const meta = await sock.groupMetadata(groupId);
      const groupName = meta.subject || "";
      if (!isAllowedGroupName(groupName)) return;

      const authorIdentity = ev.author ? identityFromJid(ev.author, { altJid: ev.authorPn || "" }) : null;
      const participants = Array.isArray(ev.participants) ? ev.participants : [];

      if (ev.action === "add") {
        for (const pItem of participants) {
          // Baileys v7 passes GroupParticipant objects { id, jid, phoneNumber, lid }, while v6 passed string JIDs
          const pJid = typeof pItem === "string" ? pItem : (pItem && pItem.id) || "";
          if (!pJid) continue;

          const pMeta = (meta.participants || []).find(
            (p) => p.id === pJid || p.jid === pJid || p.lid === pJid
          );
          const mergedParticipant = typeof pItem === "object" && pItem !== null
            ? { ...(pMeta || {}), ...pItem }
            : (pMeta || { id: pJid });
          const memberIdentity = await enrichIdentityWithLidMapping(
            participantToIdentity(mergedParticipant)
          );
          if (!memberIdentity.key) continue;

          console.log(`[JOIN] grupo="${groupName}" user=${memberIdentity.key} phone=${memberIdentity.phone} lid=${memberIdentity.lid}`);

          // Auto-kick blacklisted users
          const bannedEntry = isBlacklisted(store, memberIdentity);
          if (bannedEntry) {
            try {
              await sock.groupParticipantsUpdate(groupId, [pJid], "remove");
              await sendPrivateText(
                ESCROW_ADMIN_PHONE,
                `🔨 *Auto-expulsión:* ${formatDisplayName(memberIdentity)} (lista negra) intentó entrar a *${groupName}*.`
              );
            } catch (err) {
              console.error("No se pudo auto-expulsar:", err.message || err);
            }
            continue;
          }

          // Alert possible multi-account matching a banned user's name
          const possibleAlt = findPossibleAltOfBlacklisted(store, memberIdentity);
          if (possibleAlt) {
            await sendAdminBanAlert({
              groupId,
              groupName,
              target: memberIdentity,
              reasonText: `Posible multicuenta de usuario baneado (*${possibleAlt.name}*, +${possibleAlt.phone}).`
            });
          }

          const addedByOther =
            authorIdentity && authorIdentity.key && !matchesUser(authorIdentity, memberIdentity);

          const memberRecord = upsertMember(store, groupId, groupName, memberIdentity, {
            timestamp: Date.now(),
            exactJoin: true,
            joinType: addedByOther ? "add" : "invite",
            invitedBy: addedByOther ? authorIdentity.key : "",
            requireGreeting: false
          });

          if (addedByOther) {
            recordInvite(store, groupId, groupName, authorIdentity, memberIdentity.key, Date.now());
          }

          // Send welcome message + tutorial video + IG prompt directly in private chat (no public group welcome or verification gate)
          const botPhone = getBotPhoneDigits();
          const isBotSelf = Boolean(
            (botPhone && memberIdentity.phone && phonesMatch(memberIdentity.phone, botPhone)) ||
            (sock && sock.user && sock.user.id && jidUser(pJid) === jidUser(sock.user.id))
          );
          if (!isBotSelf && isGroupEnabled(groupId)) {
            try {
              await sendPrivateWelcomePackage(memberIdentity, groupId, groupName);
            } catch (err) {
              console.error(`Error enviando bienvenida privada a ${memberIdentity.key}:`, err.message || err);
            }
          }

          if (AUTO_ANTI_SCAM && memberRecord) {
            const displayName = formatDisplayName(memberIdentity);
            if (memberRecord.reports && memberRecord.reports.length > 0) {
              await sendText(
                groupId,
                `🚨 *Alerta:* ${displayName} volvió a entrar y tiene *${memberRecord.reports.length} reporte(s)*.`
              );
            } else {
              const contactInfo = await fetchContactProfileInfo(memberIdentity.rawId);
              const isForeign =
                DEFAULT_COUNTRY_CODE &&
                memberIdentity.phone &&
                !memberIdentity.phone.startsWith(DEFAULT_COUNTRY_CODE);
              if (isForeign && contactInfo.hasProfilePic === false) {
                await sendText(
                  groupId,
                  `⚠️ *Cuenta sospechosa:* ${displayName} (prefijo extranjero y sin foto).`
                );
              }
            }
          }
        }
        saveStore(store);
      } else if (ev.action === "remove") {
        for (const pItem of participants) {
          const pJid = typeof pItem === "string" ? pItem : (pItem && pItem.id) || "";
          if (!pJid) continue;
          const identity = typeof pItem === "object" && pItem !== null
            ? participantToIdentity(pItem)
            : identityFromJid(pJid);
          if (identity.key) {
            markMemberLeft(store, groupId, identity.key, Date.now());
          }
        }
        saveStore(store);
      }
    } catch (error) {
      console.error("Error en group-participants.update:", error.message || error);
    }
  });
}

function findMemberIdentityInStoreByPhone(phoneDigits) {
  const clean = cleanPhone(phoneDigits);
  if (!clean) return null;
  for (const [groupId, group] of Object.entries(store.groups || {})) {
    if (!group || !group.members) continue;
    for (const [mKey, m] of Object.entries(group.members)) {
      if (!m) continue;
      const mPhone = cleanPhone(m.phone || (/^\d+$/.test(mKey) ? mKey : ""));
      if (
        mPhone &&
        (mPhone === clean ||
          (clean.length >= 9 && mPhone.length >= 9 && (mPhone.endsWith(clean) || clean.endsWith(mPhone))))
      ) {
        return {
          groupId,
          groupName: group.name || groupId,
          identity: {
            key: mKey,
            phone: mPhone,
            lid: m.lid || "",
            name: m.name || "",
            rawId: mPhone ? phoneToJid(mPhone) : m.lid || mKey
          }
        };
      }
    }
  }
  const normalizedPhone = clean.length === 9 && DEFAULT_COUNTRY_CODE ? `${DEFAULT_COUNTRY_CODE}${clean}` : clean;
  return {
    groupId: "",
    groupName: "",
    identity: {
      key: normalizedPhone,
      phone: normalizedPhone,
      lid: "",
      name: "",
      rawId: phoneToJid(normalizedPhone)
    }
  };
}

const adminMenu = createAdminMenuController({
  store,
  saveStore,
  sendText,
  sendPrivatePoll,
  formatDate,
  formatParty,
  encryptSecret,
  secretSeed: SECRET_ENCRYPTION_SEED,
  getPublicBaseUrl,
  getOrderedGroupEntries,
  normalizePhoneWithCountry,
  phonesMatch,
  maskSecret,
  BIZUM_NUMBERS,
  ESCROW_STATUS,
  getEscrowById,
  confirmEscrowPayment,
  sendEscrowFullReport,
  findUserProfile,
  formatUserIgCard,
  buildSuspiciousText,
  formatSalesListText,
  unlockAllPendingGreetings,
  getSock: () => sock,
  getBotStatus: () => botStatus,
  jidUser,
  phoneToJid,
  ensureGroup,
  getGroupBrandName
});

function buildFullBackupExport() {
  const ticketsDir = path.join(DATA_DIR, "escrow_tickets");
  const escrowTickets = {};
  let totalTicketBytes = 0;
  const MAX_TICKET_BYTES = 28 * 1024 * 1024;
  if (fs.existsSync(ticketsDir)) {
    try {
      for (const fname of fs.readdirSync(ticketsDir)) {
        const fullPath = path.join(ticketsDir, fname);
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || totalTicketBytes + stat.size > MAX_TICKET_BYTES) continue;
        escrowTickets[fname] = fs.readFileSync(fullPath).toString("base64");
        totalTicketBytes += stat.size;
      }
    } catch (_) {}
  }
  const now = new Date();
  const pad2 = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}_${pad2(now.getHours())}-${pad2(now.getMinutes())}`;
  const filename = `bot-logs-backup-${stamp}.json`;
  const payload = { version: 1, exportedAt: now.toISOString(), botName: BOT_NAME, store, escrowTickets };
  return {
    buffer: Buffer.from(JSON.stringify(payload), "utf8"),
    filename,
    summary: {
      groups: Object.keys(store.groups || {}).length,
      escrows: Object.keys(store.escrows || {}).length,
      sales: Array.isArray(store.salesLog) ? store.salesLog.length : 0,
      profiles: Object.keys(store.userProfiles || {}).length,
      blacklist: Object.keys(store.blacklist || {}).length,
      ticketFiles: Object.keys(escrowTickets).length
    }
  };
}

const webAdminHandler = createWebAdminHandler({
  encryptionSeed: SECRET_ENCRYPTION_SEED,
  adminPassword: ADMIN_WEB_PASSWORD,
  botName: BOT_NAME,
  securityGuard,
  exportFullBackupJson: buildFullBackupExport,
  onWebAction: async ({ action, groupIndex, escrowId }) => {
    if (action === "toggle_group") {
      const entry = getOrderedGroupEntries().find((e) => e.index === Number(groupIndex));
      if (!entry) return "Grupo no encontrado";
      entry.config.enabled = !entry.config.enabled;
      saveStore(store, { immediate: true });
      return entry.config.enabled ? `Activado ${entry.brandName}` : `Desactivado ${entry.brandName}`;
    }
    if (action === "lic30_group") {
      const entry = getOrderedGroupEntries().find((e) => e.index === Number(groupIndex));
      if (!entry) return "Grupo no encontrado";
      const baseTs = entry.config.licenseExpiresAt && entry.config.licenseExpiresAt > Date.now() ? entry.config.licenseExpiresAt : Date.now();
      entry.config.licenseExpiresAt = baseTs + 30 * 24 * 60 * 60 * 1000;
      entry.config.licenseWarnedAt = null;
      entry.config.enabled = true;
      saveStore(store, { immediate: true });
      return `+30 días en ${entry.brandName}`;
    }
    if (action === "lic0_group") {
      const entry = getOrderedGroupEntries().find((e) => e.index === Number(groupIndex));
      if (!entry) return "Grupo no encontrado";
      entry.config.licenseExpiresAt = null;
      entry.config.licenseWarnedAt = null;
      entry.config.enabled = true;
      saveStore(store, { immediate: true });
      return `Licencia ilimitada en ${entry.brandName}`;
    }
    if (action === "confirm_escrow") {
      const escrow = getEscrowById(store, escrowId);
      if (!escrow) return "Compra no encontrada";
      escrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
      const ok = await confirmEscrowPayment(escrow, "");
      return ok ? `Confirmada ${escrow.id}` : `Error confirmando ${escrow.id}`;
    }
    return "OK";
  },
  getDashboardData: () => {
    const now = Date.now();
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayTs = todayStart.getTime();
    const weekTs = now - 7 * 24 * 60 * 60 * 1000;

    const sales = getSalesLog(store, "");
    let totalVolumeEur = 0;
    let totalFeesEur = 0;
    let totalTickets = 0;
    let todaySalesCount = 0;
    let todayVolumeEur = 0;
    let weekSalesCount = 0;
    let weekVolumeEur = 0;
    const salesByGroup = new Map();

    // Build 7-day chart buckets
    const dailyBuckets = [];
    for (let d = 6; d >= 0; d--) {
      const dt = new Date(todayTs - d * 24 * 60 * 60 * 1000);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
      const label = `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}`;
      dailyBuckets.push({ key, label, count: 0, volume: 0, fees: 0 });
    }
    const bucketMap = new Map(dailyBuckets.map((b) => [b.key, b]));

    for (const s of sales) {
      const vol = Number(s.totalEur) || 0;
      const fee = Number(s.feeEur) || 0;
      const qty = Number(s.quantity) || 1;
      const ts = s.completedAt || 0;

      totalVolumeEur += vol;
      totalFeesEur += fee;
      totalTickets += qty;

      if (ts >= todayTs) {
        todaySalesCount += 1;
        todayVolumeEur += vol;
      }
      if (ts >= weekTs) {
        weekSalesCount += 1;
        weekVolumeEur += vol;
      }

      const gKey = s.groupName || "Grupo";
      if (!salesByGroup.has(gKey)) salesByGroup.set(gKey, { count: 0, volume: 0, fees: 0 });
      const gs = salesByGroup.get(gKey);
      gs.count += 1;
      gs.volume += vol;
      gs.fees += fee;

      if (ts > 0) {
        const dt = new Date(ts);
        const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
        const b = bucketMap.get(k);
        if (b) {
          b.count += 1;
          b.volume += vol;
          b.fees += fee;
        }
      }
    }

    const allEscrows = Object.values(store.escrows || {}).filter(Boolean);
    const openEscrows = allEscrows
      .filter((e) =>
        [ESCROW_STATUS.WAITING_TICKET, ESCROW_STATUS.TICKET_RECEIVED, ESCROW_STATUS.WAITING_PROOF, ESCROW_STATUS.WAITING_ADMIN_CONFIRM].includes(e.status)
      )
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .map((e) => ({
        id: e.id,
        status: e.status,
        groupName: getGroupBrandName(store, e.sourceGroupId, e.sourceGroupName),
        buyer: formatParty(e.buyer),
        seller: formatParty(e.seller),
        quantity: e.quantity || 1,
        totalEur: e.pricing ? e.pricing.totalEur : 0,
        eventName: (e.eventInfo && e.eventInfo.eventName) || "",
        eventDate: (e.eventInfo && e.eventInfo.eventDate) || "",
        createdAt: e.createdAt || 0
      }));

    const disputedEscrows = allEscrows
      .filter((e) => e.disputed)
      .sort((a, b) => (b.disputedAt || b.completedAt || 0) - (a.disputedAt || a.completedAt || 0))
      .map((e) => ({
        id: e.id,
        groupName: getGroupBrandName(store, e.sourceGroupId, e.sourceGroupName),
        buyer: formatParty(e.buyer),
        seller: formatParty(e.seller),
        reason: e.disputeReason || "Pendiente de explicación",
        totalEur: e.pricing ? e.pricing.totalEur : 0,
        disputedAt: e.disputedAt || e.completedAt || 0
      }));

    const groups = getOrderedGroupEntries().map((e) => {
      const membersObj = (e.group && e.group.members) || {};
      const memberValues = Object.values(membersObj).filter(Boolean);
      const pendingGreetings = memberValues.filter((m) => m.verifiedGreeting === false).length;
      const gStats = salesByGroup.get(e.brandName) || { count: 0, volume: 0, fees: 0 };
      const daysLeft = e.config.licenseExpiresAt
        ? Math.ceil((e.config.licenseExpiresAt - now) / (24 * 60 * 60 * 1000))
        : null;
      return {
        index: e.index,
        groupId: e.groupId,
        waName: (e.group && e.group.name) || e.groupId,
        brandName: e.brandName,
        enabled: e.config.enabled,
        memberCount: memberValues.length,
        pendingGreetings,
        commissionPct: Math.round((e.config.commissionRate ?? 0.1) * 100),
        adminsLabel: e.config.admins.length > 0 ? e.config.admins.map((a) => `+${a}`).join(", ") : "Solo tú",
        bizumsLabel: e.config.bizumNumbers.length > 0 ? e.config.bizumNumbers.join(", ") : BIZUM_NUMBERS.join(", "),
        welcomeCustom: Boolean(e.config.welcomeMessage),
        licenseLabel: e.config.licenseExpiresAt
          ? `${daysLeft >= 0 ? `${daysLeft}d` : "Caducada"} (${formatDate(e.config.licenseExpiresAt)})`
          : "Ilimitada",
        salesCount: gStats.count,
        salesVolume: gStats.volume,
        salesFees: gStats.fees
      };
    });

    const profiles = Object.values(store.userProfiles || {})
      .filter(Boolean)
      .map((p) => {
        const st = getUserTradeStats(store, p);
        return {
          name: p.name || "Sin nombre",
          phone: p.phone ? `+${p.phone}` : p.key,
          instagram: p.instagram || "",
          device: p.device || "",
          purchases: st.purchases,
          sales: st.sales,
          ratingPct: st.ratingPct,
          ratingsPositive: st.ratingsPositive,
          ratingsNegative: st.ratingsNegative,
          banned: Boolean(isBlacklisted(store, p)),
          lastSeenAt: p.lastSeenAt || 0
        };
      })
      .sort((a, b) => (b.sales + b.purchases) - (a.sales + a.purchases) || b.lastSeenAt - a.lastSeenAt)
      .slice(0, 120);

    const blacklist = Object.values(store.blacklist || {})
      .filter(Boolean)
      .map((b) => ({
        phone: b.phone ? `+${b.phone}` : b.key,
        name: b.name || "",
        reason: b.reason || "Sin motivo",
        addedAt: b.addedAt || 0
      }));

    const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

    return {
      botStatus,
      botPhone: getBotPhoneDigits(),
      uptimeMs: now - PROCESS_STARTED_AT,
      memMb,
      nodeVersion: process.version,
      telegramConfigured: Boolean(TELEGRAM_BOT_TOKEN),
      telegramLinked: Boolean(TELEGRAM_ADMIN_CHAT_ID || (store && store.telegramAdminChatId)),
      stripeConfigured: Boolean(getStripeKey()),
      usedTicketsCount: Array.isArray(store.usedTickets) ? store.usedTickets.length : 0,
      totalVolumeEur,
      totalFeesEur,
      totalSalesCount: sales.length,
      totalTickets,
      todaySalesCount,
      todayVolumeEur,
      weekSalesCount,
      weekVolumeEur,
      dailyBuckets,
      openEscrows,
      disputedEscrows,
      groups,
      allSales: sales.slice(-60).reverse(),
      profiles,
      totalProfilesCount: Object.keys(store.userProfiles || {}).length,
      blacklist,
      securityEvents: securityGuard.getRecentEvents().slice().reverse(),
      serverLogs: liveServerLogs.slice(-120).reverse()
    };
  }
});

const telegramBridge = createTelegramBridge({
  token: TELEGRAM_BOT_TOKEN,
  adminUsername: TELEGRAM_ADMIN_USERNAME,
  adminChatId: TELEGRAM_ADMIN_CHAT_ID,
  botName: BOT_NAME,
  store,
  saveStore,
  onUnauthorizedAccess: ({ chatId, username, text }) => {
    securityGuard.triggerAlert({
      key: `tg:${chatId}`,
      type: "ACCESO NO AUTORIZADO TELEGRAM",
      source: username ? `@${username} (chat_id=${chatId})` : `chat_id=${chatId}`,
      details: `Intentó usar el bot de Telegram con: ${String(text || "(archivo)").slice(0, 120)}`
    });
  },
  actions: {
    getStatus() {
      const allEscrows = Object.values(store.escrows || {});
      const openEscrows = allEscrows.filter((e) =>
        [
          ESCROW_STATUS.WAITING_TICKET,
          ESCROW_STATUS.TICKET_RECEIVED,
          ESCROW_STATUS.WAITING_PROOF,
          ESCROW_STATUS.WAITING_ADMIN_CONFIRM
        ].includes(e.status)
      );
      const pendingConfirm = openEscrows.filter((e) => e.status === ESCROW_STATUS.WAITING_ADMIN_CONFIRM);
      return {
        botStatus,
        botPhone: getBotPhoneDigits(),
        groupCount: Object.keys(store.groups || {}).length,
        openEscrowsCount: openEscrows.length,
        pendingConfirmCount: pendingConfirm.length,
        blacklistCount: Object.keys(store.blacklist || {}).length,
        stripeConfigured: Boolean(getStripeKey()),
        publicBaseUrl: getPublicBaseUrl()
      };
    },

    async reconnectWhatsApp() {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (sock) {
        try {
          sock.ev.removeAllListeners();
          sock.end(new Error("Reconectando por orden de Telegram"));
        } catch (_) {}
        sock = null;
      }
      botStatus = "reconnecting";
      await startBot();
    },

    async unlinkWhatsApp() {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (sock) {
        try {
          await sock.logout().catch(() => {});
        } catch (_) {}
        try {
          sock.ev.removeAllListeners();
          sock.end(new Error("Desvinculado por orden de Telegram"));
        } catch (_) {}
        sock = null;
      }
      latestQrDataUrl = "";
      botStatus = "logged_out";
      try {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      } catch (_) {}
      await startBot();
    },

    listPendingEscrows() {
      const allOpen = Object.values(store.escrows || {}).filter((e) =>
        [
          ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
          ESCROW_STATUS.WAITING_PROOF,
          ESCROW_STATUS.TICKET_RECEIVED
        ].includes(e.status)
      );
      if (allOpen.length === 0) {
        return "✅ No hay ninguna compra pendiente de Bizum ni de confirmación.";
      }
      const toConfirm = allOpen.filter((e) => e.status === ESCROW_STATUS.WAITING_ADMIN_CONFIRM);
      const toPay = allOpen.filter(
        (e) => e.status === ESCROW_STATUS.TICKET_RECEIVED || e.status === ESCROW_STATUS.WAITING_PROOF
      );
      const lines = ["📋 LISTA DE COMPRAS PENDIENTES"];
      if (toConfirm.length > 0) {
        lines.push("", `🔍 Por confirmar Bizum (${toConfirm.length}):`);
        for (const e of toConfirm) {
          const total = e.pricing ? `${e.pricing.totalEur.toFixed(2)} €` : "-";
          const sellerAmt = e.pricing ? `${e.pricing.basePriceEur.toFixed(2)} €` : "-";
          lines.push(`• ${e.id} | 🛒 ${formatParty(e.buyer)} → 🎟️ ${formatParty(e.seller)}\n  💵 Bizum: ${total} (vendedor: ${sellerAmt})`);
        }
      }
      if (toPay.length > 0) {
        lines.push("", `⏳ Pendientes de enviar Bizum / captura (${toPay.length}):`);
        for (const e of toPay) {
          const total = e.pricing ? `${e.pricing.totalEur.toFixed(2)} €` : "-";
          const sub = e.status === ESCROW_STATUS.WAITING_PROOF ? "falta captura" : "sin pagar";
          lines.push(`• ${e.id} (${sub}) | 🛒 ${formatParty(e.buyer)} → 🎟️ ${formatParty(e.seller)}\n  💵 Debe enviar: ${total}`);
        }
      }
      lines.push("", "💡 Usa /confirm <CS-X o teléfono> para confirmar manualmente.");
      return lines.join("\n");
    },

    listSales(filterQuery = "") {
      return formatSalesListText(filterQuery);
    },

    getPanelGroups() {
      return getOrderedGroupEntries().map((e) => ({
        index: e.index,
        groupId: e.groupId,
        brandName: e.brandName,
        enabled: e.config.enabled,
        commissionPct: Math.round((e.config.commissionRate ?? 0.1) * 100),
        adminsLabel: e.config.admins.length > 0 ? e.config.admins.map((a) => `+${a}`).join(", ") : "Solo tú",
        bizumsLabel: e.config.bizumNumbers.length > 0 ? e.config.bizumNumbers.join(", ") : BIZUM_NUMBERS.join(", "),
        licenseLabel: e.config.licenseExpiresAt ? `Hasta ${formatDate(e.config.licenseExpiresAt)}` : "Ilimitada"
      }));
    },

    createWebLoginLink() {
      return webAdminHandler.createOneTimeLoginLink(getPublicBaseUrl());
    },

    getWeeklyReport() {
      return buildWeeklyReportText();
    },

    getOpenEscrowsCompact() {
      return Object.values(store.escrows || {})
        .filter((e) =>
          [
            ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
            ESCROW_STATUS.WAITING_PROOF,
            ESCROW_STATUS.TICKET_RECEIVED
          ].includes(e.status)
        )
        .map((e) => ({
          id: e.id,
          total: e.pricing ? `${e.pricing.totalEur.toFixed(2)} €` : "-",
          buyer: formatParty(e.buyer)
        }));
    },

    async panelGroupAction({ type, index, days, mode, pct }) {
      const entry = getOrderedGroupEntries().find((e) => e.index === Number(index));
      if (!entry) return "❌ Grupo no encontrado.";
      const { groupId, config, brandName } = entry;

      if (type === "toggle") {
        config.enabled = !config.enabled;
        saveStore(store, { immediate: true });
        return config.enabled ? `🟢 Bot activado en ${brandName}` : `🔴 Bot desactivado en ${brandName}`;
      }
      if (type === "license") {
        if (days === 0) {
          config.licenseExpiresAt = null;
          config.licenseWarnedAt = null;
          config.enabled = true;
          saveStore(store, { immediate: true });
          return `♾️ Licencia ilimitada en ${brandName}`;
        }
        const baseTs = config.licenseExpiresAt && config.licenseExpiresAt > Date.now() ? config.licenseExpiresAt : Date.now();
        config.licenseExpiresAt = baseTs + days * 24 * 60 * 60 * 1000;
        config.licenseWarnedAt = null;
        config.enabled = true;
        saveStore(store, { immediate: true });
        return `⏳ +${days} días en ${brandName} (hasta ${formatDate(config.licenseExpiresAt)})`;
      }
      if (type === "fee") {
        config.commissionRate = Number(pct) / 100;
        saveStore(store, { immediate: true });
        return `💶 Comisión cambiada al ${pct}%`;
      }
      if (type === "leave") {
        if (sock && botStatus === "ready") {
          try { await sock.groupLeave(groupId); } catch (_) {}
        }
        delete store.groups[groupId];
        saveStore(store, { immediate: true });
        return `🚪 Bot sacado de ${brandName}`;
      }
      return "OK";
    },

    exportFullBackupJson() {
      const ticketsDir = path.join(DATA_DIR, "escrow_tickets");
      const escrowTickets = {};
      let totalTicketBytes = 0;
      const MAX_TICKET_BYTES = 28 * 1024 * 1024; // stay safely under Telegram 50MB limit

      if (fs.existsSync(ticketsDir)) {
        try {
          const files = fs.readdirSync(ticketsDir);
          for (const fname of files) {
            const fullPath = path.join(ticketsDir, fname);
            const stat = fs.statSync(fullPath);
            if (!stat.isFile()) continue;
            if (totalTicketBytes + stat.size > MAX_TICKET_BYTES) continue;
            escrowTickets[fname] = fs.readFileSync(fullPath).toString("base64");
            totalTicketBytes += stat.size;
          }
        } catch (err) {
          console.error("[BACKUP] Error leyendo escrow_tickets:", err.message || err);
        }
      }

      const now = new Date();
      const pad2 = (n) => String(n).padStart(2, "0");
      const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}_${pad2(now.getHours())}-${pad2(now.getMinutes())}`;
      const filename = `bot-logs-backup-${stamp}.json`;

      const payload = {
        version: 1,
        exportedAt: now.toISOString(),
        botName: BOT_NAME,
        store,
        escrowTickets
      };

      const buffer = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
      return {
        buffer,
        filename,
        summary: {
          groups: Object.keys(store.groups || {}).length,
          escrows: Object.keys(store.escrows || {}).length,
          sales: Array.isArray(store.salesLog) ? store.salesLog.length : 0,
          profiles: Object.keys(store.userProfiles || {}).length,
          blacklist: Object.keys(store.blacklist || {}).length,
          ticketFiles: Object.keys(escrowTickets).length
        }
      };
    },

    importFullBackupJson(rawBuffer) {
      let text = Buffer.isBuffer(rawBuffer) ? rawBuffer.toString("utf8") : String(rawBuffer || "");
      text = text.trim();

      // Also support .js files if someone wrapped module.exports = { ... }
      if (text.startsWith("module.exports")) {
        text = text.replace(/^module\.exports\s*=\s*/, "").replace(/;\s*$/, "");
      }

      const parsed = JSON.parse(text);
      const restoredStore = parsed && parsed.store && typeof parsed.store === "object"
        ? parsed.store
        : parsed;

      if (!restoredStore || typeof restoredStore !== "object" || typeof restoredStore.groups !== "object") {
        throw new Error("El archivo no tiene un formato válido de backup del bot (falta el objeto 'groups').");
      }

      const prevChatId = store.telegramAdminChatId || "";

      // Replace store contents in place so all modules keep the same reference
      for (const key of Object.keys(store)) {
        delete store[key];
      }
      Object.assign(store, ensureEscrowStore(restoredStore));
      if (!store.telegramAdminChatId && prevChatId) {
        store.telegramAdminChatId = prevChatId;
      }

      // Restore escrow_tickets files if included in backup
      let restoredFiles = 0;
      if (parsed && parsed.escrowTickets && typeof parsed.escrowTickets === "object") {
        const ticketsDir = path.join(DATA_DIR, "escrow_tickets");
        if (!fs.existsSync(ticketsDir)) {
          fs.mkdirSync(ticketsDir, { recursive: true });
        }
        for (const [fname, b64] of Object.entries(parsed.escrowTickets)) {
          const safeName = path.basename(String(fname || ""));
          if (!safeName || !b64) continue;
          try {
            fs.writeFileSync(path.join(ticketsDir, safeName), Buffer.from(String(b64), "base64"));
            restoredFiles++;
          } catch (err) {
            console.error(`[RESTORE] Error restaurando ${safeName}:`, err.message || err);
          }
        }
      }

      syncHistoricalTradeStats(store);
      saveStore(store, { immediate: true });

      const gCount = Object.keys(store.groups || {}).length;
      const eCount = Object.keys(store.escrows || {}).length;
      const sCount = Array.isArray(store.salesLog) ? store.salesLog.length : 0;
      const pCount = Object.keys(store.userProfiles || {}).length;
      const bCount = Object.keys(store.blacklist || {}).length;

      return [
        `✅ BASE DE DATOS Y LOGS RESTAURADOS CORRECTAMENTE`,
        `• Grupos y configuraciones: ${gCount}`,
        `• Compras/escrows: ${eCount}`,
        `• Ventas registradas: ${sCount}`,
        `• Perfiles de usuarios: ${pCount}`,
        `• Lista negra: ${bCount}`,
        `• Archivos de entradas/capturas: ${restoredFiles}`
      ].join("\n");
    },

    async confirmEscrow(query) {
      if (botStatus !== "ready") {
        return "⚠️ WhatsApp no está conectado ahora mismo. Vincula el QR primero para entregar el PDF al comprador.";
      }
      const openEscrows = Object.values(store.escrows || {})
        .filter((e) =>
          [
            ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
            ESCROW_STATUS.WAITING_PROOF,
            ESCROW_STATUS.TICKET_RECEIVED
          ].includes(e.status)
        )
        .sort((a, b) => b.createdAt - a.createdAt);

      let targetEscrow = getEscrowById(store, query);
      if (!targetEscrow || !openEscrows.includes(targetEscrow)) {
        const qDigits = cleanPhone(query);
        const qLower = query.replace(/^@/, "").toLowerCase();
        targetEscrow = openEscrows.find((e) => {
          if (qDigits && qDigits.length >= 5 && e.buyer.phone) {
            if (e.buyer.phone === qDigits || e.buyer.phone.endsWith(qDigits) || qDigits.endsWith(e.buyer.phone)) {
              return true;
            }
          }
          if (qLower && e.buyer.name && e.buyer.name.toLowerCase().includes(qLower)) return true;
          return false;
        });
      }

      if (!targetEscrow) {
        return `❌ No encuentro ninguna compra pendiente para "${query}". Usa /list para verlas.`;
      }

      targetEscrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
      const ok = await confirmEscrowPayment(targetEscrow, "");
      if (!ok) {
        return `❌ No se pudo confirmar ${targetEscrow.id} (comprueba que el PDF exista y que WhatsApp esté conectado).`;
      }
      const pricing = targetEscrow.pricing || { basePriceEur: 0, feeEur: 0, totalEur: 0 };
      const payoutNote = pricing.basePriceEur > 0
        ? `\n📤 Recuerda enviar ${pricing.basePriceEur.toFixed(2)} € a ${formatParty(targetEscrow.seller)} (tu 10%: ${pricing.feeEur.toFixed(2)} €).`
        : "";
      return `✅ ${targetEscrow.id} confirmada y PDF entregado al comprador por WhatsApp.${payoutNote}`;
    },

    async rejectEscrow(code) {
      const targetEscrow = getEscrowById(store, code);
      if (!targetEscrow) {
        return `❌ No existe ninguna compra con código "${code}".`;
      }
      if (targetEscrow.status !== ESCROW_STATUS.WAITING_ADMIN_CONFIRM) {
        return `❗ La compra ${targetEscrow.id} no está esperando confirmación (estado: ${targetEscrow.status}).`;
      }
      await rejectEscrowPayment(targetEscrow, "");
      return `❌ ${targetEscrow.id} rechazada. Se avisó al comprador por WhatsApp.`;
    },

    async cancelEscrow(code) {
      const targetEscrow = getEscrowById(store, code);
      if (!targetEscrow) {
        return `❌ No existe ninguna compra con código "${code}".`;
      }
      if ([ESCROW_STATUS.COMPLETED, ESCROW_STATUS.CANCELLED].includes(targetEscrow.status)) {
        return `ℹ️ La compra ${targetEscrow.id} ya estaba finalizada (${targetEscrow.status}).`;
      }
      const adminIdentity = { key: ESCROW_ADMIN_PHONE, phone: ESCROW_ADMIN_PHONE, name: "Admin (Telegram)" };
      await cancelEscrowByParty(targetEscrow, adminIdentity, "");
      return `❌ Compra ${targetEscrow.id} cancelada correctamente.`;
    },

    async getEscrowReport(code) {
      const escrow = getEscrowById(store, code);
      if (!escrow) return null;
      const statusLabels = {
        WAITING_TICKET: "⏳ Esperando PDF del vendedor",
        TICKET_RECEIVED: "🎟️ PDF recibido — Esperando Bizum",
        WAITING_PROOF: "📸 Esperando captura de Bizum",
        WAITING_ADMIN_CONFIRM: "🔍 Pendiente de confirmar Bizum",
        COMPLETED: "✅ Completada",
        CANCELLED: "❌ Cancelada"
      };
      const qty = escrow.quantity || 1;
      const pricing = escrow.pricing || { basePriceEur: 0, feeEur: 0, totalEur: 0 };
      const tickets = loadTicketBuffers(escrow);
      const proof = loadProofBuffer(escrow);
      const eventBlock = formatEventDetailsBlock(escrow.eventInfo || (escrow.pdfCheck && escrow.pdfCheck.eventInfo));
      const lines = [
        `📋 RESUMEN DE COMPRA ${escrow.id}`,
        `📌 Estado: ${statusLabels[escrow.status] || escrow.status}`,
        eventBlock ? eventBlock.replace(/\*/g, "") : null,
        `🛒 Comprador: ${formatParty(escrow.buyer)}`,
        `🎟️ Vendedor: ${formatParty(escrow.seller)}`,
        `🎫 Entradas: ${qty} (${tickets.length} PDF guardado/s)`,
        pricing.totalEur > 0
          ? `💶 Importe: ${pricing.totalEur.toFixed(2)} € (Vendedor: ${pricing.basePriceEur.toFixed(2)} € · Tu 10%: ${pricing.feeEur.toFixed(2)} €)`
          : null,
        escrow.pdfCheck ? formatPdfCheckShort(escrow.pdfCheck).replace(/\*/g, "") : null,
        `📅 Creada: ${formatDate(escrow.createdAt)}`,
        escrow.completedAt ? `✅ Completada: ${formatDate(escrow.completedAt)}` : null,
        escrow.cancelledAt ? `❌ Cancelada: ${formatDate(escrow.cancelledAt)}` : null,
        `📸 Captura Bizum: ${proof ? "Adjunta abajo" : "No enviada"}`
      ].filter(Boolean);
      return {
        escrowId: escrow.id,
        summaryText: lines.join("\n"),
        tickets,
        proof
      };
    },

    lookupUserIg(query) {
      const found = findUserProfile(store, query, null);
      if (!found) {
        return `❌ No tengo datos guardados de "${query}".`;
      }
      return formatUserIgCard(found, store).replace(/\*/g, "");
    },

    getSuspiciousReport() {
      const groups = Object.entries(store.groups || {});
      if (groups.length === 0) {
        return "ℹ️ No hay grupos registrados todavía.";
      }
      const blocks = groups.map(([gId, g]) =>
        buildSuspiciousText(gId, g.name || gId).replace(/\*/g, "")
      );
      return blocks.join("\n\n");
    },

    async verifyGreeting(arg) {
      const lower = String(arg || "").trim().toLowerCase();
      if (lower === "todos" || lower === "@todos" || lower === "all") {
        let total = 0;
        for (const [groupId, group] of Object.entries(store.groups || {})) {
          const unlocked = unlockAllPendingGreetings(store, groupId);
          total += unlocked.length;
          if (sock && botStatus === "ready") {
            for (const item of unlocked) {
              if (item.welcomeMsg && item.welcomeMsg.key) {
                try {
                  const mentionJid = item.welcomeMsg.mentionJid || (item.phone ? phoneToJid(item.phone) : item.lid);
                  await sock.sendMessage(groupId, {
                    text: `✅ ¡Bienvenido/a @${jidUser(mentionJid)}!`,
                    mentions: mentionJid ? [mentionJid] : [],
                    edit: item.welcomeMsg.key
                  });
                } catch (_) {}
              }
            }
          }
        }
        saveStore(store);
        return total > 0
          ? `✅ Verificados ${total} miembro(s) pendientes en todos los grupos.`
          : "ℹ️ No había ningún miembro pendiente de verificar.";
      }

      const match = findMemberIdentityInStoreByPhone(arg);
      if (!match) return "❗ Indica un teléfono válido o usa /verify todos.";
      const unlockedList = unlockMemberGreeting(store, match.identity);
      saveStore(store);
      if (sock && botStatus === "ready") {
        for (const item of unlockedList) {
          if (item.welcomeMsg && item.welcomeMsg.key) {
            try {
              const mentionJid = item.welcomeMsg.mentionJid || match.identity.rawId;
              await sock.sendMessage(item.groupId, {
                text: `✅ ¡Bienvenido/a @${jidUser(mentionJid)}!`,
                mentions: mentionJid ? [mentionJid] : [],
                edit: item.welcomeMsg.key
              });
            } catch (_) {}
          }
        }
      }
      return unlockedList.length > 0
        ? `✅ Usuario +${match.identity.phone} verificado en ${unlockedList.length} grupo(s).`
        : `ℹ️ No había saludo pendiente para +${match.identity.phone}.`;
    },

    setVerifiedSeller(arg) {
      const tokens = String(arg || "").trim().split(/\s+/).filter(Boolean);
      const removeMode = tokens[0] && tokens[0].toLowerCase() === "quitar";
      const targetPhone = removeMode ? tokens[1] : tokens[0];
      const match = findMemberIdentityInStoreByPhone(targetPhone);
      if (!match) return "❗ Uso: /fiable <teléfono> o /fiable quitar <teléfono>";

      const groupEntries = Object.entries(store.groups || {});
      if (groupEntries.length === 0) return "ℹ️ No hay grupos registrados.";

      for (const [gId, g] of groupEntries) {
        setMemberVerified(store, gId, g.name || gId, match.identity, !removeMode, ESCROW_ADMIN_PHONE, Date.now());
      }
      saveStore(store);
      return removeMode
        ? `ℹ️ Verificación de fiable quitada a +${match.identity.phone}.`
        : `✅ +${match.identity.phone} marcado como vendedor fiable.`;
    },

    clearUserReports(arg) {
      const match = findMemberIdentityInStoreByPhone(arg);
      if (!match) return "❗ Indica un número de teléfono válido.";
      let totalCleared = 0;
      for (const gId of Object.keys(store.groups || {})) {
        totalCleared += clearReports(store, gId, match.identity.key, match.identity.lid);
      }
      saveStore(store);
      return `🧹 Borrados ${totalCleared} reporte(s) de +${match.identity.phone}.`;
    },

    async banPhone(arg) {
      const tokens = String(arg || "").trim().split(/\s+/).filter(Boolean);
      const phoneArg = tokens[0] || "";
      const reason = tokens.slice(1).join(" ").trim() || "Baneado por administrador desde Telegram";
      const match = findMemberIdentityInStoreByPhone(phoneArg);
      if (!match) return "❗ Indica un número de teléfono válido. Ej: /ban 612345678 estafa";

      addToBlacklist(store, match.identity, reason, Date.now());
      saveStore(store);

      let kickedGroups = 0;
      if (sock && botStatus === "ready") {
        for (const gId of Object.keys(store.groups || {})) {
          try {
            const meta = await sock.groupMetadata(gId);
            const targetJids = [];
            for (const p of meta.participants || []) {
              const pId = participantToIdentity(p);
              if (matchesUser(match.identity, pId)) {
                targetJids.push(p.id);
              }
            }
            if (targetJids.length > 0) {
              await sock.groupParticipantsUpdate(gId, targetJids, "remove");
              kickedGroups++;
            }
          } catch (_) {}
        }
      }

      return kickedGroups > 0
        ? `🔨 +${match.identity.phone} añadido a la lista negra y expulsado de ${kickedGroups} grupo(s).\nMotivo: ${reason}`
        : `🔨 +${match.identity.phone} añadido a la lista negra (se auto-expulsará si entra a algún grupo).\nMotivo: ${reason}`;
    },

    unbanPhone(arg) {
      const clean = cleanPhone(arg);
      if (!clean) return "❗ Indica el número a quitar de la lista negra.";
      if (!store.blacklist || typeof store.blacklist !== "object") {
        return "ℹ️ La lista negra está vacía.";
      }
      let removed = 0;
      for (const [k, entry] of Object.entries(store.blacklist)) {
        if (!entry) continue;
        const ePhone = cleanPhone(entry.phone || k);
        if (
          ePhone === clean ||
          (clean.length >= 9 && ePhone.length >= 9 && (ePhone.endsWith(clean) || clean.endsWith(ePhone)))
        ) {
          delete store.blacklist[k];
          removed++;
        }
      }
      if (removed === 0) {
        return `❌ No encontré el número +${clean} en la lista negra.`;
      }
      saveStore(store);
      return `✅ Eliminado +${clean} de la lista negra.`;
    },

    listBlacklist() {
      const entries = Object.values(store.blacklist || {}).filter(Boolean);
      if (entries.length === 0) {
        return "✅ La lista negra está vacía.";
      }
      const lines = [`🚫 LISTA NEGRA (${entries.length})`];
      for (const e of entries) {
        const who = e.phone ? `+${e.phone}` : e.key;
        const namePart = e.name ? ` (${e.name})` : "";
        lines.push(`• ${who}${namePart} — ${e.reason || "Sin motivo"}`);
      }
      return lines.join("\n");
    },

    listGroups() {
      const entries = Object.entries(store.groups || {});
      if (entries.length === 0) {
        return "ℹ️ No hay grupos registrados aún.";
      }
      const lines = [`👥 GRUPOS REGISTRADOS (${entries.length})`];
      for (const [gId, g] of entries) {
        const memberCount = g && g.members ? Object.keys(g.members).length : 0;
        const pendingGreeting = g && g.members
          ? Object.values(g.members).filter((m) => m && m.verifiedGreeting === false).length
          : 0;
        lines.push(`• ${g.name || gId} — ${memberCount} miembros${pendingGreeting > 0 ? ` (${pendingGreeting} sin saludo)` : ""}`);
      }
      return lines.join("\n");
    }
  }
});

// 1) Auto-cancel abandoned escrows (reminder at 20 min, auto-cancel at 60 min)
const ESCROW_REMINDER_MS = 20 * 60 * 1000;
const ESCROW_EXPIRE_MS = 60 * 60 * 1000;
setInterval(async () => {
  if (!sock || botStatus !== "ready") return;
  const now = Date.now();
  let changed = false;

  for (const escrow of Object.values(store.escrows || {})) {
    if (!escrow) continue;
    if (![ESCROW_STATUS.WAITING_TICKET, ESCROW_STATUS.TICKET_RECEIVED, ESCROW_STATUS.WAITING_PROOF].includes(escrow.status)) {
      continue;
    }
    const baseTs = escrow.updatedAt || escrow.createdAt || now;
    const elapsed = now - baseTs;

    if (elapsed >= ESCROW_EXPIRE_MS) {
      escrow.status = ESCROW_STATUS.CANCELLED;
      escrow.cancelledAt = now;
      escrow.cancelReason = "timeout";
      escrow.buyerPollMsgId = null;
      escrow.adminPollMsgId = null;
      changed = true;

      const msg = `⌛ *Compra ${escrow.id} cancelada automáticamente* por inactividad (60 min sin completarse).`;
      sendPrivateText(escrow.buyer, msg).catch(() => {});
      sendPrivateText(escrow.seller, msg).catch(() => {});
      console.log(`[ESCROW TIMEOUT] ${escrow.id} cancelada automáticamente por inactividad.`);
    } else if (elapsed >= ESCROW_REMINDER_MS && !escrow.reminderSent) {
      escrow.reminderSent = true;
      changed = true;
      if (escrow.status === ESCROW_STATUS.WAITING_TICKET) {
        sendPrivateText(
          escrow.seller,
          `⏳ *Recordatorio (${escrow.id}):* todavía falta que adjuntes el *PDF original* de la entrada. Si no se envía en 40 min, la compra se cancelará automáticamente.`
        ).catch(() => {});
      } else {
        sendPrivateText(
          escrow.buyer,
          `⏳ *Recordatorio (${escrow.id}):* tu entrada verificada sigue reservada. Completa el pago en los próximos 40 min o se cancelará automáticamente.`
        ).catch(() => {});
      }
    }
  }

  if (changed) saveStore(store);
}, 2 * 60 * 1000);

// 2) Group subscription license watcher (3-day warning + auto-disable on expiry)
const LICENSE_WARN_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
setInterval(async () => {
  const now = Date.now();
  let changed = false;

  for (const entry of getOrderedGroupEntries()) {
    const { index, config, brandName } = entry;
    if (!config || !config.licenseExpiresAt) continue;

    const remaining = config.licenseExpiresAt - now;
    if (remaining <= 0 && config.enabled) {
      config.enabled = false;
      changed = true;
      const alertText = `🔴 *LICENCIA CADUCADA — #${index} ${brandName}*\nEl bot ha sido desactivado automáticamente en este grupo.\nRenueva con: \`!panel licencia ${index} 30\``;
      if (telegramBridge) telegramBridge.sendMessage("", escapeHtmlSafe(alertText.replace(/\*/g, ""))).catch(() => {});
      if (sock && botStatus === "ready" && ESCROW_ADMIN_PHONE) sendPrivateText(ESCROW_ADMIN_PHONE, alertText).catch(() => {});
    } else if (remaining > 0 && remaining <= LICENSE_WARN_WINDOW_MS && !config.licenseWarnedAt) {
      config.licenseWarnedAt = now;
      changed = true;
      const daysLeft = Math.max(1, Math.ceil(remaining / (24 * 60 * 60 * 1000)));
      const warnText = `⏳ *LICENCIA POR CADUCAR — #${index} ${brandName}*\nQuedan *${daysLeft} día(s)* (vence el ${formatDate(config.licenseExpiresAt)}).\nRenueva con: \`!panel licencia ${index} 30\``;
      if (telegramBridge) telegramBridge.sendMessage("", escapeHtmlSafe(warnText.replace(/\*/g, ""))).catch(() => {});
      if (sock && botStatus === "ready" && ESCROW_ADMIN_PHONE) sendPrivateText(ESCROW_ADMIN_PHONE, warnText).catch(() => {});
    }
  }

  if (changed) saveStore(store, { immediate: true });
}, 30 * 60 * 1000);

// 3) Daily automatic backup (.json) sent to Telegram (@nebyzzz) once per day
setInterval(async () => {
  if (!telegramBridge || !telegramBridge.isConfigured() || !telegramBridge.getAdminChatId()) return;
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (store.lastAutoBackupDate === todayKey) return;
  if (now.getHours() < 4) return; // Send after 04:00 local/server time

  try {
    const ticketsDir = path.join(DATA_DIR, "escrow_tickets");
    const escrowTickets = {};
    let totalTicketBytes = 0;
    const MAX_TICKET_BYTES = 28 * 1024 * 1024;
    if (fs.existsSync(ticketsDir)) {
      for (const fname of fs.readdirSync(ticketsDir)) {
        const fullPath = path.join(ticketsDir, fname);
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || totalTicketBytes + stat.size > MAX_TICKET_BYTES) continue;
        escrowTickets[fname] = fs.readFileSync(fullPath).toString("base64");
        totalTicketBytes += stat.size;
      }
    }
    const payload = { version: 1, exportedAt: now.toISOString(), botName: BOT_NAME, store, escrowTickets };
    const buffer = Buffer.from(JSON.stringify(payload), "utf8");
    const filename = `auto-backup-${todayKey}.json`;
    await telegramBridge.sendDocumentBuffer(
      "",
      buffer,
      filename,
      "application/json",
      `💾 <b>Backup automático diario (${todayKey})</b>\n<i>Usa <code>/db</code> y reenvíame este archivo si necesitas restaurar el bot.</i>`
    );
    store.lastAutoBackupDate = todayKey;
    saveStore(store, { immediate: true });
    console.log(`[BACKUP] Backup automático diario enviado a Telegram (${filename}).`);
  } catch (err) {
    console.error("[BACKUP] Error en backup automático diario:", err.message || err);
  }
}, 15 * 60 * 1000);

// 4) Automatic weekly sales report sent to Telegram every Sunday evening
setInterval(async () => {
  if (!telegramBridge || !telegramBridge.isConfigured() || !telegramBridge.getAdminChatId()) return;
  const now = new Date();
  if (now.getDay() !== 0 || now.getHours() < 20) return; // Sunday >= 20:00
  const weekKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (store.lastWeeklyReportDate === weekKey) return;

  try {
    const report = buildWeeklyReportText();
    await telegramBridge.sendMessage("", escapeHtmlSafe(report));
    store.lastWeeklyReportDate = weekKey;
    saveStore(store, { immediate: true });
  } catch (err) {
    console.error("[REPORT] Error enviando informe semanal:", err.message || err);
  }
}, 30 * 60 * 1000);

// 5) Keep-alive self-ping every 4 minutes so Render never sleeps/wipes the active WhatsApp session
setInterval(() => {
  const base = getPublicBaseUrl();
  if (!base || base.includes("localhost")) return;
  fetch(`${base}/health`).catch(() => {});
}, 4 * 60 * 1000);

// Flush debounced store writes cleanly on shutdown (Render redeploy/restart)
process.on("SIGINT", () => {
  flushStore();
  process.exit(0);
});
process.on("SIGTERM", () => {
  flushStore();
  process.exit(0);
});

telegramBridge.start().catch((err) => {
  console.error("Error iniciando Telegram:", err.message || err);
});

startBot().catch((err) => {
  console.error("Error fatal iniciando el bot:", err);
  process.exit(1);
});
