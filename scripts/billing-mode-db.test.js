// Stripe mode clean-up and the resource_missing self-heal, against Postgres.
// A fake Stripe client stands in for the API. The first free test is left as it is.
const assert = require('assert');
const pg = require('./test-postgres');

function missingCustomer(id) {
  const err = new Error(`No such customer: '${id}'`);
  err.code = 'resource_missing';
  err.param = 'customer';
  err.type = 'invalid_request_error';
  return err;
}

function fakeStripe() {
  const calls = [];
  const api = {
    calls,
    failUpdate: null,
    failInvoice: null,
    failPortal: null,
    failCheckoutOnce: null,
    nextCustomerId: null,
    customers: {
      create: async (params) => {
        calls.push(['customers.create', params]);
        const id = api.nextCustomerId || 'cus_created';
        api.nextCustomerId = null;
        return { id };
      },
      update: async (id, params) => {
        calls.push(['customers.update', id, params]);
        if (api.failUpdate) {
          const failure = api.failUpdate;
          api.failUpdate = null;
          throw failure;
        }
        return { id };
      },
    },
    checkout: {
      sessions: {
        create: async (params) => {
          calls.push(['checkout.sessions.create', params]);
          if (api.failCheckoutOnce) {
            const failure = api.failCheckoutOnce;
            api.failCheckoutOnce = null;
            throw failure;
          }
          return { id: 'cs_replaced', url: 'https://checkout.stripe.com/c/pay/cs_replaced' };
        },
      },
    },
    paymentMethods: {
      retrieve: async (id) => ({ id, customer: 'cus_created', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 } }),
      detach: async (id) => ({ id }),
    },
    invoices: {
      create: async (params, opts) => {
        calls.push(['invoices.create', params, opts]);
        if (api.failInvoice) {
          const failure = api.failInvoice;
          api.failInvoice = null;
          throw failure;
        }
        return { id: 'in_live', status: 'draft' };
      },
      finalizeInvoice: async (id) => ({ id, status: 'open', hosted_invoice_url: 'https://invoice.stripe.com/i/live' }),
    },
    invoiceItems: {
      create: async (params) => {
        calls.push(['invoiceItems.create', params]);
        return { id: 'ii_live' };
      },
    },
    billingPortal: {
      sessions: {
        create: async (params) => {
          calls.push(['portal', params]);
          if (api.failPortal) {
            const failure = api.failPortal;
            api.failPortal = null;
            throw failure;
          }
          return { url: 'https://billing.stripe.com/p/session/live' };
        },
      },
    },
    webhooks: {
      constructEvent() {
        throw new Error('not used');
      },
    },
  };
  return api;
}

async function main() {
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('billing mode db tests skipped: postgres not reachable');
    return;
  }
  const dbName = 'pivit_mode_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  const previous = {
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    BILLING_ENABLED: process.env.BILLING_ENABLED,
    PIVIT_BILLING_ENABLED: process.env.PIVIT_BILLING_ENABLED,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    POSTMARK_SERVER_TOKEN: process.env.POSTMARK_SERVER_TOKEN,
  };
  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  delete process.env.BILLING_ENABLED;
  process.env.PIVIT_BILLING_ENABLED = 'true';
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.POSTMARK_SERVER_TOKEN;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const { reconcileStripeMode } = require('../src/billing-mode');
  const billing = require('../src/billing');
  const mailer = require('../src/mailer');
  mailer.sendEmail = async () => ({ sent: false, logged: true });

  async function mode() {
    const { rows } = await db.query(`SELECT value FROM app_settings WHERE key = 'stripe_mode'`);
    return rows[0] ? rows[0].value : '';
  }

  async function customerOf(accountId) {
    const { rows } = await db.query(
      `SELECT stripe_customer_id FROM accounts WHERE id = $1`,
      [accountId]
    );
    return rows[0].stripe_customer_id;
  }

  async function billingRow(id) {
    const { rows } = await db.query(
      `SELECT billing_plan, quoted_price_pence, billing_status::text AS billing_status,
              stripe_payment_method_id, stripe_invoice_id, checkout_session_id,
              card_brand, card_last4, card_exp_month, card_exp_year,
              billing_country, billing_postcode, close_reason,
              card_saved_at IS NOT NULL AS has_card_saved_at,
              invoiced_at IS NOT NULL AS has_invoiced_at,
              paid_at IS NOT NULL AS has_paid_at,
              payment_failed_at IS NOT NULL AS has_failed_at,
              closed_at IS NOT NULL AS has_closed_at,
              billing_consent_at IS NOT NULL AS has_consent
       FROM experiments WHERE id = $1`,
      [id]
    );
    return rows[0];
  }

  async function runMode() {
    const logs = [];
    const warns = [];
    const origLog = console.log;
    const origWarn = console.warn;
    console.log = (...args) => {
      logs.push(args.map((part) => String(part)).join(' '));
      origLog.apply(console, args);
    };
    console.warn = (...args) => {
      warns.push(args.map((part) => String(part)).join(' '));
      origWarn.apply(console, args);
    };
    try {
      const result = await reconcileStripeMode();
      return { result, logs, warns };
    } finally {
      console.log = origLog;
      console.warn = origWarn;
    }
  }

  async function addExperiment(accountId, name, extra) {
    const { rows } = await db.query(
      `INSERT INTO experiments (
         name, url_match, status, allowed_hosts, account_id, test_type,
         billing_plan, quoted_price_pence, billing_status,
         stripe_payment_method_id, stripe_invoice_id, checkout_session_id,
         card_brand, card_last4, card_exp_month, card_exp_year,
         billing_country, billing_postcode, close_reason,
         card_saved_at, invoiced_at, paid_at, payment_failed_at, closed_at, billing_consent_at,
         created_at
       ) VALUES (
         $1, $2, 'paused', ARRAY['shop.example'], $3, 'live',
         $4, $5, $6,
         $7, $8, $9,
         $10, $11, $12, $13,
         $14, $15, $16,
         $17, $18, $19, $20, $21, $22,
         $23
       ) RETURNING id`,
      [
        name,
        '/' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        accountId,
        extra.plan || null,
        extra.price == null ? null : extra.price,
        extra.status || 'none',
        extra.paymentMethod || null,
        extra.invoice || null,
        extra.checkout || null,
        extra.brand || null,
        extra.last4 || null,
        extra.expMonth == null ? null : extra.expMonth,
        extra.expYear == null ? null : extra.expYear,
        extra.country || null,
        extra.postcode || null,
        extra.reason || null,
        extra.cardSaved ? new Date('2026-11-01T00:00:00Z') : null,
        extra.invoiced ? new Date('2026-11-02T00:00:00Z') : null,
        extra.paid ? new Date('2026-11-03T00:00:00Z') : null,
        extra.failed ? new Date('2026-11-04T00:00:00Z') : null,
        extra.closed ? new Date('2026-11-05T00:00:00Z') : null,
        extra.consent ? new Date('2026-11-01T00:00:00Z') : null,
        extra.createdAt || new Date(),
      ]
    );
    return rows[0].id;
  }

  try {
    const applied = await migrate();
    assert.ok(applied.includes('030'));
    const table = await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'app_settings'
       ORDER BY column_name`
    );
    assert.deepStrictEqual(table.rows.map((row) => row.column_name), ['key', 'updated_at', 'value']);

    const heclr = await db.query(
      `INSERT INTO accounts (name, stripe_customer_id) VALUES ('Heclr', 'cus_VkrreX9U97yAMH') RETURNING id`
    );
    const south = await db.query(
      `INSERT INTO accounts (name, stripe_customer_id) VALUES ('South Ltd', 'cus_sandbox_south') RETURNING id`
    );
    const quiet = await db.query(`INSERT INTO accounts (name) VALUES ('Quiet Ltd') RETURNING id`);
    const heclrId = heclr.rows[0].id;
    const southId = south.rows[0].id;
    const quietId = quiet.rows[0].id;

    const ago = (minutes) => new Date(Date.now() - minutes * 60 * 1000);
    const freeId = await addExperiment(heclrId, 'First free', {
      plan: 'free', price: 0, status: 'none', createdAt: ago(120),
    });
    const awaitingId = await addExperiment(heclrId, 'Awaiting card', {
      plan: 'getting_going', price: 11900, status: 'awaiting_card',
      checkout: 'cs_await', country: 'GB', postcode: 'SW1A 1AA', consent: true,
      createdAt: ago(90),
    });
    const cardId = await addExperiment(heclrId, 'Card on file', {
      plan: 'going_places', price: 22900, status: 'card_on_file',
      paymentMethod: 'pm_card', checkout: 'cs_card',
      brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030, cardSaved: true,
      createdAt: ago(80),
    });
    const invoicedId = await addExperiment(heclrId, 'Invoiced', {
      plan: 'getting_going', price: 11900, status: 'invoiced',
      paymentMethod: 'pm_inv', invoice: 'in_sandbox',
      brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030,
      invoiced: true, createdAt: ago(70),
    });
    const paidId = await addExperiment(heclrId, 'Paid', {
      plan: 'going_places', price: 22900, status: 'paid',
      paymentMethod: 'pm_paid', invoice: 'in_paid',
      brand: 'mastercard', last4: '4444', expMonth: 1, expYear: 2031,
      paid: true, createdAt: ago(60),
    });
    const failedId = await addExperiment(heclrId, 'Payment failed', {
      plan: 'getting_going', price: 15000, status: 'payment_failed',
      paymentMethod: 'pm_fail', invoice: 'in_fail',
      brand: 'visa', last4: '0341', expMonth: 6, expYear: 2028,
      failed: true, createdAt: ago(50),
    });
    const closedId = await addExperiment(heclrId, 'Closed', {
      plan: 'getting_going', price: 11900, status: 'closed_no_charge',
      invoice: 'in_closed', reason: 'sandbox close', closed: true,
      createdAt: ago(40),
    });
    const southCardId = await addExperiment(southId, 'South card', {
      plan: 'getting_going', price: 11900, status: 'card_on_file',
      paymentMethod: 'pm_south', brand: 'visa', last4: '1111', expMonth: 3, expYear: 2029,
      createdAt: ago(30),
    });
    const quietIdTest = await addExperiment(quietId, 'Quiet', {
      status: 'none', createdAt: ago(20),
    });
    await db.query(
      `INSERT INTO stripe_events (event_id, event_type) VALUES ('evt_sandbox_1', 'checkout.session.completed'), ('evt_sandbox_2', 'invoice.paid')`
    );
    await db.query(
      `INSERT INTO billing_adjustments (experiment_id, account_id, kind, stripe_id, amount_pence, currency)
       VALUES ($1, $2, 'refund', 'ch_sandbox', 11900, 'gbp')`,
      [paidId, heclrId]
    );

    const untouched = await runMode();
    assert.strictEqual(untouched.result.action, 'skipped');
    assert.strictEqual(untouched.result.reason, 'no-key');
    assert.strictEqual(untouched.logs.length, 0);
    assert.strictEqual(await customerOf(heclrId), 'cus_VkrreX9U97yAMH');
    assert.strictEqual(await mode(), '');

    process.env.STRIPE_SECRET_KEY = 'pk_live_not_a_secret';
    const unknown = await runMode();
    assert.strictEqual(unknown.result.action, 'skipped');
    assert.strictEqual(unknown.result.reason, 'unknown-prefix');
    assert.ok(unknown.warns.some((line) => line.includes('Stored Stripe ids were left unchanged')));
    assert.strictEqual(await customerOf(heclrId), 'cus_VkrreX9U97yAMH');
    assert.strictEqual(await mode(), '');
    assert.strictEqual((await billingRow(cardId)).billing_status, 'card_on_file');

    process.env.STRIPE_SECRET_KEY = 'rk_test_billing';
    const recorded = await runMode();
    assert.strictEqual(recorded.result.action, 'recorded');
    assert.strictEqual(recorded.result.mode, 'test');
    assert.ok(recorded.logs.some((line) => line === '[billing] Stripe mode recorded: test.'));
    assert.strictEqual(await mode(), 'test');
    assert.strictEqual(await customerOf(heclrId), 'cus_VkrreX9U97yAMH');
    assert.strictEqual(await customerOf(southId), 'cus_sandbox_south');
    assert.strictEqual((await billingRow(awaitingId)).checkout_session_id, 'cs_await');
    const again = await runMode();
    assert.strictEqual(again.result.action, 'unchanged');
    assert.strictEqual(again.logs.length, 0);

    process.env.STRIPE_SECRET_KEY = 'rk_live_billing';
    const switched = await runMode();
    assert.strictEqual(switched.result.action, 'cleared');
    assert.strictEqual(switched.result.from, 'test');
    assert.strictEqual(switched.result.mode, 'live');
    assert.strictEqual(switched.result.customers, 2);
    assert.strictEqual(switched.result.tests, 7);
    assert.ok(switched.logs.includes('[billing] Stripe mode changed test -> live: cleared 2 customers, 7 tests'));
    assert.ok(!switched.logs.join('\n').includes('rk_live_'));
    assert.strictEqual(await mode(), 'live');
    assert.strictEqual(await customerOf(heclrId), null);
    assert.strictEqual(await customerOf(southId), null);
    assert.strictEqual(await customerOf(quietId), null);

    const free = await billingRow(freeId);
    assert.strictEqual(free.billing_plan, 'free');
    assert.strictEqual(free.quoted_price_pence, 0);
    assert.strictEqual(free.billing_status, 'none');
    assert.strictEqual(free.stripe_payment_method_id, null);
    assert.strictEqual(await billing.isFirstLiveTest(await billing.loadExperiment(freeId)), true);
    assert.strictEqual(await billing.isFirstLiveTest(await billing.loadExperiment(paidId)), false);

    const awaiting = await billingRow(awaitingId);
    assert.strictEqual(awaiting.billing_status, 'none');
    assert.strictEqual(awaiting.billing_plan, 'getting_going');
    assert.strictEqual(awaiting.quoted_price_pence, 11900);
    assert.strictEqual(awaiting.billing_country, 'GB');
    assert.strictEqual(awaiting.billing_postcode, 'SW1A 1AA');
    assert.strictEqual(awaiting.has_consent, true);
    assert.strictEqual(awaiting.checkout_session_id, null);

    const card = await billingRow(cardId);
    assert.strictEqual(card.billing_status, 'none');
    assert.strictEqual(card.billing_plan, 'going_places');
    assert.strictEqual(card.quoted_price_pence, 22900);
    assert.strictEqual(card.stripe_payment_method_id, null);
    assert.strictEqual(card.checkout_session_id, null);
    assert.strictEqual(card.card_brand, null);
    assert.strictEqual(card.card_last4, null);
    assert.strictEqual(card.card_exp_month, null);
    assert.strictEqual(card.card_exp_year, null);
    assert.strictEqual(card.has_card_saved_at, true);

    const invoiced = await billingRow(invoicedId);
    assert.strictEqual(invoiced.billing_status, 'invoiced');
    assert.strictEqual(invoiced.stripe_invoice_id, null);
    assert.strictEqual(invoiced.stripe_payment_method_id, null);
    assert.strictEqual(invoiced.card_last4, null);
    assert.strictEqual(invoiced.quoted_price_pence, 11900);
    assert.strictEqual(invoiced.has_invoiced_at, true);

    const paid = await billingRow(paidId);
    assert.strictEqual(paid.billing_status, 'paid');
    assert.strictEqual(paid.stripe_invoice_id, null);
    assert.strictEqual(paid.stripe_payment_method_id, null);
    assert.strictEqual(paid.card_brand, null);
    assert.strictEqual(paid.card_last4, null);
    assert.strictEqual(paid.quoted_price_pence, 22900);
    assert.strictEqual(paid.has_paid_at, true);

    const failed = await billingRow(failedId);
    assert.strictEqual(failed.billing_status, 'payment_failed');
    assert.strictEqual(failed.stripe_invoice_id, null);
    assert.strictEqual(failed.stripe_payment_method_id, null);
    assert.strictEqual(failed.card_last4, null);
    assert.strictEqual(failed.has_failed_at, true);

    const closed = await billingRow(closedId);
    assert.strictEqual(closed.billing_status, 'closed_no_charge');
    assert.strictEqual(closed.stripe_invoice_id, null);
    assert.strictEqual(closed.close_reason, 'sandbox close');
    assert.strictEqual(closed.has_closed_at, true);

    const southCard = await billingRow(southCardId);
    assert.strictEqual(southCard.billing_status, 'none');
    assert.strictEqual(southCard.stripe_payment_method_id, null);
    assert.strictEqual(southCard.card_last4, null);

    const quietRow = await billingRow(quietIdTest);
    assert.strictEqual(quietRow.billing_status, 'none');
    assert.strictEqual(quietRow.billing_plan, null);

    const events = await db.query(`SELECT COUNT(*)::int AS n FROM stripe_events`);
    assert.strictEqual(events.rows[0].n, 0);
    const adjustments = await db.query(`SELECT stripe_id FROM billing_adjustments`);
    assert.strictEqual(adjustments.rows[0].stripe_id, 'ch_sandbox');

    const list = await billing.listForAdmin(new Date('2026-12-05T00:00:00Z'));
    const byId = Object.fromEntries(list.map((row) => [row.id, row]));
    assert.strictEqual(byId[freeId].status, 'none');
    assert.strictEqual(byId[freeId].can_invoice, false);
    assert.strictEqual(byId[freeId].can_close, false);
    assert.strictEqual(byId[awaitingId].status, 'none');
    assert.strictEqual(byId[awaitingId].plan_name, 'Getting going');
    assert.strictEqual(byId[awaitingId].quoted_price_label, '£119.00');
    assert.strictEqual(byId[awaitingId].can_invoice, false);
    assert.strictEqual(byId[awaitingId].can_close, false);
    assert.strictEqual(byId[cardId].status, 'none');
    assert.strictEqual(byId[cardId].can_invoice, false);
    assert.strictEqual(byId[invoicedId].status, 'invoiced');
    assert.strictEqual(byId[invoicedId].status_label, 'Invoiced');
    assert.strictEqual(byId[invoicedId].can_invoice, false);
    assert.strictEqual(byId[invoicedId].can_close, true);
    assert.strictEqual(byId[invoicedId].card, null);
    assert.strictEqual(byId[paidId].status, 'paid');
    assert.strictEqual(byId[paidId].status_label, 'Paid');
    assert.strictEqual(byId[paidId].can_invoice, false);
    assert.strictEqual(byId[paidId].can_close, false);
    assert.strictEqual(byId[failedId].status, 'payment_failed');
    assert.strictEqual(byId[failedId].status_label, 'Payment failed');
    assert.strictEqual(byId[failedId].can_invoice, false);
    assert.strictEqual(byId[failedId].can_close, true);
    assert.strictEqual(byId[closedId].status, 'closed_no_charge');
    assert.strictEqual(byId[closedId].status_label, 'Closed, no charge');
    assert.strictEqual(byId[closedId].can_close, false);

    const refused = await billing.startCheckout({
      experiment: await billing.loadExperiment(freeId),
      planId: 'getting_going',
      country: 'GB',
      postcode: 'SW1A 1AA',
      consent: true,
      email: 'ada@heclr.example',
      name: 'Heclr',
    });
    assert.strictEqual(refused.ok, false);
    assert.strictEqual(refused.error, 'This test is free. No card is needed.');

    await db.query(
      `UPDATE accounts SET stripe_customer_id = 'cus_live_kept' WHERE id = $1`,
      [heclrId]
    );
    const keptId = await addExperiment(heclrId, 'Live card', {
      plan: 'getting_going', price: 11900, status: 'card_on_file',
      paymentMethod: 'pm_live', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2031,
    });
    await db.query(
      `INSERT INTO stripe_events (event_id, event_type) VALUES ('evt_live', 'invoice.paid')`
    );
    const held = await runMode();
    assert.strictEqual(held.result.action, 'unchanged');
    assert.strictEqual(await customerOf(heclrId), 'cus_live_kept');
    assert.strictEqual((await billingRow(keptId)).stripe_payment_method_id, 'pm_live');
    assert.strictEqual((await billingRow(keptId)).card_last4, '4242');
    const liveEvents = await db.query(`SELECT event_id FROM stripe_events`);
    assert.deepStrictEqual(liveEvents.rows.map((row) => row.event_id), ['evt_live']);

    delete process.env.STRIPE_SECRET_KEY;
    const paused = await runMode();
    assert.strictEqual(paused.result.action, 'skipped');
    assert.strictEqual(await customerOf(heclrId), 'cus_live_kept');
    assert.strictEqual(await mode(), 'live');

    process.env.STRIPE_SECRET_KEY = 'sk_test_back';
    const back = await runMode();
    assert.strictEqual(back.result.action, 'cleared');
    assert.ok(back.logs.includes('[billing] Stripe mode changed live -> test: cleared 1 customers, 1 tests'));
    assert.strictEqual(await customerOf(heclrId), null);
    assert.strictEqual((await billingRow(keptId)).billing_status, 'none');
    assert.strictEqual((await billingRow(keptId)).stripe_payment_method_id, null);
    assert.strictEqual((await billingRow(keptId)).card_last4, null);
    assert.strictEqual((await db.query(`SELECT COUNT(*)::int AS n FROM stripe_events`)).rows[0].n, 0);
    assert.strictEqual((await billingRow(paidId)).billing_status, 'paid');
    assert.strictEqual((await billingRow(freeId)).billing_plan, 'free');

    const empty = await runMode();
    assert.deepStrictEqual(
      { action: empty.result.action, from: empty.result.from, customers: empty.result.customers, tests: empty.result.tests },
      { action: 'unchanged', from: undefined, customers: undefined, tests: undefined }
    );
    process.env.STRIPE_SECRET_KEY = 'sk_live_again';
    const emptySwitch = await runMode();
    assert.strictEqual(emptySwitch.result.action, 'cleared');
    assert.ok(emptySwitch.logs.includes('[billing] Stripe mode changed test -> live: cleared 0 customers, 0 tests'));

    await db.query(`DELETE FROM app_settings WHERE key = 'stripe_mode'`);
    await db.query(`UPDATE accounts SET stripe_customer_id = 'cus_VkrreX9U97yAMH' WHERE id = $1`, [heclrId]);
    await db.query(
      `UPDATE experiments SET billing_status = 'awaiting_card', checkout_session_id = 'cs_again' WHERE id = $1`,
      [awaitingId]
    );
    await db.query(
      `INSERT INTO stripe_events (event_id, event_type) VALUES ('evt_again', 'checkout.session.expired')`
    );
    const inferred = await runMode();
    assert.strictEqual(inferred.result.action, 'cleared');
    assert.strictEqual(inferred.result.from, 'test');
    assert.ok(inferred.logs.includes('[billing] Stripe mode changed test -> live: cleared 1 customers, 1 tests'));
    assert.strictEqual(await customerOf(heclrId), null);
    assert.strictEqual((await billingRow(awaitingId)).billing_status, 'none');
    assert.strictEqual((await billingRow(awaitingId)).checkout_session_id, null);
    assert.strictEqual((await billingRow(awaitingId)).billing_plan, 'getting_going');
    assert.strictEqual((await db.query(`SELECT COUNT(*)::int AS n FROM stripe_events`)).rows[0].n, 0);

    await db.query(`DELETE FROM app_settings WHERE key = 'stripe_mode'`);
    const firstLive = await runMode();
    assert.strictEqual(firstLive.result.action, 'recorded');
    assert.ok(firstLive.logs.some((line) => line === '[billing] Stripe mode recorded: live.'));
    assert.ok(!firstLive.logs.some((line) => line.includes('Stripe mode changed')));
    assert.strictEqual((await billingRow(freeId)).billing_plan, 'free');
    assert.strictEqual((await billingRow(freeId)).billing_status, 'none');

    await db.query(`UPDATE accounts SET stripe_customer_id = 'cus_dead' WHERE id = $1`, [heclrId]);
    const still = await runMode();
    assert.strictEqual(still.result.action, 'unchanged');
    assert.strictEqual(await customerOf(heclrId), 'cus_dead');

    process.env.BILLING_ENABLED = 'true';
    process.env.STRIPE_SECRET_KEY = 'rk_live_billing';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_live';
    const stripe = fakeStripe();
    billing.setStripeFactory(() => stripe);

    const healCheckoutId = await addExperiment(heclrId, 'Heal checkout', { createdAt: new Date() });
    stripe.failUpdate = missingCustomer('cus_dead');
    stripe.nextCustomerId = 'cus_fresh';
    const checkout = await billing.startCheckout({
      experiment: await billing.loadExperiment(healCheckoutId),
      planId: 'getting_going',
      country: 'GB',
      postcode: 'SW1A 1AA',
      consent: true,
      email: 'ada@heclr.example',
      name: 'Heclr',
    });
    assert.strictEqual(checkout.ok, true, JSON.stringify(checkout));
    assert.strictEqual(checkout.url, 'https://checkout.stripe.com/c/pay/cs_replaced');
    assert.strictEqual(await customerOf(heclrId), 'cus_fresh');
    const updateCall = stripe.calls.find((call) => call[0] === 'customers.update');
    assert.strictEqual(updateCall[1], 'cus_dead');
    const createCall = stripe.calls.find((call) => call[0] === 'customers.create');
    assert.strictEqual(createCall[1].email, 'ada@heclr.example');
    assert.strictEqual(createCall[1].metadata.account_id, heclrId);
    const sessionCall = stripe.calls.find((call) => call[0] === 'checkout.sessions.create');
    assert.strictEqual(sessionCall[1].customer, 'cus_fresh');
    assert.strictEqual((await billingRow(healCheckoutId)).billing_status, 'awaiting_card');

    await db.query(`UPDATE accounts SET stripe_customer_id = 'cus_portal' WHERE id = $1`, [heclrId]);
    stripe.failPortal = missingCustomer('cus_portal');
    const portal = await billing.portalSession(await billing.loadExperiment(healCheckoutId));
    assert.strictEqual(portal.ok, false);
    assert.strictEqual(portal.status, 400);
    assert.strictEqual(portal.error, 'Stripe has no customer for this account. The stored customer was cleared. Save a card again.');
    assert.strictEqual(await customerOf(heclrId), null);

    await db.query(`UPDATE accounts SET stripe_customer_id = 'cus_keep' WHERE id = $1`, [heclrId]);
    stripe.failUpdate = Object.assign(new Error('stripe down'), { code: 'api_error' });
    const callsBefore = stripe.calls.length;
    const fallback = await billing.startCheckout({
      experiment: await billing.loadExperiment(healCheckoutId),
      planId: 'getting_going',
      country: 'GB',
      postcode: 'SW1A 1AA',
      consent: true,
      email: 'ada@heclr.example',
      name: 'Heclr',
    });
    assert.strictEqual(fallback.fallback, true);
    assert.strictEqual(await customerOf(heclrId), 'cus_keep');
    assert.strictEqual(stripe.calls.slice(callsBefore).some((call) => call[0] === 'customers.create'), false);

    const healInvoiceId = await addExperiment(heclrId, 'Heal invoice', {
      plan: 'getting_going', price: 11900, status: 'card_on_file',
      paymentMethod: 'pm_inv', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030,
    });
    await db.query(`UPDATE accounts SET stripe_customer_id = 'cus_invoice' WHERE id = $1`, [heclrId]);
    stripe.failInvoice = missingCustomer('cus_invoice');
    const beforeInvoice = stripe.calls.length;
    const invoice = await billing.createTestInvoice({
      experiment: await billing.loadExperiment(healInvoiceId),
      amountPence: 11900,
    });
    assert.strictEqual(invoice.ok, false);
    assert.strictEqual(invoice.status, 400);
    assert.strictEqual(invoice.error, 'Stripe has no customer for this account. The stored customer was cleared. Save a card on the test again before creating an invoice.');
    assert.strictEqual(await customerOf(heclrId), null);
    assert.strictEqual((await billingRow(healInvoiceId)).billing_status, 'card_on_file');
    assert.strictEqual((await billingRow(healInvoiceId)).stripe_invoice_id, null);
    assert.strictEqual((await billingRow(healInvoiceId)).stripe_payment_method_id, 'pm_inv');
    assert.strictEqual(stripe.calls.slice(beforeInvoice).some((call) => call[0] === 'invoiceItems.create'), false);

    await db.query(`UPDATE accounts SET stripe_customer_id = 'cus_live_ok' WHERE id = $1`, [heclrId]);
    const paymentMissing = new Error("No such payment_method: 'pm_inv'");
    paymentMissing.code = 'resource_missing';
    paymentMissing.param = 'default_payment_method';
    stripe.failInvoice = paymentMissing;
    let thrown = null;
    try {
      await billing.createTestInvoice({
        experiment: await billing.loadExperiment(healInvoiceId),
        amountPence: 11900,
      });
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown);
    assert.strictEqual(thrown.code, 'resource_missing');
    assert.strictEqual(await customerOf(heclrId), 'cus_live_ok');
    assert.strictEqual((await billingRow(healInvoiceId)).billing_status, 'card_on_file');

    const healLinkId = await addExperiment(heclrId, 'Heal link', {
      plan: 'getting_going', price: 11900, status: 'awaiting_card',
      country: 'GB', postcode: 'SW1A 1AA',
    });
    await db.query(
      `UPDATE experiments SET billing_contact_email = 'ada@heclr.example' WHERE id = $1`,
      [healLinkId]
    );
    await db.query(`UPDATE accounts SET stripe_customer_id = 'cus_expired' WHERE id = $1`, [heclrId]);
    stripe.failCheckoutOnce = missingCustomer('cus_expired');
    stripe.nextCustomerId = 'cus_link_new';
    const processed = await billing.processWebhookEvent({
      id: 'evt_heal_link',
      type: 'checkout.session.expired',
      data: { object: { id: 'cs_old', metadata: { test_id: healLinkId } } },
    }, stripe);
    assert.strictEqual(processed.ok, true);
    assert.strictEqual(await customerOf(heclrId), 'cus_link_new');
    const linkRow = await billingRow(healLinkId);
    assert.strictEqual(linkRow.billing_status, 'awaiting_card');
    assert.strictEqual(linkRow.checkout_session_id, 'cs_replaced');
    const sessionCalls = stripe.calls.filter((call) => call[0] === 'checkout.sessions.create');
    assert.strictEqual(sessionCalls[sessionCalls.length - 1][1].customer, 'cus_link_new');
    assert.strictEqual((await billingRow(freeId)).billing_plan, 'free');
    assert.strictEqual((await billingRow(paidId)).billing_status, 'paid');

    console.log('billing mode db tests passed');
  } finally {
    billing.setStripeFactory(null);
    try { await db.pool.end(); } catch (err) { /* pool may already be closed */ }
    await pg.dropDatabase(dbName);
    Object.keys(previous).forEach((name) => {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
