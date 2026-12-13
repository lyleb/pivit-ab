// Sentences that only make sense next to priced plans. The files on disk
// keep them, so PIVIT_BILLING_ENABLED=true serves the same pages as main.
// While the switch is off, the served HTML drops the price and the paid-plan
// wording. Terms are left as written: a solicitor reviews that page.

const { isBillingEnabled } = require('./billing-config');

const REPLACEMENTS = [
  [
    ' It is a £10 a month bolt-on. pivitlab does not take payment for it from this screen.',
    '',
  ],
  [
    ' This is included on paid plans. pivitlab has no priced plans yet. Paid plan is the switch that lets an agency use Send to GA4.',
    ' A platform admin switches Send to GA4 on for an agency.',
  ],
  [
    'or the agency is not on a paid plan',
    'or Send to GA4 is not switched on for the agency',
  ],
  [
    'Switch on Send to GA4 once a Platform admin has marked the agency as paid.',
    'Switch on Send to GA4 once a platform admin has switched it on for the agency.',
  ],
  [
    'Paid plan or Send to GA4 may be off',
    'Send to GA4 may be off',
  ],
];

function quietPublicHtml(html, env = process.env) {
  const source = String(html || '');
  if (isBillingEnabled(env)) return source;
  return REPLACEMENTS.reduce((text, [from, to]) => text.split(from).join(to), source);
}

module.exports = {
  REPLACEMENTS,
  quietPublicHtml,
};
