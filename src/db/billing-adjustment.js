// Migration 031. Keep the Stripe invoice id on a refund or credit note.
// Nullable, so a refund that cannot be matched is still recorded.
// Stays out of schema.sql: version 000 is already recorded and does not run again.

async function applyBillingAdjustment(client) {
  await client.query(`
    ALTER TABLE billing_adjustments
      ADD COLUMN IF NOT EXISTS invoice_id TEXT
  `);
}

module.exports = { applyBillingAdjustment };
