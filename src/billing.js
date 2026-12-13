// Pay-after-test billing. The card is saved with Checkout in setup mode and
// charged later from an invoice Lyle creates. Nothing here runs unless
// checkoutReady() is true, except reading rows and the quote fallback.

const db = require('./db');
const { isUuid } = require('./site-domain');
const mailer = require('./mailer');
const { publicAppOrigin } = require('./app-origin');
const { createStripeClient } = require('./stripe-client');
const { isMissingStripeCustomer } = require('./billing-stripe-error');
const {
  billingEnabled,
  isBillingEnabled,
  stripeSecret,
  webhookSecret,
  vatTaxRateId,
  billingNotifyEmail,
  checkoutReady,
} = require('./billing-config');
const { normaliseCountry, countryName, countryOptions } = require('./billing-countries');
const {
  PLANS,
  PAID_PLAN_IDS,
  planById,
  isPaidPlan,
  formatPounds,
  consentLine,
  quoteMailto,
  cardExpiringSoon,
  checkoutSessionParams,
  lineDescription,
  invoiceCreateParams,
  invoiceItemParams,
  normaliseInvoicePence,
  invoiceIdempotencyKey,
} = require('./billing-plans');
const { applyBillingEvent, testIdFrom, paymentMethodId, cardLine } = require('./billing-events');

let stripeFactory = (key) => createStripeClient(key);

function setStripeFactory(fn) {
  stripeFactory = typeof fn === 'function' ? fn : ((key) => createStripeClient(key));
}

function stripeClient() {
  const key = stripeSecret();
  if (!key) return null;
  return stripeFactory(key);
}

function origin() {
  return publicAppOrigin();
}

function normalisePostcode(value) {
  const text = String(value || '').trim();
  if (!text || text.length > 16) return '';
  if (/[\u0000-\u001f]/.test(text)) return '';
  return text;
}

function planName(id) {
  if (id === 'free') return 'Free';
  if (id === 'enterprise') return 'Enterprise or Agency';
  const plan = planById(id);
  return plan ? plan.name : '';
}

function siteLabel(row) {
  if (!row) return '';
  if (row.site_name) return String(row.site_name);
  const domains = row.site_domains || row.allowed_hosts;
  if (Array.isArray(domains) && domains.length) return String(domains[0]);
  return '';
}

async function markFreeTest(client, accountId, experimentId, testType) {
  if (testType === 'demo') return false;
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text))`, [`billing:${accountId}`]);
  const { rows } = await client.query(
    `SELECT id FROM experiments
     WHERE account_id = $1
       AND id <> $2
       AND COALESCE(test_type, 'live') <> 'demo'
     LIMIT 1`,
    [accountId, experimentId]
  );
  if (rows.length) return false;
  await client.query(
    `UPDATE experiments
     SET billing_plan = 'free', quoted_price_pence = 0, billing_status = 'none'
     WHERE id = $1`,
    [experimentId]
  );
  return true;
}

// Display only. The account is still on the free first test when there is no
// non-demo experiment yet, or exactly one and it is the free plan (or still
// unmarked, which isFirstLiveTest also treats as the first live test). A
// second non-demo experiment, or any paid plan, is past that.
function freeTestOnlyFromRows(rows) {
  const live = (rows || []).filter((row) => {
    const type = row && row.test_type ? row.test_type : 'live';
    return type !== 'demo';
  });
  if (live.length > 1) return false;
  if (live.length === 0) return true;
  const plan = live[0].billing_plan;
  return plan == null || plan === '' || plan === 'free';
}

async function isFirstLiveTest(experiment) {
  if (!experiment || experiment.test_type === 'demo') return false;
  if (experiment.billing_plan === 'free') return true;
  if (experiment.billing_plan) return false;
  const { rows } = await db.query(
    `SELECT id FROM experiments
     WHERE account_id = $1
       AND COALESCE(test_type, 'live') <> 'demo'
       AND (created_at, id) < ($2::timestamptz, $3::uuid)
     LIMIT 1`,
    [experiment.account_id, experiment.created_at, experiment.id]
  );
  return rows.length === 0;
}

async function liveStartBlock(experiment) {
  if (!isBillingEnabled()) return null;
  if (!billingEnabled()) return null;
  if (!experiment || experiment.test_type === 'demo') return null;
  if (experiment.billing_plan === 'free') return null;
  if (await isFirstLiveTest(experiment)) return null;
  if (experiment.billing_plan === 'enterprise') {
    return 'Enterprise or Agency is arranged with us. Email info@pivitlab.com.';
  }
  const cardReady = experiment.stripe_payment_method_id
    && ['card_on_file', 'invoiced', 'paid', 'payment_failed'].includes(experiment.billing_status);
  if (cardReady) return null;
  if (experiment.billing_status === 'closed_no_charge') {
    return 'This test was closed without a charge, and the card has been removed.';
  }
  return 'Save a card on the plan step before this test can go live. The card is checked now and charged once after the test finishes. If pivitlab cannot run on your site, you will not be charged.';
}

async function loadExperiment(experimentId) {
  const { rows } = await db.query(
    `SELECT e.*, a.name AS account_name, a.stripe_customer_id,
            s.name AS site_name, s.domains AS site_domains
     FROM experiments e
     JOIN accounts a ON a.id = e.account_id
     LEFT JOIN sites s ON s.id = e.site_id
     WHERE e.id = $1`,
    [experimentId]
  );
  return rows[0] || null;
}

async function accountContact(accountId, userId) {
  if (userId) {
    const user = await db.query(
      `SELECT email FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId]
    );
    if (user.rows[0] && user.rows[0].email) return user.rows[0].email;
  }
  const owners = await db.query(
    `SELECT u.email
     FROM memberships m
     JOIN users u ON u.id = m.user_id
     WHERE m.account_id = $1
       AND m.role = 'owner'
       AND m.removed_at IS NULL
       AND u.deleted_at IS NULL
     ORDER BY m.created_at
     LIMIT 1`,
    [accountId]
  );
  return (owners.rows[0] && owners.rows[0].email) || '';
}

function quoteLinks(experiment, userName, userEmail) {
  const site = siteLabel(experiment);
  const links = {};
  PAID_PLAN_IDS.forEach((id) => {
    links[id] = quoteMailto({
      plan: PLANS[id],
      userName,
      userEmail,
      site,
    });
  });
  return links;
}

function publicCard(experiment, now) {
  if (!experiment || !experiment.card_last4) return null;
  const expiring = cardExpiringSoon(experiment.card_exp_month, experiment.card_exp_year, now);
  return {
    brand: experiment.card_brand || '',
    last4: experiment.card_last4,
    exp_month: experiment.card_exp_month,
    exp_year: experiment.card_exp_year,
    expiring,
    removed: experiment.billing_status === 'closed_no_charge',
  };
}

async function billingView({ experiment, userName, userEmail, now }) {
  if (!isBillingEnabled()) {
    return {
      show: false,
      billing_enabled: false,
      checkout: false,
      kind: experiment && experiment.test_type === 'demo' ? 'demo' : 'hidden',
    };
  }
  const first = await isFirstLiveTest(experiment);
  const ready = checkoutReady();
  const base = {
    billing_enabled: billingEnabled(),
    checkout: ready,
    countries: countryOptions(),
    plans: PAID_PLAN_IDS.map((id) => ({
      id,
      name: PLANS[id].name,
      price_pence: PLANS[id].pricePence,
      price_label: PLANS[id].priceLabel,
      detail: PLANS[id].detail,
      consent: consentLine(PLANS[id]),
    })),
  };
  if (experiment.test_type === 'demo') {
    return Object.assign(base, { show: false, kind: 'demo' });
  }
  if (first) {
    return Object.assign(base, {
      show: billingEnabled(),
      kind: 'free',
      status: 'none',
      plan: 'free',
    });
  }
  return Object.assign(base, {
    show: true,
    kind: 'paid',
    status: experiment.billing_status || 'none',
    plan: experiment.billing_plan || '',
    quoted_price_pence: experiment.quoted_price_pence,
    quoted_price_label: formatPounds(experiment.quoted_price_pence),
    country: experiment.billing_country || '',
    postcode: experiment.billing_postcode || '',
    card: publicCard(experiment, now),
    can_update_card: ready && !!experiment.stripe_customer_id && experiment.billing_status !== 'closed_no_charge',
    mailto: quoteLinks(experiment, userName, userEmail),
    enterprise_mailto: 'mailto:info@pivitlab.com',
  });
}

const MISSING_CUSTOMER_INVOICE = 'Stripe has no customer for this account. The stored customer was cleared. Save a card on the test again before creating an invoice.';
const MISSING_CUSTOMER_PORTAL = 'Stripe has no customer for this account. The stored customer was cleared. Save a card again.';

async function clearStoredCustomer(accountId, customerId) {
  if (!accountId || !customerId) return false;
  const result = await db.query(
    `UPDATE accounts SET stripe_customer_id = NULL
     WHERE id = $1 AND stripe_customer_id = $2`,
    [accountId, customerId]
  );
  return result.rowCount > 0;
}

async function storeNewCustomer(accountId, customerId) {
  const updated = await db.query(
    `UPDATE accounts
     SET stripe_customer_id = $2
     WHERE id = $1 AND stripe_customer_id IS NULL
     RETURNING stripe_customer_id`,
    [accountId, customerId]
  );
  if (updated.rows[0]) return customerId;
  const current = await db.query(
    `SELECT stripe_customer_id FROM accounts WHERE id = $1`,
    [accountId]
  );
  return (current.rows[0] && current.rows[0].stripe_customer_id) || customerId;
}

async function createStripeCustomer(stripe, experiment, profile) {
  const fields = { metadata: { account_id: experiment.account_id } };
  if (profile && profile.email) fields.email = profile.email;
  if (profile && profile.name) fields.name = profile.name;
  if (profile && profile.country) {
    fields.address = { country: profile.country, postal_code: profile.postcode };
  }
  const customer = await stripe.customers.create(fields);
  const storedId = await storeNewCustomer(experiment.account_id, customer.id);
  experiment.stripe_customer_id = storedId;
  return storedId;
}

async function dropMissingCustomer(experiment) {
  const previous = experiment.stripe_customer_id || '';
  if (previous) {
    await clearStoredCustomer(experiment.account_id, previous);
    experiment.stripe_customer_id = null;
  }
  return previous;
}

async function ensureCustomer(stripe, experiment, { email, name, country, postcode }) {
  const profile = { email, name, country, postcode };
  const address = { country, postal_code: postcode };
  if (experiment.stripe_customer_id) {
    try {
      await stripe.customers.update(experiment.stripe_customer_id, {
        email: email || undefined,
        name: name || undefined,
        address,
      });
      return experiment.stripe_customer_id;
    } catch (err) {
      if (!isMissingStripeCustomer(err)) throw err;
      const previous = await dropMissingCustomer(experiment);
      const created = await createStripeCustomer(stripe, experiment, profile);
      console.log(`[billing] Stripe customer ${previous} is missing; cleared the stored id and created ${created}.`);
      return created;
    }
  }
  return createStripeCustomer(stripe, experiment, profile);
}

function logStripeFailure(label, err) {
  console.error(label, err && err.message, err && err.code, err && err.type);
}

function rejectRemovedCheckoutParams(params) {
  if (params && Object.prototype.hasOwnProperty.call(params, 'payment_method_types')) {
    throw new Error('payment_method_types must not be sent');
  }
}

async function startCheckout({ experiment, planId, country, postcode, consent, email, name }) {
  if (!isBillingEnabled()) return { ok: false, status: 404, error: 'Billing is not available.' };
  const plan = planById(planId);
  if (!plan) return { ok: false, status: 400, error: 'Choose Getting going or Going places.' };
  if (experiment.test_type === 'demo') return { ok: false, status: 400, error: 'A demo test does not need a card.' };
  if (await isFirstLiveTest(experiment)) {
    return { ok: false, status: 400, error: 'This test is free. No card is needed.' };
  }
  if (consent !== true) {
    return { ok: false, status: 400, error: 'Tick the box to agree to the charge after the test finishes.' };
  }
  const countryCode = normaliseCountry(country);
  const postal = normalisePostcode(postcode);
  if (!countryCode) return { ok: false, status: 400, error: 'Choose a billing country.' };
  if (!postal) return { ok: false, status: 400, error: 'Enter a billing postcode.' };
  const quote = quoteMailto({
    plan,
    userName: name,
    userEmail: email,
    site: siteLabel(experiment),
  });
  if (!checkoutReady()) return { ok: true, fallback: true, mailto: quote };
  const stripe = stripeClient();
  if (!stripe) return { ok: true, fallback: true, mailto: quote };
  try {
    const customerId = await ensureCustomer(stripe, experiment, {
      email,
      name,
      country: countryCode,
      postcode: postal,
    });
    const params = checkoutSessionParams({
      customerId,
      experimentId: experiment.id,
      plan,
      origin: origin(),
    });
    rejectRemovedCheckoutParams(params);
    const session = await stripe.checkout.sessions.create(params);
    await db.query(
      `UPDATE experiments
       SET billing_plan = $2,
           quoted_price_pence = $3,
           billing_status = 'awaiting_card',
           billing_country = $4,
           billing_postcode = $5,
           billing_contact_email = $6,
           billing_consent_at = now(),
           checkout_session_id = $7
       WHERE id = $1`,
      [experiment.id, plan.id, plan.pricePence, countryCode, postal, email || null, session.id]
    );
    return { ok: true, url: session.url };
  } catch (err) {
    logStripeFailure('[billing] checkout session was not created', err);
    return { ok: true, fallback: true, mailto: quote };
  }
}

async function portalSession(experiment) {
  if (!isBillingEnabled()) return { ok: false, status: 404, error: 'Billing is not available.' };
  if (!checkoutReady()) return { ok: false, status: 400, error: 'Card updates are not switched on yet.' };
  if (!experiment.stripe_customer_id) return { ok: false, status: 400, error: 'There is no card on file yet.' };
  const stripe = stripeClient();
  if (!stripe) return { ok: false, status: 400, error: 'Card updates are not switched on yet.' };
  const returnUrl = `${origin()}/index.html#experiment/${experiment.id}`;
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: experiment.stripe_customer_id,
      return_url: returnUrl,
      flow_data: {
        type: 'payment_method_update',
        after_completion: {
          type: 'redirect',
          redirect: { return_url: returnUrl },
        },
      },
    });
    return { ok: true, url: session.url };
  } catch (err) {
    if (!isMissingStripeCustomer(err)) throw err;
    const previous = await dropMissingCustomer(experiment);
    console.log(`[billing] Stripe customer ${previous} is missing; cleared the stored id.`);
    return { ok: false, status: 400, error: MISSING_CUSTOMER_PORTAL };
  }
}

function statusLabel(status) {
  return {
    none: 'No plan yet',
    awaiting_card: 'Waiting for a card',
    card_on_file: 'Card saved',
    invoiced: 'Invoiced',
    paid: 'Paid',
    payment_failed: 'Payment failed',
    closed_no_charge: 'Closed, no charge',
  }[status] || status || '';
}

async function listForAdmin(now) {
  const { rows } = await db.query(
    `SELECT e.id, e.name, e.status AS experiment_status, e.test_type,
            e.billing_plan, e.quoted_price_pence, e.billing_status,
            e.card_brand, e.card_last4, e.card_exp_month, e.card_exp_year,
            e.stripe_invoice_id, e.stripe_payment_method_id, e.created_at,
            e.billing_country, e.billing_postcode, e.close_reason,
            a.id AS account_id, a.name AS account_name,
            s.name AS site_name, s.domains AS site_domains
     FROM experiments e
     JOIN accounts a ON a.id = e.account_id
     LEFT JOIN sites s ON s.id = e.site_id
     WHERE COALESCE(e.test_type, 'live') <> 'demo'
     ORDER BY e.created_at DESC`
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    experiment_status: row.experiment_status,
    account_id: row.account_id,
    account_name: row.account_name,
    site: siteLabel(row),
    plan: row.billing_plan || '',
    plan_name: planName(row.billing_plan) || 'Not chosen',
    quoted_price_pence: row.quoted_price_pence,
    quoted_price_label: row.billing_plan === 'free' ? '' : formatPounds(row.quoted_price_pence),
    status: row.billing_status,
    status_label: statusLabel(row.billing_status),
    card: publicCard(row, now),
    can_invoice: row.billing_status === 'card_on_file' && !!row.stripe_payment_method_id,
    can_close: ['awaiting_card', 'card_on_file', 'invoiced', 'payment_failed'].includes(row.billing_status),
    country: countryName(row.billing_country) || row.billing_country || '',
    postcode: row.billing_postcode || '',
  }));
}

async function createTestInvoice({ experiment, amountPence }) {
  if (experiment.billing_status === 'paid') {
    return { ok: false, status: 400, error: 'This test is already paid.' };
  }
  if (experiment.billing_status === 'closed_no_charge') {
    return { ok: false, status: 400, error: 'This test was closed without a charge.' };
  }
  if (!experiment.stripe_payment_method_id || !experiment.stripe_customer_id) {
    return { ok: false, status: 400, error: 'There is no card on file for this test.' };
  }
  if (['invoiced', 'payment_failed'].includes(experiment.billing_status) && experiment.stripe_invoice_id) {
    return { ok: false, status: 400, error: 'An invoice already exists. Use the payment link if it failed, or void it in Stripe before creating another.' };
  }
  const amount = normaliseInvoicePence(amountPence, experiment.quoted_price_pence);
  if (!amount.ok) return { ok: false, status: 400, error: amount.error };
  if (!checkoutReady()) return { ok: false, status: 400, error: 'Billing is not switched on.' };
  const stripe = stripeClient();
  if (!stripe) return { ok: false, status: 400, error: 'Billing is not switched on.' };
  const description = lineDescription(planName(experiment.billing_plan) || 'Test', experiment.name);
  const taxRate = vatTaxRateId();
  const idempotencyKey = invoiceIdempotencyKey(experiment);
  let finalInvoice;
  try {
    const invoice = await stripe.invoices.create(
      invoiceCreateParams({
        customerId: experiment.stripe_customer_id,
        paymentMethodId: experiment.stripe_payment_method_id,
        experiment,
        taxRateId: taxRate,
      }),
      { idempotencyKey }
    );
    if (!invoice || !invoice.id) return { ok: false, status: 502, error: 'Stripe did not return an invoice.' };
    if (invoice.status === 'draft') {
      await stripe.invoiceItems.create(
        invoiceItemParams({
          customerId: experiment.stripe_customer_id,
          invoiceId: invoice.id,
          amountPence: amount.amount,
          description,
          experiment,
        }),
        { idempotencyKey: `invoice-item:${experiment.id}:${invoice.id}` }
      );
    }
    finalInvoice = invoice.status === 'draft'
      ? await stripe.invoices.finalizeInvoice(invoice.id)
      : invoice;
  } catch (err) {
    if (!isMissingStripeCustomer(err)) throw err;
    const previous = await dropMissingCustomer(experiment);
    console.log(`[billing] Stripe customer ${previous} is missing; cleared the stored id.`);
    return { ok: false, status: 400, error: MISSING_CUSTOMER_INVOICE };
  }
  await db.query(
    `UPDATE experiments
     SET stripe_invoice_id = $2,
         billing_status = CASE WHEN $3 = 'paid' THEN 'paid'::public.billing_status ELSE 'invoiced'::public.billing_status END,
         invoiced_at = COALESCE(invoiced_at, now()),
         paid_at = CASE WHEN $3 = 'paid' THEN now() ELSE paid_at END
     WHERE id = $1`,
    [experiment.id, finalInvoice.id, finalInvoice.status || 'open']
  );
  return {
    ok: true,
    invoice_id: finalInvoice.id,
    status: finalInvoice.status || 'open',
    hosted_invoice_url: finalInvoice.hosted_invoice_url || '',
    amount_pence: amount.amount,
  };
}

async function customerEmails(experiment) {
  const found = new Set();
  if (experiment.billing_contact_email) found.add(String(experiment.billing_contact_email).trim().toLowerCase());
  const { rows } = await db.query(
    `SELECT u.email
     FROM memberships m
     JOIN users u ON u.id = m.user_id
     WHERE m.account_id = $1
       AND m.role = 'owner'
       AND m.removed_at IS NULL
       AND u.deleted_at IS NULL`,
    [experiment.account_id]
  );
  rows.forEach((row) => {
    if (row.email) found.add(String(row.email).trim().toLowerCase());
  });
  return [...found].filter(Boolean);
}

async function closeWithoutCharge({ experiment, reason }) {
  const text = String(reason || '').trim();
  if (text.length < 3) return { ok: false, status: 400, error: 'Add a short reason.' };
  if (text.length > 500) return { ok: false, status: 400, error: 'Keep the reason under 500 characters.' };
  if (experiment.billing_status === 'paid') {
    return { ok: false, status: 400, error: 'This test is already paid. Refund it in Stripe if the money should go back.' };
  }
  if (experiment.billing_status === 'closed_no_charge') {
    return { ok: true, already: true };
  }
  const stripe = stripeClient();
  if (stripe && experiment.stripe_invoice_id && ['invoiced', 'payment_failed'].includes(experiment.billing_status)) {
    try {
      await stripe.invoices.voidInvoice(experiment.stripe_invoice_id);
    } catch (err) {
      console.error('[billing] invoice was not voided', err && err.message);
      return { ok: false, status: 502, error: 'The open invoice could not be voided, so the card was left in place.' };
    }
  }
  if (stripe && experiment.stripe_payment_method_id) {
    try {
      await stripe.paymentMethods.detach(experiment.stripe_payment_method_id);
    } catch (err) {
      const message = String((err && err.message) || '');
      if (!/not attached|already been detached|No such payment_method/i.test(message)) {
        console.error('[billing] card was not detached', message);
        return { ok: false, status: 502, error: 'The card could not be removed, so the test was not closed.' };
      }
    }
  }
  await db.query(
    `UPDATE experiments
     SET billing_status = 'closed_no_charge',
         closed_at = now(),
         close_reason = $2,
         stripe_payment_method_id = NULL
     WHERE id = $1`,
    [experiment.id, text]
  );
  if (!isBillingEnabled()) return { ok: true, emailed: 0 };
  const recipients = await customerEmails(experiment);
  const subject = `No charge for ${experiment.name}`;
  const body = [
    `Hello,`,
    `We will not charge you for “${experiment.name}”, and we have removed the card from your pivitlab account.`,
    text,
    `Nothing is due.`,
  ].join('\n\n');
  for (const to of recipients) {
    await mailer.sendEmail({ to, subject, text: body, tag: 'billing-no-charge' });
  }
  return { ok: true, emailed: recipients.length };
}

function adminTestUrl(experimentId) {
  return `${origin()}/index.html#billing?test=${experimentId}`;
}

async function sendOperator(subject, text) {
  return mailer.sendEmail({
    to: billingNotifyEmail(),
    subject,
    text,
    tag: 'billing-operator',
    buttonLabel: 'Open in pivitlab',
    href: text.match(/https?:\/\/\S+/) ? text.match(/https?:\/\/\S+/)[0] : '',
  });
}

async function deliverEmails(experiment, emails, extra) {
  const showBilling = isBillingEnabled();
  const plan = planName(experiment.billing_plan) || 'a plan';
  const price = formatPounds(experiment.quoted_price_pence) || 'the quoted price';
  const site = siteLabel(experiment);
  const link = adminTestUrl(experiment.id);
  const storedCard = cardLine({
    brand: experiment.card_brand,
    last4: experiment.card_last4,
    exp_month: experiment.card_exp_month,
    exp_year: experiment.card_exp_year,
  });
  const card = storedCard || 'the card just saved';
  for (const email of emails) {
    if (email.kind === 'card_saved') {
      const fresh = (extra && extra.card) || card;
      await sendOperator(
        `Card saved for ${plan}`,
        [
          'A card is on file for a pivitlab test. Nothing has been charged.',
          `Plan: ${plan}`,
          `Quoted price: ${price} excl. VAT`,
          `Account: ${experiment.account_name || ''}`,
          `Site: ${site || 'not set'}`,
          `Test: ${experiment.name}`,
          `Card: ${fresh}`,
          `Open the test: ${link}`,
        ].join('\n')
      );
    } else if (email.kind === 'checkout_expired') {
      if (!showBilling) continue;
      const href = (extra && extra.reminderUrl) || `${origin()}/index.html#experiment/${experiment.id}`;
      const to = (await customerEmails(experiment))[0];
      if (!to) continue;
      await mailer.sendEmail({
        to,
        subject: `Save a card to run your ${plan} test`,
        text: [
          `We saved “${experiment.name}” as a draft. The card link expired before a card was saved, so nothing was charged.`,
          `Save a card when you are ready. The test can go live once the card is on file. If pivitlab cannot run on your site, we will not charge you and we will remove the card.`,
          `Plan: ${plan} (from ${price} excl. VAT).`,
        ].join('\n\n'),
        tag: 'billing-card-reminder',
        buttonLabel: 'Save card',
        href,
      });
    } else if (email.kind === 'payment_failed_customer') {
      if (!showBilling) continue;
      const href = email.hostedInvoiceUrl || '';
      const recipients = await customerEmails(experiment);
      for (const to of recipients) {
        await mailer.sendEmail({
          to,
          subject: `pivitlab could not charge the card for ${experiment.name}`,
          text: [
            `We could not take payment for “${experiment.name}” (${plan}, ${price} excl. VAT; VAT added if it applies).`,
            href
              ? `Use this link to pay or to update the card. It opens the invoice Stripe hosts.\n${href}`
              : 'Reply to this email and we will send a fresh link.',
          ].join('\n\n'),
          tag: 'billing-payment-failed',
          buttonLabel: href ? 'Open invoice' : '',
          href,
        });
      }
    } else if (email.kind === 'payment_failed_operator') {
      await sendOperator(
        `Payment failed for ${experiment.name}`,
        [
          `The card on file was not charged for “${experiment.name}”.`,
          `Plan: ${plan}`,
          `Quoted price: ${price} excl. VAT`,
          `Account: ${experiment.account_name || ''}`,
          `Site: ${site || 'not set'}`,
          email.hostedInvoiceUrl ? `Invoice: ${email.hostedInvoiceUrl}` : 'Stripe did not return an invoice link.',
          `Open the test: ${link}`,
        ].join('\n')
      );
    }
  }
}

async function applyPatch(client, experimentId, patch) {
  if (!patch || !Object.keys(patch).length) return;
  const allowed = [
    'billing_status', 'stripe_payment_method_id', 'card_brand', 'card_last4',
    'card_exp_month', 'card_exp_year', 'card_saved_at', 'billing_notified_at',
    'checkout_reminder_sent_at', 'stripe_invoice_id', 'invoiced_at', 'paid_at',
    'payment_failed_at',
  ];
  const sets = [];
  const values = [];
  allowed.forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) return;
    values.push(patch[key]);
    const cast = key === 'billing_status' ? '::public.billing_status' : '';
    sets.push(`${key} = $${values.length + 1}${cast}`);
  });
  if (!sets.length) return;
  values.unshift(experimentId);
  await client.query(
    `UPDATE experiments SET ${sets.join(', ')} WHERE id = $1`,
    values
  );
}

async function rememberEvent(client, event) {
  const inserted = await client.query(
    `INSERT INTO stripe_events (event_id, event_type)
     VALUES ($1, $2)
     ON CONFLICT (event_id) DO NOTHING
     RETURNING event_id`,
    [event.id, event.type]
  );
  return inserted.rows.length > 0;
}

async function experimentsForPaymentMethod(client, paymentMethodIdValue) {
  const { rows } = await client.query(
    `SELECT e.*, a.name AS account_name, a.stripe_customer_id,
            s.name AS site_name, s.domains AS site_domains
     FROM experiments e
     JOIN accounts a ON a.id = e.account_id
     LEFT JOIN sites s ON s.id = e.site_id
     WHERE e.stripe_payment_method_id = $1`,
    [paymentMethodIdValue]
  );
  return rows;
}

async function experimentForInvoice(client, invoiceId, testId) {
  if (testId && isUuid(testId)) {
    const byTest = await client.query(
      `SELECT e.*, a.name AS account_name, a.stripe_customer_id,
              s.name AS site_name, s.domains AS site_domains
       FROM experiments e
       JOIN accounts a ON a.id = e.account_id
       LEFT JOIN sites s ON s.id = e.site_id
       WHERE e.id = $1`,
      [testId]
    );
    if (byTest.rows[0]) return byTest.rows[0];
  }
  if (!invoiceId) return null;
  const byInvoice = await client.query(
    `SELECT e.*, a.name AS account_name, a.stripe_customer_id,
            s.name AS site_name, s.domains AS site_domains
     FROM experiments e
     JOIN accounts a ON a.id = e.account_id
     LEFT JOIN sites s ON s.id = e.site_id
     WHERE e.stripe_invoice_id = $1`,
    [invoiceId]
  );
  return byInvoice.rows[0] || null;
}

async function retrievePaymentMethod(stripe, id) {
  if (!stripe || !id || !stripe.paymentMethods || !stripe.paymentMethods.retrieve) return null;
  return stripe.paymentMethods.retrieve(id);
}

function cardFromAttempt(setupIntent) {
  const attempt = setupIntent && setupIntent.latest_attempt;
  const card = attempt && attempt.payment_method_details && attempt.payment_method_details.card;
  if (card && card.last4) return card;
  return null;
}

async function retrieveSetupIntent(stripe, id) {
  if (!stripe || !stripe.setupIntents || !stripe.setupIntents.retrieve || !id) return null;
  try {
    return await stripe.setupIntents.retrieve(id, { expand: ['payment_method', 'latest_attempt'] });
  } catch (err) {
    console.warn('[billing] setup intent expand failed', err && err.message);
    return stripe.setupIntents.retrieve(id);
  }
}

// The webhook can arrive before brand, last4 and expiry are on the PaymentMethod.
// Retrieve it, and fall back to the setup attempt when that object is still thin.
async function paymentMethodForSetup(stripe, setupIntent) {
  if (!setupIntent) return null;
  let method = setupIntent.payment_method && typeof setupIntent.payment_method === 'object'
    ? setupIntent.payment_method
    : null;
  const pmId = paymentMethodId(method) || paymentMethodId(setupIntent.payment_method);
  if (pmId && (!method || !method.card || !method.card.last4)) {
    const full = await retrievePaymentMethod(stripe, pmId);
    if (full) method = full;
  }
  const card = (method && method.card && method.card.last4 && method.card) || cardFromAttempt(setupIntent);
  const id = (method && method.id) || pmId;
  if (!id) return null;
  const base = method || { id };
  if (card && (!base.card || !base.card.last4)) return Object.assign({}, base, { id, card });
  return base;
}

async function paymentMethodForEvent(stripe, type, object) {
  if (!object) return null;
  if (type === 'checkout.session.completed') {
    const setupId = paymentMethodId(object.setup_intent);
    const setupIntent = setupId
      ? await retrieveSetupIntent(stripe, setupId)
      : (typeof object.setup_intent === 'object' ? object.setup_intent : null);
    return paymentMethodForSetup(stripe, setupIntent);
  }
  if (type === 'setup_intent.succeeded') {
    const setupIntent = object.id ? await retrieveSetupIntent(stripe, object.id) : object;
    return paymentMethodForSetup(stripe, setupIntent || object);
  }
  return null;
}

// API 2026-09-30 does not return charge.invoice. The invoice is on the
// invoice payment for this PaymentIntent. The stored test is matched from
// that invoice id. An empty result still lets the refund be recorded.
async function invoiceIdForCharge(stripe, charge) {
  if (!charge) return '';
  const direct = paymentMethodId(charge.invoice);
  if (direct) return direct;
  const paymentIntentId = paymentMethodId(charge.payment_intent);
  if (!paymentIntentId || !stripe || !stripe.invoicePayments || !stripe.invoicePayments.list) return '';
  try {
    const list = await stripe.invoicePayments.list({
      payment: { type: 'payment_intent', payment_intent: paymentIntentId },
      limit: 1,
    });
    const row = list && Array.isArray(list.data) ? list.data[0] : null;
    return row ? paymentMethodId(row.invoice) : '';
  } catch (err) {
    console.warn('[billing] refund invoice was not found', err && err.message, err && err.code, err && err.type);
    return '';
  }
}

async function freshCheckoutUrl(experiment) {
  if (!isBillingEnabled() || !checkoutReady() || !isPaidPlan(experiment.billing_plan)) return '';
  const stripe = stripeClient();
  if (!stripe || !experiment.stripe_customer_id) return '';
  const plan = planById(experiment.billing_plan);
  let customerId = experiment.stripe_customer_id;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const params = checkoutSessionParams({
        customerId,
        experimentId: experiment.id,
        plan,
        origin: origin(),
      });
      rejectRemovedCheckoutParams(params);
      const session = await stripe.checkout.sessions.create(params);
      await db.query(
        `UPDATE experiments SET checkout_session_id = $2, billing_status = 'awaiting_card' WHERE id = $1 AND billing_status IN ('none', 'awaiting_card')`,
        [experiment.id, session.id]
      );
      return session.url || '';
    } catch (err) {
      if (attempt === 0 && isMissingStripeCustomer(err)) {
        try {
          const previous = await dropMissingCustomer(experiment);
          customerId = await createStripeCustomer(stripe, experiment, {
            email: experiment.billing_contact_email || '',
            name: experiment.account_name || '',
            country: experiment.billing_country || '',
            postcode: experiment.billing_postcode || '',
          });
          console.log(`[billing] Stripe customer ${previous} is missing; cleared the stored id and created ${customerId}.`);
          continue;
        } catch (createErr) {
          logStripeFailure('[billing] replacement card link was not created', createErr);
          return '';
        }
      }
      logStripeFailure('[billing] replacement card link was not created', err);
      return '';
    }
  }
  return '';
}

async function runStripeActions(stripe, actions) {
  for (const action of actions || []) {
    if (action.type === 'default_payment_method') {
      await stripe.customers.update(action.customerId, {
        invoice_settings: { default_payment_method: action.paymentMethodId },
      });
    }
  }
}

async function processWebhookEvent(event, stripe) {
  if (!event || !event.id || !event.type) {
    return { ok: false, status: 400, error: 'Missing event.' };
  }
  const object = event.data && event.data.object;
  const type = event.type;
  let paymentMethod = null;
  if (type === 'checkout.session.completed' || type === 'setup_intent.succeeded') {
    paymentMethod = await paymentMethodForEvent(stripe, type, object);
  }
  let chargeInvoiceId = '';
  if (type === 'charge.refunded') chargeInvoiceId = await invoiceIdForCharge(stripe, object);

  const client = await db.pool.connect();
  let result = { ignored: true };
  let experiment = null;
  let emails = [];
  try {
    await client.query('BEGIN');
    const fresh = await rememberEvent(client, event);
    if (!fresh) {
      await client.query('COMMIT');
      return { ok: true, duplicate: true };
    }
    if (type === 'payment_method.automatically_updated') {
      const rows = await experimentsForPaymentMethod(client, object && object.id);
      for (const row of rows) {
        const decision = applyBillingEvent({ type, object, experiment: row, paymentMethod: object });
        if (decision.patch) await applyPatch(client, row.id, decision.patch);
      }
      await client.query('COMMIT');
      return { ok: true, updated: rows.length };
    }
    if (type === 'charge.refunded' || type === 'credit_note.created') {
      const decision = applyBillingEvent({ type, object });
      if (decision.record) {
        const invoiceId = decision.record.invoice_id || chargeInvoiceId;
        const testId = testIdFrom(object);
        const matched = await experimentForInvoice(client, invoiceId, testId);
        await client.query(
          `INSERT INTO billing_adjustments (experiment_id, account_id, kind, stripe_id, amount_pence, currency, invoice_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (kind, stripe_id) DO NOTHING`,
          [
            matched ? matched.id : null,
            matched ? matched.account_id : null,
            decision.record.kind,
            decision.record.stripe_id,
            decision.record.amount_pence,
            decision.record.currency,
            invoiceId || null,
          ]
        );
      }
      await client.query('COMMIT');
      return { ok: true, recorded: true };
    }

    const testId = testIdFrom(object);
    const invoiceId = type.startsWith('invoice.') ? (object && object.id) : '';
    experiment = await experimentForInvoice(client, invoiceId, testId);
    result = applyBillingEvent({
      type,
      object,
      experiment,
      paymentMethod,
    });
    if (experiment && result.patch) await applyPatch(client, experiment.id, result.patch);
    if (experiment && result.patch) {
      experiment = Object.assign({}, experiment, result.patch);
    }
    emails = result.emails || [];
    if (result.actions && stripe) await runStripeActions(stripe, result.actions);
    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* already failing */ }
    throw err;
  } finally {
    client.release();
  }

  let reminderUrl = '';
  if (emails.some((email) => email.kind === 'checkout_expired') && experiment) {
    reminderUrl = await freshCheckoutUrl(experiment);
  }
  if (emails.length && experiment) {
    const cardText = cardLine(paymentMethod && paymentMethod.card);
    await deliverEmails(experiment, emails, { reminderUrl, card: cardText });
  }
  return { ok: true, ignored: !!result.ignored, type };
}

function verifyWebhook(stripe, rawBody, signature) {
  const secret = webhookSecret();
  if (!secret || !stripe) {
    const error = new Error('Stripe billing is not configured.');
    error.status = 503;
    throw error;
  }
  if (!signature) {
    const error = new Error('Missing Stripe signature.');
    error.status = 400;
    throw error;
  }
  try {
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch (err) {
    const error = new Error('Invalid Stripe signature.');
    error.status = 400;
    throw error;
  }
}

module.exports = {
  setStripeFactory,
  stripeClient,
  markFreeTest,
  freeTestOnlyFromRows,
  isFirstLiveTest,
  liveStartBlock,
  loadExperiment,
  accountContact,
  billingView,
  startCheckout,
  portalSession,
  listForAdmin,
  createTestInvoice,
  closeWithoutCharge,
  processWebhookEvent,
  verifyWebhook,
  quoteLinks,
  statusLabel,
  planName,
};
