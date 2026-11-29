// Who can do what on one site, once the grants are loaded.
// Routes do not call this yet. Owner and Member checks stay where they are.
//
// After resolveSessionAccount:
//   an Owner, and a platform admin who is not in a support view, is owner
//   on every site in the agency
//   a support view is viewer on every site
//   a Member is viewer on every site
//   a collaborator is editor or viewer only on a granted site, and none
//   everywhere else. An experiment with no site is none for a collaborator
//
// A Member is a viewer here, including for team, users and the audit log.
// The screens still use today's checks. Edit may start and pause a test on
// a granted site. Conclude, archive and delete stay with an Owner, as do
// site create and delete, domains, integrations, the Signals switch, team,
// users and the audit log. Paid plan and agencies stay with a platform admin.
// The separate Viewer login (a client session) is not a site grant.

const db = require('./db');
const { resolveSessionAccount } = require('./tenant');

const ACTIONS = Object.freeze({
  start: 'start',
  pause: 'pause',
  conclude: 'conclude',
  archive: 'archive',
  delete: 'delete',
  createTest: 'create-test',
  editTest: 'edit-test',
  editor: 'editor',
  goals: 'goals',
  preview: 'preview',
  results: 'results',
  signals: 'signals',
  createSite: 'create-site',
  deleteSite: 'delete-site',
  domains: 'domains',
  integrations: 'integrations',
  signalsSwitch: 'signals-switch',
  team: 'team',
  users: 'users',
  audit: 'audit',
  plan: 'plan',
  agencies: 'agencies',
});

const VIEWER_ACTIONS = new Set([
  ACTIONS.preview,
  ACTIONS.results,
  ACTIONS.signals,
]);

const EDITOR_ACTIONS = new Set([
  ...VIEWER_ACTIONS,
  ACTIONS.start,
  ACTIONS.pause,
  ACTIONS.createTest,
  ACTIONS.editTest,
  ACTIONS.editor,
  ACTIONS.goals,
]);

const OWNER_ACTIONS = new Set([
  ...EDITOR_ACTIONS,
  ACTIONS.conclude,
  ACTIONS.archive,
  ACTIONS.delete,
  ACTIONS.createSite,
  ACTIONS.deleteSite,
  ACTIONS.domains,
  ACTIONS.integrations,
  ACTIONS.signalsSwitch,
  ACTIONS.team,
  ACTIONS.users,
  ACTIONS.audit,
]);

// These do not need a site. Every other action does.
const ACCOUNT_ACTIONS = new Set([
  ACTIONS.createSite,
  ACTIONS.team,
  ACTIONS.users,
  ACTIONS.audit,
  ACTIONS.plan,
  ACTIONS.agencies,
]);

const KNOWN_ACTIONS = new Set(Object.values(ACTIONS));

function sameId(left, right) {
  if (left == null || right == null) return false;
  return String(left).toLowerCase() === String(right).toLowerCase();
}

function cleanId(value) {
  if (value == null) return '';
  return String(value).trim();
}

function grantRole(account, siteId) {
  const grants = account && Array.isArray(account.siteGrants) ? account.siteGrants : [];
  for (const grant of grants) {
    if (!grant || !sameId(grant.siteId, siteId)) continue;
    if (grant.role === 'editor' || grant.role === 'viewer') return grant.role;
  }
  return 'none';
}

// Pure. A collaborator with no site id is none, which is also the answer for
// an experiment that has no site. This does not check that the site belongs
// to the agency: siteRole does that lookup.
function roleFor(account, siteId) {
  if (!account) return 'none';
  if (account.viewAs === true) return 'viewer';
  if (account.superadmin === true) return 'owner';
  if (account.role === 'owner') return 'owner';
  if (account.role === 'member') return 'viewer';
  if (account.role !== 'collaborator') return 'none';
  if (!siteId) return 'none';
  return grantRole(account, siteId);
}

// A support view stays a viewer even if the caller passes owner. Paid plan
// and agencies look at the account, not at the site role.
function allows(account, role, action) {
  if (action === ACTIONS.plan || action === ACTIONS.agencies) {
    return !!(account && account.superadmin === true && account.viewAs !== true);
  }
  const effective = account && account.viewAs === true ? 'viewer' : role;
  if (effective === 'owner') return OWNER_ACTIONS.has(action);
  if (effective === 'editor') return EDITOR_ACTIONS.has(action);
  if (effective === 'viewer') return VIEWER_ACTIONS.has(action);
  return false;
}

async function loadSiteGrants(account) {
  if (!account) return null;
  account.siteGrants = [];
  if (!account.id || !account.userId || account.viewAs === true) return account;
  const { rows } = await db.query(
    `SELECT site_id, role
     FROM site_grants
     WHERE account_id = $1
       AND user_id = $2
       AND removed_at IS NULL
     ORDER BY created_at, site_id`,
    [account.id, account.userId]
  );
  account.siteGrants = rows.map((row) => ({ siteId: row.site_id, role: row.role }));
  return account;
}

// Resolves the session account, then attaches active grants as
// account.siteGrants ({ siteId, role }). Does not run from a route.
async function attachSiteAccess(req) {
  const account = await resolveSessionAccount(req);
  if (!account) return null;
  await loadSiteGrants(account);
  if (req) req.account = account;
  return account;
}

// 'owner' | 'editor' | 'viewer' | 'none'. An id from another agency is none.
// Pass { siteId } or { experimentId }. An experiment id wins when both are set,
// so a test with no site stays none for a collaborator.
async function siteRole(account, ref) {
  if (!account || !account.id) return 'none';
  const target = ref || {};
  const experimentId = cleanId(target.experimentId);
  if (experimentId) {
    const { rows } = await db.query(
      `SELECT site_id FROM experiments WHERE id = $1 AND account_id = $2`,
      [experimentId, account.id]
    );
    if (!rows[0]) return 'none';
    return roleFor(account, rows[0].site_id);
  }
  const siteId = cleanId(target.siteId);
  if (!siteId) return 'none';
  const { rows } = await db.query(
    `SELECT id FROM sites WHERE id = $1 AND account_id = $2`,
    [siteId, account.id]
  );
  if (!rows[0]) return 'none';
  return roleFor(account, siteId);
}

async function can(account, action, ref) {
  if (typeof action !== 'string' || !KNOWN_ACTIONS.has(action)) return false;
  if (ACCOUNT_ACTIONS.has(action)) return allows(account, roleFor(account, null), action);
  return allows(account, await siteRole(account, ref), action);
}

module.exports = {
  ACTIONS,
  roleFor,
  allows,
  loadSiteGrants,
  attachSiteAccess,
  siteRole,
  can,
};
