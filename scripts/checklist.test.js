// The first-run checklist ticks from real account data, and the dashboard
// keeps the experiments list on screen while the owner is still learning.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { checklistFromFacts, STEP_IDS } = require('../src/checklist');
const ui = require('../public/admin-ui.js');

const empty = checklistFromFacts({});
assert.deepStrictEqual(empty.steps.map((step) => step.id), STEP_IDS);
assert.ok(empty.steps.every((step) => step.done === false));
assert.strictEqual(empty.complete, false);
assert.strictEqual(empty.dismissed, false);
assert.strictEqual(empty.visible, true);

const partialFacts = checklistFromFacts({ hasSite: true, snippetSeen: true, hasTest: true });
assert.strictEqual(partialFacts.visible, true);
assert.strictEqual(partialFacts.complete, false);
assert.strictEqual(partialFacts.steps.find((step) => step.id === 'preview').done, false);

const done = checklistFromFacts({
  hasSite: true,
  snippetSeen: true,
  hasTest: true,
  previewSeen: true,
  started: true,
});
assert.strictEqual(done.complete, true);
assert.strictEqual(done.visible, false);

const startedEarly = checklistFromFacts({ hasSite: true, hasTest: true, started: true });
assert.strictEqual(startedEarly.complete, false);
assert.strictEqual(startedEarly.visible, false);

const dismissed = checklistFromFacts({ hasSite: true, dismissed: true });
assert.strictEqual(dismissed.complete, false);
assert.strictEqual(dismissed.dismissed, true);
assert.strictEqual(dismissed.visible, false);

const both = checklistFromFacts({
  hasSite: true,
  snippetSeen: true,
  hasTest: true,
  previewSeen: true,
  started: true,
  dismissed: true,
});
assert.strictEqual(both.visible, false);

assert.strictEqual(ui.previewExampleUrl('example.co.uk'), 'https://example.co.uk/?pivit_qa=1');
assert.strictEqual(ui.previewExampleUrl('WWW.Example.co.uk'), 'https://example.co.uk/?pivit_qa=1');
assert.strictEqual(ui.previewExampleUrl(''), 'https://example.co.uk/?pivit_qa=1');
assert.strictEqual(ui.previewExampleUrl('javascript:alert(1)'), 'https://example.co.uk/?pivit_qa=1');
assert.strictEqual(ui.previewExampleUrl('example.co.uk/"><script>'), 'https://example.co.uk/?pivit_qa=1');

const dashboard = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const cardStart = dashboard.indexOf('id="first-run"');
const cardEnd = dashboard.indexOf('id="sites-card"');
assert.ok(cardStart > 0 && cardEnd > cardStart);
const card = dashboard.slice(cardStart, cardEnd);
for (const phrase of [
  'Start here',
  '0 of 5 done',
  'role="progressbar"',
  'Add a site and install the snippet',
  'Check it\'s been seen',
  'Create your first test',
  'Preview it',
  'Start it',
  '?pivit_qa=1',
  '?pivit_qa=0',
  'Hide checklist',
  'help.html#your-first-test',
  ui.GETTING_STARTED_SHARED,
  'UI.installCheckLine',
  'UI.previewExampleUrl',
  'UI.gettingStartedState',
  'UI.gettingStartedProgress',
  'UI.gettingStartedVisible',
  '/api/setup/dismiss',
  'checklist.complete === true',
  'id="first-run-phone"',
  'data-desktop-only="The getting-started checklist"',
]) {
  assert.ok(dashboard.includes(phrase), phrase);
}
assert.strictEqual(card.split(ui.GETTING_STARTED_SHARED).length - 1, 1);
assert.ok(!card.includes('You have a test saved'));
assert.ok(!card.includes('Available once'));
assert.ok(!card.includes('data-owner-step'));
assert.ok(!card.includes('setup-state'));
assert.ok(!card.includes('class="setup-num"'));
assert.ok(card.includes('id="first-run-bar"'));
assert.ok(card.includes('first-run-steps'));
assert.ok(dashboard.includes('#first-run { display: none !important; }'));
assert.ok(dashboard.includes('#first-run:not([hidden]) + #first-run-phone { display: flex; }'));
['step-site', 'step-snippet', 'step-test', 'step-preview', 'step-start'].forEach((id) => {
  const open = card.indexOf('id="' + id + '"');
  const close = card.indexOf('</li>', open);
  const item = card.slice(open, close);
  const buttons = item.match(/<button/g) || [];
  assert.strictEqual(buttons.length, 1, id);
});

const fresh = ui.gettingStartedState({ steps: [] }, true);
assert.strictEqual(fresh.find((step) => step.id === 'site').waiting, '');
assert.strictEqual(fresh.find((step) => step.id === 'site').open, true);
assert.strictEqual(fresh.find((step) => step.id === 'site').action, true);
assert.strictEqual(fresh.find((step) => step.id === 'snippet').waiting, 'Available once you have added a site');
assert.strictEqual(fresh.find((step) => step.id === 'snippet').future, true);
assert.strictEqual(fresh.find((step) => step.id === 'snippet').action, false);
assert.strictEqual(fresh.find((step) => step.id === 'preview').waiting, 'Available once you have created a test');
assert.strictEqual(fresh.find((step) => step.id === 'started').href, '#status');
assert.strictEqual(fresh.filter((step) => step.open).length, 1);
assert.strictEqual(ui.gettingStartedProgress(fresh).label, '0 of 5 done');

const partial = ui.gettingStartedState({
  steps: [
    { id: 'site', done: true },
    { id: 'snippet', done: true },
    { id: 'test', done: false },
    { id: 'preview', done: false },
    { id: 'started', done: false },
  ],
}, true);
assert.strictEqual(ui.gettingStartedProgress(partial).label, '2 of 5 done');
assert.strictEqual(partial.find((step) => step.id === 'test').open, true);
assert.strictEqual(partial.find((step) => step.id === 'test').action, true);
assert.strictEqual(partial.find((step) => step.id === 'site').done, true);
assert.strictEqual(partial.find((step) => step.id === 'site').open, false);
assert.strictEqual(partial.find((step) => step.id === 'preview').future, true);
assert.strictEqual(partial.filter((step) => step.open).length, 1);

const afterSite = ui.gettingStartedState({
  steps: [
    { id: 'site', done: true },
    { id: 'snippet', done: false },
    { id: 'test', done: true },
    { id: 'preview', done: false },
    { id: 'started', done: false },
  ],
}, true);
assert.strictEqual(afterSite.find((step) => step.id === 'preview').waiting, 'Available once your snippet has been seen');
assert.strictEqual(afterSite.find((step) => step.id === 'started').waiting, 'Available once your snippet has been seen');
assert.strictEqual(afterSite.find((step) => step.id === 'test').waiting, '');
assert.strictEqual(afterSite.find((step) => step.id === 'test').done, true);
assert.strictEqual(afterSite.find((step) => step.id === 'snippet').open, true);
assert.strictEqual(ui.gettingStartedProgress(afterSite).label, '2 of 5 done');

const near = ui.gettingStartedState({
  steps: [
    { id: 'site', done: true },
    { id: 'snippet', done: true },
    { id: 'test', done: true },
    { id: 'preview', done: true },
    { id: 'started', done: false },
  ],
}, true);
assert.strictEqual(ui.gettingStartedProgress(near).label, '4 of 5 done');
assert.strictEqual(near.find((step) => step.id === 'started').open, true);
assert.strictEqual(near.filter((step) => step.future).length, 0);
assert.strictEqual(near.filter((step) => step.done).length, 4);

const memberSteps = ui.gettingStartedState({ steps: [{ id: 'site', done: true }] }, false);
memberSteps.forEach((step) => assert.strictEqual(step.hidden, false, step.id));
assert.strictEqual(memberSteps.find((step) => step.id === 'snippet').open, true);
assert.strictEqual(memberSteps.find((step) => step.id === 'snippet').action, true);
assert.strictEqual(memberSteps.find((step) => step.id === 'preview').action, false);
assert.strictEqual(memberSteps.find((step) => step.id === 'site').action, false);
assert.strictEqual(memberSteps.find((step) => step.id === 'test').action, false);
assert.strictEqual(memberSteps.find((step) => step.id === 'started').action, false);
const memberAtStart = ui.gettingStartedState({
  steps: [
    { id: 'site', done: true },
    { id: 'snippet', done: true },
    { id: 'test', done: true },
    { id: 'preview', done: true },
    { id: 'started', done: false },
  ],
}, false);
assert.strictEqual(memberAtStart.find((step) => step.id === 'started').open, true);
assert.strictEqual(memberAtStart.find((step) => step.id === 'started').action, false);
assert.strictEqual(ui.gettingStartedProgress(memberAtStart).label, '4 of 5 done');

const editor = ui.gettingStartedState({ steps: [{ id: 'site', done: true }, { id: 'snippet', done: true }] }, {
  site: false,
  snippet: true,
  test: true,
  preview: true,
  started: true,
});
assert.strictEqual(editor.find((step) => step.id === 'test').open, true);
assert.strictEqual(editor.find((step) => step.id === 'test').action, true);
assert.strictEqual(editor.find((step) => step.id === 'site').action, false);

assert.strictEqual(ui.gettingStartedVisible({ visible: true, complete: false }), true);
assert.strictEqual(ui.gettingStartedVisible({ visible: true, complete: true }), false);
assert.strictEqual(ui.gettingStartedVisible(done), false);
assert.strictEqual(ui.gettingStartedVisible(startedEarly), false);
assert.strictEqual(ui.gettingStartedVisible(dismissed), false);

assert.ok(card.includes('pivitlab'));
assert.ok(!card.includes('Pivit'));
assert.ok(!card.includes('behavior'));
assert.ok(!dashboard.includes('list.hidden = show'));
assert.ok(!dashboard.includes('id="step-check"'));

const css = fs.readFileSync(path.join(__dirname, '../public/assets/pivit.css'), 'utf8');
assert.ok(css.includes('.card:not([hidden]) ~ .card:not([hidden]) { margin-top: 14px; }'));
assert.ok(!css.includes('.card + .card'));
assert.ok(css.includes('.first-run-bar'));
assert.ok(/\.first-run-bar\s*\{[^}]*height:\s*3px/.test(css));
assert.ok(css.includes('.first-run-steps li.is-future .first-run-title'));
assert.ok(css.includes('content: "✓"'));

const homeBlock = dashboard.slice(dashboard.indexOf('id="page-home"'), dashboard.indexOf('id="page-integrations"'));
const homeOrder = ['<h1 tabindex="-1">Experiments</h1>', 'id="home-alerts"', 'id="exp-list-table"', 'id="first-run"', 'id="sites-card"', 'id="host-hits-card"'];
let homeAt = -1;
homeOrder.forEach((label) => {
  const next = homeBlock.indexOf(label);
  assert.ok(next > homeAt, label);
  homeAt = next;
});

console.log('checklist tests passed');
