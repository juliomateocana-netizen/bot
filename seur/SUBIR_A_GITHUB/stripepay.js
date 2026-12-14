const STRIPE_API_BASE = "https://api.stripe.com/v1";

function getStripeKey() {
  return (process.env.STRIPE_SECRET_KEY || "").trim();
}

function getPublicBaseUrl() {
  return (
    process.env.PUBLIC_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    "https://bot-dqmi.onrender.com"
  ).replace(/\/+$/, "");
}

function parsePriceEur(raw) {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw)
    .replace(/€/g, "")
    .replace(/eur/gi, "")
    .replace(/,/g, ".")
    .trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val < 1 || val > 2000) return null;
  return Math.round(val * 100) / 100;
}

function calculateCommission(basePriceEur, feeRate = 0.1) {
  const baseCents = Math.round(basePriceEur * 100);
  const feeCents = Math.round(baseCents * feeRate);
  const totalCents = baseCents + feeCents;
  return {
    baseCents,
    feeCents,
    totalCents,
    basePriceEur: baseCents / 100,
    feeEur: feeCents / 100,
    totalEur: totalCents / 100
  };
}

/**
 * Creates a Stripe Checkout Session with base ticket price + 10% commission.
 */
async function createEscrowCheckoutSession({ escrow, basePriceEur }) {
  const apiKey = getStripeKey();
  if (!apiKey) {
    throw new Error("Falta la variable de entorno STRIPE_SECRET_KEY en Render.");
  }

  const pricing = calculateCommission(basePriceEur, 0.1);
  const baseUrl = getPublicBaseUrl();

  const params = new URLSearchParams();
  params.append("mode", "payment");
  params.append("success_url", `${baseUrl}/pago-ok?session_id={CHECKOUT_SESSION_ID}&escrow=${encodeURIComponent(escrow.id)}`);
  params.append("cancel_url", `${baseUrl}/pago-cancelado?escrow=${encodeURIComponent(escrow.id)}`);

  const qty = escrow.quantity || 1;
  const brand = (escrow.brandName || escrow.sourceGroupName || "Compra Segura").trim();
  const ticketLabel = qty > 1
    ? `${qty} entradas ${brand} (${escrow.id})`
    : `Entrada ${brand} (${escrow.id})`;

  // Line item 1: Ticket price
  params.append("line_items[0][price_data][currency]", "eur");
  params.append("line_items[0][price_data][unit_amount]", String(pricing.baseCents));
  params.append("line_items[0][price_data][product_data][name]", ticketLabel);
  params.append("line_items[0][quantity]", "1");

  // Line item 2: 10% Compra Segura fee
  params.append("line_items[1][price_data][currency]", "eur");
  params.append("line_items[1][price_data][unit_amount]", String(pricing.feeCents));
  params.append("line_items[1][price_data][product_data][name]", "Comisión Compra Segura (10%)");
  params.append("line_items[1][quantity]", "1");

  // Metadata for tracking
  params.append("metadata[escrowId]", escrow.id);
  params.append("metadata[buyerPhone]", escrow.buyer.phone || escrow.buyer.key || "");
  params.append("metadata[sellerPhone]", escrow.seller.phone || escrow.seller.key || "");
  params.append("metadata[basePriceEur]", pricing.basePriceEur.toFixed(2));
  params.append("metadata[feeEur]", pricing.feeEur.toFixed(2));

  const response = await fetch(`${STRIPE_API_BASE}/checkout/sessions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: params.toString()
  });

  const data = await response.json();
  if (!response.ok) {
    const errMsg = (data && data.error && data.error.message) || `Stripe HTTP ${response.status}`;
    throw new Error(errMsg);
  }

  return {
    sessionId: data.id,
    url: data.url,
    pricing
  };
}

/**
 * Retrieves a Stripe Checkout Session to verify payment_status === "paid".
 */
async function getCheckoutSession(sessionId) {
  const apiKey = getStripeKey();
  if (!apiKey || !sessionId) return null;

  const response = await fetch(`${STRIPE_API_BASE}/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`
    }
  });

  if (!response.ok) return null;
  return await response.json();
}

module.exports = {
  getStripeKey,
  getPublicBaseUrl,
  parsePriceEur,
  calculateCommission,
  createEscrowCheckoutSession,
  getCheckoutSession
};
