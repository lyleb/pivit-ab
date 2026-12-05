// stripe-node 23 exports the client class as Stripe. `new Stripe(key)` is
// the StripeClient instance. Do not assign a global key.

const Stripe = require('stripe');

function createStripeClient(secretKey) {
  const key = String(secretKey || '').trim();
  if (!key) return null;
  return new Stripe(key);
}

module.exports = { createStripeClient, Stripe };
