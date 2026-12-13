const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { refuseViewOnly } = require('../membership-access');
const {
  ACTIONS,
  siteLimit,
  denyCollaboratorAccount,
  denyCollaboratorSite,
} = require('../site-access');
const { publicServerError } = require('../public-error');
const { markDomainConflict } = require('../auth-flow');
const { newSiteKey } = require('../db/tenancy');
const { recordAudit } = require('../audit');
const { accountPaidPlan, parseGa4Update } = require('../ga4');
const { freeTestOnlyFromRows } = require('../billing');
const { isBillingEnabled } = require('../billing-config');
const { parseDatalayerEventsUpdate } = require('../datalayer-events');
const { buildGtmContainer } = require('../ga4-container');
const { installCheckPayload, mayClearInstallNote, clearInstallNote } = require('../site-verify');
const { checklistFromFacts } = require('../checklist');
const { parseSignalsDays, parseSignalsEnabled, signalsOverview } = require('../signals-report');
const {
  DOMAIN_IN_USE_WARNING,
  normaliseSiteDomain,
  normaliseSiteName,
  runningSiteRemovalError,
  SITE_REMOVE_NEEDS_CONFIRM,
  sameAccountDomainMessage,
  chosenSite,
  siteChoiceRequired,
  guardSiteDomains,
  isUuid,
} = require('../site-domain');

const setupRouter = express.Router();
const sitesRouter = express.Router();
const sql = (text, params) => db.query(text, params);

const SITE_COLUMNS = `id, name, domains, public_key, verified_at, conflict, install_note, install_note_host, qa_seen_at, ga4_measurement_id, ga4_enabled, datalayer_events, signals_enabled, signals_sample_rate::float8 AS signals_sample_rate`;

function sampleRateOf(value) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || !(n > 0) || n > 1) return 1;
  return n;
}

function sitePayload(row, paidPlan, accountSignals) {
  if (!row) return null;
  // While billing is hidden, Send to GA4 does not need the paid-plan tick.
  const ga4Available = !isBillingEnabled() || paidPlan === true;
  return {
    id: row.id,
    name: row.name,
    domains: row.domains || [],
    public_key: row.public_key,
    verified: row.verified_at != null,
    verified_at: row.verified_at,
    conflict: row.conflict === true,
    install_check: row.verified_at ? null : installCheckPayload(row.install_note, row.install_note_host),
    ga4_measurement_id: row.ga4_measurement_id || '',
    ga4_enabled: row.ga4_enabled === true,
    ga4_available: ga4Available,
    datalayer_events: row.datalayer_events === true,
    signals_enabled: row.signals_enabled === true,
    signals_sample_rate: sampleRateOf(row.signals_sample_rate),
    signals_account_enabled: accountSignals === true,
  };
}

async function accountSignalsOn(accountId) {
  const { rows } = await db.query(
    `SELECT signals_enabled FROM accounts WHERE id = $1`,
    [accountId]
  );
  return !!(rows[0] && rows[0].signals_enabled === true);
}

async function presentSite(accountId, row) {
  const paid = await accountPaidPlan(db, accountId);
  const accountSignals = await accountSignalsOn(accountId);
  return sitePayload(row, paid, accountSignals);
}

async function accountSites(accountId, onlyIds) {
  if (Array.isArray(onlyIds)) {
    const { rows } = await db.query(
      `SELECT ${SITE_COLUMNS}
       FROM sites
       WHERE account_id = $1 AND id = ANY($2::uuid[])
       ORDER BY created_at, id`,
      [accountId, onlyIds]
    );
    return rows;
  }
  const { rows } = await db.query(
    `SELECT ${SITE_COLUMNS}
     FROM sites
     WHERE account_id = $1
     ORDER BY created_at, id`,
    [accountId]
  );
  return rows;
}

async function rememberedSiteId(accountId) {
  const { rows } = await db.query(
    `SELECT active_site_id FROM accounts WHERE id = $1`,
    [accountId]
  );
  return rows[0] ? rows[0].active_site_id : null;
}

async function checklistFacts(accountId, siteId, onlyIds) {
  const limited = Array.isArray(onlyIds);
  const experimentFilter = limited ? ' AND site_id = ANY($3::uuid[])' : '';
  const { rows } = await db.query(
    `SELECT
       (SELECT checklist_dismissed_at IS NOT NULL FROM accounts WHERE id = $1) AS dismissed,
       (SELECT COUNT(*)::int FROM experiments WHERE account_id = $1 AND test_type <> 'demo'${experimentFilter}) AS experiments,
       EXISTS (
         SELECT 1 FROM sites
         WHERE account_id = $1 AND id = $2 AND qa_seen_at IS NOT NULL
       ) AS qa_seen,
       EXISTS (
         SELECT 1 FROM events e
         JOIN experiments x ON x.id = e.experiment_id
         WHERE x.account_id = $1 AND x.site_id = $2 AND x.test_type <> 'demo' AND e.is_test
       ) AS test_events,
       EXISTS (
         SELECT 1 FROM experiments
         WHERE account_id = $1
           AND test_type <> 'demo'
           AND (started_at IS NOT NULL OR status IN ('running', 'paused'))
           ${experimentFilter}
       ) AS started`,
    limited ? [accountId, siteId, onlyIds] : [accountId, siteId]
  );
  return rows[0] || {};
}

async function setupPayload(accountId, onlyIds) {
  const sites = await accountSites(accountId, onlyIds);
  const paid = await accountPaidPlan(db, accountId);
  const accountSignals = await accountSignalsOn(accountId);
  const planRows = await db.query(
    `SELECT test_type, billing_plan FROM experiments WHERE account_id = $1`,
    [accountId]
  );
  // Account-wide, not limited to the sites this person can see. paid_plan and
  // Signals already switched on stay as they are: those accounts are using
  // the paid features, so the home card does not replace them with the note.
  const freeTestOnly = freeTestOnlyFromRows(planRows.rows) && paid !== true && accountSignals !== true;
  const activeId = await rememberedSiteId(accountId);
  const site = chosenSite(sites, activeId);
  const facts = await checklistFacts(accountId, site ? site.id : null, onlyIds);
  const experiments = Number(facts.experiments) || 0;
  return {
    needs_setup: experiments === 0,
    free_test_only: freeTestOnly,
    // PIVIT_BILLING_ENABLED. Not the Stripe checkout flag (BILLING_ENABLED).
    billing_enabled: isBillingEnabled(),
    site_choice_required: siteChoiceRequired(sites, activeId),
    checklist: checklistFromFacts({
      hasSite: sites.length > 0,
      snippetSeen: !!(site && site.verified_at),
      hasTest: experiments > 0,
      previewSeen: facts.qa_seen === true || facts.test_events === true,
      started: facts.started === true,
      dismissed: facts.dismissed === true,
    }),
    sites: sites.map((row) => sitePayload(row, paid, accountSignals)),
    site: sitePayload(site, paid, accountSignals),
  };
}

function websiteHost(body) {
  const raw = body && (body.website != null ? body.website : body.domain);
  return normaliseSiteDomain(raw);
}

setupRouter.get('/', requireAuth(['owner']), async (req, res) => {
  try {
    res.json(await setupPayload(req.account.id, siteLimit(req.account)));
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

setupRouter.post('/dismiss', requireAuth(['owner']), async (req, res) => {
  try {
    if (denyCollaboratorAccount(req, res)) return;
    if (refuseViewOnly(req, res)) return;
    await db.query(
      `UPDATE accounts
       SET checklist_dismissed_at = COALESCE(checklist_dismissed_at, now())
       WHERE id = $1`,
      [req.account.id]
    );
    res.json(await setupPayload(req.account.id));
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

setupRouter.post('/site', requireAuth(['owner']), async (req, res) => {
  try {
    if (denyCollaboratorAccount(req, res)) return;
    const siteId = req.body && req.body.site_id;
    if (!isUuid(siteId)) return res.status(404).json({ error: 'no site found with that id' });
    const owned = await db.query(
      `SELECT id FROM sites WHERE id = $1 AND account_id = $2`,
      [siteId, req.account.id]
    );
    if (!owned.rows[0]) return res.status(404).json({ error: 'no site found with that id' });
    if (refuseViewOnly(req, res)) return;
    await db.query(
      `UPDATE accounts SET active_site_id = $2 WHERE id = $1`,
      [req.account.id, siteId]
    );
    res.json(await setupPayload(req.account.id));
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

async function loadOwnedSite(accountId, siteId) {
  if (!isUuid(siteId)) return null;
  const { rows } = await db.query(
    `SELECT ${SITE_COLUMNS} FROM sites WHERE id = $1 AND account_id = $2`,
    [siteId, accountId]
  );
  return rows[0] || null;
}

sitesRouter.get('/', requireAuth(['owner']), async (req, res) => {
  try {
    const sites = await accountSites(req.account.id, siteLimit(req.account));
    const paid = await accountPaidPlan(db, req.account.id);
    const accountSignals = await accountSignalsOn(req.account.id);
    res.json({ sites: sites.map((row) => sitePayload(row, paid, accountSignals)) });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

sitesRouter.post('/', requireAuth(['owner']), async (req, res) => {
  try {
    if (denyCollaboratorAccount(req, res)) return;
    if (refuseViewOnly(req, res)) return;
    const host = websiteHost(req.body);
    if (!host) return res.status(400).json({ error: 'Enter your website, such as example.co.uk.' });
    const guard = await guardSiteDomains(sql, {
      accountId: req.account.id,
      hosts: [host],
      exceptSiteId: null,
    });
    if (!guard.ok) return res.status(409).json({ error: guard.error || sameAccountDomainMessage(host) });
    const inserted = await db.query(
      `INSERT INTO sites (account_id, name, domains, public_key)
       VALUES ($1, $2, $3::text[], $4)
       RETURNING ${SITE_COLUMNS}`,
      [req.account.id, host, [host], newSiteKey()]
    );
    let warning = null;
    if (guard.warningHost) {
      await markDomainConflict(db, req.account.id, host, inserted.rows[0].id);
      inserted.rows[0].conflict = true;
      warning = DOMAIN_IN_USE_WARNING;
    }
    await recordAudit(db, {
      accountId: req.account.id,
      userId: req.account.userId,
      actorLabel: 'owner',
      action: 'site_added',
      targetType: 'site',
      targetId: inserted.rows[0].id,
      detail: { host },
      ip: req.ip,
    });
    res.status(201).json({ site: await presentSite(req.account.id, inserted.rows[0]), domain_warning: warning });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

sitesRouter.patch('/:id', requireAuth(['owner']), async (req, res) => {
  try {
    const existing = await loadOwnedSite(req.account.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'no site found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorSite(req, res, existing.id, ACTIONS.domains)) return;
    const body = req.body || {};
    const hasWebsite = Object.prototype.hasOwnProperty.call(body, 'website')
      || Object.prototype.hasOwnProperty.call(body, 'domain');
    const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
    if (!hasWebsite && !hasName) {
      return res.status(400).json({ error: 'Enter a name or a website.' });
    }
    let name = null;
    if (hasName) {
      const parsed = normaliseSiteName(body.name);
      if (!parsed.ok) return res.status(400).json({ error: parsed.error });
      name = parsed.name;
    }
    if (!hasWebsite) {
      const updated = await db.query(
        `UPDATE sites SET name = $2
         WHERE id = $1 AND account_id = $3
         RETURNING ${SITE_COLUMNS}`,
        [existing.id, name, req.account.id]
      );
      await recordAudit(db, {
        accountId: req.account.id,
        userId: req.account.userId,
        actorLabel: 'owner',
        action: 'site_edited',
        targetType: 'site',
        targetId: existing.id,
        detail: { name, host: (existing.domains || [])[0] || existing.name },
        ip: req.ip,
      });
      return res.json({ site: await presentSite(req.account.id, updated.rows[0]), domain_warning: null });
    }
    const host = websiteHost(body);
    if (!host) return res.status(400).json({ error: 'Enter your website, such as example.co.uk.' });
    const guard = await guardSiteDomains(sql, {
      accountId: req.account.id,
      hosts: [host],
      exceptSiteId: existing.id,
    });
    if (!guard.ok) return res.status(409).json({ error: guard.error || sameAccountDomainMessage(host) });
    const current = (existing.domains || []).map((domain) => normaliseSiteDomain(domain)).filter(Boolean).sort();
    const domainChanged = current.length !== 1 || current[0] !== host;
    const nextName = name != null ? name : host;
    const updated = await db.query(
      `UPDATE sites
       SET name = $2,
           domains = $3::text[],
           conflict = $4,
           verified_at = CASE WHEN $5 THEN NULL ELSE verified_at END,
           install_note = CASE WHEN $5 THEN NULL ELSE install_note END,
           install_note_host = CASE WHEN $5 THEN NULL ELSE install_note_host END,
           qa_seen_at = CASE WHEN $5 THEN NULL ELSE qa_seen_at END
       WHERE id = $1 AND account_id = $6
       RETURNING ${SITE_COLUMNS}`,
      [existing.id, nextName, [host], guard.warningHost != null, domainChanged, req.account.id]
    );
    let warning = null;
    if (guard.warningHost) {
      await markDomainConflict(db, req.account.id, host, existing.id);
      updated.rows[0].conflict = true;
      warning = DOMAIN_IN_USE_WARNING;
    }
    await recordAudit(db, {
      accountId: req.account.id,
      userId: req.account.userId,
      actorLabel: 'owner',
      action: 'site_edited',
      targetType: 'site',
      targetId: existing.id,
      detail: { host, name: nextName },
      ip: req.ip,
    });
    res.json({ site: await presentSite(req.account.id, updated.rows[0]), domain_warning: warning });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

// DELETE /api/sites/:id  { confirm: true }
// Owner-only. A running test blocks removal. Draft and paused tests on the
// site are archived, then unlinked, so their results stay. The site row goes.
sitesRouter.delete('/:id', requireAuth(['owner']), async (req, res) => {
  try {
    const existing = await loadOwnedSite(req.account.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'no site found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorSite(req, res, existing.id, ACTIONS.deleteSite)) return;
    if (!req.body || req.body.confirm !== true) {
      return res.status(400).json({ error: SITE_REMOVE_NEEDS_CONFIRM });
    }
    const client = await db.pool.connect();
    let archived = 0;
    try {
      await client.query('BEGIN');
      const running = await client.query(
        `SELECT COUNT(*)::int AS n
         FROM experiments
         WHERE site_id = $1 AND account_id = $2 AND status = 'running'`,
        [existing.id, req.account.id]
      );
      const runningCount = running.rows[0] ? running.rows[0].n : 0;
      if (runningCount > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: runningSiteRemovalError(runningCount) });
      }
      const archivedRows = await client.query(
        `UPDATE experiments
         SET status = 'archived'
         WHERE site_id = $1 AND account_id = $2 AND status IN ('draft', 'paused')
         RETURNING id`,
        [existing.id, req.account.id]
      );
      archived = archivedRows.rows.length;
      await client.query(
        `UPDATE experiments
         SET site_id = NULL, needs_site = true
         WHERE site_id = $1 AND account_id = $2`,
        [existing.id, req.account.id]
      );
      await client.query(
        `UPDATE accounts SET active_site_id = NULL
         WHERE id = $1 AND active_site_id = $2`,
        [req.account.id, existing.id]
      );
      await client.query(`DELETE FROM signal_pageviews WHERE site_id = $1`, [existing.id]);
      await client.query(`DELETE FROM signal_daily WHERE site_id = $1`, [existing.id]);
      const removed = await client.query(
        `DELETE FROM sites WHERE id = $1 AND account_id = $2 RETURNING id`,
        [existing.id, req.account.id]
      );
      if (!removed.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'no site found with that id' });
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch((rollbackErr) => console.error('Rollback failed:', rollbackErr));
      throw err;
    } finally {
      client.release();
    }
    await recordAudit(db, {
      accountId: req.account.id,
      userId: req.account.userId,
      actorLabel: 'owner',
      action: 'site_removed',
      targetType: 'site',
      targetId: existing.id,
      detail: {
        host: (existing.domains || [])[0] || existing.name,
        name: existing.name,
        archived_tests: archived,
      },
      ip: req.ip,
    });
    res.json({ removed: true, archived_tests: archived });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

sitesRouter.get('/:id/ga4/container.json', requireAuth(['owner']), async (req, res) => {
  try {
    const existing = await loadOwnedSite(req.account.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'no site found with that id' });
    if (denyCollaboratorSite(req, res, existing.id, ACTIONS.integrations)) return;
    const body = buildGtmContainer(existing.ga4_measurement_id);
    res.set('Cache-Control', 'no-store');
    res.set('Content-Type', 'application/json; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="pivitlab-ga4.json"');
    res.send(`${JSON.stringify(body, null, 2)}\n`);
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

sitesRouter.patch('/:id/datalayer', requireAuth(['owner']), async (req, res) => {
  try {
    const existing = await loadOwnedSite(req.account.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'no site found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorSite(req, res, existing.id, ACTIONS.integrations)) return;
    const parsed = parseDatalayerEventsUpdate(req.body);
    if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
    const updated = await db.query(
      `UPDATE sites
       SET datalayer_events = $2
       WHERE id = $1 AND account_id = $3
       RETURNING ${SITE_COLUMNS}`,
      [existing.id, parsed.datalayer_events, req.account.id]
    );
    const beforeOn = existing.datalayer_events === true;
    if (beforeOn !== parsed.datalayer_events) {
      await recordAudit(db, {
        accountId: req.account.id,
        userId: req.account.userId,
        actorLabel: 'owner',
        action: 'datalayer_events',
        targetType: 'site',
        targetId: existing.id,
        detail: {
          datalayer_events: parsed.datalayer_events,
          host: (existing.domains || [])[0] || existing.name,
        },
        ip: req.ip,
      });
    }
    res.json({ site: await presentSite(req.account.id, updated.rows[0]) });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

sitesRouter.patch('/:id/ga4', requireAuth(['owner']), async (req, res) => {
  try {
    const existing = await loadOwnedSite(req.account.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'no site found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorSite(req, res, existing.id, ACTIONS.integrations)) return;
    const paid = !isBillingEnabled() || await accountPaidPlan(db, req.account.id);
    const parsed = parseGa4Update(req.body, existing, paid);
    if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
    const updated = await db.query(
      `UPDATE sites
       SET ga4_measurement_id = $2,
           ga4_enabled = $3
       WHERE id = $1 AND account_id = $4
       RETURNING ${SITE_COLUMNS}`,
      [existing.id, parsed.measurement_id, parsed.enabled, req.account.id]
    );
    const beforeId = existing.ga4_measurement_id || '';
    const afterId = parsed.measurement_id || '';
    const beforeOn = existing.ga4_enabled === true;
    if (beforeOn !== parsed.enabled || beforeId !== afterId) {
      await recordAudit(db, {
        accountId: req.account.id,
        userId: req.account.userId,
        actorLabel: 'owner',
        action: 'ga4_settings',
        targetType: 'site',
        targetId: existing.id,
        detail: {
          enabled: parsed.enabled,
          measurement_id: afterId,
          host: (existing.domains || [])[0] || existing.name,
        },
        ip: req.ip,
      });
    }
    res.json({ site: await presentSite(req.account.id, updated.rows[0]) });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

// GET /api/sites/:id/signals?days=7|30
// Owner and Member. Another agency's site is the same 404 as a missing site.
sitesRouter.get('/:id/signals', requireAuth(['owner']), async (req, res) => {
  try {
    const days = parseSignalsDays(req.query && req.query.days);
    if (!days) return res.status(400).json({ error: 'Choose the last 7 days or the last 30 days.' });
    const existing = await loadOwnedSite(req.account.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'no site found with that id' });
    if (denyCollaboratorSite(req, res, existing.id, ACTIONS.signals)) return;
    const accountOn = await accountSignalsOn(req.account.id);
    const enabled = existing.signals_enabled === true;
    const report = await signalsOverview(db, {
      siteId: existing.id,
      accountId: req.account.id,
      days,
    });
    res.set('Cache-Control', 'no-store');
    res.json({
      enabled,
      account_enabled: accountOn,
      collecting: enabled || accountOn,
      sample_rate: sampleRateOf(existing.signals_sample_rate),
      ...report,
    });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

// PATCH /api/sites/:id/signals  { enabled: true|false }
// Owner only. The sample rate is left as it is.
sitesRouter.patch('/:id/signals', requireAuth(['owner']), async (req, res) => {
  try {
    const existing = await loadOwnedSite(req.account.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'no site found with that id' });
    if (refuseViewOnly(req, res)) return;
    if (denyCollaboratorSite(req, res, existing.id, ACTIONS.signalsSwitch)) return;
    const parsed = parseSignalsEnabled(req.body);
    if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
    const updated = await db.query(
      `UPDATE sites
       SET signals_enabled = $2
       WHERE id = $1 AND account_id = $3
       RETURNING ${SITE_COLUMNS}`,
      [existing.id, parsed.enabled, req.account.id]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'no site found with that id' });
    if ((existing.signals_enabled === true) !== parsed.enabled) {
      await recordAudit(db, {
        accountId: req.account.id,
        userId: req.account.userId,
        actorLabel: 'owner',
        action: 'signals_settings',
        targetType: 'site',
        targetId: existing.id,
        detail: {
          enabled: parsed.enabled,
          host: (existing.domains || [])[0] || existing.name,
          sample_rate: sampleRateOf(updated.rows[0].signals_sample_rate),
        },
        ip: req.ip,
      });
    }
    res.json({ site: await presentSite(req.account.id, updated.rows[0]) });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

async function snippetCheck(req, res, clear) {
  const existing = await loadOwnedSite(req.account.id, req.params.id);
  if (!existing) return res.status(404).json({ error: 'no site found with that id' });
  if (denyCollaboratorSite(req, res, existing.id, ACTIONS.snippetCheck)) return;
  let row = existing;
  if (clear && mayClearInstallNote(req.account, existing.id)) {
    row = await clearInstallNote(req.account, existing, req);
  }
  res.set('Cache-Control', 'no-store');
  res.json({ site: await presentSite(req.account.id, row) });
}

// Read the install check. Opening it as an owner or editor clears a sticky
// note first, so the next keyed visit can mark the site verified.
sitesRouter.get('/:id/snippet-check', requireAuth(['owner']), async (req, res) => {
  try {
    await snippetCheck(req, res, false);
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

sitesRouter.post('/:id/snippet-check', requireAuth(['owner']), async (req, res) => {
  try {
    await snippetCheck(req, res, true);
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

module.exports = { setupRouter, sitesRouter };
