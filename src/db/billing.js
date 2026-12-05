// Migration 029. Stripe customer on the account, and per-test billing.
// Existing tests stay on billing_status 'none' with no plan, so a deploy
// does not charge anyone and does not ask for a card until billing is on.
// Stays out of schema.sql: version 000 is already recorded and does not run again.

async function applyBilling(client) {
  await client.query(`
    DO $$ BEGIN
      CREATE TYPE billing_status AS ENUM (
        'none',
        'awaiting_card',
        'card_on_file',
        'invoiced',
        'paid',
        'payment_failed',
        'closed_no_charge'
      );
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END $$
  `);
  await client.query(`
    ALTER TABLE accounts
      ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT
  `);
  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS accounts_stripe_customer_id
      ON accounts (stripe_customer_id)
      WHERE stripe_customer_id IS NOT NULL
  `);
  await client.query(`
    ALTER TABLE experiments
      ADD COLUMN IF NOT EXISTS billing_plan TEXT,
      ADD COLUMN IF NOT EXISTS quoted_price_pence INTEGER,
      ADD COLUMN IF NOT EXISTS stripe_payment_method_id TEXT,
      ADD COLUMN IF NOT EXISTS card_brand TEXT,
      ADD COLUMN IF NOT EXISTS card_last4 TEXT,
      ADD COLUMN IF NOT EXISTS card_exp_month SMALLINT,
      ADD COLUMN IF NOT EXISTS card_exp_year SMALLINT,
      ADD COLUMN IF NOT EXISTS billing_status public.billing_status NOT NULL DEFAULT 'none',
      ADD COLUMN IF NOT EXISTS stripe_invoice_id TEXT,
      ADD COLUMN IF NOT EXISTS billing_country TEXT,
      ADD COLUMN IF NOT EXISTS billing_postcode TEXT,
      ADD COLUMN IF NOT EXISTS billing_contact_email TEXT,
      ADD COLUMN IF NOT EXISTS checkout_session_id TEXT,
      ADD COLUMN IF NOT EXISTS card_saved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS invoiced_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS payment_failed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS close_reason TEXT,
      ADD COLUMN IF NOT EXISTS billing_consent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS billing_notified_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS checkout_reminder_sent_at TIMESTAMPTZ
  `);
  await client.query(`
    DO $$ BEGIN
      ALTER TABLE experiments
        ADD CONSTRAINT experiments_billing_plan_check
        CHECK (
          billing_plan IS NULL
          OR billing_plan IN ('free', 'getting_going', 'going_places', 'enterprise')
        );
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END $$
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS stripe_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS billing_adjustments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      experiment_id UUID,
      account_id UUID,
      kind TEXT NOT NULL CHECK (kind IN ('refund', 'credit_note')),
      stripe_id TEXT NOT NULL,
      amount_pence INTEGER,
      currency TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (kind, stripe_id)
    )
  `);
}

module.exports = { applyBilling };
