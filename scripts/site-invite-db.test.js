// Site invites: two sites, join, grants, and the old invite paths.
// British English, and pivitlab stays lowercase.
const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const pg = require('./test-postgres');

function request(server, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : JSON.stringify(body);
    const { port } = server.address();
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: urlPath,
      headers: Object.assign(
        { 'user-agent': 'Mozilla/5.0 (compatible; pivitlab-check)' },
        payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}
      ),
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

function tokenFrom(link) {
  return new URL(link).searchParams.get('token');
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function sessionFor(fields) {
  return Object.assign({
    regenerate(cb) { cb(); },
    save(cb) { if (cb) cb(); },
    destroy(cb) { if (cb) cb(); },
  }, fields || {});
}

function appFor(session) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = session;
    next();
  });
  const access = require('../src/routes/access-requests');
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/invites', require('../src/routes/invites'));
  app.use('/api/access-requests', access);
  app.use('/api/access-requests', access.reviewRouter);
  app.use('/api/access-requests', access.adminRouter);
  app.use('/api/account/members', require('../src/routes/members'));
  const siteInvites = require('../src/routes/site-invites');
  app.use('/api/account/site-invites', siteInvites);
  app.use('/api/account/site-grants', siteInvites.grants);
  app.use('/api/sites', require('../src/routes/setup').sitesRouter);
  app.use('/api/experiments', require('../src/routes/conclusion').ownerRouter);
  app.use('/api/experiments', require('../src/routes/experiments'));
  app.use(express.static(require('path').join(__dirname, '../public')));
  return app;
}

function listen(session) {
  const app = appFor(session);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function idsOf(list) {
  return (list || []).map((row) => row.id);
}

async function main() {
  const admin = await pg.connectAdmin();
  if (!admin) {
    console.log('site invite db tests skipped: postgres not reachable');
    return;
  }
  const dbName = 'pivit_site_invite_' + Date.now().toString(36);
  await pg.createDatabase(admin, dbName);
  await admin.end();

  process.env.DATABASE_URL = pg.databaseUrl(dbName);
  process.env.NODE_ENV = 'test';
  process.env.HOST_SCOPING = 'transition';
  process.env.SESSION_SECRET = 'site-invite-session-secret-32chars';
  process.env.APP_ORIGIN = 'https://pivitlab.test';
  delete process.env.POSTMARK_SERVER_TOKEN;
  delete process.env.ADMIN_API_KEY;
  delete process.env.PIVIT_TENANCY_FAULT;

  const db = require('../src/db');
  const { migrate } = require('../src/db/migrate');
  const { takeLastLoggedEmail } = require('../src/mailer');
  const { VIEW_ONLY_MESSAGE } = require('../src/membership-access');
  const { OWNER_ONLY_MESSAGE } = require('../src/site-access');
  const { newSiteKey } = require('../src/db/tenancy');
  const { CODE_INVALID, CODE_LOCKED, INVITE_INVALID } = require('../src/account-invite');

  const servers = [];
  try {
    await migrate();
    takeLastLoggedEmail();

    const heclr = await db.query(`SELECT id FROM accounts WHERE legacy IS TRUE`);
    const heclrId = heclr.rows[0].id;
    const adminUser = await db.query(`SELECT id FROM users WHERE email = 'info@heclr.com'`);
    const adminId = adminUser.rows[0].id;
    const heclrSite = await db.query(`SELECT id FROM sites WHERE account_id = $1 LIMIT 1`, [heclrId]);
    const heclrSiteId = heclrSite.rows[0].id;

    const north = await db.query(
      `INSERT INTO accounts (name, legacy) VALUES ('Northwind', false) RETURNING id`
    );
    const northId = north.rows[0].id;

    async function addUser(email, superadmin) {
      const { rows } = await db.query(
        `INSERT INTO users (email, verified_at, is_superadmin) VALUES ($1, now(), $2) RETURNING id`,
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
    async function addSite(name, host) {
      const { rows } = await db.query(
        `INSERT INTO sites (account_id, name, domains, public_key, verified_at)
         VALUES ($1, $2, $3::text[], $4, now()) RETURNING id`,
        [northId, name, [host], newSiteKey()]
      );
      return rows[0].id;
    }
    async function addExperiment(name, siteId) {
      const { rows } = await db.query(
        `INSERT INTO experiments
           (name, url_match, status, account_id, site_id, goals, goals_scope, goals_migrated)
         VALUES ($1, '/page', 'draft', $2, $3, '[]'::jsonb, 'shared', true)
         RETURNING id`,
        [name, northId, siteId]
      );
      return rows[0].id;
    }

    const ownerId = await addUser('owner@northwind.test');
    const memberId = await addUser('member@northwind.test');
    const mateId = await addUser('mate@northwind.test');
    await addMembership(northId, ownerId, 'owner');
    await addMembership(northId, memberId, 'member');
    await addMembership(northId, mateId, 'collaborator');

    const shopId = await addSite('Shop', 'shop.example');
    const blogId = await addSite('Blog', 'blog.example');
    const otherId = await addSite('Other', 'other.example');
    const shopExperiment = await addExperiment('Shop page', shopId);
    const blogExperiment = await addExperiment('Blog page', blogId);
    const otherExperiment = await addExperiment('Other page', otherId);
    await db.query(
      `INSERT INTO site_grants (account_id, site_id, user_id, role, created_by)
       VALUES ($1, $2, $3, 'viewer', $4)`,
      [northId, blogId, mateId, ownerId]
    );

    const accountsBefore = (await db.query(`SELECT COUNT(*)::int AS n FROM accounts`)).rows[0].n;

    const owner = await listen(sessionFor({ role: 'owner', userId: ownerId, accountId: northId, customer: true }));
    const member = await listen(sessionFor({ role: 'owner', userId: memberId, accountId: northId, customer: true }));
    const mate = await listen(sessionFor({ role: 'owner', userId: mateId, accountId: northId, customer: true }));
    const platform = await listen(sessionFor({
      role: 'owner', userId: adminId, accountId: heclrId, customer: false, superadmin: true,
    }));
    const anon = await listen(sessionFor({}));
    servers.push(owner, member, mate, platform, anon);

    const memberCreate = await request(member, 'POST', '/api/account/site-invites', {
      email: 'ada@example.co.uk',
      sites: [{ site_id: shopId, role: 'editor' }],
      send: false,
    });
    assert.strictEqual(memberCreate.status, 403, memberCreate.text);
    assert.strictEqual(memberCreate.json.error, VIEW_ONLY_MESSAGE);

    const mateCreate = await request(mate, 'POST', '/api/account/site-invites', {
      email: 'ada@example.co.uk',
      sites: [{ site_id: shopId, role: 'editor' }],
      send: false,
    });
    assert.strictEqual(mateCreate.status, 404, mateCreate.text);

    const signedOut = await request(anon, 'POST', '/api/account/site-invites', {
      email: 'ada@example.co.uk',
      sites: [{ site_id: shopId, role: 'editor' }],
    });
    assert.strictEqual(signedOut.status, 401, signedOut.text);

    const foreign = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'foreign@example.co.uk',
      sites: [
        { site_id: shopId, role: 'editor' },
        { site_id: heclrSiteId, role: 'viewer' },
      ],
      send: false,
    });
    assert.strictEqual(foreign.status, 404, foreign.text);
    assert.strictEqual(foreign.json.error, 'no site found with that id');
    const foreignRows = await db.query(`SELECT COUNT(*)::int AS n FROM site_invites WHERE email = 'foreign@example.co.uk'`);
    assert.strictEqual(foreignRows.rows[0].n, 0);

    const badRole = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'ada@example.co.uk',
      sites: [{ site_id: shopId, role: 'owner' }],
      send: false,
    });
    assert.strictEqual(badRole.status, 400, badRole.text);

    const created = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'Ada@Example.co.uk',
      sites: [
        { site_id: shopId, role: 'editor' },
        { site_id: blogId, role: 'viewer' },
      ],
      send: true,
    });
    assert.strictEqual(created.status, 201, created.text);
    assert.strictEqual(created.json.emailed, true);
    assert.strictEqual(created.json.invite.email, 'ada@example.co.uk');
    assert.strictEqual(created.json.invite.sites.length, 2);
    assert.ok(created.json.link.startsWith('https://pivitlab.test/join.html?token='));
    assert.ok(!created.text.includes('token_hash'));
    const token = tokenFrom(created.json.link);
    const stored = await db.query(
      `SELECT token_hash, account_id FROM site_invites WHERE id = $1`,
      [created.json.invite.id]
    );
    assert.strictEqual(stored.rows[0].token_hash, sha256(token));
    assert.notStrictEqual(stored.rows[0].token_hash, token);
    assert.strictEqual(stored.rows[0].account_id, northId);
    const mailed = takeLastLoggedEmail();
    assert.strictEqual(mailed.tag, 'site-invite');
    assert.strictEqual(mailed.to, 'ada@example.co.uk');
    assert.ok(mailed.subject.includes('Northwind'));
    assert.ok(mailed.subject.includes('pivitlab'));
    assert.ok(!mailed.subject.includes('Pivitlab'));
    assert.ok(mailed.text.includes('Shop: Edit') || mailed.text.includes('Edit on Shop'));
    assert.ok(mailed.text.includes('Blog: View'));
    assert.ok(mailed.text.includes('does not create a new agency'));
    assert.strictEqual((await db.query(`SELECT COUNT(*)::int AS n FROM accounts`)).rows[0].n, accountsBefore);

    const duplicate = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'ada@example.co.uk',
      sites: [{ site_id: shopId, role: 'viewer' }],
      send: false,
    });
    assert.strictEqual(duplicate.status, 400, duplicate.text);

    const listed = await request(owner, 'GET', '/api/account/site-invites');
    assert.strictEqual(listed.status, 200, listed.text);
    assert.ok(listed.json.invites.some((row) => row.id === created.json.invite.id && row.sites.length === 2));
    const memberList = await request(member, 'GET', '/api/account/site-invites');
    assert.strictEqual(memberList.status, 404, memberList.text);

    const preview = await request(anon, 'GET', '/api/auth/join?token=' + encodeURIComponent(token));
    assert.strictEqual(preview.status, 200, preview.text);
    assert.strictEqual(preview.json.agency_name, 'Northwind');
    assert.strictEqual(preview.json.email, 'ada@example.co.uk');
    assert.strictEqual(preview.json.role, undefined);
    const previewRoles = preview.json.sites.map((site) => `${site.name}:${site.role}`).sort();
    assert.deepStrictEqual(previewRoles, ['Blog:viewer', 'Shop:editor']);

    const page = await request(anon, 'GET', '/join.html?token=' + encodeURIComponent(token));
    assert.strictEqual(page.status, 200, page.text);
    assert.ok(page.text.includes('Join this agency'));
    assert.ok(page.text.includes('pivitlab'));
    assert.ok(!page.text.includes('Pivitlab'));

    const wrongInvite = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'wrong@example.co.uk',
      sites: [{ site_id: shopId, role: 'viewer' }],
      send: false,
    });
    assert.strictEqual(wrongInvite.status, 201, wrongInvite.text);
    const wrongToken = tokenFrom(wrongInvite.json.link);
    const wrongSent = await request(anon, 'POST', '/api/auth/join', { token: wrongToken });
    assert.strictEqual(wrongSent.status, 200, wrongSent.text);
    assert.strictEqual(wrongSent.json.code_sent, true);
    const wrongMail = takeLastLoggedEmail();
    assert.strictEqual(wrongMail.tag, 'site-join-code');
    const wrongCode = (wrongMail.text.match(/\b(\d{6})\b/) || [])[1];
    const wrongHash = await db.query(`SELECT code_hash FROM site_invites WHERE id = $1`, [wrongInvite.json.invite.id]);
    assert.strictEqual(wrongHash.rows[0].code_hash, sha256(wrongCode));
    assert.notStrictEqual(wrongHash.rows[0].code_hash, wrongCode);
    const bogus = wrongCode === '111111' ? '222222' : '111111';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const bad = await request(anon, 'POST', '/api/auth/join', { token: wrongToken, code: bogus });
      assert.strictEqual(bad.status, 401, bad.text);
      assert.strictEqual(bad.json.error, attempt === 5 ? CODE_LOCKED : CODE_INVALID);
    }
    const locked = await request(anon, 'POST', '/api/auth/join', { token: wrongToken, code: wrongCode });
    assert.strictEqual(locked.status, 401, locked.text);
    assert.strictEqual(locked.json.error, CODE_LOCKED);
    const wrongUser = await db.query(`SELECT id FROM users WHERE email = 'wrong@example.co.uk'`);
    assert.strictEqual(wrongUser.rows.length, 0);

    const expiring = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'expired@example.co.uk',
      sites: [{ site_id: shopId, role: 'editor' }],
      send: false,
    });
    assert.strictEqual(expiring.status, 201, expiring.text);
    await db.query(
      `UPDATE site_invites SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [expiring.json.invite.id]
    );
    const expiredPreview = await request(anon, 'GET', '/api/auth/join?token=' + encodeURIComponent(tokenFrom(expiring.json.link)));
    assert.strictEqual(expiredPreview.status, 400, expiredPreview.text);
    assert.strictEqual(expiredPreview.json.error, INVITE_INVALID);
    const expiredAccept = await request(anon, 'POST', '/api/auth/join', {
      token: tokenFrom(expiring.json.link),
      code: '123456',
    });
    assert.strictEqual(expiredAccept.status, 400, expiredAccept.text);

    const doomed = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'doomed@example.co.uk',
      sites: [{ site_id: blogId, role: 'viewer' }],
      send: false,
    });
    assert.strictEqual(doomed.status, 201, doomed.text);
    const resentFirst = await request(owner, 'POST', `/api/account/site-invites/${doomed.json.invite.id}/resend`);
    assert.strictEqual(resentFirst.status, 200, resentFirst.text);
    assert.strictEqual(resentFirst.json.emailed, true);
    assert.strictEqual(resentFirst.json.resent, true);
    const resentMail = takeLastLoggedEmail();
    assert.strictEqual(resentMail.tag, 'site-invite');
    const oldToken = tokenFrom(doomed.json.link);
    const newToken = tokenFrom(resentFirst.json.link);
    assert.notStrictEqual(oldToken, newToken);
    const oldPreview = await request(anon, 'GET', '/api/auth/join?token=' + encodeURIComponent(oldToken));
    assert.strictEqual(oldPreview.status, 400, oldPreview.text);
    const newPreview = await request(anon, 'GET', '/api/auth/join?token=' + encodeURIComponent(newToken));
    assert.strictEqual(newPreview.status, 200, newPreview.text);
    const cooled = await request(owner, 'POST', `/api/account/site-invites/${doomed.json.invite.id}/resend`);
    assert.strictEqual(cooled.status, 400, cooled.text);
    const revoked = await request(owner, 'POST', `/api/account/site-invites/${doomed.json.invite.id}/revoke`);
    assert.strictEqual(revoked.status, 200, revoked.text);
    const revokedPreview = await request(anon, 'GET', '/api/auth/join?token=' + encodeURIComponent(newToken));
    assert.strictEqual(revokedPreview.status, 400, revokedPreview.text);
    const stillThere = await db.query(`SELECT revoked_at FROM site_invites WHERE id = $1`, [doomed.json.invite.id]);
    assert.ok(stillThere.rows[0].revoked_at);

    const sent = await request(anon, 'POST', '/api/auth/join', { token });
    assert.strictEqual(sent.status, 200, sent.text);
    assert.strictEqual(sent.json.code_sent, true);
    const codeMail = takeLastLoggedEmail();
    assert.strictEqual(codeMail.tag, 'site-join-code');
    assert.ok(codeMail.text.includes('Northwind'));
    const code = (codeMail.text.match(/\b(\d{6})\b/) || [])[1];
    assert.ok(code);
    const joined = await request(anon, 'POST', '/api/auth/join', { token, code });
    assert.strictEqual(joined.status, 200, joined.text);
    assert.deepStrictEqual(joined.json, { role: 'owner' });
    assert.strictEqual((await db.query(`SELECT COUNT(*)::int AS n FROM accounts`)).rows[0].n, accountsBefore);
    const ada = await db.query(
      `SELECT u.id, m.role
       FROM users u
       JOIN memberships m ON m.user_id = u.id AND m.account_id = $1 AND m.removed_at IS NULL
       WHERE u.email = 'ada@example.co.uk'`,
      [northId]
    );
    assert.strictEqual(ada.rows.length, 1);
    assert.strictEqual(ada.rows[0].role, 'collaborator');
    const adaGrants = await db.query(
      `SELECT s.name, g.role
       FROM site_grants g
       JOIN sites s ON s.id = g.site_id
       WHERE g.user_id = $1 AND g.removed_at IS NULL
       ORDER BY s.name`,
      [ada.rows[0].id]
    );
    assert.deepStrictEqual(adaGrants.rows, [
      { name: 'Blog', role: 'viewer' },
      { name: 'Shop', role: 'editor' },
    ]);
    const used = await db.query(`SELECT used_at, code_hash FROM site_invites WHERE id = $1`, [created.json.invite.id]);
    assert.ok(used.rows[0].used_at);
    assert.strictEqual(used.rows[0].code_hash, null);
    const again = await request(anon, 'POST', '/api/auth/join', { token, code });
    assert.strictEqual(again.status, 400, again.text);

    const adaServer = await listen(sessionFor({
      role: 'owner', userId: ada.rows[0].id, accountId: northId, customer: true,
    }));
    servers.push(adaServer);
    const adaSites = await request(adaServer, 'GET', '/api/sites');
    assert.strictEqual(adaSites.status, 200, adaSites.text);
    assert.deepStrictEqual(idsOf(adaSites.json.sites).sort(), [shopId, blogId].sort());
    const adaMe = await request(adaServer, 'GET', '/api/auth/me');
    assert.strictEqual(adaMe.json.membership, 'collaborator');
    assert.deepStrictEqual(
      adaMe.json.site_grants.map((row) => `${row.site_id}:${row.role}`).sort(),
      [`${blogId}:viewer`, `${shopId}:editor`].sort()
    );
    const shopGet = await request(adaServer, 'GET', `/api/experiments/${shopExperiment}`);
    assert.strictEqual(shopGet.status, 200, shopGet.text);
    const shopPatch = await request(adaServer, 'PATCH', `/api/experiments/${shopExperiment}/details`, {
      name: 'Shop renamed',
      url_match: '/page',
    });
    assert.strictEqual(shopPatch.status, 200, shopPatch.text);
    assert.strictEqual(shopPatch.json.name, 'Shop renamed');
    const blogGet = await request(adaServer, 'GET', `/api/experiments/${blogExperiment}`);
    assert.strictEqual(blogGet.status, 200, blogGet.text);
    const blogPatch = await request(adaServer, 'PATCH', `/api/experiments/${blogExperiment}/details`, {
      name: 'Blog renamed',
      url_match: '/page',
    });
    assert.strictEqual(blogPatch.status, 403, blogPatch.text);
    assert.strictEqual(blogPatch.json.error, VIEW_ONLY_MESSAGE);
    const otherGet = await request(adaServer, 'GET', `/api/experiments/${otherExperiment}`);
    assert.strictEqual(otherGet.status, 404, otherGet.text);
    const conclude = await request(adaServer, 'POST', `/api/experiments/${shopExperiment}/conclusion`, {});
    assert.strictEqual(conclude.status, 403, conclude.text);
    assert.strictEqual(conclude.json.error, OWNER_ONLY_MESSAGE);
    const adaTeam = await request(adaServer, 'POST', '/api/account/site-invites', {
      email: 'nope@example.co.uk',
      sites: [{ site_id: shopId, role: 'editor' }],
    });
    assert.strictEqual(adaTeam.status, 404, adaTeam.text);
    const blogName = await db.query(`SELECT name FROM experiments WHERE id = $1`, [blogExperiment]);
    assert.strictEqual(blogName.rows[0].name, 'Blog page');

    const memberInvite = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'member@northwind.test',
      sites: [{ site_id: shopId, role: 'editor' }],
      send: false,
    });
    assert.strictEqual(memberInvite.status, 201, memberInvite.text);
    const memberToken = tokenFrom(memberInvite.json.link);
    const memberCodeSent = await request(anon, 'POST', '/api/auth/join', { token: memberToken });
    assert.strictEqual(memberCodeSent.status, 200, memberCodeSent.text);
    const memberCode = (takeLastLoggedEmail().text.match(/\b(\d{6})\b/) || [])[1];
    const memberJoined = await request(anon, 'POST', '/api/auth/join', { token: memberToken, code: memberCode });
    assert.strictEqual(memberJoined.status, 200, memberJoined.text);
    const memberRole = await db.query(
      `SELECT role FROM memberships WHERE account_id = $1 AND user_id = $2`,
      [northId, memberId]
    );
    assert.strictEqual(memberRole.rows[0].role, 'member');
    const memberGrant = await db.query(
      `SELECT role FROM site_grants WHERE user_id = $1 AND site_id = $2 AND removed_at IS NULL`,
      [memberId, shopId]
    );
    assert.strictEqual(memberGrant.rows[0].role, 'editor');
    assert.strictEqual((await db.query(`SELECT COUNT(*)::int AS n FROM accounts`)).rows[0].n, accountsBefore);

    const raised = await request(owner, 'POST', '/api/account/site-invites', {
      email: 'mate@northwind.test',
      sites: [{ site_id: blogId, role: 'editor' }],
      send: false,
    });
    assert.strictEqual(raised.status, 201, raised.text);
    const raisedToken = tokenFrom(raised.json.link);
    await request(anon, 'POST', '/api/auth/join', { token: raisedToken });
    const raisedCode = (takeLastLoggedEmail().text.match(/\b(\d{6})\b/) || [])[1];
    const raisedJoin = await request(anon, 'POST', '/api/auth/join', { token: raisedToken, code: raisedCode });
    assert.strictEqual(raisedJoin.status, 200, raisedJoin.text);
    const mateRole = await db.query(
      `SELECT role FROM memberships WHERE account_id = $1 AND user_id = $2 AND removed_at IS NULL`,
      [northId, mateId]
    );
    assert.strictEqual(mateRole.rows[0].role, 'collaborator');
    const mateGrant = await db.query(
      `SELECT role FROM site_grants WHERE user_id = $1 AND site_id = $2 AND removed_at IS NULL`,
      [mateId, blogId]
    );
    assert.strictEqual(mateGrant.rows.length, 1);
    assert.strictEqual(mateGrant.rows[0].role, 'editor');

    const grantId = (await db.query(
      `SELECT id FROM site_grants WHERE user_id = $1 AND site_id = $2 AND removed_at IS NULL`,
      [ada.rows[0].id, blogId]
    )).rows[0].id;
    const same = await request(owner, 'PATCH', `/api/account/site-grants/${grantId}`, { role: 'viewer' });
    assert.strictEqual(same.status, 200, same.text);
    assert.strictEqual(same.json.changed, false);
    const changed = await request(owner, 'PATCH', `/api/account/site-grants/${grantId}`, { role: 'editor' });
    assert.strictEqual(changed.status, 200, changed.text);
    assert.strictEqual(changed.json.changed, true);
    assert.strictEqual(changed.json.grant.role, 'editor');
    const memberChange = await request(member, 'PATCH', `/api/account/site-grants/${grantId}`, { role: 'viewer' });
    assert.strictEqual(memberChange.status, 403, memberChange.text);
    const removedBlog = await request(owner, 'DELETE', `/api/account/site-grants/${grantId}`);
    assert.strictEqual(removedBlog.status, 200, removedBlog.text);
    assert.strictEqual(removedBlog.json.removed, true);
    const shopGrantId = (await db.query(
      `SELECT id FROM site_grants WHERE user_id = $1 AND site_id = $2 AND removed_at IS NULL`,
      [ada.rows[0].id, shopId]
    )).rows[0].id;
    const removedShop = await request(owner, 'DELETE', `/api/account/site-grants/${shopGrantId}`);
    assert.strictEqual(removedShop.status, 200, removedShop.text);
    const adaStill = await db.query(
      `SELECT role, removed_at FROM memberships WHERE account_id = $1 AND user_id = $2`,
      [northId, ada.rows[0].id]
    );
    assert.strictEqual(adaStill.rows[0].role, 'collaborator');
    assert.strictEqual(adaStill.rows[0].removed_at, null);
    const emptySites = await request(adaServer, 'GET', '/api/sites');
    assert.strictEqual(emptySites.status, 200, emptySites.text);
    assert.deepStrictEqual(emptySites.json.sites, []);
    const emptyKnown = await request(adaServer, 'GET', `/api/experiments/${shopExperiment}`);
    assert.strictEqual(emptyKnown.status, 404, emptyKnown.text);
    const emptyMe = await request(adaServer, 'GET', '/api/auth/me');
    assert.strictEqual(emptyMe.status, 200, emptyMe.text);
    assert.strictEqual(emptyMe.json.membership, 'collaborator');
    assert.deepStrictEqual(emptyMe.json.site_grants, []);
    const signIn = await request(anon, 'POST', '/api/auth/email', { email: 'ada@example.co.uk' });
    assert.strictEqual(signIn.status, 200, signIn.text);
    const signMail = takeLastLoggedEmail();
    const signCode = (signMail.text.match(/\b(\d{6})\b/) || [])[1];
    const signed = await request(anon, 'POST', '/api/auth/code', { email: 'ada@example.co.uk', code: signCode });
    assert.strictEqual(signed.status, 200, signed.text);
    assert.deepStrictEqual(signed.json, { role: 'owner' });

    const agencyInvite = await request(owner, 'POST', '/api/account/members/invites', {
      email: 'legacy@example.co.uk',
      role: 'member',
      send: false,
    });
    assert.strictEqual(agencyInvite.status, 201, agencyInvite.text);
    const agencyToken = tokenFrom(agencyInvite.json.link);
    const agencyPreview = await request(anon, 'GET', '/api/auth/join?token=' + encodeURIComponent(agencyToken));
    assert.strictEqual(agencyPreview.status, 200, agencyPreview.text);
    assert.strictEqual(agencyPreview.json.agency_name, 'Northwind');
    assert.strictEqual(agencyPreview.json.role, 'member');
    assert.strictEqual(agencyPreview.json.sites, undefined);
    const agencySent = await request(anon, 'POST', '/api/auth/join', { token: agencyToken });
    assert.strictEqual(agencySent.status, 200, agencySent.text);
    const agencyMail = takeLastLoggedEmail();
    assert.strictEqual(agencyMail.tag, 'agency-join-code');
    const agencyCode = (agencyMail.text.match(/\b(\d{6})\b/) || [])[1];
    const agencyJoined = await request(anon, 'POST', '/api/auth/join', { token: agencyToken, code: agencyCode });
    assert.strictEqual(agencyJoined.status, 200, agencyJoined.text);
    const legacyUser = await db.query(
      `SELECT m.role FROM users u
       JOIN memberships m ON m.user_id = u.id AND m.account_id = $1
       WHERE u.email = 'legacy@example.co.uk'`,
      [northId]
    );
    assert.strictEqual(legacyUser.rows[0].role, 'member');
    const legacyGrants = await db.query(
      `SELECT COUNT(*)::int AS n FROM site_grants g
       JOIN users u ON u.id = g.user_id
       WHERE u.email = 'legacy@example.co.uk'`
    );
    assert.strictEqual(legacyGrants.rows[0].n, 0);
    assert.strictEqual((await db.query(`SELECT COUNT(*)::int AS n FROM accounts`)).rows[0].n, accountsBefore);

    const codeInvite = await request(platform, 'POST', '/api/invites', { note: 'old code' });
    assert.strictEqual(codeInvite.status, 201, codeInvite.text);
    assert.ok(codeInvite.json.code.startsWith('pivit-'));
    const signup = await request(anon, 'POST', '/api/auth/signup', {
      email: 'code@example.co.uk',
      website: 'https://code.example',
      invite_code: codeInvite.json.code,
    });
    assert.strictEqual(signup.status, 200, signup.text);
    const signupMail = takeLastLoggedEmail();
    assert.strictEqual(signupMail.tag, 'signup-link');
    const signupToken = new URL((signupMail.text.match(/https:\/\/\S+/) || [])[0]).searchParams.get('token');
    const magic = await request(anon, 'POST', '/api/auth/magic', { token: signupToken });
    assert.strictEqual(magic.status, 200, magic.text);
    assert.deepStrictEqual(magic.json, { role: 'owner' });
    const coded = await db.query(
      `SELECT a.name, m.role
       FROM users u
       JOIN memberships m ON m.user_id = u.id AND m.removed_at IS NULL
       JOIN accounts a ON a.id = m.account_id
       WHERE u.email = 'code@example.co.uk'`
    );
    assert.strictEqual(coded.rows.length, 1);
    assert.strictEqual(coded.rows[0].role, 'owner');
    assert.strictEqual(coded.rows[0].name, 'code.example');
    assert.strictEqual((await db.query(`SELECT COUNT(*)::int AS n FROM accounts`)).rows[0].n, accountsBefore + 1);

    await db.query(
      `INSERT INTO access_requests (name, email, website) VALUES
         ('Ada North', 'ask@example.co.uk', 'ask.example'),
         ('Bea North', 'bea@example.co.uk', 'bea.example'),
         ('Cleo', 'cleo@example.co.uk', 'cleo.example'),
         ('Dee', 'dee@example.co.uk', 'dee.example')`
    );
    const requests = await db.query(`SELECT id, email FROM access_requests`);
    const byEmail = new Map(requests.rows.map((row) => [row.email, row.id]));

    const ownerForeign = await request(owner, 'POST', `/api/access-requests/${byEmail.get('cleo@example.co.uk')}/approve`, {
      site_id: heclrSiteId,
      role: 'editor',
    });
    assert.strictEqual(ownerForeign.status, 404, ownerForeign.text);
    const cleo = await db.query(`SELECT status, site_invite_id FROM access_requests WHERE email = 'cleo@example.co.uk'`);
    assert.strictEqual(cleo.rows[0].status, null);
    assert.strictEqual(cleo.rows[0].site_invite_id, null);

    takeLastLoggedEmail();
    const approved = await request(owner, 'POST', `/api/access-requests/${byEmail.get('ask@example.co.uk')}/approve`, {
      site_id: shopId,
      role: 'editor',
    });
    assert.strictEqual(approved.status, 201, approved.text);
    assert.strictEqual(approved.json.request.status, 'approved');
    assert.ok(approved.json.request.site_invite_id);
    assert.strictEqual(approved.json.emailed, true);
    assert.strictEqual(approved.json.invite.email, 'ask@example.co.uk');
    assert.strictEqual(approved.json.invite.sites[0].role, 'editor');
    const approveMail = takeLastLoggedEmail();
    assert.strictEqual(approveMail.tag, 'site-invite');
    assert.strictEqual(approveMail.to, 'ask@example.co.uk');
    const memberApprove = await request(member, 'POST', `/api/access-requests/${byEmail.get('bea@example.co.uk')}/approve`, {
      site_id: shopId,
      role: 'viewer',
    });
    assert.strictEqual(memberApprove.status, 403, memberApprove.text);
    const mateDecline = await request(mate, 'POST', `/api/access-requests/${byEmail.get('bea@example.co.uk')}/decline`);
    assert.strictEqual(mateDecline.status, 404, mateDecline.text);

    takeLastLoggedEmail();
    const declined = await request(owner, 'POST', `/api/access-requests/${byEmail.get('bea@example.co.uk')}/decline`);
    assert.strictEqual(declined.status, 200, declined.text);
    assert.strictEqual(declined.json.request.status, 'declined');
    assert.strictEqual(declined.json.request.site_invite_id, null);
    assert.strictEqual(takeLastLoggedEmail(), null);
    const declineAgain = await request(owner, 'POST', `/api/access-requests/${byEmail.get('bea@example.co.uk')}/decline`);
    assert.strictEqual(declineAgain.status, 409, declineAgain.text);

    const adminApproved = await request(platform, 'POST', `/api/access-requests/${byEmail.get('cleo@example.co.uk')}/approve`, {
      site_id: blogId,
      role: 'viewer',
    });
    assert.strictEqual(adminApproved.status, 201, adminApproved.text);
    assert.strictEqual(adminApproved.json.request.status, 'approved');
    const adminInvite = await db.query(
      `SELECT account_id FROM site_invites WHERE id = $1`,
      [adminApproved.json.request.site_invite_id]
    );
    assert.strictEqual(adminInvite.rows[0].account_id, northId);
    takeLastLoggedEmail();

    const oldPath = await request(platform, 'POST', `/api/access-requests/${byEmail.get('dee@example.co.uk')}/invite`);
    assert.strictEqual(oldPath.status, 201, oldPath.text);
    assert.ok(oldPath.json.code.startsWith('pivit-'));
    const dee = await db.query(`SELECT status, invite_id, site_invite_id FROM access_requests WHERE email = 'dee@example.co.uk'`);
    assert.ok(dee.rows[0].invite_id);
    assert.strictEqual(dee.rows[0].site_invite_id, null);
    assert.strictEqual(dee.rows[0].status, null);

    const audit = await db.query(
      `SELECT action, detail FROM audit_log
       WHERE account_id = $1
         AND action IN (
           'site_invite_created', 'site_invite_resent', 'site_invite_revoked', 'site_invite_accepted',
           'site_grant_created', 'site_grant_changed', 'site_grant_removed',
           'access_request_approved', 'access_request_declined'
         )`,
      [northId]
    );
    const actions = new Set(audit.rows.map((row) => row.action));
    for (const action of [
      'site_invite_created',
      'site_invite_resent',
      'site_invite_revoked',
      'site_invite_accepted',
      'site_grant_created',
      'site_grant_changed',
      'site_grant_removed',
      'access_request_approved',
      'access_request_declined',
    ]) {
      assert.ok(actions.has(action), action);
    }
    const approvedAudit = audit.rows.find((row) => row.action === 'access_request_approved' && row.detail.email === 'ask@example.co.uk');
    assert.strictEqual(approvedAudit.detail.site_id, shopId);
    assert.strictEqual(approvedAudit.detail.role, 'editor');
    const declinedAudit = audit.rows.find((row) => row.action === 'access_request_declined');
    assert.strictEqual(declinedAudit.detail.email, 'bea@example.co.uk');
    assert.strictEqual(declinedAudit.detail.site_id, null);
    assert.strictEqual(declinedAudit.detail.role, null);
    const createdAudit = audit.rows.find((row) => row.action === 'site_invite_created' && row.detail.email === 'ada@example.co.uk');
    assert.strictEqual(createdAudit.detail.sites.length, 2);
    assert.ok(createdAudit.detail.sites.every((site) => site.site_id && site.role));

    console.log('site invite db tests passed');
  } finally {
    for (const server of servers) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (db.pool) await db.pool.end();
    await pg.dropDatabase(dbName);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
