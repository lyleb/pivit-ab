// An Owner invites someone onto one or more sites in the agency they already
// belong to. The link opens /join.html, the same page as an agency invite.
// It can be opened as often as you like. It is used up once the person joins,
// expires after 7 days, and can be revoked. Joining sends a 6-digit code to
// the invited address first. The code uses the same expiry, attempt limit and
// rate limits as an agency invite. Accepting creates a user when the email is
// new, and a collaborator membership when they are not already in the agency.
// It writes the site grants. It does not create an agency. An existing
// membership is left as it is, and the grants are added or raised to Edit.
// Old agency invites and invite codes are not touched here.

const crypto = require('crypto');
const db = require('./db');
const { sha256, timingSafeStringEqual } = require('./timing');
const { recordAudit } = require('./audit');
const {
  normaliseEmail,
  requestIp,
  TERMS_VERSION,
  allowLinkRequest,
  CODE_TRIES,
  RESEND_COOLDOWN_MS,
  TOKEN_TTL_MS,
} = require('./auth-flow');
const { VIEW_ONLY_MESSAGE } = require('./membership-access');
const { personClosed, SIGN_IN_CLOSED } = require('./person-state');
const { hit, LIMITED_MESSAGE } = require('./rate-limit');
const { sendEmail } = require('./mailer');
const { appUrl } = require('./app-origin');
const {
  INVITE_INVALID,
  CANNOT_INVITE,
  ALREADY_PENDING,
  EMAIL_INVALID,
  NOT_PENDING,
  EXPIRED,
  COOLDOWN,
  EMAIL_FAILED,
  JOIN_LINK_COPY,
  CODE_INVALID,
  CODE_LOCKED,
} = require('./account-invite');

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const EMAIL_LIMIT = 5;
const ACTOR_LIMIT = 20;
const IP_LIMIT = 20;
const ACCEPT_LIMIT = 20;
const PREVIEW_LIMIT = 30;
const MAX_SITES = 20;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SITES_INVALID = 'Choose Edit or View for one or more sites.';
const ROLE_INVALID = 'Choose Edit or View.';
const SITE_MISSING = 'no site found with that id';
const CODE_SEND_FAILED = "We couldn't send the email. Please try again.";
const ALREADY_DECIDED = 'That request has already been dealt with.';
const REQUEST_MISSING = 'not found';

function oneLine(value, max) {
  return String(value || '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function roleWord(role) {
  return role === 'editor' ? 'Edit' : 'View';
}

function cleanGrantRole(value) {
  const role = String(value || '').trim().toLowerCase();
  if (role === 'editor' || role === 'viewer') return role;
  return '';
}

function cleanSites(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_SITES) {
    return { error: SITES_INVALID };
  }
  const sites = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: SITES_INVALID };
    const siteId = String(item.site_id || '').trim().toLowerCase();
    const role = cleanGrantRole(item.role);
    if (!UUID_RE.test(siteId) || !role) return { error: SITES_INVALID };
    if (seen.has(siteId)) return { error: SITES_INVALID };
    seen.add(siteId);
    sites.push({ site_id: siteId, role });
  }
  return { sites };
}

function sitesBlurb(sites) {
  return (sites || []).map((site) => {
    const name = oneLine(site.name, 120) || 'A site';
    return `${name}: ${roleWord(site.role)}`;
  }).join('\n');
}

function inviteIntro(agencyName, sites) {
  const agency = oneLine(agencyName, 120) || 'an agency';
  if (sites.length === 1) {
    const site = sites[0];
    const name = oneLine(site.name, 120) || 'a site';
    return `You have been invited to join ${agency} on pivitlab, with ${roleWord(site.role)} on ${name}.`;
  }
  return `You have been invited to join ${agency} on pivitlab.\n\n${sitesBlurb(sites)}`;
}

function inviteEmailText({ agencyName, sites, link }) {
  return [
    'Hello,',
    '',
    inviteIntro(agencyName, sites),
    '',
    `Use this link to join. ${JOIN_LINK_COPY} It expires in 7 days. Joining does not create a new agency.`,
    '',
    link,
    '',
    'Press Join on that page. We\u2019ll email a 6-digit code to this address. The code lasts 15 minutes.',
    '',
    'If you did not expect this, you can ignore this email.',
    '',
    'pivitlab',
  ].join('\n');
}

function joinCodeEmailText({ agencyName, code, link }) {
  const agency = oneLine(agencyName, 120) || 'the agency';
  return [
    'Hello,',
    '',
    `Your code to join ${agency} on pivitlab is ${code}.`,
    '',
    'It lasts 15 minutes. You can try it 5 times.',
    '',
    `Enter it on the invite page. ${JOIN_LINK_COPY}`,
    '',
    link,
    '',
    'If you did not ask for this, you can ignore this email.',
    '',
    'pivitlab',
  ].join('\n');
}

function inviteLink(token) {
  return appUrl(`/join.html?token=${encodeURIComponent(token)}`);
}

function inviteOpen(row, now = Date.now()) {
  if (!row) return false;
  if (row.revoked_at) return false;
  if (row.used_at) return false;
  if (new Date(row.expires_at).getTime() <= now) return false;
  return true;
}

function publicSites(rows) {
  return (rows || []).map((row) => ({
    site_id: row.site_id,
    name: row.name,
    role: row.role,
  }));
}

function publicInvite(row, sites) {
  return {
    id: row.id,
    email: row.email,
    expires_at: row.expires_at,
    created_at: row.created_at,
    last_sent_at: row.last_sent_at || null,
    sites: publicSites(sites),
  };
}

function limitedResult(limited) {
  return {
    ok: false,
    status: 429,
    error: LIMITED_MESSAGE,
    retryAfter: limited.retryAfter,
  };
}

function notFound(error) {
  return { ok: false, status: 404, error: error || 'not found' };
}

async function limitBuckets(checks) {
  for (const check of checks) {
    const decision = await hit(check.bucket, check.limit, HOUR_MS);
    if (!decision.ok) return decision;
  }
  return { ok: true };
}

function mutationLimits(email, actorId, ip) {
  const checks = [
    { bucket: `site-invite-actor:${actorId || 'unknown'}`, limit: ACTOR_LIMIT },
    { bucket: `site-invite-ip:${ip || 'unknown'}`, limit: IP_LIMIT },
  ];
  if (email) checks.unshift({ bucket: `site-invite-email:${email}`, limit: EMAIL_LIMIT });
  return checks;
}

async function withClient(fn) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    if (!result || result.ok === false) {
      await client.query('ROLLBACK');
      return result;
    }
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* already failing */ }
    throw err;
  } finally {
    client.release();
  }
}

async function lockOwner(client, accountId, userId) {
  const actorId = String(userId || '').toLowerCase();
  if (!UUID_RE.test(String(accountId || '')) || !UUID_RE.test(actorId)) return null;
  const account = await client.query(
    `SELECT id, name FROM accounts WHERE id = $1 FOR UPDATE`,
    [accountId]
  );
  if (!account.rows[0]) return null;
  const { rows } = await client.query(
    `SELECT m.role, m.removed_at, u.email, u.suspended_at, u.deleted_at, u.is_superadmin
     FROM memberships m
     JOIN users u ON u.id = m.user_id
     WHERE m.account_id = $1 AND m.user_id = $2`,
    [accountId, actorId]
  );
  const actor = rows[0];
  if (!actor || actor.removed_at || actor.suspended_at || actor.deleted_at) return null;
  if (actor.role !== 'owner') return { viewOnly: true, email: actor.email };
  return {
    email: actor.email,
    accountName: account.rows[0].name,
    superadmin: actor.is_superadmin === true,
  };
}

async function ownedSites(client, accountId, sites) {
  const ids = sites.map((site) => site.site_id);
  const { rows } = await client.query(
    `SELECT id, name FROM sites WHERE account_id = $1 AND id = ANY($2::uuid[])`,
    [accountId, ids]
  );
  if (rows.length !== ids.length) return null;
  const byId = new Map(rows.map((row) => [String(row.id).toLowerCase(), row]));
  return sites.map((site) => ({
    site_id: site.site_id,
    role: site.role,
    name: byId.get(site.site_id).name,
  }));
}

async function inviteSites(queryable, inviteId) {
  const query = queryable.query.bind(queryable);
  const { rows } = await query(
    `SELECT s.site_id, s.role, sites.name
     FROM site_invite_sites s
     JOIN site_invites i ON i.id = s.site_invite_id
     JOIN sites ON sites.id = s.site_id AND sites.account_id = i.account_id
     WHERE s.site_invite_id = $1
     ORDER BY sites.name, s.site_id`,
    [inviteId]
  );
  return rows;
}

async function refuseClosedEmail(client, email) {
  const users = await client.query(
    `SELECT id, suspended_at, deleted_at FROM users WHERE email = $1 FOR UPDATE`,
    [email]
  );
  const user = users.rows[0];
  if (user && personClosed(user)) return { ok: false, status: 400, error: CANNOT_INVITE };
  return null;
}

function deliverInvite({ to, agencyName, sites, token }) {
  const link = inviteLink(token);
  const agency = oneLine(agencyName, 120) || 'an agency';
  return sendEmail({
    to,
    subject: `Join ${agency} on pivitlab`,
    text: inviteEmailText({ agencyName: agency, sites, link }),
    tag: 'site-invite',
    buttonLabel: 'Join',
    href: link,
  }).then((sent) => {
    if (!sent || sent.error) return { emailed: false, emailError: EMAIL_FAILED, link };
    return { emailed: sent.sent === true || sent.logged === true, emailError: null, link };
  }).catch((err) => {
    console.error('[email] site invite was not sent', err && err.message);
    return { emailed: false, emailError: EMAIL_FAILED, link };
  });
}

async function stampSent(id) {
  const { rows } = await db.query(
    `UPDATE site_invites SET last_sent_at = now() WHERE id = $1 RETURNING last_sent_at`,
    [id]
  );
  return rows[0] ? rows[0].last_sent_at : null;
}

async function insertInvite(client, { accountId, email, actorUserId, sites, token, ip, actorLabel, delivery }) {
  const pending = await client.query(
    `SELECT id FROM site_invites
     WHERE account_id = $1 AND email = $2
       AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()
     FOR UPDATE`,
    [accountId, email]
  );
  if (pending.rows[0]) return { ok: false, status: 400, error: ALREADY_PENDING };
  const inserted = await client.query(
    `INSERT INTO site_invites
       (account_id, email, token_hash, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, email, expires_at, created_at, last_sent_at, account_id`,
    [
      accountId,
      email,
      sha256(token),
      actorUserId,
      new Date(Date.now() + INVITE_TTL_MS).toISOString(),
    ]
  );
  const invite = inserted.rows[0];
  for (const site of sites) {
    await client.query(
      `INSERT INTO site_invite_sites (site_invite_id, site_id, role) VALUES ($1, $2, $3)`,
      [invite.id, site.site_id, site.role]
    );
  }
  await recordAudit(client, {
    accountId,
    userId: actorUserId,
    actorLabel,
    action: 'site_invite_created',
    targetType: 'site_invite',
    targetId: invite.id,
    detail: {
      email,
      sites: sites.map((site) => ({ site_id: site.site_id, role: site.role, name: site.name })),
      delivery: delivery === 'email' ? 'email' : 'link',
    },
    ip,
  });
  return { ok: true, invite, sites };
}

async function createSiteInvite({ accountId, actorUserId, email, sites, send, ip }) {
  const normalised = normaliseEmail(email);
  if (!normalised) return { ok: false, status: 400, error: EMAIL_INVALID };
  const cleaned = cleanSites(sites);
  if (cleaned.error) return { ok: false, status: 400, error: cleaned.error };
  const limited = await limitBuckets(mutationLimits(normalised, actorUserId, ip));
  if (!limited.ok) return limitedResult(limited);

  const token = crypto.randomBytes(32).toString('base64url');
  const created = await withClient(async (client) => {
    const owner = await lockOwner(client, accountId, actorUserId);
    if (!owner) return notFound();
    if (owner.viewOnly) return { ok: false, status: 403, error: VIEW_ONLY_MESSAGE };
    const refusal = await refuseClosedEmail(client, normalised);
    if (refusal) return refusal;
    const named = await ownedSites(client, accountId, cleaned.sites);
    if (!named) return notFound(SITE_MISSING);
    return insertInvite(client, {
      accountId,
      email: normalised,
      actorUserId,
      sites: named,
      token,
      ip,
      actorLabel: owner.email,
      delivery: send === true ? 'email' : 'link',
    }).then((row) => (row.ok ? Object.assign(row, { agencyName: owner.accountName }) : row));
  });
  if (!created || !created.ok) return created;

  let emailed = false;
  let emailError = null;
  if (send === true) {
    const mail = await deliverInvite({
      to: normalised,
      agencyName: created.agencyName,
      sites: created.sites,
      token,
    });
    emailed = mail.emailed;
    emailError = mail.emailError;
    if (emailed) created.invite.last_sent_at = await stampSent(created.invite.id);
  }
  return {
    ok: true,
    status: 201,
    invite: publicInvite(created.invite, created.sites),
    link: inviteLink(token),
    emailed,
    emailError,
  };
}

async function listSiteInvites({ accountId, actorUserId }) {
  return withClient(async (client) => {
    const owner = await lockOwner(client, accountId, actorUserId);
    if (!owner || owner.viewOnly) return notFound();
    const { rows } = await client.query(
      `SELECT id, email, expires_at, created_at, last_sent_at
       FROM site_invites
       WHERE account_id = $1
         AND used_at IS NULL
         AND revoked_at IS NULL
         AND expires_at > now()
       ORDER BY created_at DESC
       LIMIT 100`,
      [accountId]
    );
    const invites = [];
    for (const row of rows) {
      invites.push(publicInvite(row, await inviteSites(client, row.id)));
    }
    return { ok: true, status: 200, invites };
  });
}

async function loadOwnInvite(client, accountId, id) {
  if (!UUID_RE.test(String(id || ''))) return { missing: true };
  const { rows } = await client.query(
    `SELECT * FROM site_invites WHERE id = $1 AND account_id = $2 FOR UPDATE`,
    [id, accountId]
  );
  if (!rows[0]) return { missing: true };
  return { invite: rows[0] };
}

async function revokeSiteInvite({ accountId, actorUserId, inviteId, ip }) {
  const limited = await limitBuckets(mutationLimits('', actorUserId, ip));
  if (!limited.ok) return limitedResult(limited);
  return withClient(async (client) => {
    const owner = await lockOwner(client, accountId, actorUserId);
    if (!owner) return notFound();
    const loaded = await loadOwnInvite(client, accountId, inviteId);
    if (loaded.missing) return notFound();
    if (owner.viewOnly) return { ok: false, status: 403, error: VIEW_ONLY_MESSAGE };
    const invite = loaded.invite;
    if (invite.used_at || invite.revoked_at) return { ok: false, status: 400, error: NOT_PENDING };
    const sites = await inviteSites(client, invite.id);
    await client.query(`UPDATE site_invites SET revoked_at = now() WHERE id = $1`, [invite.id]);
    await recordAudit(client, {
      accountId,
      userId: actorUserId,
      actorLabel: owner.email,
      action: 'site_invite_revoked',
      targetType: 'site_invite',
      targetId: invite.id,
      detail: {
        email: invite.email,
        sites: sites.map((site) => ({ site_id: site.site_id, role: site.role, name: site.name })),
      },
      ip,
    });
    return { ok: true, status: 200, invite: { id: invite.id, email: invite.email, revoked: true } };
  });
}

async function resendSiteInvite({ accountId, actorUserId, inviteId, ip }) {
  const limited = await limitBuckets(mutationLimits('', actorUserId, ip));
  if (!limited.ok) return limitedResult(limited);
  const token = crypto.randomBytes(32).toString('base64url');
  const rotated = await withClient(async (client) => {
    const owner = await lockOwner(client, accountId, actorUserId);
    if (!owner) return notFound();
    const loaded = await loadOwnInvite(client, accountId, inviteId);
    if (loaded.missing) return notFound();
    if (owner.viewOnly) return { ok: false, status: 403, error: VIEW_ONLY_MESSAGE };
    const invite = loaded.invite;
    if (invite.used_at || invite.revoked_at) return { ok: false, status: 400, error: NOT_PENDING };
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      return { ok: false, status: 400, error: EXPIRED };
    }
    const sites = await inviteSites(client, invite.id);
    if (!sites.length) return { ok: false, status: 400, error: EXPIRED };
    if (invite.last_sent_at && Date.now() - new Date(invite.last_sent_at).getTime() < RESEND_COOLDOWN_MS) {
      return { ok: false, status: 400, error: COOLDOWN };
    }
    const emailHit = await hit(`site-invite-email:${invite.email}`, EMAIL_LIMIT, HOUR_MS);
    if (!emailHit.ok) return limitedResult(emailHit);
    const { rows } = await client.query(
      `UPDATE site_invites
       SET token_hash = $2, expires_at = $3
       WHERE id = $1
       RETURNING id, email, expires_at, created_at, last_sent_at`,
      [invite.id, sha256(token), new Date(Date.now() + INVITE_TTL_MS).toISOString()]
    );
    await recordAudit(client, {
      accountId,
      userId: actorUserId,
      actorLabel: owner.email,
      action: 'site_invite_resent',
      targetType: 'site_invite',
      targetId: invite.id,
      detail: {
        email: invite.email,
        sites: sites.map((site) => ({ site_id: site.site_id, role: site.role, name: site.name })),
      },
      ip,
    });
    return { ok: true, invite: rows[0], sites, agencyName: owner.accountName };
  });
  if (!rotated || !rotated.ok) return rotated;
  const mail = await deliverInvite({
    to: rotated.invite.email,
    agencyName: rotated.agencyName,
    sites: rotated.sites,
    token,
  });
  if (mail.emailed) rotated.invite.last_sent_at = await stampSent(rotated.invite.id);
  return {
    ok: true,
    status: 200,
    invite: publicInvite(rotated.invite, rotated.sites),
    link: inviteLink(token),
    emailed: mail.emailed,
    emailError: mail.emailError,
    resent: true,
  };
}

async function joinKind(rawToken) {
  const token = String(rawToken || '').trim();
  if (!token) return '';
  const hash = sha256(token);
  const account = await db.query(
    `SELECT 1 FROM account_invites WHERE token_hash = $1`,
    [hash]
  );
  if (account.rows[0]) return 'account';
  const site = await db.query(
    `SELECT 1 FROM site_invites WHERE token_hash = $1`,
    [hash]
  );
  if (site.rows[0]) return 'site';
  return '';
}

async function previewSiteInvite(rawToken, req) {
  const ip = requestIp(req);
  const limited = await limitBuckets([
    { bucket: `site-invite-preview:${ip || 'unknown'}`, limit: PREVIEW_LIMIT },
  ]);
  if (!limited.ok) return limitedResult(limited);
  const token = String(rawToken || '').trim();
  if (!token) return { ok: false, status: 400, error: INVITE_INVALID };
  const { rows } = await db.query(
    `SELECT i.id, i.email, i.expires_at, i.revoked_at, i.used_at, a.name AS agency_name
     FROM site_invites i
     JOIN accounts a ON a.id = i.account_id
     WHERE i.token_hash = $1`,
    [sha256(token)]
  );
  const row = rows[0];
  if (!inviteOpen(row)) return { ok: false, status: 400, error: INVITE_INVALID };
  const sites = await inviteSites(db, row.id);
  if (!sites.length) return { ok: false, status: 400, error: INVITE_INVALID };
  const user = await db.query(
    `SELECT suspended_at, deleted_at FROM users WHERE email = $1`,
    [row.email]
  );
  if (personClosed(user.rows[0])) return { ok: false, status: 401, error: SIGN_IN_CLOSED };
  return {
    ok: true,
    agencyName: row.agency_name,
    email: row.email,
    sites: publicSites(sites),
  };
}

function codeStillFresh(invite, now = Date.now()) {
  if (!invite || !invite.code_hash || !invite.code_expires_at) return false;
  return new Date(invite.code_expires_at).getTime() > now;
}

function codeSentRecently(invite, now = Date.now()) {
  if (!codeStillFresh(invite, now)) return false;
  const sentAt = new Date(invite.code_expires_at).getTime() - TOKEN_TTL_MS;
  return now - sentAt < RESEND_COOLDOWN_MS;
}

async function loadInviteByToken(token) {
  const { rows } = await db.query(
    `SELECT i.*, a.name AS agency_name
     FROM site_invites i
     JOIN accounts a ON a.id = i.account_id
     WHERE i.token_hash = $1`,
    [sha256(token)]
  );
  return rows[0] || null;
}

async function sendJoinCode(token, req) {
  const invite = await loadInviteByToken(token);
  if (!inviteOpen(invite)) return { ok: false, status: 400, error: INVITE_INVALID };
  const sites = await inviteSites(db, invite.id);
  if (!sites.length) return { ok: false, status: 400, error: INVITE_INVALID };
  const user = await db.query(
    `SELECT suspended_at, deleted_at FROM users WHERE email = $1`,
    [invite.email]
  );
  if (personClosed(user.rows[0])) return { ok: false, status: 401, error: SIGN_IN_CLOSED };
  const ip = requestIp(req);
  const limited = await allowLinkRequest(invite.email, ip);
  if (!limited.ok) return limitedResult(limited);
  if (codeSentRecently(invite)) return { ok: true, codeSent: true, email: invite.email };

  const code = crypto.randomInt(0, 1000000).toString().padStart(6, '0');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  const updated = await db.query(
    `UPDATE site_invites
     SET code_hash = $2, code_attempts = 0, code_expires_at = $3
     WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
    [invite.id, sha256(code), expiresAt]
  );
  if (!updated.rowCount) return { ok: false, status: 400, error: INVITE_INVALID };
  const agency = oneLine(invite.agency_name, 120) || 'the agency';
  const link = inviteLink(token);
  let sent;
  try {
    sent = await sendEmail({
      to: invite.email,
      subject: `Your pivitlab code to join ${agency}`,
      text: joinCodeEmailText({ agencyName: agency, code, link }),
      tag: 'site-join-code',
    });
  } catch (err) {
    console.error('[email] site join code was not sent', err && err.message);
    sent = { error: true };
  }
  if (!sent || sent.error) {
    await db.query(
      `UPDATE site_invites SET code_hash = NULL, code_expires_at = NULL WHERE id = $1`,
      [invite.id]
    );
    return { ok: false, status: 503, error: CODE_SEND_FAILED };
  }
  return { ok: true, codeSent: true, email: invite.email };
}

function grantRank(role) {
  return role === 'editor' ? 2 : 1;
}

async function writeGrants(client, { accountId, userId, sites, createdBy, actorLabel, email, ip }) {
  for (const site of sites) {
    const active = await client.query(
      `SELECT id, role FROM site_grants
       WHERE site_id = $1 AND user_id = $2 AND removed_at IS NULL
       FOR UPDATE`,
      [site.site_id, userId]
    );
    const current = active.rows[0];
    if (!current) {
      const inserted = await client.query(
        `INSERT INTO site_grants (account_id, site_id, user_id, role, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [accountId, site.site_id, userId, site.role, createdBy]
      );
      await recordAudit(client, {
        accountId,
        userId,
        actorLabel,
        action: 'site_grant_created',
        targetType: 'site_grant',
        targetId: inserted.rows[0].id,
        detail: {
          email,
          site_id: site.site_id,
          role: site.role,
          site_name: site.name,
        },
        ip,
      });
      continue;
    }
    if (grantRank(site.role) > grantRank(current.role)) {
      await client.query(`UPDATE site_grants SET role = $2 WHERE id = $1`, [current.id, site.role]);
      await recordAudit(client, {
        accountId,
        userId,
        actorLabel,
        action: 'site_grant_changed',
        targetType: 'site_grant',
        targetId: current.id,
        detail: {
          email,
          site_id: site.site_id,
          role: site.role,
          from_role: current.role,
          to_role: site.role,
          site_name: site.name,
        },
        ip,
      });
    }
  }
}

async function grantAccess(client, invite, sites, ip) {
  const account = await client.query(`SELECT id, name FROM accounts WHERE id = $1`, [invite.account_id]);
  if (!account.rows[0]) return { ok: false, status: 400, error: INVITE_INVALID };
  const existing = await client.query(
    `SELECT id, is_superadmin, suspended_at, deleted_at, verified_at
     FROM users WHERE email = $1 FOR UPDATE`,
    [invite.email]
  );
  let user = existing.rows[0];
  if (user && personClosed(user)) return { ok: false, status: 401, error: SIGN_IN_CLOSED };

  let createdUser = false;
  if (!user) {
    const inserted = await client.query(
      `INSERT INTO users (email, verified_at, terms_version, terms_accepted_at)
       VALUES ($1, now(), $2, now())
       RETURNING id, is_superadmin`,
      [invite.email, TERMS_VERSION]
    );
    user = inserted.rows[0];
    createdUser = true;
  } else if (!user.verified_at) {
    await client.query(`UPDATE users SET verified_at = now() WHERE id = $1`, [user.id]);
  }

  const membership = await client.query(
    `SELECT role, removed_at FROM memberships
     WHERE account_id = $1 AND user_id = $2
     FOR UPDATE`,
    [invite.account_id, user.id]
  );
  let rejoined = false;
  if (!membership.rows[0]) {
    await client.query(
      `INSERT INTO memberships (account_id, user_id, role) VALUES ($1, $2, 'collaborator')`,
      [invite.account_id, user.id]
    );
  } else if (membership.rows[0].removed_at) {
    await client.query(
      `UPDATE memberships SET role = 'collaborator', removed_at = NULL
       WHERE account_id = $1 AND user_id = $2`,
      [invite.account_id, user.id]
    );
    rejoined = true;
  }

  await writeGrants(client, {
    accountId: invite.account_id,
    userId: user.id,
    sites,
    createdBy: invite.created_by,
    actorLabel: invite.email,
    email: invite.email,
    ip,
  });
  await client.query(
    `UPDATE site_invites
     SET used_at = now(), used_by = $2, code_hash = NULL
     WHERE id = $1`,
    [invite.id, user.id]
  );
  await recordAudit(client, {
    accountId: invite.account_id,
    userId: user.id,
    actorLabel: invite.email,
    action: 'site_invite_accepted',
    targetType: 'site_invite',
    targetId: invite.id,
    detail: {
      email: invite.email,
      sites: sites.map((site) => ({ site_id: site.site_id, role: site.role, name: site.name })),
      created_user: createdUser,
      rejoined,
    },
    ip,
  });
  return {
    ok: true,
    userId: user.id,
    accountId: invite.account_id,
    superadmin: user.is_superadmin === true,
    email: invite.email,
  };
}

async function acceptSiteInvite(rawToken, req, rawCode) {
  const ip = requestIp(req);
  const limited = await limitBuckets([
    { bucket: `site-invite-accept:${ip || 'unknown'}`, limit: ACCEPT_LIMIT },
  ]);
  if (!limited.ok) return limitedResult(limited);
  const token = String(rawToken || '').trim();
  if (!token) return { ok: false, status: 400, error: INVITE_INVALID };
  const code = String(rawCode == null ? '' : rawCode).trim();
  if (!code) return sendJoinCode(token, req);
  if (!/^\d{6}$/.test(code)) return { ok: false, status: 401, error: CODE_INVALID };

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT * FROM site_invites WHERE token_hash = $1 FOR UPDATE`,
      [sha256(token)]
    );
    const invite = found.rows[0];
    if (!inviteOpen(invite)) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: INVITE_INVALID };
    }
    const sites = await inviteSites(client, invite.id);
    if (!sites.length) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: INVITE_INVALID };
    }
    const closed = await client.query(
      `SELECT suspended_at, deleted_at FROM users WHERE email = $1`,
      [invite.email]
    );
    if (personClosed(closed.rows[0])) {
      await client.query('ROLLBACK');
      return { ok: false, status: 401, error: SIGN_IN_CLOSED };
    }
    if (!codeStillFresh(invite) || invite.code_attempts >= CODE_TRIES) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        status: 401,
        error: invite.code_attempts >= CODE_TRIES && invite.code_hash ? CODE_LOCKED : CODE_INVALID,
      };
    }
    if (!timingSafeStringEqual(sha256(code), invite.code_hash)) {
      const attempts = invite.code_attempts + 1;
      await client.query(`UPDATE site_invites SET code_attempts = $2 WHERE id = $1`, [invite.id, attempts]);
      await client.query('COMMIT');
      return {
        ok: false,
        status: 401,
        error: attempts >= CODE_TRIES ? CODE_LOCKED : CODE_INVALID,
      };
    }
    const joined = await grantAccess(client, invite, sites, ip);
    if (!joined.ok) {
      await client.query('ROLLBACK');
      return joined;
    }
    await client.query('COMMIT');
    return joined;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* already failing */ }
    throw err;
  } finally {
    client.release();
  }
}

async function setSiteGrantRole({ accountId, actorUserId, grantId, role, ip }) {
  const clean = cleanGrantRole(role);
  if (!clean) return { ok: false, status: 400, error: ROLE_INVALID };
  if (!UUID_RE.test(String(grantId || ''))) return notFound();
  return withClient(async (client) => {
    const owner = await lockOwner(client, accountId, actorUserId);
    if (!owner) return notFound();
    if (owner.viewOnly) return { ok: false, status: 403, error: VIEW_ONLY_MESSAGE };
    const { rows } = await client.query(
      `SELECT g.id, g.site_id, g.user_id, g.role, g.removed_at, u.email, sites.name AS site_name
       FROM site_grants g
       JOIN users u ON u.id = g.user_id
       JOIN sites ON sites.id = g.site_id
       WHERE g.id = $1 AND g.account_id = $2
       FOR UPDATE OF g`,
      [grantId, accountId]
    );
    const grant = rows[0];
    if (!grant || grant.removed_at) return notFound();
    if (grant.role === clean) {
      return {
        ok: true,
        status: 200,
        grant: { id: grant.id, site_id: grant.site_id, user_id: grant.user_id, role: grant.role },
        changed: false,
      };
    }
    await client.query(`UPDATE site_grants SET role = $2 WHERE id = $1`, [grant.id, clean]);
    await recordAudit(client, {
      accountId,
      userId: actorUserId,
      actorLabel: owner.email,
      action: 'site_grant_changed',
      targetType: 'site_grant',
      targetId: grant.id,
      detail: {
        email: grant.email,
        site_id: grant.site_id,
        role: clean,
        from_role: grant.role,
        to_role: clean,
        site_name: grant.site_name,
      },
      ip,
    });
    return {
      ok: true,
      status: 200,
      grant: { id: grant.id, site_id: grant.site_id, user_id: grant.user_id, role: clean },
      changed: true,
    };
  });
}

async function removeSiteGrant({ accountId, actorUserId, grantId, ip }) {
  if (!UUID_RE.test(String(grantId || ''))) return notFound();
  return withClient(async (client) => {
    const owner = await lockOwner(client, accountId, actorUserId);
    if (!owner) return notFound();
    if (owner.viewOnly) return { ok: false, status: 403, error: VIEW_ONLY_MESSAGE };
    const { rows } = await client.query(
      `SELECT g.id, g.site_id, g.user_id, g.role, g.removed_at, u.email, sites.name AS site_name
       FROM site_grants g
       JOIN users u ON u.id = g.user_id
       JOIN sites ON sites.id = g.site_id
       WHERE g.id = $1 AND g.account_id = $2
       FOR UPDATE OF g`,
      [grantId, accountId]
    );
    const grant = rows[0];
    if (!grant || grant.removed_at) return notFound();
    await client.query(
      `UPDATE site_grants SET removed_at = now() WHERE id = $1 AND removed_at IS NULL`,
      [grant.id]
    );
    await recordAudit(client, {
      accountId,
      userId: actorUserId,
      actorLabel: owner.email,
      action: 'site_grant_removed',
      targetType: 'site_grant',
      targetId: grant.id,
      detail: {
        email: grant.email,
        site_id: grant.site_id,
        role: grant.role,
        site_name: grant.site_name,
      },
      ip,
    });
    return { ok: true, status: 200, id: grant.id, removed: true };
  });
}

function publicRequest(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    website: row.website,
    invite_id: row.invite_id || null,
    status: row.status || null,
    site_invite_id: row.site_invite_id || null,
    created_at: row.created_at,
  };
}

async function actorMayReview(client, { accountId, actorUserId, superadmin }) {
  if (!UUID_RE.test(String(actorUserId || ''))) return null;
  if (superadmin === true) {
    const { rows } = await client.query(
      `SELECT email FROM users
       WHERE id = $1 AND is_superadmin IS TRUE
         AND suspended_at IS NULL AND deleted_at IS NULL`,
      [actorUserId]
    );
    if (!rows[0]) return null;
    return { email: rows[0].email, superadmin: true };
  }
  const owner = await lockOwner(client, accountId, actorUserId);
  if (!owner || owner.viewOnly) return owner;
  return owner;
}

async function approveAccessRequest({ accountId, actorUserId, superadmin, requestId, siteId, role, ip }) {
  if (!UUID_RE.test(String(requestId || ''))) return notFound(REQUEST_MISSING);
  const clean = cleanGrantRole(role);
  if (!clean) return { ok: false, status: 400, error: ROLE_INVALID };
  const siteKey = String(siteId || '').trim().toLowerCase();
  if (!UUID_RE.test(siteKey)) return notFound(SITE_MISSING);
  const limited = await limitBuckets(mutationLimits('', actorUserId, ip));
  if (!limited.ok) return limitedResult(limited);

  const token = crypto.randomBytes(32).toString('base64url');
  const approved = await withClient(async (client) => {
    const actor = await actorMayReview(client, { accountId, actorUserId, superadmin });
    if (!actor) return notFound(REQUEST_MISSING);
    if (actor.viewOnly) return { ok: false, status: 403, error: VIEW_ONLY_MESSAGE };
    let request;
    try {
      const found = await client.query(
        `SELECT id, name, email, website, invite_id, status, site_invite_id, created_at
         FROM access_requests
         WHERE id = $1
         FOR UPDATE`,
        [requestId]
      );
      request = found.rows[0];
    } catch (err) {
      if (err && err.code === '22P02') return notFound(REQUEST_MISSING);
      throw err;
    }
    if (!request) return notFound(REQUEST_MISSING);
    if (request.status === 'approved' || request.status === 'declined' || request.site_invite_id) {
      return { ok: false, status: 409, error: ALREADY_DECIDED };
    }
    const site = await client.query(
      `SELECT id, account_id, name FROM sites WHERE id = $1`,
      [siteKey]
    );
    if (!site.rows[0]) return notFound(SITE_MISSING);
    if (!actor.superadmin && String(site.rows[0].account_id) !== String(accountId)) {
      return notFound(SITE_MISSING);
    }
    const targetAccount = site.rows[0].account_id;
    await client.query(`SELECT id FROM accounts WHERE id = $1 FOR UPDATE`, [targetAccount]);
    const email = normaliseEmail(request.email);
    if (!email) return { ok: false, status: 400, error: CANNOT_INVITE };
    const refusal = await refuseClosedEmail(client, email);
    if (refusal) return refusal;
    const emailHit = await hit(`site-invite-email:${email}`, EMAIL_LIMIT, HOUR_MS);
    if (!emailHit.ok) return limitedResult(emailHit);
    const named = [{ site_id: String(site.rows[0].id).toLowerCase(), role: clean, name: site.rows[0].name }];
    const accountName = await client.query(`SELECT name FROM accounts WHERE id = $1`, [targetAccount]);
    const inserted = await insertInvite(client, {
      accountId: targetAccount,
      email,
      actorUserId,
      sites: named,
      token,
      ip,
      actorLabel: actor.email,
      delivery: 'email',
    });
    if (!inserted.ok) return inserted;
    const updated = await client.query(
      `UPDATE access_requests
       SET status = 'approved', site_invite_id = $2
       WHERE id = $1
       RETURNING id, name, email, website, invite_id, status, site_invite_id, created_at`,
      [request.id, inserted.invite.id]
    );
    await recordAudit(client, {
      accountId: targetAccount,
      userId: actorUserId,
      actorLabel: actor.email,
      action: 'access_request_approved',
      targetType: 'access_request',
      targetId: request.id,
      detail: {
        email,
        site_id: named[0].site_id,
        role: clean,
        site_name: named[0].name,
        site_invite_id: inserted.invite.id,
      },
      ip,
    });
    return {
      ok: true,
      request: updated.rows[0],
      invite: inserted.invite,
      sites: named,
      agencyName: accountName.rows[0] ? accountName.rows[0].name : '',
    };
  });
  if (!approved || !approved.ok) return approved;
  const mail = await deliverInvite({
    to: approved.invite.email,
    agencyName: approved.agencyName,
    sites: approved.sites,
    token,
  });
  if (mail.emailed) approved.invite.last_sent_at = await stampSent(approved.invite.id);
  return {
    ok: true,
    status: 201,
    request: publicRequest(approved.request),
    invite: publicInvite(approved.invite, approved.sites),
    link: inviteLink(token),
    emailed: mail.emailed,
    emailError: mail.emailError,
  };
}

async function declineAccessRequest({ accountId, actorUserId, superadmin, requestId, ip }) {
  if (!UUID_RE.test(String(requestId || ''))) return notFound(REQUEST_MISSING);
  const limited = await limitBuckets(mutationLimits('', actorUserId, ip));
  if (!limited.ok) return limitedResult(limited);
  return withClient(async (client) => {
    const actor = await actorMayReview(client, { accountId, actorUserId, superadmin });
    if (!actor) return notFound(REQUEST_MISSING);
    if (actor.viewOnly) return { ok: false, status: 403, error: VIEW_ONLY_MESSAGE };
    let request;
    try {
      const found = await client.query(
        `SELECT id, name, email, website, invite_id, status, site_invite_id, created_at
         FROM access_requests
         WHERE id = $1
         FOR UPDATE`,
        [requestId]
      );
      request = found.rows[0];
    } catch (err) {
      if (err && err.code === '22P02') return notFound(REQUEST_MISSING);
      throw err;
    }
    if (!request) return notFound(REQUEST_MISSING);
    if (request.status === 'approved' || request.status === 'declined' || request.site_invite_id) {
      return { ok: false, status: 409, error: ALREADY_DECIDED };
    }
    const updated = await client.query(
      `UPDATE access_requests
       SET status = 'declined'
       WHERE id = $1
       RETURNING id, name, email, website, invite_id, status, site_invite_id, created_at`,
      [request.id]
    );
    await recordAudit(client, {
      accountId: accountId || null,
      userId: actorUserId,
      actorLabel: actor.email,
      action: 'access_request_declined',
      targetType: 'access_request',
      targetId: request.id,
      detail: { email: request.email, site_id: null, role: null },
      ip,
    });
    return { ok: true, status: 200, request: publicRequest(updated.rows[0]) };
  });
}

async function revokePendingSiteInvites(queryable, email, audit) {
  const source = queryable && queryable.query ? queryable : db;
  const query = source.query.bind(source);
  let rows;
  try {
    const result = await query(
      `UPDATE site_invites
       SET revoked_at = COALESCE(revoked_at, now())
       WHERE lower(email) = lower($1)
         AND used_at IS NULL
         AND revoked_at IS NULL
       RETURNING id, account_id, email`,
      [email]
    );
    rows = result.rows;
  } catch (err) {
    if (err && err.code === '42P01') return;
    throw err;
  }
  for (const row of rows) {
    const sites = await inviteSites(source, row.id);
    await recordAudit(queryable, {
      accountId: row.account_id,
      userId: audit && audit.userId,
      actorLabel: (audit && audit.actorLabel) || null,
      action: 'site_invite_revoked',
      targetType: 'site_invite',
      targetId: row.id,
      detail: {
        email: row.email,
        reason: 'user_deleted',
        sites: sites.map((site) => ({ site_id: site.site_id, role: site.role, name: site.name })),
      },
      ip: audit && audit.ip,
    });
  }
}

module.exports = {
  INVITE_TTL_MS,
  SITES_INVALID,
  ROLE_INVALID,
  SITE_MISSING,
  ALREADY_DECIDED,
  inviteEmailText,
  joinCodeEmailText,
  inviteLink,
  joinKind,
  createSiteInvite,
  listSiteInvites,
  revokeSiteInvite,
  resendSiteInvite,
  previewSiteInvite,
  acceptSiteInvite,
  setSiteGrantRole,
  removeSiteGrant,
  approveAccessRequest,
  declineAccessRequest,
  revokePendingSiteInvites,
};
