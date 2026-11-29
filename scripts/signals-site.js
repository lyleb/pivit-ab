#!/usr/bin/env node
// Turn Signals on or off for one site, or set its sample rate.
//
// An Owner can do the on/off switch in the dashboard, under Sites, and on
// the Signals page. This script is the same change from the command line,
// including for the Fernhill test site:
//
//   DATABASE_URL=postgres://… node scripts/signals-site.js --domain demo.pivitlab.com --on
//
//   DATABASE_URL=postgres://… node scripts/signals-site.js --domain demo.pivitlab.com --sample-rate 0.5
//
//   DATABASE_URL=postgres://… node scripts/signals-site.js --domain demo.pivitlab.com --off
//
// The domain is matched the same way a site domain is stored: lower case,
// no scheme, no leading www. One matching site is updated. Several matches
// are refused. --on and --off set sites.signals_enabled. --sample-rate sets
// sites.signals_sample_rate (greater than 0 and at most 1). An agency-level
// signals_enabled is left alone. The snippet picks the change up on the
// next experiments response. It does not need a second request.
//
// The same change in SQL, for demo.pivitlab.com:
//
//   UPDATE sites
//   SET signals_enabled = true
//   WHERE 'demo.pivitlab.com' = ANY(domains);

require('dotenv').config();
const db = require('../src/db');
const { normaliseSiteDomain } = require('../src/site-domain');

function arg(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return '';
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) return '';
  return value;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

function parseSampleRate(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const rate = Number(String(raw).trim());
  if (!Number.isFinite(rate) || !(rate > 0) || rate > 1) return undefined;
  return rate;
}

function databaseLabel() {
  const value = String(process.env.DATABASE_URL || '');
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.host || url.pathname || 'database';
  } catch (err) {
    return 'database';
  }
}

async function sitesForDomain(domain) {
  const { rows } = await db.query(
    `SELECT s.id, s.name, s.domains, s.signals_enabled,
            s.signals_sample_rate::float AS signals_sample_rate,
            a.name AS account_name
     FROM sites s
     JOIN accounts a ON a.id = s.account_id
     WHERE EXISTS (
       SELECT 1 FROM unnest(s.domains) AS domain
       WHERE strpos(lower(domain), $1) > 0
     )
     ORDER BY a.name, s.name, s.id`,
    [domain]
  );
  return rows.filter((row) => (row.domains || []).some((entry) => normaliseSiteDomain(entry) === domain));
}

async function main() {
  const domain = normaliseSiteDomain(arg('--domain'));
  const turnOn = hasFlag('--on');
  const turnOff = hasFlag('--off');
  const rate = parseSampleRate(arg('--sample-rate'));
  if (!domain || (turnOn && turnOff) || (!turnOn && !turnOff && rate == null) || rate === undefined) {
    console.error('Usage: node scripts/signals-site.js --domain demo.pivitlab.com --on|--off [--sample-rate 0.5]');
    process.exitCode = 1;
    return;
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is not set.');
    process.exitCode = 1;
    return;
  }
  const matches = await sitesForDomain(domain);
  if (matches.length === 0) {
    console.error(`No site has the domain ${domain}.`);
    process.exitCode = 1;
    return;
  }
  if (matches.length > 1) {
    console.error(`More than one site has the domain ${domain}:`);
    matches.forEach((row) => {
      console.error(`  ${row.account_name} / ${row.name} (${row.id})`);
    });
    process.exitCode = 1;
    return;
  }
  const site = matches[0];
  const enabled = turnOn ? true : (turnOff ? false : site.signals_enabled === true);
  const sampleRate = rate == null ? Number(site.signals_sample_rate) : rate;
  const { rows } = await db.query(
    `UPDATE sites
     SET signals_enabled = $2,
         signals_sample_rate = $3
     WHERE id = $1
     RETURNING id, name, signals_enabled, signals_sample_rate::float AS signals_sample_rate`,
    [site.id, enabled, sampleRate]
  );
  const saved = rows[0];
  console.log(
    `${saved.name} (${domain}) on ${databaseLabel()}: `
    + `signals ${saved.signals_enabled ? 'on' : 'off'}, `
    + `sample rate ${saved.signals_sample_rate}.`
  );
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error(err.message || err);
      process.exitCode = 1;
    })
    .finally(async () => {
      try { await db.pool.end(); } catch (err) { /* the process is already finishing */ }
    });
}

module.exports = {
  parseSampleRate,
  normaliseSiteDomain,
};
