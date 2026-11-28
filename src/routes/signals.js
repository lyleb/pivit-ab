// POST /api/signals/pv
//
// A page view for Signals. The body is small on purpose:
//   { site, path, referrer?, utm_source?, utm_medium?, utm_campaign?,
//     device?, viewport?, visitor_id? }
//
// sendBeacon may send application/json (a Blob) or text/plain (a string).
// Both are accepted. The reply is 204 when the row is stored, when the
// agency is archived, when Signals is off, when the view is sampled out,
// and when the request is dropped as a bot or over the rate limit. A
// sendBeacon caller does not read the body. 400 is reserved for a payload
// that cannot be read.
//
// The site key is resolved with the same publicScope helper as POST /api/event.
// An archived agency is a quiet 204, matching that endpoint.
//
// Nothing here is sampled from A/B test events. Those stay on /api/event
// and are stored in full. Sampling applies to these page views only.
//
// Consent is not decided on this request. /snippet/ab.js calls
// hasTrackingConsent() first and does not send this request when that
// returns false. Preview, the editor, device preview and pivit_qa / v_pt
// visits are not sent. No IP address and no user agent are written.

const express = require('express');
const db = require('../db');
const { isLikelyBot } = require('../bot-filter');
const { signalsAllowed } = require('../rate-limit');
const { publicScope } = require('../tenant');
const {
  normalisePath,
  referrerHost,
  deviceClass,
  cleanVisitorId,
  keepPageview,
  signalsOn,
} = require('../signals');

const router = express.Router();

// The global JSON parser accepts application/json only. sendBeacon(string)
// is text/plain, so this route parses that as well. A JSON body has already
// been parsed by the time we get here.
router.use(express.json({
  limit: '8kb',
  type: ['text/plain'],
}));

router.use((err, req, res, next) => {
  if (err && (err.type === 'entity.parse.failed' || err.status === 400)) {
    return res.status(400).json({ error: 'invalid json' });
  }
  return next(err);
});

function viewportOf(body) {
  if (!body || typeof body !== 'object') return undefined;
  if (body.viewport != null) return body.viewport;
  return body.viewport_width;
}

router.post('/pv', async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'path and site are required' });
  }
  if (typeof body.path !== 'string' || typeof body.site !== 'string') {
    return res.status(400).json({ error: 'path and site are required' });
  }
  const parsed = normalisePath(body.path, body);
  if (!parsed) return res.status(400).json({ error: 'path is not a page path' });

  // A missing user agent, or a known crawler, is dropped before the rate
  // limit and before any write. The user agent is not stored.
  if (isLikelyBot(req.get('user-agent'))) return res.status(204).end();

  // Separate bucket from A/B events. The stored key is a hash, not the address.
  if (!(await signalsAllowed(req.ip))) return res.status(204).end();

  try {
    const scope = await publicScope(body.site);
    if (!scope.ok || scope.archived || !scope.siteId) return res.status(204).end();

    const { rows } = await db.query(
      `SELECT s.signals_enabled AS site_enabled,
              a.signals_enabled AS account_enabled,
              s.signals_sample_rate
       FROM sites s
       JOIN accounts a ON a.id = s.account_id
       WHERE s.id = $1 AND a.id = $2`,
      [scope.siteId, scope.accountId]
    );
    const settings = rows[0];
    // Off unless this site or its agency has signals_enabled. The default
    // is false, so a site that has not been switched on stores nothing.
    if (!signalsOn(settings)) return res.status(204).end();

    const visitorId = cleanVisitorId(body.visitor_id);
    const rate = Number(settings.signals_sample_rate);
    if (!keepPageview(visitorId, rate)) return res.status(204).end();

    const device = deviceClass({
      device: body.device,
      viewport: viewportOf(body),
      userAgent: req.get('user-agent'),
    });
    await db.query(
      `INSERT INTO signal_pageviews (
         site_id, account_id, path, referrer_host,
         utm_source, utm_medium, utm_campaign, device, visitor_id, sample_rate
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        scope.siteId,
        scope.accountId,
        parsed.path,
        referrerHost(body.referrer != null ? body.referrer : body.referrer_host),
        parsed.utm_source,
        parsed.utm_medium,
        parsed.utm_campaign,
        device,
        visitorId,
        rate,
      ]
    );
    return res.status(204).end();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'internal error' });
  }
});

module.exports = router;
