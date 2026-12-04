// Who can do what on one site, once the grants are loaded.
// Owner, Member, platform admin, support view and the client Viewer login
// keep today's checks. This gate runs only for a collaborator.
//
// After resolveSessionAccount:
//   an Owner, and a platform admin who is not in a support view, is owner
//   on every site in the agency
//   a support view is viewer on every site
//   a Member is viewer on every site
//   a collaborator is editor or viewer only on a granted site, and none
//   everywhere else. An experiment with no site is none for a collaborator
//
// Edit may start and pause a test on a granted site. Conclude, archive and
// delete stay with an Owner, as do site create and delete, domains,
// integrations, the Signals switch, clear test traffic, team, users, viewers,
// the audit log and invites. Paid plan and agencies stay with a platform admin.
// none is a 404, the same answer as another account's id. A viewer write is
// the existing view-only message. The separate Viewer login is not a site grant.

const { VIEW_ONLY_MESSAGE } = require('./membership-access');

const db = require('./db');
const { resolveSessionAccount } = require('./tenant');

const OWNER_ONLY_MESSAGE = 'Only an Owner can do that.';
const EXPERIMENT_MISSING = 'no experiment found with that id';
const SITE_MISSING = 'no site found with that id';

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
  snippetCheck: 'snippet-check',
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
  ACTIONS.snippetCheck,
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

// A platform admin keeps the access they already have, including when the
// membership row says collaborator. A support view is not a collaborator.
function isCollaborator(account) {
  return !!(
    account
    && account.role === 'collaborator'
    && account.superadmin !== true
    && account.viewAs !== true
  );
}

// null means every site in the agency. An array, possibly empty, is the
// collaborator's granted sites. An experiment with no site is not in it.
function siteLimit(account) {
  if (!isCollaborator(account)) return null;
  const ids = [];
  const grants = Array.isArray(account.siteGrants) ? account.siteGrants : [];
  for (const grant of grants) {
    if (!grant || !grant.siteId) continue;
    if (!ids.some((id) => sameId(id, grant.siteId))) ids.push(grant.siteId);
  }
  return ids;
}

// null when this person is not a collaborator. Otherwise the site role,
// which is none when the experiment has no site.
function collaboratorRole(account, siteId) {
  if (!isCollaborator(account)) return null;
  return roleFor(account, siteId);
}

function actionForStatus(status) {
  if (status === 'running') return ACTIONS.start;
  if (status === 'paused') return ACTIONS.pause;
  if (status === 'archived') return ACTIONS.archive;
  return ACTIONS.editTest;
}

function sendDenial(res, status, error) {
  res.status(status).json({ error });
  return true;
}

// Team, users, audit, agencies, invites, viewers and paid plan. A collaborator
// gets the same 404 as a missing record. Everyone else falls through.
function denyCollaboratorAccount(req, res) {
  if (!isCollaborator(req && req.account)) return false;
  return sendDenial(res, 404, 'not found');
}

// The experiment is already known to belong to this agency. none is 404.
// A viewer write uses the view-only message. An editor who cannot do this
// action is told it belongs to an Owner.
function denyCollaboratorExperiment(req, res, experiment, action) {
  const role = collaboratorRole(req && req.account, experiment && experiment.site_id);
  if (role == null) return false;
  if (role === 'none') return sendDenial(res, 404, EXPERIMENT_MISSING);
  if (allows(req.account, role, action)) return false;
  if (role === 'viewer') return sendDenial(res, 403, VIEW_ONLY_MESSAGE);
  return sendDenial(res, 403, OWNER_ONLY_MESSAGE);
}

// Conclude, archive, delete, integrations, domains, clear test traffic, and
// assigning a viewer. The experiment is visible, but the action is not.
function denyCollaboratorOwnerOnly(req, res, experiment) {
  const role = collaboratorRole(req && req.account, experiment && experiment.site_id);
  if (role == null) return false;
  if (role === 'none') return sendDenial(res, 404, EXPERIMENT_MISSING);
  if (role === 'viewer') return sendDenial(res, 403, VIEW_ONLY_MESSAGE);
  return sendDenial(res, 403, OWNER_ONLY_MESSAGE);
}

// The site is already known to belong to this agency.
function denyCollaboratorSite(req, res, siteId, action) {
  const role = collaboratorRole(req && req.account, siteId);
  if (role == null) return false;
  if (role === 'none') return sendDenial(res, 404, SITE_MISSING);
  if (allows(req.account, role, action)) return false;
  if (role === 'viewer') return sendDenial(res, 403, VIEW_ONLY_MESSAGE);
  return sendDenial(res, 403, OWNER_ONLY_MESSAGE);
}

module.exports = {
  ACTIONS,
  OWNER_ONLY_MESSAGE,
  EXPERIMENT_MISSING,
  SITE_MISSING,
  roleFor,
  allows,
  loadSiteGrants,
  attachSiteAccess,
  siteRole,
  can,
  isCollaborator,
  siteLimit,
  collaboratorRole,
  actionForStatus,
  denyCollaboratorAccount,
  denyCollaboratorExperiment,
  denyCollaboratorOwnerOnly,
  denyCollaboratorSite,
};
