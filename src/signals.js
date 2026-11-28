// Signals page views. This is separate from POST /api/event.
//
// A/B test events are never sampled. Sampling here applies only to Signals
// page views (and the sources, paths and devices counted with them). The
// roll-up multiplies the stored rows by the inverse of the sample rate that
// was in force when the row was written.
//
// No IP address is stored, and no user agent is stored. The user agent is
// read in memory to drop an obvious bot and, when the payload has no device
// class, to choose mobile, tablet or desktop. The query string is removed
// from the path. utm_source, utm_medium and utm_campaign are kept as their
// own fields. Any other query parameter is dropped, so a click id or an
// email in the URL is not written.
//
// Consent: this module does not decide consent. /snippet/ab.js sends a page
// view only after hasTrackingConsent() returns true, and it sends nothing
// when that gate is false. It does not read or write a visitor id for
// Signals in that case. Preview, the editor, device preview and test
// traffic are not sent. The snippet samples with the same visitor split
// as keepPageview, so the rows that arrive are the ones this module keeps.
// The stored sample rate is still the site's rate, and the roll-up scales
// counts by its inverse.

const crypto = require('crypto');

const DEVICES = new Set(['mobile', 'tablet', 'desktop']);
const DEFAULT_RETENTION_DAYS = 7;
const MAX_PATH = 200;
const MAX_TOKEN = 80;

function retentionDays(env) {
  const source = env || process.env;
  const raw = source.SIGNALS_RAW_RETENTION_DAYS;
  if (raw == null || String(raw).trim() === '') return DEFAULT_RETENTION_DAYS;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n) || n < 1) return DEFAULT_RETENTION_DAYS;
  return Math.min(3650, Math.round(n));
}

function cleanToken(value) {
  if (value == null) return '';
  const text = String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!text || text.includes('@')) return '';
  return text.slice(0, MAX_TOKEN);
}

function cleanVisitorId(value) {
  if (value == null || value === '') return null;
  const id = String(value).trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) return null;
  return id;
}

// Viewport wins over a missing or unknown device label. Width bands match
// the usual phone / tablet / desktop split. The user agent is only a fallback
// and is never returned.
function deviceClass({ device, viewport, userAgent } = {}) {
  const named = String(device || '').trim().toLowerCase();
  if (DEVICES.has(named)) return named;
  const width = Number(viewport);
  if (Number.isFinite(width) && width > 0) {
    if (width < 768) return 'mobile';
    if (width < 1024) return 'tablet';
    return 'desktop';
  }
  const ua = String(userAgent || '');
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return 'mobile';
  return 'desktop';
}

function referrerHost(value) {
  if (value == null || value === '') return '';
  const raw = String(value).trim();
  if (!raw || raw.length > 2000) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.hostname.toLowerCase().replace(/\.$/, '').slice(0, 253);
  } catch (err) {
    return '';
  }
}

function readUtm(searchParams, body) {
  const fromUrl = {
    utm_source: cleanToken(searchParams.get('utm_source')),
    utm_medium: cleanToken(searchParams.get('utm_medium')),
    utm_campaign: cleanToken(searchParams.get('utm_campaign')),
  };
  const source = body && typeof body === 'object' ? body : {};
  return {
    utm_source: cleanToken(source.utm_source) || fromUrl.utm_source,
    utm_medium: cleanToken(source.utm_medium) || fromUrl.utm_medium,
    utm_campaign: cleanToken(source.utm_campaign) || fromUrl.utm_campaign,
  };
}

// Returns null when the path cannot be kept. The stored path is the pathname
// only: the query string is stripped. utm_* values are returned beside it.
function normalisePath(input, body) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw || raw.length > 2000) return null;
  let url;
  try {
    if (raw.startsWith('/')) url = new URL(raw, 'https://signals.invalid');
    else if (/^https?:\/\//i.test(raw)) url = new URL(raw);
    else return null;
  } catch (err) {
    return null;
  }
  let path = url.pathname || '/';
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/[\u0000-\u001f\u007f]/g, '');
  if (!path) return null;
  if (path.length > MAX_PATH) path = path.slice(0, MAX_PATH);
  return { path, ...readUtm(url.searchParams, body) };
}

function sampleUnit(key) {
  const digest = crypto.createHash('sha256').update(String(key)).digest();
  return digest.readUInt32BE(0) / 0x100000000;
}

// True when this page view is one of the ones we keep. A rate of 1 keeps
// every view. The same visitor id always gets the same answer, so a sampled
// visitor's page views stay together. A missing visitor id is sampled at
// random per request. A/B test events do not use this function.
function keepPageview(visitorId, rate) {
  const sample = Number(rate);
  if (!Number.isFinite(sample) || sample <= 0) return false;
  if (sample >= 1) return true;
  const key = visitorId || crypto.randomBytes(16).toString('hex');
  return sampleUnit(key) < sample;
}

function signalsOn(row) {
  if (!row) return false;
  return row.site_enabled === true || row.account_enabled === true;
}

// Same formula as the roll-up SQL. Page views are the sum of 1/rate.
// Unique visitors are the distinct stored ids scaled by the average inverse
// rate, which is exact when every row in the group shares one rate.
function scaledCounts(rows) {
  const list = rows || [];
  if (list.length === 0) return { pageviews: 0, visitors: 0 };
  let inverseSum = 0;
  const visitors = new Set();
  for (const row of list) {
    const rate = Number(row.sample_rate);
    if (!Number.isFinite(rate) || rate <= 0) continue;
    inverseSum += 1 / rate;
    if (row.visitor_id) visitors.add(row.visitor_id);
  }
  const kept = list.filter((row) => Number(row.sample_rate) > 0).length;
  const visitorCount = kept === 0 ? 0 : visitors.size * (inverseSum / kept);
  return {
    pageviews: Math.round(inverseSum),
    visitors: Math.round(visitorCount),
  };
}

// Omitted from the experiments response when this is null. The snippet
// treats a missing field as off, including a cached older response.
function publicSignalsConfig(row) {
  if (!signalsOn(row)) return null;
  const rate = Number(row.signals_sample_rate);
  if (!Number.isFinite(rate) || !(rate > 0) || rate > 1) return null;
  return { enabled: true, sample_rate: rate };
}

async function publicSignalsForScope(db, scope) {
  if (!db || typeof db.query !== 'function') return null;
  if (!scope || scope.ok === false || !scope.siteId || !scope.accountId) return null;
  const { rows } = await db.query(
    `SELECT s.signals_enabled AS site_enabled,
            a.signals_enabled AS account_enabled,
            s.signals_sample_rate
     FROM sites s
     JOIN accounts a ON a.id = s.account_id
     WHERE s.id = $1 AND a.id = $2`,
    [scope.siteId, scope.accountId]
  );
  return publicSignalsConfig(rows[0]);
}

// Body shape shared with the snippet. It does not send anything. Callers
// must already have passed hasTrackingConsent(); this helper does not
// check consent because it does not run in the browser.
function signalsPageviewBody(input) {
  const source = input || {};
  const path = normalisePath(source.path, source);
  if (!path) return null;
  return {
    site: source.site == null ? '' : String(source.site).trim(),
    path: path.path,
    referrer: referrerHost(source.referrer || source.referrer_host),
    utm_source: path.utm_source,
    utm_medium: path.utm_medium,
    utm_campaign: path.utm_campaign,
    device: deviceClass(source),
    visitor_id: cleanVisitorId(source.visitor_id) || '',
  };
}

module.exports = {
  DEFAULT_RETENTION_DAYS,
  retentionDays,
  cleanToken,
  cleanVisitorId,
  deviceClass,
  referrerHost,
  normalisePath,
  keepPageview,
  signalsOn,
  scaledCounts,
  signalsPageviewBody,
  publicSignalsConfig,
  publicSignalsForScope,
};
