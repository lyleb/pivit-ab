const { stripeClient, verifyWebhook, processWebhookEvent } = require('../billing');

// Raw body, signature checked, then the event id is stored so a repeat
// delivery does not send a second email or move the status twice.
async function handleStripeWebhook(req, res) {
  try {
    const stripe = stripeClient();
    const event = verifyWebhook(stripe, req.body, req.get('stripe-signature'));
    const result = await processWebhookEvent(event, stripe);
    res.json({ received: true, duplicate: result.duplicate === true });
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    if (status >= 500) console.error('[billing] webhook failed', err && err.message);
    const error = status === 400
      ? 'Invalid Stripe signature.'
      : (status === 503 ? 'Stripe billing is not configured.' : 'Webhook was not processed.');
    res.status(status).json({ error });
  }
}

module.exports = { handleStripeWebhook };
