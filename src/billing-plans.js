// Prices are excluding VAT. The figures match the homepage: Getting going
// from £119, Going places from £229. The quoted price is that starting
// figure. Lyle can invoice a different amount after the test.

const crypto = require('crypto');

const PLANS = {
  getting_going: {
    id: 'getting_going',
    name: 'Getting going',
    pricePence: 11900,
    priceLabel: '£119',
    detail: '1,000 to 1,500 visits a week, up to 2 months',
  },
  going_places: {
    id: 'going_places',
    name: 'Going places',
    pricePence: 22900,
    priceLabel: '£229',
    detail: '2,000+ visits a week, up to 2 months',
  },
};

const PAID_PLAN_IDS = ['getting_going', 'going_places'];
const CARD_WARN_DAYS = 30;
const QUOTE_ADDRESS = 'info@pivitlab.com';
const MIN_INVOICE_PENCE = 30;
const MAX_INVOICE_PENCE = 10000000;

function planById(id) {
  return PLANS[id] || null;
}

function isPaidPlan(id) {
  return !!PLANS[id];
}

function formatPounds(pence) {
  if (pence == null || pence === '') return '';
  const amount = Number(pence);
  if (!Number.isInteger(amount)) return '';
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(amount / 100);
}

// Metadata value Lyle can read in the Stripe Dashboard. Pounds, excl. VAT.
function quotedPriceMetadata(pence) {
  const amount = Number(pence);
  if (!Number.isInteger(amount) || amount < 0) return '';
  return (amount / 100).toFixed(2);
}

function consentLine(plan) {
  return `We'll charge this card once after your test finishes, for ${plan.name} (from ${plan.priceLabel} excl. VAT; VAT added if applicable). If pivitlab can't run on your site we won't charge and will remove your card.`;
}

function quoteSubject(plan) {
  return `Quote request: ${plan.name} (from ${plan.priceLabel} excl. VAT)`;
}

function quoteBody({ plan, userName, userEmail, site }) {
  const lines = [
    `Plan: ${plan.name}`,
    `Price: from ${plan.priceLabel} excl. VAT`,
    `Name: ${String(userName || '').trim()}`,
    `Email: ${String(userEmail || '').trim()}`,
  ];
  const where = String(site || '').trim();
  if (where) lines.push(`Site: ${where}`);
  return lines.join('\n');
}

function quoteMailto(opts) {
  return `mailto:${QUOTE_ADDRESS}?subject=${encodeURIComponent(quoteSubject(opts.plan))}&body=${encodeURIComponent(quoteBody(opts))}`;
}

function cardExpiringSoon(month, year, now) {
  const m = Number(month);
  const y = Number(year);
  if (!Number.isInteger(m) || m < 1 || m > 12) return false;
  if (!Number.isInteger(y) || y < 2000 || y > 9999) return false;
  const at = now instanceof Date ? now : new Date();
  // Valid through the last calendar day of the expiry month.
  const lastDay = Date.UTC(y, m, 0);
  const today = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  const days = (lastDay - today) / (24 * 60 * 60 * 1000);
  return days <= CARD_WARN_DAYS;
}

function integrationIdentifier(bytes) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  const source = bytes || crypto.randomBytes(8);
  let suffix = '';
  for (let i = 0; i < 8; i += 1) suffix += alphabet[source[i] % 26];
  return `pivitlab_setup_${suffix}`;
}

// Checkout in setup mode validates the card and does not charge it.
// payment_method_types is omitted so Stripe can choose the methods.
// usage off_session is set on setup_intent_data. stripe-node 23's Checkout
// types no longer list that field; the caller retries without it and sets
// usage on the SetupIntent, which is where the current API documents it.
// setup_credential_usage unscheduled is applied on that SetupIntent update.
function checkoutSessionParams({ customerId, experimentId, plan, origin, identifier }) {
  return {
    mode: 'setup',
    currency: 'gbp',
    customer: customerId,
    client_reference_id: experimentId,
    success_url: `${origin}/index.html?billing=card#experiment/${experimentId}`,
    cancel_url: `${origin}/index.html?billing=cancel#experiment/${experimentId}`,
    billing_address_collection: 'required',
    customer_update: { address: 'auto' },
    metadata: {
      test_id: experimentId,
      plan: plan.id,
      quoted_price: quotedPriceMetadata(plan.pricePence),
    },
    setup_intent_data: {
      usage: 'off_session',
      description: `${plan.name} card for a later charge`,
      metadata: {
        test_id: experimentId,
        plan: plan.id,
        quoted_price: quotedPriceMetadata(plan.pricePence),
      },
    },
    integration_identifier: identifier || integrationIdentifier(),
    expand: ['setup_intent'],
  };
}

function setupIntentOffSessionUpdate() {
  return {
    usage: 'off_session',
    payment_method_options: {
      card: {
        setup_credential_usage: 'unscheduled',
      },
    },
  };
}

function lineDescription(planName, testName) {
  return `${planName} — ${testName}`;
}

function invoiceCreateParams({ customerId, paymentMethodId, experiment, taxRateId }) {
  const params = {
    customer: customerId,
    collection_method: 'charge_automatically',
    auto_advance: true,
    pending_invoice_items_behavior: 'exclude',
    default_payment_method: paymentMethodId,
    metadata: {
      test_id: experiment.id,
      plan: experiment.billing_plan,
      quoted_price: quotedPriceMetadata(experiment.quoted_price_pence),
    },
  };
  if (taxRateId) params.default_tax_rates = [taxRateId];
  return params;
}

function invoiceItemParams({ customerId, invoiceId, amountPence, description, experiment }) {
  return {
    customer: customerId,
    invoice: invoiceId,
    amount: amountPence,
    currency: 'gbp',
    description,
    metadata: {
      test_id: experiment.id,
      plan: experiment.billing_plan,
      quoted_price: quotedPriceMetadata(experiment.quoted_price_pence),
    },
  };
}

function normaliseInvoicePence(value, fallback) {
  const raw = value == null || value === '' ? fallback : value;
  const amount = Number(raw);
  if (!Number.isInteger(amount)) return { ok: false, error: 'Enter the amount in pence, as a whole number.' };
  if (amount < MIN_INVOICE_PENCE) return { ok: false, error: 'The amount is below the smallest charge Stripe will take.' };
  if (amount > MAX_INVOICE_PENCE) return { ok: false, error: 'That amount is above the £100,000 limit. Email info@pivitlab.com to arrange it.' };
  return { ok: true, amount };
}

function invoiceIdempotencyKey(experiment) {
  // The first invoice uses invoice:{testId}. After a void, the stored invoice
  // id is kept and the status returns to card_on_file, so a replacement uses
  // a different key and does not replay the voided invoice.
  if (
    experiment.stripe_invoice_id
    && experiment.billing_status === 'card_on_file'
  ) {
    return `invoice:${experiment.id}:${experiment.stripe_invoice_id}`;
  }
  return `invoice:${experiment.id}`;
}

module.exports = {
  PLANS,
  PAID_PLAN_IDS,
  CARD_WARN_DAYS,
  QUOTE_ADDRESS,
  MIN_INVOICE_PENCE,
  MAX_INVOICE_PENCE,
  planById,
  isPaidPlan,
  formatPounds,
  quotedPriceMetadata,
  consentLine,
  quoteSubject,
  quoteBody,
  quoteMailto,
  cardExpiringSoon,
  integrationIdentifier,
  checkoutSessionParams,
  setupIntentOffSessionUpdate,
  lineDescription,
  invoiceCreateParams,
  invoiceItemParams,
  normaliseInvoicePence,
  invoiceIdempotencyKey,
};
