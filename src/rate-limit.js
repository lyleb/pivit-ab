// Fixed-window counters and the login lockout, stored in Postgres so a
// redeploy does not clear them and every instance shares the same counts.

const crypto = require('crypto');
const db = require('./db');

const LIMITED_MESSAGE = 'Please wait a moment and try again.';
const EVENT_WINDOW_MS = 60 * 1000;
const DEFAULT_EVENT_LIMIT = 60;
const DEFAULT_SIGNALS_LIMIT = 300;

function eventLimit() {
  const n = Number(process.env.EVENT_RATE_LIMIT);
  if (Number.isFinite(n) && n >= 1) return Math.round(n);
  return DEFAULT_EVENT_LIMIT;
}

async function hit(bucket, limit, windowMs, queryable, nowMs) {
  const query = (queryable || db).query.bind(queryable || db);
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const { rows } = await query(
    `INSERT INTO rate_limits (bucket, hits, window_start)
     VALUES ($1, 1, $2)
     ON CONFLICT (bucket) DO UPDATE
       SET hits = CASE
             WHEN rate_limits.window_start = EXCLUDED.window_start THEN rate_limits.hits + 1
             ELSE 1
           END,
           window_start = EXCLUDED.window_start,
           locked_until = NULL
     RETURNING hits`,
    [bucket, windowStart.toISOString()]
  );
  const hits = Number(rows[0].hits);
  if (hits > limit) {
    const retryAfter = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now) / 1000));
    return { ok: false, retryAfter, hits };
  }
  return { ok: true, hits };
}

// Same shape as the previous in-memory lockout: 5 failures, then 60 seconds.
// After the lock ends, one more failure locks again. Success clears the row.
async function loginLocked(bucket) {
  const { rows } = await db.query(
    `SELECT locked_until FROM rate_limits WHERE bucket = $1`,
    [bucket]
  );
  if (!rows[0] || !rows[0].locked_until) return 0;
  const until = new Date(rows[0].locked_until).getTime();
  if (until <= Date.now()) return 0;
  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}

async function loginFailure(bucket) {
  await db.query(
    `INSERT INTO rate_limits (bucket, hits, window_start, locked_until)
     VALUES ($1, 1, now(), NULL)
     ON CONFLICT (bucket) DO UPDATE SET
       hits = rate_limits.hits + 1,
       locked_until = CASE
         WHEN rate_limits.hits + 1 >= 5 THEN now() + interval '60 seconds'
         ELSE NULL
       END`,
    [bucket]
  );
}

async function loginSuccess(bucket) {
  await db.query(`DELETE FROM rate_limits WHERE bucket = $1`, [bucket]);
}

function tooMany(res, retryAfter) {
  const seconds = Math.max(1, Math.ceil(Number(retryAfter) || 1));
  res.set('Retry-After', String(seconds));
  return res.status(429).json({ error: LIMITED_MESSAGE });
}

// True when this event may be stored. A limiter error allows the event, so a
// database blip cannot drop live snippet traffic. The cap is generous: one
// browser stays well under 60 events a minute.
async function eventAllowed(ip, queryable) {
  try {
    const key = String(ip || 'unknown').slice(0, 64);
    const decision = await hit(`event-ip:${key}`, eventLimit(), EVENT_WINDOW_MS, queryable);
    return decision.ok !== false;
  } catch (err) {
    console.error('[event] rate limit check failed', err);
    return true;
  }
}

function signalsLimit() {
  const n = Number(process.env.SIGNALS_RATE_LIMIT);
  if (Number.isFinite(n) && n >= 1) return Math.round(n);
  return DEFAULT_SIGNALS_LIMIT;
}

// The bucket is a hash. The IP address itself is not stored. This bucket is
// not the A/B event bucket, so page views do not consume EVENT_RATE_LIMIT.
function signalsBucket(ip) {
  const raw = String(ip || 'unknown').slice(0, 64);
  const digest = crypto.createHash('sha256').update(`signals-ip:${raw}`).digest('hex').slice(0, 32);
  return `signals-ip:${digest}`;
}

// True when this Signals page view may be stored. A limiter error allows the
// write, matching eventAllowed. A/B test events do not call this.
async function signalsAllowed(ip, queryable) {
  try {
    const decision = await hit(signalsBucket(ip), signalsLimit(), EVENT_WINDOW_MS, queryable);
    return decision.ok !== false;
  } catch (err) {
    console.error('[signals] rate limit check failed', err);
    return true;
  }
}

module.exports = {
  LIMITED_MESSAGE,
  EVENT_WINDOW_MS,
  DEFAULT_EVENT_LIMIT,
  eventLimit,
  hit,
  loginLocked,
  loginFailure,
  loginSuccess,
  tooMany,
  eventAllowed,
  DEFAULT_SIGNALS_LIMIT,
  signalsLimit,
  signalsBucket,
  signalsAllowed,
};
