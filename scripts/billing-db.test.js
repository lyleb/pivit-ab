// Billing against Postgres with Stripe replaced by a fake client.
// Covers Checkout setup, the quote fallback, webhook signatures and
// idempotency, invoice creation, and closing without a charge.
const assert = require('assert');
const http = require('http');
const express = require('express');
const pg = require('./test-postgres');

function request(server, method, urlPath, body, headers) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)));
    const { port } = server.address();
    const req = http.request({
      port,
      method,
      path: urlPath,
      headers: Object.assign(
        { 'user-agent': 'Mozilla/5.0 (compatible; pivitlab-check)' },
        payload && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {},
        payload ? { 'content-length': payload.length } : {},
        headers || {}
      ),
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        if (text && res.headers['content-type'] && res.headers['content-type'].includes('json')) {
          try { json = JSON.parse(text); } catch (err) { json = null; }
        }
        resolve({ status: res.statusCode, text, json, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve(server));
  });
}

function appFor(session) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = Object.assign({}, session);
    req.ip = '127.0.0.1';
    next();
  });
  app.use('/api/experiments', require('../src/routes/billing'));
  app.use('/api/experiments', require('../src/routes/experiments'));
  app.use('/api/admin', require('../src/routes/billing-admin'));
  return app;
}

function fakeStripe() {
  const calls = [];
  const api = {
    calls,
    failCheckout: false,
    customers: {
      create: async (params) => {
        calls.push(['customers.create', params]);
        return { id: 'cus_test' };
      },
      update: async (id, params) => {
        calls.push(['customers.update', id, params]);
        return { id };
      },
    },
    checkout: {
      sessions: {
        create: async (params) => {
          calls.push(['checkout.sessions.create', params]);
          if (params && Object.prototype.hasOwnProperty.call(params, 'payment_method_types')) {
            throw new Error('payment_method_types was sent');
          }
          if (api.failCheckout) {
            api.failCheckout = false;
            const failure = api.failCheckoutError || new Error('stripe down');
            api.failCheckoutError = null;
            throw failure;
          }
          return {
            id: 'cs_test',
            url: 'https://checkout.stripe.com/c/pay/cs_test',
            setup_intent: 'seti_test',
          };
        },
      },
    },
    setupIntents: {
      update: async (id, params) => {
        calls.push(['setupIntents.update', id, params]);
        return { id };
      },
      retrieve: async (id, params) => {
        calls.push(['setupIntents.retrieve', id, params]);
        if (id === 'seti_thin' && api.cardOnAttempt) {
          return {
            id,
            payment_method: { id: 'pm_thin', customer: 'cus_test' },
            latest_attempt: {
              payment_method_details: {
                type: 'card',
                card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2028 },
              },
            },
          };
        }
        if (id === 'seti_late') {
          if (!api.lateCard) return { id, payment_method: 'pm_late' };
          return {
            id,
            payment_method: {
              id: 'pm_late',
              customer: 'cus_test',
              card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2029 },
            },
          };
        }
        return { id, payment_method: 'pm_test' };
      },
    },
    paymentMethods: {
      retrieve: async (id) => {
        calls.push(['paymentMethods.retrieve', id]);
        if (id === 'pm_thin' || id === 'pm_late') return { id, customer: 'cus_test' };
        return {
          id,
          customer: 'cus_test',
          card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 },
        };
      },
      detach: async (id) => {
        calls.push(['paymentMethods.detach', id]);
        return { id };
      },
    },
    invoices: {
      create: async (params, opts) => {
        calls.push(['invoices.create', params, opts]);
        return { id: 'in_test', status: 'draft' };
      },
      finalizeInvoice: async (id) => {
        calls.push(['invoices.finalizeInvoice', id]);
        return { id, status: 'open', hosted_invoice_url: 'https://invoice.stripe.com/i/test' };
      },
      voidInvoice: async (id) => {
        calls.push(['invoices.voidInvoice', id]);
        return { id, status: 'void' };
      },
    },
    invoiceItems: {
      create: async (params, opts) => {
        calls.push(['invoiceItems.create', params, opts]);
        return { id: 'ii_test' };
      },
    },
    invoicePayments: {
      list: async (params) => {
        calls.push(['invoicePayments.list', params]);
        const paymentIntent = params && params.payment && params.payment.payment_intent;
        if (paymentIntent === 'pi_test') {
          return { data: [{ id: 'inpay_test', invoice: 'in_test' }] };
        }
        if (api.failInvoiceLookup) throw new Error('invoice payments unavailable');
        return { data: [] };
      },
    },
    billingPortal: {
      sessions: {
        create: async (params) => {
          calls.push(['portal', params]);
          return { url: 'https://billing.stripe.com/p/session/test' };
        },
      },
    },
    webhooks: {
      constructEvent(raw, signature, secret) {
        if (signature !== 'good' || secret !== process.env.STRIPE_WEBHOOK_SECRET) {
          throw new Error('bad signature');
        }
        return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
      },
    },
  };
  return api;
}

async function column(db, table, name) {
  const result = await db.query(
    `SELECT data_type, udt_name, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
    [table, name]
  );
  return result.rows[0] || null;
}

async function main() {
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('billing db tests skipped: postgres not reachable');
    return;
  }
  const dbName = 'pivit_billing_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  const previous = {
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    BILLING_ENABLED: process.env.BILLING_ENABLED,
    PIVIT_BILLING_ENABLED: process.env.PIVIT_BILLING_ENABLED,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    VAT_TAX_RATE_ID: process.env.VAT_TAX_RATE_ID,
    BILLING_NOTIFY_EMAIL: process.env.BILLING_NOTIFY_EMAIL,
    HOST_SCOPING: process.env.HOST_SCOPING,
  };
  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  process.env.HOST_SCOPING = 'enforce';
  process.env.BILLING_ENABLED = 'true';
  process.env.PIVIT_BILLING_ENABLED = 'true';
  process.env.STRIPE_SECRET_KEY = 'rk_test_billing';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  process.env.BILLING_NOTIFY_EMAIL = 'lyle@pivitlab.test';
  delete process.env.VAT_TAX_RATE_ID;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const billing = require('../src/billing');
  const mailer = require('../src/mailer');
  const { handleStripeWebhook } = require('../src/routes/stripe-webhook');
  const sent = [];
  mailer.sendEmail = async (message) => {
    sent.push(message);
    return { sent: false, logged: true };
  };
  const stripe = fakeStripe();
  billing.setStripeFactory(() => stripe);

  const servers = [];
  try {
    const applied = await migrate();
    assert.ok(applied.includes('029'));
    assert.ok(applied.includes('030'));
    assert.ok(applied.includes('031'));
    assert.deepStrictEqual(await migrate(), []);
    const invoiceCol = await column(db, 'billing_adjustments', 'invoice_id');
    assert.strictEqual(invoiceCol.data_type, 'text');
    assert.strictEqual(invoiceCol.is_nullable, 'YES');
    const status = await column(db, 'experiments', 'billing_status');
    assert.strictEqual(status.udt_name, 'billing_status');
    assert.ok(String(status.column_default).includes('none'));
    const customer = await column(db, 'accounts', 'stripe_customer_id');
    assert.strictEqual(customer.is_nullable, 'YES');
    const quoted = await column(db, 'experiments', 'quoted_price_pence');
    assert.strictEqual(quoted.is_nullable, 'YES');

    const north = await db.query(`INSERT INTO accounts (name) VALUES ('North Ltd') RETURNING id`);
    const south = await db.query(`INSERT INTO accounts (name) VALUES ('South Ltd') RETURNING id`);
    const northId = north.rows[0].id;
    const southId = south.rows[0].id;
    const owner = await db.query(
      `INSERT INTO users (email, verified_at) VALUES ('ada@north.example', now()) RETURNING id`
    );
    const adminUser = await db.query(
      `INSERT INTO users (email, verified_at, is_superadmin) VALUES ('admin@pivitlab.test', now(), true) RETURNING id`
    );
    const southOwner = await db.query(
      `INSERT INTO users (email, verified_at) VALUES ('sam@south.example', now()) RETURNING id`
    );
    const ownerId = owner.rows[0].id;
    const adminId = adminUser.rows[0].id;
    const southOwnerId = southOwner.rows[0].id;
    await db.query(
      `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, 'owner'), ($3, $4, 'owner')`,
      [northId, ownerId, southId, southOwnerId]
    );
    const ownerServer = await listen(appFor({ role: 'owner', accountId: northId, userId: ownerId, customer: true }));
    const adminServer = await listen(appFor({ role: 'owner', accountId: northId, userId: adminId, superadmin: true }));
    const strangerServer = await listen(appFor({ role: 'owner', accountId: southId, userId: southOwnerId, customer: true }));
    servers.push(ownerServer, adminServer, strangerServer);

    const first = await db.query(
      `INSERT INTO experiments (name, url_match, status, allowed_hosts, account_id, test_type, billing_plan, quoted_price_pence, created_at)
       VALUES ('First', '/first', 'paused', ARRAY['shop.example'], $1, 'live', 'free', 0, now() - interval '1 hour')
       RETURNING id`,
      [northId]
    );
    const second = await db.query(
      `INSERT INTO experiments (name, url_match, status, allowed_hosts, account_id, test_type)
       VALUES ('Homepage headline', '/home', 'paused', ARRAY['shop.example'], $1, 'live')
       RETURNING id`,
      [northId]
    );
    const firstId = first.rows[0].id;
    const secondId = second.rows[0].id;

    const freeView = await request(ownerServer, 'GET', `/api/experiments/${firstId}/billing`);
    assert.strictEqual(freeView.status, 200, freeView.text);
    assert.strictEqual(freeView.json.kind, 'free');
    const paidView = await request(ownerServer, 'GET', `/api/experiments/${secondId}/billing`);
    assert.strictEqual(paidView.json.kind, 'paid');
    assert.strictEqual(paidView.json.checkout, true);

    const missingConsent = await request(ownerServer, 'POST', `/api/experiments/${secondId}/billing/checkout`, {
      plan: 'getting_going', country: 'GB', postcode: 'SW1A 1AA', consent: false,
    });
    assert.strictEqual(missingConsent.status, 400);

    const checkout = await request(ownerServer, 'POST', `/api/experiments/${secondId}/billing/checkout`, {
      plan: 'getting_going', country: 'GB', postcode: 'SW1A 1AA', consent: true,
    });
    assert.strictEqual(checkout.status, 200, checkout.text);
    assert.strictEqual(checkout.json.url, 'https://checkout.stripe.com/c/pay/cs_test');
    const created = stripe.calls.find((call) => call[0] === 'checkout.sessions.create');
    assert.ok(created);
    assert.strictEqual(created[1].mode, 'setup');
    assert.strictEqual(created[1].currency, 'gbp');
    assert.deepStrictEqual(created[1].allowed_payment_method_types, ['card', 'link']);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(created[1], 'payment_method_types'), false);
    assert.deepStrictEqual(created[1].managed_payments, { enabled: false });
    assert.strictEqual(Object.prototype.hasOwnProperty.call(created[1].setup_intent_data, 'usage'), false);
    assert.match(created[1].integration_identifier, /^pivitlab_setup_[a-z]{8}$/);
    assert.strictEqual(stripe.calls.some((call) => call[0] === 'setupIntents.update'), false);
    const stored = await db.query(
      `SELECT billing_plan, quoted_price_pence, billing_status, billing_country, billing_postcode
       FROM experiments WHERE id = $1`,
      [secondId]
    );
    assert.strictEqual(stored.rows[0].billing_plan, 'getting_going');
    assert.strictEqual(stored.rows[0].quoted_price_pence, 11900);
    assert.strictEqual(stored.rows[0].billing_status, 'awaiting_card');
    assert.strictEqual(stored.rows[0].billing_country, 'GB');
    assert.strictEqual(stored.rows[0].billing_postcode, 'SW1A 1AA');

    stripe.failCheckout = true;
    stripe.failCheckoutError = Object.assign(new Error('Invalid mode: setup. Managed Payments only supports mode: subscription or mode: payment'), {
      code: 'invalid_request',
      type: 'invalid_request_error',
    });
    const logged = [];
    const originalError = console.error;
    console.error = (...args) => { logged.push(args); };
    let stripeDown;
    try {
      stripeDown = await request(ownerServer, 'POST', `/api/experiments/${secondId}/billing/checkout`, {
        plan: 'getting_going', country: 'GB', postcode: 'SW1A 1AA', consent: true,
      });
    } finally {
      console.error = originalError;
    }
    assert.strictEqual(stripeDown.status, 200, stripeDown.text);
    assert.strictEqual(stripeDown.json.fallback, true);
    assert.ok(decodeURIComponent(stripeDown.json.mailto).includes('Quote request: Getting going (from £119 excl. VAT)'));
    assert.ok(!stripeDown.text.includes('Managed Payments'));
    assert.ok(!stripeDown.text.includes('invalid_request'));
    const checkoutLog = logged.find((args) => args[0] === '[billing] checkout session was not created');
    assert.ok(checkoutLog);
    assert.ok(checkoutLog[1].includes('Managed Payments'));
    assert.strictEqual(checkoutLog[2], 'invalid_request');
    assert.strictEqual(checkoutLog[3], 'invalid_request_error');

    const blocked = await request(ownerServer, 'PATCH', `/api/experiments/${secondId}/status`, { status: 'running' });
    assert.strictEqual(blocked.status, 400, blocked.text);
    assert.ok(blocked.json.error.includes('Save a card'));

    const other = await request(strangerServer, 'GET', `/api/experiments/${secondId}/billing`);
    assert.strictEqual(other.status, 404);

    const webhookApp = express();
    webhookApp.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), handleStripeWebhook);
    const webhookServer = await listen(webhookApp);
    servers.push(webhookServer);
    const event = {
      id: 'evt_card',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test',
          mode: 'setup',
          payment_status: 'no_payment_required',
          setup_intent: 'seti_test',
          metadata: { test_id: secondId },
          client_reference_id: secondId,
        },
      },
    };
    const badSig = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(event)), {
      'content-type': 'application/json',
      'stripe-signature': 'bad',
    });
    assert.strictEqual(badSig.status, 400);
    const good = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(event)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(good.status, 200, good.text);
    assert.strictEqual(good.json.duplicate, false);
    const duplicate = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(event)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(duplicate.json.duplicate, true);
    const cardRow = await db.query(
      `SELECT billing_status, card_last4, card_brand, stripe_payment_method_id FROM experiments WHERE id = $1`,
      [secondId]
    );
    assert.strictEqual(cardRow.rows[0].billing_status, 'card_on_file');
    assert.strictEqual(cardRow.rows[0].card_last4, '4242');
    assert.strictEqual(cardRow.rows[0].card_brand, 'visa');
    assert.ok(stripe.calls.some((call) => (
      call[0] === 'customers.update'
      && call[2]
      && call[2].invoice_settings
      && call[2].invoice_settings.default_payment_method === 'pm_test'
    )));
    assert.strictEqual(sent.filter((message) => message.subject === 'Card saved for Getting going').length, 1);
    const note = sent.find((message) => message.subject === 'Card saved for Getting going');
    assert.ok(note.text.includes('North Ltd'));
    assert.ok(note.text.includes('Visa ending 4242, expires 12/2030'));
    const setupRetrieve = stripe.calls.find((call) => call[0] === 'setupIntents.retrieve');
    assert.deepStrictEqual(setupRetrieve[2].expand, ['payment_method', 'latest_attempt']);
    assert.ok(stripe.calls.some((call) => call[0] === 'paymentMethods.retrieve' && call[1] === 'pm_test'));
    assert.ok(note.text.includes('#billing?test='));
    assert.strictEqual(note.to, 'lyle@pivitlab.test');

    const started = await request(ownerServer, 'PATCH', `/api/experiments/${secondId}/status`, { status: 'running' });
    assert.strictEqual(started.status, 200, started.text);
    assert.strictEqual(started.json.status, 'running');

    const hidden = await request(ownerServer, 'GET', '/api/admin/billing');
    assert.strictEqual(hidden.status, 404);
    const list = await request(adminServer, 'GET', '/api/admin/billing');
    assert.strictEqual(list.status, 200, list.text);
    const row = list.json.tests.find((test) => test.id === secondId);
    assert.ok(row);
    assert.strictEqual(row.plan_name, 'Getting going');
    assert.strictEqual(row.card.last4, '4242');
    assert.strictEqual(row.can_invoice, true);

    const invoice = await request(adminServer, 'POST', `/api/admin/billing/${secondId}/invoice`, { amount_pence: 15000 });
    assert.strictEqual(invoice.status, 200, invoice.text);
    const invoiceCall = stripe.calls.find((call) => call[0] === 'invoices.create');
    assert.strictEqual(invoiceCall[2].idempotencyKey, `invoice:${secondId}`);
    assert.strictEqual(invoiceCall[1].collection_method, 'charge_automatically');
    assert.strictEqual(invoiceCall[1].auto_advance, true);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(invoiceCall[1], 'default_tax_rates'), false);
    const itemCall = stripe.calls.find((call) => call[0] === 'invoiceItems.create');
    assert.strictEqual(itemCall[1].amount, 15000);
    assert.ok(itemCall[1].description.includes('Getting going'));
    assert.ok(itemCall[1].description.includes('Homepage headline'));
    assert.strictEqual(itemCall[1].metadata.test_id, secondId);
    const invoiced = await db.query(`SELECT billing_status, stripe_invoice_id FROM experiments WHERE id = $1`, [secondId]);
    assert.strictEqual(invoiced.rows[0].billing_status, 'invoiced');
    assert.strictEqual(invoiced.rows[0].stripe_invoice_id, 'in_test');
    const secondInvoice = await request(adminServer, 'POST', `/api/admin/billing/${secondId}/invoice`, { amount_pence: 15000 });
    assert.strictEqual(secondInvoice.status, 400);

    sent.length = 0;
    const failedEvent = {
      id: 'evt_fail',
      type: 'invoice.payment_failed',
      data: {
        object: {
          id: 'in_test',
          status: 'open',
          hosted_invoice_url: 'https://invoice.stripe.com/i/test',
          metadata: { test_id: secondId },
        },
      },
    };
    const failed = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(failedEvent)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(failed.status, 200, failed.text);
    const failedRow = await db.query(`SELECT billing_status FROM experiments WHERE id = $1`, [secondId]);
    assert.strictEqual(failedRow.rows[0].billing_status, 'payment_failed');
    assert.ok(sent.some((message) => message.to === 'ada@north.example' && message.text.includes('https://invoice.stripe.com/i/test')));
    assert.ok(sent.some((message) => message.to === 'lyle@pivitlab.test' && message.subject.includes('Payment failed')));

    const portal = await request(ownerServer, 'POST', `/api/experiments/${secondId}/billing/portal`, {});
    assert.strictEqual(portal.status, 200, portal.text);
    const portalCall = stripe.calls.find((call) => call[0] === 'portal');
    assert.strictEqual(portalCall[1].flow_data.type, 'payment_method_update');
    assert.strictEqual(portalCall[1].customer, 'cus_test');
    const otherPortal = await request(strangerServer, 'POST', `/api/experiments/${secondId}/billing/portal`, {});
    assert.strictEqual(otherPortal.status, 404);

    sent.length = 0;
    const closed = await request(adminServer, 'POST', `/api/admin/billing/${secondId}/close`, {
      reason: 'pivitlab could not run on the site',
    });
    assert.strictEqual(closed.status, 200, closed.text);
    assert.ok(stripe.calls.some((call) => call[0] === 'invoices.voidInvoice'));
    assert.ok(stripe.calls.some((call) => call[0] === 'paymentMethods.detach' && call[1] === 'pm_test'));
    const closedRow = await db.query(
      `SELECT billing_status, stripe_payment_method_id, close_reason FROM experiments WHERE id = $1`,
      [secondId]
    );
    assert.strictEqual(closedRow.rows[0].billing_status, 'closed_no_charge');
    assert.strictEqual(closedRow.rows[0].stripe_payment_method_id, null);
    assert.ok(sent.some((message) => message.to === 'ada@north.example' && message.text.includes('will not charge')));

    process.env.BILLING_ENABLED = 'false';
    delete process.env.STRIPE_SECRET_KEY;
    const fallback = await request(ownerServer, 'POST', `/api/experiments/${secondId}/billing/checkout`, {
      plan: 'going_places', country: 'GB', postcode: 'SW1A 1AA', consent: true,
    });
    assert.strictEqual(fallback.status, 200, fallback.text);
    assert.strictEqual(fallback.json.fallback, true);
    assert.ok(decodeURIComponent(fallback.json.mailto).includes('Quote request: Going places (from £229 excl. VAT)'));
    assert.ok(decodeURIComponent(fallback.json.mailto).includes('ada@north.example'));
    const freeStart = await request(ownerServer, 'PATCH', `/api/experiments/${firstId}/status`, { status: 'running' });
    assert.strictEqual(freeStart.status, 200, freeStart.text);

    const refundEvent = {
      id: 'evt_refund',
      type: 'charge.refunded',
      data: { object: { id: 'ch_refund', amount_refunded: 11900, currency: 'gbp', invoice: 'in_test' } },
    };
    process.env.STRIPE_SECRET_KEY = 'rk_test_billing';
    process.env.BILLING_ENABLED = 'true';
    const recorded = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(refundEvent)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(recorded.status, 200, recorded.text);
    const adjustment = await db.query(`SELECT kind, stripe_id, amount_pence, invoice_id, experiment_id FROM billing_adjustments`);
    assert.strictEqual(adjustment.rows[0].kind, 'refund');
    assert.strictEqual(adjustment.rows[0].stripe_id, 'ch_refund');
    assert.strictEqual(adjustment.rows[0].invoice_id, 'in_test');
    assert.strictEqual(adjustment.rows[0].experiment_id, secondId);
    const again = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(refundEvent)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(again.json.duplicate, true);
    const count = await db.query(`SELECT COUNT(*)::int AS n FROM billing_adjustments`);
    assert.strictEqual(count.rows[0].n, 1);

    const thin = await db.query(
      `INSERT INTO experiments (name, url_match, status, allowed_hosts, account_id, test_type, billing_plan, quoted_price_pence, billing_status)
       VALUES ('Thin card', '/thin', 'paused', ARRAY['shop.example'], $1, 'live', 'getting_going', 11900, 'awaiting_card')
       RETURNING id`,
      [northId]
    );
    const thinId = thin.rows[0].id;
    stripe.cardOnAttempt = true;
    const thinEvent = {
      id: 'evt_thin',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_thin',
          mode: 'setup',
          payment_status: 'no_payment_required',
          setup_intent: 'seti_thin',
          metadata: { test_id: thinId },
          client_reference_id: thinId,
        },
      },
    };
    const thinSaved = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(thinEvent)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(thinSaved.status, 200, thinSaved.text);
    const thinRow = await db.query(
      `SELECT card_last4, card_exp_year, stripe_payment_method_id FROM experiments WHERE id = $1`,
      [thinId]
    );
    assert.strictEqual(thinRow.rows[0].card_last4, '4242');
    assert.strictEqual(thinRow.rows[0].card_exp_year, 2028);
    assert.strictEqual(thinRow.rows[0].stripe_payment_method_id, 'pm_thin');
    const thinNote = sent.find((message) => message.text && message.text.includes('expires 12/2028'));
    assert.ok(thinNote);
    assert.ok(thinNote.text.includes('Visa ending 4242, expires 12/2028'));

    const late = await db.query(
      `INSERT INTO experiments (name, url_match, status, allowed_hosts, account_id, test_type, billing_plan, quoted_price_pence, billing_status)
       VALUES ('Late card', '/late', 'paused', ARRAY['shop.example'], $1, 'live', 'getting_going', 11900, 'awaiting_card')
       RETURNING id`,
      [northId]
    );
    const lateId = late.rows[0].id;
    stripe.cardOnAttempt = false;
    stripe.lateCard = false;
    const earlyEvent = {
      id: 'evt_late_checkout',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_late',
          mode: 'setup',
          payment_status: 'no_payment_required',
          setup_intent: 'seti_late',
          metadata: { test_id: lateId },
          client_reference_id: lateId,
        },
      },
    };
    const earlySaved = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(earlyEvent)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(earlySaved.status, 200, earlySaved.text);
    const earlyRow = await db.query(
      `SELECT card_last4, stripe_payment_method_id, billing_notified_at FROM experiments WHERE id = $1`,
      [lateId]
    );
    assert.strictEqual(earlyRow.rows[0].stripe_payment_method_id, 'pm_late');
    assert.strictEqual(earlyRow.rows[0].card_last4, null);
    assert.strictEqual(earlyRow.rows[0].billing_notified_at, null);
    assert.ok(!sent.some((message) => message.text && message.text.includes('expires 12/2029')));
    stripe.lateCard = true;
    const lateEvent = {
      id: 'evt_late_setup',
      type: 'setup_intent.succeeded',
      data: {
        object: {
          id: 'seti_late',
          payment_method: 'pm_late',
          metadata: { test_id: lateId },
        },
      },
    };
    const lateSaved = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(lateEvent)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(lateSaved.status, 200, lateSaved.text);
    const lateRow = await db.query(
      `SELECT card_brand, card_last4, card_exp_month, card_exp_year, billing_notified_at FROM experiments WHERE id = $1`,
      [lateId]
    );
    assert.strictEqual(lateRow.rows[0].card_brand, 'visa');
    assert.strictEqual(lateRow.rows[0].card_last4, '4242');
    assert.strictEqual(lateRow.rows[0].card_exp_month, 12);
    assert.strictEqual(lateRow.rows[0].card_exp_year, 2029);
    assert.ok(lateRow.rows[0].billing_notified_at);
    const lateNotes = sent.filter((message) => message.text && message.text.includes('expires 12/2029'));
    assert.strictEqual(lateNotes.length, 1);
    assert.ok(lateNotes[0].text.includes('Visa ending 4242, expires 12/2029'));
    assert.strictEqual(lateNotes[0].subject, 'Card saved for Getting going');
    const lateAgain = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify({
      id: 'evt_late_checkout_again',
      type: 'checkout.session.completed',
      data: { object: earlyEvent.data.object },
    })), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(lateAgain.status, 200, lateAgain.text);
    assert.strictEqual(sent.filter((message) => message.text && message.text.includes('expires 12/2029')).length, 1);

    const byIntent = {
      id: 'evt_refund_pi',
      type: 'charge.refunded',
      data: { object: { id: 'ch_refund_pi', amount_refunded: 500, currency: 'gbp', payment_intent: 'pi_test' } },
    };
    const linked = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(byIntent)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(linked.status, 200, linked.text);
    const paymentLookup = stripe.calls.find((call) => call[0] === 'invoicePayments.list');
    assert.strictEqual(paymentLookup[1].payment.type, 'payment_intent');
    assert.strictEqual(paymentLookup[1].payment.payment_intent, 'pi_test');
    const linkedRow = await db.query(
      `SELECT invoice_id, experiment_id FROM billing_adjustments WHERE stripe_id = 'ch_refund_pi'`
    );
    assert.strictEqual(linkedRow.rows[0].invoice_id, 'in_test');
    assert.strictEqual(linkedRow.rows[0].experiment_id, secondId);

    const unmatched = {
      id: 'evt_refund_none',
      type: 'charge.refunded',
      data: { object: { id: 'ch_refund_none', amount_refunded: 50, currency: 'gbp', payment_intent: 'pi_missing' } },
    };
    const kept = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(unmatched)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(kept.status, 200, kept.text);
    const keptRow = await db.query(
      `SELECT invoice_id, experiment_id FROM billing_adjustments WHERE stripe_id = 'ch_refund_none'`
    );
    assert.strictEqual(keptRow.rows[0].invoice_id, null);
    assert.strictEqual(keptRow.rows[0].experiment_id, null);

    stripe.failInvoiceLookup = true;
    const brokenLookup = {
      id: 'evt_refund_down',
      type: 'charge.refunded',
      data: { object: { id: 'ch_refund_down', amount_refunded: 25, currency: 'gbp', payment_intent: 'pi_down' } },
    };
    const stillRecorded = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(brokenLookup)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(stillRecorded.status, 200, stillRecorded.text);
    const downRow = await db.query(
      `SELECT invoice_id, experiment_id FROM billing_adjustments WHERE stripe_id = 'ch_refund_down'`
    );
    assert.strictEqual(downRow.rows[0].invoice_id, null);
    assert.strictEqual(downRow.rows[0].experiment_id, null);

    process.env.PIVIT_BILLING_ENABLED = 'false';
    process.env.BILLING_ENABLED = 'true';
    process.env.STRIPE_SECRET_KEY = 'rk_test_billing';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    const quiet = await db.query(
      `INSERT INTO experiments (name, url_match, status, allowed_hosts, account_id, test_type, billing_plan, quoted_price_pence, billing_status, stripe_payment_method_id)
       VALUES ('Hidden billing', '/hidden', 'draft', ARRAY['shop.example'], $1, 'live', 'getting_going', 11900, 'card_on_file', 'pm_hidden')
       RETURNING id`,
      [northId]
    );
    const quietId = quiet.rows[0].id;
    const quietView = await request(ownerServer, 'GET', `/api/experiments/${quietId}/billing`);
    assert.strictEqual(quietView.status, 200, quietView.text);
    assert.strictEqual(quietView.json.show, false);
    assert.ok(!quietView.text.includes('£'));
    assert.ok(!quietView.text.includes('119'));
    const quietCheckout = await request(ownerServer, 'POST', `/api/experiments/${quietId}/billing/checkout`, {
      plan: 'getting_going', country: 'GB', postcode: 'SW1A 1AA', consent: true,
    });
    assert.strictEqual(quietCheckout.status, 404, quietCheckout.text);
    assert.strictEqual(quietCheckout.json.error, 'Billing is not available.');
    const quietPortal = await request(ownerServer, 'POST', `/api/experiments/${quietId}/billing/portal`, {});
    assert.strictEqual(quietPortal.status, 404, quietPortal.text);
    const quietStart = await request(ownerServer, 'PATCH', `/api/experiments/${quietId}/status`, { status: 'running' });
    assert.strictEqual(quietStart.status, 200, quietStart.text);
    const adminStill = await request(adminServer, 'GET', '/api/admin/billing');
    assert.strictEqual(adminStill.status, 200, adminStill.text);
    assert.ok(adminStill.json.tests.some((test) => test.id === quietId));
    sent.length = 0;
    const quietFail = {
      id: 'evt_hidden_fail',
      type: 'invoice.payment_failed',
      data: {
        object: {
          id: 'in_hidden',
          status: 'open',
          hosted_invoice_url: 'https://invoice.stripe.com/i/hidden',
          metadata: { test_id: quietId },
        },
      },
    };
    await db.query(
      `UPDATE experiments SET billing_status = 'invoiced', stripe_invoice_id = 'in_hidden' WHERE id = $1`,
      [quietId]
    );
    const hiddenFailed = await request(webhookServer, 'POST', '/api/stripe/webhook', Buffer.from(JSON.stringify(quietFail)), {
      'content-type': 'application/json',
      'stripe-signature': 'good',
    });
    assert.strictEqual(hiddenFailed.status, 200, hiddenFailed.text);
    assert.ok(!sent.some((message) => message.to === 'ada@north.example'));
    assert.ok(sent.some((message) => message.to === 'lyle@pivitlab.test' && message.subject.includes('Payment failed')));
    sent.length = 0;
    const quietClose = await request(adminServer, 'POST', `/api/admin/billing/${quietId}/close`, {
      reason: 'Nothing to collect while billing is hidden',
    });
    assert.strictEqual(quietClose.status, 200, quietClose.text);
    assert.ok(!sent.some((message) => message.to === 'ada@north.example'));
    assert.ok(!sent.some((message) => message.tag === 'billing-no-charge'));
    process.env.PIVIT_BILLING_ENABLED = 'true';

    console.log('billing db tests passed');
  } finally {
    for (const server of servers) {
      await new Promise((resolve) => server.close(resolve));
    }
    try { await db.pool.end(); } catch (err) { /* pool may already be closed */ }
    await pg.dropDatabase(dbName);
    Object.keys(previous).forEach((name) => {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    });
    billing.setStripeFactory(null);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
