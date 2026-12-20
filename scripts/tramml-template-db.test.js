// Superadmin-only Tramml template against local Postgres.
// Skips (exit 0) when Postgres is not reachable. Never reads DATABASE_URL.
const assert = require('assert');
const http = require('http');
const express = require('express');
const pg = require('./test-postgres');

function request(server, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : JSON.stringify(body);
    const { port } = server.address();
    const req = http.request({
      port,
      method,
      path: urlPath,
      headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {},
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        if (text && res.headers['content-type'] && res.headers['content-type'].includes('json')) json = JSON.parse(text);
        resolve({ status: res.statusCode, json });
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
    req.session = session || {};
    next();
  });
  app.use('/api/experiments', require('../src/routes/experiments'));
  return app;
}

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve(server));
  });
}

function goalSummary(goals) {
  return (goals || []).map((goal) => ({
    name: goal.name,
    type: goal.type,
    event: goal.event || null,
    selector: goal.selector || null,
    primary: goal.primary === true,
  }));
}

async function main() {
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('tramml template db tests skipped: postgres not reachable');
    return;
  }

  const dbName = 'pivit_tramml_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  process.env.HOST_SCOPING = 'transition';
  delete process.env.PIVIT_TENANCY_FAULT;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  let superServer;
  let ownerServer;
  let anonServer;
  try {
    await migrate();
    const legacy = await db.query(`SELECT id FROM accounts WHERE legacy IS TRUE LIMIT 1`);
    const accountId = legacy.rows[0].id;
    const superUser = await db.query(`SELECT id FROM users WHERE is_superadmin IS TRUE LIMIT 1`);
    const superId = superUser.rows[0].id;

    const ownerUser = await db.query(
      `INSERT INTO users (email, verified_at, is_superadmin) VALUES ('owner-tramml@example.com', now(), false) RETURNING id`
    );
    const ownerAccount = await db.query(
      `INSERT INTO accounts (name, legacy) VALUES ('North shop', false) RETURNING id`
    );
    await db.query(
      `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [ownerAccount.rows[0].id, ownerUser.rows[0].id]
    );

    superServer = await listen(appFor({
      role: 'owner',
      userId: superId,
      accountId,
      superadmin: true,
    }));
    ownerServer = await listen(appFor({
      role: 'owner',
      userId: ownerUser.rows[0].id,
      accountId: ownerAccount.rows[0].id,
    }));
    anonServer = await listen(appFor({}));

    const anon = await request(anonServer, 'POST', '/api/experiments/from-template', {
      domain: 'cantsaythat.co.uk',
      goal_preset: 'ecommerce',
    });
    assert.strictEqual(anon.status, 401);

    const denied = await request(ownerServer, 'POST', '/api/experiments/from-template', {
      domain: 'cantsaythat.co.uk',
      goal_preset: 'ecommerce',
    });
    assert.strictEqual(denied.status, 404);
    assert.strictEqual(denied.json.error, 'not found');

    const ownerCreate = await request(ownerServer, 'POST', '/api/experiments', {
      name: 'Regular test',
      url_match: '/pricing',
      allowed_hosts: ['north.example'],
    });
    assert.strictEqual(ownerCreate.status, 201);
    assert.strictEqual(ownerCreate.json.activation_type, 'page_load');
    assert.strictEqual(ownerCreate.json.control_variant.name, 'Control');

    const badDomain = await request(superServer, 'POST', '/api/experiments/from-template', {
      domain: 'not a domain',
      goal_preset: 'ecommerce',
    });
    assert.strictEqual(badDomain.status, 400);

    const badPreset = await request(superServer, 'POST', '/api/experiments/from-template', {
      domain: 'cantsaythat.co.uk',
      goal_preset: 'other',
    });
    assert.strictEqual(badPreset.status, 400);

    const ecommerce = await request(superServer, 'POST', '/api/experiments/from-template', {
      domain: 'https://www.cantsaythat.co.uk/',
      goal_preset: 'ecommerce',
    });
    assert.strictEqual(ecommerce.status, 201);
    assert.strictEqual(ecommerce.json.name, 'Tramml AI Arrival Catch (50/50) – cantsaythat.co.uk');
    assert.strictEqual(ecommerce.json.status, 'draft');
    assert.strictEqual(ecommerce.json.url_match, 'cantsaythat.co.uk');
    assert.strictEqual(ecommerce.json.url_match_type, 'contains');
    assert.deepStrictEqual(ecommerce.json.allowed_hosts, ['cantsaythat.co.uk']);
    assert.strictEqual(ecommerce.json.activation_type, 'manual');
    assert.strictEqual(ecommerce.json.plan.effect_choice, 'small');
    assert.strictEqual(ecommerce.json.plan.min_runtime_days, 14);
    assert.strictEqual(ecommerce.json.plan.relative_effect, 0.05);
    assert.strictEqual(ecommerce.json.variants.length, 2);
    const control = ecommerce.json.variants.find((row) => row.name === 'Control');
    const arrival = ecommerce.json.variants.find((row) => row.name === 'Arrival');
    assert.ok(control);
    assert.ok(arrival);
    assert.strictEqual(control.traffic_split, 50);
    assert.strictEqual(arrival.traffic_split, 50);
    assert.deepStrictEqual(control.changes, []);
    assert.deepStrictEqual(arrival.changes, []);
    assert.deepStrictEqual(goalSummary(ecommerce.json.goals), [
      { name: 'Purchase', type: 'custom', event: 'purchase', selector: null, primary: true },
      { name: 'Add to bag', type: 'custom', event: 'add_to_cart', selector: null, primary: false },
      { name: 'Begin checkout', type: 'custom', event: 'begin_checkout', selector: null, primary: false },
    ]);
    assert.strictEqual(ecommerce.json.pivitlab.experiment_id, ecommerce.json.id);
    assert.strictEqual(ecommerce.json.pivitlab.variant_map[control.id], 'control');
    assert.strictEqual(ecommerce.json.pivitlab.variant_map[arrival.id], 'arrival');

    const stored = await request(superServer, 'GET', `/api/experiments/${ecommerce.json.id}`);
    assert.strictEqual(stored.status, 200);
    assert.strictEqual(stored.json.activation_type, 'manual');
    assert.strictEqual(stored.json.plan.effect_choice, 'small');
    assert.strictEqual(stored.json.plan.min_runtime_days, 14);
    assert.strictEqual(stored.json.variants.length, 2);

    const lead = await request(superServer, 'POST', '/api/experiments/from-template', {
      domain: 'leads.example.co.uk',
      goal_preset: 'lead-gen',
    });
    assert.strictEqual(lead.status, 201);
    assert.strictEqual(lead.json.name, 'Tramml AI Arrival Catch (50/50) – leads.example.co.uk');
    assert.deepStrictEqual(goalSummary(lead.json.goals), [
      { name: 'Lead / Enquiry', type: 'custom', event: 'generate_lead', selector: null, primary: true },
      { name: 'CTA click', type: 'click', event: null, selector: '.cta', primary: false },
    ]);
    assert.strictEqual(lead.json.activation_type, 'manual');
    assert.strictEqual(lead.json.plan.effect_choice, 'small');
    assert.strictEqual(lead.json.plan.min_runtime_days, 14);

    const ownerSeesLead = await request(ownerServer, 'GET', `/api/experiments/${lead.json.id}`);
    assert.strictEqual(ownerSeesLead.status, 404);

    console.log('tramml template db tests passed');
  } finally {
    if (anonServer) anonServer.close();
    if (ownerServer) ownerServer.close();
    if (superServer) superServer.close();
    await db.pool.end();
    await pg.dropDatabase(dbName);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
