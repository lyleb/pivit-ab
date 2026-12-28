const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { publicServerError, PUBLIC_ERROR } = require('../src/public-error');

const login = fs.readFileSync(path.join(__dirname, '../public/login.html'), 'utf8');
assert.ok(login.includes('Forgot password?'));
assert.ok(login.includes('Contact the person who gave you access'));
assert.ok(!login.includes('Create your agency'));
assert.ok(!login.includes('Got an invite code from pivitlab?'));
assert.ok(!login.includes('invite-action'));
assert.ok(!login.includes('/signup.html'));
assert.ok(login.includes('Email me a sign-in link'));
assert.ok(login.includes('Viewing results for a company? Viewer login →'));
assert.ok(login.includes("mode === 'client' ? 'Viewer' : 'Sign in'"));
assert.ok(login.includes("mode === 'client' ? 'pivitlab — Viewer' : 'pivitlab — Log in'"));
assert.ok(login.includes('href="/login.html?role=client"'));
assert.ok(login.includes('Use the username and password your agency gave you.'));
assert.ok(login.includes("requested === 'client' ? 'client' : 'email'"));
assert.ok(!login.includes('class="mode-switch"'));
assert.ok(!login.includes('>Client login</button>'));
assert.ok(!login.includes('Owner password'));
assert.ok(!login.includes('Owner login'));
assert.ok(!login.includes('/owner'));
assert.ok(!login.includes('The owner password is managed in your hosting settings.'));
assert.ok(!login.includes('ADMIN_API_KEY'));
assert.ok(!/railway/i.test(login));

const checkEmail = fs.readFileSync(path.join(__dirname, '../public/check-email.html'), 'utf8');
const sentLine = "If that address can be used, we've sent a link.";
const noEmailHint = 'No email? You need a pivitlab agency first. Ask for an invite, or use the address you signed up with.';
assert.ok(checkEmail.includes(sentLine));
assert.strictEqual(checkEmail.split(noEmailHint).length - 1, 1);
assert.ok(checkEmail.indexOf(sentLine) < checkEmail.indexOf(noEmailHint));
assert.ok(checkEmail.includes("if (purpose === 'signup')"));
assert.ok(!checkEmail.includes('sent.textContent = `We\'ve sent a link to ${email}`'));

const ownerPage = fs.readFileSync(path.join(__dirname, '../src/pages/owner.html'), 'utf8');
assert.ok(ownerPage.includes('Fallback password. Day to day, sign in by email at info@heclr.com.'));
assert.ok(ownerPage.includes('This password is kept in your hosting settings. pivitlab cannot reset it.'));
assert.ok(!ownerPage.includes('Once email sign-in is set up'));
assert.ok(ownerPage.includes("fetch('/api/auth/login'"));
assert.ok(ownerPage.includes('noindex, nofollow'));
assert.ok(ownerPage.includes('https://pivitlab.com/owner'));
assert.ok(!ownerPage.includes('ADMIN_API_KEY'));
assert.ok(!/railway/i.test(ownerPage));

const clientHtml = fs.readFileSync(path.join(__dirname, '../public/client.html'), 'utf8');
assert.ok(clientHtml.includes('Something went wrong loading your results'));
assert.ok(!clientHtml.includes('data.detail'));
assert.ok(!clientHtml.includes('ADMIN_API_KEY'));
assert.ok(!/railway/i.test(clientHtml));

const adminHtml = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
assert.ok(!adminHtml.includes('ADMIN_API_KEY'));
assert.ok(!/railway/i.test(adminHtml));
assert.ok(adminHtml.includes('Draft saved.'));
assert.ok(!adminHtml.includes('Plan saved'));
assert.ok(adminHtml.includes('Save as draft'));
assert.ok(adminHtml.includes('Test traffic tools'));
assert.ok(adminHtml.includes('>Danger zone</h2>'));
assert.ok(!adminHtml.includes('id="settings-status"'));
assert.ok(adminHtml.includes('Sample-size plan saved.'));
assert.ok(adminHtml.includes('Next: review the experiment, then start it.'));
assert.ok(adminHtml.includes('You signed in with the owner password. Day to day, sign in by email at info@heclr.com. This password is only the fallback.'));
assert.ok(!adminHtml.includes('Once email sign-in is set up'));
assert.ok(adminHtml.includes('id="emergency-dismiss"'));
assert.ok(adminHtml.includes('Support view: see another agency read-only. Every view is logged.'));
assert.ok(adminHtml.includes('id="role-badge"'));
assert.ok(adminHtml.includes('UI.roleBadgeLabel'));
assert.ok(adminHtml.includes('href="/help.html">Help</a>'));
const navRule = adminHtml.slice(adminHtml.indexOf('.nav-item {'), adminHtml.indexOf('.nav-item:hover'));
assert.ok(navRule.includes('justify-content: center'));
const mobileNav = adminHtml.match(/\.sidebar-nav \.nav-item \{[^}]+\}/);
assert.ok(mobileNav);
assert.ok(mobileNav[0].includes('width: auto'));
assert.ok(!mobileNav[0].includes('justify-content'));
assert.ok(!adminHtml.includes('You\'re signed in with the emergency password'));
assert.ok(!adminHtml.includes('View as another account'));
assert.ok(!adminHtml.includes('id="status-value"'));
assert.ok(adminHtml.includes('id="status-archive"'));

const clientRoute = fs.readFileSync(path.join(__dirname, '../src/routes/client.js'), 'utf8');
assert.ok(!clientRoute.includes('detail:'));
assert.ok(clientRoute.includes('publicServerError'));

const auth = fs.readFileSync(path.join(__dirname, '../src/routes/auth.js'), 'utf8');
auth.split('\n').filter((line) => line.includes('.json(')).forEach((line) => {
  assert.ok(!line.includes('ADMIN_API_KEY'), line);
  assert.ok(!/railway/i.test(line), line);
  assert.ok(!line.includes('detail:'), line);
});

const logs = [];
const original = console.error;
console.error = (err) => logs.push(err);
const body = publicServerError(new Error('password authentication failed for user "postgres"'));
console.error = original;
assert.deepStrictEqual(body, { error: PUBLIC_ERROR });
assert.ok(!JSON.stringify(body).includes('postgres'));
assert.ok(!JSON.stringify(body).includes('detail'));
assert.strictEqual(logs.length, 1);

const signup = fs.readFileSync(path.join(__dirname, '../public/signup.html'), 'utf8');
assert.ok(signup.includes('<title>pivitlab — Create an agency</title>'));
assert.ok(signup.includes('<h1>Create your agency</h1>'));
assert.ok(signup.includes('Already have an agency? Sign in'));
assert.ok(!signup.includes('Create your account'));
assert.ok(!signup.includes('Create an account'));
assert.ok(!signup.includes('have an account'));

const viewerPage = clientHtml;
assert.ok(viewerPage.includes('<title>pivitlab — Viewer</title>'));
assert.ok(viewerPage.includes('>Viewer</span>'));
assert.ok(viewerPage.includes("document.title = 'pivitlab — Viewer'"));

const pinned = [
  ['public/index.html', [
    '>Viewers</button>',
    '>Viewers</h2>',
    '>Add a viewer</summary>',
    '>Create viewer</button>',
    '>Viewer (optional)</label>',
    'No viewers yet',
    'Give these to your viewer',
    'Delete this viewer login?',
    'data-label="Viewer"',
    'Viewer · ',
    '>Viewer</label>',
    'Only this viewer can see',
    'Viewers cannot see a draft',
    'Viewers will not see it',
    '>Release to viewer</button>',
    'The viewer can download it',
    'Viewers can download it',
    'A viewer asked',
    "'A viewer'",
    'Choose an agency',
    'This agency has more than one site',
    'What happened in this agency in pivitlab',
    'Only an owner of this agency',
    'Nothing has been recorded for this agency yet',
    'id="role-badge"',
  ]],
];
for (const [file, phrases] of pinned) {
  const body = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const phrase of phrases) assert.ok(body.includes(phrase), `${file} missing ${phrase}`);
}

const oldWords = [
  'Client login',
  '>Clients<',
  'Create client',
  'Add a client',
  'Create your account',
  "customer's account",
  'Choose an account',
  'this account',
  'No clients yet',
  'your client',
  'client login',
  'Release to client',
  'A client',
  'Client (optional)',
  'data-label="Client"',
  'Only this client',
  'Clients cannot',
  'Clients will not',
  'Clients can download',
  'The client can download',
  'pivitlab account',
  '>Client<',
];
const uiFiles = [
  'public/index.html',
  'public/login.html',
  'public/signup.html',
  'public/check-email.html',
  'public/client.html',
  'public/sign-in.html',
  'public/join.html',
  'public/help.html',
  'src/pages/landing.html',
];
for (const file of uiFiles) {
  const body = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const phrase of oldWords) {
    const haystack = file === 'src/pages/landing.html' && phrase === 'your client'
      ? body.replace(/your client sites/g, '')
      : body;
    assert.ok(!haystack.includes(phrase), `${file} still says ${phrase}`);
  }
  assert.ok(!body.includes('Pivitlab'), `${file} capitalises pivitlab`);
  assert.ok(!body.includes('PivitLab'), `${file} capitalises pivitlab`);
}

const ui = require('../public/admin-ui');
assert.strictEqual(ui.roleBadgeLabel({ superadmin: true }), 'Platform admin');
assert.strictEqual(ui.roleBadgeLabel({ membership: 'member' }), 'Member');
assert.strictEqual(ui.roleBadgeLabel({}), 'Owner');
assert.strictEqual(ui.roleBadgeLabel({ viewer: true }), 'Viewer');
assert.ok(ui.clientLoginUrl('https://pivitlab.com').endsWith('/login.html?role=client'));

const mail = fs.readFileSync(path.join(__dirname, '../src/auth-flow.js'), 'utf8');
assert.ok(mail.includes('Finish creating your pivitlab agency'));
assert.ok(mail.includes('create your pivitlab agency and sign in'));
assert.ok(!mail.includes('pivitlab account'));

const docs = ['README.md', 'docs/signup.md', 'docs/tenancy.md', 'docs/how-pivitlab-decides.md', 'docs/help.md'];
for (const file of docs) {
  const body = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.ok(body.includes('Platform admin') || body.includes('platform admin'), file);
  assert.ok(/[Vv]iewer/.test(body), file);
  assert.ok(/[Aa]gency/.test(body), file);
  assert.ok(!body.includes('Client login'), file);
  assert.ok(!/client login/i.test(body), file);
  assert.ok(!body.includes('Pivitlab'), file);
}

const helpPage = fs.readFileSync(path.join(__dirname, '../public/help.html'), 'utf8');
const helpDoc = fs.readFileSync(path.join(__dirname, '../docs/help.md'), 'utf8');
for (const phrase of [
  "Who's who in pivitlab",
  'The Users screen',
  'Archive or delete an agency',
  'Agency invites',
  'The Team page and Viewers',
  'How sign-in works',
  'The audit log',
  'Send to GA4',
  'Signals counts visits, top pages and sources',
  '£10 a month bolt-on',
  'experience_impression',
  'exp_variant_string',
  'Paid plan is the switch',
  'Data Layer Variable',
  'Custom Event',
  'GA4 Event',
  'Import container',
  'Do not choose Overwrite',
  'Rename conflicting',
  'Custom definitions',
  'up to 24 hours',
  'Tag Assistant',
  'gtag.js',
  'Show archived',
  'Join this agency',
  'New people are given access to a site from Team, as Edit or View. Existing agencies still have an Owner and Members.',
  'Deleted user',
  'That sign-in isn\'t available.',
  'The address does not have to change.',
  'Supported pages',
  'Hostinger',
  'This change affects 6 elements.',
  'When this appears',
  'Custom event',
  'Count dataLayer events',
  'window.pivit = window.pivit || []',
  "pivit.track('payment_complete')",
  'Only when…',
  "pivit.track('checkout_step', { step_name: 'confirmation' })",
  'step_name',
  'Funnel steps',
  'up to five goals',
  'No variant data',
  '#step-details',
  '#continue-to-details',
]) {
  assert.ok(helpPage.includes(phrase), `help.html missing ${phrase}`);
  assert.ok(helpDoc.includes(phrase), `help.md missing ${phrase}`);
}
assert.ok(!helpPage.includes('find <strong>Invite codes</strong>'));
assert.ok(!helpDoc.includes('find **Invite codes**'));
assert.ok(!helpPage.includes('can make an invite code for a new agency'));
assert.ok(!helpDoc.includes('can make an invite code for a new agency'));

console.log('copy tests passed');
