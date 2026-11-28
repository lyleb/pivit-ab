// Migration 027. Signals page views: a lean raw table, a daily roll-up,
// and the per-site switches. Both switches default off, and the sample
// rate defaults to 1 (keep every page view). Nothing is backfilled.
// schema.sql is left alone: version 000 is already recorded on the live
// database and does not run again. Re-running this is safe.

async function applySignals(client) {
  await client.query(`
    ALTER TABLE accounts
      ADD COLUMN IF NOT EXISTS signals_enabled BOOLEAN NOT NULL DEFAULT false
  `);
  await client.query(`
    ALTER TABLE sites
      ADD COLUMN IF NOT EXISTS signals_enabled BOOLEAN NOT NULL DEFAULT false
  `);
  await client.query(`
    ALTER TABLE sites
      ADD COLUMN IF NOT EXISTS signals_sample_rate NUMERIC(6,5) NOT NULL DEFAULT 1
  `);
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'sites_signals_sample_rate_range'
      ) THEN
        ALTER TABLE sites
          ADD CONSTRAINT sites_signals_sample_rate_range
          CHECK (signals_sample_rate > 0 AND signals_sample_rate <= 1);
      END IF;
    END $$
  `);

  // No primary key. Inserts stay cheap, and the only lookup is "rows in
  // this time range", which the single seen_at index covers. The address
  // and the user agent are not columns: they are not stored.
  await client.query(`
    CREATE TABLE IF NOT EXISTS signal_pageviews (
      site_id UUID NOT NULL,
      account_id UUID NOT NULL,
      seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      path TEXT NOT NULL,
      referrer_host TEXT NOT NULL DEFAULT '',
      utm_source TEXT NOT NULL DEFAULT '',
      utm_medium TEXT NOT NULL DEFAULT '',
      utm_campaign TEXT NOT NULL DEFAULT '',
      device TEXT NOT NULL,
      visitor_id TEXT,
      sample_rate NUMERIC(6,5) NOT NULL,
      CONSTRAINT signal_pageviews_device_check
        CHECK (device IN ('mobile', 'tablet', 'desktop')),
      CONSTRAINT signal_pageviews_sample_rate_check
        CHECK (sample_rate > 0 AND sample_rate <= 1)
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS signal_pageviews_seen_at_idx
      ON signal_pageviews (seen_at)
  `);

  // One row per site, London day, and dimension. Rebuilt from the raw
  // table, so a second run replaces these counts instead of adding to them.
  await client.query(`
    CREATE TABLE IF NOT EXISTS signal_daily (
      site_id UUID NOT NULL,
      account_id UUID NOT NULL,
      day DATE NOT NULL,
      path TEXT NOT NULL,
      referrer_host TEXT NOT NULL DEFAULT '',
      utm_source TEXT NOT NULL DEFAULT '',
      utm_medium TEXT NOT NULL DEFAULT '',
      utm_campaign TEXT NOT NULL DEFAULT '',
      device TEXT NOT NULL,
      pageviews BIGINT NOT NULL,
      visitors BIGINT NOT NULL,
      PRIMARY KEY (
        site_id, day, path, referrer_host, utm_source, utm_medium, utm_campaign, device
      ),
      CONSTRAINT signal_daily_device_check
        CHECK (device IN ('mobile', 'tablet', 'desktop'))
    )
  `);
}

module.exports = { applySignals };
