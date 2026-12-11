// One-off wipe of legacy test data. Startup calls this after migrations.
// It does nothing unless PIVIT_WIPE_CONFIRM is exactly WIPE_CONFIRM.
// A marker in app_settings records that this token has already run, so a
// later boot with the variable still set logs "skipped: already done" and
// leaves the rows alone. The deletes are one transaction. A failure rolls
// back and does not stop the server. This is not a migration: merging the
// code does not delete anything, and it does not call Stripe.

const db = require('./db');
const { recordAudit } = require('./audit');
const { LEGACY_ACCOUNT_NAME, SUPERADMIN_EMAIL } = require('./db/tenancy');

const WIPE_CONFIRM = 'wipe-2026-12-11';
const MARKER_KEY = 'legacy_data_wipe';
const ENV_NAME = 'PIVIT_WIPE_CONFIRM';
// Migration uses 814021. Stripe mode uses 814022.
const LOCK_KEY = 814023;

const KEEPER_EMAIL = SUPERADMIN_EMAIL;
const KEEPER_ACCOUNT_NAME = LEGACY_ACCOUNT_NAME;

// Child rows first, so each DELETE reports its own count. Cascades would
// hide those counts. Accounts, users, memberships, sessions and login
// tokens are handled separately so the keeper rows can stay.
const FULL_WIPE_TABLES = [
  'conclusion_approvals',
  'conclusion_reports',
  'review_requests',
  'status_snapshots',
  'content_revisions',
  'events',
  'event_drops',
  'test_traffic_audit',
  'variants',
  'experiments',
  'owner_notices',
  'billing_adjustments',
  'stripe_events',
  'signal_pageviews',
  'signal_daily',
  'site_invite_sites',
  'site_grants',
  'access_requests',
  'site_invites',
  'account_invites',
  'invite_codes',
  'goal_templates',
  'host_hits',
  'clients',
  'rate_limits',
  'audit_log',
  'sites',
];

// Locked together so a request in the old process cannot insert a row
// while the wipe is deleting. Alphabetical order, one statement.
const LOCK_TABLES = [
  'access_requests',
  'account_invites',
  'accounts',
  'app_settings',
  'audit_log',
  'billing_adjustments',
  'clients',
  'conclusion_approvals',
  'conclusion_reports',
  'content_revisions',
  'event_drops',
  'events',
  'experiments',
  'goal_templates',
  'host_hits',
  'invite_codes',
  'login_tokens',
  'memberships',
  'owner_notices',
  'rate_limits',
  'review_requests',
  'session',
  'signal_daily',
  'signal_pageviews',
  'site_grants',
  'site_invite_sites',
  'site_invites',
  'sites',
  'status_snapshots',
  'stripe_events',
  'test_traffic_audit',
  'users',
  'variants',
];

function quoteIdent(name) {
  if (name === 'session') return '"session"';
  if (!/^[a-z_]+$/.test(name)) throw new Error(`unexpected table ${name}`);
  return name;
}

function logLine(lines, line) {
  lines.push(line);
  console.log(line);
}

async function countOf(client, table) {
  const { rows } = await client.query(`SELECT COUNT(*)::int AS n FROM ${quoteIdent(table)}`);
  return rows[0].n;
}

async function finishSkip(client, lines, line) {
  await client.query('ROLLBACK');
  logLine(lines, line);
  return { action: 'skipped', reason: line, logs: lines.slice() };
}

async function runLegacyDataWipe(options = {}) {
  const env = options.env || process.env;
  const raw = env[ENV_NAME];
  if (raw == null || raw === '') return { action: 'idle', logs: [] };
  if (raw !== WIPE_CONFIRM) {
    const lines = [];
    logLine(lines, 'legacy wipe skipped: PIVIT_WIPE_CONFIRM does not match');
    return { action: 'skipped', reason: 'confirm', logs: lines };
  }

  const lines = [];
  let client;
  try {
    client = await db.pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);

    const marker = await client.query(
      `SELECT value FROM app_settings WHERE key = $1`,
      [MARKER_KEY]
    );
    if (marker.rows.length) {
      return finishSkip(client, lines, 'legacy wipe skipped: already done');
    }

    const users = await client.query(
      `SELECT id, email, is_superadmin, suspended_at, deleted_at
       FROM users
       WHERE lower(email) = lower($1)
       FOR UPDATE`,
      [KEEPER_EMAIL]
    );
    const alive = users.rows.filter((row) => !row.deleted_at);
    if (alive.length === 0) {
      return finishSkip(
        client,
        lines,
        'legacy wipe skipped: keeper user info@heclr.com was not found'
      );
    }
    if (alive.length > 1) {
      return finishSkip(
        client,
        lines,
        'legacy wipe skipped: more than one user matches info@heclr.com'
      );
    }
    const user = alive[0];
    if (user.suspended_at) {
      return finishSkip(
        client,
        lines,
        'legacy wipe skipped: keeper user info@heclr.com is suspended'
      );
    }
    if (user.is_superadmin !== true) {
      return finishSkip(
        client,
        lines,
        'legacy wipe skipped: info@heclr.com is not a platform admin'
      );
    }

    const accounts = await client.query(
      `SELECT id, name, legacy
       FROM accounts
       WHERE legacy IS TRUE AND name = $1
       FOR UPDATE`,
      [KEEPER_ACCOUNT_NAME]
    );
    if (accounts.rows.length !== 1) {
      return finishSkip(
        client,
        lines,
        'legacy wipe skipped: keeper account Heclr was not found'
      );
    }
    const account = accounts.rows[0];

    const memberships = await client.query(
      `SELECT id, role
       FROM memberships
       WHERE account_id = $1 AND user_id = $2 AND role = 'owner' AND removed_at IS NULL
       FOR UPDATE`,
      [account.id, user.id]
    );
    if (memberships.rows.length !== 1) {
      return finishSkip(
        client,
        lines,
        'legacy wipe skipped: info@heclr.com has no Owner membership of Heclr'
      );
    }
    const membership = memberships.rows[0];

    await client.query(`SET LOCAL lock_timeout = '30s'`);
    await client.query(
      `LOCK TABLE ${LOCK_TABLES.map(quoteIdent).join(', ')} IN ACCESS EXCLUSIVE MODE`
    );
    await client.query(`SET LOCAL lock_timeout = 0`);

    const markerAgain = await client.query(
      `SELECT 1 FROM app_settings WHERE key = $1`,
      [MARKER_KEY]
    );
    if (markerAgain.rows.length) {
      return finishSkip(client, lines, 'legacy wipe skipped: already done');
    }

    // login_tokens.invite_id points at invite_codes with no cascade. Clear
    // the keeper's tokens first, then drop everyone else's, then the loop
    // can delete invite_codes.
    await client.query(
      `UPDATE login_tokens SET invite_id = NULL WHERE lower(email) = lower($1)`,
      [user.email]
    );
    const deleted = {};
    const loginTokens = await client.query(
      `DELETE FROM login_tokens WHERE lower(email) <> lower($1)`,
      [user.email]
    );
    deleted.login_tokens = loginTokens.rowCount;

    for (const table of FULL_WIPE_TABLES) {
      const result = await client.query(`DELETE FROM ${quoteIdent(table)}`);
      deleted[table] = result.rowCount;
    }

    const sessions = await client.query(
      `DELETE FROM "session"
       WHERE NOT (
         sess->>'userId' = $1
         AND sess->>'accountId' = $2
         AND sess->>'clientId' IS NULL
         AND COALESCE(sess->>'viewAsAccountId', '') = ''
       )`,
      [String(user.id), String(account.id)]
    );
    deleted.session = sessions.rowCount;

    const removedMemberships = await client.query(
      `DELETE FROM memberships WHERE id <> $1`,
      [membership.id]
    );
    deleted.memberships = removedMemberships.rowCount;

    const removedUsers = await client.query(
      `DELETE FROM users WHERE id <> $1`,
      [user.id]
    );
    deleted.users = removedUsers.rowCount;

    const removedAccounts = await client.query(
      `DELETE FROM accounts WHERE id <> $1`,
      [account.id]
    );
    deleted.accounts = removedAccounts.rowCount;

    await client.query(
      `UPDATE accounts
       SET stripe_customer_id = NULL,
           active_site_id = NULL,
           paid_plan = false,
           signals_enabled = false,
           archived_at = NULL,
           checklist_dismissed_at = NULL
       WHERE id = $1`,
      [account.id]
    );

    await recordAudit(client, {
      accountId: account.id,
      userId: user.id,
      actorLabel: user.email,
      action: 'legacy_data_wipe',
      targetType: 'account',
      targetId: account.id,
      detail: {
        confirm: WIPE_CONFIRM,
        deleted,
        kept: { user: user.email, account: account.name, membership: 'owner' },
      },
    });

    await client.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ($1, $2, now())`,
      [MARKER_KEY, WIPE_CONFIRM]
    );

    if (typeof options.beforeCommit === 'function') await options.beforeCommit(client);

    const kept = {
      users: await countOf(client, 'users'),
      accounts: await countOf(client, 'accounts'),
      memberships: await countOf(client, 'memberships'),
      login_tokens: await countOf(client, 'login_tokens'),
      session: await countOf(client, 'session'),
      schema_migrations: await countOf(client, 'schema_migrations'),
      host_hit_exclusions: await countOf(client, 'host_hit_exclusions'),
      app_settings: await countOf(client, 'app_settings'),
    };

    await client.query('COMMIT');

    for (const table of FULL_WIPE_TABLES) {
      logLine(lines, `legacy wipe: deleted ${table}=${deleted[table]}`);
    }
    logLine(lines, `legacy wipe: deleted login_tokens=${deleted.login_tokens}`);
    logLine(lines, `legacy wipe: deleted session=${deleted.session}`);
    logLine(lines, `legacy wipe: deleted memberships=${deleted.memberships}`);
    logLine(lines, `legacy wipe: deleted users=${deleted.users}`);
    logLine(lines, `legacy wipe: deleted accounts=${deleted.accounts}`);
    logLine(
      lines,
      'legacy wipe: cleared stripe_customer_id, active_site_id, paid_plan, signals_enabled, archived_at, checklist_dismissed_at on Heclr'
    );
    logLine(lines, `legacy wipe: kept users=${kept.users} email=${user.email}`);
    logLine(lines, `legacy wipe: kept accounts=${kept.accounts} name=${account.name}`);
    logLine(lines, `legacy wipe: kept memberships=${kept.memberships} role=owner`);
    logLine(lines, `legacy wipe: kept login_tokens=${kept.login_tokens}`);
    logLine(lines, `legacy wipe: kept session=${kept.session}`);
    logLine(lines, `legacy wipe: kept schema_migrations=${kept.schema_migrations}`);
    logLine(lines, `legacy wipe: kept host_hit_exclusions=${kept.host_hit_exclusions}`);
    logLine(lines, `legacy wipe: kept app_settings=${kept.app_settings}`);
    logLine(lines, 'legacy wipe done');

    return { action: 'wiped', deleted, kept, logs: lines.slice() };
  } catch (err) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* already failing */ }
    }
    console.error('legacy wipe failed:', err);
    return { action: 'failed', error: err.message, logs: lines.slice() };
  } finally {
    if (client) client.release();
  }
}

module.exports = {
  WIPE_CONFIRM,
  MARKER_KEY,
  ENV_NAME,
  KEEPER_EMAIL,
  KEEPER_ACCOUNT_NAME,
  FULL_WIPE_TABLES,
  runLegacyDataWipe,
};
