require("dotenv").config();

const fs = require("fs");
const http = require("http");
const path = require("path");
const { Client, LocalAuth, MessageMedia, Poll } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");
const QRCode = require("qrcode");
const {
  loadStore,
  saveStore,
  ensureGroup,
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
  setMemberVerified,
  recordInvite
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
  getActiveEscrowsForUser,
  getPendingAdminConfirmEscrows,
  getEscrowByAdminPollId,
  getEscrowByBuyerPollId,
  saveTicketMedia,
  loadTicketMedia,
  formatParty,
  formatEscrowStatusText
} = require("./escrow");
const {
  analyzeTicketPdf,
  formatPdfCheckShort
} = require("./pdfcheck");

const GROUP_NAME_FILTER = (process.env.GROUP_NAME || "").trim().toLowerCase();
const COOLDOWN_MS = Number(process.env.COOLDOWN_SECONDS || 3) * 1000;
const DEFAULT_COUNTRY_CODE = cleanPhone(process.env.DEFAULT_COUNTRY_CODE || "34");
const AUTO_ANTI_SCAM = (process.env.AUTO_ANTI_SCAM || "true").toLowerCase() !== "false";
const AUTO_WARN_COOLDOWN_MS = 10 * 60 * 1000;
const ESCROW_ADMIN_PHONE = cleanPhone(process.env.ESCROW_ADMIN_PHONE || "34694311723");
const BOT_NAME = (process.env.BOT_NAME || "Masa Universitaria Bot").trim();
const BOT_LOGO_PATH = path.join(__dirname, "logo.png");
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const PORT = Number(process.env.PORT || 3000);

const store = ensureEscrowStore(loadStore());
const lastReplyByUser = new Map();
const lastAutoWarnByUser = new Map();
const banPolls = new Map(); // pollMsgId -> { groupId, groupName, target }
const FAKE_TICKET_BAN_THRESHOLD = 7; // Alert admin when attempts > 7 (8+)

let botStatus = "starting";
let loadingInfo = "";
let latestQrDataUrl = "";

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const client = new Client({
  authStrategy: new LocalAuth({
    clientId: "bot-grupo",
    dataPath: path.join(DATA_DIR, ".wwebjs_auth")
  }),
  puppeteer: {
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-software-rasterizer",
      "--disable-extensions",
      "--mute-audio",
      "--no-first-run",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding"
    ]
  }
});

// Lightweight HTTP server for Render health checks (/health) and easy browser QR scan (/qr)
const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, status: botStatus, loading: loadingInfo, bot: BOT_NAME }));
    return;
  }

  if (urlPath === "/" || urlPath === "/qr") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    const refreshMeta = botStatus === "ready" ? "" : '<meta http-equiv="refresh" content="5">';
    let bodyHtml = `<p>Iniciando WhatsApp Web... ${loadingInfo}</p>`;

    if (botStatus === "ready") {
      bodyHtml = '<p style="color:#4ade80;font-size:1.2rem;">✅ Bot conectado y activo.</p>';
    } else if (botStatus === "authenticated" || botStatus === "loading") {
      bodyHtml = `<p style="color:#60a5fa;">🔄 Conectando... ${loadingInfo || "espera un momento"}</p>`;
    } else if (latestQrDataUrl) {
      bodyHtml = `<p>Escanea este QR en WhatsApp &gt; Dispositivos vinculados:</p><img src="${latestQrDataUrl}" alt="QR WhatsApp" style="background:#fff;padding:12px;border-radius:12px;max-width:300px;" />`;
    }

    res.end(
      `<!doctype html><html lang="es"><head><meta charset="utf-8">${refreshMeta}<title>${BOT_NAME}</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:20px;}</style></head><body><h1>${BOT_NAME}</h1>${bodyHtml}</body></html>`
    );
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor HTTP activo en puerto ${PORT} (salud: /health, QR web: /qr)`);
});

function isAllowedGroup(chat) {
  if (!chat || !chat.isGroup) return false;
  if (GROUP_NAME_FILTER && (chat.name || "").trim().toLowerCase() !== GROUP_NAME_FILTER) {
    return false;
  }
  return true;
}

function extractRawUser(serializedId) {
  if (!serializedId) return "";
  return String(serializedId).split("@")[0];
}

function formatDisplayName(identity) {
  const displayPhone = identity.phone ? `+${identity.phone}` : identity.key;
  return identity.name ? `${identity.name} (${displayPhone})` : displayPhone;
}

function isEscrowAdmin(identity) {
  if (!ESCROW_ADMIN_PHONE || !identity || !identity.phone) return false;
  const phone = cleanPhone(identity.phone);
  if (!phone) return false;
  return (
    phone === ESCROW_ADMIN_PHONE ||
    (phone.length >= 9 && (phone.endsWith(ESCROW_ADMIN_PHONE) || ESCROW_ADMIN_PHONE.endsWith(phone)))
  );
}

async function getPrivateChatId(partyOrPhone) {
  const phone = typeof partyOrPhone === "string"
    ? cleanPhone(partyOrPhone)
    : cleanPhone(partyOrPhone && partyOrPhone.phone);

  if (phone) {
    try {
      const numberId = await client.getNumberId(phone);
      if (numberId && numberId._serialized) {
        return numberId._serialized;
      }
    } catch (_) {}
    return `${phone}@c.us`;
  }

  if (typeof partyOrPhone === "object" && partyOrPhone && partyOrPhone.rawId) {
    return partyOrPhone.rawId;
  }
  return "";
}

async function replyPrivately(message, sender, text) {
  const userChatId = await getPrivateChatId(sender);
  if (userChatId) {
    try {
      await client.sendMessage(userChatId, text);
      try {
        await message.react("📩");
      } catch (_) {}
      return userChatId;
    } catch (error) {
      console.error("No se pudo responder por privado:", error.message || error);
    }
  }
  await message.reply(text);
  return "";
}

async function configureBotProfile() {
  if (BOT_NAME) {
    try {
      const ok = await client.setDisplayName(BOT_NAME);
      if (ok) console.log(`Nombre del bot: ${BOT_NAME}`);
    } catch (error) {
      console.error("Error cambiando nombre:", error.message || error);
    }
  }

  if (fs.existsSync(BOT_LOGO_PATH)) {
    try {
      const media = MessageMedia.fromFilePath(BOT_LOGO_PATH);
      const ok = await client.setProfilePicture(media);
      console.log(ok ? "Logo del bot actualizado desde logo.png." : "No se pudo cambiar la foto del bot.");
    } catch (error) {
      console.error("Error cambiando foto del bot:", error.message || error);
    }
  }
}

async function resolveUserIdentity(serializedId) {
  const idStr = typeof serializedId === "object" && serializedId !== null
    ? serializedId._serialized || ""
    : String(serializedId || "");

  if (!idStr) {
    return { key: "", phone: "", lid: "", name: "", rawId: "" };
  }

  let phone = "";
  let lid = idStr.endsWith("@lid") ? idStr : "";
  let name = "";

  if (idStr.endsWith("@c.us")) {
    phone = cleanPhone(extractRawUser(idStr));
  }

  if (typeof client.getContactLidAndPhone === "function") {
    try {
      const results = await client.getContactLidAndPhone([idStr]);
      if (Array.isArray(results) && results[0]) {
        if (results[0].pn) {
          const pnDigits = cleanPhone(extractRawUser(results[0].pn));
          if (pnDigits) phone = pnDigits;
        }
        if (results[0].lid) {
          lid = results[0].lid;
        }
      }
    } catch (_) {}
  }

  try {
    const contact = await client.getContactById(idStr);
    if (contact) {
      if (!phone && contact.number) {
        const contactDigits = cleanPhone(contact.number);
        if (contactDigits) phone = contactDigits;
      }
      name = contact.pushname || contact.name || contact.shortName || "";
    }
  } catch (_) {}

  const key = phone || lid || idStr;
  return { key, phone, lid, name, rawId: idStr };
}

async function fetchContactProfileInfo(rawId, phoneFallback = "") {
  const info = { hasProfilePic: null, about: null, isBusiness: false };
  const targetId = rawId || (phoneFallback ? `${phoneFallback}@c.us` : "");
  if (!targetId) return info;

  try {
    const contact = await client.getContactById(targetId);
    if (contact) {
      info.isBusiness = Boolean(contact.isBusiness || contact.isEnterprise);
      try {
        const picUrl = await contact.getProfilePicUrl();
        info.hasProfilePic = Boolean(picUrl);
      } catch (_) {
        info.hasProfilePic = false;
      }
      try {
        const about = await contact.getAbout();
        info.about = typeof about === "string" ? about : "";
      } catch (_) {
        info.about = "";
      }
    }
  } catch (_) {}

  return info;
}

async function isSenderGroupAdmin(chat, senderRawId, senderIdentity) {
  const participants = Array.isArray(chat.participants) ? chat.participants : [];
  for (const participant of participants) {
    if (!participant.isAdmin && !participant.isSuperAdmin) continue;
    const pId = participant.id ? participant.id._serialized : "";
    if (!pId) continue;
    if (pId === senderRawId) return true;
    const pIdentity = await resolveUserIdentity(pId);
    if (
      (senderIdentity.key && pIdentity.key === senderIdentity.key) ||
      (senderIdentity.phone && pIdentity.phone === senderIdentity.phone) ||
      (senderIdentity.lid && pIdentity.lid === senderIdentity.lid)
    ) {
      return true;
    }
  }
  return false;
}

async function syncGroupParticipants(chat) {
  if (!isAllowedGroup(chat)) return;

  const groupId = chat.id._serialized;
  const groupName = chat.name || "";
  const participants = Array.isArray(chat.participants) ? chat.participants : [];
  const now = Date.now();

  ensureGroup(store, groupId, groupName);
  const activeKeys = new Set();

  for (const participant of participants) {
    const rawId = participant && participant.id ? participant.id._serialized : "";
    if (!rawId) continue;

    const identity = await resolveUserIdentity(rawId);
    if (!identity.key) continue;

    upsertMember(store, groupId, groupName, identity, {
      timestamp: now,
      exactJoin: false,
      joinType: "sync"
    });
    activeKeys.add(identity.key);
  }

  const group = store.groups[groupId];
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
    const chats = await client.getChats();
    let count = 0;
    for (const chat of chats) {
      if (isAllowedGroup(chat)) {
        await syncGroupParticipants(chat);
        count += 1;
      }
    }
    console.log(`Sincronizados ${count} grupo(s).`);
  } catch (error) {
    console.error("Error sincronizando grupos:", error.message || error);
  }
}

async function findParticipantByQuery(chat, rawQuery, mentionedIds = []) {
  const groupId = chat.id._serialized;
  const participants = Array.isArray(chat.participants) ? chat.participants : [];

  const resolvedParticipants = [];
  for (const participant of participants) {
    const rawId = participant && participant.id ? participant.id._serialized : "";
    if (!rawId) continue;
    const identity = await resolveUserIdentity(rawId);
    if (identity.key) {
      upsertMember(store, groupId, chat.name || "", identity, {
        timestamp: Date.now(),
        exactJoin: false
      });
      resolvedParticipants.push(identity);
    }
  }
  saveStore(store);

  if (mentionedIds.length > 0) {
    const mentionedIdentity = await resolveUserIdentity(mentionedIds[0]);
    const match = resolvedParticipants.find(
      (p) =>
        p.key === mentionedIdentity.key ||
        (mentionedIdentity.phone && p.phone === mentionedIdentity.phone) ||
        (mentionedIdentity.lid && p.lid === mentionedIdentity.lid) ||
        p.rawId === mentionedIds[0]
    );
    if (match) return { status: "found", participant: match };
    return { status: "not_found" };
  }

  const queryDigits = cleanPhone(rawQuery);
  if (!queryDigits || queryDigits.length < 5) {
    return { status: "invalid" };
  }

  let matches = resolvedParticipants.filter((p) => p.phone === queryDigits);

  if (matches.length === 0 && DEFAULT_COUNTRY_CODE && !queryDigits.startsWith(DEFAULT_COUNTRY_CODE)) {
    const withCountry = `${DEFAULT_COUNTRY_CODE}${queryDigits}`;
    matches = resolvedParticipants.filter((p) => p.phone === withCountry);
  }

  if (matches.length === 0) {
    matches = resolvedParticipants.filter(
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
  const adminChatId = await getPrivateChatId(ESCROW_ADMIN_PHONE);
  if (!adminChatId) return;

  try {
    await client.sendMessage(
      adminChatId,
      `🚨 *ALERTA DE EXPULSIÓN — ${groupName}*\n👤 *${formatParty(target)}*\n📌 ${reasonText}`
    );
    const pollMsg = await client.sendMessage(
      adminChatId,
      new Poll(`¿Expulsar y banear a ${formatParty(target)}?`, [
        "🔨 Expulsar del grupo y banear",
        "ℹ️ Ignorar"
      ])
    );
    if (pollMsg && pollMsg.id && pollMsg.id._serialized) {
      banPolls.set(pollMsg.id._serialized, { groupId, groupName, target });
    }
  } catch (err) {
    console.error("Error enviando alerta de expulsión:", err.message || err);
  }
}

async function kickAndBlacklistUser({ groupId, target, reason, adminChatId }) {
  addToBlacklist(store, target, reason, Date.now());
  saveStore(store);

  let kicked = false;
  try {
    const chat = await client.getChatById(groupId);
    if (chat && chat.isGroup && Array.isArray(chat.participants)) {
      const targetIds = [];
      for (const p of chat.participants) {
        const pid = p && p.id ? p.id._serialized : "";
        if (!pid) continue;
        const pIdObj = await resolveUserIdentity(pid);
        if (matchesUser(target, pIdObj)) {
          targetIds.push(pid);
        }
      }
      if (targetIds.length > 0) {
        await chat.removeParticipants(targetIds);
        kicked = true;
      }
    }
  } catch (err) {
    console.error("Error expulsando del grupo:", err.message || err);
  }

  if (adminChatId) {
    await client.sendMessage(
      adminChatId,
      kicked
        ? `🔨 *${formatParty(target)}* expulsado del grupo y añadido a la lista negra.`
        : `⚠️ *${formatParty(target)}* añadido a la lista negra, pero no pude expulsarlo (asegúrate de que el bot sea admin del grupo).`
    );
  }
}

async function requestAdminConfirmation(escrow, buyerChatId, proofMedia = null) {
  const adminChatId = await getPrivateChatId(ESCROW_ADMIN_PHONE);
  if (!adminChatId) {
    if (buyerChatId) {
      await client.sendMessage(buyerChatId, "❌ No pude contactar con el administrador.");
    }
    return false;
  }

  const summaryLines = [
    `💳 *CONFIRMAR PAGO — ${escrow.id}*`,
    `🛒 Comprador: *${formatParty(escrow.buyer)}*`,
    `🎟️ Vendedor: *${formatParty(escrow.seller)}*`
  ];
  if (escrow.pdfCheck) {
    summaryLines.push(formatPdfCheckShort(escrow.pdfCheck));
  }
  const summary = summaryLines.join("\n");

  if (proofMedia && proofMedia.data) {
    await client.sendMessage(adminChatId, proofMedia, { caption: summary });
  } else {
    await client.sendMessage(adminChatId, summary);
  }

  const pollMsg = await client.sendMessage(
    adminChatId,
    new Poll(`¿Confirmar pago ${escrow.id}?`, [
      "✅ SÍ, confirmar y entregar entrada",
      "❌ NO, rechazar pago"
    ])
  );

  escrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
  escrow.buyerPollMsgId = null;
  escrow.adminPollMsgId = pollMsg && pollMsg.id ? pollMsg.id._serialized : null;
  saveStore(store);

  if (buyerChatId) {
    await client.sendMessage(
      buyerChatId,
      `⏳ *${escrow.id}* enviado a confirmación. En cuanto el admin confirme, te mando el PDF aquí.`
    );
  }
  return true;
}

async function cancelEscrowByParty(escrow, actorIdentity, actorChatId) {
  if (!escrow || escrow.status === ESCROW_STATUS.COMPLETED || escrow.status === ESCROW_STATUS.CANCELLED) {
    return false;
  }

  escrow.status = ESCROW_STATUS.CANCELLED;
  escrow.cancelledAt = Date.now();
  escrow.buyerPollMsgId = null;
  escrow.adminPollMsgId = null;
  saveStore(store);

  if (actorChatId) {
    await client.sendMessage(actorChatId, `❌ *${escrow.id}* cancelada.`);
  }

  const otherParty = matchesUser(escrow.buyer, actorIdentity) ? escrow.seller : escrow.buyer;
  const otherChatId = await getPrivateChatId(otherParty);
  if (otherChatId) {
    try {
      await client.sendMessage(
        otherChatId,
        `❌ *${escrow.id}* cancelada por *${formatDisplayName(actorIdentity)}*.`
      );
    } catch (_) {}
  }
  return true;
}

async function confirmEscrowPayment(escrow, adminChatId = "") {
  if (!escrow || escrow.status !== ESCROW_STATUS.WAITING_ADMIN_CONFIRM) return false;

  const ticketMedia = loadTicketMedia(escrow, MessageMedia);
  if (!ticketMedia) {
    if (adminChatId) {
      await client.sendMessage(adminChatId, `❌ Falta el PDF de *${escrow.id}*.`);
    }
    return false;
  }

  escrow.status = ESCROW_STATUS.COMPLETED;
  escrow.completedAt = Date.now();
  escrow.adminPollMsgId = null;
  saveStore(store);

  const buyerChatId = await getPrivateChatId(escrow.buyer);
  const sellerChatId = await getPrivateChatId(escrow.seller);

  if (buyerChatId) {
    try {
      await client.sendMessage(buyerChatId, ticketMedia, {
        caption: `🎟️ *¡Pago confirmado (${escrow.id})!* Aquí tienes tu entrada en PDF.`
      });
    } catch (error) {
      console.error("Error enviando entrada al comprador:", error.message || error);
      if (adminChatId) {
        await client.sendMessage(adminChatId, `⚠️ Confirmado *${escrow.id}*, pero falló el envío al comprador.`);
      }
      return false;
    }
  }

  if (sellerChatId) {
    try {
      await client.sendMessage(
        sellerChatId,
        `✅ *${escrow.id}* completada. Pago confirmado y entrada entregada.`
      );
    } catch (_) {}
  }

  if (adminChatId) {
    await client.sendMessage(adminChatId, `✅ *${escrow.id}* confirmada y entrada entregada.`);
  }
  return true;
}

async function rejectEscrowPayment(escrow, adminChatId = "") {
  if (!escrow || escrow.status !== ESCROW_STATUS.WAITING_ADMIN_CONFIRM) return false;

  escrow.status = ESCROW_STATUS.TICKET_RECEIVED;
  escrow.adminPollMsgId = null;
  saveStore(store);

  const buyerChatId = await getPrivateChatId(escrow.buyer);
  const sellerPhoneText = escrow.seller.phone ? `+${escrow.seller.phone}` : formatParty(escrow.seller);

  if (buyerChatId) {
    try {
      await client.sendMessage(
        buyerChatId,
        `❌ Pago no confirmado (*${escrow.id}*). Revisa el Bizum a *${sellerPhoneText}* y pulsa el botón o escribe *!pagado*.`
      );
      const pollMsg = await client.sendMessage(
        buyerChatId,
        new Poll(`💳 ${escrow.id} — ¿Ya pagaste a ${sellerPhoneText}?`, [
          "💳 Ya he pagado (avisar al admin)",
          "❌ Cancelar compra"
        ])
      );
      escrow.buyerPollMsgId = pollMsg && pollMsg.id ? pollMsg.id._serialized : null;
      saveStore(store);
    } catch (_) {}
  }

  if (adminChatId) {
    await client.sendMessage(adminChatId, `❌ *${escrow.id}* rechazada. Comprador avisado.`);
  }
  return true;
}

async function handlePrivateMessage(message) {
  const senderRawId = message.from;
  const sender = await resolveUserIdentity(senderRawId);
  const body = (message.body || "").trim();
  const tokens = body ? body.split(/\s+/) : [];
  const first = tokens[0] ? tokens[0].toLowerCase() : "";
  const maybeId = tokens[1] ? tokens[1].toUpperCase().replace(/^#/, "") : "";

  // 1) Admin text confirmation fallback
  if (isEscrowAdmin(sender) && body) {
    if (first === "!pendientes" || first === "pendientes") {
      const pending = getPendingAdminConfirmEscrows(store);
      if (pending.length === 0) {
        await message.reply("✅ Sin compras pendientes.");
      } else {
        const list = pending.map((e) => `• *${e.id}*: ${formatParty(e.buyer)} ↔️ ${formatParty(e.seller)}`).join("\n");
        await message.reply(`⏳ *Pendientes:*\n${list}\nResponde \`SI CS-X\` o \`NO CS-X\`.`);
      }
      return;
    }

    const isApprove = ["si", "sí", "confirmar", "!confirmar", "ok"].includes(first);
    const isReject = ["no", "rechazar", "!rechazar"].includes(first);

    if (isApprove || isReject) {
      let targetEscrow = maybeId ? getEscrowById(store, maybeId) : null;
      if (!targetEscrow) {
        const pending = getPendingAdminConfirmEscrows(store);
        if (pending.length === 1) targetEscrow = pending[0];
        else if (pending.length > 1) {
          const list = pending.map((e) => `• *${e.id}*`).join(", ");
          await message.reply(`⚠️ Indica cuál: ${list} (ej: \`SI ${pending[0].id}\`)`);
          return;
        }
      }

      if (!targetEscrow || targetEscrow.status !== ESCROW_STATUS.WAITING_ADMIN_CONFIRM) {
        await message.reply("❗ No hay compra esperando confirmación.");
        return;
      }

      if (isApprove) await confirmEscrowPayment(targetEscrow, senderRawId);
      else await rejectEscrowPayment(targetEscrow, senderRawId);
      return;
    }
  }

  // 2) !estado in private
  if (first === "!estado") {
    const active = getActiveEscrowsForUser(store, sender);
    await message.reply(
      active.length === 0 ? "ℹ️ Sin compras activas." : active.map(formatEscrowStatusText).join("\n\n")
    );
    return;
  }

  // 3) !cancelar in private
  if (first === "!cancelar") {
    let targetEscrow = maybeId ? getEscrowById(store, maybeId) : null;
    if (!targetEscrow) {
      const active = getActiveEscrowsForUser(store, sender);
      if (active.length === 1) targetEscrow = active[0];
      else if (active.length > 1) {
        await message.reply(`⚠️ Indica cuál: \`!cancelar ${active[0].id}\``);
        return;
      }
    }

    if (!targetEscrow) {
      await message.reply("❗ Sin compras activas para cancelar.");
      return;
    }

    const canCancel =
      matchesUser(targetEscrow.buyer, sender) ||
      matchesUser(targetEscrow.seller, sender) ||
      isEscrowAdmin(sender);

    if (!canCancel) {
      await message.reply("🔒 Sin permiso.");
      return;
    }

    await cancelEscrowByParty(targetEscrow, sender, senderRawId);
    return;
  }

  // 4) Buyer !pagado in private (with optional screenshot)
  if (first === "!pagado" || first === "pagado") {
    const buyerPending = getPendingPaymentEscrowsForBuyer(store, sender);
    if (buyerPending.length === 0) {
      await message.reply("ℹ️ No tienes ninguna compra lista para pagar.");
      return;
    }

    const targetEscrow = maybeId
      ? buyerPending.find((e) => e.id === maybeId)
      : buyerPending[0];

    if (!targetEscrow) {
      await message.reply("❗ Código de compra no encontrado.");
      return;
    }

    let proofMedia = null;
    if (message.hasMedia) {
      try {
        proofMedia = await message.downloadMedia();
      } catch (_) {}
    }

    await requestAdminConfirmation(targetEscrow, senderRawId, proofMedia);
    return;
  }

  // 5) Seller uploading ticket in private — MUST BE PDF + FORENSIC CHECK
  const pendingEscrows = getPendingTicketEscrowsForSeller(store, sender);
  if (pendingEscrows.length === 0) return;

  if (!message.hasMedia) {
    await message.reply(`📄 Adjunta la entrada en formato *PDF* (${pendingEscrows[0].id}). No se aceptan fotos ni capturas.`);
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

  const media = await message.downloadMedia();
  if (!media || !media.data) {
    await message.reply("❌ Error descargando el archivo. Envíalo de nuevo.");
    return;
  }

  // Strict PDF validation (MIME + %PDF- magic bytes) + forensic check
  const mimeLower = String(media.mimetype || "").split(";")[0].trim().toLowerCase();
  const pdfBuffer = Buffer.from(media.data, "base64");
  const hasPdfHeader = pdfBuffer.subarray(0, 5).toString("latin1") === "%PDF-";
  const pdfCheck = (mimeLower === "application/pdf" && hasPdfHeader)
    ? analyzeTicketPdf(pdfBuffer)
    : { isValidPdf: false, verdict: "RECHAZADO", emoji: "🔴", riskScore: 100, redFlags: ["Archivo no es PDF"], warnings: [] };

  // Invalid / forged PDF -> reply ONLY "Entrada falsa", log small auto-report, alert admin if > 7 attempts
  if (!pdfCheck.isValidPdf || pdfCheck.verdict === "RECHAZADO") {
    await message.reply("❌ Entrada falsa.");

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

  saveTicketMedia(targetEscrow, media);
  targetEscrow.pdfCheck = pdfCheck;
  targetEscrow.status = ESCROW_STATUS.TICKET_RECEIVED;
  saveStore(store);

  if (pdfCheck.verdict === "SOSPECHOSO") {
    await message.reply(
      `⚠️ PDF guardado (*${targetEscrow.id}*), pero con alertas:\n${formatPdfCheckShort(pdfCheck)}\nSe ha avisado al comprador y al admin.`
    );
  } else {
    await message.reply(
      `✅ *PDF verificado y guardado (${targetEscrow.id})*\n${formatPdfCheckShort(pdfCheck)}\nYa avisé al comprador para que pague.`
    );
  }

  // Notify buyer privately with PDF check status + seller phone + payment button
  const buyerChatId = await getPrivateChatId(targetEscrow.buyer);
  const sellerPhoneDisplay = targetEscrow.seller.phone
    ? `+${targetEscrow.seller.phone}`
    : formatParty(targetEscrow.seller);

  if (buyerChatId) {
    try {
      const headerLine =
        pdfCheck.verdict === "SOSPECHOSO"
          ? `⚠️ *Entrada PDF con alertas (${targetEscrow.id})*`
          : `✅ *Entrada PDF verificada (${targetEscrow.id})*`;

      await client.sendMessage(
        buyerChatId,
        [
          headerLine,
          formatPdfCheckShort(pdfCheck),
          `💳 Haz el Bizum/transferencia a *${sellerPhoneDisplay}* y pulsa el botón:`
        ].join("\n")
      );
      const pollMsg = await client.sendMessage(
        buyerChatId,
        new Poll(`💳 ${targetEscrow.id} — ¿Ya pagaste a ${sellerPhoneDisplay}?`, [
          "💳 Ya he pagado (avisar al admin)",
          "❌ Cancelar compra"
        ])
      );
      targetEscrow.buyerPollMsgId = pollMsg && pollMsg.id ? pollMsg.id._serialized : null;
      saveStore(store);
    } catch (error) {
      console.error("Error avisando al comprador:", error.message || error);
    }
  }
}

client.on("loading_screen", (percent, message) => {
  botStatus = "loading";
  loadingInfo = `${percent}% (${message || "cargando"})`;
  console.log(`Cargando WhatsApp: ${percent}% - ${message}`);
});

client.on("qr", async (qr) => {
  botStatus = "qr";
  loadingInfo = "";
  try {
    latestQrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 320 });
  } catch (_) {}
  console.log("\nEscanea este QR desde WhatsApp > Dispositivos vinculados (o abre /qr en tu navegador):\n");
  qrcode.generate(qr, { small: true });
});

client.on("authenticated", () => {
  botStatus = "authenticated";
  latestQrDataUrl = "";
  console.log("WhatsApp autenticado.");
});

client.on("ready", async () => {
  botStatus = "ready";
  latestQrDataUrl = "";
  console.log(`${BOT_NAME} conectado (sin IA).`);
  console.log(`Admin Compra Segura: +${ESCROW_ADMIN_PHONE}`);
  console.log("Comandos activos: !compra, !sospechosos, !reportar, !fiable, !limpiar");
  await configureBotProfile();
  await syncAllGroups();
});

client.on("auth_failure", (message) => {
  botStatus = "auth_failure";
  console.error("Error de autenticación:", message);
});
client.on("disconnected", (reason) => {
  botStatus = "disconnected";
  console.log("WhatsApp desconectado:", reason);
});

client.on("vote_update", async (vote) => {
  try {
    if (!vote || !Array.isArray(vote.selectedOptions) || vote.selectedOptions.length === 0) return;

    const pollMsgId =
      (vote.parentMsgKey && vote.parentMsgKey._serialized) ||
      (vote.parentMessage && vote.parentMessage.id && vote.parentMessage.id._serialized) ||
      "";
    if (!pollMsgId) return;

    const chosen = vote.selectedOptions[0];

    // A) Admin ban/kick Poll (>7 fake tickets or suspected alt)
    if (banPolls.has(pollMsgId)) {
      const voterIdentity = await resolveUserIdentity(vote.voter);
      if (!isEscrowAdmin(voterIdentity)) return;

      const ctx = banPolls.get(pollMsgId);
      banPolls.delete(pollMsgId);
      const adminChatId = await getPrivateChatId(ESCROW_ADMIN_PHONE);

      if (chosen.localId === 0) {
        await kickAndBlacklistUser({
          groupId: ctx.groupId,
          target: ctx.target,
          reason: "Expulsado por falsificación reiterada de entradas",
          adminChatId
        });
      } else if (chosen.localId === 1 && adminChatId) {
        await client.sendMessage(adminChatId, `ℹ️ Expulsión ignorada para *${formatParty(ctx.target)}*.`);
      }
      return;
    }

    // B) Admin payment confirmation Poll
    const adminEscrow = getEscrowByAdminPollId(store, pollMsgId);
    if (adminEscrow) {
      const voterIdentity = await resolveUserIdentity(vote.voter);
      if (!isEscrowAdmin(voterIdentity)) return;

      const adminChatId = await getPrivateChatId(ESCROW_ADMIN_PHONE);
      if (chosen.localId === 0) await confirmEscrowPayment(adminEscrow, adminChatId);
      else if (chosen.localId === 1) await rejectEscrowPayment(adminEscrow, adminChatId);
      return;
    }

    // B) Buyer "Ya he pagado / Cancelar" Poll
    const buyerEscrow = getEscrowByBuyerPollId(store, pollMsgId);
    if (buyerEscrow) {
      const voterIdentity = await resolveUserIdentity(vote.voter);
      if (!matchesUser(buyerEscrow.buyer, voterIdentity)) return;

      const buyerChatId = await getPrivateChatId(buyerEscrow.buyer);
      if (chosen.localId === 0) {
        await requestAdminConfirmation(buyerEscrow, buyerChatId, null);
      } else if (chosen.localId === 1) {
        await cancelEscrowByParty(buyerEscrow, voterIdentity, buyerChatId);
      }
    }
  } catch (error) {
    console.error("Error procesando botón:", error.message || error);
  }
});

client.on("group_join", async (notification) => {
  try {
    const chat = await notification.getChat();
    if (!isAllowedGroup(chat)) return;

    const groupId = chat.id._serialized;
    const groupName = chat.name || "";
    const eventTs = notification.timestamp ? notification.timestamp * 1000 : Date.now();
    const joinType = notification.type || "add";

    const inviterIdentity = notification.author
      ? await resolveUserIdentity(notification.author)
      : null;

    const recipients = Array.isArray(notification.recipientIds) ? notification.recipientIds : [];

    for (const recipientId of recipients) {
      const memberIdentity = await resolveUserIdentity(recipientId);
      if (!memberIdentity.key) continue;

      // Auto-kick blacklisted users if they try to rejoin
      const bannedEntry = isBlacklisted(store, memberIdentity);
      if (bannedEntry) {
        try {
          await chat.removeParticipants([recipientId]);
          const adminChatId = await getPrivateChatId(ESCROW_ADMIN_PHONE);
          if (adminChatId) {
            await client.sendMessage(
              adminChatId,
              `🔨 *Auto-expulsión:* ${formatDisplayName(memberIdentity)} (en lista negra) intentó volver a entrar a *${groupName}* y fue expulsado.`
            );
          }
        } catch (err) {
          console.error("No se pudo auto-expulsar usuario en lista negra:", err.message || err);
        }
        continue;
      }

      // Check for possible multi-account matching a banned user's name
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
        inviterIdentity &&
        inviterIdentity.key &&
        inviterIdentity.key !== memberIdentity.key;

      const memberRecord = upsertMember(store, groupId, groupName, memberIdentity, {
        timestamp: eventTs,
        exactJoin: true,
        joinType,
        invitedBy: addedByOther ? inviterIdentity.key : ""
      });

      if (addedByOther) {
        recordInvite(store, groupId, groupName, inviterIdentity, memberIdentity.key, eventTs);
      }

      if (AUTO_ANTI_SCAM && memberRecord) {
        const displayName = formatDisplayName(memberIdentity);

        if (memberRecord.reports && memberRecord.reports.length > 0) {
          await chat.sendMessage(
            `🚨 *Alerta:* ${displayName} volvió a entrar y tiene *${memberRecord.reports.length} reporte(s)*.`
          );
        } else {
          const contactInfo = await fetchContactProfileInfo(memberIdentity.rawId, memberIdentity.phone);
          const isForeign =
            DEFAULT_COUNTRY_CODE &&
            memberIdentity.phone &&
            !memberIdentity.phone.startsWith(DEFAULT_COUNTRY_CODE);

          if (isForeign && contactInfo.hasProfilePic === false) {
            await chat.sendMessage(
              `⚠️ *Cuenta sospechosa:* ${displayName} (prefijo extranjero y sin foto).`
            );
          }
        }
      }
    }

    saveStore(store);
  } catch (error) {
    console.error("Error en group_join:", error.message || error);
  }
});

client.on("group_leave", async (notification) => {
  try {
    const chat = await notification.getChat();
    if (!isAllowedGroup(chat)) return;

    const groupId = chat.id._serialized;
    const eventTs = notification.timestamp ? notification.timestamp * 1000 : Date.now();
    const recipients = Array.isArray(notification.recipientIds) ? notification.recipientIds : [];

    for (const recipientId of recipients) {
      const identity = await resolveUserIdentity(recipientId);
      if (identity.key) {
        markMemberLeft(store, groupId, identity.key, eventTs);
      }
    }

    saveStore(store);
  } catch (error) {
    console.error("Error en group_leave:", error.message || error);
  }
});

client.on("message", async (message) => {
  try {
    if (message.fromMe) return;

    const chat = await message.getChat();

    if (!chat.isGroup) {
      await handlePrivateMessage(message);
      return;
    }

    if (!isAllowedGroup(chat)) return;

    const groupId = chat.id._serialized;
    const groupName = chat.name || "Masa Universitaria";
    const body = (message.body || "").trim();
    if (!body) return;

    const senderRawId = message.author || message.from;
    const sender = await resolveUserIdentity(senderRawId);

    const senderRecord = recordMessageActivity(store, groupId, groupName, sender, Date.now());
    saveStore(store);

    // Auto anti-scam alert on suspicious ticket sales
    if (!body.startsWith("!")) {
      if (!AUTO_ANTI_SCAM || !senderRecord || senderRecord.verified) return;

      const msgCheck = detectSuspiciousMessage(body);
      if (!msgCheck.isSelling && !msgCheck.hasScamKeywords && !msgCheck.hasSuspiciousLink) return;

      const warnKey = `${groupId}:${sender.key}`;
      const lastWarn = lastAutoWarnByUser.get(warnKey) || 0;
      if (Date.now() - lastWarn < AUTO_WARN_COOLDOWN_MS) return;

      const contactInfo = await fetchContactProfileInfo(sender.rawId, sender.phone);
      const analysis = analyzeMember({
        memberRecord: senderRecord,
        participant: sender,
        contactInfo,
        defaultCountryCode: DEFAULT_COUNTRY_CODE
      });

      const shouldWarn =
        analysis.level === "CRÍTICO" ||
        analysis.level === "ALTO" ||
        msgCheck.hasScamKeywords ||
        msgCheck.hasSuspiciousLink ||
        (msgCheck.isSelling && analysis.isFreshAccountSuspect);

      if (shouldWarn) {
        lastAutoWarnByUser.set(warnKey, Date.now());
        senderRecord.scamWarnings = (senderRecord.scamWarnings || 0) + 1;
        saveStore(store);

        const reasons = [...msgCheck.matchedReasons, ...analysis.flags].slice(0, 3).join(" · ");
        await message.reply(
          `⚠️ *Ojo (${analysis.emoji} Riesgo ${analysis.level}):* ${reasons}\nUsa \`!compra @user\` para comprar con verificación PDF.`
        );
      }
      return;
    }

    const parts = body.split(/\s+/);
    const command = parts[0].toLowerCase();
    const args = parts.slice(1).join(" ").trim();

    const supportedCommands = [
      "!compra",
      "!sospechosos",
      "!reportar",
      "!fiable",
      "!limpiar"
    ];

    if (!supportedCommands.includes(command)) return;

    const cooldownKey = `${groupId}:${senderRawId}`;
    const now = Date.now();
    const previous = lastReplyByUser.get(cooldownKey) || 0;
    if (now - previous < COOLDOWN_MS) return;
    lastReplyByUser.set(cooldownKey, now);

    // 1. !compra @vendedor
    if (command === "!compra") {
      const mentionedIds = Array.isArray(message.mentionedIds) ? message.mentionedIds : [];
      if (!args && mentionedIds.length === 0) {
        await replyPrivately(message, sender, "❗ Uso: `!compra @vendedor`");
        return;
      }

      const lookup = await findParticipantByQuery(chat, args, mentionedIds);
      if (lookup.status !== "found") {
        await replyPrivately(message, sender, "❌ Usuario no encontrado en el grupo.");
        return;
      }

      const seller = lookup.participant;
      if (seller.key === sender.key) {
        await replyPrivately(message, sender, "❗ No puedes comprarte a ti mismo.");
        return;
      }

      const sellerChatId = await getPrivateChatId(seller);
      if (!sellerChatId) {
        await replyPrivately(message, sender, "❌ No pude abrir privado con el vendedor.");
        return;
      }

      const escrow = createEscrow(store, {
        sourceGroupId: groupId,
        sourceGroupName: groupName,
        buyer: sender,
        seller
      });
      saveStore(store);

      try {
        await client.sendMessage(
          sellerChatId,
          `🎟️ *Compra Segura ${escrow.id}*\n*${formatParty(escrow.buyer)}* quiere tu entrada.\n📄 Adjunta aquí la entrada en *PDF original* (obligatorio PDF, se verificará automáticamente). _(O escribe \`!cancelar\`)_`
        );
      } catch (err) {
        console.error("Error enviando privado al vendedor:", err.message || err);
        escrow.status = ESCROW_STATUS.CANCELLED;
        saveStore(store);
        await replyPrivately(message, sender, "❌ No pude escribir al vendedor. Pídele que me hable primero.");
        return;
      }

      await replyPrivately(
        message,
        sender,
        `🛡️ *${escrow.id} iniciada* con *${formatParty(escrow.seller)}*.\n📩 Ya le pedí el *PDF* por privado. Te aviso aquí cuando pase la verificación.`
      );
      return;
    }

    // 2. !sospechosos
    if (command === "!sospechosos") {
      await replyPrivately(message, sender, buildSuspiciousText(groupId, groupName));
      return;
    }

    // 3. !reportar
    if (command === "!reportar") {
      const mentionedIds = Array.isArray(message.mentionedIds) ? message.mentionedIds : [];
      if (!args && mentionedIds.length === 0) {
        await replyPrivately(message, sender, "❗ Uso: `!reportar @user motivo`");
        return;
      }

      const argTokens = args.split(/\s+/).filter(Boolean);
      const targetQuery = mentionedIds.length > 0 ? "" : (argTokens[0] || "");
      const reasonTokens = mentionedIds.length > 0
        ? argTokens.filter((t) => !t.startsWith("@"))
        : argTokens.slice(1);
      const reason = reasonTokens.join(" ").trim() || "Posible estafa";

      const lookup = await findParticipantByQuery(chat, targetQuery, mentionedIds);
      if (lookup.status !== "found") {
        await replyPrivately(message, sender, "❌ Usuario no encontrado.");
        return;
      }

      const { participant } = lookup;
      if (participant.key === sender.key) {
        await replyPrivately(message, sender, "❗ No puedes reportarte a ti mismo.");
        return;
      }

      const result = addReport(store, groupId, groupName, participant, sender.key, reason, Date.now());
      saveStore(store);

      await replyPrivately(
        message,
        sender,
        `🚨 Reporte guardado contra *${formatDisplayName(participant)}* (${result.total} en total).`
      );
      return;
    }

    // 4. !fiable (Admin)
    if (command === "!fiable") {
      const isAdmin = await isSenderGroupAdmin(chat, senderRawId, sender);
      if (!isAdmin) {
        await replyPrivately(message, sender, "🔒 Solo admins.");
        return;
      }

      const mentionedIds = Array.isArray(message.mentionedIds) ? message.mentionedIds : [];
      const tokens = args.split(/\s+/).filter(Boolean);
      const removeMode = tokens[0] && tokens[0].toLowerCase() === "quitar";
      const targetQuery = removeMode ? (tokens[1] || "") : (tokens[0] || "");

      if (!targetQuery && mentionedIds.length === 0) {
        await replyPrivately(message, sender, "❗ Uso: `!fiable @user` o `!fiable quitar @user`");
        return;
      }

      const lookup = await findParticipantByQuery(chat, targetQuery, mentionedIds);
      if (lookup.status !== "found") {
        await replyPrivately(message, sender, "❌ Usuario no encontrado.");
        return;
      }

      const { participant } = lookup;
      setMemberVerified(store, groupId, groupName, participant, !removeMode, sender.key, Date.now());
      saveStore(store);

      await replyPrivately(
        message,
        sender,
        removeMode
          ? `ℹ️ Verificación quitada a *${formatDisplayName(participant)}*.`
          : `✅ *${formatDisplayName(participant)}* verificado como fiable.`
      );
      return;
    }

    // 5. !limpiar (Admin)
    if (command === "!limpiar") {
      const isAdmin = await isSenderGroupAdmin(chat, senderRawId, sender);
      if (!isAdmin) {
        await replyPrivately(message, sender, "🔒 Solo admins.");
        return;
      }

      const mentionedIds = Array.isArray(message.mentionedIds) ? message.mentionedIds : [];
      if (!args && mentionedIds.length === 0) {
        await replyPrivately(message, sender, "❗ Uso: `!limpiar @user`");
        return;
      }

      const lookup = await findParticipantByQuery(chat, args, mentionedIds);
      if (lookup.status !== "found") {
        await replyPrivately(message, sender, "❌ Usuario no encontrado.");
        return;
      }

      const { participant } = lookup;
      const cleared = clearReports(store, groupId, participant.key, participant.lid);
      saveStore(store);

      await replyPrivately(
        message,
        sender,
        `🧹 Borrados *${cleared}* reporte(s) de *${formatDisplayName(participant)}*.`
      );
    }
  } catch (error) {
    console.error("Error procesando mensaje:", error.message || error);
  }
});

client.initialize();
