const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { recordGoalUsage } = require('./goals');
const {
  variantAdditionAllowed,
  variantCapError,
  validateGoals,
  persistGoals,
} = require('../goals');
const { detectSRM } = require('../srm');
const { buildHealth } = require('../health');
const { flagIsOn, summariseTestTraffic, requestHasQaFlag, requestIsTestTraffic } = require('../test-traffic');
const { ensurePlanOnStart, recordReveal, loadReading, readingPayload, srmFor, listVariantCounts } = require('../experiment-plan');
const { splitCheckFromVariants } = require('../split-check');
const { planProgress, describeReading, listSignal } = require('../reading');
const { visibleEventSql } = require('../metrics');
const { utcDay, windowStartDay } = require('../host-hits');
const { createEditToken } = require('../edit-token');
const { authorisePreview, buildPublicExperimentList, createPreviewToken, previewUrl, editUrl, cacheControlForExperimentsQuery, pageUrlError, classifyPreviewRefusal, refusalForPreviewAuth } = require('../preview-access');
const {
  checkHost,
  pageHostFromRequest,
  recordSeen,
  seenReport,
  parseHostList,
  hostScopingMode,
} = require('../host-scope');
const { publicScope, ownedExperiment, resolveExperimentSite } = require('../tenant');
const { markDomainConflict } = require('../auth-flow');
const { DOMAIN_IN_USE_WARNING, routeStatus, isUuid } = require('../site-domain');
const { matchPageUrl, resolvePageMatch } = require('../../public/url-match');
const { normaliseElementSelector } = require('../element-selector');
const { normaliseActivation, jsConditionChangeError } = require('../activation');
const { isDemo, normaliseTestType, typeChangeError, demoPlan, countOptions } = require('../demo-test');
const { refreshDemoPlan } = require('../demo-sample');
const { noteSnippetSeen, noteInstallCheck, noteQaPreview, installCheckPayload, startSnippetError } = require('../site-verify');
const { publicGa4ForScope } = require('../ga4');
const { publicDatalayerEvents } = require('../datalayer-events');
const { publicSignalsForScope } = require('../signals');
const { parseCreateIntegrationFlags, parseExperimentIntegrations, requestTurnsIntegrationsOn } = require('../experiment-integrations');
const { recordAudit } = require('../audit');
const { normaliseStatusChange } = require('../experiment-status');
const { refuseViewOnly, VIEW_ONLY_MESSAGE } = require('../membership-access');
const {
  ACTIONS,
  OWNER_ONLY_MESSAGE,
  allows,
  siteRole,
  isCollaborator,
  siteLimit,
  collaboratorRole,
  actionForStatus,
  denyCollaboratorExperiment,
  denyCollaboratorOwnerOnly,
} = require('../site-access');
const {
  archivedBody,
  archivedEditMessage,
  archivedPreviewMessage,
  expiredPreviewMessage,
} = require('../editor-context');
const { validateChanges } = require('../changes');
const { recordContentRevision } = require('../content-revision');
const { markFreeTest, liveStartBlock } = require('../billing');
const { createFromTemplate } = require('../tramml-template');
const router = express.Router();

async function noteDomainWarning(client, accountId, placed) {
  if (!placed || !placed.warningHost || !placed.siteId) return null;
  await markDomainConflict(client, accountId, placed.warningHost, placed.siteId);
  return DOMAIN_IN_USE_WARNING;
}

function publicScopeSql(accountParam, siteParam) {
  return `($${siteParam}::uuid IS NULL AND account_id = $${accountParam}) OR ($${siteParam}::uuid IS NOT NULL AND site_id = $${siteParam})`;
}

// Key decides the account. The host check below decides whether that account's
// experiment may run on this page. A bad key does not fall back to Heclr.
// The install note is owner-facing and never changes this response.
async function openPublicScope(req) {
  const scope = await publicScope(req.query.site);
  if (!scope.ok) {
    await noteInstallCheck(scope, req);
    return null;
  }
  await noteSnippetSeen(scope, req);
  await noteInstallCheck(scope, req);
  if (requestHasQaFlag(req)) await noteQaPreview(scope, req);
  return scope;
}

// A stored "contains" match stays the historical SQL ILIKE, including its
// case folding. Exact, starts-with and regex are filtered in JS so a homepage
// stored as exact does not run on /shop. Existing rows default to contains,
// so a test saved before this column keeps its old pages. Domain rules depend
// on HOST_SCOPING and are applied after the URL check. allowed_hosts is never
// copied onto the public payload.
function sqlPageMatch(urlParam, prefix) {
  const col = prefix ? `${prefix}.` : '';
  return `(
    (COALESCE(${col}url_match_type, 'contains') NOT IN ('exact', 'starts_with', 'regex')
      AND $${urlParam} ILIKE '%' || ${col}url_match || '%')
    OR ${col}url_match_type IN ('exact', 'starts_with', 'regex')
  )`;
}

function keepPageMatches(rows, url) {
  return rows.filter((row) => {
    const type = row.url_match_type;
    if (type !== 'exact' && type !== 'starts_with' && type !== 'regex') return true;
    return matchPageUrl(row.url_match, url, type);
  });
}

function previewPageMatches(row, url) {
  if (!row) return false;
  const type = row.url_match_type || 'contains';
  if (type === 'exact' || type === 'starts_with' || type === 'regex') {
    return matchPageUrl(row.url_match, url, type);
  }
  const pattern = String(row.url_match || '').toLowerCase();
  if (!pattern) return false;
  return String(url || '').toLowerCase().includes(pattern);
}

// A signed preview that was not served. Looks the variant up without the
// site or URL filters so the response can say which check failed.
async function explainPreviewRefusal(previewAuth, scope, url, req) {
  const { rows } = await db.query(
    `SELECT e.id, e.url_match, e.url_match_type, e.allowed_hosts, e.account_id, e.site_id
     FROM variants v
     JOIN experiments e ON e.id = v.experiment_id
     WHERE v.id = $1`,
    [previewAuth.variantId]
  );
  const row = rows[0] || null;
  const sameAccount = !!(
    row
    && scope
    && row.account_id === scope.accountId
    && (!previewAuth.accountId || previewAuth.accountId === row.account_id)
  );
  const siteMatches = !!(
    row
    && scope
    && (!scope.siteId || (row.site_id && row.site_id === scope.siteId))
  );
  const decision = row
    ? checkHost(row.allowed_hosts, pageHostFromRequest(req), hostScopingMode())
    : { serve: false };
  return classifyPreviewRefusal({
    found: !!row,
    sameAccount,
    siteMatches,
    urlMatches: previewPageMatches(row, url),
    hostServes: decision.serve === true,
  });
}
const unscopedLogged = new Set();

function applyHostScope(rows, req) {
  const pageHost = pageHostFromRequest(req);
  const mode = hostScopingMode();
  const kept = [];
  for (const exp of rows) {
    if (pageHost) recordSeen(exp.id, pageHost);
    const decision = checkHost(exp.allowed_hosts, pageHost, mode);
    if (decision.reason === 'unscoped-transition') {
      const key = `${exp.id}|${pageHost || ''}`;
      if (!unscopedLogged.has(key)) {
        unscopedLogged.add(key);
        console.warn(`[host-scope] serving ${exp.id} with no site domain (HOST_SCOPING=transition)${pageHost ? ` host=${pageHost}` : ''}`);
      }
    }
    if (decision.serve) kept.push(exp);
  }
  return kept;
}

// GET /api/experiments?url=https://client-site.com/pricing
// PUBLIC — called by the snippet from any visitor's browser. No auth.
// Returns only running experiments, and only their enabled variants.
// Draft and paused experiments are added only when preview=1 is accompanied
// by a signed preview_token for preview_variant. Host scoping still applies.
// A bare preview=1 (no token) is ignored, so it cannot leak drafts.
router.get('/', async (req, res) => {
  const { url } = req.query;
  // Preview JSON is per variant and must not be stored. A normal snippet fetch
  // (no preview=1) keeps the previous cache behaviour — no Cache-Control here.
  const cacheControl = cacheControlForExperimentsQuery(req.query);
  if (cacheControl) res.set('Cache-Control', cacheControl);
  if (!url) return res.status(400).json({ error: 'url query param is required' });

  const previewAuth = authorisePreview({
    preview: req.query.preview,
    previewVariant: req.query.preview_variant,
    previewToken: req.query.preview_token,
  });

  try {
    const scope = await openPublicScope(req);
    if (!scope) {
      const tokenRefused = refusalForPreviewAuth(previewAuth);
      if (tokenRefused) return res.json({ experiments: [], preview_refused: tokenRefused });
      if (!previewAuth.ok) return res.json({ experiments: [] });
      return res.json({
        experiments: [],
        preview_refused: classifyPreviewRefusal({
          found: false,
          sameAccount: false,
          siteMatches: false,
          urlMatches: false,
          hostServes: false,
        }),
      });
    }
    // An archived agency keeps its data, but the snippet must not run anything.
    // No experiments, no GA4 id, no dataLayer flag, and no Signals field.
    // Restore serves again.
    if (scope.archived) return res.json({ experiments: [] });
    const [ga4, datalayerEvents, signalsConfig] = await Promise.all([
      publicGa4ForScope(db, scope),
      publicDatalayerEvents(db, scope),
      publicSignalsForScope(db, scope),
    ]);
    const sendPublic = (body) => {
      const list = body && Array.isArray(body.experiments) ? body.experiments : [];
      // The measurement id stays { measurement_id } so a cached older snippet
      // still understands it. It is left off when every test on this response
      // has Send to GA4 unticked, so that older snippet sends nothing either.
      const anyGa4 = list.some((row) => row && row.ga4_enabled !== false);
      if (ga4 && ga4.measurement_id && anyGa4) body.ga4 = { measurement_id: ga4.measurement_id };
      if (datalayerEvents) body.datalayer_events = true;
      // Omitted when Signals is off, so a switched-off site and a cached
      // older response look the same to the snippet. It then sends nothing.
      if (signalsConfig) body.signals = signalsConfig;
      return res.json(body);
    };

    const { rows: experiments } = await db.query(
      `SELECT id, name, url_match, url_match_type, element_selector, activation_type, activation_value, test_type, allowed_hosts, goals, ga4_enabled, datalayer_events FROM experiments
       WHERE ${sqlPageMatch(1)} AND status = 'running'
         AND (${publicScopeSql(2, 3)})`,
      [url, scope.accountId, scope.siteId]
    );

    const testCaller = requestIsTestTraffic(req);
    let visible = applyHostScope(keepPageMatches(experiments, url), req);
    if (!testCaller) visible = visible.filter((exp) => exp.test_type !== 'demo');

    let previewExperiment = null;
    let previewExpired = null;
    if (previewAuth.ok) {
      const { rows: previewRows } = await db.query(
        `SELECT e.id, e.name, e.url_match, e.url_match_type, e.element_selector, e.activation_type, e.activation_value, e.test_type, e.allowed_hosts, e.status, e.goals, e.account_id, e.site_id, e.ga4_enabled, e.datalayer_events,
                v.id AS variant_id, v.name AS variant_name
         FROM variants v
         JOIN experiments e ON e.id = v.experiment_id
         WHERE v.id = $1
           AND ${sqlPageMatch(2, 'e')}
           AND (( $4::uuid IS NULL AND e.account_id = $3) OR ($4::uuid IS NOT NULL AND e.site_id = $4))`,
        [previewAuth.variantId, url, scope.accountId, scope.siteId]
      );
      if (previewAuth.accountId) {
        for (let i = previewRows.length - 1; i >= 0; i -= 1) {
          if (previewRows[i].account_id !== previewAuth.accountId) previewRows.splice(i, 1);
        }
      }
      const matchedPreview = keepPageMatches(previewRows, url);
      const hosted = matchedPreview[0] ? (applyHostScope(matchedPreview, req)[0] || null) : null;
      if (hosted && hosted.status === 'archived') {
        // A signed link for an archived test must not serve the variant.
        previewExpired = archivedBody(req, {
          id: hosted.id,
          name: hosted.name,
          variantId: hosted.variant_id,
          variantName: hosted.variant_name,
        }, expiredPreviewMessage(hosted.name));
      } else if (hosted) {
        const already = visible.find((exp) => exp.id === hosted.id);
        previewExperiment = already || hosted;
      }
    }

    let previewRefused = refusalForPreviewAuth(previewAuth);
    if (!previewRefused && previewAuth.ok && !previewExperiment && !previewExpired) {
      previewRefused = await explainPreviewRefusal(previewAuth, scope, url, req);
    }

    const experimentIds = visible.map((exp) => exp.id);
    if (previewExperiment && !experimentIds.includes(previewExperiment.id)) {
      experimentIds.push(previewExperiment.id);
    }
    if (experimentIds.length === 0) {
      if (previewExpired) return sendPublic({ experiments: [], preview_expired: previewExpired });
      const empty = { experiments: [] };
      if (previewRefused) empty.preview_refused = previewRefused;
      return sendPublic(empty);
    }

    const { rows: variants } = await db.query(
      `SELECT id, experiment_id, name, traffic_split, changes, goals, enabled, steps_note, content_revision
       FROM variants WHERE experiment_id = ANY($1::uuid[])
       ORDER BY created_at, id`,
      [experimentIds]
    );

    const payload = buildPublicExperimentList({
      running: visible,
      variants,
      previewExperiment,
      previewVariantId: previewAuth.ok ? previewAuth.variantId : null,
    });

    if (previewExpired) {
      return sendPublic({ experiments: payload.experiments, preview_expired: previewExpired });
    }
    if (payload.preview) return sendPublic({ experiments: payload.experiments, preview: payload.preview });
    const body = { experiments: payload.experiments };
    if (previewRefused) body.preview_refused = previewRefused;
    sendPublic(body);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// GET /api/experiments/by-ids?ids=id1,id2
// PUBLIC — used by the snippet to check "visited a URL" goals on pages other than
// the one an experiment's changes run on (e.g. a /thank-you page after a /pricing
// test). Looks up by exact id for whatever this visitor was already assigned to,
// regardless of the experiment's current status, so a goal still counts even if
// you've since paused/archived the test.
router.get('/by-ids', async (req, res) => {
  const { ids } = req.query;
  if (!ids) return res.json({ experiments: [] });
  const idList = ids.split(',').map((s) => s.trim()).filter(Boolean);
  if (idList.length === 0) return res.json({ experiments: [] });

  try {
    const scope = await openPublicScope(req);
    if (!scope) return res.json({ experiments: [] });
    if (scope.archived) return res.json({ experiments: [] });
    const { rows: experiments } = await db.query(
      `SELECT id, name, allowed_hosts, goals, test_type, ga4_enabled, datalayer_events FROM experiments
       WHERE id = ANY($1::uuid[])
         AND (${publicScopeSql(2, 3)})
         AND ($4::boolean OR test_type <> 'demo')`,
      [idList, scope.accountId, scope.siteId, requestIsTestTraffic(req)]
    );
    const visible = applyHostScope(experiments, req);
    if (visible.length === 0) return res.json({ experiments: [] });

    const visibleIds = visible.map((e) => e.id);
    const { rows: variants } = await db.query(
      `SELECT id, experiment_id, name, goals FROM variants WHERE experiment_id = ANY($1::uuid[])`,
      [visibleIds]
    );

    const result = visible.map((exp) => ({
      id: exp.id,
      name: exp.name,
      goals: Array.isArray(exp.goals) ? exp.goals : [],
      // Missing on an older payload means on. A cached snippet ignores these.
      ga4_enabled: exp.ga4_enabled !== false,
      datalayer_events: exp.datalayer_events !== false,
      variants: variants.filter((v) => v.experiment_id === exp.id),
    }));

    res.json({ experiments: result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// Everything below is admin-only, requires x-api-key.
router.use(requireAuth(['owner']));

// Platform-admin preset. Registered before /:id so "from-template" is not
// treated as an experiment id. Anyone else gets 404, matching other
// superadmin routes.
router.post('/from-template', async (req, res) => {
  try {
    const result = await createFromTemplate(req.account, req.body || {});
    if (!result.ok) {
      const body = { error: result.error };
      if (result.detail) body.detail = result.detail;
      return res.status(result.status || 400).json(body);
    }
    res.status(201).json(result.experiment);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// Owner-only. Not mounted on the client portal.
router.use('/:id/test-traffic', require('./test-traffic'));
router.use('/:id/plan', require('./plan'));

function actorIp(req) {
  const ip = req && req.ip ? String(req.ip) : '';
  return ip ? ip.slice(0, 64) : null;
}

// POST /api/experiments/:id/reveal
// Owner only. Logs the look and marks the result as peeked. Does not change events.
router.post('/:id/reveal', async (req, res) => {
  if (!req.body || req.body.confirm !== true) {
    return res.status(400).json({ error: 'Confirm the early look before it is shown.' });
  }
  try {
    const owned = await ownedExperiment(req.account.id, req.params.id);
    if (!owned) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorOwnerOnly(req, res, owned)) return;
    const result = await recordReveal({
      experimentId: req.params.id,
      actor: 'owner',
      actorIp: actorIp(req),
      accountId: req.account.id,
    });
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    const loaded = await loadReading(req.params.id, { includeTest: false, accountId: req.account.id });
    res.json({
      peeked_at: result.peeked_at,
      audit_id: result.audit_id,
      created_at: result.created_at,
      reading: readingPayload(loaded),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// Hosts the snippet has asked about since this process started. In-memory, so
// it resets on deploy — that is what Settings calls "since last deploy".
// Registered before /:id so "host-report" is not captured as an id.
router.get('/host-report', async (req, res) => {
  try {
    const report = seenReport();
    const limited = siteLimit(req.account);
    const { rows } = await db.query(
      limited
        ? `SELECT id FROM experiments WHERE account_id = $1 AND site_id = ANY($2::uuid[])`
        : `SELECT id FROM experiments WHERE account_id = $1`,
      limited ? [req.account.id, limited] : [req.account.id]
    );
    const allowed = new Set(rows.map((row) => row.id));
    const experiments = {};
    Object.keys(report.experiments).forEach((id) => {
      if (allowed.has(id)) experiments[id] = report.experiments[id];
    });
    res.json({ since: report.since, experiments });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// GET /api/experiments/all — every experiment regardless of status, with a variant
// count, for the dashboard's "Your Experiments" list. Must be registered before
// GET /:id below, or Express will try to match "all" as an :id value.
router.get('/all', async (req, res) => {
  try {
    const limited = siteLimit(req.account);
    const listParams = [req.account.id];
    let siteSql = '';
    if (limited) {
      listParams.push(limited);
      siteSql = ` AND e.site_id = ANY($${listParams.length}::uuid[])`;
    }
    const { rows } = await db.query(
      `SELECT e.*, COUNT(v.id)::int AS variant_count, c.name AS client_name
       FROM experiments e
       LEFT JOIN variants v ON v.experiment_id = e.id
       LEFT JOIN clients c ON c.id = e.client_id AND c.account_id = e.account_id
       WHERE e.account_id = $1${siteSql}
       GROUP BY e.id, c.name
       ORDER BY e.created_at DESC`,
      listParams
    );
    const byExperiment = await listVariantCounts(rows.map((row) => row.id));
    const experiments = rows.map((row) => {
      const variants = byExperiment.get(row.id) || [];
      const progress = planProgress({
        plan: row.plan,
        startedAt: row.started_at,
        variants,
      });
      const srm = srmFor(variants);
      const srmDetected = !!(srm && srm.srm_detected);
      const described = describeReading({
        status: row.status,
        plan: row.plan,
        peekedAt: row.peeked_at,
        progress,
        srmDetected,
      });
      const reading = {
        mode: described.mode,
        outcome_visible: described.outcome_visible,
        peeked: described.peeked,
        has_plan: described.has_plan,
        plan_met: described.plan_met,
        days_elapsed: progress.days_elapsed,
        min_runtime_days: progress.min_runtime_days,
        total_visitors: progress.variants.reduce((sum, item) => sum + item.visitors, 0),
      };
      return Object.assign({}, row, {
        reading,
        signal: listSignal(row.status, reading),
        srmDetected,
        splitCheck: splitCheckFromVariants(srm, variants),
      });
    });
    res.set('Cache-Control', 'no-store');
    res.json({ experiments });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// GET /api/experiments/:id/snapshot-note — owner-only line from the daily
// snapshot. Amber futility (10–30%) is not shown to the client. This does
// not recompute the snapshot.
router.get('/:id/snapshot-note', async (req, res) => {
  try {
    const owned = await ownedExperiment(req.account.id, req.params.id);
    if (!owned) return res.status(404).json({ error: 'no experiment found with that id' });
    if (denyCollaboratorExperiment(req, res, owned, ACTIONS.results)) return;
    const { rows } = await db.query(
      `SELECT headline_code, futility_band, detail
       FROM status_snapshots
       WHERE experiment_id = $1 AND account_id = $2
       ORDER BY snapshot_date DESC
       LIMIT 1`,
      [req.params.id, req.account.id]
    );
    const row = rows[0];
    const note = row && row.detail && row.detail.private ? row.detail.private.owner_note : null;
    res.set('Cache-Control', 'no-store');
    res.json({
      owner_note: note || null,
      headline_code: row ? row.headline_code : null,
      futility_band: row ? row.futility_band : null,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// GET /api/experiments/:id — full experiment + ALL its variants (including paused
// ones and their enabled state), for the dashboard's manage/preview view.
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const experiment = await ownedExperiment(req.account.id, id);
    if (!experiment) return res.status(404).json({ error: 'no experiment found with that id' });
    if (denyCollaboratorExperiment(req, res, experiment, ACTIONS.results)) return;
    const expRows = [experiment];

    const { rows: variants } = await db.query(
      `SELECT * FROM variants WHERE experiment_id = $1 ORDER BY created_at`,
      [id]
    );
    res.set('Cache-Control', 'no-store');
    res.json({ ...expRows[0], variants });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// GET /api/experiments/:id/health
// Owner-only. Shown on the experiment page while the test is running.
// The test-traffic card counts flagged visitors and says whether they are
// excluded. It does not delete them. include_test=1 matches the results toggle.
router.get('/:id/health', async (req, res) => {
  try {
    const { id } = req.params;
    const owned = await ownedExperiment(req.account.id, id);
    if (!owned) return res.status(404).json({ error: 'no experiment found with that id' });
    if (denyCollaboratorExperiment(req, res, owned, ACTIONS.results)) return;
    const expRows = [owned];
    const exp = expRows[0];
    const options = countOptions(exp, flagIsOn(req.query.include_test));
    const includeTest = !!options.includeTest;
    const mode = options.testOnly ? 'test' : undefined;

    const { rows: splitRows } = await db.query(
      `SELECT v.name AS variant_name, v.traffic_split,
         COUNT(DISTINCT e.visitor_id) FILTER (WHERE e.event_type = 'view') AS visitors
       FROM variants v
       LEFT JOIN events e ON e.variant_id = v.id AND ${visibleEventSql('e', 2, mode)}
       WHERE v.experiment_id = $1 AND v.enabled = true
       GROUP BY v.id, v.name, v.traffic_split
       ORDER BY v.name`,
      [id, includeTest]
    );
    const split = splitRows.map((row) => ({
      name: row.variant_name,
      visitors: Number(row.visitors) || 0,
      traffic_split: row.traffic_split,
    }));
    const srm = detectSRM(split);
    const totalVisitors = split.reduce((sum, row) => sum + row.visitors, 0);

    const { start } = windowStartDay(7);
    const { rows: dropRows } = await db.query(
      `SELECT day::text AS day, reason, drop_count
       FROM event_drops
       WHERE experiment_id = $1 AND day >= $2::date`,
      [id, start]
    );
    const testTraffic = await summariseTestTraffic(id);
    const { rows: changeRows } = await db.query(
      `SELECT v.id AS variant_id, v.name AS variant_name, v.changes,
          COUNT(e.id) FILTER (WHERE e.event_type = 'view')::int AS views,
          COUNT(e.id) FILTER (WHERE e.event_type = 'view' AND e.change_applied IS NOT NULL)::int AS reported_views,
          COUNT(e.id) FILTER (WHERE e.event_type = 'view' AND e.change_applied IS TRUE)::int AS applied_views
       FROM variants v
       LEFT JOIN events e ON e.variant_id = v.id AND ${visibleEventSql('e', 2, mode)}
       WHERE v.experiment_id = $1
       GROUP BY v.id
       ORDER BY v.created_at`,
      [id, includeTest]
    );

    const goalCount = exp.goals_scope === 'divergent'
      ? null
      : (Array.isArray(exp.goals) ? exp.goals.length : 0);
    let scope = exp.goals_scope || 'shared';
    let count = goalCount;
    if (scope === 'divergent') {
      count = 0;
    }

    res.json(buildHealth({
      status: exp.status,
      srm,
      totalVisitors,
      scope,
      goalCount: count,
      drops: dropRows,
      today: utcDay(),
      syntheticVisitors: testTraffic.visitors,
      testExcluded: !includeTest,
      removedVisitors: testTraffic.removed_visitors,
      changeApplied: changeRows,
    }));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// Creating an experiment also creates a "Control" variant automatically — no
// changes, 50% traffic — so every new experiment starts with an unmodified
// baseline to compare against. You only ever need to add the variant(s) you're
// actually testing; Control already exists, and can be edited/paused/deleted
// afterward like any other variant if a given test genuinely doesn't need one
// (e.g. a 100%-rollout). Both inserts happen in one transaction, so a failure
// partway through never leaves an experiment with no Control at all.
router.post('/', async (req, res) => {
  const { name, url_match, client_id, allowed_hosts } = req.body;
  if (!name || !url_match) return res.status(400).json({ error: 'name and url_match are required' });
  const testType = normaliseTestType(req.body.test_type);
  if (!testType.ok) return res.status(400).json({ error: testType.error });
  const pageMatch = resolvePageMatch(url_match, req.body.url_match_type);
  if (!pageMatch.ok) return res.status(400).json({ error: pageMatch.error });
  const element = normaliseElementSelector(req.body.element_selector);
  if (!element.ok) return res.status(400).json({ error: element.error });
  const activation = normaliseActivation(req.body.activation_type, req.body.activation_value);
  if (!activation.ok) return res.status(400).json({ error: activation.error });
  const activationDenied = jsConditionChangeError(req.account, null, null, activation);
  if (activationDenied) return res.status(403).json({ error: activationDenied });

  let hosts = [];
  if (allowed_hosts !== undefined) {
    const parsed = parseHostList(allowed_hosts);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    hosts = parsed.hosts;
  }

  const accountId = req.account.id;
  if (client_id) {
    const ownedClient = await db.query(
      `SELECT id FROM clients
       WHERE id = $1 AND account_id = $2
         AND archived_at IS NULL
         AND deleted_at IS NULL`,
      [client_id, accountId]
    );
    if (ownedClient.rows.length === 0) return res.status(404).json({ error: 'no viewer found with that id' });
  }
  if (isCollaborator(req.account)) {
    const requestedSiteId = req.body && req.body.site_id ? String(req.body.site_id) : '';
    if (!isUuid(requestedSiteId)) return res.status(404).json({ error: 'no site found with that id' });
    const granted = await siteRole(req.account, { siteId: requestedSiteId });
    if (granted === 'none') return res.status(404).json({ error: 'no site found with that id' });
    if (!allows(req.account, granted, ACTIONS.createTest)) {
      return res.status(403).json({ error: VIEW_ONLY_MESSAGE });
    }
    // The wizard used to send both keys even when the boxes were left
    // unticked. Refuse an editor only when a flag would actually be on.
    // False, unchecked and omitted values follow parseCreateIntegrationFlags.
    if (!allows(req.account, granted, ACTIONS.integrations)) {
      const turningOn = requestTurnsIntegrationsOn(req.body);
      if (!turningOn.ok) return res.status(turningOn.status).json({ error: turningOn.error });
      if (turningOn.turnsOn) return res.status(403).json({ error: OWNER_ONLY_MESSAGE });
    }
  }
  if (refuseViewOnly(req, res)) return;
  const createdFlags = parseCreateIntegrationFlags(req.body);
  if (!createdFlags.ok) return res.status(createdFlags.status).json({ error: createdFlags.error });

  let client;
  try {
    client = await db.pool.connect(); // inside the try too — a connection failure must produce a clean error, not an unhandled rejection
    await client.query('BEGIN');
    const requestedSiteId = req.body && req.body.site_id ? String(req.body.site_id) : '';
    const placed = await resolveExperimentSite(
      client.query.bind(client),
      accountId,
      null,
      hosts,
      requestedSiteId
    );
    const domainWarning = await noteDomainWarning(client, accountId, placed);

    const planJson = testType.type === 'demo' ? JSON.stringify(demoPlan({ variantCount: 2 })) : null;
    const { rows: expRows } = await client.query(
      `INSERT INTO experiments (name, url_match, url_match_type, element_selector, client_id, allowed_hosts, goals, goals_scope, goals_migrated, account_id, site_id, needs_site, test_type, plan, activation_type, activation_value, ga4_enabled, datalayer_events)
       VALUES ($1, $2, $3, $4, $5, $6::text[], '[]'::jsonb, 'shared', true, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15) RETURNING *`,
      [name, url_match, pageMatch.type, activation.type === 'element' ? null : element.selector, client_id || null, hosts, accountId, placed.siteId, placed.needsSite, testType.type, planJson, activation.type, activation.value, createdFlags.ga4_enabled, createdFlags.datalayer_events]
    );
    const experiment = expRows[0];
    if (await markFreeTest(client, accountId, experiment.id, testType.type)) {
      experiment.billing_plan = 'free';
      experiment.quoted_price_pence = 0;
      experiment.billing_status = 'none';
    }

    const { rows: variantRows } = await client.query(
      `INSERT INTO variants (experiment_id, name, traffic_split, changes, goals)
       VALUES ($1, 'Control', 50, '[]', '[]') RETURNING *`,
      [experiment.id]
    );

    await client.query('COMMIT');
    const created = { ...experiment, control_variant: variantRows[0] };
    if (domainWarning) created.domain_warning = domainWarning;
    res.status(201).json(created);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch((rollbackErr) => console.error('Rollback failed:', rollbackErr));
    const status = routeStatus(err);
    if (status) return res.status(status).json({ error: err.message });
    console.error(err);
    if (err.code === '23503') return res.status(400).json({ error: 'no viewer found with that id' });
    res.status(500).json({ error: 'internal error', detail: err.message });
  } finally {
    if (client) client.release();
  }
});

// PATCH /api/experiments/:id/client  { client_id: <uuid> | null }
// Reassigns (or un-assigns, with null) which client can see this experiment.
router.patch('/:id/client', async (req, res) => {
  try {
    const { id } = req.params;
    const { client_id } = req.body;
    if (client_id) {
      const ownedClient = await db.query(
        `SELECT id FROM clients
         WHERE id = $1 AND account_id = $2
           AND archived_at IS NULL
           AND deleted_at IS NULL`,
        [client_id, req.account.id]
      );
      if (ownedClient.rows.length === 0) return res.status(404).json({ error: 'no viewer found with that id' });
    }
    const existing = await ownedExperiment(req.account.id, id);
    if (!existing) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorOwnerOnly(req, res, existing)) return;
    const { rows } = await db.query(
      `UPDATE experiments SET client_id = $1 WHERE id = $2 AND account_id = $3 RETURNING *`,
      [client_id || null, id, req.account.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no experiment found with that id' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    if (err.code === '23503') return res.status(400).json({ error: 'no viewer found with that id' });
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

router.post('/:id/variants', async (req, res) => {
  const client = await db.pool.connect();
  try {
    const { id } = req.params;
    const { name, traffic_split, changes, goals } = req.body;
    if (!name) return res.status(400).json({ error: 'name is required' });
    if (!id) return res.status(400).json({ error: 'experiment id is required in the URL' });
    if (changes !== undefined && changes !== null) {
      const problem = validateChanges(changes);
      if (problem) return res.status(400).json({ error: problem });
    }
    const existing = await ownedExperiment(req.account.id, id);
    if (!existing) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, existing, ACTIONS.editTest)) return;

    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT goals, goals_scope, account_id, test_type FROM experiments WHERE id = $1 AND account_id = $2 FOR UPDATE`,
      [id, req.account.id]
    );
    if (locked.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'no experiment found with that id' });
    }
    const { rows: countRows } = await client.query(
      `SELECT COUNT(*)::int AS n FROM variants WHERE experiment_id = $1`,
      [id]
    );
    if (!variantAdditionAllowed(countRows[0].n)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: variantCapError() });
    }

    // A shared test copies the experiment goals onto the new variant. A
    // divergent test keeps whatever list was sent (the editor still works).
    const scope = locked.rows[0].goals_scope || 'shared';
    let goalList = scope === 'divergent' ? (goals ?? []) : (locked.rows[0].goals || []);
    if (scope === 'divergent' && goalList.length) {
      const problem = validateGoals(goalList);
      if (problem) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: problem });
      }
    }

    const { rows } = await client.query(
      `INSERT INTO variants (experiment_id, name, traffic_split, changes, goals)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [id, name, traffic_split ?? 50, JSON.stringify(changes ?? []), JSON.stringify(goalList)]
    );
    if (locked.rows[0].test_type === 'demo') await refreshDemoPlan(client.query.bind(client), id);
    await client.query('COMMIT');
    if (scope === 'divergent') await recordGoalUsage(goalList, req.account.id);
    res.status(201).json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch((rollbackErr) => console.error('Rollback failed:', rollbackErr));
    console.error(err);
    if (err.code === '23503') return res.status(400).json({ error: 'no experiment found with that id' });
    res.status(500).json({ error: 'internal error', detail: err.message });
  } finally {
    client.release();
  }
});

// PATCH /api/experiments/:id/variants/:variantId
// Full edit of an existing variant's name, traffic split, changes, and goals.
// Editing a variant that's currently live changes what visitors see immediately —
// there's no staging/draft step, so treat this like editing the client's page directly.
router.patch('/:id/variants/:variantId', async (req, res) => {
  const client = await db.pool.connect();
  try {
    const { id, variantId } = req.params;
    const { name, traffic_split, changes, goals } = req.body;
    if (!name) return res.status(400).json({ error: 'name is required' });
    if (changes !== undefined && changes !== null) {
      const problem = validateChanges(changes);
      if (problem) return res.status(400).json({ error: problem });
    }
    const existingVariant = await ownedExperiment(req.account.id, id);
    if (!existingVariant) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, existingVariant, ACTIONS.editTest)) return;

    // `changes` is only written when the request actually includes it. The
    // dashboard form edits name/split — what a variant *does* is authored in
    // the visual editor — so a save from the form must leave changes untouched.
    // Goals are the same: omitted means "leave them", so a rename cannot wipe
    // the list. An empty list is also ignored when the experiment already has
    // shared goals, so a stale tab cannot clear them by accident.
    const changesParam = changes === undefined ? null : JSON.stringify(Array.isArray(changes) ? changes : []);

    await client.query('BEGIN');
    const owned = await client.query(
      `SELECT id, status FROM experiments WHERE id = $1 AND account_id = $2 FOR UPDATE`,
      [id, req.account.id]
    );
    if (owned.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'no experiment found with that id' });
    }
    const currentVariant = await client.query(
      `SELECT changes FROM variants WHERE id = $1 AND experiment_id = $2 FOR UPDATE`,
      [variantId, id]
    );
    if (currentVariant.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'no variant found with that id on that experiment' });
    }
    if (Array.isArray(changes)) {
      await recordContentRevision(client, {
        experimentId: id,
        variantId,
        previousChanges: currentVariant.rows[0].changes,
        nextChanges: changes,
        status: owned.rows[0].status,
      });
    }
    const { rows } = await client.query(
      `UPDATE variants SET name = $1, traffic_split = $2, changes = COALESCE($3::jsonb, changes)
       WHERE id = $4 AND experiment_id = $5 RETURNING *`,
      [name, traffic_split ?? 50, changesParam, variantId, id]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'no variant found with that id on that experiment' });
    }

    if (goals !== undefined) {
      const problem = validateGoals(goals);
      if (problem) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: problem });
      }
      const { rows: expRows } = await client.query(
        `SELECT goals, goals_scope FROM experiments WHERE id = $1 AND account_id = $2`,
        [id, req.account.id]
      );
      const shared = expRows[0] && expRows[0].goals_scope !== 'divergent';
      const wipingShared = shared && goals.length === 0 && (expRows[0].goals || []).length > 0;
      if (!wipingShared) {
        const saved = await persistGoals(client.query.bind(client), {
          experimentId: id,
          variantId,
          goals,
          unify: false,
        });
        rows[0].goals = saved.goals;
        await recordGoalUsage(saved.goals, req.account.id);
      }
    }

    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch((rollbackErr) => console.error('Rollback failed:', rollbackErr));
    console.error(err);
    if (err.status) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'internal error', detail: err.message });
  } finally {
    client.release();
  }
});

// PUT /api/experiments/:id/goals  { goals: [...], unify?: true }
// One list for every variant. unify is required when the variants were saved
// with different goals, so a normal save cannot flatten that history.
router.put('/:id/goals', async (req, res) => {
  const client = await db.pool.connect();
  try {
    const goals = req.body && req.body.goals;
    const problem = validateGoals(goals);
    if (problem) return res.status(400).json({ error: problem });
    const existingGoals = await ownedExperiment(req.account.id, req.params.id);
    if (!existingGoals) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, existingGoals, ACTIONS.goals)) return;

    await client.query('BEGIN');
    const saved = await persistGoals(client.query.bind(client), {
      experimentId: req.params.id,
      goals,
      unify: !!(req.body && req.body.unify),
      accountId: req.account.id,
    });
    await client.query('COMMIT');
    await recordGoalUsage(saved.goals, req.account.id);
    res.json(saved);
  } catch (err) {
    await client.query('ROLLBACK').catch((rollbackErr) => console.error('Rollback failed:', rollbackErr));
    console.error(err);
    if (err.status) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'internal error', detail: err.message });
  } finally {
    client.release();
  }
});

// POST /api/experiments/:id/variants/:variantId/preview-link  { page_url }
// Owners and Members. Mints a signed preview URL the snippet will accept on the
// customer's origin, where the session cookie is not sent.
router.post('/:id/variants/:variantId/preview-link', async (req, res) => {
  try {
    const { page_url } = req.body || {};
    const pageProblem = pageUrlError(page_url);
    if (pageProblem) return res.status(400).json({ error: pageProblem });

    const { rows } = await db.query(
      `SELECT v.id, v.name AS variant_name, e.account_id, e.site_id, e.status, e.name AS experiment_name, e.id AS experiment_id
       FROM variants v
       JOIN experiments e ON e.id = v.experiment_id
       WHERE v.id = $1 AND v.experiment_id = $2 AND e.account_id = $3`,
      [req.params.variantId, req.params.id, req.account.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no variant found with that id on that experiment' });
    if (denyCollaboratorExperiment(req, res, { site_id: rows[0].site_id }, ACTIONS.preview)) return;
    if (rows[0].status === 'archived') {
      return res.status(409).json(archivedBody(req, {
        id: rows[0].experiment_id,
        name: rows[0].experiment_name,
        variantId: rows[0].id,
        variantName: rows[0].variant_name,
      }, archivedPreviewMessage(rows[0].experiment_name)));
    }

    const token = createPreviewToken(req.params.variantId, undefined, undefined, {
      accountId: rows[0].account_id,
      siteId: rows[0].site_id,
    });
    res.json({ preview_url: previewUrl(page_url, req.params.variantId, token) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// PATCH /api/experiments/:id/variants/:variantId/enabled  { enabled: true|false }
// POST /api/experiments/:id/variants/:variantId/edit-link  { page_url }
// Generates a scoped, time-limited link that opens the visual editor directly
// on the live page — see src/edit-token.js for why this can't just be the
// owner's normal session. page_url is the actual page to open (the same input
// already used for Preview). url_match may be a substring, an exact page, or
// a pattern, so it is not used as the address to open.
router.post('/:id/variants/:variantId/edit-link', async (req, res) => {
  try {
    const { page_url } = req.body || {};
    const pageProblem = pageUrlError(page_url);
    if (pageProblem) return res.status(400).json({ error: pageProblem });

    const { rows } = await db.query(
      `SELECT v.id, v.name AS variant_name, e.account_id, e.site_id, e.status, e.name AS experiment_name, e.id AS experiment_id
       FROM variants v
       JOIN experiments e ON e.id = v.experiment_id
       WHERE v.id = $1 AND v.experiment_id = $2 AND e.account_id = $3`,
      [req.params.variantId, req.params.id, req.account.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no variant found with that id on that experiment' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, { site_id: rows[0].site_id }, ACTIONS.editor)) return;
    if (rows[0].status === 'archived') {
      return res.status(409).json(archivedBody(req, {
        id: rows[0].experiment_id,
        name: rows[0].experiment_name,
        variantId: rows[0].id,
        variantName: rows[0].variant_name,
      }, archivedEditMessage(rows[0].experiment_name)));
    }

    const token = createEditToken(req.params.variantId, undefined, {
      accountId: rows[0].account_id,
      siteId: rows[0].site_id,
    });
    res.json({ edit_url: editUrl(page_url, req.params.variantId, token) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// "Stop" a variant without losing its history — it's excluded from new visitor
// traffic (and re-included from disk) but past events stay in the results table.
router.patch('/:id/variants/:variantId/enabled', async (req, res) => {
  try {
    const { id, variantId } = req.params;
    const { enabled } = req.body;
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });

    const owned = await ownedExperiment(req.account.id, id);
    if (!owned) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, owned, ACTIONS.editTest)) return;
    const { rows } = await db.query(
      `UPDATE variants SET enabled = $1 WHERE id = $2 AND experiment_id = $3 RETURNING *`,
      [enabled, variantId, id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no variant found with that id on that experiment' });
    if (isDemo(owned)) await refreshDemoPlan(db.query.bind(db), id);
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// DELETE /api/experiments/:id/variants/:variantId
// Permanent — also removes that variant's events (ON DELETE CASCADE), so its
// history is gone too. Pausing (above) is the safer option if you just want to
// stop traffic while keeping results to look back on.
router.delete('/:id/variants/:variantId', async (req, res) => {
  try {
    const { id, variantId } = req.params;
    const owned = await ownedExperiment(req.account.id, id);
    if (!owned) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, owned, ACTIONS.editTest)) return;
    const { rows } = await db.query(
      `DELETE FROM variants WHERE id = $1 AND experiment_id = $2 RETURNING id`,
      [variantId, id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no variant found with that id on that experiment' });
    if (isDemo(owned)) await refreshDemoPlan(db.query.bind(db), id);
    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// DELETE /api/experiments/:id
// Permanent — cascades to its variants and all their events. Only allowed once the
// experiment is archived, as a guard rail against deleting a live/paused test by
// mistake; export the CSV first if you want to keep the data.
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const expRows = [await ownedExperiment(req.account.id, id)].filter(Boolean);
    if (expRows.length === 0) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorOwnerOnly(req, res, expRows[0])) return;
    if (expRows[0].status !== 'archived') {
      return res.status(400).json({ error: 'only archived experiments can be deleted — archive it first, and export the CSV if you want to keep the data' });
    }
    await db.query(`DELETE FROM experiments WHERE id = $1 AND account_id = $2`, [id, req.account.id]);
    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// PATCH /api/experiments/:id/activation  { activation_type, activation_value }
// Owner-only. page_load and manual clear the stored value. element requires
// a CSS selector and clears element_selector, so a leftover four-second rule
// cannot block that start. js_condition stores the expression, and only
// someone who can write page JavaScript can set or change it. Omitting
// activation_type does not change the row, so another save cannot reset
// when the test starts.
router.patch('/:id/activation', async (req, res) => {
  try {
    const experiment = await ownedExperiment(req.account.id, req.params.id);
    if (!experiment) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, experiment, ACTIONS.editTest)) return;
    if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'activation_type')) {
      return res.status(400).json({ error: 'activation_type is required' });
    }
    const activation = normaliseActivation(req.body.activation_type, req.body.activation_value);
    if (!activation.ok) return res.status(400).json({ error: activation.error });
    const activationDenied = jsConditionChangeError(
      req.account,
      experiment.activation_type,
      experiment.activation_value,
      activation
    );
    if (activationDenied) return res.status(403).json({ error: activationDenied });
    const { rows } = await db.query(
      `UPDATE experiments
       SET activation_type = $1,
           activation_value = $2,
           element_selector = CASE WHEN $5::boolean THEN NULL ELSE element_selector END
       WHERE id = $3 AND account_id = $4
       RETURNING id, activation_type, activation_value, element_selector`,
      [activation.type, activation.value, req.params.id, req.account.id, activation.type === 'element']
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no experiment found with that id' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// PATCH /api/experiments/:id/element-selector  { element_selector }
// Owner-only. An empty string clears the rule. Omitting the field does not
// clear it, so saving other settings cannot wipe a selector by accident.
router.patch('/:id/element-selector', async (req, res) => {
  try {
    const experiment = await ownedExperiment(req.account.id, req.params.id);
    if (!experiment) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, experiment, ACTIONS.editTest)) return;
    if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'element_selector')) {
      return res.status(400).json({ error: 'element_selector is required' });
    }
    const element = normaliseElementSelector(req.body.element_selector);
    if (!element.ok) return res.status(400).json({ error: element.error });
    const { rows } = await db.query(
      `UPDATE experiments SET element_selector = $1
       WHERE id = $2 AND account_id = $3
       RETURNING id, element_selector`,
      [element.selector, req.params.id, req.account.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no experiment found with that id' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

function normaliseExperimentName(value) {
  if (typeof value !== 'string') return { ok: false, error: 'Enter a name for the experiment.' };
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) return { ok: false, error: 'Enter a name for the experiment.' };
  if (name.length > 200) return { ok: false, error: 'That name is too long.' };
  if (/[\u0000-\u001f]/.test(name)) return { ok: false, error: 'Enter a name for the experiment.' };
  return { ok: true, name };
}

function normaliseExperimentUrl(value) {
  if (typeof value !== 'string') return { ok: false, error: 'Enter the page this test runs on.' };
  const url = value.trim();
  if (!url) return { ok: false, error: 'Enter the page this test runs on.' };
  if (url.length > 500) return { ok: false, error: 'That page address is too long.' };
  if (/[\u0000-\u001f]/.test(url)) return { ok: false, error: 'Enter the page this test runs on.' };
  return { ok: true, url };
}

// PATCH /api/experiments/:id/details  { name, url_match }
// Owner-only. The page match type stays as it is. A Member is refused.
router.patch('/:id/details', async (req, res) => {
  try {
    const experiment = await ownedExperiment(req.account.id, req.params.id);
    if (!experiment) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, experiment, ACTIONS.editTest)) return;
    const name = normaliseExperimentName(req.body && req.body.name);
    if (!name.ok) return res.status(400).json({ error: name.error });
    const url = normaliseExperimentUrl(req.body && req.body.url_match);
    if (!url.ok) return res.status(400).json({ error: url.error });
    const pageMatch = resolvePageMatch(url.url, experiment.url_match_type || 'contains');
    if (!pageMatch.ok) return res.status(400).json({ error: pageMatch.error });
    const { rows } = await db.query(
      `UPDATE experiments
       SET name = $1, url_match = $2
       WHERE id = $3 AND account_id = $4
       RETURNING id, name, url_match, url_match_type`,
      [name.name, url.url, experiment.id, req.account.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no experiment found with that id' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// PATCH /api/experiments/:id/url-match  { url_match_type }
// Owner-only. Does not change url_match text, and does not guess a new type
// when the field is omitted, so saving other settings cannot turn a stored
// contains homepage into exact.
router.patch('/:id/url-match', async (req, res) => {
  try {
    const experiment = await ownedExperiment(req.account.id, req.params.id);
    if (!experiment) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, experiment, ACTIONS.editTest)) return;
    if (!req.body || req.body.url_match_type == null || req.body.url_match_type === '') {
      return res.status(400).json({ error: 'url_match_type is required' });
    }
    const pageMatch = resolvePageMatch(experiment.url_match, req.body.url_match_type);
    if (!pageMatch.ok) return res.status(400).json({ error: pageMatch.error });
    const { rows } = await db.query(
      `UPDATE experiments SET url_match_type = $1
       WHERE id = $2 AND account_id = $3
       RETURNING id, url_match, url_match_type`,
      [pageMatch.type, req.params.id, req.account.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no experiment found with that id' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// PATCH /api/experiments/:id/hosts  { allowed_hosts: ["example.com"] | "example.com, shop.example.com" }
// Owner-only. An empty list is allowed on a draft; starting still requires one domain.
router.patch('/:id/hosts', async (req, res) => {
  try {
    const { id } = req.params;
    if (!req.body || req.body.allowed_hosts === undefined) {
      return res.status(400).json({ error: 'allowed_hosts is required' });
    }
    const parsed = parseHostList(req.body.allowed_hosts);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const existingHosts = await ownedExperiment(req.account.id, id);
    if (!existingHosts) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorExperiment(req, res, existingHosts, ACTIONS.domains)) return;

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const requestedSiteId = req.body && req.body.site_id ? String(req.body.site_id) : '';
      const placed = await resolveExperimentSite(
        client.query.bind(client),
        req.account.id,
        id,
        parsed.hosts,
        requestedSiteId
      );
      const domainWarning = await noteDomainWarning(client, req.account.id, placed);
      const { rows } = await client.query(
        `UPDATE experiments
         SET allowed_hosts = $1::text[], site_id = $2, needs_site = $3
         WHERE id = $4 AND account_id = $5
         RETURNING *`,
        [parsed.hosts, placed.siteId, placed.needsSite, id, req.account.id]
      );
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'no experiment found with that id' });
      }
      await client.query('COMMIT');
      if (domainWarning) rows[0].domain_warning = domainWarning;
      return res.json(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch((rollbackErr) => console.error('Rollback failed:', rollbackErr));
      const status = routeStatus(err);
      if (status) return res.status(status).json({ error: err.message });
      console.error(err);
      return res.status(500).json({ error: 'internal error', detail: err.message });
    } finally {
      client.release();
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

// PATCH /api/experiments/:id/integrations  { ga4_enabled, datalayer_events }
// An Owner can turn either flag on or off. An editor may send false, or
// leave a flag out, and is refused when a sent flag is true. The site
// switches still have to be on before the snippet sends or counts.
// A Member is refused.
router.patch('/:id/integrations', async (req, res) => {
  try {
    const experiment = await ownedExperiment(req.account.id, req.params.id);
    if (!experiment) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    const grantedRole = collaboratorRole(req.account, experiment.site_id);
    if (grantedRole === 'none') return res.status(404).json({ error: 'no experiment found with that id' });
    if (grantedRole === 'viewer') return res.status(403).json({ error: VIEW_ONLY_MESSAGE });
    const turningOn = requestTurnsIntegrationsOn(req.body);
    if (!turningOn.ok) return res.status(turningOn.status).json({ error: turningOn.error });
    if (grantedRole === 'editor' && turningOn.turnsOn) {
      return res.status(403).json({ error: OWNER_ONLY_MESSAGE });
    }
    const parsed = parseExperimentIntegrations(req.body);
    if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
    const ga4Enabled = Object.prototype.hasOwnProperty.call(parsed, 'ga4_enabled')
      ? parsed.ga4_enabled
      : experiment.ga4_enabled !== false;
    const datalayerEvents = Object.prototype.hasOwnProperty.call(parsed, 'datalayer_events')
      ? parsed.datalayer_events
      : experiment.datalayer_events !== false;
    const { rows } = await db.query(
      `UPDATE experiments
       SET ga4_enabled = $1,
           datalayer_events = $2
       WHERE id = $3 AND account_id = $4
       RETURNING id, name, ga4_enabled, datalayer_events`,
      [ga4Enabled, datalayerEvents, experiment.id, req.account.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no experiment found with that id' });
    const beforeGa4 = experiment.ga4_enabled !== false;
    const beforeLayer = experiment.datalayer_events !== false;
    if (beforeGa4 !== (rows[0].ga4_enabled === true) || beforeLayer !== (rows[0].datalayer_events === true)) {
      await recordAudit(db, {
        accountId: req.account.id,
        userId: req.account.userId,
        actorLabel: isCollaborator(req.account) ? 'editor' : 'owner',
        action: 'experiment_integrations',
        targetType: 'experiment',
        targetId: experiment.id,
        detail: {
          name: rows[0].name,
          ga4_enabled: rows[0].ga4_enabled === true,
          datalayer_events: rows[0].datalayer_events === true,
        },
        ip: req.ip,
      });
    }
    res.json({
      id: rows[0].id,
      ga4_enabled: rows[0].ga4_enabled === true,
      datalayer_events: rows[0].datalayer_events === true,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

router.patch('/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'experiment id is required in the URL' });

    const existing = await ownedExperiment(req.account.id, id);
    if (!existing) return res.status(404).json({ error: 'no experiment found with that id' });
    if (refuseViewOnly(req, res)) return;
    const grantedRole = collaboratorRole(req.account, existing.site_id);
    if (grantedRole === 'none') return res.status(404).json({ error: 'no experiment found with that id' });
    if (grantedRole === 'viewer') return res.status(403).json({ error: VIEW_ONLY_MESSAGE });
    const typeError = typeChangeError(existing, req.body);
    if (typeError) return res.status(400).json({ error: typeError });
    const change = normaliseStatusChange(existing.status, req.body);
    if (!change.ok) return res.status(change.statusCode || 400).json({ error: change.error });
    if (
      grantedRole === 'editor'
      && !change.unchanged
      && !allows(req.account, grantedRole, actionForStatus(change.status))
    ) {
      return res.status(403).json({ error: OWNER_ONLY_MESSAGE });
    }
    if (change.unchanged) {
      res.set('Cache-Control', 'no-store');
      return res.json(existing);
    }
    const { status } = change;
    if (status === 'running') {
      const hosts = existing.allowed_hosts || [];
      if (hosts.length === 0) {
        return res.status(400).json({ error: 'Add at least one site domain in Settings before starting this experiment.' });
      }
      if (existing.site_id) {
        const site = await db.query(
          `SELECT verified_at, install_note, install_note_host
           FROM sites WHERE id = $1 AND account_id = $2`,
          [existing.site_id, req.account.id]
        );
        if (site.rows[0] && !site.rows[0].verified_at) {
          const problem = installCheckPayload(site.rows[0].install_note, site.rows[0].install_note_host);
          return res.status(400).json({
            error: startSnippetError(problem),
            code: 'snippet_unseen',
            site_id: existing.site_id,
          });
        }
      }
      if (existing.status === 'draft') await ensurePlanOnStart(existing);
      const billingBlock = await liveStartBlock(existing);
      if (billingBlock) return res.status(400).json({ error: billingBlock });
    }

    const { rows } = await db.query(
      status === 'running'
        ? `UPDATE experiments SET status = $1, started_at = COALESCE(started_at, now()) WHERE id = $2 AND account_id = $3 RETURNING *`
        : `UPDATE experiments SET status = $1 WHERE id = $2 AND account_id = $3 RETURNING *`,
      [status, id, req.account.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'no experiment found with that id' });
    res.set('Cache-Control', 'no-store');
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error', detail: err.message });
  }
});

module.exports = router;
