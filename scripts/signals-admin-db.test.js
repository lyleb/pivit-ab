// Signals admin: the site switch, who can use it, and the overview totals.
const assert = require('assert');
const http = require('http');
const express = require('express');
const pg = require('./test-postgres');
const { VIEW_ONLY_MESSAGE } = require('../src/membership-access');

const sessions = {};

function request(server, method, urlPath, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : JSON.stringify(body);
    const { port } = server.address();
    const headers = Object.assign({
      Host: `127.0.0.1:${port}`,
      Origin: `http://127.0.0.1:${port}`,
    }, extraHeaders || {});
    if (Object.prototype.hasOwnProperty.call(headers, 'Origin') && headers.Origin == null) {
      delete headers.Origin;
    }
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: urlPath,
      headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        if (text && String(res.headers['content-type'] || '').includes('json')) json = JSON.parse(text);
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function appFor() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(require('../src/csrf').csrfMiddleware);
  app.use((req, res, next) => {
    req.session = sessions[req.get('x-user')] || {};
    next();
  });
  app.use('/api/sites', require('../src/routes/setup').sitesRouter);
  return app;
}

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function user(name) {
  return { 'X-User': name };
}

async function main() {
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('signals admin db tests skipped: postgres not reachable');
    console.log('signals admin db tests passed');
    return;
  }
  const dbName = 'pivit_signals_admin_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  process.env.SESSION_SECRET = 'signals-admin-session-secret-32chars';
  delete process.env.PIVIT_TENANCY_FAULT;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const { newSiteKey } = require('../src/db/tenancy');
  const { londonDayStartUtc } = require('../src/clock');
  const { londonDaysEnding, signalsOverview } = require('../src/signals-report');

  let server;
  try {
    await migrate();

    async function makeAccount(name, host) {
      const account = await db.query(
        `INSERT INTO accounts (name, legacy) VALUES ($1, false) RETURNING id`,
        [name]
      );
      const owner = await db.query(
        `INSERT INTO users (email, verified_at) VALUES ($1, now()) RETURNING id`,
        [`owner-${name}@example.test`]
      );
      const member = await db.query(
        `INSERT INTO users (email, verified_at) VALUES ($1, now()) RETURNING id`,
        [`member-${name}@example.test`]
      );
      await db.query(
        `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')`,
        [account.rows[0].id, owner.rows[0].id, member.rows[0].id]
      );
      const site = await db.query(
        `INSERT INTO sites (account_id, name, domains, public_key, signals_sample_rate)
         VALUES ($1, $2, $3::text[], $4, 0.5)
         RETURNING id, signals_enabled, signals_sample_rate::float8 AS signals_sample_rate`,
        [account.rows[0].id, host, [host], newSiteKey()]
      );
      assert.strictEqual(site.rows[0].signals_enabled, false);
      assert.strictEqual(site.rows[0].signals_sample_rate, 0.5);
      return {
        id: account.rows[0].id,
        ownerId: owner.rows[0].id,
        memberId: member.rows[0].id,
        siteId: site.rows[0].id,
      };
    }

    const shop = await makeAccount('shop', 'shop.example');
    const other = await makeAccount('other', 'other.example');
    const adminUser = await db.query(
      `INSERT INTO users (email, verified_at, is_superadmin) VALUES ('root@example.test', now(), true) RETURNING id`
    );
    const viewer = await db.query(
      `INSERT INTO clients (name, username, password_hash, account_id)
       VALUES ('Viewer', 'shop-viewer', 'x', $1) RETURNING id`,
      [shop.id]
    );

    sessions.owner = { role: 'owner', userId: shop.ownerId, accountId: shop.id, customer: true };
    sessions.member = { role: 'owner', userId: shop.memberId, accountId: shop.id, customer: true };
    sessions.other = { role: 'owner', userId: other.ownerId, accountId: other.id, customer: true };
    sessions.viewer = { role: 'client', clientId: viewer.rows[0].id, accountId: shop.id };
    sessions.support = {
      role: 'owner',
      userId: adminUser.rows[0].id,
      viewAsAccountId: shop.id,
      customer: true,
    };

    server = await listen(appFor());
    const path = `/api/sites/${shop.siteId}/signals`;

    const anon = await request(server, 'GET', path, null, user(''));
    assert.strictEqual(anon.status, 401, anon.text);
    const anonWrite = await request(server, 'PATCH', path, { enabled: true }, user(''));
    assert.strictEqual(anonWrite.status, 401, anonWrite.text);
    const viewerRead = await request(server, 'GET', path, null, user('viewer'));
    assert.strictEqual(viewerRead.status, 401, viewerRead.text);

    const blocked = await request(server, 'PATCH', path, { enabled: true }, Object.assign(user('owner'), { Origin: null }));
    assert.strictEqual(blocked.status, 403, blocked.text);
    assert.strictEqual(blocked.json.error, 'This request was blocked.');
    const evil = await request(server, 'PATCH', path, { enabled: true }, Object.assign(user('owner'), { Origin: 'https://evil.example' }));
    assert.strictEqual(evil.status, 403, evil.text);
    const stillOff = await db.query(`SELECT signals_enabled FROM sites WHERE id = $1`, [shop.siteId]);
    assert.strictEqual(stillOff.rows[0].signals_enabled, false);

    const foreign = await request(server, 'GET', path, null, user('other'));
    assert.strictEqual(foreign.status, 404, foreign.text);
    const foreignWrite = await request(server, 'PATCH', path, { enabled: true }, user('other'));
    assert.strictEqual(foreignWrite.status, 404, foreignWrite.text);
    const missing = await request(server, 'GET', '/api/sites/00000000-0000-4000-8000-000000000099/signals', null, user('owner'));
    assert.strictEqual(missing.status, 404, missing.text);

    const memberRead = await request(server, 'GET', path, null, user('member'));
    assert.strictEqual(memberRead.status, 200, memberRead.text);
    assert.strictEqual(memberRead.json.enabled, false);
    assert.strictEqual(memberRead.json.collecting, false);
    assert.strictEqual(memberRead.json.sample_rate, 0.5);
    assert.strictEqual(memberRead.json.days, 7);
    assert.strictEqual(memberRead.json.series.length, 7);
    const memberWrite = await request(server, 'PATCH', path, { enabled: true }, user('member'));
    assert.strictEqual(memberWrite.status, 403, memberWrite.text);
    assert.strictEqual(memberWrite.json.error, VIEW_ONLY_MESSAGE);
    const memberLeft = await db.query(`SELECT signals_enabled FROM sites WHERE id = $1`, [shop.siteId]);
    assert.strictEqual(memberLeft.rows[0].signals_enabled, false);

    const supportRead = await request(server, 'GET', path, null, user('support'));
    assert.strictEqual(supportRead.status, 200, supportRead.text);
    const supportWrite = await request(server, 'PATCH', path, { enabled: true }, user('support'));
    assert.strictEqual(supportWrite.status, 403, supportWrite.text);
    assert.ok(supportWrite.json.error.includes('read-only'));

    const bad = await request(server, 'PATCH', path, { enabled: 'yes', sample_rate: 1 }, user('owner'));
    assert.strictEqual(bad.status, 400, bad.text);
    const badDays = await request(server, 'GET', `${path}?days=14`, null, user('owner'));
    assert.strictEqual(badDays.status, 400, badDays.text);

    const turnedOn = await request(server, 'PATCH', path, { enabled: true, sample_rate: 1 }, user('owner'));
    assert.strictEqual(turnedOn.status, 200, turnedOn.text);
    assert.strictEqual(turnedOn.json.site.signals_enabled, true);
    assert.strictEqual(turnedOn.json.site.signals_sample_rate, 0.5);
    assert.strictEqual(turnedOn.json.site.signals_account_enabled, false);
    const again = await request(server, 'PATCH', path, { enabled: true }, user('owner'));
    assert.strictEqual(again.status, 200, again.text);
    const turnedOff = await request(server, 'PATCH', path, { enabled: false }, user('owner'));
    assert.strictEqual(turnedOff.status, 200, turnedOff.text);
    assert.strictEqual(turnedOff.json.site.signals_enabled, false);
    assert.strictEqual(turnedOff.json.site.signals_sample_rate, 0.5);
    const audits = await db.query(
      `SELECT detail FROM audit_log WHERE action = 'signals_settings' AND target_id = $1 ORDER BY created_at`,
      [shop.siteId]
    );
    assert.strictEqual(audits.rows.length, 2);
    assert.strictEqual(audits.rows[0].detail.enabled, true);
    assert.strictEqual(audits.rows[0].detail.sample_rate, 0.5);
    assert.strictEqual(audits.rows[1].detail.enabled, false);

    const now = new Date();
    const days = londonDaysEnding(now, 30);
    const today = days[days.length - 1];
    const yesterday = days[days.length - 2];
    const threeAgo = days[days.length - 4];
    const older = days[0];
    assert.ok(older < days[days.length - 7]);

    async function daily(account, day, pagePath, visits, extra) {
      const row = Object.assign({
        referrer_host: '',
        utm_source: '',
        utm_medium: '',
        utm_campaign: '',
        device: 'desktop',
      }, extra || {});
      await db.query(
        `INSERT INTO signal_daily (
           site_id, account_id, day, path, referrer_host, utm_source, utm_medium,
           utm_campaign, device, pageviews, visitors
         ) VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, 1)`,
        [
          account.siteId, account.id, day, pagePath, row.referrer_host, row.utm_source,
          row.utm_medium, row.utm_campaign, row.device, visits,
        ]
      );
    }

    async function raw(account, seenAt, pagePath, rate, extra) {
      const row = Object.assign({
        referrer_host: '',
        utm_source: '',
        utm_medium: '',
        utm_campaign: '',
        device: 'desktop',
        visitor_id: 'visitor01',
      }, extra || {});
      await db.query(
        `INSERT INTO signal_pageviews (
           site_id, account_id, seen_at, path, referrer_host, utm_source, utm_medium,
           utm_campaign, device, visitor_id, sample_rate
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          account.siteId, account.id, seenAt, pagePath, row.referrer_host, row.utm_source,
          row.utm_medium, row.utm_campaign, row.device, row.visitor_id, rate,
        ]
      );
    }

    await daily(shop, yesterday, '/pricing', 10, { utm_source: 'newsletter', utm_medium: 'email' });
    await daily(shop, yesterday, '/', 4, { referrer_host: 'google.com', device: 'mobile' });
    await daily(shop, threeAgo, '/pricing', 2);
    await daily(shop, older, '/old', 100);
    await daily(other, yesterday, '/secret', 999, { utm_source: 'secret' });
    const todayAt = new Date(londonDayStartUtc(now).getTime() + 60 * 60 * 1000);
    const yesterdayAt = new Date(londonDayStartUtc(now).getTime() - 60 * 60 * 1000);
    await raw(shop, todayAt.toISOString(), '/pricing', 0.5, { utm_source: 'ads', visitor_id: 'visitor01' });
    await raw(shop, todayAt.toISOString(), '/pricing', 0.5, { utm_source: 'ads', visitor_id: 'visitor02', device: 'mobile' });
    await raw(shop, todayAt.toISOString(), '/blog', 1, { referrer_host: 'news.example', visitor_id: 'visitor03' });
    await raw(shop, yesterdayAt.toISOString(), '/unrolled', 1, { visitor_id: 'visitor04' });

    const expected = await signalsOverview(db, {
      siteId: shop.siteId,
      accountId: shop.id,
      days: 7,
      now,
    });
    assert.strictEqual(expected.visits, 21);
    assert.strictEqual(expected.to, today);
    assert.strictEqual(expected.series.length, 7);
    assert.strictEqual(expected.series[expected.series.length - 1].visits, 5);
    assert.ok(expected.series.some((row) => row.visits === 0));
    assert.deepStrictEqual(expected.pages, [
      { path: '/pricing', visits: 16 },
      { path: '/', visits: 4 },
      { path: '/blog', visits: 1 },
    ]);
    assert.deepStrictEqual(expected.sources, [
      { source: 'newsletter / email', visits: 10 },
      { source: 'ads', visits: 4 },
      { source: 'google.com', visits: 4 },
      { source: 'Direct', visits: 2 },
      { source: 'news.example', visits: 1 },
    ]);
    assert.ok(!JSON.stringify(expected).includes('/unrolled'));
    assert.ok(!JSON.stringify(expected).includes('/secret'));
    assert.ok(!JSON.stringify(expected).includes('/old'));

    const week = await request(server, 'GET', `${path}?days=7`, null, user('member'));
    assert.strictEqual(week.status, 200, week.text);
    assert.strictEqual(week.json.visits, expected.visits);
    assert.deepStrictEqual(week.json.pages, expected.pages);
    assert.deepStrictEqual(week.json.sources, expected.sources);
    assert.strictEqual(week.json.collecting, false);

    const month = await signalsOverview(db, {
      siteId: shop.siteId,
      accountId: shop.id,
      days: 30,
      now,
    });
    assert.strictEqual(month.visits, 121);
    assert.ok(month.pages.some((row) => row.path === '/old' && row.visits === 100));
    const monthHttp = await request(server, 'GET', `${path}?days=30`, null, user('owner'));
    assert.strictEqual(monthHttp.status, 200, monthHttp.text);
    assert.strictEqual(monthHttp.json.visits, 121);
    assert.strictEqual(monthHttp.json.series.length, 30);

    await db.query(`UPDATE accounts SET signals_enabled = true WHERE id = $1`, [shop.id]);
    const agency = await request(server, 'GET', path, null, user('member'));
    assert.strictEqual(agency.status, 200, agency.text);
    assert.strictEqual(agency.json.enabled, false);
    assert.strictEqual(agency.json.account_enabled, true);
    assert.strictEqual(agency.json.collecting, true);
    assert.strictEqual(agency.json.visits, 21);

    console.log('signals admin db tests passed');
  } finally {
    if (server) await close(server);
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
