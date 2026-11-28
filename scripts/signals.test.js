// Signals page-view normalisation, sampling and the unwired snippet helper.
// No database. A/B test events are never sampled; these checks cover Signals only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const signals = require('../src/signals');
const { originAllowed } = require('../src/csrf');
const { startSignalsScheduler } = require('../src/signals-schedule');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

const pricing = signals.normalisePath(
  '/pricing?utm_source=newsletter&utm_medium=email&utm_campaign=spring&email=ada@example.com&fbclid=abc',
  {}
);
assert.strictEqual(pricing.path, '/pricing');
assert.strictEqual(pricing.utm_source, 'newsletter');
assert.strictEqual(pricing.utm_medium, 'email');
assert.strictEqual(pricing.utm_campaign, 'spring');
assert.ok(!JSON.stringify(pricing).includes('ada@example.com'));
assert.ok(!JSON.stringify(pricing).includes('fbclid'));

const full = signals.normalisePath(
  'https://shop.example/pricing/plans?utm_source=google&x=1',
  { utm_source: 'override' }
);
assert.strictEqual(full.path, '/pricing/plans');
assert.strictEqual(full.utm_source, 'override');

assert.strictEqual(signals.normalisePath('pricing', {}), null);
assert.strictEqual(signals.normalisePath('', {}), null);
assert.strictEqual(signals.normalisePath(12, {}), null);

const leaked = signals.normalisePath('/signup?utm_source=ada@example.com&utm_medium=email', {});
assert.strictEqual(leaked.utm_source, '');
assert.strictEqual(leaked.utm_medium, 'email');

assert.strictEqual(signals.referrerHost('https://News.Example/a/b?q=secret'), 'news.example');
assert.strictEqual(signals.referrerHost('https://news.example:8443/path'), 'news.example');
assert.strictEqual(signals.referrerHost('not a url'), '');
assert.strictEqual(signals.referrerHost(''), '');

assert.strictEqual(signals.deviceClass({ device: 'tablet' }), 'tablet');
assert.strictEqual(signals.deviceClass({ device: 'phone', viewport: 390 }), 'mobile');
assert.strictEqual(signals.deviceClass({ viewport: 800 }), 'tablet');
assert.strictEqual(signals.deviceClass({ viewport: 1280 }), 'desktop');
assert.strictEqual(
  signals.deviceClass({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Mobile/15E148' }),
  'tablet'
);
assert.strictEqual(
  signals.deviceClass({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Mobile/15E148' }),
  'mobile'
);
assert.strictEqual(signals.deviceClass({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }), 'desktop');
assert.strictEqual(signals.deviceClass({}), 'desktop');

assert.strictEqual(signals.cleanVisitorId('visitor01'), 'visitor01');
assert.strictEqual(signals.cleanVisitorId('ada@example.com'), null);
assert.strictEqual(signals.cleanVisitorId('short'), null);
assert.strictEqual(signals.cleanVisitorId(''), null);

assert.strictEqual(signals.keepPageview('visitor-a', 1), true);
assert.strictEqual(signals.keepPageview('visitor-a', 0), false);
assert.strictEqual(signals.keepPageview('visitor-a', 0.5), signals.keepPageview('visitor-a', 0.5));
let kept = 0;
for (let i = 0; i < 400; i += 1) {
  if (signals.keepPageview(`visitor${String(i).padStart(4, '0')}`, 0.5)) kept += 1;
}
assert.ok(kept > 100 && kept < 300, `expected a spread of samples, got ${kept}`);

assert.deepStrictEqual(
  signals.scaledCounts([
    { visitor_id: 'a', sample_rate: 0.25 },
    { visitor_id: 'a', sample_rate: 0.25 },
    { visitor_id: 'b', sample_rate: 0.25 },
    { visitor_id: 'b', sample_rate: 0.25 },
  ]),
  { pageviews: 16, visitors: 8 }
);
assert.deepStrictEqual(
  signals.scaledCounts([
    { visitor_id: 'a', sample_rate: 1 },
    { visitor_id: 'b', sample_rate: 1 },
  ]),
  { pageviews: 2, visitors: 2 }
);
assert.deepStrictEqual(signals.scaledCounts([]), { pageviews: 0, visitors: 0 });

assert.strictEqual(signals.signalsOn(null), false);
assert.strictEqual(signals.signalsOn({ site_enabled: false, account_enabled: false }), false);
assert.strictEqual(signals.signalsOn({ site_enabled: true, account_enabled: false }), true);
assert.strictEqual(signals.signalsOn({ site_enabled: false, account_enabled: true }), true);

assert.strictEqual(signals.retentionDays({}), 7);
assert.strictEqual(signals.retentionDays({ SIGNALS_RAW_RETENTION_DAYS: '14' }), 14);
assert.strictEqual(signals.retentionDays({ SIGNALS_RAW_RETENTION_DAYS: '0' }), 7);
assert.strictEqual(signals.retentionDays({ SIGNALS_RAW_RETENTION_DAYS: 'nope' }), 7);

const body = signals.signalsPageviewBody({
  site: 'site_abc',
  path: '/pricing?utm_source=news&email=ada@example.com',
  referrer: 'https://news.example/story',
  viewport: 390,
  visitor_id: 'visitor01',
});
assert.strictEqual(body.path, '/pricing');
assert.strictEqual(body.utm_source, 'news');
assert.strictEqual(body.referrer, 'news.example');
assert.strictEqual(body.device, 'mobile');
assert.strictEqual(body.visitor_id, 'visitor01');
assert.ok(!JSON.stringify(body).includes('ada@example.com'));
assert.ok(!JSON.stringify(body).includes('userAgent'));

const snippet = read('snippet/ab.js');
assert.strictEqual(snippet.split('signalsPageviewBody').length - 1, 1);
assert.ok(!snippet.includes('/api/signals'));
assert.ok(snippet.includes("API_BASE + '/api/event'"));
assert.ok(snippet.includes('A/B test events are never sampled'));
const helper = snippet.slice(
  snippet.indexOf('function signalsPageviewBody'),
  snippet.indexOf('function getVisitorId')
);
assert.ok(helper.includes('if (!hasTrackingConsent()) return null;'));
assert.ok(helper.includes('hasTrackingConsent()'));
assert.ok(!helper.includes('sendBeacon'));
assert.ok(!helper.includes('fetch('));
assert.ok(helper.includes('do not read or write a visitor id') || snippet.includes('do not read or write a visitor id'));

const signalsSrc = read('src/signals.js');
const routeSrc = read('src/routes/signals.js');
const eventsSrc = read('src/routes/events.js');
assert.ok(signalsSrc.includes('A/B test events are never sampled'));
assert.ok(signalsSrc.includes('hasTrackingConsent()'));
assert.ok(routeSrc.includes('hasTrackingConsent()'));
assert.ok(eventsSrc.includes('A/B test events are never sampled'));
assert.ok(!read('src/db/schema.sql').includes('signal_pageviews'));
assert.ok(read('src/db/migrate.js').includes("{ version: '027', name: 'signals', run: applySignals }"));

assert.strictEqual(originAllowed({
  method: 'POST',
  originalUrl: '/api/signals/pv',
  headers: { origin: 'https://shop.example' },
  get(name) { return this.headers[name]; },
}), true);

const previousEnv = process.env.NODE_ENV;
process.env.NODE_ENV = 'test';
const scheduler = startSignalsScheduler();
assert.strictEqual(typeof scheduler.stop, 'function');
scheduler.stop();
process.env.NODE_ENV = previousEnv;

console.log('signals tests passed');
