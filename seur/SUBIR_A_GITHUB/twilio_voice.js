const TWILIO_API_BASE = "https://api.twilio.com/2010-04-01";
const DEFAULT_TWILIO_VOICE = "Polly.Lucia";
const DEFAULT_TWILIO_LANG = "es-ES";

function getTwilioConfig() {
  const accountSid = (process.env.TWILIO_ACCOUNT_SID || "").trim();
  const apiKeySid = (process.env.TWILIO_API_KEY_SID || "").trim();
  const apiKeySecret = (process.env.TWILIO_API_KEY_SECRET || "").trim();
  const authToken = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  const phoneNumber = (process.env.TWILIO_PHONE_NUMBER || "").trim();
  const voice = (process.env.TWILIO_VOICE || DEFAULT_TWILIO_VOICE).trim() || DEFAULT_TWILIO_VOICE;
  const language = (process.env.TWILIO_LANGUAGE || DEFAULT_TWILIO_LANG).trim() || DEFAULT_TWILIO_LANG;

  const hasApiKeyAuth = Boolean(apiKeySid && apiKeySecret);
  const hasTokenAuth = Boolean(accountSid && authToken);
  const configured = Boolean(accountSid && phoneNumber && (hasApiKeyAuth || hasTokenAuth));

  return {
    accountSid,
    apiKeySid,
    apiKeySecret,
    authToken,
    phoneNumber,
    voice,
    language,
    hasApiKeyAuth,
    hasTokenAuth,
    configured
  };
}

function isTwilioConfigured() {
  return getTwilioConfig().configured;
}

function escapeXml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatToE164(phoneDigits, defaultCountryCode = "34") {
  const digits = String(phoneDigits || "").replace(/\D/g, "");
  if (!digits || digits.length < 7) return "";
  if (digits.length === 9 && defaultCountryCode) {
    return `+${String(defaultCountryCode).replace(/\D/g, "")}${digits}`;
  }
  return `+${digits}`;
}

function buildAuthHeader(cfg) {
  const user = cfg.hasApiKeyAuth ? cfg.apiKeySid : cfg.accountSid;
  const pass = cfg.hasApiKeyAuth ? cfg.apiKeySecret : cfg.authToken;
  return `Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}`;
}

/**
 * Initiates an outbound Twilio Voice call to the user's phone.
 */
async function startTwilioVoiceCall({ toPhoneDigits, defaultCountryCode = "34", voiceWebhookUrl, statusCallbackUrl }) {
  const cfg = getTwilioConfig();
  if (!cfg.configured) {
    throw new Error("Twilio no está completamente configurado (faltan TWILIO_ACCOUNT_SID y/o TWILIO_PHONE_NUMBER).");
  }

  const toE164 = formatToE164(toPhoneDigits, defaultCountryCode);
  if (!toE164) {
    throw new Error("No se pudo determinar un número de teléfono válido para llamar.");
  }

  const params = new URLSearchParams();
  params.append("To", toE164);
  params.append("From", cfg.phoneNumber);
  params.append("Url", voiceWebhookUrl);
  params.append("Method", "POST");
  params.append("StatusCallback", statusCallbackUrl);
  params.append("StatusCallbackMethod", "POST");
  params.append("StatusCallbackEvent", "completed");
  params.append("StatusCallbackEvent", "busy");
  params.append("StatusCallbackEvent", "no-answer");
  params.append("StatusCallbackEvent", "failed");
  params.append("StatusCallbackEvent", "canceled");
  params.append("Timeout", "30");

  const url = `${TWILIO_API_BASE}/Accounts/${encodeURIComponent(cfg.accountSid)}/Calls.json`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: buildAuthHeader(cfg),
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: params.toString(),
    signal: AbortSignal.timeout(15000)
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const errMsg = (data && data.message) || `Twilio HTTP ${response.status}`;
    throw new Error(errMsg);
  }

  return {
    callSid: data && data.sid ? data.sid : "",
    status: data && data.status ? data.status : "queued",
    to: toE164
  };
}

function buildGatherTwiml({ sayText, gatherActionUrl, redirectUrl, voice, language, timeoutSeconds = 6 }) {
  const cfg = getTwilioConfig();
  const v = escapeXml(voice || cfg.voice);
  const lang = escapeXml(language || cfg.language);
  const action = escapeXml(gatherActionUrl);
  const redirect = redirectUrl ? `<Redirect method="POST">${escapeXml(redirectUrl)}</Redirect>` : "";

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Response>`,
    `  <Gather input="speech" language="${lang}" speechTimeout="auto" timeout="${timeoutSeconds}" action="${action}" method="POST" bargeIn="true">`,
    sayText ? `    <Say voice="${v}" language="${lang}">${escapeXml(sayText)}</Say>` : "",
    `  </Gather>`,
    redirect ? `  ${redirect}` : "",
    `</Response>`
  ].filter(Boolean).join("\n");
}

function buildHangupTwiml({ sayText, voice, language } = {}) {
  const cfg = getTwilioConfig();
  const v = escapeXml(voice || cfg.voice);
  const lang = escapeXml(language || cfg.language);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Response>`,
    sayText ? `  <Say voice="${v}" language="${lang}">${escapeXml(sayText)}</Say>` : "",
    `  <Hangup/>`,
    `</Response>`
  ].filter(Boolean).join("\n");
}

module.exports = {
  getTwilioConfig,
  isTwilioConfigured,
  formatToE164,
  startTwilioVoiceCall,
  buildGatherTwiml,
  buildHangupTwiml
};
