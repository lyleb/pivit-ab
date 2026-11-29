// Site invite copy and the join page. No database.
// British English, and pivitlab stays lowercase.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ui = require('../public/admin-ui.js');
const { inviteEmailText, joinCodeEmailText } = require('../src/site-invite');
const { JOIN_LINK_COPY } = require('../src/account-invite');

function read(rel) {
  return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
}

const letter = inviteEmailText({
  agencyName: 'Northwind',
  sites: [
    { name: 'Shop', role: 'editor' },
    { name: 'Blog', role: 'viewer' },
  ],
  link: 'https://pivitlab.test/join.html?token=abc',
});
assert.ok(letter.includes('join Northwind on pivitlab'));
assert.ok(letter.includes('Shop: Edit'));
assert.ok(letter.includes('Blog: View'));
assert.ok(letter.includes('https://pivitlab.test/join.html?token=abc'));
assert.ok(letter.includes('Joining does not create a new agency.'));
assert.ok(letter.includes('expires in 7 days'));
assert.ok(letter.includes(JOIN_LINK_COPY));
assert.ok(letter.includes('6-digit code'));
assert.ok(letter.includes('Press Join on that page.'));
assert.ok(letter.trim().endsWith('pivitlab'));
assert.ok(!letter.includes('Pivitlab'));
assert.ok(!letter.includes('PivitLab'));
assert.ok(!letter.includes('collaborator'));

const one = inviteEmailText({
  agencyName: 'Northwind',
  sites: [{ name: 'Shop', role: 'editor' }],
  link: 'https://pivitlab.test/join.html?token=abc',
});
assert.ok(one.includes('with Edit on Shop'));
assert.ok(!one.includes('Shop: Edit'));

const code = joinCodeEmailText({
  agencyName: 'Northwind',
  code: '123456',
  link: 'https://pivitlab.test/join.html?token=abc',
});
assert.ok(code.includes('Your code to join Northwind on pivitlab is 123456.'));
assert.ok(code.includes('15 minutes'));
assert.ok(code.includes('5 times'));
assert.ok(code.trim().endsWith('pivitlab'));
assert.ok(!code.includes('Pivitlab'));

const join = read('public/join.html');
assert.ok(join.includes('Join this agency'));
assert.ok(join.includes('grantWord'));
assert.ok(join.includes("return 'Edit'"));
assert.ok(join.includes("return 'View'"));
assert.ok(join.includes('result.data.sites'));
assert.ok(join.includes('/api/auth/join'));
assert.ok(!join.includes('collaborator'));
assert.ok(!join.includes('site_grants'));
assert.ok(!join.includes('Pivitlab'));
assert.ok(!join.includes('PivitLab'));

const flow = read('src/site-invite.js');
assert.ok(flow.includes('site-invite'));
assert.ok(flow.includes('site-join-code'));
assert.ok(flow.includes('site_invite_created'));
assert.ok(flow.includes('site_invite_resent'));
assert.ok(flow.includes('site_invite_revoked'));
assert.ok(flow.includes('site_invite_accepted'));
assert.ok(flow.includes('site_grant_created'));
assert.ok(flow.includes('site_grant_changed'));
assert.ok(flow.includes('site_grant_removed'));
assert.ok(flow.includes('access_request_approved'));
assert.ok(flow.includes('access_request_declined'));
assert.ok(flow.includes("role = 'collaborator'"));
assert.ok(!flow.includes('INSERT INTO accounts'));
assert.ok(!flow.includes('INSERT INTO sites'));

const server = read('src/server.js');
assert.ok(server.includes('/api/account/site-invites'));
assert.ok(server.includes('/api/account/site-grants'));
assert.ok(server.includes('reviewRouter'));
assert.ok(!server.includes('site_invites'));
assert.ok(!server.includes('site_grants'));

assert.strictEqual(ui.auditActionLabel('site_invite_created'), 'Created a site invite');
assert.strictEqual(ui.auditActionLabel('site_invite_resent'), 'Resent a site invite');
assert.strictEqual(ui.auditActionLabel('site_invite_revoked'), 'Revoked a site invite');
assert.strictEqual(ui.auditActionLabel('site_invite_accepted'), 'Accepted a site invite');
assert.strictEqual(ui.auditActionLabel('site_grant_created'), 'Granted site access');
assert.strictEqual(ui.auditActionLabel('site_grant_changed'), 'Changed site access');
assert.strictEqual(ui.auditActionLabel('site_grant_removed'), 'Removed site access');
assert.strictEqual(ui.auditActionLabel('access_request_approved'), 'Approved an access request');
assert.strictEqual(ui.auditActionLabel('access_request_declined'), 'Declined an access request');
assert.strictEqual(
  ui.auditDetailText({
    action: 'site_invite_created',
    detail: {
      email: 'ada@example.co.uk',
      sites: [
        { name: 'Shop', role: 'editor', site_id: 's' },
        { name: 'Blog', role: 'viewer', site_id: 'b' },
      ],
    },
  }),
  'ada@example.co.uk. Shop: Edit. Blog: View'
);
assert.strictEqual(
  ui.auditDetailText({
    action: 'access_request_approved',
    detail: { email: 'ada@example.co.uk', site_name: 'Shop', role: 'editor', site_id: 's' },
  }),
  'ada@example.co.uk. Shop: Edit'
);
assert.ok(!ui.auditActionLabel('site_invite_created').includes('Pivit'));

console.log('site invite tests passed');
