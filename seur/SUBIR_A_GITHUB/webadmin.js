const crypto = require("crypto");
const { encryptSecret, decryptSecret, escapeHtmlSafe } = require("./security");

const MOBILE_UA_RX = /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i;

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function hashUa(ua) {
  return crypto.createHash("sha256").update(String(ua || "")).digest("hex").slice(0, 16);
}

function safeEqualString(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createWebAdminHandler({
  encryptionSeed,
  adminPassword = "",
  botName = "Masa Universitaria Bot",
  securityGuard,
  getDashboardData,
  exportFullBackupJson
}) {
  const oneTimeTokens = new Map(); // token -> { expiresAt }
  const failedLogins = new Map();  // ip -> { count, blockedUntil }
  const COOKIE_NAME = "mu_adm_sess";
  const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
  const ONE_TIME_TTL_MS = 5 * 60 * 1000;

  function createOneTimeLoginLink(baseUrl) {
    // Cleanup expired tokens
    const now = Date.now();
    for (const [k, v] of oneTimeTokens.entries()) {
      if (now > v.expiresAt) oneTimeTokens.delete(k);
    }
    const token = crypto.randomBytes(24).toString("hex");
    oneTimeTokens.set(token, { expiresAt: now + ONE_TIME_TTL_MS });
    const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
    return `${cleanBase}/admin?t=${token}`;
  }

  function issueSessionCookie(req, res) {
    const uaHash = hashUa(req.headers["user-agent"] || "");
    const payload = JSON.stringify({ exp: Date.now() + SESSION_TTL_MS, ua: uaHash });
    const encrypted = encryptSecret(payload, encryptionSeed);
    const isHttps = String(req.headers["x-forwarded-proto"] || "").includes("https");
    const cookieParts = [
      `${COOKIE_NAME}=${encodeURIComponent(encrypted)}`,
      "Path=/admin",
      "HttpOnly",
      "SameSite=Strict",
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
    ];
    if (isHttps) cookieParts.push("Secure");
    res.setHeader("Set-Cookie", cookieParts.join("; "));
  }

  function clearSessionCookie(res) {
    res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0`);
  }

  function isAuthenticated(req) {
    const cookies = parseCookies(req.headers && req.headers.cookie);
    const raw = cookies[COOKIE_NAME];
    if (!raw) return false;
    try {
      const dec = decryptSecret(raw, encryptionSeed);
      const parsed = JSON.parse(dec);
      if (!parsed || typeof parsed.exp !== "number" || Date.now() > parsed.exp) return false;
      const uaHash = hashUa(req.headers["user-agent"] || "");
      return parsed.ua === uaHash;
    } catch (_) {
      return false;
    }
  }

  function isMobileRequest(req) {
    const ua = String((req.headers && req.headers["user-agent"]) || "");
    return MOBILE_UA_RX.test(ua);
  }

  function renderHtmlShell(title, bodyHtml) {
    return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtmlSafe(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:#090d16; color:#f1f5f9; -webkit-font-smoothing:antialiased; }
  .wrap { max-width:480px; margin:0 auto; padding:16px 14px 40px; }
  .topbar { display:flex; align-items:center; justify-content:space-between; margin-bottom:16px; }
  .title { font-size:1.15rem; font-weight:700; margin:0; }
  .badge { font-size:.75rem; padding:4px 10px; border-radius:999px; font-weight:600; background:#1e293b; color:#cbd5e1; }
  .badge.ok { background:#052e16; color:#4ade80; }
  .badge.warn { background:#451a03; color:#fbbf24; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:14px; }
  .card { background:#111827; border:1px solid #1f2937; border-radius:14px; padding:14px; margin-bottom:12px; }
  .kpi-label { font-size:.75rem; color:#94a3b8; margin-bottom:4px; }
  .kpi-val { font-size:1.3rem; font-weight:800; color:#f8fafc; }
  .kpi-val.green { color:#4ade80; }
  h2 { font-size:.95rem; margin:0 0 10px; color:#cbd5e1; letter-spacing:.02em; }
  .item { padding:10px 0; border-top:1px solid #1f2937; font-size:.86rem; line-height:1.4; }
  .item:first-of-type { border-top:none; padding-top:0; }
  .muted { color:#94a3b8; font-size:.78rem; }
  .btn { display:block; width:100%; text-align:center; padding:12px; border-radius:12px; border:none; font-weight:700; font-size:.92rem; cursor:pointer; text-decoration:none; margin-top:8px; }
  .btn-primary { background:#22c55e; color:#052e16; }
  .btn-dark { background:#1e293b; color:#e2e8f0; }
  .btn-danger { background:#450a0a; color:#fca5a5; }
  input[type=password] { width:100%; padding:13px; border-radius:12px; border:1px solid #334155; background:#0f172a; color:#f8fafc; font-size:1rem; margin-bottom:10px; }
  .err { background:#450a0a; color:#fca5a5; padding:10px 12px; border-radius:10px; font-size:.85rem; margin-bottom:12px; }
</style>
</head>
<body><div class="wrap">${bodyHtml}</div></body>
</html>`;
  }

  async function handleRequest(req, res, parsedUrl) {
    const urlPath = parsedUrl.pathname;
    if (!urlPath.startsWith("/admin")) return false;

    const ip = securityGuard.getClientIp(req);

    // 1) Strictly mobile-only enforcement
    if (!isMobileRequest(req)) {
      securityGuard.triggerAlert({
        key: `desktop-admin:${ip}`,
        type: "ACCESO PC BLOQUEADO (/admin)",
        source: `IP ${ip}`,
        details: `Intento de abrir /admin desde ordenador/bot (UA: ${String(req.headers["user-agent"] || "").slice(0, 80)}).`
      });
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        renderHtmlShell(
          "Acceso restringido",
          `<div class="card" style="margin-top:40px;text-align:center;"><h2>📱 Acceso exclusivo para móvil</h2><p class="muted">Este panel privado solo puede abrirse desde un teléfono autorizado.</p></div>`
        )
      );
      return true;
    }

    // 2) Brute-force check
    const failRec = failedLogins.get(ip);
    if (failRec && failRec.blockedUntil && Date.now() < failRec.blockedUntil) {
      res.writeHead(429, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bloqueado temporalmente por intentos fallidos.");
      return true;
    }

    // 3) Logout
    if (urlPath === "/admin/logout") {
      clearSessionCookie(res);
      res.writeHead(302, { Location: "/admin" });
      res.end();
      return true;
    }

    // 4) One-time magic link login from Telegram (/web)
    const oneTimeToken = parsedUrl.searchParams.get("t") || "";
    if (urlPath === "/admin" && oneTimeToken) {
      const entry = oneTimeTokens.get(oneTimeToken);
      if (entry && Date.now() <= entry.expiresAt) {
        oneTimeTokens.delete(oneTimeToken); // single-use!
        issueSessionCookie(req, res);
        res.writeHead(302, { Location: "/admin" });
        res.end();
        return true;
      }
      securityGuard.triggerAlert({
        key: `bad-token:${ip}`,
        type: "TOKEN INVÁLIDO /admin",
        source: `IP ${ip}`,
        details: "Intento de acceso con enlace caducado o inválido en /admin."
      });
    }

    // 5) Password POST login (only if ADMIN_WEB_PASSWORD is configured)
    if (urlPath === "/admin/login" && req.method === "POST") {
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        size += c.length;
        if (size <= 4096) chunks.push(c);
      });
      req.on("end", () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        const pass = params.get("password") || "";
        if (adminPassword && safeEqualString(pass, adminPassword)) {
          failedLogins.delete(ip);
          issueSessionCookie(req, res);
          res.writeHead(302, { Location: "/admin" });
          res.end();
          return;
        }
        const rec = failedLogins.get(ip) || { count: 0, blockedUntil: 0 };
        rec.count += 1;
        if (rec.count >= 5) {
          rec.blockedUntil = Date.now() + 30 * 60 * 1000;
          securityGuard.triggerAlert({
            key: `bruteforce:${ip}`,
            type: "FUERZA BRUTA /admin",
            source: `IP ${ip}`,
            details: `5 contraseñas incorrectas en /admin. IP bloqueada 30 min.`
          });
        }
        failedLogins.set(ip, rec);
        res.writeHead(401, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderLoginPage("Contraseña incorrecta."));
      });
      return true;
    }

    // 6) Check encrypted session cookie
    if (!isAuthenticated(req)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderLoginPage());
      return true;
    }

    // 7) Authenticated backup download
    if (urlPath === "/admin/backup") {
      const backup = exportFullBackupJson();
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${backup.filename}"`
      });
      res.end(backup.buffer);
      return true;
    }

    // 8) Authenticated Mobile Dashboard
    const data = getDashboardData();
    const waBadge = data.botStatus === "ready"
      ? `<span class="badge ok">🟢 WA Activo</span>`
      : `<span class="badge warn">🟡 ${escapeHtmlSafe(data.botStatus)}</span>`;

    const groupsHtml = data.groups.length === 0
      ? `<div class="muted">Sin grupos registrados</div>`
      : data.groups.map((g) => `
          <div class="item">
            <b>#${g.index} ${g.enabled ? "🟢" : "🔴"} ${escapeHtmlSafe(g.brandName)}</b>
            <div class="muted">Licencia: ${escapeHtmlSafe(g.licenseLabel)} · Com: ${g.commissionPct}%</div>
            <div class="muted">Admins: ${escapeHtmlSafe(g.adminsLabel)} · Bizum: ${escapeHtmlSafe(g.bizumsLabel)}</div>
          </div>
        `).join("");

    const salesHtml = data.recentSales.length === 0
      ? `<div class="muted">Todavía no hay ventas</div>`
      : data.recentSales.map((s) => `
          <div class="item">
            <b>${escapeHtmlSafe(s.id)}</b> · ${escapeHtmlSafe(s.groupName)} — <span style="color:#4ade80;font-weight:700;">${Number(s.totalEur || 0).toFixed(2)} €</span>
            <div class="muted">${escapeHtmlSafe(s.buyer)} → ${escapeHtmlSafe(s.seller)} (${s.quantity} ent. · Com: ${Number(s.feeEur || 0).toFixed(2)} €)</div>
          </div>
        `).join("");

    const alertsHtml = data.securityEvents.length === 0
      ? `<div class="muted">✅ Sin intentos de ataque recientes</div>`
      : data.securityEvents.slice(-6).reverse().map((ev) => `
          <div class="item">
            <b>🚨 ${escapeHtmlSafe(ev.type)}</b>
            <div class="muted">${escapeHtmlSafe(ev.source)} — ${escapeHtmlSafe(ev.details)}</div>
          </div>
        `).join("");

    const bodyHtml = `
      <div class="topbar">
        <h1 class="title">🎛️ ${escapeHtmlSafe(botName)}</h1>
        ${waBadge}
      </div>
      <div class="grid">
        <div class="card"><div class="kpi-label">Volumen total</div><div class="kpi-val">${data.totalVolumeEur.toFixed(2)} €</div></div>
        <div class="card"><div class="kpi-label">Comisiones</div><div class="kpi-val green">${data.totalFeesEur.toFixed(2)} €</div></div>
        <div class="card"><div class="kpi-label">Ventas totales</div><div class="kpi-val">${data.totalSalesCount}</div></div>
        <div class="card"><div class="kpi-label">Compras abiertas</div><div class="kpi-val">${data.openEscrowsCount}</div></div>
      </div>
      <div class="card">
        <h2>📋 Grupos (${data.groups.length})</h2>
        ${groupsHtml}
      </div>
      <div class="card">
        <h2>💰 Últimas ventas</h2>
        ${salesHtml}
      </div>
      <div class="card">
        <h2>🛡️ Seguridad</h2>
        ${alertsHtml}
      </div>
      <a class="btn btn-primary" href="/admin/backup">💾 Descargar Backup (.json)</a>
      <a class="btn btn-dark" href="/admin">🔄 Actualizar</a>
      <a class="btn btn-danger" href="/admin/logout">🔒 Cerrar sesión</a>
    `;

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(renderHtmlShell(`Panel — ${botName}`, bodyHtml));
    return true;
  }

  function renderLoginPage(errorMsg = "") {
    const formHtml = adminPassword
      ? `<form method="POST" action="/admin/login">
           <input type="password" name="password" placeholder="Contraseña de administrador" autocomplete="current-password" required />
           <button class="btn btn-primary" type="submit">🔓 Entrar</button>
         </form>
         <p class="muted" style="text-align:center;margin-top:12px;">O genera un enlace de un solo uso con <b>/web</b> en Telegram.</p>`
      : `<p class="muted" style="text-align:center;">Acceso blindado por enlace cifrado de un solo uso.<br><br>Envía <b>/web</b> a tu bot de Telegram <b>@qrmasabot</b> desde tu móvil para entrar.</p>`;

    return renderHtmlShell(
      "Acceso Privado",
      `<div class="card" style="margin-top:36px;">
         <h2 style="text-align:center;font-size:1.1rem;margin-bottom:14px;">🔒 Panel Privado Móvil</h2>
         ${errorMsg ? `<div class="err">${escapeHtmlSafe(errorMsg)}</div>` : ""}
         ${formHtml}
       </div>`
    );
  }

  return {
    createOneTimeLoginLink,
    handleRequest
  };
}

module.exports = {
  createWebAdminHandler
};
