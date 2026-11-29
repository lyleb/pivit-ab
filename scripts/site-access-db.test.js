// Migration 028 and the site-access helper against Postgres.
// No route is mounted. Owners and Members are not signed in through the app.
const assert = require('assert');
const pg = require('./test-postgres');

function grantsOf(account) {
  return account.siteGrants.map((grant) => `${grant.siteId}:${grant.role}`).sort();
}

async function rejected(run) {
  try {
    await run();
  } catch (err) {
    return err;
  }
  throw new Error('expected the database to reject that row');
}

async function main() {
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('site access db tests skipped: postgres not reachable');
    return;
  }
  const dbName = 'pivit_site_access_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  delete process.env.PIVIT_TENANCY_FAULT;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const { applySiteAccess } = require('../src/db/site-access');
  const { newSiteKey } = require('../src/db/tenancy');
  const {
    attachSiteAccess,
    loadSiteGrants,
    siteRole,
    can,
  } = require('../src/site-access');

  try {
    const applied = await migrate();
    assert.ok(applied.includes('028'));
    const again = await migrate();
    assert.deepStrictEqual(again, []);

    const legacy = await db.query(
      `SELECT m.role
       FROM memberships m
       JOIN accounts a ON a.id = m.account_id
       WHERE a.legacy IS TRUE`
    );
    assert.strictEqual(legacy.rows.length, 1);
    assert.strictEqual(legacy.rows[0].role, 'owner');
    const collaborators = await db.query(
      `SELECT COUNT(*)::int AS n FROM memberships WHERE role = 'collaborator'`
    );
    assert.strictEqual(collaborators.rows[0].n, 0);
    const grants = await db.query(`SELECT COUNT(*)::int AS n FROM site_grants`);
    assert.strictEqual(grants.rows[0].n, 0);

    const roleCheck = await db.query(
      `SELECT pg_get_constraintdef(oid) AS def
       FROM pg_constraint
       WHERE conrelid = 'memberships'::regclass
         AND conname = 'memberships_role_check'`
    );
    assert.strictEqual(roleCheck.rows.length, 1);
    assert.ok(roleCheck.rows[0].def.includes('collaborator'));
    assert.ok(roleCheck.rows[0].def.includes('owner'));
    assert.ok(roleCheck.rows[0].def.includes('member'));

    const activeIndex = await db.query(
      `SELECT indexdef FROM pg_indexes WHERE indexname = 'site_grants_active_site_user'`
    );
    assert.ok(activeIndex.rows[0].indexdef.includes('UNIQUE'));
    assert.ok(activeIndex.rows[0].indexdef.includes('removed_at IS NULL'));

    const accessColumns = await db.query(
      `SELECT column_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_name = 'access_requests'
         AND column_name IN ('status', 'site_invite_id')
       ORDER BY column_name`
    );
    assert.deepStrictEqual(accessColumns.rows.map((row) => row.column_name), ['site_invite_id', 'status']);
    assert.ok(accessColumns.rows.every((row) => row.is_nullable === 'YES'));
    assert.ok(accessColumns.rows.every((row) => row.column_default == null));

    const inviteColumns = await db.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'site_invites'`
    );
    const inviteNames = inviteColumns.rows.map((row) => row.column_name);
    for (const name of ['email', 'token_hash', 'expires_at', 'revoked_at', 'used_at', 'used_by', 'code_hash', 'code_attempts', 'code_expires_at']) {
      assert.ok(inviteNames.includes(name), name);
    }
    assert.ok(!inviteNames.includes('role'));

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await applySiteAccess(client);
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* already failing */ }
      throw err;
    } finally {
      client.release();
    }
    const checks = await db.query(
      `SELECT COUNT(*)::int AS n
       FROM pg_constraint
       WHERE conrelid = 'memberships'::regclass AND contype = 'c'`
    );
    assert.strictEqual(checks.rows[0].n, 1);

    const north = (await db.query(
      `INSERT INTO accounts (name, legacy) VALUES ('North', false) RETURNING id`
    )).rows[0].id;
    const south = (await db.query(
      `INSERT INTO accounts (name, legacy) VALUES ('South', false) RETURNING id`
    )).rows[0].id;

    async function addUser(email, superadmin) {
      const { rows } = await db.query(
        `INSERT INTO users (email, verified_at, is_superadmin)
         VALUES ($1, now(), $2) RETURNING id`,
        [email, superadmin === true]
      );
      return rows[0].id;
    }
    async function addMembership(accountId, userId, role) {
      await db.query(
        `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, $3)`,
        [accountId, userId, role]
      );
    }
    async function addSite(accountId, host) {
      const { rows } = await db.query(
        `INSERT INTO sites (account_id, name, domains, public_key)
         VALUES ($1, $2, $3::text[], $4) RETURNING id`,
        [accountId, host, [host], newSiteKey()]
      );
      return rows[0].id;
    }
    async function addExperiment(accountId, siteId, name) {
      const { rows } = await db.query(
        `INSERT INTO experiments (name, url_match, status, account_id, site_id, needs_site)
         VALUES ($1, '/pricing', 'draft', $2, $3, $4) RETURNING id`,
        [name, accountId, siteId, siteId == null]
      );
      return rows[0].id;
    }

    const ownerId = await addUser('owner@north.example', false);
    const memberId = await addUser('member@north.example', false);
    const collaboratorId = await addUser('mate@north.example', false);
    const adminId = await addUser('admin@pivitlab.example', true);
    await addMembership(north, ownerId, 'owner');
    await addMembership(north, memberId, 'member');
    await addMembership(north, collaboratorId, 'collaborator');
    await addMembership(north, adminId, 'member');
    const strayId = await addUser('stray@north.example', false);
    const badMembership = await rejected(() => addMembership(north, strayId, 'editor'));
    assert.strictEqual(badMembership.code, '23514');
    const stillOwner = await db.query(
      `SELECT role FROM memberships WHERE account_id = $1 AND user_id = $2`,
      [north, ownerId]
    );
    assert.strictEqual(stillOwner.rows[0].role, 'owner');

    const shop = await addSite(north, 'shop.example');
    const blog = await addSite(north, 'blog.example');
    const otherSite = await addSite(south, 'other.example');
    const shopExperiment = await addExperiment(north, shop, 'Shop test');
    const looseExperiment = await addExperiment(north, null, 'No site yet');
    const otherExperiment = await addExperiment(south, otherSite, 'Other test');

    async function grant(siteId, userId, role, createdBy) {
      const { rows } = await db.query(
        `INSERT INTO site_grants (account_id, site_id, user_id, role, created_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [north, siteId, userId, role, createdBy || null]
      );
      return rows[0].id;
    }
    const shopGrant = await grant(shop, collaboratorId, 'editor', ownerId);
    const blogGrant = await grant(blog, collaboratorId, 'viewer', ownerId);
    await grant(shop, memberId, 'editor', ownerId);
    const duplicate = await rejected(() => grant(shop, collaboratorId, 'viewer', ownerId));
    assert.strictEqual(duplicate.code, '23505');
    const badGrant = await rejected(() => grant(blog, ownerId, 'collaborator', ownerId));
    assert.strictEqual(badGrant.code, '23514');

    const invite = await db.query(
      `INSERT INTO site_invites (account_id, email, token_hash, created_by, expires_at)
       VALUES ($1, 'ada@example.co.uk', 'hash-one', $2, now() + interval '7 days')
       RETURNING id, code_attempts, code_hash, revoked_at, used_at, used_by`,
      [north, ownerId]
    );
    assert.strictEqual(invite.rows[0].code_attempts, 0);
    assert.strictEqual(invite.rows[0].code_hash, null);
    assert.strictEqual(invite.rows[0].revoked_at, null);
    assert.strictEqual(invite.rows[0].used_at, null);
    assert.strictEqual(invite.rows[0].used_by, null);
    const duplicateToken = await rejected(() => db.query(
      `INSERT INTO site_invites (account_id, email, token_hash, expires_at)
       VALUES ($1, 'bee@example.co.uk', 'hash-one', now() + interval '7 days')`,
      [north]
    ));
    assert.strictEqual(duplicateToken.code, '23505');
    await db.query(
      `INSERT INTO site_invite_sites (site_invite_id, site_id, role)
       VALUES ($1, $2, 'editor'), ($1, $3, 'viewer')`,
      [invite.rows[0].id, shop, blog]
    );
    const duplicateChild = await rejected(() => db.query(
      `INSERT INTO site_invite_sites (site_invite_id, site_id, role)
       VALUES ($1, $2, 'viewer')`,
      [invite.rows[0].id, shop]
    ));
    assert.strictEqual(duplicateChild.code, '23505');
    const badChild = await rejected(() => db.query(
      `INSERT INTO site_invite_sites (site_invite_id, site_id, role)
       VALUES ($1, $2, 'member')`,
      [invite.rows[0].id, shop]
    ));
    assert.strictEqual(badChild.code, '23514');

    await db.query(
      `INSERT INTO access_requests (name, email, website, request_ip)
       VALUES ('Ada', 'ada@example.co.uk', 'ada.example', '127.0.0.1')`
    );
    const storedRequest = await db.query(
      `SELECT name, email, status, site_invite_id FROM access_requests WHERE email = 'ada@example.co.uk'`
    );
    assert.strictEqual(storedRequest.rows[0].name, 'Ada');
    assert.strictEqual(storedRequest.rows[0].status, null);
    assert.strictEqual(storedRequest.rows[0].site_invite_id, null);
    await db.query(
      `UPDATE access_requests SET status = 'pending', site_invite_id = $2 WHERE email = $1`,
      ['ada@example.co.uk', invite.rows[0].id]
    );
    const badStatus = await rejected(() => db.query(
      `UPDATE access_requests SET status = 'closed' WHERE email = 'ada@example.co.uk'`
    ));
    assert.strictEqual(badStatus.code, '23514');
    await db.query(`DELETE FROM site_invites WHERE id = $1`, [invite.rows[0].id]);
    const unlinked = await db.query(
      `SELECT status, site_invite_id FROM access_requests WHERE email = 'ada@example.co.uk'`
    );
    assert.strictEqual(unlinked.rows[0].status, 'pending');
    assert.strictEqual(unlinked.rows[0].site_invite_id, null);
    const children = await db.query(
      `SELECT COUNT(*)::int AS n FROM site_invite_sites WHERE site_invite_id = $1`,
      [invite.rows[0].id]
    );
    assert.strictEqual(children.rows[0].n, 0);

    function session(accountId, userId, extra) {
      return { session: Object.assign({ role: 'owner', accountId, userId }, extra || {}) };
    }

    const collaborator = await attachSiteAccess(session(north, collaboratorId));
    assert.strictEqual(collaborator.role, 'collaborator');
    assert.strictEqual(collaborator.siteGrants.length, 2);
    assert.deepStrictEqual(grantsOf(collaborator), [`${blog}:${'viewer'}`, `${shop}:${'editor'}`].sort());
    assert.strictEqual(await siteRole(collaborator, { siteId: shop }), 'editor');
    assert.strictEqual(await siteRole(collaborator, { siteId: blog }), 'viewer');
    assert.strictEqual(await siteRole(collaborator, { experimentId: shopExperiment }), 'editor');
    assert.strictEqual(await siteRole(collaborator, { experimentId: looseExperiment }), 'none');
    assert.strictEqual(await siteRole(collaborator, { siteId: otherSite }), 'none');
    assert.strictEqual(await siteRole(collaborator, { experimentId: otherExperiment }), 'none');
    assert.strictEqual(await siteRole(collaborator, {}), 'none');
    collaborator.siteGrants.push({ siteId: otherSite, role: 'editor' });
    assert.strictEqual(await siteRole(collaborator, { siteId: otherSite }), 'none');

    assert.strictEqual(await can(collaborator, 'start', { siteId: shop }), true);
    assert.strictEqual(await can(collaborator, 'pause', { experimentId: shopExperiment }), true);
    assert.strictEqual(await can(collaborator, 'create-test', { siteId: shop }), true);
    assert.strictEqual(await can(collaborator, 'edit-test', { experimentId: shopExperiment }), true);
    assert.strictEqual(await can(collaborator, 'editor', { siteId: shop }), true);
    assert.strictEqual(await can(collaborator, 'goals', { siteId: shop }), true);
    assert.strictEqual(await can(collaborator, 'preview', { siteId: shop }), true);
    assert.strictEqual(await can(collaborator, 'results', { siteId: blog }), true);
    assert.strictEqual(await can(collaborator, 'signals', { siteId: blog }), true);
    assert.strictEqual(await can(collaborator, 'start', { siteId: blog }), false);
    assert.strictEqual(await can(collaborator, 'pause', { siteId: blog }), false);
    assert.strictEqual(await can(collaborator, 'conclude', { experimentId: shopExperiment }), false);
    assert.strictEqual(await can(collaborator, 'archive', { experimentId: shopExperiment }), false);
    assert.strictEqual(await can(collaborator, 'delete', { experimentId: shopExperiment }), false);
    assert.strictEqual(await can(collaborator, 'delete-site', { siteId: shop }), false);
    assert.strictEqual(await can(collaborator, 'domains', { siteId: shop }), false);
    assert.strictEqual(await can(collaborator, 'integrations', { experimentId: shopExperiment }), false);
    assert.strictEqual(await can(collaborator, 'signals-switch', { siteId: shop }), false);
    assert.strictEqual(await can(collaborator, 'create-site'), false);
    assert.strictEqual(await can(collaborator, 'team'), false);
    assert.strictEqual(await can(collaborator, 'users'), false);
    assert.strictEqual(await can(collaborator, 'audit'), false);
    assert.strictEqual(await can(collaborator, 'plan'), false);
    assert.strictEqual(await can(collaborator, 'start', { experimentId: looseExperiment }), false);
    assert.strictEqual(await can(collaborator, 'preview', { experimentId: looseExperiment }), false);
    assert.strictEqual(await can(collaborator, 'start'), false);

    await db.query(`UPDATE site_grants SET removed_at = now() WHERE id = $1`, [blogGrant]);
    await loadSiteGrants(collaborator);
    assert.deepStrictEqual(collaborator.siteGrants, [{ siteId: shop, role: 'editor' }]);
    assert.strictEqual(await siteRole(collaborator, { siteId: blog }), 'none');
    const replacement = await grant(blog, collaboratorId, 'editor', ownerId);
    await db.query(`UPDATE site_grants SET removed_at = now() WHERE id = $1`, [replacement]);
    const renewed = await grant(blog, collaboratorId, 'viewer', ownerId);
    assert.ok(renewed);
    await loadSiteGrants(collaborator);
    assert.strictEqual(await siteRole(collaborator, { siteId: blog }), 'viewer');

    const member = await attachSiteAccess(session(north, memberId));
    assert.strictEqual(member.role, 'member');
    assert.ok(member.siteGrants.some((grant) => grant.siteId === shop && grant.role === 'editor'));
    assert.strictEqual(await siteRole(member, { siteId: shop }), 'viewer');
    assert.strictEqual(await siteRole(member, { siteId: blog }), 'viewer');
    assert.strictEqual(await siteRole(member, { experimentId: looseExperiment }), 'viewer');
    assert.strictEqual(await siteRole(member, { siteId: otherSite }), 'none');
    assert.strictEqual(await can(member, 'preview', { siteId: shop }), true);
    assert.strictEqual(await can(member, 'results', { experimentId: shopExperiment }), true);
    assert.strictEqual(await can(member, 'signals', { siteId: blog }), true);
    assert.strictEqual(await can(member, 'start', { siteId: shop }), false);
    assert.strictEqual(await can(member, 'pause', { experimentId: shopExperiment }), false);
    assert.strictEqual(await can(member, 'edit-test', { siteId: shop }), false);
    assert.strictEqual(await can(member, 'team'), false);
    assert.strictEqual(await can(member, 'users'), false);
    assert.strictEqual(await can(member, 'audit'), false);

    const owner = await attachSiteAccess(session(north, ownerId));
    assert.strictEqual(owner.role, 'owner');
    assert.strictEqual(await siteRole(owner, { siteId: shop }), 'owner');
    assert.strictEqual(await siteRole(owner, { experimentId: looseExperiment }), 'owner');
    assert.strictEqual(await siteRole(owner, { siteId: otherSite }), 'none');
    assert.strictEqual(await siteRole(owner, { experimentId: otherExperiment }), 'none');
    assert.strictEqual(await can(owner, 'start', { experimentId: shopExperiment }), true);
    assert.strictEqual(await can(owner, 'pause', { siteId: blog }), true);
    assert.strictEqual(await can(owner, 'conclude', { experimentId: looseExperiment }), true);
    assert.strictEqual(await can(owner, 'archive', { experimentId: shopExperiment }), true);
    assert.strictEqual(await can(owner, 'delete', { experimentId: shopExperiment }), true);
    assert.strictEqual(await can(owner, 'create-site'), true);
    assert.strictEqual(await can(owner, 'delete-site', { siteId: shop }), true);
    assert.strictEqual(await can(owner, 'domains', { siteId: shop }), true);
    assert.strictEqual(await can(owner, 'integrations', { siteId: shop }), true);
    assert.strictEqual(await can(owner, 'signals-switch', { siteId: shop }), true);
    assert.strictEqual(await can(owner, 'team'), true);
    assert.strictEqual(await can(owner, 'users'), true);
    assert.strictEqual(await can(owner, 'audit'), true);
    assert.strictEqual(await can(owner, 'plan'), false);
    assert.strictEqual(await can(owner, 'agencies'), false);
    assert.strictEqual(await can(owner, 'delete-site', { siteId: otherSite }), false);

    const platform = await attachSiteAccess(session(north, adminId));
    assert.strictEqual(platform.superadmin, true);
    assert.strictEqual(platform.viewAs, false);
    assert.strictEqual(await siteRole(platform, { siteId: blog }), 'owner');
    assert.strictEqual(await can(platform, 'plan'), true);
    assert.strictEqual(await can(platform, 'agencies'), true);
    assert.strictEqual(await can(platform, 'conclude', { experimentId: shopExperiment }), true);

    const support = await attachSiteAccess(session(north, adminId, { viewAsAccountId: north }));
    assert.strictEqual(support.viewAs, true);
    assert.strictEqual(support.readOnly, true);
    assert.deepStrictEqual(support.siteGrants, []);
    assert.strictEqual(await siteRole(support, { siteId: shop }), 'viewer');
    assert.strictEqual(await siteRole(support, { experimentId: looseExperiment }), 'viewer');
    assert.strictEqual(await can(support, 'preview', { siteId: shop }), true);
    assert.strictEqual(await can(support, 'start', { siteId: shop }), false);
    assert.strictEqual(await can(support, 'pause', { experimentId: shopExperiment }), false);
    assert.strictEqual(await can(support, 'team'), false);
    assert.strictEqual(await can(support, 'plan'), false);

    assert.strictEqual(await siteRole(
      { id: north, role: 'client_viewer' },
      { siteId: shop }
    ), 'none');

    const blogInvite = await db.query(
      `INSERT INTO site_invites (account_id, email, token_hash, expires_at)
       VALUES ($1, 'blog@example.co.uk', 'hash-blog', now() + interval '7 days')
       RETURNING id`,
      [north]
    );
    await db.query(
      `INSERT INTO site_invite_sites (site_invite_id, site_id, role) VALUES ($1, $2, 'editor')`,
      [blogInvite.rows[0].id, blog]
    );
    await db.query(
      `UPDATE experiments SET site_id = NULL, needs_site = true WHERE site_id = $1`,
      [blog]
    );
    await db.query(`DELETE FROM sites WHERE id = $1`, [blog]);
    const goneGrants = await db.query(
      `SELECT COUNT(*)::int AS n FROM site_grants WHERE site_id = $1`,
      [blog]
    );
    assert.strictEqual(goneGrants.rows[0].n, 0);
    const goneChildren = await db.query(
      `SELECT COUNT(*)::int AS n FROM site_invite_sites WHERE site_id = $1`,
      [blog]
    );
    assert.strictEqual(goneChildren.rows[0].n, 0);
    const inviteKept = await db.query(
      `SELECT id FROM site_invites WHERE id = $1`,
      [blogInvite.rows[0].id]
    );
    assert.strictEqual(inviteKept.rows.length, 1);
    const shopStill = await db.query(`SELECT role FROM site_grants WHERE id = $1`, [shopGrant]);
    assert.strictEqual(shopStill.rows[0].role, 'editor');

    await db.query(
      `UPDATE memberships SET removed_at = now() WHERE account_id = $1 AND user_id = $2`,
      [north, collaboratorId]
    );
    const removed = await attachSiteAccess(session(north, collaboratorId));
    assert.strictEqual(removed, null);
    const legacyStill = await db.query(
      `SELECT m.role
       FROM memberships m
       JOIN accounts a ON a.id = m.account_id
       WHERE a.legacy IS TRUE`
    );
    assert.strictEqual(legacyStill.rows[0].role, 'owner');

    console.log('site access db tests passed');
  } finally {
    await db.pool.end();
    await pg.dropDatabase(dbName);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
