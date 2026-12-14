const crypto = require("crypto");

const REDSYS_URLS = {
  prod: "https://sis.redsys.es/sis/realizarPago",
  test: "https://sis-t.redsys.es:25443/sis/realizarPago"
};

function isRedsysConfigured(redsysCfg) {
  return Boolean(
    redsysCfg &&
    String(redsysCfg.merchantCode || "").trim() &&
    String(redsysCfg.secretKey || "").trim()
  );
}

function getRedsysUrl(env = "prod") {
  return String(env || "prod").toLowerCase() === "test" ? REDSYS_URLS.test : REDSYS_URLS.prod;
}

/**
 * Generates a Redsys-compliant DS_MERCHANT_ORDER (4-12 alphanumeric chars, first 4 must be digits).
 */
function generateRedsysOrder(escrowId = "") {
  const digitsPart = String(Date.now()).slice(-8); // 8 digits
  const suffix = String(escrowId || "")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(-4)
    .toUpperCase()
    .padStart(4, "0");
  return `${digitsPart}${suffix}`.slice(0, 12);
}

/**
 * Diversifies the Base64 Redsys secret key with DS_MERCHANT_ORDER using 3DES-CBC (zero IV, zero padding).
 */
function encryptOrder3DES(order, secretKeyBase64) {
  const keyBuf = Buffer.from(String(secretKeyBase64 || "").trim(), "base64");
  if (keyBuf.length !== 24) {
    throw new Error(`Clave secreta Redsys inválida (se esperan 24 bytes decodificados en Base64, recibidos ${keyBuf.length}).`);
  }
  const orderBuf = Buffer.from(String(order), "utf8");
  const paddedLen = Math.ceil(orderBuf.length / 8) * 8 || 8;
  const padded = Buffer.alloc(paddedLen, 0);
  orderBuf.copy(padded);

  const iv = Buffer.alloc(8, 0);
  const cipher = crypto.createCipheriv("des-ede3-cbc", keyBuf, iv);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(padded), cipher.final()]);
}

function computeRedsysSignature(merchantParamsBase64, order, secretKeyBase64) {
  const diversifiedKey = encryptOrder3DES(order, secretKeyBase64);
  return crypto
    .createHmac("sha256", diversifiedKey)
    .update(merchantParamsBase64, "utf8")
    .digest("base64");
}

function normalizeBase64(b64) {
  let s = String(b64 || "").trim().replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4 !== 0) s += "=";
  return s;
}

/**
 * Builds the signed Redsys POST form payload for an escrow payment.
 */
function buildRedsysPaymentPayload({ escrow, redsysCfg, baseUrl, brandName }) {
  if (!isRedsysConfigured(redsysCfg)) {
    throw new Error("Redsys no está configurado para este grupo.");
  }

  const pricing = escrow.pricing || { totalCents: 0, totalEur: 0 };
  const amountCents = pricing.totalCents || Math.round((pricing.totalEur || 0) * 100);
  if (!amountCents || amountCents < 100) {
    throw new Error("Importe inválido para Redsys.");
  }

  const order = escrow.redsysOrder || generateRedsysOrder(escrow.id);
  const cleanBaseUrl = String(baseUrl || "").replace(/\/+$/, "");
  const cleanBrand = String(brandName || escrow.sourceGroupName || "Compra Segura").slice(0, 25);
  const qty = escrow.quantity || 1;
  const description = `${qty} entrada${qty > 1 ? "s" : ""} ${cleanBrand} (${escrow.id})`.slice(0, 125);

  const merchantParams = {
    DS_MERCHANT_AMOUNT: String(amountCents),
    DS_MERCHANT_ORDER: order,
    DS_MERCHANT_MERCHANTCODE: String(redsysCfg.merchantCode).trim(),
    DS_MERCHANT_CURRENCY: "978",
    DS_MERCHANT_TRANSACTIONTYPE: "0",
    DS_MERCHANT_TERMINAL: String(redsysCfg.terminal || "001").trim().padStart(3, "0"),
    DS_MERCHANT_MERCHANTURL: `${cleanBaseUrl}/redsys-webhook`,
    DS_MERCHANT_URLOK: `${cleanBaseUrl}/redsys-ok?escrow=${encodeURIComponent(escrow.id)}`,
    DS_MERCHANT_URLKO: `${cleanBaseUrl}/pago-cancelado?escrow=${encodeURIComponent(escrow.id)}`,
    DS_MERCHANT_MERCHANTNAME: cleanBrand,
    DS_MERCHANT_PRODUCTDESCRIPTION: description,
    DS_MERCHANT_MERCHANTDATA: escrow.id
  };

  const merchantParametersB64 = Buffer.from(JSON.stringify(merchantParams), "utf8").toString("base64");
  const signature = computeRedsysSignature(merchantParametersB64, order, redsysCfg.secretKey);

  return {
    actionUrl: getRedsysUrl(redsysCfg.env),
    order,
    Ds_SignatureVersion: "HMAC_SHA256_V1",
    Ds_MerchantParameters: merchantParametersB64,
    Ds_Signature: signature
  };
}

/**
 * Decodes Ds_MerchantParameters from a Redsys webhook notification.
 */
function decodeRedsysParameters(merchantParametersB64) {
  const jsonStr = Buffer.from(normalizeBase64(merchantParametersB64), "base64").toString("utf8");
  return JSON.parse(jsonStr);
}

/**
 * Verifies a Redsys webhook signature and checks whether the response code is authorized (0000-0099).
 */
function verifyRedsysNotification({ merchantParametersB64, signatureB64, secretKeyBase64 }) {
  const params = decodeRedsysParameters(merchantParametersB64);
  const order = params.Ds_Order || params.DS_ORDER || "";
  if (!order) {
    return { valid: false, authorized: false, params, reason: "Falta Ds_Order" };
  }

  const expected = normalizeBase64(computeRedsysSignature(merchantParametersB64, order, secretKeyBase64));
  const received = normalizeBase64(signatureB64);

  const bufA = Buffer.from(expected, "utf8");
  const bufB = Buffer.from(received, "utf8");
  const sigMatches = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);

  const responseCode = Number(params.Ds_Response ?? params.DS_RESPONSE ?? 9999);
  const authorized = sigMatches && Number.isFinite(responseCode) && responseCode >= 0 && responseCode <= 99;

  return {
    valid: sigMatches,
    authorized,
    responseCode,
    order,
    escrowId: decodeURIComponent(String(params.Ds_MerchantData || params.DS_MERCHANTDATA || "")).trim().toUpperCase(),
    params
  };
}

module.exports = {
  isRedsysConfigured,
  getRedsysUrl,
  generateRedsysOrder,
  buildRedsysPaymentPayload,
  decodeRedsysParameters,
  verifyRedsysNotification
};
