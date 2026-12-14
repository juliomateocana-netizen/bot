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

function fmtUptime(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

function fmtTime(ts) {
  if (!ts) return "-";
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function createWebAdminHandler({
  encryptionSeed,
  adminPassword = "",
  botName = "Masa Universitaria Bot",
  securityGuard,
  getDashboardData,
  exportFullBackupJson,
  onWebAction = null
}) {
  const oneTimeTokens = new Map();
  const failedLogins = new Map();
  const COOKIE_NAME = "mu_adm_sess";
  const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
  const ONE_TIME_TTL_MS = 5 * 60 * 1000;

  function createOneTimeLoginLink(baseUrl) {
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
    const csrf = crypto.randomBytes(12).toString("hex");
    const payload = JSON.stringify({ exp: Date.now() + SESSION_TTL_MS, ua: uaHash, csrf });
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

  function getSession(req) {
    const cookies = parseCookies(req.headers && req.headers.cookie);
    const raw = cookies[COOKIE_NAME];
    if (!raw) return null;
    try {
      const dec = decryptSecret(raw, encryptionSeed);
      const parsed = JSON.parse(dec);
      if (!parsed || typeof parsed.exp !== "number" || Date.now() > parsed.exp) return null;
      const uaHash = hashUa(req.headers["user-agent"] || "");
      if (parsed.ua !== uaHash) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function isMobileRequest(req) {
    const ua = String((req.headers && req.headers["user-agent"]) || "");
    return MOBILE_UA_RX.test(ua);
  }

  function renderShell(title, bodyHtml) {
    return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#070b14">
<title>${escapeHtmlSafe(title)}</title>
<style>
  :root {
    --bg: #070b14;
    --card: #0f172a;
    --card2: #141e33;
    --border: rgba(148,163,184,0.14);
    --text: #f8fafc;
    --muted: #94a3b8;
    --green: #22c55e;
    --green-soft: rgba(34,197,94,0.14);
    --blue: #38bdf8;
    --blue-soft: rgba(56,189,248,0.14);
    --amber: #f59e0b;
    --amber-soft: rgba(245,158,11,0.15);
    --red: #ef4444;
    --red-soft: rgba(239,68,68,0.15);
    --purple: #a855f7;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--text); -webkit-font-smoothing:antialiased; }
  .app { max-width:480px; margin:0 auto; min-height:100vh; padding-bottom:84px; }
  .header { position:sticky; top:0; z-index:20; backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); background:rgba(7,11,20,0.86); border-bottom:1px solid var(--border); padding:14px 16px; display:flex; align-items:center; justify-content:space-between; }
  .brand { display:flex; align-items:center; gap:10px; }
  .brand-dot { width:10px; height:10px; border-radius:50%; background:var(--green); box-shadow:0 0 10px var(--green); }
  .brand-dot.warn { background:var(--amber); box-shadow:0 0 10px var(--amber); }
  .brand-name { font-size:1.02rem; font-weight:800; letter-spacing:-0.01em; }
  .brand-sub { font-size:.72rem; color:var(--muted); margin-top:1px; }
  .hdr-actions { display:flex; gap:8px; }
  .icon-btn { background:var(--card2); border:1px solid var(--border); color:var(--text); border-radius:10px; padding:7px 10px; font-size:.82rem; font-weight:600; text-decoration:none; }
  .page { padding:14px; display:none; animation:fade .18s ease; }
  .page.active { display:block; }
  @keyframes fade { from { opacity:.4; transform:translateY(4px); } to { opacity:1; transform:none; } }
  .hero { background:linear-gradient(135deg,#0f291e 0%,#0f172a 55%,#131f3a 100%); border:1px solid rgba(34,197,94,0.28); border-radius:18px; padding:16px; margin-bottom:12px; }
  .hero-lbl { font-size:.75rem; color:#86efac; font-weight:600; text-transform:uppercase; letter-spacing:.06em; }
  .hero-val { font-size:2rem; font-weight:900; margin:4px 0 8px; letter-spacing:-0.03em; }
  .hero-row { display:flex; gap:14px; font-size:.8rem; color:#cbd5e1; flex-wrap:wrap; }
  .grid2 { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px; }
  .grid3 { display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; margin-bottom:12px; }
  .kpi { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:12px; }
  .kpi-l { font-size:.72rem; color:var(--muted); margin-bottom:4px; }
  .kpi-v { font-size:1.18rem; font-weight:800; }
  .kpi-v.green { color:var(--green); }
  .kpi-v.blue { color:var(--blue); }
  .kpi-v.amber { color:var(--amber); }
  .kpi-v.red { color:var(--red); }
  .card { background:var(--card); border:1px solid var(--border); border-radius:16px; padding:14px; margin-bottom:12px; }
  .card-h { display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; }
  .card-t { font-size:.88rem; font-weight:700; color:#e2e8f0; margin:0; }
  .pill { font-size:.7rem; font-weight:700; padding:3px 8px; border-radius:999px; display:inline-block; }
  .pill.ok { background:var(--green-soft); color:#4ade80; }
  .pill.warn { background:var(--amber-soft); color:#fbbf24; }
  .pill.bad { background:var(--red-soft); color:#f87171; }
  .pill.info { background:var(--blue-soft); color:#38bdf8; }
  .chart { display:flex; align-items:flex-end; justify-content:space-between; gap:6px; height:104px; padding-top:10px; }
  .bar-col { flex:1; display:flex; flex-direction:column; align-items:center; gap:5px; height:100%; justify-content:flex-end; }
  .bar-val { font-size:.65rem; color:var(--muted); }
  .bar-fill { width:100%; max-width:28px; min-height:4px; border-radius:6px 6px 2px 2px; background:linear-gradient(180deg,#4ade80,#16a34a); }
  .bar-lbl { font-size:.66rem; color:var(--muted); }
  .row { padding:10px 0; border-top:1px solid var(--border); font-size:.84rem; line-height:1.45; }
  .row:first-of-type { border-top:none; padding-top:0; }
  .row-top { display:flex; align-items:center; justify-content:space-between; gap:8px; }
  .muted { color:var(--muted); font-size:.76rem; }
  .search { width:100%; padding:11px 13px; border-radius:12px; border:1px solid var(--border); background:var(--card2); color:var(--text); font-size:.88rem; margin-bottom:12px; outline:none; }
  .search:focus { border-color:var(--blue); }
  .btn-row { display:flex; gap:6px; margin-top:8px; flex-wrap:wrap; }
  .btn { display:inline-block; text-align:center; padding:8px 11px; border-radius:10px; border:none; font-weight:700; font-size:.76rem; cursor:pointer; text-decoration:none; }
  .btn-full { display:block; width:100%; padding:12px; font-size:.9rem; border-radius:12px; margin-top:8px; }
  .btn-green { background:var(--green); color:#052e16; }
  .btn-blue { background:var(--blue-soft); color:#38bdf8; border:1px solid rgba(56,189,248,0.25); }
  .btn-dark { background:var(--card2); color:#e2e8f0; border:1px solid var(--border); }
  .btn-red { background:var(--red-soft); color:#fca5a5; border:1px solid rgba(239,68,68,0.25); }
  .chips { display:flex; gap:6px; margin-bottom:10px; overflow-x:auto; }
  .chip { background:var(--card2); border:1px solid var(--border); color:var(--muted); padding:6px 12px; border-radius:999px; font-size:.76rem; font-weight:600; cursor:pointer; white-space:nowrap; }
  .chip.active { background:var(--blue-soft); color:var(--blue); border-color:rgba(56,189,248,0.4); }
  .log-box { background:#050811; border:1px solid var(--border); border-radius:12px; padding:10px; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:.72rem; max-height:380px; overflow-y:auto; }
  .log-line { padding:4px 0; border-bottom:1px solid rgba(148,163,184,0.08); word-break:break-word; }
  .log-line.error { color:#f87171; }
  .log-line.warn { color:#fbbf24; }
  .log-line.info { color:#cbd5e1; }
  .log-ts { color:#64748b; margin-right:6px; }
  .toast { background:var(--green-soft); border:1px solid rgba(34,197,94,0.4); color:#86efac; padding:10px 12px; border-radius:12px; font-size:.82rem; margin:10px 14px 0; font-weight:600; }
  .tabbar { position:fixed; bottom:0; left:0; right:0; z-index:30; background:rgba(9,13,22,0.94); backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); border-top:1px solid var(--border); padding:8px 6px calc(8px + env(safe-area-inset-bottom)); }
  .tabbar-inner { max-width:480px; margin:0 auto; display:grid; grid-template-columns:repeat(5,1fr); gap:2px; }
  .tab { background:none; border:none; color:var(--muted); display:flex; flex-direction:column; align-items:center; gap:2px; font-size:.64rem; font-weight:600; padding:4px 2px; cursor:pointer; border-radius:10px; }
  .tab span.ico { font-size:1.15rem; }
  .tab.active { color:var(--green); background:rgba(34,197,94,0.09); }
  input[type=password] { width:100%; padding:13px; border-radius:12px; border:1px solid #334155; background:#0f172a; color:#f8fafc; font-size:1rem; margin-bottom:10px; }
  .err { background:var(--red-soft); color:#fca5a5; padding:10px 12px; border-radius:10px; font-size:.84rem; margin-bottom:12px; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
  }

  function renderLoginPage(errorMsg = "") {
    const formHtml = adminPassword
      ? `<form method="POST" action="/admin/login">
           <input type="password" name="password" placeholder="Contraseña de administrador" autocomplete="current-password" required />
           <button class="btn btn-full btn-green" type="submit">🔓 Entrar al Panel</button>
         </form>
         <p class="muted" style="text-align:center;margin-top:14px;">O genera un enlace cifrado de un solo uso con <b>/web</b> en Telegram.</p>`
      : `<p class="muted" style="text-align:center;line-height:1.5;">Acceso blindado con cifrado AES-256-GCM.<br><br>Envía <b>/web</b> a tu bot de Telegram <b>@qrmasabot</b> desde tu móvil para obtener tu enlace de un solo uso.</p>`;

    return renderShell(
      "Acceso Privado",
      `<div class="app" style="padding:28px 16px;">
         <div class="card" style="margin-top:40px;padding:22px;">
           <div style="text-align:center;font-size:2rem;margin-bottom:8px;">🔒</div>
           <h2 style="text-align:center;font-size:1.1rem;margin:0 0 14px;">Panel Privado Móvil</h2>
           ${errorMsg ? `<div class="err">${escapeHtmlSafe(errorMsg)}</div>` : ""}
           ${formHtml}
         </div>
       </div>`
    );
  }

  function renderDashboard(data, csrfToken, toastMsg = "") {
    const maxDayVol = Math.max(1, ...data.dailyBuckets.map((b) => b.volume));
    const chartBars = data.dailyBuckets.map((b) => {
      const pct = Math.max(5, Math.round((b.volume / maxDayVol) * 100));
      return `<div class="bar-col">
        <div class="bar-val">${b.volume > 0 ? `${Math.round(b.volume)}€` : ""}</div>
        <div class="bar-fill" style="height:${pct}%"></div>
        <div class="bar-lbl">${escapeHtmlSafe(b.label)}</div>
      </div>`;
    }).join("");

    const groupRankingHtml = data.groups.length === 0
      ? `<div class="muted">Sin grupos registrados</div>`
      : data.groups.slice().sort((a, b) => b.salesVolume - a.salesVolume).map((g) => `
        <div class="row">
          <div class="row-top">
            <b>#${g.index} ${g.enabled ? "🟢" : "🔴"} ${escapeHtmlSafe(g.brandName)}</b>
            <span style="color:var(--green);font-weight:800;">+${g.salesFees.toFixed(2)} €</span>
          </div>
          <div class="muted">${g.salesCount} ventas · Vol: ${g.salesVolume.toFixed(2)} € · ${g.memberCount} miembros</div>
        </div>`).join("");

    const groupsTabHtml = data.groups.length === 0
      ? `<div class="card"><div class="muted">Todavía no hay grupos registrados.</div></div>`
      : data.groups.map((g) => `
        <div class="card">
          <div class="row-top" style="margin-bottom:6px;">
            <b>#${g.index} ${escapeHtmlSafe(g.brandName)}</b>
            <span class="pill ${g.enabled ? "ok" : "bad"}">${g.enabled ? "Activo" : "Apagado"}</span>
          </div>
          <div class="muted">WA: ${escapeHtmlSafe(g.waName)} · ${g.memberCount} miembros (${g.pendingGreetings} sin saludo)</div>
          <div class="muted" style="margin-top:4px;">⏳ Licencia: <b>${escapeHtmlSafe(g.licenseLabel)}</b> · Com: <b>${g.commissionPct}%</b></div>
          <div class="muted">👮 Admins: ${escapeHtmlSafe(g.adminsLabel)}</div>
          <div class="muted">📱 Bizum: ${escapeHtmlSafe(g.bizumsLabel)}</div>
          <div class="muted">💰 Ventas: ${g.salesCount} (${g.salesVolume.toFixed(2)} € · Com: ${g.salesFees.toFixed(2)} €)</div>
          <div class="btn-row">
            <form method="POST" action="/admin/action" style="display:inline;"><input type="hidden" name="csrf" value="${csrfToken}"><input type="hidden" name="action" value="toggle_group"><input type="hidden" name="groupIndex" value="${g.index}"><button class="btn ${g.enabled ? "btn-red" : "btn-green"}" type="submit">${g.enabled ? "🔴 Apagar" : "🟢 Activar"}</button></form>
            <form method="POST" action="/admin/action" style="display:inline;"><input type="hidden" name="csrf" value="${csrfToken}"><input type="hidden" name="action" value="lic30_group"><input type="hidden" name="groupIndex" value="${g.index}"><button class="btn btn-blue" type="submit">⏳ +30 días</button></form>
            <form method="POST" action="/admin/action" style="display:inline;"><input type="hidden" name="csrf" value="${csrfToken}"><input type="hidden" name="action" value="lic0_group"><input type="hidden" name="groupIndex" value="${g.index}"><button class="btn btn-dark" type="submit">♾️ Ilimitada</button></form>
          </div>
        </div>`).join("");

    const openEscrowsHtml = data.openEscrows.length === 0
      ? `<div class="muted">✅ No hay compras abiertas ahora mismo.</div>`
      : data.openEscrows.map((e) => `
        <div class="row searchable-sale">
          <div class="row-top">
            <b>${escapeHtmlSafe(e.id)} · ${escapeHtmlSafe(e.groupName)}</b>
            <span class="pill warn">${escapeHtmlSafe(e.status)}</span>
          </div>
          <div class="muted">🛒 ${escapeHtmlSafe(e.buyer)} → 🎟️ ${escapeHtmlSafe(e.seller)}</div>
          <div class="muted">💶 ${e.totalEur.toFixed(2)} € (${e.quantity} ent.)${e.eventName ? ` · 🎉 ${escapeHtmlSafe(e.eventName)}` : ""} · ${fmtTime(e.createdAt)}</div>
          <div class="btn-row">
            <form method="POST" action="/admin/action" style="display:inline;"><input type="hidden" name="csrf" value="${csrfToken}"><input type="hidden" name="action" value="confirm_escrow"><input type="hidden" name="escrowId" value="${escapeHtmlSafe(e.id)}"><button class="btn btn-green" type="submit">✅ Confirmar y entregar PDF</button></form>
          </div>
        </div>`).join("");

    const disputesHtml = data.disputedEscrows.length === 0
      ? ""
      : `<div class="card" style="border-color:rgba(239,68,68,0.4);">
          <div class="card-h"><h3 class="card-t">🚨 Disputas / Incidencias (${data.disputedEscrows.length})</h3></div>
          ${data.disputedEscrows.map((d) => `
            <div class="row">
              <div class="row-top"><b>${escapeHtmlSafe(d.id)} · ${escapeHtmlSafe(d.groupName)}</b><span class="pill bad">${d.totalEur.toFixed(2)} €</span></div>
              <div class="muted">🛒 ${escapeHtmlSafe(d.buyer)} → 🎟️ ${escapeHtmlSafe(d.seller)}</div>
              <div style="color:#fca5a5;font-size:.8rem;margin-top:3px;">📝 ${escapeHtmlSafe(d.reason)}</div>
            </div>`).join("")}
        </div>`;

    const allSalesHtml = data.allSales.length === 0
      ? `<div class="muted">Todavía no hay ventas completadas.</div>`
      : data.allSales.map((s) => `
        <div class="row searchable-sale">
          <div class="row-top">
            <b>${escapeHtmlSafe(s.id)} · ${escapeHtmlSafe(s.groupName)}</b>
            <span style="color:var(--green);font-weight:800;">${Number(s.totalEur || 0).toFixed(2)} €</span>
          </div>
          <div class="muted">🛒 ${escapeHtmlSafe(s.buyer)} → 🎟️ ${escapeHtmlSafe(s.seller)} (${s.quantity} ent. · Com: ${Number(s.feeEur || 0).toFixed(2)} €)</div>
          <div class="muted">${s.eventName ? `🎉 ${escapeHtmlSafe(s.eventName)} · ` : ""}${escapeHtmlSafe(s.paymentMethod || "Bizum")} · ${fmtTime(s.completedAt)}</div>
        </div>`).join("");

    const profilesHtml = data.profiles.length === 0
      ? `<div class="muted">Sin perfiles registrados aún.</div>`
      : data.profiles.map((p) => `
        <div class="row searchable-user">
          <div class="row-top">
            <b>${escapeHtmlSafe(p.name)} ${p.banned ? "🔨" : ""}</b>
            <span class="pill info">🛒${p.purchases} · 🎟️${p.sales}</span>
          </div>
          <div class="muted">📱 ${escapeHtmlSafe(p.phone)}${p.instagram ? ` · 📸 ${escapeHtmlSafe(p.instagram)}` : ""}${p.device ? ` · 💻 ${escapeHtmlSafe(p.device)}` : ""}</div>
          ${p.ratingPct !== null ? `<div class="muted">⭐ Fiabilidad: ${p.ratingPct}% (${p.ratingsPositive}👍 / ${p.ratingsNegative}⚠️)</div>` : ""}
        </div>`).join("");

    const blacklistHtml = data.blacklist.length === 0
      ? `<div class="muted">✅ Lista negra vacía.</div>`
      : data.blacklist.map((b) => `
        <div class="row searchable-user">
          <div class="row-top"><b>${escapeHtmlSafe(b.phone)} ${b.name ? `(${escapeHtmlSafe(b.name)})` : ""}</b><span class="pill bad">Baneado</span></div>
          <div class="muted">${escapeHtmlSafe(b.reason)} · ${fmtTime(b.addedAt)}</div>
        </div>`).join("");

    const secAlertsHtml = data.securityEvents.length === 0
      ? `<div class="muted">✅ Sin ataques ni intentos no autorizados.</div>`
      : data.securityEvents.map((ev) => `
        <div class="row">
          <div class="row-top"><b style="color:#fca5a5;">🚨 ${escapeHtmlSafe(ev.type)}</b><span class="muted">${fmtTime(ev.timestamp)}</span></div>
          <div class="muted">${escapeHtmlSafe(ev.source)} — ${escapeHtmlSafe(ev.details)}</div>
        </div>`).join("");

    const logsHtml = data.serverLogs.length === 0
      ? `<div class="muted">Sin logs aún.</div>`
      : data.serverLogs.map((l) => {
          const cat = l.text.includes("SECURITY") ? "sec" : (l.text.includes("COMPRA") || l.text.includes("STRIPE") ? "sales" : l.level);
          return `<div class="log-line ${escapeHtmlSafe(l.level)}" data-cat="${cat}"><span class="log-ts">${fmtTime(l.ts)}</span>${escapeHtmlSafe(l.text)}</div>`;
        }).join("");

    const body = `
    <div class="app">
      <div class="header">
        <div class="brand">
          <div class="brand-dot ${data.botStatus === "ready" ? "" : "warn"}"></div>
          <div>
            <div class="brand-name">${escapeHtmlSafe(botName)}</div>
            <div class="brand-sub">${data.botStatus === "ready" ? `🟢 +${escapeHtmlSafe(data.botPhone || "")}` : `🟡 ${escapeHtmlSafe(data.botStatus)}`} · ⏱️ ${fmtUptime(data.uptimeMs)} · ${data.memMb} MB</div>
          </div>
        </div>
        <div class="hdr-actions">
          <a class="icon-btn" href="/admin">🔄</a>
          <a class="icon-btn" href="/admin/logout">🔒</a>
        </div>
      </div>

      ${toastMsg ? `<div class="toast">✅ ${escapeHtmlSafe(toastMsg)}</div>` : ""}

      <!-- TAB 1: RESUMEN -->
      <section id="tab-home" class="page active">
        <div class="hero">
          <div class="hero-lbl">Comisiones totales ganadas</div>
          <div class="hero-val">${data.totalFeesEur.toFixed(2)} €</div>
          <div class="hero-row">
            <span>💶 Volumen: <b>${data.totalVolumeEur.toFixed(2)} €</b></span>
            <span>🎟️ Ventas: <b>${data.totalSalesCount}</b> (${data.totalTickets} ent.)</span>
          </div>
        </div>

        <div class="grid2">
          <div class="kpi"><div class="kpi-l">Hoy</div><div class="kpi-v green">${data.todayVolumeEur.toFixed(2)} €</div><div class="muted">${data.todaySalesCount} venta(s)</div></div>
          <div class="kpi"><div class="kpi-l">Últimos 7 días</div><div class="kpi-v blue">${data.weekVolumeEur.toFixed(2)} €</div><div class="muted">${data.weekSalesCount} venta(s)</div></div>
        </div>

        <div class="grid3">
          <div class="kpi"><div class="kpi-l">Abiertas</div><div class="kpi-v amber">${data.openEscrows.length}</div></div>
          <div class="kpi"><div class="kpi-l">Disputas</div><div class="kpi-v red">${data.disputedEscrows.length}</div></div>
          <div class="kpi"><div class="kpi-l">Usuarios</div><div class="kpi-v">${data.totalProfilesCount}</div></div>
        </div>

        <div class="card">
          <div class="card-h"><h3 class="card-t">📈 Ventas últimos 7 días</h3><span class="pill info">EUR</span></div>
          <div class="chart">${chartBars}</div>
        </div>

        <div class="card">
          <div class="card-h"><h3 class="card-t">🏆 Ingresos por grupo</h3><span class="pill ok">${data.groups.length} grupos</span></div>
          ${groupRankingHtml}
        </div>

        <a class="btn btn-full btn-green" href="/admin/backup">💾 Descargar Backup Completo (.json)</a>
      </section>

      <!-- TAB 2: GRUPOS -->
      <section id="tab-groups" class="page">
        ${groupsTabHtml}
      </section>

      <!-- TAB 3: COMPRAS Y VENTAS -->
      <section id="tab-sales" class="page">
        <input class="search" type="search" placeholder="🔎 Buscar CS-X, comprador, vendedor, evento..." oninput="filterList('.searchable-sale', this.value)" />
        ${disputesHtml}
        <div class="card">
          <div class="card-h"><h3 class="card-t">⏳ Compras abiertas (${data.openEscrows.length})</h3></div>
          ${openEscrowsHtml}
        </div>
        <div class="card">
          <div class="card-h"><h3 class="card-t">💰 Historial de ventas (${data.allSales.length})</h3></div>
          ${allSalesHtml}
        </div>
      </section>

      <!-- TAB 4: USUARIOS -->
      <section id="tab-users" class="page">
        <input class="search" type="search" placeholder="🔎 Buscar nombre, teléfono, @instagram..." oninput="filterList('.searchable-user', this.value)" />
        <div class="card">
          <div class="card-h"><h3 class="card-t">👥 Perfiles (${data.totalProfilesCount})</h3><span class="pill info">Top 120</span></div>
          ${profilesHtml}
        </div>
        <div class="card">
          <div class="card-h"><h3 class="card-t">🚫 Lista Negra (${data.blacklist.length})</h3></div>
          ${blacklistHtml}
        </div>
      </section>

      <!-- TAB 5: LOGS Y SISTEMA -->
      <section id="tab-logs" class="page">
        <div class="grid3">
          <div class="kpi"><div class="kpi-l">RAM</div><div class="kpi-v blue">${data.memMb} MB</div></div>
          <div class="kpi"><div class="kpi-l">PDFs únicos</div><div class="kpi-v">${data.usedTicketsCount}</div></div>
          <div class="kpi"><div class="kpi-l">Telegram</div><div class="kpi-v ${data.telegramLinked ? "green" : "amber"}">${data.telegramLinked ? "OK" : "Off"}</div></div>
        </div>
        <div class="card">
          <div class="card-h"><h3 class="card-t">🛡️ Alertas de Seguridad (${data.securityEvents.length})</h3></div>
          ${secAlertsHtml}
        </div>
        <div class="card">
          <div class="card-h"><h3 class="card-t">🖥️ Consola en Vivo (${data.serverLogs.length})</h3><span class="pill info">${escapeHtmlSafe(data.nodeVersion)}</span></div>
          <div class="chips">
            <button class="chip active" onclick="filterLogs('all', this)">Todos</button>
            <button class="chip" onclick="filterLogs('sales', this)">Compras</button>
            <button class="chip" onclick="filterLogs('sec', this)">Seguridad</button>
            <button class="chip" onclick="filterLogs('error', this)">Errores</button>
          </div>
          <div class="log-box">${logsHtml}</div>
        </div>
      </section>

      <nav class="tabbar">
        <div class="tabbar-inner">
          <button class="tab active" onclick="openTab('home', this)"><span class="ico">📊</span>Resumen</button>
          <button class="tab" onclick="openTab('groups', this)"><span class="ico">📋</span>Grupos</button>
          <button class="tab" onclick="openTab('sales', this)"><span class="ico">💳</span>Ventas</button>
          <button class="tab" onclick="openTab('users', this)"><span class="ico">👥</span>Usuarios</button>
          <button class="tab" onclick="openTab('logs', this)"><span class="ico">🖥️</span>Logs</button>
        </div>
      </nav>
    </div>

    <script>
      function openTab(id, btn) {
        document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        const el = document.getElementById('tab-' + id);
        if (el) el.classList.add('active');
        if (btn) btn.classList.add('active');
        window.scrollTo(0, 0);
      }
      function filterList(sel, q) {
        const needle = (q || '').toLowerCase().trim();
        document.querySelectorAll(sel).forEach(el => {
          el.style.display = !needle || el.textContent.toLowerCase().includes(needle) ? '' : 'none';
        });
      }
      function filterLogs(cat, btn) {
        document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        if (btn) btn.classList.add('active');
        document.querySelectorAll('.log-line').forEach(el => {
          el.style.display = (cat === 'all' || el.dataset.cat === cat) ? '' : 'none';
        });
      }
    </script>`;

    return renderShell(`Panel — ${botName}`, body);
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
        renderShell(
          "Acceso restringido",
          `<div class="app" style="padding:30px 16px;"><div class="card" style="text-align:center;margin-top:40px;"><h2>📱 Acceso exclusivo para móvil</h2><p class="muted">Este panel privado solo puede abrirse desde un teléfono autorizado.</p></div></div>`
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
        oneTimeTokens.delete(oneTimeToken);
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

    // 5) Password POST login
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
            details: "5 contraseñas incorrectas en /admin. IP bloqueada 30 min."
          });
        }
        failedLogins.set(ip, rec);
        res.writeHead(401, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderLoginPage("Contraseña incorrecta."));
      });
      return true;
    }

    // 6) Verify encrypted session cookie
    const sess = getSession(req);
    if (!sess) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderLoginPage());
      return true;
    }

    // 7) Authenticated POST actions (CSRF-protected!)
    if (urlPath === "/admin/action" && req.method === "POST") {
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        size += c.length;
        if (size <= 4096) chunks.push(c);
      });
      req.on("end", async () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        const csrf = params.get("csrf") || "";
        if (!safeEqualString(csrf, sess.csrf)) {
          res.writeHead(403, { "Content-Type": "text/plain" });
          res.end("CSRF inválido");
          return;
        }
        let msg = "Acción completada";
        if (typeof onWebAction === "function") {
          try {
            msg = await onWebAction({
              action: params.get("action") || "",
              groupIndex: params.get("groupIndex") || "",
              escrowId: params.get("escrowId") || ""
            });
          } catch (err) {
            msg = `Error: ${err.message || err}`;
          }
        }
        res.writeHead(302, { Location: `/admin?ok=${encodeURIComponent(msg)}` });
        res.end();
      });
      return true;
    }

    // 8) Authenticated backup download
    if (urlPath === "/admin/backup") {
      const backup = exportFullBackupJson();
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${backup.filename}"`
      });
      res.end(backup.buffer);
      return true;
    }

    // 9) Render full 5-tab mobile app
    const data = getDashboardData();
    const toastMsg = parsedUrl.searchParams.get("ok") || "";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(renderDashboard(data, sess.csrf, toastMsg));
    return true;
  }

  return {
    createOneTimeLoginLink,
    handleRequest
  };
}

module.exports = {
  createWebAdminHandler
};
