const crypto = require("crypto");

const ENC_PREFIX = "enc:v1:";

/**
 * Derives a deterministic 32-byte AES-256 key from ENCRYPTION_KEY (or fallback secret seed)
 * so secrets encrypted in data.json / /logs backups stay readable across restarts.
 */
function deriveAesKey(seedSecret) {
  const secret = String(seedSecret || "default-bot-secret-seed");
  return crypto.scryptSync(secret, "masa-bot-aes256-salt-v1", 32);
}

function encryptSecret(plainText, seedSecret) {
  const raw = String(plainText || "").trim();
  if (!raw) return "";
  if (raw.startsWith(ENC_PREFIX)) return raw; // already encrypted
  const key = deriveAesKey(seedSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(raw, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function decryptSecret(value, seedSecret) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (!raw.startsWith(ENC_PREFIX)) return raw; // backward-compatible with legacy plaintext
  const parts = raw.slice(ENC_PREFIX.length).split(":");
  if (parts.length !== 3) return "";
  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveAesKey(seedSecret);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final()
  ]);
  return decrypted.toString("utf8");
}

function escapeHtmlSafe(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MALICIOUS_URL_PATTERNS = [
  /\.\.[/\\]/i,
  /%2e%2e/i,
  /\/\.env\b/i,
  /\/\.git\b/i,
  /\/wp-admin|\/wp-login|\/xmlrpc\.php/i,
  /\/phpmyadmin|\/pma\b|\/adminer/i,
  /\/etc\/passwd|\/proc\/self/i,
  /(?:union\s+select|select\s+.*from|drop\s+table|'\s*or\s*['"]?1['"]?\s*=\s*['"]?1)/i,
  /<script\b|javascript:/i
];

function createSecurityGuard({ onAlert }) {
  const ipHits = new Map();       // ip -> { count, windowStart, blockedUntil }
  const waFlood = new Map();      // userKey -> { count, windowStart, blockedUntil }
  const alertCooldown = new Map(); // alertKey -> lastAlertTs
  const recentEvents = [];

  const ALERT_COOLDOWN_MS = 3 * 60 * 1000;
  const IP_WINDOW_MS = 60 * 1000;
  const IP_MAX_HITS = 70;
  const IP_BLOCK_MS = 15 * 60 * 1000;

  const WA_WINDOW_MS = 10 * 1000;
  const WA_MAX_MSGS = 25;
  const WA_BLOCK_MS = 10 * 60 * 1000;

  function triggerAlert({ key, type, source, details }) {
    const now = Date.now();
    const record = { type, source, details, timestamp: now };
    recentEvents.push(record);
    if (recentEvents.length > 50) recentEvents.shift();

    const cdKey = `${type}:${key || source}`;
    const lastTs = alertCooldown.get(cdKey) || 0;
    if (now - lastTs < ALERT_COOLDOWN_MS) return;
    alertCooldown.set(cdKey, now);

    console.warn(`[SECURITY ALERT] [${type}] ${source} — ${details}`);
    if (typeof onAlert === "function") {
      Promise.resolve(onAlert(record)).catch((err) => {
        console.error("[SECURITY] Error enviando alerta:", err.message || err);
      });
    }
  }

  function getClientIp(req) {
    const xff = req.headers && req.headers["x-forwarded-for"];
    if (xff) return String(xff).split(",")[0].trim();
    return (req.socket && req.socket.remoteAddress) || "unknown";
  }

  function applySecurityHeaders(res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-XSS-Protection", "1; mode=block");
  }

  /**
   * Inspects incoming HTTP request for rate-limit abuse and malicious probes.
   * Returns { allowed: boolean, status?: number, reason?: string }.
   */
  function inspectHttpRequest(req) {
    const ip = getClientIp(req);
    const rawUrl = String(req.url || "/");
    let decodedUrl = rawUrl;
    try {
      decodedUrl = decodeURIComponent(rawUrl);
    } catch (_) {}

    const now = Date.now();
    let rec = ipHits.get(ip);
    if (!rec || now - rec.windowStart > IP_WINDOW_MS) {
      rec = { count: 0, windowStart: now, blockedUntil: rec && rec.blockedUntil ? rec.blockedUntil : 0 };
      ipHits.set(ip, rec);
    }

    if (rec.blockedUntil && now < rec.blockedUntil) {
      return { allowed: false, status: 429, reason: "IP bloqueada temporalmente" };
    }

    // Check malicious URL / path traversal / exploit scanner
    for (const rx of MALICIOUS_URL_PATTERNS) {
      if (rx.test(rawUrl) || rx.test(decodedUrl)) {
        rec.blockedUntil = now + IP_BLOCK_MS;
        triggerAlert({
          key: ip,
          type: "ATAQUE WEB / ESCANEO",
          source: `IP ${ip}`,
          details: `Intento de acceso malicioso bloqueado: ${rawUrl.slice(0, 140)}`
        });
        return { allowed: false, status: 403, reason: "Forbidden" };
      }
    }

    // Rate limit check (ignore /health checks from Render)
    if (rawUrl !== "/health") {
      rec.count += 1;
      if (rec.count > IP_MAX_HITS) {
        rec.blockedUntil = now + IP_BLOCK_MS;
        triggerAlert({
          key: ip,
          type: "ATAQUE FLOOD HTTP (DoS)",
          source: `IP ${ip}`,
          details: `Exceso de peticiones (${rec.count} req/min). IP bloqueada 15 min.`
        });
        return { allowed: false, status: 429, reason: "Too Many Requests" };
      }
    }

    // Cleanup map periodically
    if (ipHits.size > 1000) {
      for (const [k, v] of ipHits.entries()) {
        if (now - v.windowStart > IP_BLOCK_MS && (!v.blockedUntil || now > v.blockedUntil)) {
          ipHits.delete(k);
        }
      }
    }

    return { allowed: true };
  }

  /**
   * Inspects incoming WhatsApp message for flood/spam or crash-bomb payloads.
   * Returns { allowed: boolean }.
   */
  function inspectWhatsAppMessage({ userKey, displayLabel, body, isSuperAdmin = false }) {
    if (isSuperAdmin) return { allowed: true };
    const now = Date.now();
    const key = String(userKey || "unknown");

    let rec = waFlood.get(key);
    if (!rec || now - rec.windowStart > WA_WINDOW_MS) {
      rec = { count: 0, windowStart: now, blockedUntil: rec && rec.blockedUntil ? rec.blockedUntil : 0 };
      waFlood.set(key, rec);
    }

    if (rec.blockedUntil && now < rec.blockedUntil) {
      return { allowed: false, reason: "temp_banned" };
    }

    // 1) Text bomb / crash payload (> 12,000 chars)
    if (body && body.length > 12000) {
      rec.blockedUntil = now + WA_BLOCK_MS;
      triggerAlert({
        key,
        type: "MENSAJE BOMBA WHATSAPP",
        source: displayLabel || key,
        details: `Envió un mensaje gigante de ${body.length} caracteres para intentar saturar el bot. Ignorado 15 min.`
      });
      return { allowed: false, reason: "text_bomb" };
    }

    // 2) Rapid flood
    rec.count += 1;
    if (rec.count > WA_MAX_MSGS) {
      rec.blockedUntil = now + WA_BLOCK_MS;
      triggerAlert({
        key,
        type: "FLOOD / SPAM WHATSAPP",
        source: displayLabel || key,
        details: `Envió ${rec.count} mensajes en menos de 10s. Bloqueado temporalmente 15 min.`
      });
      return { allowed: false, reason: "flood" };
    }

    if (waFlood.size > 1500) {
      for (const [k, v] of waFlood.entries()) {
        if (now - v.windowStart > WA_BLOCK_MS && (!v.blockedUntil || now > v.blockedUntil)) {
          waFlood.delete(k);
        }
      }
    }

    return { allowed: true };
  }

  return {
    triggerAlert,
    getClientIp,
    applySecurityHeaders,
    inspectHttpRequest,
    inspectWhatsAppMessage,
    getRecentEvents: () => recentEvents.slice()
  };
}

module.exports = {
  ENC_PREFIX,
  encryptSecret,
  decryptSecret,
  escapeHtmlSafe,
  createSecurityGuard
};
