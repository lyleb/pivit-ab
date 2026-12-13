// Pay-after-test billing. Off unless BILLING_ENABLED is explicitly on, and
// Checkout stays closed until the secret key and the webhook secret are both
// set. A deploy with the new code and no new variables changes nothing.

const DEFAULT_NOTIFY_EMAIL = 'info@pivitlab.com';

function flagOn(value) {
  const text = String(value == null ? '' : value).trim().toLowerCase();
  return text === 'true' || text === '1' || text === 'yes' || text === 'on';
}

function trimmed(env, name) {
  return String((env && env[name]) || '').trim();
}

function billingEnabled(env = process.env) {
  return flagOn(env && env.BILLING_ENABLED);
}

// Master switch for every user-facing billing surface. Unset is off.
// BILLING_ENABLED still decides whether Checkout itself is open, and only
// matters once this is on. Turning this on restores the behaviour on main.
function isBillingEnabled(env = process.env) {
  return flagOn(env && env.PIVIT_BILLING_ENABLED);
}

function stripeSecret(env = process.env) {
  return trimmed(env, 'STRIPE_SECRET_KEY');
}

function publishableKey(env = process.env) {
  return trimmed(env, 'STRIPE_PUBLISHABLE_KEY');
}

function webhookSecret(env = process.env) {
  return trimmed(env, 'STRIPE_WEBHOOK_SECRET');
}

function vatTaxRateId(env = process.env) {
  return trimmed(env, 'VAT_TAX_RATE_ID');
}

function billingNotifyEmail(env = process.env) {
  return trimmed(env, 'BILLING_NOTIFY_EMAIL') || DEFAULT_NOTIFY_EMAIL;
}

// Hosted Checkout needs the secret key. The webhook secret is required too,
// so a saved card is recorded from Stripe rather than from the return page.
function checkoutReady(env = process.env) {
  return billingEnabled(env) && !!stripeSecret(env) && !!webhookSecret(env);
}

// Secret-key prefix only. Publishable keys are not a mode signal. An
// unrecognised prefix is empty so the boot check leaves stored ids alone.
function stripeModeFromSecret(secret) {
  const key = String(secret || '').trim();
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test';
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live';
  return '';
}

module.exports = {
  DEFAULT_NOTIFY_EMAIL,
  flagOn,
  billingEnabled,
  isBillingEnabled,
  stripeSecret,
  publishableKey,
  webhookSecret,
  vatTaxRateId,
  billingNotifyEmail,
  checkoutReady,
  stripeModeFromSecret,
};
