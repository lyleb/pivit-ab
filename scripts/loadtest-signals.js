#!/usr/bin/env node
// Load test for POST /api/signals/pv.
//
// Hammers a pivitlab server that is already running. It does not start one.
//
//   node scripts/loadtest-signals.js --url http://127.0.0.1:3000 --site-key site_… --rps 50,200,500 --seconds 10
//
// --seed (needs DATABASE_URL) creates one local agency and site with Signals
// switched on, then uses that site key. It refuses a URL that looks like
// Railway. Do not point DATABASE_URL at a live database.
//
// When DATABASE_URL is set, the script also counts raw rows written and times
// one roll-up of the current London day. That uses the same function as the
// nightly job. The nightly job rolls up finished days, not the day still in
// progress. The figures are from this machine, not from production.

const autocannon = require('autocannon');
const { londonDateISO } = require('../src/clock');

const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) return fallback;
  return value;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

function assertLocalDatabase(url) {
  const value = String(url || '');
  if (!value) return;
  if (/railway|rlwy\.net|pivitlab\.com/i.test(value)) {
    throw new Error('Refusing to seed or roll up a remote database. Use a local Postgres.');
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

function address(index) {
  const n = index % 250;
  const host = n < 200 ? '203.0.113' : '198.51.100';
  const last = n < 200 ? (n % 200) + 1 : (n - 200) + 1;
  return `${host}.${last}`;
}

function buildRequests(siteKey) {
  const requests = [];
  for (let i = 0; i < 250; i += 1) {
    const body = JSON.stringify({
      site: siteKey,
      path: `/pricing/${i % 20}?utm_source=load&utm_medium=cpc&utm_campaign=signals&fbclid=drop-me`,
      referrer: 'https://news.example/story?q=secret',
      device: i % 3 === 0 ? 'mobile' : 'desktop',
      visitor_id: `load${String(i).padStart(6, '0')}`,
    });
    requests.push({
      method: 'POST',
      path: '/api/signals/pv',
      headers: {
        'content-type': 'application/json',
        'user-agent': BROWSER,
        'x-forwarded-for': address(i),
      },
      body,
    });
  }
  return requests;
}

function runRate(url, siteKey, rps, seconds) {
  const samples = [];
  let non2xx = 0;
  return new Promise((resolve, reject) => {
    const instance = autocannon({
      url,
      connections: Math.min(100, Math.max(10, Math.ceil(rps / 10))),
      pipelining: 1,
      duration: seconds,
      overallRate: rps,
      requests: buildRequests(siteKey),
    }, (err, result) => {
      if (err) return reject(err);
      const sorted = samples.slice().sort((a, b) => a - b);
      const sent = result.requests && result.requests.sent ? result.requests.sent : samples.length;
      const failures = (result.errors || 0) + (result.timeouts || 0) + non2xx;
      resolve({
        rps,
        seconds,
        sent,
        achievedRps: result.requests ? result.requests.average : null,
        non2xx,
        errors: result.errors || 0,
        timeouts: result.timeouts || 0,
        errorRate: sent ? failures / sent : 0,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99),
        samples: sorted.length,
      });
    });
    instance.on('response', (client, statusCode, resBytes, responseTime) => {
      samples.push(responseTime);
      if (statusCode < 200 || statusCode >= 300) non2xx += 1;
    });
  });
}

async function countRows() {
  const db = require('../src/db');
  const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM signal_pageviews');
  return rows[0].n;
}

async function seed() {
  assertLocalDatabase(process.env.DATABASE_URL);
  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const { newSiteKey } = require('../src/db/tenancy');
  await migrate();
  const account = await db.query(
    `INSERT INTO accounts (name, legacy, signals_enabled) VALUES ('Signals load test', false, true) RETURNING id`
  );
  const key = newSiteKey();
  const site = await db.query(
    `INSERT INTO sites (account_id, name, domains, public_key, signals_enabled, signals_sample_rate)
     VALUES ($1, 'load.example', $2::text[], $3, true, 1)
     RETURNING id`,
    [account.rows[0].id, ['load.example'], key]
  );
  return { key, siteId: site.rows[0].id, accountId: account.rows[0].id };
}

async function timeRollup() {
  assertLocalDatabase(process.env.DATABASE_URL);
  const db = require('../src/db');
  const { rollUpSignalsDay } = require('../src/signals-rollup');
  const day = londonDateISO(new Date());
  const start = process.hrtime.bigint();
  const result = await rollUpSignalsDay(day);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  const daily = await db.query('SELECT COUNT(*)::int AS n, COALESCE(SUM(pageviews), 0)::bigint AS pageviews FROM signal_daily WHERE day = $1::date', [day]);
  const size = await db.query(
    `SELECT pg_total_relation_size('signal_pageviews')::bigint AS raw_bytes,
            pg_relation_size('signal_pageviews')::bigint AS raw_heap_bytes,
            pg_total_relation_size('signal_daily')::bigint AS daily_bytes,
            (SELECT COUNT(*)::int FROM signal_pageviews) AS raw_rows`
  );
  const rawRows = Number(size.rows[0].raw_rows) || 0;
  const rawBytes = Number(size.rows[0].raw_bytes) || 0;
  return {
    day,
    ms: Math.round(ms * 10) / 10,
    rows: result.rows,
    pageviews: Number(daily.rows[0].pageviews),
    rawRows,
    rawBytes,
    rawHeapBytes: Number(size.rows[0].raw_heap_bytes) || 0,
    dailyBytes: Number(size.rows[0].daily_bytes) || 0,
    bytesPerRow: rawRows ? Math.round(rawBytes / rawRows) : 0,
  };
}

function printResult(result) {
  const pct = (result.errorRate * 100).toFixed(2);
  console.log(
    [
      `rps=${result.rps}`,
      `sent=${result.sent}`,
      `achieved_rps=${result.achievedRps == null ? 'n/a' : Math.round(result.achievedRps)}`,
      `p50_ms=${result.p50}`,
      `p95_ms=${result.p95}`,
      `p99_ms=${result.p99}`,
      `error_rate=${pct}%`,
      `non2xx=${result.non2xx}`,
      `errors=${result.errors}`,
      `timeouts=${result.timeouts}`,
    ].join(' ')
  );
}

async function main() {
  const url = arg('--url', 'http://127.0.0.1:3000');
  const seconds = Number(arg('--seconds', '10'));
  const rates = String(arg('--rps', '50,200,500')).split(',').map((part) => Number(part.trim())).filter((n) => n > 0);
  if (!rates.length || !Number.isFinite(seconds) || seconds < 1) {
    throw new Error('Usage: node scripts/loadtest-signals.js --url http://127.0.0.1:3000 --site-key site_… --rps 50,200,500 --seconds 10');
  }

  let siteKey = arg('--site-key', process.env.SIGNALS_SITE_KEY || '');
  if (hasFlag('--seed')) {
    if (!process.env.DATABASE_URL) throw new Error('--seed needs DATABASE_URL');
    const seeded = await seed();
    siteKey = seeded.key;
    console.log(`seeded site_key=${siteKey}`);
  }
  if (!siteKey) throw new Error('Pass --site-key or --seed');

  const summary = [];
  let before = null;
  if (process.env.DATABASE_URL) {
    assertLocalDatabase(process.env.DATABASE_URL);
    before = await countRows();
  }

  for (const rps of rates) {
    const started = process.env.DATABASE_URL ? await countRows() : null;
    const result = await runRate(url, siteKey, rps, seconds);
    if (started != null) result.rowsWritten = (await countRows()) - started;
    printResult(result);
    if (result.rowsWritten != null) console.log(`rows_written=${result.rowsWritten}`);
    summary.push(result);
  }

  if (process.env.DATABASE_URL) {
    const after = await countRows();
    console.log(`raw_rows_total=${after} raw_rows_this_run=${after - before}`);
    const rollup = await timeRollup();
    console.log(
      `rollup_day=${rollup.day} rollup_ms=${rollup.ms} rollup_rows=${rollup.rows} rollup_pageviews=${rollup.pageviews} raw_bytes=${rollup.rawBytes} bytes_per_row=${rollup.bytesPerRow} daily_bytes=${rollup.dailyBytes}`
    );
    summary.push({ rollup });
    const db = require('../src/db');
    await db.pool.end();
  }

  console.log(JSON.stringify(summary));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
