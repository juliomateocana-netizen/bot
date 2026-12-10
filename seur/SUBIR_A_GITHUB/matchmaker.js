const { formatDuration } = require("./store");

const MATCH_WINDOW_MS = 48 * 60 * 60 * 1000; // 48 hours
const MAX_STORED_REQUESTS = 120;

const BUY_INTENT_REGEX = /\b(compro|comprando|busco|buscando|necesito|alguien\s+vende|quien\s+vende|alguien\s+tiene\s+\d*\s*entrad|alguna\s+entrada)\b/i;
const SELL_INTENT_REGEX = /\b(vendo|vendiendo|me\s+sobra|me\s+sobran|cedo|tengo\s+\d*\s*entrad\w*\s*(para|de|disponible|en\s+venta)?)\b/i;

const STOP_WORDS = new Set([
  "compro", "comprando", "busco", "buscando", "necesito", "vendo", "vendiendo", "cedo",
  "entrada", "entradas", "ticket", "tickets", "pase", "pases", "abono", "abonos", "pulsera", "pulseras",
  "para", "por", "con", "sin", "del", "las", "los", "una", "uno", "unos", "unas", "este", "esta", "esto",
  "estos", "estas", "hoy", "manana", "noche", "tarde", "favor", "porfa", "porfavor", "urgente", "barata",
  "baratas", "precio", "euros", "eur", "bizum", "privado", "priv", "hablar", "escribir", "mensaje",
  "alguien", "quien", "vende", "tiene", "tengo", "sobra", "sobran", "disponible", "disponibles",
  "hola", "buenas", "buenos", "dias", "tardes", "noches", "gracias", "pls", "please", "dos", "tres",
  "cuatro", "cinco", "solo", "sola", "mas", "menos", "que", "como", "donde", "cuando", "aqui", "alli",
  "muy", "bien", "algo", "alguna", "alguno", "algunas", "algunos", "todo", "toda", "todos", "todas",
  "venta", "compra", "chicos", "chicas", "gente", "grupo", "interesado", "interesada", "interesados"
]);

function normalizeText(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function extractEventKeywords(text) {
  const norm = normalizeText(text).replace(/[^a-z0-9\s]/g, " ");
  const tokens = norm.split(/\s+/).filter(Boolean);
  const keywords = new Set();

  for (const tok of tokens) {
    if (tok.length < 3) continue;
    if (/^\d+$/.test(tok)) continue;
    if (STOP_WORDS.has(tok)) continue;
    keywords.add(tok);
  }

  return Array.from(keywords);
}

function classifyTradeIntent(text) {
  const body = String(text || "").trim();
  if (!body || body.length < 6) return "none";

  const isBuy = BUY_INTENT_REGEX.test(body);
  const isSell = SELL_INTENT_REGEX.test(body);

  if (isBuy && !isSell) return "buy";
  if (isSell && !isBuy) return "sell";
  // If both words appear (e.g. "alguien vende? compro pelicano"), prefer buy if "compro"/"busco" appears
  if (isBuy && /\b(compro|busco|necesito|alguien\s+vende|quien\s+vende)\b/i.test(body)) {
    return "buy";
  }
  return isSell ? "sell" : "none";
}

function ensureBuyRequests(group) {
  if (!Array.isArray(group.buyRequests)) {
    group.buyRequests = [];
  }
  return group.buyRequests;
}

function recordBuyRequest(group, { sender, text, timestamp = Date.now() }) {
  const keywords = extractEventKeywords(text);
  if (keywords.length === 0) return null;

  const list = ensureBuyRequests(group);
  const cutoff = timestamp - MATCH_WINDOW_MS;

  // Prune expired requests
  group.buyRequests = list.filter((r) => r && r.at >= cutoff);

  const entry = {
    buyerKey: sender.key,
    buyerPhone: sender.phone || "",
    buyerName: sender.name || "",
    text: String(text).trim().slice(0, 220),
    keywords,
    at: timestamp
  };

  group.buyRequests.push(entry);
  if (group.buyRequests.length > MAX_STORED_REQUESTS) {
    group.buyRequests = group.buyRequests.slice(-MAX_STORED_REQUESTS);
  }
  return entry;
}

function keywordsMatch(sellKeywords, buyKeywords) {
  const matched = [];
  for (const sk of sellKeywords) {
    for (const bk of buyKeywords) {
      if (
        sk === bk ||
        (sk.length >= 4 && bk.length >= 4 && (sk.startsWith(bk) || bk.startsWith(sk)))
      ) {
        matched.push(sk);
        break;
      }
    }
  }
  return Array.from(new Set(matched));
}

function findInterestedBuyers(group, { sellerKey, text, now = Date.now() }) {
  const sellKeywords = extractEventKeywords(text);
  if (sellKeywords.length === 0) return { sellKeywords: [], matches: [] };

  const list = ensureBuyRequests(group);
  const cutoff = now - MATCH_WINDOW_MS;
  const byBuyer = new Map();

  for (let i = list.length - 1; i >= 0; i--) {
    const req = list[i];
    if (!req || req.at < cutoff) continue;
    if (req.buyerKey === sellerKey) continue;
    if (byBuyer.has(req.buyerKey)) continue;

    const matchedKeywords = keywordsMatch(sellKeywords, req.keywords || []);
    if (matchedKeywords.length > 0) {
      byBuyer.set(req.buyerKey, {
        ...req,
        matchedKeywords
      });
    }
    if (byBuyer.size >= 5) break;
  }

  return {
    sellKeywords,
    matches: Array.from(byBuyer.values())
  };
}

function formatInterestedBuyersDm(matches, now = Date.now()) {
  const tags = Array.from(new Set(matches.flatMap((m) => m.matchedKeywords))).slice(0, 3).join(", ");
  const lines = [`🔥 *Gente buscando entradas (${tags}):*`];

  for (const m of matches) {
    const phone = m.buyerPhone ? `+${m.buyerPhone}` : m.buyerKey;
    const who = m.buyerName ? `${m.buyerName} (${phone})` : phone;
    const ago = formatDuration(Math.max(0, now - m.at));
    lines.push(`• *${who}* (hace ${ago}):\n  _"${m.text}"_`);
  }

  lines.push("", "💡 Para vender seguro, que pongan `!compra @tu_usuario <precio>` en el grupo.");
  return lines.join("\n");
}

module.exports = {
  extractEventKeywords,
  classifyTradeIntent,
  recordBuyRequest,
  findInterestedBuyers,
  formatInterestedBuyersDm
};
