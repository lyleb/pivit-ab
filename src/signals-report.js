// Signals overview for one site. Past London days come from signal_daily.
// Today comes from signal_pageviews, because the nightly job only rolls up
// a finished day. Today's counts use the same 1/sample_rate scale as the
// roll-up, rounded on the same grain, so they match the row that job will
// write tonight. A raw row from an earlier day that has not been rolled up
// is left out: that catch-up belongs to the nightly job.

const { londonDateISO, londonDayStartUtc, londonParts, londonCivilToUtc } = require('./clock');

const TOP_N = 10;

function parseSignalsDays(value) {
  if (value == null || value === '') return 7;
  const text = Array.isArray(value) ? String(value[0] || '') : String(value);
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const days = Number(trimmed);
  if (days !== 7 && days !== 30) return null;
  return days;
}

function parseSignalsEnabled(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: 'Choose on or off for Signals.' };
  }
  if (typeof body.enabled !== 'boolean') {
    return { ok: false, status: 400, error: 'Choose on or off for Signals.' };
  }
  return { ok: true, enabled: body.enabled };
}

function sourceLabel(row) {
  const source = row && row.utm_source ? String(row.utm_source) : '';
  const medium = row && row.utm_medium ? String(row.utm_medium) : '';
  const host = row && row.referrer_host ? String(row.referrer_host) : '';
  if (source && medium) return `${source} / ${medium}`;
  if (source) return source;
  if (host) return host;
  return 'Direct';
}

const SOURCE_SQL = `CASE
  WHEN utm_source <> '' AND utm_medium <> '' THEN utm_source || ' / ' || utm_medium
  WHEN utm_source <> '' THEN utm_source
  WHEN referrer_host <> '' THEN referrer_host
  ELSE 'Direct'
END`;

function londonDaysEnding(now, count) {
  const days = [];
  let cursor = new Date(now);
  for (let i = 0; i < count; i += 1) {
    days.push(londonDateISO(cursor));
    const start = londonDayStartUtc(cursor);
    cursor = new Date(start.getTime() - 60 * 60 * 1000);
  }
  days.reverse();
  return days;
}

function nextLondonMidnight(now) {
  const start = londonDayStartUtc(now);
  const parts = londonParts(new Date(start.getTime() + 26 * 60 * 60 * 1000));
  return londonCivilToUtc(parts.year, parts.month, parts.day, 0, 0);
}

function addCount(map, label, visits) {
  const key = String(label || '');
  const n = Number(visits) || 0;
  if (!key || n <= 0) return;
  map.set(key, (map.get(key) || 0) + n);
}

function topCounts(map, field) {
  return [...map.entries()]
    .filter(([, visits]) => visits > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en-GB'))
    .slice(0, TOP_N)
    .map(([label, visits]) => ({ [field]: label, visits }));
}

async function signalsOverview(queryable, options) {
  const siteId = options && options.siteId;
  const accountId = options && options.accountId;
  const days = options && options.days === 30 ? 30 : 7;
  const now = options && options.now ? new Date(options.now) : new Date();
  const dayList = londonDaysEnding(now, days);
  const today = dayList[dayList.length - 1];
  const from = dayList[0];
  const todayStart = londonDayStartUtc(now);
  const tomorrowStart = nextLondonMidnight(now);
  const query = queryable.query.bind(queryable);
  const params = [siteId, accountId, from, today];

  const daily = await query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, COALESCE(SUM(pageviews), 0)::bigint AS visits
     FROM signal_daily
     WHERE site_id = $1 AND account_id = $2
       AND day >= $3::date AND day < $4::date
     GROUP BY day`,
    params
  );
  const pastPages = await query(
    `SELECT path AS label, COALESCE(SUM(pageviews), 0)::bigint AS visits
     FROM signal_daily
     WHERE site_id = $1 AND account_id = $2
       AND day >= $3::date AND day < $4::date
     GROUP BY path`,
    params
  );
  const pastSources = await query(
    `SELECT ${SOURCE_SQL} AS label, COALESCE(SUM(pageviews), 0)::bigint AS visits
     FROM signal_daily
     WHERE site_id = $1 AND account_id = $2
       AND day >= $3::date AND day < $4::date
     GROUP BY 1`,
    params
  );
  const todayRows = await query(
    `SELECT path, referrer_host, utm_source, utm_medium,
            ROUND(SUM(1.0 / sample_rate))::bigint AS visits
     FROM signal_pageviews
     WHERE site_id = $1 AND account_id = $2
       AND seen_at >= $3 AND seen_at < $4
     GROUP BY path, referrer_host, utm_source, utm_medium, utm_campaign, device`,
    [siteId, accountId, todayStart.toISOString(), tomorrowStart.toISOString()]
  );

  const byDay = new Map();
  for (const row of daily.rows) byDay.set(row.day, Number(row.visits) || 0);
  const pageMap = new Map();
  const sourceMap = new Map();
  for (const row of pastPages.rows) addCount(pageMap, row.label, row.visits);
  for (const row of pastSources.rows) addCount(sourceMap, row.label, row.visits);
  let todayVisits = 0;
  for (const row of todayRows.rows) {
    const visits = Number(row.visits) || 0;
    todayVisits += visits;
    addCount(pageMap, row.path, visits);
    addCount(sourceMap, sourceLabel(row), visits);
  }
  if (todayVisits > 0) byDay.set(today, (byDay.get(today) || 0) + todayVisits);

  const series = dayList.map((day) => ({ day, visits: byDay.get(day) || 0 }));
  const visits = series.reduce((sum, row) => sum + row.visits, 0);
  return {
    days,
    from,
    to: today,
    visits,
    series,
    pages: topCounts(pageMap, 'path'),
    sources: topCounts(sourceMap, 'source'),
  };
}

module.exports = {
  TOP_N,
  SOURCE_SQL,
  parseSignalsDays,
  parseSignalsEnabled,
  sourceLabel,
  londonDaysEnding,
  signalsOverview,
};
