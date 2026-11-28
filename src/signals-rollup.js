// Daily Signals roll-up and the raw-row prune.
//
// The roll-up reads one London day of signal_pageviews and replaces that
// day's signal_daily rows. Running it again writes the same counts. It does
// not add to the previous totals. Counts are scaled by 1/sample_rate, the
// rate stored on each raw row, so a later change to the site's sample rate
// does not rewrite history.
//
// A/B test events are never sampled and are not read here.
//
// Raw rows older than SIGNALS_RAW_RETENTION_DAYS (default 7) are deleted
// after the roll-up. The daily table is kept.

const db = require('./db');
const { retentionDays } = require('./signals');
const { londonCivilToUtc, londonParts, londonDayStartUtc, previousLondonDate } = require('./clock');

const LOCK_KEY = 814022;

function asDay(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value || '').slice(0, 10);
}

function londonDayRange(isoDate) {
  const [year, month, day] = asDay(isoDate).split('-').map(Number);
  if (!year || !month || !day) throw new Error('signals roll-up needs a YYYY-MM-DD day');
  const start = londonCivilToUtc(year, month, day, 0, 0);
  const nextParts = londonParts(new Date(start.getTime() + 26 * 60 * 60 * 1000));
  const end = londonCivilToUtc(nextParts.year, nextParts.month, nextParts.day, 0, 0);
  return { start, end };
}

async function rollUpSignalsDay(day, queryable) {
  const range = londonDayRange(day);
  const iso = asDay(day);
  const run = async (client) => {
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
      await client.query('DELETE FROM signal_daily WHERE day = $1::date', [iso]);
      const inserted = await client.query(
        `INSERT INTO signal_daily (
           site_id, account_id, day, path, referrer_host,
           utm_source, utm_medium, utm_campaign, device, pageviews, visitors
         )
         SELECT
           site_id,
           account_id,
           $3::date,
           path,
           referrer_host,
           utm_source,
           utm_medium,
           utm_campaign,
           device,
           ROUND(SUM(1.0 / sample_rate))::bigint,
           ROUND(
             COUNT(DISTINCT visitor_id)::numeric
             * (SUM(1.0 / sample_rate) / NULLIF(COUNT(*), 0))
           )::bigint
         FROM signal_pageviews
         WHERE seen_at >= $1 AND seen_at < $2
         GROUP BY site_id, account_id, path, referrer_host,
                  utm_source, utm_medium, utm_campaign, device`,
        [range.start.toISOString(), range.end.toISOString(), iso]
      );
      await client.query('COMMIT');
      return { day: iso, rows: inserted.rowCount };
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* already failing */ }
      throw err;
    }
  };

  if (queryable && typeof queryable.query === 'function' && queryable !== db) {
    return run(queryable);
  }
  const client = await db.pool.connect();
  try {
    return await run(client);
  } finally {
    client.release();
  }
}

async function pruneSignalPageviews(now = new Date(), days, queryable) {
  const keep = Number.isFinite(days) ? days : retentionDays();
  const cutoff = new Date(new Date(now).getTime() - keep * 24 * 60 * 60 * 1000);
  const query = (queryable || db).query.bind(queryable || db);
  const result = await query(
    'DELETE FROM signal_pageviews WHERE seen_at < $1',
    [cutoff.toISOString()]
  );
  return { pruned: result.rowCount, retentionDays: keep, cutoff: cutoff.toISOString() };
}

// Rebuilds every finished London day that still has raw rows. On a normal
// night that is the previous day. A missed run is caught up while the raw
// rows are still inside the retention window. Each day is replaced, not added.
async function rollUpFinishedDays(now = new Date(), queryable) {
  const query = (queryable || db).query.bind(queryable || db);
  const startOfToday = londonDayStartUtc(now);
  const { rows } = await query(
    `SELECT DISTINCT to_char((seen_at AT TIME ZONE 'Europe/London')::date, 'YYYY-MM-DD') AS day
     FROM signal_pageviews
     WHERE seen_at < $1
     ORDER BY day`,
    [startOfToday.toISOString()]
  );
  const done = [];
  for (const row of rows) {
    done.push(await rollUpSignalsDay(row.day, queryable));
  }
  return { through: previousLondonDate(now), days: done };
}

async function runSignalsMaintenance(now = new Date()) {
  const rolled = await rollUpFinishedDays(now);
  const pruned = await pruneSignalPageviews(now);
  return { rolled, pruned };
}

module.exports = {
  londonDayRange,
  rollUpSignalsDay,
  pruneSignalPageviews,
  rollUpFinishedDays,
  runSignalsMaintenance,
};
