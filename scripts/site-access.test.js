// Site-access helper and migration 028. No database.
// British English, and pivitlab stays lowercase.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  ACTIONS,
  OWNER_ONLY_MESSAGE,
  roleFor,
  allows,
  isCollaborator,
  siteLimit,
  collaboratorRole,
  actionForStatus,
  denyCollaboratorAccount,
  denyCollaboratorExperiment,
  denyCollaboratorOwnerOnly,
} = require('../src/site-access');
const { VIEW_ONLY_MESSAGE } = require('../src/membership-access');

const root = path.join(__dirname, '..');
const SHOP = '11111111-1111-4111-8111-111111111111';
const BLOG = '22222222-2222-4222-8222-222222222222';

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function filesUnder(rel) {
  const dir = path.join(root, rel);
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(child));
    else found.push(child);
  }
  return found;
}

function account(extra) {
  return Object.assign({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    role: 'owner',
    userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    superadmin: false,
    viewAs: false,
    siteGrants: [],
  }, extra || {});
}

const schema = read('src/db/schema.sql');
const migrateSrc = read('src/db/migrate.js');
const migration = read('src/db/site-access.js');
const tenancy = read('src/db/tenancy.js');

assert.ok(!schema.includes('collaborator'));
assert.ok(!schema.includes('site_grants'));
assert.ok(!schema.includes('site_invites'));
assert.ok(!schema.includes('site_invite_sites'));
assert.ok(tenancy.includes("CHECK (role IN ('owner', 'member'))"));
assert.ok(!tenancy.includes('collaborator'));
assert.ok(migrateSrc.includes("{ version: '000', name: 'baseline', run: applyBaseline }"));
assert.ok(migrateSrc.includes("{ version: '028', name: 'site-access', run: applySiteAccess }"));
assert.ok(migrateSrc.indexOf("version: '027'") < migrateSrc.indexOf("version: '028'"));
assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS site_grants'));
assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS site_invites'));
assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS site_invite_sites'));
assert.ok(migration.includes("CHECK (role IN ('owner', 'member', 'collaborator'))"));
assert.ok(migration.includes("CHECK (role IN ('editor', 'viewer'))"));
assert.ok(migration.includes('token_hash TEXT NOT NULL UNIQUE'));
assert.ok(migration.includes('expires_at TIMESTAMPTZ NOT NULL'));
assert.ok(migration.includes('revoked_at TIMESTAMPTZ'));
assert.ok(migration.includes('used_at TIMESTAMPTZ'));
assert.ok(migration.includes('used_by UUID REFERENCES users(id)'));
assert.ok(migration.includes('code_hash TEXT'));
assert.ok(migration.includes('code_attempts INTEGER NOT NULL DEFAULT 0'));
assert.ok(migration.includes('code_expires_at TIMESTAMPTZ'));
assert.ok(migration.includes('CREATE UNIQUE INDEX IF NOT EXISTS site_grants_active_site_user'));
assert.ok(migration.includes('WHERE removed_at IS NULL'));
assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS status TEXT'));
assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS site_invite_id UUID'));
assert.ok(migration.includes("status IN ('pending', 'approved', 'declined')"));
assert.ok(migration.includes('ON DELETE SET NULL'));
assert.ok(!/\bINSERT\s+INTO\b/i.test(migration));
assert.ok(!/\bUPDATE\s/i.test(migration));
assert.ok(!/\bDELETE\s+FROM\b/i.test(migration));
assert.ok(!/\bTRUNCATE\b/i.test(migration));
assert.ok(!/\bDROP\s+TABLE\b/i.test(migration));
assert.ok(migration.includes('DROP CONSTRAINT'));

// Public snippet routes stay on the site key. Signed-in routes use the helper.
const stillQuiet = [
  'src/server.js',
  'src/tenant.js',
  'src/membership-access.js',
  'src/account-invite.js',
  'src/auth-flow.js',
  'src/access-requests.js',
  'src/routes/events.js',
  'src/routes/signals.js',
  'src/routes/webhooks.js',
  'src/routes/client.js',
];
for (const rel of stillQuiet) {
  const text = read(rel);
  assert.ok(!text.includes('site-access'), rel);
  assert.ok(!text.includes('site_grants'), rel);
  assert.ok(!text.includes('site_invites'), rel);
  assert.ok(!text.includes('collaborator'), rel);
}
const wired = [
  'src/middleware/auth.js',
  'src/routes/auth.js',
  'src/routes/experiments.js',
  'src/routes/conclusion.js',
  'src/routes/results.js',
  'src/routes/goals.js',
  'src/routes/selector-check.js',
  'src/routes/setup.js',
  'src/routes/host-hits.js',
  'src/routes/plan.js',
  'src/routes/test-traffic.js',
  'src/routes/members.js',
  'src/routes/clients.js',
  'src/routes/agencies.js',
  'src/routes/audit.js',
  'src/routes/review-requests.js',
];
for (const rel of wired) {
  assert.ok(read(rel).includes('site-access'), rel);
}
for (const rel of filesUnder('src/routes')) {
  assert.ok(!read(rel).includes('site_invites'), rel);
}
// The Team screen reads membership and site_grants. The word stays out of
// the page copy. Other public files still do not name either.
const dashboardFiles = new Set(['public/admin-ui.js', 'public/index.html']);
for (const rel of filesUnder('public').concat(filesUnder('snippet'))) {
  if (!/\.(js|html|css)$/.test(rel)) continue;
  if (dashboardFiles.has(rel)) continue;
  assert.ok(!read(rel).includes('collaborator'), rel);
  assert.ok(!read(rel).includes('site_grants'), rel);
}
const dashboard = read('public/index.html');
const teamCopy = dashboard.slice(dashboard.indexOf('id="page-team"'), dashboard.indexOf('id="page-users"'));
assert.ok(!teamCopy.includes('collaborator'));
assert.ok(!teamCopy.includes('site_grants'));
assert.ok(read('public/admin-ui.js').includes('site_grants'));
assert.ok(dashboard.includes('site_grants'));

const owner = account();
const member = account({ role: 'member', siteGrants: [{ siteId: SHOP, role: 'editor' }] });
const editor = account({ role: 'collaborator', siteGrants: [{ siteId: SHOP, role: 'editor' }] });
const viewer = account({ role: 'collaborator', siteGrants: [{ siteId: SHOP, role: 'viewer' }] });
const admin = account({ role: 'member', superadmin: true });
const support = account({ role: 'owner', superadmin: true, viewAs: true, siteGrants: [{ siteId: SHOP, role: 'editor' }] });

assert.strictEqual(roleFor(null, SHOP), 'none');
assert.strictEqual(roleFor(owner, SHOP), 'owner');
assert.strictEqual(roleFor(owner, null), 'owner');
assert.strictEqual(roleFor(account({ role: 'owner', siteGrants: [{ siteId: SHOP, role: 'viewer' }] }), SHOP), 'owner');
assert.strictEqual(roleFor(member, SHOP), 'viewer');
assert.strictEqual(roleFor(member, BLOG), 'viewer');
assert.strictEqual(roleFor(member, null), 'viewer');
assert.strictEqual(roleFor(admin, BLOG), 'owner');
assert.strictEqual(roleFor(admin, null), 'owner');
assert.strictEqual(roleFor(support, SHOP), 'viewer');
assert.strictEqual(roleFor(support, null), 'viewer');
assert.strictEqual(roleFor(editor, SHOP), 'editor');
assert.strictEqual(roleFor(editor, BLOG), 'none');
assert.strictEqual(roleFor(editor, null), 'none');
assert.strictEqual(roleFor(viewer, SHOP), 'viewer');
assert.strictEqual(roleFor(account({ role: 'collaborator', siteGrants: [{ siteId: SHOP, role: 'owner' }] }), SHOP), 'none');
assert.strictEqual(roleFor(account({ role: 'client_viewer' }), SHOP), 'none');
assert.strictEqual(roleFor(editor, SHOP.toUpperCase()), 'editor');

const ownerActions = {
  start: true,
  pause: true,
  conclude: true,
  archive: true,
  delete: true,
  'create-test': true,
  'edit-test': true,
  editor: true,
  goals: true,
  preview: true,
  results: true,
  signals: true,
  'snippet-check': true,
  'create-site': true,
  'delete-site': true,
  domains: true,
  integrations: true,
  'signals-switch': true,
  team: true,
  users: true,
  audit: true,
  plan: false,
  agencies: false,
  nope: false,
};
const editorActions = {
  start: true,
  pause: true,
  conclude: false,
  archive: false,
  delete: false,
  'create-test': true,
  'edit-test': true,
  editor: true,
  goals: true,
  preview: true,
  results: true,
  signals: true,
  'snippet-check': true,
  'create-site': false,
  'delete-site': false,
  domains: false,
  integrations: false,
  'signals-switch': false,
  team: false,
  users: false,
  audit: false,
  plan: false,
  agencies: false,
};
const viewerActions = {
  start: false,
  pause: false,
  conclude: false,
  archive: false,
  delete: false,
  'create-test': false,
  'edit-test': false,
  editor: false,
  goals: false,
  preview: true,
  results: true,
  signals: true,
  'snippet-check': true,
  'create-site': false,
  'delete-site': false,
  domains: false,
  integrations: false,
  'signals-switch': false,
  team: false,
  users: false,
  audit: false,
  plan: false,
  agencies: false,
};

function assertActions(who, role, expected) {
  for (const action of Object.keys(expected)) {
    assert.strictEqual(allows(who, role, action), expected[action], `${role} ${action}`);
  }
}

assertActions(owner, 'owner', ownerActions);
assertActions(editor, 'editor', editorActions);
assertActions(viewer, 'viewer', viewerActions);
for (const action of Object.keys(viewerActions)) {
  assert.strictEqual(allows(account({ role: 'collaborator' }), 'none', action), false, action);
}
assert.strictEqual(allows(admin, 'owner', 'plan'), true);
assert.strictEqual(allows(admin, 'owner', 'agencies'), true);
assert.strictEqual(allows(admin, 'owner', 'start'), true);
assert.strictEqual(allows(support, 'owner', 'plan'), false);
assert.strictEqual(allows(support, 'owner', 'agencies'), false);
assert.strictEqual(allows(support, 'owner', 'start'), false);
assert.strictEqual(allows(support, 'owner', 'pause'), false);
assert.strictEqual(allows(support, 'owner', 'conclude'), false);
assert.strictEqual(allows(support, 'owner', 'preview'), true);
assert.strictEqual(allows(support, 'owner', 'team'), false);
assert.strictEqual(allows(null, 'owner', 'plan'), false);
assert.strictEqual(ACTIONS.start, 'start');
assert.strictEqual(ACTIONS.signalsSwitch, 'signals-switch');
assert.strictEqual(ACTIONS.snippetCheck, 'snippet-check');
const { mayClearInstallNote } = require('../src/site-verify');
assert.strictEqual(mayClearInstallNote(owner, SHOP), true);
assert.strictEqual(mayClearInstallNote(editor, SHOP), true);
assert.strictEqual(mayClearInstallNote(editor, BLOG), false);
assert.strictEqual(mayClearInstallNote(viewer, SHOP), false);
assert.strictEqual(mayClearInstallNote(member, SHOP), false);
assert.strictEqual(mayClearInstallNote(support, SHOP), false);
assert.strictEqual(mayClearInstallNote(admin, SHOP), true);
assert.ok(!JSON.stringify(ACTIONS).includes('Pivitlab'));

assert.strictEqual(isCollaborator(editor), true);
assert.strictEqual(isCollaborator(viewer), true);
assert.strictEqual(isCollaborator(owner), false);
assert.strictEqual(isCollaborator(member), false);
assert.strictEqual(isCollaborator(admin), false);
assert.strictEqual(isCollaborator(support), false);
assert.deepStrictEqual(siteLimit(editor), [SHOP]);
assert.strictEqual(siteLimit(owner), null);
assert.strictEqual(siteLimit(member), null);
assert.strictEqual(collaboratorRole(editor, SHOP), 'editor');
assert.strictEqual(collaboratorRole(editor, null), 'none');
assert.strictEqual(collaboratorRole(owner, SHOP), null);
assert.strictEqual(actionForStatus('running'), 'start');
assert.strictEqual(actionForStatus('paused'), 'pause');
assert.strictEqual(actionForStatus('archived'), 'archive');
assert.strictEqual(actionForStatus('draft'), 'edit-test');

function fakeRes() {
  return {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

const hidden = fakeRes();
assert.strictEqual(denyCollaboratorExperiment({ account: editor }, hidden, { site_id: BLOG }, 'edit-test'), true);
assert.strictEqual(hidden.statusCode, 404);
const viewWrite = fakeRes();
assert.strictEqual(denyCollaboratorExperiment({ account: viewer }, viewWrite, { site_id: SHOP }, 'edit-test'), true);
assert.strictEqual(viewWrite.statusCode, 403);
assert.strictEqual(viewWrite.body.error, VIEW_ONLY_MESSAGE);
const ownerWrite = fakeRes();
assert.strictEqual(denyCollaboratorOwnerOnly({ account: editor }, ownerWrite, { site_id: SHOP }), true);
assert.strictEqual(ownerWrite.statusCode, 403);
assert.strictEqual(ownerWrite.body.error, OWNER_ONLY_MESSAGE);
const editAllowed = fakeRes();
assert.strictEqual(denyCollaboratorExperiment({ account: editor }, editAllowed, { site_id: SHOP }, 'edit-test'), false);
const planPut = read('src/routes/plan.js');
const planWrite = planPut.slice(planPut.indexOf("router.put"));
assert.ok(planWrite.includes('ACTIONS.editTest'), 'an editor saves and adopts a plan with edit-test');
assert.strictEqual(allows(editor, 'editor', ACTIONS.editTest), true);
assert.strictEqual(allows(viewer, 'viewer', ACTIONS.editTest), false);
const memberSkipped = fakeRes();
assert.strictEqual(denyCollaboratorExperiment({ account: member }, memberSkipped, { site_id: BLOG }, 'edit-test'), false);
assert.strictEqual(memberSkipped.statusCode, 0);
const accountHidden = fakeRes();
assert.strictEqual(denyCollaboratorAccount({ account: editor }, accountHidden), true);
assert.strictEqual(accountHidden.statusCode, 404);
const accountOpen = fakeRes();
assert.strictEqual(denyCollaboratorAccount({ account: member }, accountOpen), false);

console.log('site access tests passed');
