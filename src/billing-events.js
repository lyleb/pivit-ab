// Pure Stripe event decisions. The caller loads the experiment, applies the
// patch, and sends the emails. Event ids are recorded by the caller so a
// repeat delivery does not run this twice.

const CARD_HELD = new Set(['card_on_file', 'invoiced', 'paid', 'payment_failed']);

function iso(now) {
  const at = now instanceof Date ? now : new Date();
  return at.toISOString();
}

function testIdFrom(object) {
  if (!object || typeof object !== 'object') return '';
  const meta = object.metadata || {};
  return String(meta.test_id || object.client_reference_id || '').trim();
}

function paymentMethodId(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return String(value.id || '');
}

function cardFields(paymentMethod) {
  const card = (paymentMethod && paymentMethod.card) || {};
  return {
    stripe_payment_method_id: paymentMethod && paymentMethod.id ? String(paymentMethod.id) : '',
    card_brand: card.brand || null,
    card_last4: card.last4 || null,
    card_exp_month: Number.isInteger(card.exp_month) ? card.exp_month : null,
    card_exp_year: Number.isInteger(card.exp_year) ? card.exp_year : null,
  };
}

function cardLine(card) {
  if (!card || !card.last4) return '';
  const raw = String(card.brand || 'card');
  const brand = raw.charAt(0).toUpperCase() + raw.slice(1);
  const month = Number(card.exp_month);
  const year = Number(card.exp_year);
  const exp = Number.isInteger(month) && Number.isInteger(year) ? `, expires ${month}/${year}` : '';
  return `${brand} ending ${card.last4}${exp}`;
}

function alreadyNotified(experiment, paymentMethodIdValue) {
  return !!(
    experiment
    && experiment.billing_notified_at
    && experiment.stripe_payment_method_id
    && experiment.stripe_payment_method_id === paymentMethodIdValue
  );
}

function saveCard(experiment, paymentMethod, now) {
  if (!experiment) return { ignored: true, reason: 'no-test' };
  if (experiment.billing_status === 'closed_no_charge' || experiment.billing_status === 'paid') {
    return { ignored: true, reason: 'closed' };
  }
  const fields = cardFields(paymentMethod);
  if (!fields.stripe_payment_method_id) return { ignored: true, reason: 'no-card' };
  const patch = Object.assign({}, fields, {
    billing_status: 'card_on_file',
    card_saved_at: experiment.card_saved_at || iso(now),
  });
  const customerId = paymentMethod.customer || experiment.stripe_customer_id || '';
  const actions = [];
  if (customerId) {
    actions.push({
      type: 'default_payment_method',
      customerId: typeof customerId === 'string' ? customerId : customerId.id,
      paymentMethodId: fields.stripe_payment_method_id,
    });
  }
  const emails = fields.card_last4 && !alreadyNotified(experiment, fields.stripe_payment_method_id)
    ? [{ kind: 'card_saved' }]
    : [];
  if (emails.length) patch.billing_notified_at = iso(now);
  return { patch, actions, emails };
}

function checkoutCompleted(experiment, session, paymentMethod, now) {
  if (!session || session.mode !== 'setup') return { ignored: true, reason: 'not-setup' };
  // Setup mode does not take a payment. payment_status is no_payment_required.
  if (session.payment_status && session.payment_status !== 'no_payment_required' && session.payment_status !== 'paid') {
    return { ignored: true, reason: 'unpaid' };
  }
  return saveCard(experiment, paymentMethod, now);
}

function checkoutExpired(experiment, now) {
  if (!experiment) return { ignored: true, reason: 'no-test' };
  if (CARD_HELD.has(experiment.billing_status) || experiment.billing_status === 'closed_no_charge') {
    return { ignored: true, reason: 'already-saved', leaveDraft: true };
  }
  if (experiment.checkout_reminder_sent_at) {
    return { ignored: true, reason: 'reminded', leaveDraft: true };
  }
  return {
    leaveDraft: true,
    patch: { checkout_reminder_sent_at: iso(now) },
    emails: [{ kind: 'checkout_expired' }],
  };
}

function setupFailed(experiment) {
  if (!experiment) return { ignored: true, reason: 'no-test' };
  if (CARD_HELD.has(experiment.billing_status) || experiment.billing_status === 'closed_no_charge') {
    return { ignored: true, reason: 'already-saved' };
  }
  return { patch: { billing_status: 'awaiting_card' } };
}

function paymentMethodUpdated(experiment, paymentMethod) {
  if (!experiment || !paymentMethod) return { ignored: true, reason: 'no-test' };
  const fields = cardFields(paymentMethod);
  if (!fields.stripe_payment_method_id) return { ignored: true, reason: 'no-card' };
  if (experiment.stripe_payment_method_id && experiment.stripe_payment_method_id !== fields.stripe_payment_method_id) {
    return { ignored: true, reason: 'different-card' };
  }
  return {
    patch: {
      card_brand: fields.card_brand,
      card_last4: fields.card_last4,
      card_exp_month: fields.card_exp_month,
      card_exp_year: fields.card_exp_year,
      stripe_payment_method_id: fields.stripe_payment_method_id,
    },
  };
}

function invoicePatch(eventType, invoice, experiment, now) {
  if (!invoice) return { ignored: true, reason: 'no-invoice' };
  const at = iso(now);
  let status = null;
  if (eventType === 'invoice.paid' || invoice.status === 'paid') status = 'paid';
  else if (eventType === 'invoice.payment_failed' || eventType === 'invoice.payment_action_required') status = 'payment_failed';
  else if (eventType === 'invoice.voided' || invoice.status === 'void') status = 'card_on_file';
  else if (eventType === 'invoice.finalized' || invoice.status === 'open') status = 'invoiced';
  else if (eventType === 'invoice.updated') {
    if (invoice.status === 'uncollectible') status = 'payment_failed';
  }
  if (!status) return { ignored: true, reason: 'no-status' };
  if (experiment && experiment.billing_status === 'closed_no_charge') {
    return { ignored: true, reason: 'closed' };
  }
  if (experiment && experiment.billing_status === 'paid' && status !== 'paid' && eventType !== 'invoice.voided') {
    return { ignored: true, reason: 'already-paid' };
  }
  const patch = { billing_status: status, stripe_invoice_id: invoice.id || null };
  if (status === 'invoiced') patch.invoiced_at = (experiment && experiment.invoiced_at) || at;
  if (status === 'paid') patch.paid_at = at;
  if (status === 'payment_failed') patch.payment_failed_at = at;
  const emails = [];
  if (eventType === 'invoice.payment_failed' || eventType === 'invoice.payment_action_required') {
    emails.push({ kind: 'payment_failed_customer', hostedInvoiceUrl: invoice.hosted_invoice_url || '' });
    emails.push({ kind: 'payment_failed_operator', hostedInvoiceUrl: invoice.hosted_invoice_url || '' });
  }
  return { patch, emails };
}

function adjustment(kind, object) {
  if (!object || !object.id) return { ignored: true, reason: 'no-id' };
  const amount = kind === 'refund'
    ? (Number.isInteger(object.amount_refunded) ? object.amount_refunded : object.amount)
    : object.amount;
  return {
    record: {
      kind,
      stripe_id: String(object.id),
      amount_pence: Number.isInteger(amount) ? amount : null,
      currency: object.currency || 'gbp',
      invoice_id: typeof object.invoice === 'string' ? object.invoice : (object.invoice && object.invoice.id) || '',
    },
  };
}

function applyBillingEvent({ type, object, experiment, paymentMethod, now }) {
  switch (type) {
    case 'checkout.session.completed':
      return checkoutCompleted(experiment, object, paymentMethod, now);
    case 'checkout.session.expired':
      return checkoutExpired(experiment, now);
    case 'setup_intent.succeeded':
      return saveCard(experiment, paymentMethod, now);
    case 'setup_intent.setup_failed':
      return setupFailed(experiment);
    case 'payment_method.automatically_updated':
      return paymentMethodUpdated(experiment, object);
    case 'invoice.finalized':
    case 'invoice.paid':
    case 'invoice.payment_failed':
    case 'invoice.payment_action_required':
    case 'invoice.updated':
    case 'invoice.voided':
      return invoicePatch(type, object, experiment, now);
    case 'charge.refunded':
      return adjustment('refund', object);
    case 'credit_note.created':
      return adjustment('credit_note', object);
    default:
      return { ignored: true, reason: 'unhandled' };
  }
}

module.exports = {
  CARD_HELD,
  testIdFrom,
  paymentMethodId,
  cardFields,
  cardLine,
  applyBillingEvent,
};
