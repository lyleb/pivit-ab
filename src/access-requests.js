// Access requests from the public landing page. Stored next to invite
// codes. Each new row emails an alert through Postmark. If that send does
// not go out, the owner home page gets a notice instead. The form stays
// off until ACCESS_REQUESTS_ENABLED is set. The privacy notice is at /privacy.

const db = require('./db');
const { normaliseEmail, customerHost, createInvite, requestIp } = require('./auth-flow');
const { recordAudit } = require('./audit');
const { hit, LIMITED_MESSAGE } = require('./rate-limit');
const { sendEmail, replyToAddress } = require('./mailer');
const { appUrl } = require('./app-origin');
const { accessRequestsEnabled } = require('./access-flag');
const { legacyAccount } = require('./tenant');

const EMAIL_LIMIT = 5;
const IP_LIMIT = 10;
const HOUR_MS = 60 * 60 * 1000;
const PLAN_LABELS = {
  diy: 'DIY — £99 per test',
  serviced: 'Fully Serviced — £399 per test',
  pack5: '5-Test Pack — £349',
  bespoke: 'Bespoke package',
  unsure: 'Not sure yet',
};
const DEFAULT_PLAN = 'unsure';

function notifyAddress() {
  const raw = String(process.env.ACCESS_REQUEST_EMAIL || '').trim();
  return raw || replyToAddress();
}

function cleanName(raw) {
  const name = String(raw || '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!name || name.length > 80) return '';
  return name;
}

function cleanPlan(raw) {
  if (raw == null) return { ok: true, plan: DEFAULT_PLAN };
  const plan = String(raw).replace(/[\u0000-\u001F\u007F]/g, '').trim().toLowerCase();
  if (!plan) return { ok: true, plan: DEFAULT_PLAN };
  if (!Object.prototype.hasOwnProperty.call(PLAN_LABELS, plan)) {
    return { ok: false };
  }
  return { ok: true, plan };
}

function planLabel(plan) {
  return PLAN_LABELS[plan] || PLAN_LABELS[DEFAULT_PLAN];
}

function alertText(row) {
  return [
    'Someone asked for access to pivitlab.',
    '',
    `Name: ${row.name}`,
    `Email: ${row.email}`,
    `Website: https://${row.website}`,
    `Option: ${planLabel(row.plan)}`,
    '',
    'Approve them onto a site from Team, as Edit or View:',
    appUrl('/index.html#team'),
    '',
    'pivitlab',
  ].join('\n');
}

function publicRequest(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    website: row.website,
    plan: row.plan || DEFAULT_PLAN,
    invite_id: row.invite_id || null,
    status: row.status || null,
    site_invite_id: row.site_invite_id || null,
    created_at: row.created_at,
  };
}

async function submitAccessRequest(req) {
  const ip = requestIp(req);
  const ipHit = await hit(`access-ip:${ip || 'unknown'}`, IP_LIMIT, HOUR_MS);
  if (!ipHit.ok) {
    return {
      ok: false,
      status: 429,
      error: LIMITED_MESSAGE,
      retryAfter: ipHit.retryAfter,
    };
  }

  const body = (req && req.body) || {};
  if (String(body.pivit_hp || '').trim()) return { ok: true, dropped: true };

  const name = cleanName(body.name);
  const email = normaliseEmail(body.email);
  const website = customerHost(body.website);
  const chosen = cleanPlan(body.plan);
  if (!name || !email || !website) {
    return { ok: false, status: 400, error: 'Enter your name, a work email and your website.' };
  }
  if (!chosen.ok) {
    return { ok: false, status: 400, error: 'Choose one of the listed options.' };
  }

  const emailHit = await hit(`access-email:${email}`, EMAIL_LIMIT, HOUR_MS);
  if (!emailHit.ok) {
    return {
      ok: false,
      status: 429,
      error: LIMITED_MESSAGE,
      retryAfter: emailHit.retryAfter,
    };
  }

  const { rows } = await db.query(
    `INSERT INTO access_requests (name, email, website, request_ip, plan)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, name, email, website, plan, created_at`,
    [name, email, website, ip, chosen.plan]
  );
  const row = rows[0];
  const delivered = await deliverAccessAlert(row);
  return { ok: true, request: row, channel: delivered };
}

async function storeAccessNotice(row) {
  const legacy = await legacyAccount();
  if (!legacy) {
    console.error('[access] no account to store the notice');
    return false;
  }
  const title = 'New access request';
  const body = `${row.name} (${row.email}) asked for access for ${row.website}. Option: ${planLabel(row.plan)}. The email was not sent. Approve them onto a site from Team.`;
  await db.query(
    `INSERT INTO owner_notices (account_id, kind, title, body)
     VALUES ($1, 'access_request', $2, $3)`,
    [legacy.id, title, body]
  );
  return true;
}

// Postmark when it accepts the message. Otherwise the request stays stored
// and the owner home page shows a notice.
async function deliverAccessAlert(row) {
  let sent = false;
  try {
    const mailed = await sendEmail({
      to: notifyAddress(),
      subject: 'New pivitlab access request',
      text: alertText(row),
      tag: 'access-request',
      buttonLabel: 'Open Team',
      href: appUrl('/index.html#team'),
    });
    sent = !!(mailed && mailed.sent);
    if (!sent && mailed && mailed.error) console.error('[access] notification email was not sent');
  } catch (err) {
    console.error('[access] notification email failed', err);
  }
  if (sent) return 'email';
  try {
    await storeAccessNotice(row);
  } catch (err) {
    console.error('[access] could not store the notice', err);
  }
  return 'notice';
}

async function listAccessRequests() {
  const { rows } = await db.query(
    `SELECT id, name, email, website, plan, invite_id, status, site_invite_id, created_at
     FROM access_requests
     ORDER BY created_at DESC
     LIMIT 200`
  );
  return rows.map(publicRequest);
}

// Still waiting for an Owner to approve or decline. A request that already
// has a site invite is not pending, even when an older invite code exists.
async function listPendingAccessRequests() {
  const { rows } = await db.query(
    `SELECT id, name, email, website, plan, invite_id, status, site_invite_id, created_at
     FROM access_requests
     WHERE site_invite_id IS NULL
       AND (status IS NULL OR status = 'pending')
     ORDER BY created_at ASC
     LIMIT 50`
  );
  return rows.map(publicRequest);
}

async function createInviteForRequest({ id, userId }) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT id, name, email, website, plan, invite_id, created_at
       FROM access_requests
       WHERE id = $1
       FOR UPDATE`,
      [id]
    );
    const row = found.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, error: 'not found' };
    }
    if (row.invite_id) {
      await client.query('COMMIT');
      return { ok: true, already: true, request: publicRequest(row) };
    }
    const note = `${row.name} · ${row.email} · ${row.website}`.slice(0, 200);
    const created = await createInvite({ userId, note, queryable: client });
    const updated = await client.query(
      `UPDATE access_requests
       SET invite_id = $1
       WHERE id = $2 AND invite_id IS NULL
       RETURNING id, name, email, website, plan, invite_id, created_at`,
      [created.invite.id, id]
    );
    if (!updated.rows[0]) {
      await client.query('ROLLBACK');
      return { ok: false, status: 409, error: 'An invite was already created for this request.' };
    }
    await recordAudit(client, {
      userId,
      actorLabel: 'superadmin',
      action: 'access_request_invite',
      targetType: 'access_request',
      targetId: id,
      detail: { invite_id: created.invite.id, hint: created.invite.hint, email: row.email },
    });
    await client.query('COMMIT');
    return {
      ok: true,
      code: created.code,
      invite: created.invite,
      request: publicRequest(updated.rows[0]),
    };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* already failing */ }
    if (err && err.code === '22P02') return { ok: false, status: 404, error: 'not found' };
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  EMAIL_LIMIT,
  IP_LIMIT,
  PLAN_LABELS,
  DEFAULT_PLAN,
  accessRequestsEnabled,
  notifyAddress,
  cleanPlan,
  planLabel,
  submitAccessRequest,
  listAccessRequests,
  listPendingAccessRequests,
  createInviteForRequest,
};
