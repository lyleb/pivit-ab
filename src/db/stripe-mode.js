// Migration 030. One row remembers whether the last boot saw a test or live
// Stripe secret. The comparison itself runs on every boot, not in this
// migration, so a later key swap still clears sandbox ids.
// Stays out of schema.sql: version 000 is already recorded and does not run again.

async function applyStripeMode(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

module.exports = { applyStripeMode };
