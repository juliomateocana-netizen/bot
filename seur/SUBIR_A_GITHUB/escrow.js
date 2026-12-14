const fs = require("fs");
const path = require("path");

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const TICKETS_DIR = path.join(DATA_DIR, "escrow_tickets");

const ESCROW_STATUS = {
  WAITING_TICKET: "WAITING_TICKET",
  TICKET_RECEIVED: "TICKET_RECEIVED",
  WAITING_PROOF: "WAITING_PROOF",
  WAITING_ADMIN_CONFIRM: "WAITING_ADMIN_CONFIRM",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED"
};

function ensureEscrowStore(store) {
  if (!store.escrows || typeof store.escrows !== "object") {
    store.escrows = {};
  }
  if (typeof store.nextEscrowNumber !== "number" || store.nextEscrowNumber < 1) {
    store.nextEscrowNumber = 1;
  }
  return store;
}

function createEscrow(store, { sourceGroupId, sourceGroupName, buyer, seller, pricing = null, quantity = 1 }) {
  ensureEscrowStore(store);
  const num = store.nextEscrowNumber;
  store.nextEscrowNumber += 1;

  const qty = Math.max(1, Math.min(20, Number(quantity) || 1));
  const id = `CS-${num}`;
  const escrow = {
    id,
    sourceGroupId,
    sourceGroupName: sourceGroupName || "Masa Universitaria",
    status: ESCROW_STATUS.WAITING_TICKET,
    createdAt: Date.now(),
    quantity: qty,
    pricing: pricing || null,
    buyer: {
      key: buyer.key,
      phone: buyer.phone || "",
      lid: buyer.lid || "",
      name: buyer.name || "",
      rawId: buyer.rawId || ""
    },
    seller: {
      key: seller.key,
      phone: seller.phone || "",
      lid: seller.lid || "",
      name: seller.name || "",
      rawId: seller.rawId || ""
    },
    ticket: null,
    tickets: [],
    bizumProof: null,
    stripeSessionId: null,
    stripeCheckoutUrl: null,
    adminPollMsgId: null,
    buyerPollMsgId: null
  };

  store.escrows[id] = escrow;
  return escrow;
}

function getEscrowById(store, escrowId) {
  ensureEscrowStore(store);
  if (!escrowId) return null;
  let normalized = String(escrowId).trim().toUpperCase().replace(/^#/, "");
  if (/^\d+$/.test(normalized)) {
    normalized = `CS-${normalized}`;
  }
  return store.escrows[normalized] || null;
}

function matchesUser(party, userIdentity) {
  if (!party || !userIdentity) return false;
  if (userIdentity.key && party.key && userIdentity.key === party.key) return true;
  if (userIdentity.phone && party.phone && userIdentity.phone === party.phone) return true;
  if (userIdentity.lid && party.lid && userIdentity.lid === party.lid) return true;
  if (userIdentity.rawId && party.rawId && userIdentity.rawId === party.rawId) return true;
  return false;
}

function getPendingTicketEscrowsForSeller(store, sellerIdentity) {
  ensureEscrowStore(store);
  return Object.values(store.escrows)
    .filter((e) => e.status === ESCROW_STATUS.WAITING_TICKET && matchesUser(e.seller, sellerIdentity))
    .sort((a, b) => b.createdAt - a.createdAt);
}

function getPendingPaymentEscrowsForBuyer(store, buyerIdentity) {
  ensureEscrowStore(store);
  return Object.values(store.escrows)
    .filter(
      (e) =>
        (e.status === ESCROW_STATUS.TICKET_RECEIVED || e.status === ESCROW_STATUS.WAITING_PROOF) &&
        matchesUser(e.buyer, buyerIdentity)
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

function getPendingProofEscrowsForBuyer(store, buyerIdentity) {
  ensureEscrowStore(store);
  return Object.values(store.escrows)
    .filter((e) => e.status === ESCROW_STATUS.WAITING_PROOF && matchesUser(e.buyer, buyerIdentity))
    .sort((a, b) => b.createdAt - a.createdAt);
}

function getActiveEscrowsForUser(store, userIdentity) {
  ensureEscrowStore(store);
  const openStatuses = [
    ESCROW_STATUS.WAITING_TICKET,
    ESCROW_STATUS.TICKET_RECEIVED,
    ESCROW_STATUS.WAITING_PROOF,
    ESCROW_STATUS.WAITING_ADMIN_CONFIRM
  ];
  return Object.values(store.escrows)
    .filter(
      (e) =>
        openStatuses.includes(e.status) &&
        (matchesUser(e.buyer, userIdentity) || matchesUser(e.seller, userIdentity))
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

function getPendingAdminConfirmEscrows(store) {
  ensureEscrowStore(store);
  return Object.values(store.escrows)
    .filter((e) => e.status === ESCROW_STATUS.WAITING_ADMIN_CONFIRM)
    .sort((a, b) => b.createdAt - a.createdAt);
}

function getEscrowByAdminPollId(store, pollMsgId) {
  ensureEscrowStore(store);
  if (!pollMsgId) return null;
  return Object.values(store.escrows).find(
    (e) =>
      e.status === ESCROW_STATUS.WAITING_ADMIN_CONFIRM &&
      (e.adminPollMsgId === pollMsgId || (Array.isArray(e.adminPollMsgIds) && e.adminPollMsgIds.includes(pollMsgId)))
  ) || null;
}

function getEscrowByBuyerPollId(store, pollMsgId) {
  ensureEscrowStore(store);
  if (!pollMsgId) return null;
  return Object.values(store.escrows).find(
    (e) => e.status === ESCROW_STATUS.TICKET_RECEIVED && e.buyerPollMsgId === pollMsgId
  ) || null;
}

function getPendingStripeEscrows(store) {
  ensureEscrowStore(store);
  return Object.values(store.escrows).filter(
    (e) => e.status === ESCROW_STATUS.TICKET_RECEIVED && Boolean(e.stripeSessionId)
  );
}

function getEscrowByStripeSessionId(store, sessionId) {
  ensureEscrowStore(store);
  if (!sessionId) return null;
  return Object.values(store.escrows).find((e) => e.stripeSessionId === sessionId) || null;
}

function extensionFromMime(mimetype = "") {
  const clean = String(mimetype).split(";")[0].trim().toLowerCase();
  const map = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "application/pdf": "pdf"
  };
  return map[clean] || "bin";
}

function saveTicketMedia(escrow, media) {
  if (!fs.existsSync(TICKETS_DIR)) {
    fs.mkdirSync(TICKETS_DIR, { recursive: true });
  }
  if (!Array.isArray(escrow.tickets)) {
    escrow.tickets = escrow.ticket ? [escrow.ticket] : [];
  }
  const index = escrow.tickets.length + 1;
  const ext = extensionFromMime(media.mimetype);
  const safeFilename = `${escrow.id}_${index}_${Date.now()}.${ext}`;
  const filePath = path.join(TICKETS_DIR, safeFilename);

  const buffer = Buffer.from(media.data, "base64");
  fs.writeFileSync(filePath, buffer);

  const saved = {
    filePath,
    mimetype: media.mimetype || "application/octet-stream",
    filename: media.filename || `entrada_${escrow.id}_${index}.${ext}`,
    receivedAt: Date.now()
  };

  escrow.ticket = saved;
  escrow.tickets.push(saved);

  return saved;
}

function loadTicketBuffers(escrow) {
  if (!escrow) return [];
  const list = Array.isArray(escrow.tickets) && escrow.tickets.length > 0
    ? escrow.tickets
    : (escrow.ticket ? [escrow.ticket] : []);

  const result = [];
  for (const item of list) {
    if (!item || !item.filePath || !fs.existsSync(item.filePath)) continue;
    result.push({
      buffer: fs.readFileSync(item.filePath),
      mimetype: item.mimetype || "application/pdf",
      filename: item.filename || `entrada_${escrow.id}.pdf`
    });
  }
  return result;
}

function saveProofMedia(escrow, buffer, mimetype = "image/jpeg") {
  if (!escrow || !Buffer.isBuffer(buffer)) return null;
  if (!fs.existsSync(TICKETS_DIR)) {
    fs.mkdirSync(TICKETS_DIR, { recursive: true });
  }
  const ext = extensionFromMime(mimetype);
  const safeFilename = `${escrow.id}_bizum_${Date.now()}.${ext}`;
  const filePath = path.join(TICKETS_DIR, safeFilename);
  fs.writeFileSync(filePath, buffer);

  escrow.bizumProof = {
    filePath,
    mimetype: mimetype || "image/jpeg",
    filename: `bizum_${escrow.id}.${ext}`,
    receivedAt: Date.now()
  };
  return escrow.bizumProof;
}

function loadProofBuffer(escrow) {
  if (!escrow || !escrow.bizumProof || !escrow.bizumProof.filePath) return null;
  if (!fs.existsSync(escrow.bizumProof.filePath)) return null;
  return {
    buffer: fs.readFileSync(escrow.bizumProof.filePath),
    mimetype: escrow.bizumProof.mimetype || "image/jpeg",
    filename: escrow.bizumProof.filename || `bizum_${escrow.id}.jpg`
  };
}

function loadTicketBuffer(escrow) {
  const all = loadTicketBuffers(escrow);
  return all[0] || null;
}

function loadTicketMedia(escrow, MessageMedia) {
  if (!escrow || !escrow.ticket || !escrow.ticket.filePath) return null;
  if (!fs.existsSync(escrow.ticket.filePath)) return null;

  const data = fs.readFileSync(escrow.ticket.filePath, { encoding: "base64" });
  return new MessageMedia(
    escrow.ticket.mimetype,
    data,
    escrow.ticket.filename
  );
}

function formatParty(party) {
  const phone = party.phone ? `+${party.phone}` : party.key;
  return party.name ? `${party.name} (${phone})` : phone;
}

function formatEscrowStatusText(escrow) {
  const labels = {
    WAITING_TICKET: "⏳ Esperando entrada del vendedor",
    TICKET_RECEIVED: "🎟️ Entrada lista — Esperando Bizum",
    WAITING_PROOF: "📸 Esperando captura del Bizum",
    WAITING_ADMIN_CONFIRM: "🔍 Esperando confirmación del admin",
    COMPLETED: "✅ Completada",
    CANCELLED: "❌ Cancelada"
  };

  return `🛡️ *${escrow.id}* | ${labels[escrow.status] || escrow.status}\n🛒 ${formatParty(escrow.buyer)} ↔️ 🎟️ ${formatParty(escrow.seller)}`;
}

module.exports = {
  TICKETS_DIR,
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
  loadTicketBuffer,
  loadTicketBuffers,
  loadTicketMedia,
  formatParty,
  formatEscrowStatusText
};
