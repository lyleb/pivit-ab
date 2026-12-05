// Stripe's "No such customer" error. Other resource_missing failures, such as
// a payment method or a tax rate, must not be treated as a stale customer.

function stripeErrorCode(err) {
  if (!err || typeof err !== 'object') return '';
  if (err.code) return String(err.code);
  if (err.raw && err.raw.code) return String(err.raw.code);
  return '';
}

function stripeErrorMessage(err) {
  if (!err || typeof err !== 'object') return '';
  if (err.message) return String(err.message);
  if (err.raw && err.raw.message) return String(err.raw.message);
  return '';
}

function stripeErrorParam(err) {
  if (!err || typeof err !== 'object') return '';
  if (err.param) return String(err.param);
  if (err.raw && err.raw.param) return String(err.raw.param);
  return '';
}

function isMissingStripeCustomer(err) {
  if (stripeErrorCode(err) !== 'resource_missing') return false;
  if (/no such customer/i.test(stripeErrorMessage(err))) return true;
  return stripeErrorParam(err) === 'customer';
}

module.exports = { isMissingStripeCustomer };
