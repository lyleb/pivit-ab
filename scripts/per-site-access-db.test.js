// Two sites in one agency. A collaborator only sees the sites they are
// granted. Owner, Member and the public site key stay as they are.
// British English, and pivitlab stays lowercase.
const assert = require('assert');
const http = require('http');
const express = require('express');
const pg = require('./test-postgres');

const PAGE_A = 'https://a.example/';
const PAGE_B = 'https://b.example/pricing';

function request(server, method, urlPath, body, headers) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : JSON.stringify(body);
    const { port } = server.address();
    const req = http.request({
      port,
      method,
      path: urlPath,
      headers: Object.assign(
        { 'user-agent': 'Mozilla/5.0 (compatible; pivitlab-check)' },
        payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {},
        headers || {}
      ),
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        if (text && res.headers['content-type'] && res.headers['content-type'].includes('json')) {
          json = JSON.parse(text);
        }
        resolve({ status: res.statusCode, text, json, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function appFor(session) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = session;
    next();
  });
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/invites', require('../src/routes/invites'));
  app.use('/api/access-requests', require('../src/routes/access-requests').adminRouter);
  app.use('/api/audit', require('../src/routes/audit'));
  app.use('/api/account/members', require('../src/routes/members'));
  app.use('/api/agencies', require('../src/routes/agencies'));
  app.use('/api/setup', require('../src/routes/setup').setupRouter);
  app.use('/api/sites', require('../src/routes/setup').sitesRouter);
  app.use('/api/admin', require('../src/routes/people'));
  app.use('/api/admin', require('../src/routes/ga4-admin'));
  app.use('/api/experiments', require('../src/routes/conclusion').ownerRouter);
  app.use('/api/experiments', require('../src/routes/experiments'));
  app.use('/api/event', require('../src/routes/events'));
  app.use('/api/signals', require('../src/routes/signals'));
  app.use('/api/results', require('../src/routes/results'));
  app.use('/api/goals', require('../src/routes/goals').router);
  app.use('/api/clients', require('../src/routes/clients'));
  app.use('/api/review-requests', require('../src/routes/review-requests'));
  app.use('/api/host-hits', require('../src/routes/host-hits'));
  app.use('/api/selector-check', require('../src/routes/selector-check'));
  return app;
}

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve(server));
  });
}

function idsOf(list, key) {
  return (list || []).map((row) => row[key || 'id']);
}

async function main() {
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('per-site access tests skipped: postgres not reachable');
    return;
  }
  const dbName = 'pivit_site_routes_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  process.env.HOST_SCOPING = 'transition';
  process.env.SESSION_SECRET = 'per-site-access-session-secret-32';
  delete process.env.PIVIT_TENANCY_FAULT;
  delete process.env.ADMIN_API_KEY;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const { VIEW_ONLY_MESSAGE } = require('../src/membership-access');
  const { OWNER_ONLY_MESSAGE } = require('../src/site-access');
  const { newSiteKey } = require('../src/db/tenancy');
  const { inspectEditToken } = require('../src/edit-token');
  const { clearLegacyCache } = require('../src/tenant');
  const { clearSessionSecretCache } = require('../src/session-secret');
  clearSessionSecretCache();

  const servers = [];
  try {
    await migrate();
    clearLegacyCache();

    const account = await db.query(
      `INSERT INTO accounts (name, legacy) VALUES ('Northwind', false) RETURNING id`
    );
    const accountId = account.rows[0].id;

    async function addUser(email) {
      const { rows } = await db.query(
        `INSERT INTO users (email, verified_at) VALUES ($1, now()) RETURNING id`,
        [email]
      );
      return rows[0].id;
    }
    async function addMembership(userId, role) {
      await db.query(
        `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, $3)`,
        [accountId, userId, role]
      );
    }
    async function addSite(host) {
      const key = newSiteKey();
      const { rows } = await db.query(
        `INSERT INTO sites (account_id, name, domains, public_key, verified_at)
         VALUES ($1, $2, $3::text[], $4, now()) RETURNING id`,
        [accountId, host, [host], key]
      );
      return { id: rows[0].id, key, host };
    }
    async function addGrant(siteId, userId, role) {
      await db.query(
        `INSERT INTO site_grants (account_id, site_id, user_id, role)
         VALUES ($1, $2, $3, $4)`,
        [accountId, siteId, userId, role]
      );
    }

    const ownerId = await addUser('owner@northwind.test');
    const memberId = await addUser('member@northwind.test');
    const editorId = await addUser('editor@northwind.test');
    const viewerId = await addUser('viewer@northwind.test');
    const emptyId = await addUser('empty@northwind.test');
    await addMembership(ownerId, 'owner');
    await addMembership(memberId, 'member');
    await addMembership(editorId, 'collaborator');
    await addMembership(viewerId, 'collaborator');
    await addMembership(emptyId, 'collaborator');

    const siteA = await addSite('a.example');
    const siteB = await addSite('b.example');
    await addGrant(siteA.id, editorId, 'editor');
    await addGrant(siteA.id, viewerId, 'viewer');

    const loose = await db.query(
      `INSERT INTO experiments
         (name, url_match, status, account_id, site_id, needs_site, goals, goals_scope, goals_migrated)
       VALUES ('No site yet', '/loose', 'draft', $1, NULL, true, '[]'::jsonb, 'shared', true)
       RETURNING id`,
      [accountId]
    );
    const looseId = loose.rows[0].id;

    const onB = await db.query(
      `INSERT INTO experiments
         (name, url_match, status, allowed_hosts, account_id, site_id, goals, goals_scope, goals_migrated)
       VALUES ('Site B pricing', '/pricing', 'running', $2::text[], $1, $3, '[]'::jsonb, 'shared', true)
       RETURNING id`,
      [accountId, [siteB.host], siteB.id]
    );
    const experimentB = onB.rows[0].id;
    await db.query(
      `INSERT INTO variants (experiment_id, name, traffic_split, changes)
       VALUES ($1, 'Control', 100, '[]'::jsonb)`,
      [experimentB]
    );
    await db.query(
      `INSERT INTO host_hits (day, host, referrer_origin, hit_count, account_id)
       VALUES (CURRENT_DATE, 'pivitlab.com', 'https://a.example', 4, $1),
               (CURRENT_DATE, 'pivitlab.com', 'https://b.example', 9, $1)`,
      [accountId]
    );

    function session(userId) {
      return { role: 'owner', userId, accountId, customer: true };
    }
    const ownerServer = await listen(appFor(session(ownerId)));
    const memberServer = await listen(appFor(session(memberId)));
    const editorServer = await listen(appFor(session(editorId)));
    const viewerServer = await listen(appFor(session(viewerId)));
    const emptyServer = await listen(appFor(session(emptyId)));
    const publicServer = await listen(appFor({}));
    servers.push(ownerServer, memberServer, editorServer, viewerServer, emptyServer, publicServer);

    const ownerSites = await request(ownerServer, 'GET', '/api/sites');
    assert.strictEqual(ownerSites.status, 200, ownerSites.text);
    assert.deepStrictEqual(idsOf(ownerSites.json.sites).sort(), [siteA.id, siteB.id].sort());
    const ownerList = await request(ownerServer, 'GET', '/api/experiments/all');
    assert.strictEqual(ownerList.status, 200, ownerList.text);
    assert.ok(idsOf(ownerList.json.experiments).includes(experimentB));
    assert.ok(idsOf(ownerList.json.experiments).includes(looseId));
    const ownerLoose = await request(ownerServer, 'GET', `/api/experiments/${looseId}`);
    assert.strictEqual(ownerLoose.status, 200, ownerLoose.text);

    const memberSites = await request(memberServer, 'GET', '/api/sites');
    assert.strictEqual(memberSites.status, 200, memberSites.text);
    assert.deepStrictEqual(idsOf(memberSites.json.sites).sort(), [siteA.id, siteB.id].sort());
    const memberList = await request(memberServer, 'GET', '/api/experiments/all');
    assert.ok(idsOf(memberList.json.experiments).includes(experimentB));
    assert.ok(idsOf(memberList.json.experiments).includes(looseId));
    const memberWrite = await request(memberServer, 'PATCH', `/api/experiments/${experimentB}/details`, {
      name: 'Member rename',
      url_match: '/pricing',
    });
    assert.strictEqual(memberWrite.status, 403, memberWrite.text);
    assert.strictEqual(memberWrite.json.error, VIEW_ONLY_MESSAGE);
    const memberAgencies = await request(memberServer, 'GET', '/api/agencies');
    assert.strictEqual(memberAgencies.status, 403, memberAgencies.text);

    const editorSites = await request(editorServer, 'GET', '/api/sites');
    assert.strictEqual(editorSites.status, 200, editorSites.text);
    assert.deepStrictEqual(idsOf(editorSites.json.sites), [siteA.id]);
    const editorSetup = await request(editorServer, 'GET', '/api/setup');
    assert.strictEqual(editorSetup.status, 200, editorSetup.text);
    assert.deepStrictEqual(idsOf(editorSetup.json.sites), [siteA.id]);
    assert.ok(!editorSetup.text.includes(siteB.key));
    assert.ok(!editorSetup.text.includes('b.example'));

    const created = await request(editorServer, 'POST', '/api/experiments', {
      name: 'Editor draft',
      url_match: PAGE_A,
      url_match_type: 'exact',
      allowed_hosts: ['a.example'],
      site_id: siteA.id,
    });
    assert.strictEqual(created.status, 201, created.text);
    assert.strictEqual(created.json.site_id, siteA.id);
    assert.strictEqual(created.json.ga4_enabled, true);
    assert.strictEqual(created.json.datalayer_events, true);
    const experimentA = created.json.id;
    const variantA = created.json.control_variant.id;

    const missingSite = await request(editorServer, 'POST', '/api/experiments', {
      name: 'Should not exist',
      url_match: PAGE_A,
      allowed_hosts: ['a.example'],
    });
    assert.strictEqual(missingSite.status, 404, missingSite.text);
    const onOther = await request(editorServer, 'POST', '/api/experiments', {
      name: 'Should not exist either',
      url_match: PAGE_B,
      allowed_hosts: ['b.example'],
      site_id: siteB.id,
    });
    assert.strictEqual(onOther.status, 404, onOther.text);
    const stray = await db.query(`SELECT COUNT(*)::int AS n FROM experiments WHERE name LIKE 'Should not exist%'`);
    assert.strictEqual(stray.rows[0].n, 0);

    const patched = await request(editorServer, 'PATCH', `/api/experiments/${experimentA}/details`, {
      name: 'Editor renamed',
      url_match: PAGE_A,
    });
    assert.strictEqual(patched.status, 200, patched.text);
    assert.strictEqual(patched.json.name, 'Editor renamed');

    const started = await request(editorServer, 'PATCH', `/api/experiments/${experimentA}/status`, { status: 'running' });
    assert.strictEqual(started.status, 200, started.text);
    assert.strictEqual(started.json.status, 'running');
    const paused = await request(editorServer, 'PATCH', `/api/experiments/${experimentA}/status`, { status: 'paused' });
    assert.strictEqual(paused.status, 200, paused.text);
    assert.strictEqual(paused.json.status, 'paused');

    const results = await request(editorServer, 'GET', `/api/results/${experimentA}`);
    assert.strictEqual(results.status, 200, results.text);
    const signals = await request(editorServer, 'GET', `/api/sites/${siteA.id}/signals`);
    assert.strictEqual(signals.status, 200, signals.text);
    const signalsOff = await request(editorServer, 'PATCH', `/api/sites/${siteA.id}/signals`, { enabled: true });
    assert.strictEqual(signalsOff.status, 403, signalsOff.text);
    assert.strictEqual(signalsOff.json.error, OWNER_ONLY_MESSAGE);

    const hiddenB = await request(editorServer, 'GET', `/api/experiments/${experimentB}`);
    assert.strictEqual(hiddenB.status, 404, hiddenB.text);
    const hiddenSignals = await request(editorServer, 'GET', `/api/sites/${siteB.id}/signals`);
    assert.strictEqual(hiddenSignals.status, 404, hiddenSignals.text);
    const hiddenResults = await request(editorServer, 'GET', `/api/results/${experimentB}`);
    assert.strictEqual(hiddenResults.status, 404, hiddenResults.text);
    const editorList = await request(editorServer, 'GET', '/api/experiments/all');
    assert.strictEqual(editorList.status, 200, editorList.text);
    assert.deepStrictEqual(idsOf(editorList.json.experiments), [experimentA]);

    const concluded = await request(editorServer, 'POST', `/api/experiments/${experimentA}/conclusion`, {});
    assert.strictEqual(concluded.status, 403, concluded.text);
    assert.strictEqual(concluded.json.error, OWNER_ONLY_MESSAGE);
    const archived = await request(editorServer, 'PATCH', `/api/experiments/${experimentA}/status`, {
      status: 'archived',
      archive: true,
    });
    assert.strictEqual(archived.status, 403, archived.text);
    assert.strictEqual(archived.json.error, OWNER_ONLY_MESSAGE);
    const removed = await request(editorServer, 'DELETE', `/api/experiments/${experimentA}`);
    assert.strictEqual(removed.status, 403, removed.text);
    assert.strictEqual(removed.json.error, OWNER_ONLY_MESSAGE);
    const cleared = await request(editorServer, 'POST', `/api/experiments/${experimentA}/test-traffic/clear`, { confirm: true });
    assert.strictEqual(cleared.status, 403, cleared.text);
    assert.strictEqual(cleared.json.error, OWNER_ONLY_MESSAGE);
    const createdSite = await request(editorServer, 'POST', '/api/sites', { website: 'c.example' });
    assert.strictEqual(createdSite.status, 404, createdSite.text);
    const quiet = await request(editorServer, 'POST', '/api/experiments', {
      name: 'Editor quiet',
      url_match: PAGE_A,
      url_match_type: 'exact',
      allowed_hosts: ['a.example'],
      site_id: siteA.id,
      ga4_enabled: false,
      datalayer_events: false,
    });
    assert.strictEqual(quiet.status, 201, quiet.text);
    assert.strictEqual(quiet.json.ga4_enabled, false);
    assert.strictEqual(quiet.json.datalayer_events, false);
    const forcedGa4 = await request(editorServer, 'POST', '/api/experiments', {
      name: 'Editor forced ga4',
      url_match: PAGE_A,
      url_match_type: 'exact',
      allowed_hosts: ['a.example'],
      site_id: siteA.id,
      ga4_enabled: true,
      datalayer_events: false,
    });
    assert.strictEqual(forcedGa4.status, 403, forcedGa4.text);
    assert.strictEqual(forcedGa4.json.error, OWNER_ONLY_MESSAGE);
    const forcedLayer = await request(editorServer, 'POST', '/api/experiments', {
      name: 'Editor forced layer',
      url_match: PAGE_A,
      url_match_type: 'exact',
      allowed_hosts: ['a.example'],
      site_id: siteA.id,
      datalayer_events: true,
    });
    assert.strictEqual(forcedLayer.status, 403, forcedLayer.text);
    assert.strictEqual(forcedLayer.json.error, OWNER_ONLY_MESSAGE);
    const badFlag = await request(editorServer, 'POST', '/api/experiments', {
      name: 'Editor bad flag',
      url_match: PAGE_A,
      url_match_type: 'exact',
      allowed_hosts: ['a.example'],
      site_id: siteA.id,
      ga4_enabled: 'yes',
    });
    assert.strictEqual(badFlag.status, 400, badFlag.text);
    const notForced = await db.query(
      `SELECT COUNT(*)::int AS n FROM experiments WHERE name LIKE 'Editor forced%' OR name = 'Editor bad flag'`
    );
    assert.strictEqual(notForced.rows[0].n, 0);

    const ownerQuiet = await request(ownerServer, 'POST', '/api/experiments', {
      name: 'Owner quiet',
      url_match: PAGE_A,
      url_match_type: 'exact',
      allowed_hosts: ['a.example'],
      site_id: siteA.id,
      ga4_enabled: false,
      datalayer_events: false,
    });
    assert.strictEqual(ownerQuiet.status, 201, ownerQuiet.text);
    assert.strictEqual(ownerQuiet.json.ga4_enabled, false);
    assert.strictEqual(ownerQuiet.json.datalayer_events, false);
    const ownerOn = await request(ownerServer, 'POST', '/api/experiments', {
      name: 'Owner on',
      url_match: PAGE_A,
      url_match_type: 'exact',
      allowed_hosts: ['a.example'],
      site_id: siteA.id,
      ga4_enabled: true,
      datalayer_events: true,
    });
    assert.strictEqual(ownerOn.status, 201, ownerOn.text);
    assert.strictEqual(ownerOn.json.ga4_enabled, true);
    assert.strictEqual(ownerOn.json.datalayer_events, true);
    const ownerDefault = await request(ownerServer, 'POST', '/api/experiments', {
      name: 'Owner default',
      url_match: PAGE_A,
      url_match_type: 'exact',
      allowed_hosts: ['a.example'],
      site_id: siteA.id,
    });
    assert.strictEqual(ownerDefault.status, 201, ownerDefault.text);
    assert.strictEqual(ownerDefault.json.ga4_enabled, true);
    assert.strictEqual(ownerDefault.json.datalayer_events, true);

    const integrations = await request(editorServer, 'PATCH', `/api/experiments/${experimentA}/integrations`, {
      ga4_enabled: false,
      datalayer_events: false,
    });
    assert.strictEqual(integrations.status, 200, integrations.text);
    assert.strictEqual(integrations.json.ga4_enabled, false);
    assert.strictEqual(integrations.json.datalayer_events, false);
    const editorAudit = await db.query(
      `SELECT actor_label, detail FROM audit_log
       WHERE action = 'experiment_integrations' AND target_id = $1`,
      [experimentA]
    );
    assert.strictEqual(editorAudit.rows.length, 1);
    assert.strictEqual(editorAudit.rows[0].actor_label, 'editor');
    assert.strictEqual(editorAudit.rows[0].detail.ga4_enabled, false);
    assert.strictEqual(editorAudit.rows[0].detail.datalayer_events, false);
    const turnGa4On = await request(editorServer, 'PATCH', `/api/experiments/${experimentA}/integrations`, { ga4_enabled: true });
    assert.strictEqual(turnGa4On.status, 403, turnGa4On.text);
    assert.strictEqual(turnGa4On.json.error, OWNER_ONLY_MESSAGE);
    const turnLayerOn = await request(editorServer, 'PATCH', `/api/experiments/${experimentA}/integrations`, {
      ga4_enabled: false,
      datalayer_events: true,
    });
    assert.strictEqual(turnLayerOn.status, 403, turnLayerOn.text);
    assert.strictEqual(turnLayerOn.json.error, OWNER_ONLY_MESSAGE);
    const stayedOff = await db.query(
      `SELECT ga4_enabled, datalayer_events FROM experiments WHERE id = $1`,
      [experimentA]
    );
    assert.strictEqual(stayedOff.rows[0].ga4_enabled, false);
    assert.strictEqual(stayedOff.rows[0].datalayer_events, false);
    const viewerIntegrations = await request(viewerServer, 'PATCH', `/api/experiments/${experimentA}/integrations`, {
      ga4_enabled: false,
    });
    assert.strictEqual(viewerIntegrations.status, 403, viewerIntegrations.text);
    assert.strictEqual(viewerIntegrations.json.error, VIEW_ONLY_MESSAGE);
    const ownerIntegrations = await request(ownerServer, 'PATCH', `/api/experiments/${ownerQuiet.json.id}/integrations`, {
      ga4_enabled: true,
    });
    assert.strictEqual(ownerIntegrations.status, 200, ownerIntegrations.text);
    assert.strictEqual(ownerIntegrations.json.ga4_enabled, true);
    assert.strictEqual(ownerIntegrations.json.datalayer_events, false);
    const still = await db.query(`SELECT status FROM experiments WHERE id = $1`, [experimentA]);
    assert.strictEqual(still.rows[0].status, 'paused');

    const editLink = await request(editorServer, 'POST', `/api/experiments/${experimentA}/variants/${variantA}/edit-link`, {
      page_url: PAGE_A,
    });
    assert.strictEqual(editLink.status, 200, editLink.text);
    const minted = new URL(editLink.json.edit_url).searchParams.get('token');
    const claims = inspectEditToken(minted, variantA);
    assert.ok(claims, editLink.json.edit_url);
    assert.strictEqual(String(claims.siteId).toLowerCase(), String(siteA.id).toLowerCase());
    assert.strictEqual(String(claims.accountId).toLowerCase(), String(accountId).toLowerCase());

    const viewerGet = await request(viewerServer, 'GET', `/api/experiments/${experimentA}`);
    assert.strictEqual(viewerGet.status, 200, viewerGet.text);
    assert.strictEqual(viewerGet.json.name, 'Editor renamed');
    const viewerPatch = await request(viewerServer, 'PATCH', `/api/experiments/${experimentA}/details`, {
      name: 'Viewer rename',
      url_match: PAGE_A,
    });
    assert.strictEqual(viewerPatch.status, 403, viewerPatch.text);
    assert.strictEqual(viewerPatch.json.error, VIEW_ONLY_MESSAGE);
    const viewerLink = await request(viewerServer, 'POST', `/api/experiments/${experimentA}/variants/${variantA}/edit-link`, {
      page_url: PAGE_A,
    });
    assert.strictEqual(viewerLink.status, 403, viewerLink.text);
    assert.strictEqual(viewerLink.json.error, VIEW_ONLY_MESSAGE);
    const viewerPreview = await request(viewerServer, 'POST', `/api/experiments/${experimentA}/variants/${variantA}/preview-link`, {
      page_url: PAGE_A,
    });
    assert.strictEqual(viewerPreview.status, 200, viewerPreview.text);
    const viewerStart = await request(viewerServer, 'PATCH', `/api/experiments/${experimentA}/status`, { status: 'running' });
    assert.strictEqual(viewerStart.status, 403, viewerStart.text);
    assert.strictEqual(viewerStart.json.error, VIEW_ONLY_MESSAGE);
    const viewerB = await request(viewerServer, 'GET', `/api/experiments/${experimentB}`);
    assert.strictEqual(viewerB.status, 404, viewerB.text);

    const emptySites = await request(emptyServer, 'GET', '/api/sites');
    assert.strictEqual(emptySites.status, 200, emptySites.text);
    assert.deepStrictEqual(emptySites.json.sites, []);
    const emptyList = await request(emptyServer, 'GET', '/api/experiments/all');
    assert.strictEqual(emptyList.status, 200, emptyList.text);
    assert.deepStrictEqual(emptyList.json.experiments, []);
    const emptyKnown = await request(emptyServer, 'GET', `/api/experiments/${experimentA}`);
    assert.strictEqual(emptyKnown.status, 404, emptyKnown.text);
    const emptyB = await request(emptyServer, 'GET', `/api/experiments/${experimentB}`);
    assert.strictEqual(emptyB.status, 404, emptyB.text);
    assert.strictEqual(emptyKnown.text, emptyB.text);

    const looseHidden = await request(editorServer, 'GET', `/api/experiments/${looseId}`);
    assert.strictEqual(looseHidden.status, 404, looseHidden.text);
    const memberLoose = await request(memberServer, 'GET', `/api/experiments/${looseId}`);
    assert.strictEqual(memberLoose.status, 200, memberLoose.text);

    const hits = await request(editorServer, 'GET', '/api/host-hits');
    assert.strictEqual(hits.status, 200, hits.text);
    assert.ok(hits.json.rows.some((row) => row.referrer_origin === 'https://a.example'));
    assert.ok(!hits.json.rows.some((row) => row.referrer_origin === 'https://b.example'));

    const accountRoutes = [
      ['GET', '/api/account/members'],
      ['GET', '/api/audit'],
      ['GET', '/api/agencies'],
      ['GET', '/api/clients'],
      ['GET', '/api/invites'],
      ['GET', '/api/admin/users'],
      ['GET', '/api/access-requests'],
      ['GET', '/api/review-requests'],
      ['PATCH', `/api/admin/accounts/${accountId}/paid-plan`],
    ];
    for (const [method, path] of accountRoutes) {
      const hidden = await request(editorServer, method, path, method === 'PATCH' ? { paid_plan: true } : null);
      assert.strictEqual(hidden.status, 404, `${method} ${path} -> ${hidden.status} ${hidden.text}`);
    }
    const memberTeam = await request(memberServer, 'GET', '/api/account/members');
    assert.strictEqual(memberTeam.status, 200, memberTeam.text);
    const memberAudit = await request(memberServer, 'GET', '/api/audit');
    assert.strictEqual(memberAudit.status, 200, memberAudit.text);

    const me = await request(editorServer, 'GET', '/api/auth/me');
    assert.strictEqual(me.status, 200, me.text);
    assert.strictEqual(me.json.membership, 'collaborator');
    assert.deepStrictEqual(me.json.site_grants, [{ site_id: siteA.id, role: 'editor' }]);
    const ownerMe = await request(ownerServer, 'GET', '/api/auth/me');
    assert.deepStrictEqual(ownerMe.json.site_grants, []);

    const served = await request(
      publicServer,
      'GET',
      `/api/experiments?url=${encodeURIComponent(PAGE_B)}&site=${encodeURIComponent(siteB.key)}`,
      null,
      { origin: 'https://b.example' }
    );
    assert.strictEqual(served.status, 200, served.text);
    assert.ok(served.json.experiments.some((row) => row.id === experimentB));
    assert.ok(!served.json.experiments.some((row) => row.id === experimentA));

    console.log('per-site access db tests passed');
  } finally {
    for (const server of servers) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (db.pool) await db.pool.end();
    await pg.dropDatabase(dbName);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
