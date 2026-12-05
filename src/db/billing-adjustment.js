// Migration 030. Keep the Stripe invoice id on a refund or credit note.
// Nullable, so a refund that cannot be matched is still recorded.

async function applyBillingAdjustment(client) {
  await client.query(`
    ALTER TABLE billing_adjustments
      ADD COLUMN IF NOT EXISTS invoice_id TEXT
  `);
}

module.exports = { applyBillingAdjustment };
