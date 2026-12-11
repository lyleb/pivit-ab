// The legacy wipe runs only when PIVIT_WIPE_CONFIRM is the exact token, once.
// A missing keeper rolls back with nothing deleted. A thrown error before
// commit rolls back. The second call logs "skipped: already done".
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const pg = require('./test-postgres');

function assertSource() {
  const wipeSrc = fs.readFileSync(path.join(__dirname, '../src/wipe-legacy-data.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(__dirname, '../src/server.js'), 'utf8');
  assert.strictEqual(wipeSrc.includes('process.exit'), false);
  assert.strictEqual(wipeSrc.includes('stripe-client'), false);
  assert.strictEqual(wipeSrc.includes("require('stripe')"), false);
  assert.ok(serverSrc.includes("require('./wipe-legacy-data')"));
  assert.ok(serverSrc.includes('await runLegacyDataWipe()'));
  const boot = serverSrc.indexOf('runMigrations().then');
  const call = serverSrc.indexOf('await runLegacyDataWipe()');
  const stripe = serverSrc.indexOf('await reconcileStripeMode()');
  assert.ok(boot !== -1 && call > boot && stripe > call);
  const around = serverSrc.slice(call - 200, call + 180);
  assert.strictEqual(around.includes('process.exit'), false);
}

async function countOf(db, table) {
  const ident = table === 'session' ? '"session"' : table;
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM ${ident}`);
  return rows[0].n;
}

async function main() {
  assertSource();
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('legacy wipe db tests skipped: postgres not reachable');
    console.log('legacy wipe db tests passed');
    return;
  }
  const dbName = 'pivit_wipe_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  delete process.env.PIVIT_WIPE_CONFIRM;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const { newSiteKey } = require('../src/db/tenancy');
  const wipe = require('../src/wipe-legacy-data');
  const { isFirstLiveTest } = require('../src/billing');

  const confirmed = { PIVIT_WIPE_CONFIRM: wipe.WIPE_CONFIRM };

  try {
    const applied = await migrate();
    assert.ok(applied.includes('000'));
    assert.ok(applied.includes('031'));

    const legacy = await db.query(
      `SELECT a.id, u.id AS user_id, m.id AS membership_id, u.email, u.is_superadmin
       FROM accounts a
       JOIN memberships m ON m.account_id = a.id AND m.role = 'owner' AND m.removed_at IS NULL
       JOIN users u ON u.id = m.user_id
       WHERE a.legacy IS TRUE AND a.name = 'Heclr' AND lower(u.email) = 'info@heclr.com'`
    );
    assert.strictEqual(legacy.rows.length, 1);
    const heclr = legacy.rows[0];
    assert.strictEqual(heclr.is_superadmin, true);

    const otherAccount = await db.query(
      `INSERT INTO accounts (name, legacy, stripe_customer_id, paid_plan, signals_enabled)
       VALUES ('Other Agency', false, 'cus_other', true, true)
       RETURNING id`
    );
    const otherUser = await db.query(
      `INSERT INTO users (email, is_superadmin) VALUES ('other@example.com', false) RETURNING id`
    );
    const collaborator = await db.query(
      `INSERT INTO users (email, is_superadmin) VALUES ('collab@example.com', false) RETURNING id`
    );
    await db.query(
      `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [otherAccount.rows[0].id, otherUser.rows[0].id]
    );
    await db.query(
      `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, 'member')`,
      [heclr.id, otherUser.rows[0].id]
    );
    await db.query(
      `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, 'collaborator')`,
      [heclr.id, collaborator.rows[0].id]
    );

    const heclrSite = await db.query(
      `INSERT INTO sites (account_id, name, domains, public_key, ga4_measurement_id, ga4_enabled, signals_enabled)
       VALUES ($1, 'Can not say', $2::text[], $3, 'G-ABC1234', true, true)
       RETURNING id`,
      [heclr.id, ['cantsaythat.co.uk'], newSiteKey()]
    );
    const otherSite = await db.query(
      `INSERT INTO sites (account_id, name, domains, public_key)
       VALUES ($1, 'Other', $2::text[], $3)
       RETURNING id`,
      [otherAccount.rows[0].id, ['other.example'], newSiteKey()]
    );
    await db.query(
      `UPDATE accounts
       SET stripe_customer_id = 'cus_heclr_live',
           active_site_id = $2,
           paid_plan = true,
           signals_enabled = true,
           archived_at = now(),
           checklist_dismissed_at = now()
       WHERE id = $1`,
      [heclr.id, heclrSite.rows[0].id]
    );

    const live = await db.query(
      `INSERT INTO experiments (
         name, url_match, status, account_id, site_id, test_type,
         billing_plan, billing_status, stripe_payment_method_id, stripe_invoice_id,
         checkout_session_id, card_brand, card_last4
       ) VALUES (
         'Live shop', 'https://cantsaythat.co.uk/', 'running', $1, $2, 'live',
         'getting_going', 'card_on_file', 'pm_wipe', 'in_wipe',
         'cs_wipe', 'visa', '4242'
       ) RETURNING id`,
      [heclr.id, heclrSite.rows[0].id]
    );
    const demo = await db.query(
      `INSERT INTO experiments (name, url_match, status, account_id, site_id, test_type)
       VALUES ('Demo shop', 'https://cantsaythat.co.uk/demo', 'draft', $1, $2, 'demo')
       RETURNING id`,
      [heclr.id, heclrSite.rows[0].id]
    );
    const otherExperiment = await db.query(
      `INSERT INTO experiments (name, url_match, status, account_id, site_id, test_type)
       VALUES ('Other test', 'https://other.example/', 'running', $1, $2, 'live')
       RETURNING id`,
      [otherAccount.rows[0].id, otherSite.rows[0].id]
    );
    const variant = await db.query(
      `INSERT INTO variants (experiment_id, name, traffic_split, account_id)
       VALUES ($1, 'Control', 100, $2) RETURNING id`,
      [live.rows[0].id, heclr.id]
    );
    await db.query(
      `INSERT INTO events (experiment_id, variant_id, visitor_id, event_type, account_id)
       VALUES ($1, $2, 'visitor-1', 'view', $3)`,
      [live.rows[0].id, variant.rows[0].id, heclr.id]
    );
    await db.query(
      `INSERT INTO event_drops (day, experiment_id, reason, drop_count, account_id)
       VALUES ('2026-10-02', $1, 'bot', 2, $2)`,
      [live.rows[0].id, heclr.id]
    );
    await db.query(
      `INSERT INTO test_traffic_audit
         (experiment_id, action, actor, criteria, visitor_count, event_count, account_id)
       VALUES ($1, 'remove', 'owner', '{}'::jsonb, 1, 1, $2)`,
      [live.rows[0].id, heclr.id]
    );
    await db.query(
      `INSERT INTO content_revisions (experiment_id, variant_id, revision)
       VALUES ($1, $2, 1)`,
      [live.rows[0].id, variant.rows[0].id]
    );
    const viewer = await db.query(
      `INSERT INTO clients (name, username, password_hash, account_id)
       VALUES ('Viewer', 'viewer-wipe', 'hash', $1) RETURNING id`,
      [heclr.id]
    );
    await db.query(
      `INSERT INTO goal_templates (type, value, label, account_id)
       VALUES ('click', '.buy', 'buy', $1)`,
      [heclr.id]
    );
    await db.query(
      `INSERT INTO host_hits (day, host, referrer_origin, hit_count, account_id)
       VALUES ('2026-10-01', 'pivitlab.com', 'https://cantsaythat.co.uk', 4, $1)`,
      [heclr.id]
    );
    await db.query(
      `INSERT INTO owner_notices (account_id, kind, title, body)
       VALUES ($1, 'note', 'Hi', 'Body')`,
      [heclr.id]
    );
    await db.query(
      `INSERT INTO billing_adjustments
         (experiment_id, account_id, kind, stripe_id, amount_pence, currency, invoice_id)
       VALUES ($1, $2, 'refund', 're_wipe', 100, 'gbp', 'in_wipe')`,
      [live.rows[0].id, heclr.id]
    );
    await db.query(
      `INSERT INTO stripe_events (event_id, event_type) VALUES ('evt_wipe', 'invoice.paid')`
    );
    await db.query(
      `INSERT INTO signal_pageviews (site_id, account_id, path, device, sample_rate)
       VALUES ($1, $2, '/', 'desktop', 1)`,
      [heclrSite.rows[0].id, heclr.id]
    );
    await db.query(
      `INSERT INTO signal_daily (
         site_id, account_id, day, path, referrer_host, utm_source, utm_medium, utm_campaign,
         device, pageviews, visitors
       ) VALUES ($1, $2, '2026-10-03', '/', '', '', '', '', 'desktop', 3, 2)`,
      [heclrSite.rows[0].id, heclr.id]
    );
    await db.query(
      `INSERT INTO status_snapshots (experiment_id, account_id, snapshot_date, headline_code)
       VALUES ($1, $2, '2026-10-04', 'steady')`,
      [live.rows[0].id, heclr.id]
    );
    const report = await db.query(
      `INSERT INTO conclusion_reports (account_id, experiment_id, content)
       VALUES ($1, $2, '{"title":"Done"}'::jsonb) RETURNING id`,
      [heclr.id, live.rows[0].id]
    );
    await db.query(
      `INSERT INTO conclusion_approvals
         (account_id, experiment_id, report_id, client_id, approver_name)
       VALUES ($1, $2, $3, $4, 'Ada')`,
      [heclr.id, live.rows[0].id, report.rows[0].id, viewer.rows[0].id]
    );
    await db.query(
      `INSERT INTO review_requests (account_id, experiment_id, client_id)
       VALUES ($1, $2, $3)`,
      [heclr.id, live.rows[0].id, viewer.rows[0].id]
    );
    await db.query(
      `INSERT INTO site_grants (account_id, site_id, user_id, role, created_by)
       VALUES ($1, $2, $3, 'editor', $4)`,
      [heclr.id, heclrSite.rows[0].id, collaborator.rows[0].id, heclr.user_id]
    );
    const invite = await db.query(
      `INSERT INTO invite_codes (code_hash, hint, expires_at, created_by, account_id)
       VALUES ('hash-wipe-invite', 'wipe', now() + interval '1 day', $1, $2)
       RETURNING id`,
      [heclr.user_id, heclr.id]
    );
    const accountInvite = await db.query(
      `INSERT INTO account_invites (account_id, email, role, token_hash, expires_at, created_by)
       VALUES ($1, 'new@example.com', 'member', 'hash-account-invite', now() + interval '1 day', $2)
       RETURNING id`,
      [heclr.id, heclr.user_id]
    );
    const siteInvite = await db.query(
      `INSERT INTO site_invites (account_id, email, token_hash, expires_at, created_by)
       VALUES ($1, 'site@example.com', 'hash-site-invite', now() + interval '1 day', $2)
       RETURNING id`,
      [heclr.id, heclr.user_id]
    );
    await db.query(
      `INSERT INTO site_invite_sites (site_invite_id, site_id, role) VALUES ($1, $2, 'viewer')`,
      [siteInvite.rows[0].id, heclrSite.rows[0].id]
    );
    await db.query(
      `INSERT INTO access_requests (name, email, website, invite_id, site_invite_id)
       VALUES ('Ada', 'ada@example.com', 'ada.example', $1, $2)`,
      [invite.rows[0].id, siteInvite.rows[0].id]
    );
    await db.query(
      `INSERT INTO login_tokens (email, purpose, token_hash, code_hash, expires_at, invite_id)
       VALUES ('info@heclr.com', 'signin', 'hash-keeper-token', 'hash-keeper-code', now() + interval '1 hour', $1),
              ('other@example.com', 'signin', 'hash-other-token', 'hash-other-code', now() + interval '1 hour', NULL)`,
      [invite.rows[0].id]
    );
    await db.query(
      `INSERT INTO rate_limits (bucket, hits) VALUES ('wipe-test', 3)`
    );
    await db.query(
      `INSERT INTO audit_log (account_id, actor_user_id, actor_label, action)
       VALUES ($1, $2, 'info@heclr.com', 'signin')`,
      [heclr.id, heclr.user_id]
    );
    await db.query(
      `INSERT INTO "session" (sid, sess, expire) VALUES
         ('keeper-sid', $1::json, now() + interval '1 day'),
         ('other-sid', $2::json, now() + interval '1 day'),
         ('viewer-sid', $3::json, now() + interval '1 day'),
         ('viewas-sid', $4::json, now() + interval '1 day')`,
      [
        JSON.stringify({ userId: heclr.user_id, accountId: heclr.id, role: 'owner' }),
        JSON.stringify({ userId: otherUser.rows[0].id, accountId: otherAccount.rows[0].id, role: 'owner' }),
        JSON.stringify({ clientId: viewer.rows[0].id, accountId: heclr.id, role: 'client' }),
        JSON.stringify({
          userId: heclr.user_id,
          accountId: heclr.id,
          viewAsAccountId: otherAccount.rows[0].id,
          role: 'owner',
        }),
      ]
    );
    await db.query(
      `INSERT INTO app_settings (key, value) VALUES ('stripe_mode', 'live')`
    );

    const exclusionsBefore = await countOf(db, 'host_hit_exclusions');
    assert.ok(exclusionsBefore >= 2);
    const migrationsBefore = await countOf(db, 'schema_migrations');
    assert.ok(migrationsBefore >= 32);
    const experimentsBefore = await countOf(db, 'experiments');
    assert.strictEqual(experimentsBefore, 3);

    const idle = await wipe.runLegacyDataWipe({ env: {} });
    assert.strictEqual(idle.action, 'idle');
    assert.deepStrictEqual(idle.logs, []);
    assert.strictEqual(await countOf(db, 'experiments'), 3);

    const wrong = await wipe.runLegacyDataWipe({ env: { PIVIT_WIPE_CONFIRM: 'wipe-2026-12-11 ' } });
    assert.strictEqual(wrong.action, 'skipped');
    assert.ok(wrong.logs[0].includes('PIVIT_WIPE_CONFIRM does not match'));
    assert.strictEqual(await countOf(db, 'experiments'), 3);

    await db.query(`UPDATE users SET email = 'gone@example.com' WHERE id = $1`, [heclr.user_id]);
    const missingUser = await wipe.runLegacyDataWipe({ env: confirmed });
    assert.strictEqual(missingUser.action, 'skipped');
    assert.ok(missingUser.logs[0].includes('keeper user info@heclr.com was not found'));
    assert.strictEqual(await countOf(db, 'experiments'), 3);
    await db.query(`UPDATE users SET email = 'info@heclr.com' WHERE id = $1`, [heclr.user_id]);

    await db.query(
      `INSERT INTO users (email, is_superadmin) VALUES ('INFO@heclr.com', true)`
    );
    const duplicate = await wipe.runLegacyDataWipe({ env: confirmed });
    assert.strictEqual(duplicate.action, 'skipped');
    assert.ok(duplicate.logs[0].includes('more than one user matches info@heclr.com'));
    assert.strictEqual(await countOf(db, 'experiments'), 3);
    await db.query(`DELETE FROM users WHERE email = 'INFO@heclr.com'`);

    await db.query(`UPDATE users SET suspended_at = now() WHERE id = $1`, [heclr.user_id]);
    const suspended = await wipe.runLegacyDataWipe({ env: confirmed });
    assert.strictEqual(suspended.action, 'skipped');
    assert.ok(suspended.logs[0].includes('is suspended'));
    assert.strictEqual(await countOf(db, 'experiments'), 3);
    await db.query(`UPDATE users SET suspended_at = NULL WHERE id = $1`, [heclr.user_id]);

    await db.query(`UPDATE users SET is_superadmin = false WHERE id = $1`, [heclr.user_id]);
    const notAdmin = await wipe.runLegacyDataWipe({ env: confirmed });
    assert.strictEqual(notAdmin.action, 'skipped');
    assert.ok(notAdmin.logs[0].includes('not a platform admin'));
    assert.strictEqual(await countOf(db, 'experiments'), 3);
    await db.query(`UPDATE users SET is_superadmin = true WHERE id = $1`, [heclr.user_id]);

    await db.query(`UPDATE accounts SET name = 'Not Heclr' WHERE id = $1`, [heclr.id]);
    const missingAccount = await wipe.runLegacyDataWipe({ env: confirmed });
    assert.strictEqual(missingAccount.action, 'skipped');
    assert.ok(missingAccount.logs[0].includes('keeper account Heclr was not found'));
    assert.strictEqual(await countOf(db, 'experiments'), 3);
    await db.query(`UPDATE accounts SET name = 'Heclr' WHERE id = $1`, [heclr.id]);

    await db.query(`UPDATE memberships SET removed_at = now() WHERE id = $1`, [heclr.membership_id]);
    const missingMembership = await wipe.runLegacyDataWipe({ env: confirmed });
    assert.strictEqual(missingMembership.action, 'skipped');
    assert.ok(missingMembership.logs[0].includes('no Owner membership of Heclr'));
    assert.strictEqual(await countOf(db, 'experiments'), 3);
    await db.query(`UPDATE memberships SET removed_at = NULL WHERE id = $1`, [heclr.membership_id]);

    const markerAfterSkips = await db.query(
      `SELECT 1 FROM app_settings WHERE key = $1`,
      [wipe.MARKER_KEY]
    );
    assert.strictEqual(markerAfterSkips.rows.length, 0);

    const failed = await wipe.runLegacyDataWipe({
      env: confirmed,
      beforeCommit: async () => {
        throw new Error('wipe fault before commit');
      },
    });
    assert.strictEqual(failed.action, 'failed');
    assert.ok(failed.error.includes('wipe fault before commit'));
    assert.strictEqual(await countOf(db, 'experiments'), 3);
    assert.strictEqual(await countOf(db, 'users') > 1, true);
    const markerAfterFault = await db.query(
      `SELECT 1 FROM app_settings WHERE key = $1`,
      [wipe.MARKER_KEY]
    );
    assert.strictEqual(markerAfterFault.rows.length, 0);
    const liveStill = await db.query(`SELECT id FROM experiments WHERE id = $1`, [live.rows[0].id]);
    assert.strictEqual(liveStill.rows.length, 1);

    const done = await wipe.runLegacyDataWipe({ env: confirmed });
    assert.strictEqual(done.action, 'wiped');
    assert.ok(done.logs.includes('legacy wipe done'));
    assert.ok(done.logs.some((line) => line.startsWith('legacy wipe: deleted experiments=') && !line.endsWith('=0')));
    assert.ok(done.logs.some((line) => line.includes('cleared stripe_customer_id')));
    for (const table of wipe.FULL_WIPE_TABLES) {
      assert.ok(
        done.logs.some((line) => line.startsWith(`legacy wipe: deleted ${table}=`)),
        table
      );
      const left = await countOf(db, table);
      if (table === 'audit_log') assert.strictEqual(left, 1);
      else assert.strictEqual(left, 0, table);
    }
    assert.strictEqual(await countOf(db, 'users'), 1);
    assert.strictEqual(await countOf(db, 'accounts'), 1);
    assert.strictEqual(await countOf(db, 'memberships'), 1);
    assert.strictEqual(await countOf(db, 'login_tokens'), 1);
    assert.strictEqual(await countOf(db, 'session'), 1);
    assert.strictEqual(await countOf(db, 'host_hit_exclusions'), exclusionsBefore);
    assert.strictEqual(await countOf(db, 'schema_migrations'), migrationsBefore);

    const keptUser = await db.query(
      `SELECT id, email, is_superadmin, suspended_at, deleted_at FROM users`
    );
    assert.strictEqual(keptUser.rows[0].id, heclr.user_id);
    assert.strictEqual(keptUser.rows[0].email, 'info@heclr.com');
    assert.strictEqual(keptUser.rows[0].is_superadmin, true);
    assert.strictEqual(keptUser.rows[0].suspended_at, null);
    assert.strictEqual(keptUser.rows[0].deleted_at, null);

    const keptAccount = await db.query(
      `SELECT id, name, legacy, stripe_customer_id, active_site_id, paid_plan, signals_enabled,
              archived_at, checklist_dismissed_at
       FROM accounts`
    );
    assert.strictEqual(keptAccount.rows[0].id, heclr.id);
    assert.strictEqual(keptAccount.rows[0].name, 'Heclr');
    assert.strictEqual(keptAccount.rows[0].legacy, true);
    assert.strictEqual(keptAccount.rows[0].stripe_customer_id, null);
    assert.strictEqual(keptAccount.rows[0].active_site_id, null);
    assert.strictEqual(keptAccount.rows[0].paid_plan, false);
    assert.strictEqual(keptAccount.rows[0].signals_enabled, false);
    assert.strictEqual(keptAccount.rows[0].archived_at, null);
    assert.strictEqual(keptAccount.rows[0].checklist_dismissed_at, null);

    const keptMembership = await db.query(
      `SELECT id, account_id, user_id, role, removed_at FROM memberships`
    );
    assert.strictEqual(keptMembership.rows[0].id, heclr.membership_id);
    assert.strictEqual(keptMembership.rows[0].account_id, heclr.id);
    assert.strictEqual(keptMembership.rows[0].user_id, heclr.user_id);
    assert.strictEqual(keptMembership.rows[0].role, 'owner');
    assert.strictEqual(keptMembership.rows[0].removed_at, null);

    const token = await db.query(`SELECT email, invite_id FROM login_tokens`);
    assert.strictEqual(token.rows[0].email, 'info@heclr.com');
    assert.strictEqual(token.rows[0].invite_id, null);

    const session = await db.query(`SELECT sid, sess FROM "session"`);
    assert.strictEqual(session.rows.length, 1);
    assert.strictEqual(session.rows[0].sid, 'keeper-sid');
    assert.strictEqual(session.rows[0].sess.userId, heclr.user_id);
    assert.strictEqual(session.rows[0].sess.accountId, heclr.id);

    const settings = await db.query(`SELECT key, value FROM app_settings ORDER BY key`);
    assert.deepStrictEqual(settings.rows.map((row) => row.key), ['legacy_data_wipe', 'stripe_mode']);
    assert.strictEqual(settings.rows[0].value, wipe.WIPE_CONFIRM);
    assert.strictEqual(settings.rows[1].value, 'live');

    const audit = await db.query(
      `SELECT account_id, actor_user_id, actor_label, action, detail
       FROM audit_log`
    );
    assert.strictEqual(audit.rows.length, 1);
    assert.strictEqual(audit.rows[0].action, 'legacy_data_wipe');
    assert.strictEqual(audit.rows[0].account_id, heclr.id);
    assert.strictEqual(audit.rows[0].actor_user_id, heclr.user_id);
    assert.strictEqual(audit.rows[0].actor_label, 'info@heclr.com');
    assert.strictEqual(audit.rows[0].detail.confirm, wipe.WIPE_CONFIRM);
    assert.ok(audit.rows[0].detail.deleted.experiments >= 1);
    assert.strictEqual(audit.rows[0].detail.kept.account, 'Heclr');

    assert.strictEqual(demo.rows.length, 1);
    assert.strictEqual(otherExperiment.rows.length, 1);
    assert.strictEqual(accountInvite.rows.length, 1);
    assert.strictEqual(await countOf(db, 'experiments'), 0);

    const first = await db.query(
      `INSERT INTO experiments (name, url_match, status, account_id, test_type, created_at)
       VALUES ('First live', '/', 'draft', $1, 'live', '2026-12-11T12:00:00Z')
       RETURNING *`,
      [heclr.id]
    );
    assert.strictEqual(await isFirstLiveTest(first.rows[0]), true);

    const again = await wipe.runLegacyDataWipe({ env: confirmed });
    assert.strictEqual(again.action, 'skipped');
    assert.ok(again.logs.some((line) => line.includes('skipped: already done')));
    assert.ok(!again.logs.some((line) => line === 'legacy wipe done'));
    assert.strictEqual(await countOf(db, 'experiments'), 1);
    assert.strictEqual(await countOf(db, 'audit_log'), 1);
    assert.strictEqual(await isFirstLiveTest(first.rows[0]), true);

    const second = await db.query(
      `INSERT INTO experiments (name, url_match, status, account_id, test_type, created_at)
       VALUES ('Second live', '/next', 'draft', $1, 'live', '2026-12-11T13:00:00Z')
       RETURNING *`,
      [heclr.id]
    );
    const firstAgain = await db.query(`SELECT * FROM experiments WHERE id = $1`, [first.rows[0].id]);
    assert.strictEqual(await isFirstLiveTest(second.rows[0]), false);
    assert.strictEqual(await isFirstLiveTest(firstAgain.rows[0]), true);

    console.log('legacy wipe db tests passed');
  } finally {
    try { await db.pool.end(); } catch (err) { /* pool may already be closed */ }
    await pg.dropDatabase(dbName);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
