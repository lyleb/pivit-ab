// On boot, compare the secret key's mode with the mode stored in app_settings.
// Test customers, cards, invoices, and webhook event ids do not exist in live
// mode (and the reverse). Clear them in one transaction, then record the mode.
// No secret key means do nothing, including when billing is switched off.

const db = require('./db');
const { stripeSecret, stripeModeFromSecret } = require('./billing-config');

const STRIPE_MODE_KEY = 'stripe_mode';
// Migration uses 814021. This lock only covers the mode check.
const MODE_LOCK_KEY = 814022;

async function readStoredMode(client) {
  const { rows } = await client.query(
    `SELECT value FROM app_settings WHERE key = $1`,
    [STRIPE_MODE_KEY]
  );
  return rows[0] ? String(rows[0].value) : '';
}

async function writeStoredMode(client, mode) {
  await client.query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = now()`,
    [STRIPE_MODE_KEY, mode]
  );
}

async function hasStripeModeData(client) {
  const { rows } = await client.query(`
    SELECT
      EXISTS (
        SELECT 1 FROM accounts WHERE stripe_customer_id IS NOT NULL
      ) AS customers,
      EXISTS (
        SELECT 1 FROM experiments
        WHERE stripe_payment_method_id IS NOT NULL
           OR stripe_invoice_id IS NOT NULL
           OR checkout_session_id IS NOT NULL
           OR card_brand IS NOT NULL
           OR card_last4 IS NOT NULL
           OR card_exp_month IS NOT NULL
           OR card_exp_year IS NOT NULL
           OR billing_status IN ('awaiting_card', 'card_on_file')
      ) AS tests,
      EXISTS (SELECT 1 FROM stripe_events) AS events
  `);
  const row = rows[0] || {};
  return !!(row.customers || row.tests || row.events);
}

// awaiting_card and card_on_file go back to none so the Plan and card step
// shows again. invoiced, paid, payment_failed, and closed_no_charge keep
// their status for the Billing page. Stripe ids and card fields are cleared
// on every status. Plans, prices, and the free-test flag are not touched.
async function clearStripeModeData(client) {
  const customers = await client.query(`
    UPDATE accounts
    SET stripe_customer_id = NULL
    WHERE stripe_customer_id IS NOT NULL
  `);
  const tests = await client.query(`
    UPDATE experiments
    SET stripe_payment_method_id = NULL,
        stripe_invoice_id = NULL,
        checkout_session_id = NULL,
        card_brand = NULL,
        card_last4 = NULL,
        card_exp_month = NULL,
        card_exp_year = NULL,
        billing_status = CASE
          WHEN billing_status IN ('awaiting_card', 'card_on_file')
            THEN 'none'::public.billing_status
          ELSE billing_status
        END
    WHERE stripe_payment_method_id IS NOT NULL
       OR stripe_invoice_id IS NOT NULL
       OR checkout_session_id IS NOT NULL
       OR card_brand IS NOT NULL
       OR card_last4 IS NOT NULL
       OR card_exp_month IS NOT NULL
       OR card_exp_year IS NOT NULL
       OR billing_status IN ('awaiting_card', 'card_on_file')
  `);
  await client.query('DELETE FROM stripe_events');
  return {
    customers: customers.rowCount,
    tests: tests.rowCount,
  };
}

async function reconcileStripeMode(env = process.env) {
  const secret = stripeSecret(env);
  if (!secret) return { action: 'skipped', reason: 'no-key' };
  const mode = stripeModeFromSecret(secret);
  if (!mode) {
    console.warn('[billing] STRIPE_SECRET_KEY prefix is not sk_test_, rk_test_, sk_live_ or rk_live_. Stored Stripe ids were left unchanged.');
    return { action: 'skipped', reason: 'unknown-prefix' };
  }

  const client = await db.pool.connect();
  let outcome = null;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [MODE_LOCK_KEY]);
    const stored = await readStoredMode(client);
    if (stored === mode) {
      outcome = { action: 'unchanged', mode };
    } else {
      const modeChanged = stored === 'test' || stored === 'live';
      const liveWithSandboxData = !stored && mode === 'live' && await hasStripeModeData(client);
      if (!modeChanged && !liveWithSandboxData) {
        await writeStoredMode(client, mode);
        outcome = { action: 'recorded', mode };
      } else {
        const from = stored || 'test';
        const counts = await clearStripeModeData(client);
        await writeStoredMode(client, mode);
        outcome = {
          action: 'cleared',
          from,
          mode,
          customers: counts.customers,
          tests: counts.tests,
        };
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* already failing */ }
    throw err;
  } finally {
    client.release();
  }

  if (outcome.action === 'recorded') {
    console.log(`[billing] Stripe mode recorded: ${outcome.mode}.`);
  } else if (outcome.action === 'cleared') {
    console.log(`[billing] Stripe mode changed ${outcome.from} -> ${outcome.mode}: cleared ${outcome.customers} customers, ${outcome.tests} tests`);
  }
  return outcome;
}

module.exports = {
  STRIPE_MODE_KEY,
  reconcileStripeMode,
};
