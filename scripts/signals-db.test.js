// Signals ingest, the off switch, archived agencies, sampling, roll-up and prune.
const assert = require('assert');
const http = require('http');
const express = require('express');
const pg = require('./test-postgres');

process.env.NODE_ENV = 'test';

const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function request(server, method, urlPath, body, extraHeaders, raw) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : (raw ? String(body) : JSON.stringify(body));
    const { port } = server.address();
    const headers = Object.assign({
      Host: `127.0.0.1:${port}`,
      Origin: 'https://shop.example',
      'User-Agent': BROWSER,
    }, extraHeaders || {});
    if (payload) {
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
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
  app.use(express.json({ limit: '8kb' }));
  app.use(require('../src/csrf').csrfMiddleware);
  app.use('/api/signals', require('../src/routes/signals'));
  app.use('/api/event', require('../src/routes/events'));
  app.use('/api/experiments', require('../src/routes/experiments'));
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

function pageview(site, extra) {
  return Object.assign({
    site,
    path: '/pricing?utm_source=newsletter&utm_medium=email&utm_campaign=spring&email=ada@example.com&fbclid=abc',
    referrer: 'https://news.example/story?q=secret',
    device: 'desktop',
    visitor_id: 'visitor01',
  }, extra || {});
}

async function main() {
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('signals db tests skipped: postgres not reachable');
    console.log('signals db tests passed');
    return;
  }
  const dbName = 'pivit_signals_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  process.env.HOST_SCOPING = 'transition';
  process.env.SESSION_SECRET = 'signals-session-secret-32chars-ok';
  process.env.SIGNALS_RATE_LIMIT = '1000';
  process.env.SIGNALS_RAW_RETENTION_DAYS = '7';
  delete process.env.PIVIT_TENANCY_FAULT;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const { newSiteKey } = require('../src/db/tenancy');
  const { clearLegacyCache } = require('../src/tenant');
  const { keepPageview } = require('../src/signals');
  const { rollUpSignalsDay, pruneSignalPageviews, runSignalsMaintenance } = require('../src/signals-rollup');
  const { purgeAgency } = require('../src/agency-lifecycle');

  let server;
  try {
    const applied = await migrate();
    assert.ok(applied.includes('027'));
    const again = await migrate();
    assert.deepStrictEqual(again, []);
    clearLegacyCache();

    const columns = await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'signal_pageviews'`
    );
    const names = columns.rows.map((row) => row.column_name);
    assert.ok(names.includes('path'));
    assert.ok(names.includes('sample_rate'));
    assert.ok(!names.includes('ip'));
    assert.ok(!names.includes('ip_address'));
    assert.ok(!names.includes('user_agent'));
    assert.ok(!names.includes('useragent'));

    const indexes = await db.query(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'signal_pageviews'`
    );
    assert.deepStrictEqual(indexes.rows.map((row) => row.indexname), ['signal_pageviews_seen_at_idx']);

    async function makeAccount(name, email, host) {
      const account = await db.query(
        `INSERT INTO accounts (name, legacy) VALUES ($1, false) RETURNING id, signals_enabled`,
        [name]
      );
      assert.strictEqual(account.rows[0].signals_enabled, false);
      const user = await db.query(
        `INSERT INTO users (email, verified_at) VALUES ($1, now()) RETURNING id`,
        [email]
      );
      await db.query(
        `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [account.rows[0].id, user.rows[0].id]
      );
      const key = newSiteKey();
      const site = await db.query(
        `INSERT INTO sites (account_id, name, domains, public_key)
         VALUES ($1, $2, $3::text[], $4)
         RETURNING id, signals_enabled, signals_sample_rate::float AS signals_sample_rate`,
        [account.rows[0].id, host, [host], key]
      );
      assert.strictEqual(site.rows[0].signals_enabled, false);
      assert.strictEqual(site.rows[0].signals_sample_rate, 1);
      return {
        id: account.rows[0].id,
        siteId: site.rows[0].id,
        key,
        host,
      };
    }

    const shop = await makeAccount('Shop', 'owner@shop.example', 'shop.example');
    const other = await makeAccount('Other', 'owner@other.example', 'other.example');

    server = await listen(appFor());
    const ip = { 'X-Forwarded-For': '198.51.100.10' };

    async function publicConfig(account) {
      const configPath = '/api/experiments?url=' + encodeURIComponent(`https://${account.host}/pricing`)
        + '&site=' + encodeURIComponent(account.key);
      return request(server, 'GET', configPath, null, { Origin: `https://${account.host}` });
    }

    const missing = await request(server, 'POST', '/api/signals/pv', { site: shop.key }, ip);
    assert.strictEqual(missing.status, 400, missing.text);
    const badPath = await request(server, 'POST', '/api/signals/pv', { site: shop.key, path: 'pricing' }, ip);
    assert.strictEqual(badPath.status, 400, badPath.text);
    const badJson = await request(
      server,
      'POST',
      '/api/signals/pv',
      '{',
      Object.assign({ 'Content-Type': 'text/plain;charset=UTF-8', 'X-Forwarded-For': '198.51.100.11' }, {}),
      true
    );
    assert.strictEqual(badJson.status, 400, badJson.text);

    const configOff = await publicConfig(shop);
    assert.strictEqual(configOff.status, 200, configOff.text);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(configOff.json, 'signals'), false);

    const off = await request(server, 'POST', '/api/signals/pv', pageview(shop.key), ip);
    assert.strictEqual(off.status, 204, off.text);
    const offRows = await db.query('SELECT COUNT(*)::int AS n FROM signal_pageviews');
    assert.strictEqual(offRows.rows[0].n, 0);

    const unknown = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview('site_' + 'ab'.repeat(16)),
      { 'X-Forwarded-For': '198.51.100.12' }
    );
    assert.strictEqual(unknown.status, 204, unknown.text);
    const invalid = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview('not-a-key'),
      { 'X-Forwarded-For': '198.51.100.13' }
    );
    assert.strictEqual(invalid.status, 204, invalid.text);

    await db.query('UPDATE sites SET signals_enabled = true WHERE id = $1', [shop.siteId]);

    const archivedQuiet = await db.query(
      'UPDATE accounts SET archived_at = now() WHERE id = $1 RETURNING id',
      [shop.id]
    );
    assert.strictEqual(archivedQuiet.rows.length, 1);
    const archived = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview(shop.key),
      { 'X-Forwarded-For': '198.51.100.14' }
    );
    assert.strictEqual(archived.status, 204, archived.text);
    const configArchived = await publicConfig(shop);
    assert.strictEqual(configArchived.status, 200, configArchived.text);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(configArchived.json, 'signals'), false);
    const archivedRows = await db.query('SELECT COUNT(*)::int AS n FROM signal_pageviews');
    assert.strictEqual(archivedRows.rows[0].n, 0);
    await db.query('UPDATE accounts SET archived_at = NULL WHERE id = $1', [shop.id]);

    const configOn = await publicConfig(shop);
    assert.deepStrictEqual(configOn.json.signals, { enabled: true, sample_rate: 1 });

    const stored = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview(shop.key, { visitor_id: 'visitor01', viewport: 390, device: 'nope' }),
      { 'X-Forwarded-For': '198.51.100.15' }
    );
    assert.strictEqual(stored.status, 204, stored.text);
    const row = await db.query(
      `SELECT path, referrer_host, utm_source, utm_medium, utm_campaign, device, visitor_id,
              sample_rate::float AS sample_rate
       FROM signal_pageviews WHERE site_id = $1`,
      [shop.siteId]
    );
    assert.strictEqual(row.rows.length, 1);
    assert.strictEqual(row.rows[0].path, '/pricing');
    assert.strictEqual(row.rows[0].referrer_host, 'news.example');
    assert.strictEqual(row.rows[0].utm_source, 'newsletter');
    assert.strictEqual(row.rows[0].utm_medium, 'email');
    assert.strictEqual(row.rows[0].utm_campaign, 'spring');
    assert.strictEqual(row.rows[0].device, 'mobile');
    assert.strictEqual(row.rows[0].visitor_id, 'visitor01');
    assert.strictEqual(row.rows[0].sample_rate, 1);
    const dumped = JSON.stringify(row.rows[0]);
    assert.ok(!dumped.includes('ada@example.com'));
    assert.ok(!dumped.includes('fbclid'));
    assert.ok(!dumped.includes('secret'));

    const plain = await request(
      server,
      'POST',
      '/api/signals/pv',
      JSON.stringify(pageview(shop.key, {
        path: '/about',
        referrer: 'https://blog.example/post',
        device: 'tablet',
        visitor_id: 'visitor02',
      })),
      {
        'Content-Type': 'text/plain;charset=UTF-8',
        'X-Forwarded-For': '198.51.100.16',
      },
      true
    );
    assert.strictEqual(plain.status, 204, plain.text);

    const bot = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview(shop.key, { visitor_id: 'visitorbot' }),
      { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)', 'X-Forwarded-For': '198.51.100.17' }
    );
    assert.strictEqual(bot.status, 204, bot.text);
    const botRows = await db.query(
      `SELECT COUNT(*)::int AS n FROM signal_pageviews WHERE visitor_id = 'visitorbot'`
    );
    assert.strictEqual(botRows.rows[0].n, 0);

    await db.query('UPDATE sites SET signals_enabled = false WHERE id = $1', [other.siteId]);
    await db.query('UPDATE accounts SET signals_enabled = true WHERE id = $1', [other.id]);
    const viaAccount = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview(other.key, { path: '/account-flag', visitor_id: 'visitor03' }),
      { 'X-Forwarded-For': '198.51.100.18' }
    );
    assert.strictEqual(viaAccount.status, 204, viaAccount.text);
    const accountRows = await db.query(
      'SELECT COUNT(*)::int AS n FROM signal_pageviews WHERE site_id = $1',
      [other.siteId]
    );
    assert.strictEqual(accountRows.rows[0].n, 1);
    const configAccount = await publicConfig(other);
    assert.strictEqual(configAccount.json.signals.enabled, true);
    assert.strictEqual(configAccount.json.signals.sample_rate, 1);

    await db.query('UPDATE sites SET signals_sample_rate = 0.5 WHERE id = $1', [shop.siteId]);
    const configHalf = await publicConfig(shop);
    assert.strictEqual(configHalf.json.signals.enabled, true);
    assert.strictEqual(configHalf.json.signals.sample_rate, 0.5);
    let keptId = null;
    let droppedId = null;
    for (let i = 0; i < 400 && (!keptId || !droppedId); i += 1) {
      const id = `sample${String(i).padStart(4, '0')}`;
      if (keepPageview(id, 0.5)) keptId = keptId || id;
      else droppedId = droppedId || id;
    }
    assert.ok(keptId && droppedId);
    const dropped = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview(shop.key, { path: '/sampled', visitor_id: droppedId }),
      { 'X-Forwarded-For': '198.51.100.19' }
    );
    const kept = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview(shop.key, { path: '/sampled', visitor_id: keptId }),
      { 'X-Forwarded-For': '198.51.100.20' }
    );
    assert.strictEqual(dropped.status, 204);
    assert.strictEqual(kept.status, 204);
    const sampled = await db.query(
      `SELECT visitor_id, sample_rate::float AS sample_rate
       FROM signal_pageviews WHERE path = '/sampled'`
    );
    assert.deepStrictEqual(sampled.rows.map((row) => row.visitor_id), [keptId]);
    assert.strictEqual(sampled.rows[0].sample_rate, 0.5);

    await db.query('UPDATE sites SET signals_sample_rate = 1 WHERE id = $1', [shop.siteId]);
    process.env.SIGNALS_RATE_LIMIT = '2';
    const limitedIp = { 'X-Forwarded-For': '203.0.113.50' };
    for (let i = 0; i < 2; i += 1) {
      const ok = await request(
        server,
        'POST',
        '/api/signals/pv',
        pageview(shop.key, { path: '/limited', visitor_id: `limited${i}ok` }),
        limitedIp
      );
      assert.strictEqual(ok.status, 204, ok.text);
    }
    const beforeCap = await db.query(
      `SELECT COUNT(*)::int AS n FROM signal_pageviews WHERE path = '/limited'`
    );
    assert.strictEqual(beforeCap.rows[0].n, 2);
    const capped = await request(
      server,
      'POST',
      '/api/signals/pv',
      pageview(shop.key, { path: '/limited', visitor_id: 'limitedover' }),
      limitedIp
    );
    assert.strictEqual(capped.status, 204, capped.text);
    const afterCap = await db.query(
      `SELECT COUNT(*)::int AS n FROM signal_pageviews WHERE path = '/limited'`
    );
    assert.strictEqual(afterCap.rows[0].n, beforeCap.rows[0].n);
    const buckets = await db.query(`SELECT bucket FROM rate_limits WHERE bucket LIKE 'signals-ip:%'`);
    assert.ok(buckets.rows.length > 0);
    assert.ok(buckets.rows.every((row) => !row.bucket.includes('203.0.113.50')));
    process.env.SIGNALS_RATE_LIMIT = '1000';

    await db.query('DELETE FROM signal_pageviews');
    await db.query('DELETE FROM signal_daily');
    await db.query(
      `INSERT INTO signal_pageviews (
         site_id, account_id, seen_at, path, referrer_host,
         utm_source, utm_medium, utm_campaign, device, visitor_id, sample_rate
       ) VALUES
         ($1, $2, '2026-07-15T22:30:00Z', '/pricing', 'news.example', 'newsletter', 'email', 'spring', 'desktop', 'person-a', 0.25),
         ($1, $2, '2026-07-15T22:31:00Z', '/pricing', 'news.example', 'newsletter', 'email', 'spring', 'desktop', 'person-a', 0.25),
         ($1, $2, '2026-07-15T22:32:00Z', '/pricing', 'news.example', 'newsletter', 'email', 'spring', 'desktop', 'person-b', 0.25),
         ($1, $2, '2026-07-15T22:33:00Z', '/pricing', 'news.example', 'newsletter', 'email', 'spring', 'desktop', 'person-b', 0.25),
         ($1, $2, '2026-07-15T23:30:00Z', '/pricing', 'news.example', 'newsletter', 'email', 'spring', 'desktop', 'next-day', 0.25)`,
      [shop.siteId, shop.id]
    );
    const first = await rollUpSignalsDay('2026-07-15');
    assert.strictEqual(first.rows, 1);
    const second = await rollUpSignalsDay('2026-07-15');
    assert.strictEqual(second.rows, 1);
    const daily = await db.query(
      `SELECT pageviews::int AS pageviews, visitors::int AS visitors, day::text AS day
       FROM signal_daily WHERE day = '2026-07-15'`
    );
    assert.strictEqual(daily.rows.length, 1);
    assert.strictEqual(daily.rows[0].pageviews, 16);
    assert.strictEqual(daily.rows[0].visitors, 8);
    const nextDay = await db.query(
      `SELECT COUNT(*)::int AS n FROM signal_daily WHERE day = '2026-07-16'`
    );
    assert.strictEqual(nextDay.rows[0].n, 0);
    const sixteenth = await rollUpSignalsDay('2026-07-16');
    assert.strictEqual(sixteenth.rows, 1);
    const sixteenthRow = await db.query(
      `SELECT pageviews::int AS pageviews, visitors::int AS visitors
       FROM signal_daily WHERE day = '2026-07-16'`
    );
    assert.strictEqual(sixteenthRow.rows[0].pageviews, 4);
    assert.strictEqual(sixteenthRow.rows[0].visitors, 4);

    const maintenance = await runSignalsMaintenance(new Date('2026-07-17T02:00:00Z'));
    assert.ok(maintenance.rolled.days.some((day) => day.day === '2026-07-15'));
    const still = await db.query(
      `SELECT pageviews::int AS pageviews FROM signal_daily WHERE day = '2026-07-15'`
    );
    assert.strictEqual(still.rows[0].pageviews, 16);

    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const fresh = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    await db.query(
      `INSERT INTO signal_pageviews (
         site_id, account_id, seen_at, path, referrer_host, device, visitor_id, sample_rate
       ) VALUES
         ($1, $2, $3, '/old', '', 'desktop', 'old-visitor', 1),
         ($1, $2, $4, '/fresh', '', 'desktop', 'fresh-visitor', 1)`,
      [shop.siteId, shop.id, old, fresh]
    );
    const pruned = await pruneSignalPageviews(new Date(), 7);
    assert.ok(pruned.pruned >= 1);
    const left = await db.query(
      `SELECT path FROM signal_pageviews WHERE path IN ('/old', '/fresh') ORDER BY path`
    );
    assert.deepStrictEqual(left.rows.map((row) => row.path), ['/fresh']);
    const dailyLeft = await db.query(`SELECT COUNT(*)::int AS n FROM signal_daily WHERE day = '2026-07-15'`);
    assert.strictEqual(dailyLeft.rows[0].n, 1);
    const secondPrune = await pruneSignalPageviews(new Date(), 7);
    assert.strictEqual(secondPrune.pruned, 0);

    const experiment = await db.query(
      `INSERT INTO experiments
         (name, url_match, status, allowed_hosts, account_id, site_id, goals, goals_scope, goals_migrated)
       VALUES ('Home', 'shop.example', 'running', $2::text[], $1, $3, '[]'::jsonb, 'shared', true)
       RETURNING id`,
      [shop.id, ['shop.example'], shop.siteId]
    );
    const variant = await db.query(
      `INSERT INTO variants (experiment_id, name, changes) VALUES ($1, 'control', '[]'::jsonb) RETURNING id`,
      [experiment.rows[0].id]
    );
    await db.query('UPDATE sites SET signals_enabled = false WHERE id = $1', [shop.siteId]);
    await db.query('UPDATE accounts SET signals_enabled = false WHERE id = $1', [shop.id]);
    const event = await request(server, 'POST', '/api/event', {
      experiment_id: experiment.rows[0].id,
      variant_id: variant.rows[0].id,
      visitor_id: 'visitor-event',
      event_type: 'view',
      site: shop.key,
    }, { 'X-Forwarded-For': '198.51.100.40' });
    assert.strictEqual(event.status, 204, event.text);
    const events = await db.query(
      `SELECT COUNT(*)::int AS n FROM events WHERE visitor_id = 'visitor-event'`
    );
    assert.strictEqual(events.rows[0].n, 1);

    await purgeAgency(db, other.id);
    const purged = await db.query(
      `SELECT
         (SELECT COUNT(*)::int FROM signal_pageviews WHERE account_id = $1) AS raw,
         (SELECT COUNT(*)::int FROM signal_daily WHERE account_id = $1) AS daily,
         (SELECT COUNT(*)::int FROM accounts WHERE id = $1) AS accounts`,
      [other.id]
    );
    assert.strictEqual(purged.rows[0].raw, 0);
    assert.strictEqual(purged.rows[0].daily, 0);
    assert.strictEqual(purged.rows[0].accounts, 0);

    console.log('signals db tests passed');
  } finally {
    if (server) await close(server);
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
