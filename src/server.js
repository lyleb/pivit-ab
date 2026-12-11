require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const db = require('./db');
const { migrate } = require('./db/migrate');
const { runLegacyDataWipe } = require('./wipe-legacy-data');
const { reconcileStripeMode } = require('./billing-mode');
const sessionMiddleware = require('./session');
const { sessionLifetime } = require('./session-lifetime');
const { personAccess } = require('./person-state');
const { csrfMiddleware } = require('./csrf');

const { hostScopingMode } = require('./host-scope');
const { configuredAppOrigin, publicAppOrigin, sendPublicConfig, canonicalHtmlMiddleware, legacyLegalRedirect } = require('./app-origin');
const { robotsTagMiddleware, sendRobotsTxt, sendSitemap } = require('./robots');
const { hostHitMiddleware } = require('./host-hits');
const { backfillExperimentGoals } = require('./goals');
const { hstsMiddleware } = require('./hsts');
const { PUBLIC_ERROR } = require('./public-error');
const experimentsRouter = require('./routes/experiments');
const eventsRouter = require('./routes/events');
const signalsRouter = require('./routes/signals');
const resultsRouter = require('./routes/results');
const { router: goalsRouter } = require('./routes/goals');
const selectorCheckRouter = require('./routes/selector-check');
const authRouter = require('./routes/auth');
const clientsRouter = require('./routes/clients');
const clientRouter = require('./routes/client');
const editorRouter = require('./routes/editor');
const hostHitsRouter = require('./routes/host-hits');
const invitesRouter = require('./routes/invites');
const accessRequestsRouter = require('./routes/access-requests');
const auditRouter = require('./routes/audit');
const peopleRouter = require('./routes/people');
const membersRouter = require('./routes/members');
const siteInvitesRouter = require('./routes/site-invites');
const { setupRouter, sitesRouter } = require('./routes/setup');
const ga4AdminRouter = require('./routes/ga4-admin');
const agenciesRouter = require('./routes/agencies');
const webhooksRouter = require('./routes/webhooks');
const { handleStripeWebhook } = require('./routes/stripe-webhook');
const billingRouter = require('./routes/billing');
const billingAdminRouter = require('./routes/billing-admin');
const { sendOwnerPage } = require('./owner-page');
const { sendLandingPage } = require('./landing');
const reviewRouter = require('./routes/review-requests');
const { ownerRouter: conclusionOwnerRouter, noticesRouter } = require('./routes/conclusion');
const { startSnapshotScheduler } = require('./snapshot-schedule');
const { startSignalsScheduler } = require('./signals-schedule');

const app = express();
// Railway (like most hosts) sits behind a reverse proxy. Without this, Express
// never sees the connection as "secure" (it only sees the proxy's internal HTTP
// hop), so a cookie flagged secure: true would silently never get set — and
// req.ip (used for the login throttle) would show the proxy's IP for everyone.
app.set('trust proxy', 1);

// noindex on every response except the public landing page (/) and
// /sitemap.xml. The dashboard, client portal, snippet, /api and /health
// stay noindexed. See src/robots.js. Does not change caching or CORS.
app.use(robotsTagMiddleware);

// HSTS on every HTTPS response (pages, /snippet, /api, /health). See src/hsts.js.
app.use(hstsMiddleware());

// origin: true reflects whatever site is actually calling (rather than a fixed
// wildcard '*'), and credentials: true allows it — both are required together
// because navigator.sendBeacon (used to log view/conversion events) always sends
// requests in credentialed mode, and CORS forbids pairing that with a wildcard
// Access-Control-Allow-Origin. This still permits the snippet on ANY client site,
// it's just no longer a literal '*' in the response header.
app.use(cors({ origin: true, credentials: true }));
// Stripe signs the raw body. This must run before express.json() parses it.
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), handleStripeWebhook);
app.use(express.json());
app.use(sessionMiddleware);
app.use(sessionLifetime);
app.use(personAccess);
app.use(csrfMiddleware);
// Count snippet and public API hits without delaying the response. /health
// and /robots.txt are excluded inside the middleware. A counter failure is
// logged and ignored.
app.use(hostHitMiddleware);

// editor.js is only loaded for an editing session. no-store stops a cached
// copy from keeping an old variant id. The live snippet (ab.js) stays on the
// static handler's default caching — do not set no-store for all of /snippet.
app.use('/snippet/editor.js', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
// device-preview.js is only loaded for a device preview. no-store stops a
// cached shell from framing the page without running the variant's JavaScript.
app.use('/snippet/device-preview.js', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Leave the HTML crawlable so Google can read the landing page, and the
// noindex on every other page. Disallow: / would stop that. /api, /snippet
// and /owner stay disallowed. The sitemap lists only /. See src/robots.js.
app.get('/robots.txt', sendRobotsTxt);
app.get('/sitemap.xml', sendSitemap);
// Unlisted owner-password page. Not a file under public/, so /owner.html is
// not served. Not linked from the sign-in page.
app.get('/owner', sendOwnerPage);
// Logged-out visitors get the landing page. Owners and customers are sent
// to the dashboard (/index.html). Client sessions go to /client.html.
// Registered before the static files so / is not the dashboard.
app.get('/', sendLandingPage);

// /privacy.html and /legal.html permanently move to /privacy and /terms.
// Registered before the static files so the old pages are not served.
app.use(legacyLegalRedirect);

// Fills in <link rel="canonical"> from APP_ORIGIN (else https://pivitlab.com)
// before the static handler can send the file unchanged.
app.use(canonicalHtmlMiddleware);

// Same sample-size functions the plan API uses. The dashboard's More info
// examples call them in the browser, so there is one copy of the maths.
app.get('/plan.js', (req, res) => {
  res.type('application/javascript');
  res.sendFile(path.join(__dirname, 'plan.js'));
});

// Serve the built snippet + the admin dashboard as static files
app.use('/snippet', express.static(path.join(__dirname, '../snippet')));
app.use(express.static(path.join(__dirname, '../public')));

app.use('/api/auth', authRouter);
app.use('/api/invites', invitesRouter);
app.use('/api/access-requests', accessRequestsRouter);
app.use('/api/access-requests', accessRequestsRouter.reviewRouter);
app.use('/api/access-requests', accessRequestsRouter.adminRouter);
app.use('/api/audit', auditRouter);
app.use('/api/account/members', membersRouter);
app.use('/api/account/site-invites', siteInvitesRouter);
app.use('/api/account/site-grants', siteInvitesRouter.grants);
app.use('/api/agencies', agenciesRouter);
app.use('/api/setup', setupRouter);
app.use('/api/sites', sitesRouter);
app.use('/api/admin', peopleRouter);
app.use('/api/admin', auditRouter.adminRouter);
app.use('/api/admin', ga4AdminRouter);
app.use('/api/admin', billingAdminRouter);
app.use('/api/experiments', billingRouter);
app.use('/api/webhooks', webhooksRouter);
app.use('/api/experiments', conclusionOwnerRouter);
app.use('/api/experiments', experimentsRouter);
app.use('/api/notices', noticesRouter);
app.use('/api/event', eventsRouter);
app.use('/api/signals', signalsRouter);
app.use('/api/results', resultsRouter);
app.use('/api/goals', goalsRouter);
app.use('/api/selector-check', selectorCheckRouter);
app.use('/api/clients', clientsRouter);
app.use('/api/client', clientRouter);
app.use('/api/review-requests', reviewRouter);
app.use('/api/editor', editorRouter);
app.use('/api/host-hits', hostHitsRouter);

// Public origin for the snippet tag and the viewer login link. APP_ORIGIN
// when that is valid. In development a missing or invalid value is
// http://127.0.0.1:<port>. The request Host is not used. Does not redirect
// or change how /snippet, /api, or /health are served.
app.get('/api/config', sendPublicConfig);

app.get('/health', (req, res) => res.json({ ok: true }));

// Safety net: catch anything that slips past a route's own try/catch instead
// of returning a raw HTML stack trace (or, for a truly unhandled rejection,
// crashing the whole process — see the process-level handlers below).
app.use((err, req, res, next) => {
  const path = req.path || '';
  // A sendBeacon body that is not JSON is a bad payload, not a server fault.
  if (path.startsWith('/api/signals') && err && (err.type === 'entity.parse.failed' || err.status === 400)) {
    return res.status(400).json({ error: 'invalid json' });
  }
  console.error('Unhandled route error:', err);
  if (path.startsWith('/api/client') || path.startsWith('/api/auth')) {
    return res.status(500).json({ error: PUBLIC_ERROR });
  }
  res.status(500).json({ error: 'internal error', detail: err.message });
});

// Last-resort safety net. Route handlers should all have their own try/catch,
// but if something still throws outside of that, log it rather than let Node's
// default behaviour (crashing the process — the cause of the 502s we saw) kick in.
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
process.on('uncaughtException', (err) => console.error('Uncaught exception:', err));

// Auto-migrate on startup. Version 000 is schema.sql. Later versions run once
// inside a transaction. A failure rolls that version back and stops the
// process, so a bad migration cannot serve traffic against a half-changed
// database. Roll the deploy back; the previous release still matches the data.
async function runMigrations() {
  try {
    const applied = await migrate();
    if (applied.length === 0) console.log('Database schema is up to date.');
  } catch (err) {
    console.error('Migration on startup failed:', err);
    process.exit(1);
  }
}

async function logHostScoping() {
  const configured = (process.env.HOST_SCOPING || '').trim();
  const mode = hostScopingMode();
  if (configured && configured.toLowerCase() !== mode) {
    console.warn(`HOST_SCOPING=${configured} is not recognised; using ${mode}.`);
  }
  console.log(`HOST_SCOPING=${mode}`);
  try {
    const { rows } = await db.query(
      `SELECT id, name, status
       FROM experiments
       WHERE status IN ('running', 'paused')
         AND cardinality(allowed_hosts) = 0
       ORDER BY created_at`
    );
    if (rows.length === 0) return;
    console.warn(`${rows.length} running or paused experiment(s) have no site domain:`);
    rows.forEach((row) => console.warn(`  ${row.status} ${row.id} ${row.name}`));
  } catch (err) {
    console.error('Could not list experiments with no site domain:', err.message);
  }
}

function logAppOrigin() {
  const value = publicAppOrigin();
  if (configuredAppOrigin()) console.log(`APP_ORIGIN=${value}`);
}

const PORT = process.env.PORT || 3000;
logAppOrigin();
runMigrations().then(async () => {
  // One-off wipe of legacy test data. It runs only when PIVIT_WIPE_CONFIRM
  // is the exact token, and only once. A failure rolls back and the server
  // still listens. See docs/WIPE_LEGACY_DATA.md.
  try {
    await runLegacyDataWipe();
  } catch (err) {
    console.error('legacy wipe failed:', err);
  }
  // Sandbox Stripe ids are dropped when the secret key's mode changes.
  // No key leaves the rows alone. A failure here does not stop the server;
  // the next boot tries again, and a missing customer is replaced on use.
  try {
    await reconcileStripeMode();
  } catch (err) {
    console.error('[billing] Stripe mode check failed:', err);
  }
  try {
    const migrated = await backfillExperimentGoals();
    if (migrated) console.log(`Migrated goals for ${migrated} experiment(s).`);
  } catch (err) {
    console.error('Goal migration failed:', err);
  }
  await logHostScoping();
  app.listen(PORT, () => {
    console.log(`AB platform running on port ${PORT}`);
    startSnapshotScheduler();
    startSignalsScheduler();
  });
});
