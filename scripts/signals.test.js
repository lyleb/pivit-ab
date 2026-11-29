// Signals page-view normalisation, sampling and the snippet beacon.
// No database. A/B test events are never sampled; these checks cover Signals only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const signals = require('../src/signals');
const runtime = require('../snippet/ab.js');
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

assert.strictEqual(signals.publicSignalsConfig(null), null);
assert.strictEqual(signals.publicSignalsConfig({
  site_enabled: false,
  account_enabled: false,
  signals_sample_rate: '1.00000',
}), null);
assert.deepStrictEqual(signals.publicSignalsConfig({
  site_enabled: true,
  account_enabled: false,
  signals_sample_rate: '0.50000',
}), { enabled: true, sample_rate: 0.5 });
assert.deepStrictEqual(signals.publicSignalsConfig({
  site_enabled: false,
  account_enabled: true,
  signals_sample_rate: 1,
}), { enabled: true, sample_rate: 1 });
assert.strictEqual(signals.publicSignalsConfig({
  site_enabled: true,
  account_enabled: false,
  signals_sample_rate: 0,
}), null);

const snippet = read('snippet/ab.js');
assert.ok(snippet.includes("API_BASE + '/api/event'"));
assert.ok(snippet.includes("'/api/signals/pv'"));
assert.ok(snippet.includes('A/B test events are never sampled'));
assert.ok(snippet.includes('if (!hasTrackingConsent()) return null;'));
assert.ok(snippet.includes('do not read or write a visitor id'));
assert.ok(snippet.includes('keepalive: true'));
assert.ok(snippet.includes('Signals page views follow the address'));
const init = snippet.slice(snippet.indexOf('async function init'));
const revealAt = init.indexOf('revealPage();\n      // After the reveal');
const loadSendAt = init.indexOf('scheduleSignalsPageview(window.location.href)');
assert.ok(revealAt !== -1 && loadSendAt > revealAt);
const refresh = init.slice(init.indexOf('function refreshAfterNavigation'), init.indexOf('if (spaRecheckAllowed'));
assert.ok(refresh.indexOf("nextMode.type === 'edit'") < refresh.indexOf('scheduleSignalsPageview(href)'));
assert.ok(refresh.includes('scheduleSignalsPageview(href)'));
assert.ok(init.includes('signalsRoute.schedule()'));
assert.ok(init.includes("data-spa=\"off\""));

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
assert.strictEqual(originAllowed({
  method: 'PATCH',
  originalUrl: '/api/sites/00000000-0000-4000-8000-000000000001/signals',
  headers: {},
  get(name) { return this.headers[name]; },
}), false);

const signalsReport = require('../src/signals-report');
assert.strictEqual(signalsReport.parseSignalsDays(undefined), 7);
assert.strictEqual(signalsReport.parseSignalsDays(''), 7);
assert.strictEqual(signalsReport.parseSignalsDays('7'), 7);
assert.strictEqual(signalsReport.parseSignalsDays('30'), 30);
assert.strictEqual(signalsReport.parseSignalsDays('14'), null);
assert.strictEqual(signalsReport.parseSignalsDays('7abc'), null);
assert.deepStrictEqual(signalsReport.parseSignalsEnabled({ enabled: true }), { ok: true, enabled: true });
assert.strictEqual(signalsReport.parseSignalsEnabled({ enabled: 'yes' }).ok, false);
assert.strictEqual(signalsReport.parseSignalsEnabled({ sample_rate: 0.5 }).ok, false);
assert.strictEqual(signalsReport.sourceLabel({ utm_source: 'newsletter', utm_medium: 'email', referrer_host: 'news.example' }), 'newsletter / email');
assert.strictEqual(signalsReport.sourceLabel({ utm_source: 'ads', utm_medium: '', referrer_host: 'news.example' }), 'ads');
assert.strictEqual(signalsReport.sourceLabel({ utm_source: '', utm_medium: '', referrer_host: 'news.example' }), 'news.example');
assert.strictEqual(signalsReport.sourceLabel({}), 'Direct');
const reportDays = signalsReport.londonDaysEnding(new Date('2026-11-29T15:00:00Z'), 7);
assert.strictEqual(reportDays.length, 7);
assert.strictEqual(reportDays[6], '2026-11-29');
assert.strictEqual(reportDays[0], '2026-11-23');
assert.strictEqual(new Set(reportDays).size, 7);

const previousEnv = process.env.NODE_ENV;
process.env.NODE_ENV = 'test';
const scheduler = startSignalsScheduler();
assert.strictEqual(typeof scheduler.stop, 'function');
scheduler.stop();
process.env.NODE_ENV = previousEnv;

const on = { enabled: true, sample_rate: 1 };
function page(extra) {
  return Object.assign({
    config: on,
    consent: true,
    href: 'https://shop.example/pricing?utm_source=news&utm_medium=email&utm_campaign=spring&email=ada@example.com&fbclid=abc',
    referrer: 'https://news.example/story?q=secret',
    visitorId: 'visitor01',
    width: 390,
    site: 'site_abc',
  }, extra || {});
}

assert.strictEqual(runtime.signalsConfigFrom({}), null);
assert.strictEqual(runtime.signalsConfigFrom({ experiments: [] }), null);
assert.strictEqual(runtime.signalsConfigFrom({ signals: { enabled: false, sample_rate: 1 } }), null);
assert.strictEqual(runtime.signalsConfigFrom({ signals: { enabled: true } }), null);
assert.deepStrictEqual(runtime.signalsConfigFrom({ signals: { enabled: true, sample_rate: 1 } }), on);

assert.strictEqual(runtime.signalsPageviewBody(page({ config: null })), null);
assert.strictEqual(runtime.signalsPageviewBody(page({ config: { enabled: false, sample_rate: 1 } })), null);
assert.strictEqual(runtime.signalsPageviewBody(page({ consent: false })), null);
assert.strictEqual(runtime.signalsPageviewBody(page({ preview: true })), null);
assert.strictEqual(runtime.signalsPageviewBody(page({ edit: true })), null);
assert.strictEqual(runtime.signalsPageviewBody(page({ devicePreview: true })), null);
assert.strictEqual(runtime.signalsPageviewBody(page({ testTraffic: true })), null);
assert.strictEqual(runtime.signalsPageviewBody(page({ visitorId: 'v_ptvisitor1' })), null);
assert.strictEqual(runtime.signalsPageviewBody(page({ visitorId: 'ada@example.com' })), null);

const sentBody = runtime.signalsPageviewBody(page());
assert.strictEqual(sentBody.path, '/pricing');
assert.strictEqual(sentBody.path.indexOf('?'), -1);
assert.strictEqual(sentBody.utm_source, 'news');
assert.strictEqual(sentBody.utm_medium, 'email');
assert.strictEqual(sentBody.utm_campaign, 'spring');
assert.strictEqual(sentBody.referrer, 'news.example');
assert.strictEqual(sentBody.device, 'mobile');
assert.strictEqual(sentBody.visitor_id, 'visitor01');
assert.strictEqual(sentBody.site, 'site_abc');
const dumped = JSON.stringify(sentBody);
assert.ok(!dumped.includes('ada@example.com'));
assert.ok(!dumped.includes('fbclid'));
assert.ok(!dumped.includes('secret'));
assert.ok(!dumped.includes('https://'));
const sameOrigin = runtime.signalsPageviewBody(page({
  href: 'https://shop.example/pricing',
  referrer: 'https://shop.example/blog?token=secret',
}));
assert.strictEqual(sameOrigin.referrer, '');
assert.ok(!JSON.stringify(sameOrigin).includes('secret'));
assert.strictEqual(runtime.signalsPageviewBody(page({ width: 800 })).device, 'tablet');
assert.strictEqual(runtime.signalsPageviewBody(page({ width: 1280 })).device, 'desktop');

let compared = 0;
let clientKept = 0;
let droppedId = null;
let keptId = null;
for (let i = 0; i < 80; i += 1) {
  const id = `sample${String(i).padStart(4, '0')}`;
  const serverKeeps = signals.keepPageview(id, 0.5);
  const clientKeeps = runtime.signalsKeepPageview(id, 0.5);
  assert.strictEqual(clientKeeps, serverKeeps);
  compared += 1;
  if (clientKeeps) {
    clientKept += 1;
    keptId = keptId || id;
  } else {
    droppedId = droppedId || id;
  }
}
assert.strictEqual(compared, 80);
assert.ok(clientKept > 15 && clientKept < 65, `expected a spread of samples, got ${clientKept}`);
assert.strictEqual(runtime.signalsPageviewBody(page({
  config: { enabled: true, sample_rate: 0.5 },
  visitorId: droppedId,
})), null);
assert.strictEqual(runtime.signalsPageviewBody(page({
  config: { enabled: true, sample_rate: 0.5 },
  visitorId: keptId,
})).visitor_id, keptId);
assert.strictEqual(runtime.signalsKeepPageview('visitor01', 1), true);
assert.strictEqual(runtime.signalsKeepPageview('visitor01', 0), false);

function fakeTimers() {
  let next = 1;
  const queue = [];
  return {
    set(fn, ms) {
      const id = next++;
      queue.push({ id, fn, ms });
      return id;
    },
    clear(id) {
      const index = queue.findIndex((item) => item.id === id);
      if (index >= 0) queue.splice(index, 1);
    },
    flush(ms) {
      const due = queue.filter((item) => item.ms <= ms);
      due.forEach((item) => {
        const index = queue.indexOf(item);
        if (index >= 0) queue.splice(index, 1);
      });
      due.forEach((item) => item.fn());
    },
    pending() { return queue.length; },
  };
}

function fakeBrowser(start) {
  const listeners = {};
  const win = {
    location: { href: start },
    history: {
      pushState(_state, _title, url) {
        win.location.href = new URL(url, win.location.href).toString();
      },
      replaceState(_state, _title, url) {
        win.location.href = new URL(url, win.location.href).toString();
      },
    },
    addEventListener(name, fn) {
      listeners[name] = listeners[name] || [];
      listeners[name].push(fn);
    },
  };
  win.emit = (name) => (listeners[name] || []).forEach((fn) => fn());
  return win;
}

function trackingTransport(bucket) {
  return {
    sendBeacon(url, payload) {
      bucket.push({ url, payload });
      return true;
    },
    fetch() { throw new Error('fetch should wait until sendBeacon declines'); },
  };
}

function report(reporter, href, transport, extra) {
  return reporter.report(Object.assign({
    consent: true,
    href,
    referrer: 'https://news.example/story',
    visitorId: 'visitor01',
    width: 1280,
    site: 'site_abc',
    apiBase: 'https://pivitlab.com',
    transport,
  }, extra || {}));
}

const quiet = [];
const offReporter = runtime.createSignalsReporter();
offReporter.remember({ experiments: [] });
assert.strictEqual(report(offReporter, 'https://shop.example/pricing', trackingTransport(quiet)), null);
assert.strictEqual(quiet.length, 0);
offReporter.remember({ signals: { enabled: false, sample_rate: 1 } });
assert.strictEqual(report(offReporter, 'https://shop.example/pricing', trackingTransport(quiet)), null);
assert.strictEqual(quiet.length, 0);

const beacons = [];
const liveReporter = runtime.createSignalsReporter();
liveReporter.remember({ signals: on });
const origin = 'https://shop.example';
const loadHref = `${origin}/pricing?utm_source=news&x=1`;
const loadBody = report(liveReporter, loadHref, trackingTransport(beacons));
assert.strictEqual(loadBody.path, '/pricing');
assert.strictEqual(loadBody.utm_source, 'news');
assert.ok(!JSON.stringify(loadBody).includes('x=1'));
assert.strictEqual(beacons.length, 1);
assert.strictEqual(beacons[0].url, 'https://pivitlab.com/api/signals/pv');
assert.strictEqual(report(liveReporter, loadHref, trackingTransport(beacons)), null);
assert.strictEqual(beacons.length, 1);

const win = fakeBrowser(loadHref);
const timers = fakeTimers();
const navigated = [];
const installed = runtime.startSpaRecheck(win, {
  initialHref: win.location.href,
  debounceMs: runtime.SPA_DEBOUNCE_MS,
  setTimer: timers.set,
  clearTimer: timers.clear,
  onNavigate(href) {
    const body = report(liveReporter, href, trackingTransport(beacons));
    if (body) navigated.push(body);
  },
});
assert.strictEqual(installed.enabled, true);
win.history.pushState({}, '', '/pricing?utm_source=news&x=1');
timers.flush(runtime.SPA_DEBOUNCE_MS);
assert.strictEqual(beacons.length, 1);
assert.strictEqual(navigated.length, 0);
win.history.pushState({}, '', '/a');
win.history.pushState({}, '', '/b');
win.history.replaceState({}, '', '/shop?size=m');
assert.strictEqual(beacons.length, 1);
assert.strictEqual(timers.pending(), 1);
timers.flush(runtime.SPA_DEBOUNCE_MS);
assert.strictEqual(beacons.length, 2);
assert.strictEqual(navigated.length, 1);
assert.strictEqual(navigated[0].path, '/shop');
assert.ok(!JSON.stringify(navigated[0]).includes('size='));
assert.strictEqual(report(liveReporter, `${origin}/shop?size=m`, trackingTransport(beacons)), null);
assert.strictEqual(beacons.length, 2);

const fetches = [];
const fallback = runtime.createSignalsReporter();
fallback.remember({ signals: on });
const fallbackBody = fallback.report({
  consent: true,
  href: `${origin}/about`,
  referrer: '',
  visitorId: 'visitor01',
  width: 1024,
  site: 'site_abc',
  apiBase: 'https://pivitlab.com/',
  transport: {
    sendBeacon() { return false; },
    fetch(url, opts) {
      fetches.push({ url, keepalive: opts.keepalive, body: opts.body });
      return Promise.resolve({ ok: true });
    },
  },
});
assert.strictEqual(fallbackBody.path, '/about');
assert.strictEqual(fallbackBody.device, 'desktop');
assert.strictEqual(fetches.length, 1);
assert.strictEqual(fetches[0].url, 'https://pivitlab.com/api/signals/pv');
assert.strictEqual(fetches[0].keepalive, true);
assert.strictEqual(JSON.parse(fetches[0].body).referrer, '');

const offWin = fakeBrowser(`${origin}/start`);
const offTimers = fakeTimers();
const offBeacons = [];
const spaOff = runtime.createSignalsReporter();
spaOff.remember({ signals: on });
assert.ok(report(spaOff, offWin.location.href, trackingTransport(offBeacons)));
const signalsRoute = runtime.createRouteSession({
  initialKey: runtime.pageViewKey(offWin.location.href),
  debounceMs: runtime.SPA_DEBOUNCE_MS,
  setTimer: offTimers.set,
  clearTimer: offTimers.clear,
  currentHref() { return offWin.location.href; },
  onChange(href) { report(spaOff, href, trackingTransport(offBeacons)); },
});
runtime.bindSpaRouteChanges(offWin, function () { signalsRoute.schedule(); });
offWin.history.pushState({}, '', '/one');
offWin.history.pushState({}, '', '/two');
assert.strictEqual(offBeacons.length, 1);
offTimers.flush(runtime.SPA_DEBOUNCE_MS);
assert.strictEqual(offBeacons.length, 2);
offWin.history.replaceState({}, '', '/two');
offTimers.flush(runtime.SPA_DEBOUNCE_MS);
assert.strictEqual(offBeacons.length, 2);

function createDocument() {
  function createEl(tag) {
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      id: '',
      children: [],
      attributes: {},
      style: {},
      textContent: '',
    };
    el.setAttribute = (name, value) => {
      el.attributes[name] = String(value);
      if (name === 'id') el.id = String(value);
    };
    el.getAttribute = (name) => (
      Object.prototype.hasOwnProperty.call(el.attributes, name) ? el.attributes[name] : null
    );
    el.removeAttribute = (name) => { delete el.attributes[name]; };
    el.appendChild = (child) => { el.children.push(child); return child; };
    el.matches = () => false;
    el.querySelectorAll = () => [];
    return el;
  }
  const title = createEl('h1');
  title.id = 'product-title';
  title.attributes.id = 'product-title';
  title.textContent = 'Oak Leaf T-shirt';
  title.matches = (selector) => selector === '#product-title' || selector === 'h1';
  const doc = {
    nodeType: 9,
    createElement: createEl,
    getElementById(id) { return id === title.id ? title : null; },
    querySelector(selector) { return title.matches(selector) ? title : null; },
    querySelectorAll(selector) { return title.matches(selector) ? [title] : []; },
  };
  doc.documentElement = createEl('html');
  doc.head = createEl('head');
  doc.body = createEl('body');
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.body.appendChild(title);
  return { doc, title };
}

const { doc, title } = createDocument();
const applier = runtime.createApplier(doc, {
  schedule: (fn) => fn(),
  MutationObserver: function Observer() {
    return { observe() {}, disconnect() {}, takeRecords() { return []; } };
  },
});
const shaky = runtime.createSignalsReporter();
shaky.remember({ signals: on });
let applyError = null;
let outcome = null;
try {
  shaky.report({
    consent: true,
    href: `${origin}/pricing`,
    referrer: '',
    visitorId: 'visitor01',
    width: 1280,
    site: 'site_abc',
    apiBase: 'https://pivitlab.com',
    transport: {
      sendBeacon() { throw new Error('beacon failed'); },
      fetch() { throw new Error('fetch failed'); },
    },
  });
  outcome = applier.applyAll(
    [{ selector: '#product-title', type: 'text', value: 'Still applied' }],
    'var-b'
  );
} catch (err) {
  applyError = err;
}
assert.strictEqual(applyError, null);
assert.strictEqual(title.textContent, 'Still applied');
assert.strictEqual(outcome && outcome.ok, true);

console.log('signals tests passed');
