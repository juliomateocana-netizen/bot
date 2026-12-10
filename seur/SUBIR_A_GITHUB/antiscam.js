const { formatDuration, formatDate } = require("./store");

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const DEFAULT_WHATSAPP_ABOUTS = [
  "hey there! i am using whatsapp.",
  "¡hola! estoy usando whatsapp.",
  "hola! estoy usando whatsapp.",
  "available",
  "disponible",
  "at school",
  "en la escuela"
];

const SELLING_PATTERNS = [
  /\bvend[eo]\b/i,
  /\bentrad(a|as)\b/i,
  /\bticket(s)?\b/i,
  /\babon(o|os)\b/i,
  /\bpulser(a|as)\b/i,
  /\bpas(e|es)\b/i,
  /\breservad(o|os|a|as)\b/i,
  /\bmes(a|as)\s+vip\b/i,
  /\bdisponibl(e|es)\b/i,
  /\bsobr(a|an)\s+\d*\s*entrad/i,
  /\binteresad(o|a|os|as)\s*(al\s*)?(md|dm|priv|privado)/i
];

const HIGH_RISK_PAYMENT_PATTERNS = [
  { regex: /\bsolo\s+bizum\b/i, label: "Solo Bizum" },
  { regex: /\bpago\s+(por\s+)?adelantado\b/i, label: "Pago por adelantado" },
  { regex: /\bsin\s+entrega\s+en\s+mano\b/i, label: "Sin entrega en mano" },
  { regex: /\bpaypal\s+(amigos|familiares)\b/i, label: "PayPal sin protección" },
  { regex: /\b(paysafecard|tarjeta\s+regalo|gift\s*card|cripto|usdt|binance)\b/i, label: "Pago no rastreable" },
  { regex: /\b(urgente|solo\s+hoy|ahora\s+mismo|me\s+urge\s+vender)\b/i, label: "Mete prisa" }
];

const SUSPICIOUS_LINK_PATTERNS = [
  /\b(?:https?:\/\/)?(bit\.ly|tinyurl\.com|t\.co|cutt\.ly|rb\.gy|shorturl\.at|linktr\.ee)\/\S+/i,
  /\b(?:https?:\/\/)?(t\.me|telegram\.me)\/\S+/i,
  /\b(?:https?:\/\/)?wa\.me\/\d+/i
];

const SUSPICIOUS_NAME_PATTERNS = [
  /^\W+$/,
  /^\d+$/,
  /\b(entradas?|tickets?|ventas?|reventa|oficial|soporte|admin)\b/i
];

function analyzeMember({
  memberRecord,
  participant,
  contactInfo = {},
  defaultCountryCode = "34",
  now = Date.now()
}) {
  const phone = (participant && participant.phone) || (memberRecord && memberRecord.phone) || "";
  const name = (participant && participant.name) || (memberRecord && memberRecord.name) || "";
  const joinedAt = memberRecord && memberRecord.joinedAt ? memberRecord.joinedAt : now;
  const exactJoin = Boolean(memberRecord && memberRecord.exact);
  const joinType = (memberRecord && memberRecord.joinType) || "sync";
  const invitedBy = (memberRecord && memberRecord.invitedBy) || "";
  const rejoinCount = (memberRecord && memberRecord.rejoinCount) || 0;
  const messageCount = (memberRecord && memberRecord.messageCount) || 0;
  const reports = (memberRecord && Array.isArray(memberRecord.reports)) ? memberRecord.reports : [];
  const fakeTicketAttempts = (memberRecord && memberRecord.fakeTicketAttempts) || 0;
  const verified = Boolean(memberRecord && memberRecord.verified);

  const ageInGroupMs = Math.max(0, now - joinedAt);
  const flags = [];
  const positives = [];
  let score = 0;

  if (fakeTicketAttempts > 0) {
    // Small auto-report on first attempt (+15), scaling up if repeated
    const fakePenalty = Math.min(60, 15 + (fakeTicketAttempts - 1) * 8);
    score += fakePenalty;
    flags.push(
      fakeTicketAttempts === 1
        ? "📄 Auto-reporte: falsificación de entrada (1 intento)"
        : `🚨 Falsificación reiterada (${fakeTicketAttempts} intentos)`
    );
  }

  if (reports.length >= 2) {
    score += 60;
    flags.push(`🚨 *${reports.length} reportes*`);
  } else if (reports.length === 1) {
    score += 35;
    flags.push(`⚠️ 1 reporte ("${reports[0].reason}")`);
  }

  if (exactJoin) {
    if (ageInGroupMs < 24 * HOUR_MS) {
      score += 25;
      flags.push(`🆕 Entró hace <24h (${formatDuration(ageInGroupMs)})`);
    } else if (ageInGroupMs < 72 * HOUR_MS) {
      score += 15;
      flags.push(`🕒 Entró hace <3 días (${formatDuration(ageInGroupMs)})`);
    } else if (ageInGroupMs >= 30 * DAY_MS) {
      positives.push(`+${Math.floor(ageInGroupMs / (30 * DAY_MS))} mes en el grupo`);
    }
  }

  if (contactInfo.hasProfilePic === false) {
    score += 20;
    flags.push("👤 Sin foto de perfil");
  } else if (contactInfo.hasProfilePic === true) {
    positives.push("Tiene foto");
  }

  if (typeof contactInfo.about === "string") {
    const cleanAbout = contactInfo.about.trim().toLowerCase();
    if (!cleanAbout || DEFAULT_WHATSAPP_ABOUTS.includes(cleanAbout)) {
      score += 10;
      flags.push("📝 Estado vacío/por defecto");
    }
  }

  if (defaultCountryCode && phone && !phone.startsWith(defaultCountryCode)) {
    score += 20;
    flags.push(`🌍 Prefijo extranjero (+${phone.slice(0, 3)})`);
  }

  if (joinType === "invite" || joinType === "linked_group_join") {
    score += 10;
    flags.push("🔗 Entró por enlace");
  } else if (invitedBy) {
    positives.push("Invitado por un miembro");
  }

  if (rejoinCount >= 1) {
    score += 15;
    flags.push(`🔄 Reingresó ${rejoinCount}x`);
  }

  if (exactJoin && ageInGroupMs < 7 * DAY_MS && messageCount <= 2) {
    score += 10;
    flags.push(`💬 Poca actividad (${messageCount} msgs)`);
  } else if (messageCount >= 15) {
    positives.push(`Activo (${messageCount} msgs)`);
  }

  const trimmedName = name.trim();
  if (!trimmedName || SUSPICIOUS_NAME_PATTERNS.some((rx) => rx.test(trimmedName))) {
    score += 10;
    flags.push("🏷️ Nombre sospechoso/vacío");
  }

  if (verified) {
    positives.unshift("✅ Verificado por admins");
    score = Math.max(0, score - 50);
  }

  score = Math.min(100, Math.max(0, score));

  let level = "BAJO";
  let emoji = "🟢";
  if (verified && reports.length === 0) {
    level = "VERIFICADO";
    emoji = "✅";
  } else if (score >= 65 || reports.length >= 2) {
    level = "CRÍTICO";
    emoji = "🔴";
  } else if (score >= 45) {
    level = "ALTO";
    emoji = "🟠";
  } else if (score >= 25) {
    level = "MEDIO";
    emoji = "🟡";
  }

  return {
    score,
    level,
    emoji,
    verified,
    flags,
    positives,
    reports,
    ageInGroupMs,
    joinedAt,
    exactJoin,
    messageCount,
    isFreshAccountSuspect:
      (exactJoin && ageInGroupMs < 72 * HOUR_MS) ||
      (contactInfo.hasProfilePic === false && score >= 25)
  };
}

function detectSuspiciousMessage(text) {
  const body = String(text || "").trim();
  if (!body || body.length < 6) {
    return { isSelling: false, hasScamKeywords: false, hasSuspiciousLink: false, matchedReasons: [] };
  }

  const isSelling = SELLING_PATTERNS.some((rx) => rx.test(body));
  const matchedReasons = [];

  for (const item of HIGH_RISK_PAYMENT_PATTERNS) {
    if (item.regex.test(body)) {
      matchedReasons.push(item.label);
    }
  }

  const hasSuspiciousLink = SUSPICIOUS_LINK_PATTERNS.some((rx) => rx.test(body));
  if (hasSuspiciousLink) {
    matchedReasons.push("Enlace sospechoso");
  }

  return {
    isSelling,
    hasScamKeywords: matchedReasons.length > 0,
    hasSuspiciousLink,
    matchedReasons
  };
}

function formatRiskReport({ displayName, analysis }) {
  const elapsedText = formatDuration(analysis.ageInGroupMs);
  const dateText = formatDate(analysis.joinedAt);
  const timeLabel = analysis.exactJoin ? `${elapsedText} (${dateText})` : `≥ ${elapsedText}`;

  const lines = [
    `🛡️ *${displayName}*`,
    `${analysis.emoji} Riesgo: *${analysis.level}* (${analysis.score}/100) | ⏱️ ${timeLabel}`
  ];

  if (analysis.flags.length > 0) {
    lines.push(`🚩 ${analysis.flags.join(" · ")}`);
  } else {
    lines.push("✅ Sin alertas detectadas.");
  }

  if (analysis.positives.length > 0) {
    lines.push(`👍 ${analysis.positives.join(" · ")}`);
  }

  if (analysis.level === "ALTO" || analysis.level === "CRÍTICO") {
    lines.push("⚠️ Usa *!compra @usuario* para comprar seguro.");
  }

  return lines.join("\n");
}

function buildHelpMessage(groupName = "Masa Universitaria") {
  return [
    `🎟️ *${groupName}* — Comandos rápidos:`,
    `• *!compra @user* — Compra segura`,
    `• *!estafa @user* — Comprobar estafador`,
    `• *!tiempo <tel/@user>* — Antigüedad`,
    `• *!yo* — Tus invitados`,
    `• *!nuevos* · *!sospechosos* · *!reportar @user*`,
    `_(Admins: !fiable / !limpiar)_`
  ].join("\n");
}

module.exports = {
  HOUR_MS,
  DAY_MS,
  analyzeMember,
  detectSuspiciousMessage,
  formatRiskReport,
  buildHelpMessage
};
