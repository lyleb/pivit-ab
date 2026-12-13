// Billing decisions that do not need Postgres: config defaults, Checkout
// parameters, the quote fallback copy, card-expiry warnings, and webhook
// status changes.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const plans = require('../src/billing-plans');
const config = require('../src/billing-config');
const events = require('../src/billing-events');
const { isMissingStripeCustomer } = require('../src/billing-stripe-error');
const { originAllowed } = require('../src/csrf');
const ui = require('../public/billing-ui');
const admin = require('../public/admin-ui');

function savedEnv(names) {
  const previous = {};
  names.forEach((name) => { previous[name] = process.env[name]; });
  return () => {
    names.forEach((name) => {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    });
  };
}

const restore = savedEnv([
  'BILLING_ENABLED', 'PIVIT_BILLING_ENABLED', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PUBLISHABLE_KEY', 'VAT_TAX_RATE_ID', 'BILLING_NOTIFY_EMAIL',
]);
delete process.env.BILLING_ENABLED;
delete process.env.PIVIT_BILLING_ENABLED;
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;
delete process.env.VAT_TAX_RATE_ID;
delete process.env.BILLING_NOTIFY_EMAIL;

assert.strictEqual(config.billingEnabled(), false);
assert.strictEqual(config.isBillingEnabled(), false);
assert.strictEqual(config.isBillingEnabled({ PIVIT_BILLING_ENABLED: 'true' }), true);
assert.strictEqual(config.isBillingEnabled({ PIVIT_BILLING_ENABLED: '1' }), true);
assert.strictEqual(config.isBillingEnabled({ PIVIT_BILLING_ENABLED: 'yes' }), true);
assert.strictEqual(config.isBillingEnabled({ PIVIT_BILLING_ENABLED: 'on' }), true);
assert.strictEqual(config.isBillingEnabled({ PIVIT_BILLING_ENABLED: 'false' }), false);
assert.strictEqual(config.isBillingEnabled({}), false);
assert.strictEqual(config.checkoutReady(), false);
assert.strictEqual(config.billingNotifyEmail(), 'info@pivitlab.com');
process.env.BILLING_ENABLED = 'true';
process.env.STRIPE_SECRET_KEY = 'rk_test_example';
assert.strictEqual(config.checkoutReady(), false);
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_example';
assert.strictEqual(config.checkoutReady(), true);
process.env.BILLING_ENABLED = 'false';
assert.strictEqual(config.checkoutReady(), false);
process.env.BILLING_NOTIFY_EMAIL = 'ops@pivitlab.com';
assert.strictEqual(config.billingNotifyEmail(), 'ops@pivitlab.com');
process.env.VAT_TAX_RATE_ID = ' txr_vat ';
assert.strictEqual(config.vatTaxRateId(), 'txr_vat');

const getting = plans.planById('getting_going');
const going = plans.planById('going_places');
assert.strictEqual(plans.formatPounds(null), '');
assert.strictEqual(plans.formatPounds(11900), '£119.00');
assert.strictEqual(getting.pricePence, 11900);
assert.strictEqual(going.pricePence, 22900);
assert.ok(plans.consentLine(getting).includes('from £119 excl. VAT'));
assert.ok(plans.consentLine(getting).includes("we won't charge and will remove your card"));
assert.ok(plans.consentLine(going).includes('Going places'));
const mailto = plans.quoteMailto({
  plan: getting,
  userName: 'North Ltd',
  userEmail: 'ada@north.example',
  site: 'shop.example',
});
assert.ok(mailto.startsWith('mailto:info@pivitlab.com?subject='));
assert.ok(decodeURIComponent(mailto).includes('Quote request: Getting going (from £119 excl. VAT)'));
assert.ok(decodeURIComponent(mailto).includes('Name: North Ltd'));
assert.ok(decodeURIComponent(mailto).includes('Email: ada@north.example'));
assert.ok(decodeURIComponent(mailto).includes('Site: shop.example'));
const noSite = plans.quoteBody({ plan: going, userName: 'Ada', userEmail: 'ada@north.example', site: '' });
assert.ok(!noSite.includes('Site:'));

const soon = new Date('2026-12-01T00:00:00Z');
assert.strictEqual(plans.cardExpiringSoon(12, 2026, soon), true);
assert.strictEqual(plans.cardExpiringSoon(2, 2027, soon), false);
assert.strictEqual(plans.cardExpiringSoon(11, 2026, soon), true);

const params = plans.checkoutSessionParams({
  customerId: 'cus_test',
  experimentId: '11111111-1111-1111-1111-111111111111',
  plan: getting,
  origin: 'https://pivitlab.com',
  identifier: 'pivitlab_setup_abcdefgh',
});
assert.strictEqual(params.mode, 'setup');
assert.strictEqual(params.currency, 'gbp');
assert.deepStrictEqual(params.allowed_payment_method_types, ['card', 'link']);
assert.strictEqual(Object.prototype.hasOwnProperty.call(params, 'payment_method_types'), false);
assert.deepStrictEqual(params.managed_payments, { enabled: false });
assert.strictEqual(Object.prototype.hasOwnProperty.call(params.setup_intent_data, 'usage'), false);
assert.strictEqual(params.setup_intent_data.description, 'Getting going card for a later charge');
assert.strictEqual(params.integration_identifier, 'pivitlab_setup_abcdefgh');
assert.match(plans.integrationIdentifier(Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])), /^pivitlab_setup_[a-z]{8}$/);
assert.strictEqual(params.metadata.quoted_price, '119.00');
assert.strictEqual(params.metadata.test_id, '11111111-1111-1111-1111-111111111111');

const experiment = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Homepage headline',
  billing_plan: 'getting_going',
  quoted_price_pence: 11900,
  billing_status: 'card_on_file',
  stripe_invoice_id: null,
};
const invoice = plans.invoiceCreateParams({
  customerId: 'cus_test',
  paymentMethodId: 'pm_test',
  experiment,
  taxRateId: 'txr_vat',
});
assert.strictEqual(invoice.collection_method, 'charge_automatically');
assert.strictEqual(invoice.auto_advance, true);
assert.deepStrictEqual(invoice.default_tax_rates, ['txr_vat']);
assert.strictEqual(invoice.metadata.plan, 'getting_going');
assert.strictEqual(invoice.metadata.quoted_price, '119.00');
assert.strictEqual(invoice.metadata.test_id, experiment.id);
const withoutVat = plans.invoiceCreateParams({
  customerId: 'cus_test',
  paymentMethodId: 'pm_test',
  experiment,
  taxRateId: '',
});
assert.strictEqual(Object.prototype.hasOwnProperty.call(withoutVat, 'default_tax_rates'), false);
assert.strictEqual(plans.invoiceIdempotencyKey(experiment), `invoice:${experiment.id}`);
assert.strictEqual(
  plans.invoiceIdempotencyKey(Object.assign({}, experiment, { stripe_invoice_id: 'in_old' })),
  `invoice:${experiment.id}:in_old`
);
assert.strictEqual(plans.lineDescription('Getting going', 'Homepage headline'), 'Getting going — Homepage headline');
const item = plans.invoiceItemParams({
  customerId: 'cus_test',
  invoiceId: 'in_1',
  amountPence: 15000,
  description: 'Getting going — Homepage headline',
  experiment,
});
assert.strictEqual(item.currency, 'gbp');
assert.strictEqual(item.amount, 15000);
assert.strictEqual(item.description, 'Getting going — Homepage headline');
assert.strictEqual(plans.normaliseInvoicePence(undefined, 11900).amount, 11900);
assert.strictEqual(plans.normaliseInvoicePence(10, 11900).ok, false);

const card = { id: 'pm_test', customer: 'cus_test', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 } };
const saved = events.applyBillingEvent({
  type: 'checkout.session.completed',
  object: { mode: 'setup', payment_status: 'no_payment_required', metadata: { test_id: experiment.id } },
  experiment: { id: experiment.id, billing_status: 'awaiting_card', stripe_customer_id: 'cus_test' },
  paymentMethod: card,
  now: new Date('2026-12-05T12:00:00Z'),
});
assert.strictEqual(saved.patch.billing_status, 'card_on_file');
assert.strictEqual(saved.patch.card_last4, '4242');
assert.strictEqual(saved.actions[0].type, 'default_payment_method');
assert.strictEqual(saved.emails[0].kind, 'card_saved');
assert.strictEqual(events.cardLine(card.card), 'Visa ending 4242, expires 12/2030');
const bare = events.applyBillingEvent({
  type: 'checkout.session.completed',
  object: { mode: 'setup', payment_status: 'no_payment_required', metadata: { test_id: experiment.id } },
  experiment: { id: experiment.id, billing_status: 'awaiting_card', stripe_customer_id: 'cus_test' },
  paymentMethod: { id: 'pm_bare', customer: 'cus_test' },
  now: new Date('2026-12-05T12:00:00Z'),
});
assert.strictEqual(bare.patch.stripe_payment_method_id, 'pm_bare');
assert.strictEqual(bare.patch.card_last4, null);
assert.deepStrictEqual(bare.emails, []);
assert.strictEqual(bare.patch.billing_notified_at, undefined);
const filledCard = Object.assign({}, card, { id: 'pm_bare' });
const filled = events.applyBillingEvent({
  type: 'setup_intent.succeeded',
  object: { metadata: { test_id: experiment.id } },
  experiment: Object.assign({ billing_status: 'card_on_file' }, bare.patch),
  paymentMethod: filledCard,
  now: new Date('2026-12-05T12:02:00Z'),
});
assert.strictEqual(filled.emails.length, 1);
assert.strictEqual(filled.emails[0].kind, 'card_saved');
assert.strictEqual(filled.patch.card_last4, '4242');
assert.ok(filled.patch.billing_notified_at);
const filledAgain = events.applyBillingEvent({
  type: 'checkout.session.completed',
  object: { mode: 'setup', payment_status: 'no_payment_required', metadata: { test_id: experiment.id } },
  experiment: Object.assign({ billing_status: 'card_on_file' }, bare.patch, filled.patch),
  paymentMethod: filledCard,
  now: new Date('2026-12-05T12:03:00Z'),
});
assert.deepStrictEqual(filledAgain.emails, []);
const again = events.applyBillingEvent({
  type: 'setup_intent.succeeded',
  object: { metadata: { test_id: experiment.id } },
  experiment: Object.assign({ billing_status: 'card_on_file', stripe_payment_method_id: 'pm_test', billing_notified_at: '2026-12-05T12:00:00Z' }, saved.patch),
  paymentMethod: card,
  now: new Date('2026-12-05T12:01:00Z'),
});
assert.deepStrictEqual(again.emails, []);

const expired = events.applyBillingEvent({
  type: 'checkout.session.expired',
  object: { metadata: { test_id: experiment.id } },
  experiment: { id: experiment.id, billing_status: 'awaiting_card', status: 'draft' },
  now: new Date('2026-12-05T12:00:00Z'),
});
assert.strictEqual(expired.leaveDraft, true);
assert.strictEqual(expired.patch.billing_status, undefined);
assert.strictEqual(expired.emails[0].kind, 'checkout_expired');
const reminded = events.applyBillingEvent({
  type: 'checkout.session.expired',
  object: {},
  experiment: { billing_status: 'awaiting_card', checkout_reminder_sent_at: '2026-12-05T12:00:00Z' },
  now: new Date('2026-12-05T13:00:00Z'),
});
assert.strictEqual(reminded.ignored, true);

const failed = events.applyBillingEvent({
  type: 'invoice.payment_failed',
  object: { id: 'in_1', status: 'open', hosted_invoice_url: 'https://invoice.stripe.com/i/test' },
  experiment: { billing_status: 'invoiced', stripe_invoice_id: 'in_1' },
  now: new Date('2026-12-05T12:00:00Z'),
});
assert.strictEqual(failed.patch.billing_status, 'payment_failed');
assert.deepStrictEqual(failed.emails.map((email) => email.kind), ['payment_failed_customer', 'payment_failed_operator']);
const action = events.applyBillingEvent({
  type: 'invoice.payment_action_required',
  object: { id: 'in_1', status: 'open', hosted_invoice_url: 'https://invoice.stripe.com/i/test' },
  experiment: { billing_status: 'invoiced' },
  now: new Date('2026-12-05T12:00:00Z'),
});
assert.strictEqual(action.patch.billing_status, 'payment_failed');
const paid = events.applyBillingEvent({
  type: 'invoice.paid',
  object: { id: 'in_1', status: 'paid' },
  experiment: { billing_status: 'invoiced' },
  now: new Date('2026-12-05T12:00:00Z'),
});
assert.strictEqual(paid.patch.billing_status, 'paid');
const voided = events.applyBillingEvent({
  type: 'invoice.voided',
  object: { id: 'in_1', status: 'void' },
  experiment: { billing_status: 'invoiced' },
  now: new Date('2026-12-05T12:00:00Z'),
});
assert.strictEqual(voided.patch.billing_status, 'card_on_file');
const updated = events.applyBillingEvent({
  type: 'payment_method.automatically_updated',
  object: { id: 'pm_test', card: { brand: 'mastercard', last4: '4444', exp_month: 1, exp_year: 2031 } },
  experiment: { stripe_payment_method_id: 'pm_test', card_last4: '4242' },
});
assert.strictEqual(updated.patch.card_last4, '4444');
assert.strictEqual(updated.patch.card_brand, 'mastercard');
const refund = events.applyBillingEvent({
  type: 'charge.refunded',
  object: { id: 'ch_1', amount_refunded: 11900, currency: 'gbp', invoice: 'in_1' },
});
assert.strictEqual(refund.record.kind, 'refund');
assert.strictEqual(refund.record.stripe_id, 'ch_1');
assert.strictEqual(refund.record.invoice_id, 'in_1');
const refundWithoutInvoice = events.applyBillingEvent({
  type: 'charge.refunded',
  object: { id: 'ch_2', amount_refunded: 100, currency: 'gbp', payment_intent: 'pi_2' },
});
assert.strictEqual(refundWithoutInvoice.record.invoice_id, '');
const note = events.applyBillingEvent({
  type: 'credit_note.created',
  object: { id: 'cn_1', amount: 1000, currency: 'gbp', invoice: 'in_1' },
});
assert.strictEqual(note.record.kind, 'credit_note');
assert.strictEqual(note.record.amount_pence, 1000);

assert.strictEqual(originAllowed({
  method: 'POST',
  originalUrl: '/api/stripe/webhook',
  headers: {},
}), true);

const quoteModel = ui.planStepModel({
  show: true,
  kind: 'paid',
  checkout: false,
  status: 'none',
  plans: [{ id: 'getting_going', name: 'Getting going', price_label: '£119', detail: '1,000 to 1,500 visits a week', consent: 'charge later' }],
  mailto: { getting_going: mailto },
});
assert.strictEqual(quoteModel.mode, 'quote');
const quoteHtml = ui.planStepHtml(quoteModel);
assert.ok(quoteHtml.includes('Request a quote for Getting going'));
assert.ok(quoteHtml.includes('excl. VAT'));
assert.ok(!quoteHtml.includes('Save card'));
const cardModel = ui.planStepModel({
  show: true,
  kind: 'paid',
  checkout: true,
  status: 'none',
  plans: [{ id: 'getting_going', name: 'Getting going', price_label: '£119', detail: 'up to 2 months', consent: plans.consentLine(getting) }],
  countries: [{ code: 'GB', name: 'United Kingdom' }],
});
const cardHtml = ui.planStepHtml(cardModel);
assert.ok(cardHtml.includes('Save card'));
assert.strictEqual(cardHtml.split('id="billing-card-note"').length - 1, 1);
assert.ok(cardHtml.includes('Billing country'));
assert.ok(cardHtml.includes('Postcode'));
assert.ok(cardHtml.includes('from £119 excl. VAT'));
assert.ok(cardHtml.includes('I agree to that charge'));
const cardNote = { innerHTML: 'stale', hidden: false };
ui.fillCardNote(cardNote, 'The card page could not be opened. Use Request a quote instead.', 'mailto:one@pivitlab.com');
ui.fillCardNote(cardNote, 'The card page could not be opened. Use Request a quote instead.', 'mailto:two@pivitlab.com');
assert.strictEqual(cardNote.innerHTML.split('<a ').length - 1, 1);
assert.strictEqual(cardNote.innerHTML.split('could not be opened').length - 1, 1);
assert.ok(cardNote.innerHTML.includes('mailto:two@pivitlab.com'));
assert.ok(!cardNote.innerHTML.includes('mailto:one@pivitlab.com'));
assert.strictEqual(cardNote.hidden, false);
ui.fillCardNote(cardNote, '');
assert.strictEqual(cardNote.innerHTML, '');
assert.strictEqual(cardNote.hidden, true);
const save = { inFlight: false };
const saveButton = { disabled: false };
assert.strictEqual(ui.beginCardSave(save, saveButton), true);
assert.strictEqual(saveButton.disabled, true);
assert.strictEqual(ui.beginCardSave(save, saveButton), false);
ui.endCardSave(save, saveButton);
assert.strictEqual(save.inFlight, false);
assert.strictEqual(saveButton.disabled, false);
assert.strictEqual(ui.isBillingEnabled({ billing_enabled: true }), true);
assert.strictEqual(ui.isBillingEnabled({ billing_enabled: false }), false);
assert.strictEqual(ui.isBillingEnabled({}), false);
assert.strictEqual(ui.isBillingEnabled(null), false);
assert.strictEqual(ui.planStepModel({ kind: 'free', show: false }).show, false);
const freeStep = ui.planStepHtml(ui.planStepModel({ kind: 'free', show: true, billing_enabled: true }));
assert.ok(freeStep.includes('No card needed'));
assert.ok(freeStep.includes('plan-free-tick'));
assert.ok(freeStep.includes('aria-hidden="true"'));
const table = ui.billingTableHtml([{
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Homepage headline',
  experiment_status: 'running',
  account_name: 'North Ltd',
  site: 'shop.example',
  plan_name: 'Getting going',
  quoted_price_label: '£119.00',
  quoted_price_pence: 11900,
  status_label: 'Card saved',
  can_invoice: true,
  can_close: true,
  card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2026, expiring: true },
}]);
assert.ok(table.includes('Create invoice'));
assert.ok(table.includes('Close without charge'));
assert.ok(table.includes('Expires within 30 days'));
assert.ok(table.includes('4242'));
assert.strictEqual(ui.poundsToPence('119.00'), 11900);
assert.strictEqual(ui.poundsToPence('119'), 11900);
assert.strictEqual(ui.poundsToPence('nope'), null);

const { freeTestOnlyFromRows } = require('../src/billing');
assert.strictEqual(freeTestOnlyFromRows([]), true);
assert.strictEqual(freeTestOnlyFromRows([{ test_type: 'demo', billing_plan: 'getting_going' }]), true);
assert.strictEqual(freeTestOnlyFromRows([{ test_type: 'live', billing_plan: 'free' }]), true);
assert.strictEqual(freeTestOnlyFromRows([{ test_type: 'live', billing_plan: null }]), true);
assert.strictEqual(freeTestOnlyFromRows([{ billing_plan: '' }]), true);
assert.strictEqual(freeTestOnlyFromRows([{ billing_plan: 'getting_going' }]), false);
assert.strictEqual(freeTestOnlyFromRows([{ billing_plan: 'going_places' }]), false);
assert.strictEqual(freeTestOnlyFromRows([{ billing_plan: 'enterprise' }]), false);
assert.strictEqual(freeTestOnlyFromRows([
  { test_type: 'demo', billing_plan: null },
  { test_type: 'live', billing_plan: 'free' },
]), true);
assert.strictEqual(freeTestOnlyFromRows([
  { test_type: 'live', billing_plan: 'free' },
  { test_type: 'live', billing_plan: null },
]), false);

assert.strictEqual(admin.canOpenBilling({ superadmin: true }), true);
assert.strictEqual(admin.canOpenBilling({ superadmin: true, view_as: { id: 'x' } }), false);
assert.strictEqual(admin.canOpenBilling({ membership: 'owner' }), false);
assert.strictEqual(admin.billingRoute('#billing?test=abc').test, 'abc');
assert.strictEqual(admin.billingRoute('#home'), null);
assert.strictEqual(admin.allowedHash({ site_grants: [{ role: 'editor' }], membership: 'collaborator' }, '#billing'), false);

assert.strictEqual(config.stripeModeFromSecret('rk_test_billing'), 'test');
assert.strictEqual(config.stripeModeFromSecret(' sk_test_billing '), 'test');
assert.strictEqual(config.stripeModeFromSecret('rk_live_billing'), 'live');
assert.strictEqual(config.stripeModeFromSecret('sk_live_billing'), 'live');
assert.strictEqual(config.stripeModeFromSecret(''), '');
assert.strictEqual(config.stripeModeFromSecret('pk_live_billing'), '');
assert.strictEqual(config.stripeModeFromSecret('rk_live'), '');
assert.strictEqual(config.stripeModeFromSecret('not-a-key'), '');

assert.strictEqual(isMissingStripeCustomer({
  code: 'resource_missing',
  message: "No such customer: 'cus_VkrreX9U97yAMH'",
}), true);
assert.strictEqual(isMissingStripeCustomer({
  code: 'resource_missing',
  param: 'customer',
  message: 'missing',
}), true);
assert.strictEqual(isMissingStripeCustomer({
  raw: { code: 'resource_missing', message: 'No such customer: cus_x' },
}), true);
assert.strictEqual(isMissingStripeCustomer({
  code: 'resource_missing',
  message: "No such payment_method: 'pm_x'",
  param: 'default_payment_method',
}), false);
assert.strictEqual(isMissingStripeCustomer({
  code: 'resource_missing',
  message: "No such tax rate: 'txr_x'",
}), false);
assert.strictEqual(isMissingStripeCustomer({
  code: 'card_declined',
  message: 'No such customer',
}), false);
assert.strictEqual(isMissingStripeCustomer(null), false);

const serverSrc = fs.readFileSync(path.join(__dirname, '../src/server.js'), 'utf8');
assert.ok(serverSrc.includes('reconcileStripeMode()'));
const setupDoc = fs.readFileSync(path.join(__dirname, '../docs/STRIPE_SETUP.md'), 'utf8');
assert.ok(setupDoc.includes('## Moving from sandbox to live'));
assert.ok(setupDoc.includes('https://pivitlab.com/api/stripe/webhook'));
assert.ok(setupDoc.includes('rk_live_'));
assert.ok(setupDoc.includes('PIVIT_BILLING_ENABLED'));
assert.ok(setupDoc.includes('## Hiding billing'));

const { quietPublicHtml } = require('../src/billing-copy');
const helpPage = fs.readFileSync(path.join(__dirname, '../public/help.html'), 'utf8');
assert.strictEqual(quietPublicHtml(helpPage, { PIVIT_BILLING_ENABLED: 'true' }), helpPage);
const quietHelp = quietPublicHtml(helpPage, {});
assert.ok(!quietHelp.includes('£10'));
assert.ok(!quietHelp.includes('paid plans'));
assert.ok(!quietHelp.includes('marked the agency as paid'));
assert.ok(quietHelp.includes('Signals counts visits, top pages and sources'));
assert.ok(quietHelp.includes('A platform admin switches Send to GA4 on for an agency.'));

const setupSrc = fs.readFileSync(path.join(__dirname, '../src/routes/setup.js'), 'utf8');
assert.ok(setupSrc.includes('billing_enabled: isBillingEnabled()'));

(async () => {
  const billing = require('../src/billing');
  delete process.env.PIVIT_BILLING_ENABLED;
  process.env.BILLING_ENABLED = 'true';
  process.env.STRIPE_SECRET_KEY = 'rk_test_example';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_example';
  const experiment = {
    id: '11111111-1111-1111-1111-111111111111',
    test_type: 'live',
    billing_plan: 'getting_going',
    billing_status: 'none',
    account_id: '22222222-2222-2222-2222-222222222222',
  };
  const hiddenCheckout = await billing.startCheckout({
    experiment,
    planId: 'getting_going',
    country: 'GB',
    postcode: 'SW1A 1AA',
    consent: true,
    email: 'ada@north.example',
    name: 'North',
  });
  assert.strictEqual(hiddenCheckout.ok, false);
  assert.strictEqual(hiddenCheckout.status, 404);
  assert.strictEqual(hiddenCheckout.error, 'Billing is not available.');
  assert.ok(!hiddenCheckout.url);
  const hiddenPortal = await billing.portalSession({
    id: experiment.id,
    stripe_customer_id: 'cus_test',
  });
  assert.strictEqual(hiddenPortal.status, 404);
  const hiddenBlock = await billing.liveStartBlock(experiment);
  assert.strictEqual(hiddenBlock, null);
  const hiddenView = await billing.billingView({
    experiment,
    userName: 'North',
    userEmail: 'ada@north.example',
  });
  assert.strictEqual(hiddenView.show, false);
  assert.ok(!JSON.stringify(hiddenView).includes('119'));
  assert.ok(!JSON.stringify(hiddenView).includes('£'));
  process.env.PIVIT_BILLING_ENABLED = 'true';
  process.env.BILLING_ENABLED = 'false';
  const checkoutOff = await billing.liveStartBlock(experiment);
  assert.strictEqual(checkoutOff, null);
  const demoBlock = await billing.liveStartBlock({ test_type: 'demo' });
  assert.strictEqual(demoBlock, null);
  process.env.BILLING_ENABLED = 'true';
  const demoStill = await billing.liveStartBlock({ test_type: 'demo', billing_plan: 'getting_going' });
  assert.strictEqual(demoStill, null);
  restore();
  console.log('billing tests passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
