// Superadmin preset: a draft Tramml AI Arrival Catch test.
// Control and Arrival stay at 50/50 with no DOM changes. tramml-catch.js
// draws the overlay. Manual start uses the experiment id as the test key.

const db = require('./db');
const { parseHostList } = require('./host-scope');
const { resolvePageMatch } = require('../public/url-match');
const { persistGoals, validateGoals } = require('./goals');
const { savePlan } = require('./experiment-plan');
const { DEFAULT_BASELINE } = require('./plan');
const { resolveExperimentSite } = require('./tenant');
const { markDomainConflict } = require('./auth-flow');
const { DOMAIN_IN_USE_WARNING, routeStatus } = require('./site-domain');
const { markFreeTest } = require('./billing');
const { parseCreateIntegrationFlags } = require('./experiment-integrations');

const TEMPLATE_ID = 'tramml-arrival-catch';
const GOAL_PRESETS = ['ecommerce', 'lead-gen'];
const DOMAIN_ERROR = 'Enter a client domain, for example cantsaythat.co.uk.';
const PRESET_ERROR = 'Choose Ecommerce or Lead-gen.';
const CTA_SELECTOR = '.cta';

function templateOffered(account) {
  if (!account || account.superadmin !== true) return false;
  if (account.viewAs === true || account.readOnly === true) return false;
  return true;
}

function normaliseClientDomain(raw) {
  const parsed = parseHostList(raw == null ? '' : [String(raw)]);
  if (!parsed.ok || parsed.hosts.length !== 1) {
    return { ok: false, error: DOMAIN_ERROR };
  }
  const domain = parsed.hosts[0];
  if (!domain || domain === 'localhost' || domain.endsWith('.localhost')) {
    return { ok: false, error: DOMAIN_ERROR };
  }
  if (/^\d+(\.\d+){3}$/.test(domain)) return { ok: false, error: DOMAIN_ERROR };
  if (domain.split('.').length < 2) return { ok: false, error: DOMAIN_ERROR };
  return { ok: true, domain };
}

function normaliseGoalPreset(raw) {
  const value = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (value === 'leadgen') return { ok: true, preset: 'lead-gen' };
  if (GOAL_PRESETS.includes(value)) return { ok: true, preset: value };
  return { ok: false, error: PRESET_ERROR };
}

function experimentName(domain) {
  return `Tramml AI Arrival Catch (50/50) – ${domain}`;
}

function templateGoals(preset) {
  if (preset === 'ecommerce') {
    return [
      { name: 'Purchase', type: 'custom', event: 'purchase', primary: true },
      { name: 'Add to bag', type: 'custom', event: 'add_to_cart' },
      { name: 'Begin checkout', type: 'custom', event: 'begin_checkout' },
    ];
  }
  if (preset === 'lead-gen') {
    return [
      { name: 'Lead / Enquiry', type: 'custom', event: 'generate_lead', primary: true },
      { name: 'CTA click', type: 'click', selector: CTA_SELECTOR },
    ];
  }
  return [];
}

function variantByName(variants, name) {
  const wanted = String(name || '').trim().toLowerCase();
  return (variants || []).find((variant) => String(variant && variant.name || '').trim().toLowerCase() === wanted) || null;
}

function isTrammlArrivalCatch(experiment) {
  if (!experiment || experiment.activation_type !== 'manual') return false;
  const variants = experiment.variants || [];
  return !!(variantByName(variants, 'Control') && variantByName(variants, 'Arrival'));
}

function pivitlabConfig(experiment) {
  const variants = (experiment && experiment.variants) || [];
  const control = variantByName(variants, 'Control');
  const arrival = variantByName(variants, 'Arrival');
  const variantMap = {};
  if (control && control.id) variantMap[control.id] = 'control';
  if (arrival && arrival.id) variantMap[arrival.id] = 'arrival';
  return {
    pivitlab: {
      experiment_id: experiment && experiment.id ? String(experiment.id) : '',
      variant_map: variantMap,
    },
  };
}

function pivitlabConfigText(experiment) {
  return JSON.stringify(pivitlabConfig(experiment), null, 2);
}

function activationCall(experimentId) {
  const id = String(experimentId || '').trim();
  return `window.pivit.push(['activate', '${id}'])`;
}

async function noteDomainWarning(client, accountId, placed) {
  if (!placed || !placed.warningHost || !placed.siteId) return null;
  await markDomainConflict(client, accountId, placed.warningHost, placed.siteId);
  return DOMAIN_IN_USE_WARNING;
}

async function createFromTemplate(account, body) {
  if (!templateOffered(account)) {
    return { ok: false, status: 404, error: 'not found' };
  }
  const domain = normaliseClientDomain(body && (body.domain || body.client_domain));
  if (!domain.ok) return { ok: false, status: 400, error: domain.error };
  const preset = normaliseGoalPreset(body && (body.goal_preset || body.preset));
  if (!preset.ok) return { ok: false, status: 400, error: preset.error };

  const goals = templateGoals(preset.preset);
  const goalProblem = validateGoals(goals);
  if (goalProblem) return { ok: false, status: 400, error: goalProblem };

  const name = experimentName(domain.domain);
  const pageMatch = resolvePageMatch(domain.domain, 'contains');
  if (!pageMatch.ok) return { ok: false, status: 400, error: pageMatch.error };

  const hosts = [domain.domain];
  const createdFlags = parseCreateIntegrationFlags(body || {});
  if (!createdFlags.ok) return { ok: false, status: createdFlags.status, error: createdFlags.error };

  const accountId = account.id;
  const requestedSiteId = body && body.site_id ? String(body.site_id) : '';
  let client;
  try {
    client = await db.pool.connect();
    await client.query('BEGIN');
    const placed = await resolveExperimentSite(
      client.query.bind(client),
      accountId,
      null,
      hosts,
      requestedSiteId
    );
    const domainWarning = await noteDomainWarning(client, accountId, placed);

    const { rows: expRows } = await client.query(
      `INSERT INTO experiments (name, url_match, url_match_type, element_selector, client_id, allowed_hosts, goals, goals_scope, goals_migrated, account_id, site_id, needs_site, test_type, plan, activation_type, activation_value, ga4_enabled, datalayer_events)
       VALUES ($1, $2, $3, NULL, NULL, $4::text[], '[]'::jsonb, 'shared', true, $5, $6, $7, 'live', NULL, 'manual', NULL, $8, $9) RETURNING *`,
      [
        name,
        domain.domain,
        pageMatch.type,
        hosts,
        accountId,
        placed.siteId,
        placed.needsSite,
        createdFlags.ga4_enabled,
        createdFlags.datalayer_events,
      ]
    );
    const experiment = expRows[0];
    if (await markFreeTest(client, accountId, experiment.id, 'live')) {
      experiment.billing_plan = 'free';
      experiment.quoted_price_pence = 0;
      experiment.billing_status = 'none';
    }

    const { rows: controlRows } = await client.query(
      `INSERT INTO variants (experiment_id, name, traffic_split, changes, goals)
       VALUES ($1, 'Control', 50, '[]', '[]') RETURNING *`,
      [experiment.id]
    );
    const { rows: arrivalRows } = await client.query(
      `INSERT INTO variants (experiment_id, name, traffic_split, changes, goals)
       VALUES ($1, 'Arrival', 50, '[]', '[]') RETURNING *`,
      [experiment.id]
    );

    const savedGoals = await persistGoals(client.query.bind(client), {
      experimentId: experiment.id,
      goals,
      unify: true,
      accountId,
    });

    const planned = await savePlan(
      experiment.id,
      {
        baseline_rate: DEFAULT_BASELINE,
        baseline_source: 'default',
        effect_choice: 'small',
        min_runtime_days: 14,
        variant_count: 2,
        weights: [50, 50],
        source: 'owner',
      },
      client.query.bind(client),
      accountId
    );
    if (!planned.ok) {
      await client.query('ROLLBACK');
      return { ok: false, status: planned.status || 400, error: planned.error };
    }

    await client.query('COMMIT');

    const variants = [
      Object.assign({}, controlRows[0], { goals: savedGoals.goals }),
      Object.assign({}, arrivalRows[0], { goals: savedGoals.goals }),
    ];
    const created = Object.assign({}, experiment, {
      goals: savedGoals.goals,
      goals_scope: savedGoals.goals_scope,
      plan: planned.plan,
      activation_type: 'manual',
      activation_value: null,
      variants,
      control_variant: variants[0],
      arrival_variant: variants[1],
      goal_preset: preset.preset,
      pivitlab: pivitlabConfig({ id: experiment.id, variants }).pivitlab,
    });
    if (domainWarning) created.domain_warning = domainWarning;
    return { ok: true, experiment: created };
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch((rollbackErr) => console.error('Rollback failed:', rollbackErr));
    const status = routeStatus(err) || err.status;
    if (status) return { ok: false, status, error: err.message };
    if (err && err.code === '23503') return { ok: false, status: 400, error: 'no viewer found with that id' };
    console.error(err);
    return { ok: false, status: 500, error: 'internal error', detail: err.message };
  } finally {
    if (client) client.release();
  }
}

module.exports = {
  TEMPLATE_ID,
  GOAL_PRESETS,
  DOMAIN_ERROR,
  PRESET_ERROR,
  CTA_SELECTOR,
  templateOffered,
  normaliseClientDomain,
  normaliseGoalPreset,
  experimentName,
  templateGoals,
  isTrammlArrivalCatch,
  pivitlabConfig,
  pivitlabConfigText,
  activationCall,
  createFromTemplate,
};
