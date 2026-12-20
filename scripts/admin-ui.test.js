const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ui = require('../public/admin-ui.js');
const plan = require('../src/plan');

const bayesLead = {
  total_visitors: 240,
  low_sample_warning: false,
  stats: [
    { variant_name: 'Control', probability_best: 32 },
    { variant_name: 'variant-b', probability_best: 68 },
  ],
};

assert.strictEqual(ui.signalText('draft', null), 'No data yet');
assert.strictEqual(ui.signalText('draft', bayesLead), 'No data yet');
assert.strictEqual(ui.signalText('running', { total_visitors: 0, stats: [] }), 'No data yet');
assert.strictEqual(ui.signalText('running', { total_visitors: 10, low_sample_warning: true, stats: bayesLead.stats }), 'Health check');
assert.strictEqual(ui.signalText('running', bayesLead), 'Health check');
assert.strictEqual(ui.signalText('running', { mode: 'blind', days_elapsed: 3, min_runtime_days: 14 }), 'Health check · 3 of 14 days');
assert.strictEqual(ui.signalText('running', { mode: 'unplanned' }), 'Set a plan');
assert.strictEqual(ui.signalText('running', { mode: 'verdict' }), 'Verdict ready');
assert.strictEqual(ui.signalText('running', { mode: 'peeked' }), 'Peeked · not a verdict');
assert.strictEqual(ui.signalText('running', { mode: 'data_problem' }), 'Data problem');
assert.ok(!ui.signalText('running', bayesLead).includes('prob'));
assert.strictEqual(ui.signalText('paused', { total_visitors: 0, stats: [] }), 'Paused · last: Control');
assert.strictEqual(ui.signalText('paused', bayesLead), 'Paused');
assert.strictEqual(ui.signalText('archived', { total_visitors: 0, stats: [] }), 'No data yet');
assert.strictEqual(ui.signalText('archived', bayesLead), 'Archived');

const shop = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const editorMe = { membership: 'collaborator', site_grants: [{ site_id: shop, role: 'editor' }] };
const viewerMe = { membership: 'collaborator', site_grants: [{ site_id: shop, role: 'viewer' }] };
assert.strictEqual(ui.canEditWizard({ membership: 'owner' }, ''), true);
assert.strictEqual(ui.canEditWizard(editorMe, shop), true);
assert.strictEqual(ui.canEditWizard(editorMe, ''), true);
assert.strictEqual(ui.canEditWizard(editorMe, other), false);
assert.strictEqual(ui.canEditWizard(viewerMe, shop), false);
assert.strictEqual(ui.canEditWizard(viewerMe, ''), false);
assert.strictEqual(ui.canEditWizard({ membership: 'member' }, shop), false);
const wizardPage = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
assert.ok(wizardPage.includes('function editingForControls'));
assert.ok(wizardPage.includes('UI.canEditWizard(sessionMe, wizardSiteId())'));
assert.ok(wizardPage.includes("root.closest('#page-create')"));
assert.ok(wizardPage.includes('function lockWizardWrites'));
assert.ok(wizardPage.includes("'wizard-step-2'"));
assert.ok(wizardPage.includes("'wizard-step-3'"));
assert.ok(wizardPage.includes('save-plan'));
assert.ok(wizardPage.includes('adopt-plan'));
const planRoute = fs.readFileSync(path.join(__dirname, '../src/routes/plan.js'), 'utf8');
const planPut = planRoute.slice(planRoute.indexOf("router.put"));
assert.ok(planPut.includes('ACTIONS.editTest'));
assert.ok(planPut.includes('refuseViewOnly'));
assert.ok(!planPut.includes('OWNER_ONLY'));

const planner = ui.plannerShell('wizard');
assert.ok(planner.includes('Small change'));
assert.ok(planner.includes('Medium'));
assert.ok(planner.includes('Big'));
assert.ok(planner.includes('Custom'));
assert.ok(planner.includes('your own figures'));
assert.ok(planner.includes('about 5% relative'));
assert.ok(planner.includes('class="choice-grid"'));
assert.ok(planner.includes('class="choice-label"'));
assert.ok(planner.includes('class="choice-hint"'));
const smallChoice = planner.match(/data-plan-choice="small"[^>]*>[\s\S]*?<\/button>/);
assert.ok(smallChoice);
assert.ok(smallChoice[0].indexOf('choice-label') < smallChoice[0].indexOf('choice-hint'));
assert.ok(smallChoice[0].indexOf('Small change') < smallChoice[0].indexOf('about 5% relative'));
assert.ok(planner.includes('Advanced'));
assert.ok(!planner.includes('MDE'));
assert.ok(planner.includes('id="wizard-plan-sentence"'));
assert.ok(planner.includes('<details class="plan-more">'));
assert.ok(!planner.includes('<details class="plan-more" open'));
assert.ok(planner.includes('>More info</summary>'));
assert.ok(planner.includes('flipping a coin'));
assert.ok(planner.includes('pivitlab reads the result once, at the planned sample'));
assert.ok(!planner.includes('Pivitlab'));
assert.ok(!planner.includes('PivitLab'));
assert.ok(planner.includes('id="wizard-site-examples"'));
assert.ok(planner.includes('Assumed baseline conversion rate'));
assert.ok(planner.includes('not the relative change'));
assert.ok(planner.includes('not the baseline conversion rate'));
assert.ok(!planner.includes('MDE'));
assert.ok(!planner.includes("You'll need about"));

const adminPage = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
assert.ok(adminPage.includes('.choice {'));
assert.ok(adminPage.includes('flex-direction: column'));
assert.ok(adminPage.includes('.choice .choice-label'));
assert.ok(adminPage.includes('.choice .choice-hint'));
assert.ok(adminPage.includes('.choice:focus-visible'));
assert.ok(adminPage.includes('grid-template-columns: repeat(4, minmax(0, 1fr))'));
assert.ok(adminPage.includes('@media (max-width: 720px)'));
assert.ok(adminPage.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'));
assert.ok(adminPage.includes('@media (max-width: 380px)'));
assert.ok(adminPage.includes('grid-template-columns: minmax(0, 1fr)'));
const planScript = adminPage.indexOf('src="/plan.js"');
const uiScript = adminPage.indexOf('src="/admin-ui.js"');
assert.ok(planScript > -1 && uiScript > planScript);

function assertGuideMatchesEngine(input) {
  const shown = ui.trafficGuideHtml(input);
  assert.ok(shown.includes('250–1,000'));
  assert.ok(!shown.includes('MDE'));
  plan.SITE_SIZE_EXAMPLES.forEach((band) => {
    const direct = plan.buildPlan(Object.assign({}, input, { weekly_traffic: band.weekly_traffic }));
    assert.strictEqual(direct.ok, true, direct.error);
    if (Number(direct.plan.estimated_weeks) > plan.MAX_DURATION_WEEKS) {
      assert.ok(shown.includes('More than a year'), direct.plan.sentence);
      assert.ok(!shown.includes(String(direct.plan.estimated_weeks)));
    } else {
      assert.ok(shown.includes(ui.escapeHtml(direct.plan.sentence)), direct.plan.sentence);
    }
    assert.ok(shown.includes(direct.plan.visitors_per_variant.toLocaleString('en-GB')));
    assert.ok(shown.includes(band.weekly_traffic.toLocaleString('en-GB')));
    const fromEngine = plan.siteDurationExamples(input).find((row) => row.id === band.id);
    assert.strictEqual(fromEngine.visitors_per_variant, direct.plan.visitors_per_variant);
    assert.strictEqual(fromEngine.estimated_weeks, direct.plan.estimated_weeks);
    assert.strictEqual(fromEngine.sentence, direct.plan.sentence);
  });
  return shown;
}

const guideInput = {
  baseline_rate: 0.03,
  relative_effect: 0.1,
  effect_choice: 'medium',
  min_runtime_days: 14,
  variant_count: 2,
};
const mediumGuide = assertGuideMatchesEngine(guideInput);
const biggerChange = assertGuideMatchesEngine(Object.assign({}, guideInput, {
  relative_effect: 0.2,
  effect_choice: 'big',
}));
assert.notStrictEqual(mediumGuide, biggerChange);
const threeGuide = ui.trafficGuideHtml(Object.assign({}, guideInput, { variant_count: 3 }));
const threeDirect = plan.buildPlan(Object.assign({}, guideInput, {
  variant_count: 3,
  weekly_traffic: plan.SITE_SIZE_EXAMPLES[0].weekly_traffic,
}));
assert.ok(
  threeGuide.includes('More than a year') || threeGuide.includes(ui.escapeHtml(threeDirect.plan.sentence))
);
assert.ok(!ui.trafficGuideHtml({ baseline_rate: 0, relative_effect: 0.1 }).includes("You'll need about"));

assert.strictEqual(ui.resultsGated('draft', 0), true);
assert.strictEqual(ui.resultsGated('draft', 12), true);
assert.strictEqual(ui.resultsGated('running', 0), true);
assert.strictEqual(ui.resultsGated('paused', 0), true);
assert.strictEqual(ui.resultsGated('running', 4), false);
assert.strictEqual(ui.resultsGated('paused', 4), false);
assert.strictEqual(ui.resultsGated('archived', 4), false);

assert.strictEqual(ui.overviewBanner('draft', 0).show, true);
assert.strictEqual(ui.overviewBanner('running', 0).show, true);
assert.strictEqual(ui.overviewBanner('running', 8).show, false);
assert.strictEqual(ui.showNextSteps('draft', 20), true);
assert.strictEqual(ui.showNextSteps('running', 0), true);
assert.strictEqual(ui.showNextSteps('running', 3), false);

const openSteps = ui.experimentNextSteps({
  status: 'draft',
  variants: [{ name: 'Control', changes: [], goals: [] }],
  goals: [],
}, { verified: false });
assert.strictEqual(openSteps.visible, true);
assert.deepStrictEqual(openSteps.steps.map((step) => [step.id, step.done]), [
  ['variants', false],
  ['goal', false],
  ['snippet', false],
  ['started', false],
]);
const doneSteps = ui.experimentNextSteps({
  status: 'running',
  started_at: '2026-01-01T00:00:00Z',
  variants: [
    { name: 'Control', changes: [] },
    { name: 'Challenger', changes: [{ type: 'text' }] },
  ],
  goals: [{ id: 'cta' }],
}, { verified: true });
assert.strictEqual(doneSteps.visible, false);
assert.ok(doneSteps.steps.every((step) => step.done));
const stepHtml = ui.nextStepsHtml({
  status: 'running',
  variants: [{ name: 'Control' }, { name: 'B', changes: [{ type: 'text' }] }],
  goals: [],
}, { verified: false });
assert.ok(stepHtml.includes('id="next-steps"'));
assert.ok(stepHtml.includes('Variants added'));
assert.ok(stepHtml.includes('Goal set'));
assert.ok(stepHtml.includes('Snippet verified'));
assert.ok(stepHtml.includes('Started'));
assert.ok(stepHtml.includes('data-tab="variants"'));
assert.ok(stepHtml.includes('data-tab="goals"'));
assert.ok(stepHtml.includes('data-go="#sites"'));
assert.ok(stepHtml.includes('data-action="focus-start"'));
assert.ok(stepHtml.includes('class="is-done"'));
assert.ok(stepHtml.includes('✓'));
assert.strictEqual(ui.nextStepsHtml({
  status: 'paused',
  started_at: '2026-01-01T00:00:00Z',
  variants: [{ name: 'B', changes: [{}] }],
  goals: [{ id: 'g' }],
}, { verified: true }), '');
const stalePlan = ui.displayPlanSentence({
  visitors_per_variant: 53211,
  estimated_weeks: 8187,
  weekly_traffic: 13,
  sentence: "You'll need about 53,211 visitors per variant, roughly 8,187 weeks at your current traffic.",
});
assert.ok(stalePlan.includes("We'll estimate duration once your site has some traffic."));
assert.ok(!stalePlan.includes('8,187'));
assert.ok(!stalePlan.includes('8187'));
assert.ok(!/\bweeks?\b/.test(stalePlan));

assert.deepStrictEqual(ui.statusAction('draft'), { label: 'Start experiment', next: 'running' });
assert.deepStrictEqual(ui.statusAction('running'), { label: 'Pause', next: 'paused' });
assert.deepStrictEqual(ui.statusAction('paused'), { label: 'Resume', next: 'running' });
assert.strictEqual(ui.statusAction('archived'), null);
assert.notStrictEqual(ui.statusAction('draft').next, 'archived');
assert.notStrictEqual(ui.statusAction('running').next, 'archived');
assert.notStrictEqual(ui.statusAction('paused').next, 'archived');
assert.strictEqual(ui.displayedStatus('running', null, 10), 'running');
assert.strictEqual(ui.displayedStatus('running', { status: 'paused', at: 200 }, 100), 'paused');
assert.strictEqual(ui.displayedStatus('paused', { status: 'paused', at: 200 }, 100), 'paused');
assert.strictEqual(ui.displayedStatus('running', { status: 'paused', at: 100 }, 200), 'running');
assert.strictEqual(ui.plannerChoice(5), 'small');
assert.strictEqual(ui.plannerChoice(10), 'medium');
assert.strictEqual(ui.plannerChoice(20), 'big');
assert.strictEqual(ui.plannerChoice(15), 'custom');
assert.strictEqual(ui.plannerChoice(''), 'custom');
assert.strictEqual(ui.plannerSelectionAfterEdit('relative', 15), 'custom');
assert.strictEqual(ui.plannerSelectionAfterEdit('relative', 10), 'medium');
assert.strictEqual(ui.plannerSelectionAfterEdit('baseline', 10), 'custom');
assert.strictEqual(ui.plannerSelectionAfterEdit('weekly', 10), 'custom');
assert.strictEqual(ui.plannerSelectionAfterEdit('weeks', 5), 'custom');
assert.strictEqual(ui.showSupportBar({ superadmin: true, viewing: false, otherAccounts: 0 }), false);
assert.strictEqual(ui.showSupportBar({ superadmin: true, viewing: false, otherAccounts: 1 }), true);
assert.strictEqual(ui.showSupportBar({ superadmin: false, viewing: false, otherAccounts: 2 }), false);
assert.strictEqual(ui.showSupportBar({ superadmin: true, viewing: true, otherAccounts: 0 }), true);
assert.strictEqual(
  ui.supportViewCopy(false),
  'Support view: see another agency read-only. Every view is logged.'
);
assert.ok(ui.supportViewCopy(true, '').includes('this agency'));
assert.strictEqual(ui.roleBadgeLabel({ superadmin: true }), 'Platform admin');
assert.strictEqual(ui.roleBadgeLabel({ superadmin: true, membership: 'member' }), 'Platform admin');
assert.strictEqual(ui.roleBadgeLabel({ membership: 'owner' }), 'Owner');
assert.strictEqual(ui.roleBadgeLabel({ membership: 'member' }), 'Member');
assert.strictEqual(ui.roleBadgeLabel({ viewer: true }), 'Viewer');
assert.strictEqual(ui.auditActorLabel('superadmin'), 'Platform admin');
assert.strictEqual(ui.auditActorLabel('client'), 'Viewer');
assert.strictEqual(ui.auditActorLabel('ada@example.co.uk'), 'ada@example.co.uk');
assert.strictEqual(ui.membershipWord('owner'), 'Owner');
assert.strictEqual(ui.membershipWord('member'), 'Member');
assert.ok(ui.supportViewCopy(true, 'Acme').includes('Acme'));
assert.ok(ui.supportViewCopy(true, 'Acme').includes('read-only'));
assert.strictEqual(ui.showOwnerPasswordBanner(true, false), true);
assert.strictEqual(ui.showOwnerPasswordBanner(true, true), false);
assert.strictEqual(ui.showOwnerPasswordBanner(false, false), false);
assert.ok(ui.OWNER_PASSWORD_BANNER.includes('owner password'));
assert.ok(ui.OWNER_PASSWORD_BANNER.includes('info@heclr.com'));
assert.ok(ui.OWNER_PASSWORD_BANNER.includes('fallback'));
assert.ok(!ui.OWNER_PASSWORD_BANNER.includes('emergency'));
assert.ok(!ui.OWNER_PASSWORD_BANNER.includes('Once email sign-in is set up'));

assert.strictEqual(ui.shortVariantLabel('variant-b'), 'B');
assert.strictEqual(ui.shortVariantLabel('Control'), 'Control');
assert.strictEqual(ui.shortVariantLabel('Homepage hero'), 'Homepage hero');
assert.strictEqual(ui.shortUrl('https://cantsaythat.co.uk/about'), 'cantsaythat.co.uk/about');
assert.strictEqual(ui.describeGoal({ type: 'click', selector: '.hero-cta', id: 'CTA click' }), 'CTA click → .hero-cta');
assert.strictEqual(ui.describeGoal({ type: 'click', selector: '.hero-cta', id: 'g_abc', name: 'Buy button' }), 'Buy button → .hero-cta');
assert.strictEqual(ui.describeGoal({ type: 'url', url_match: '/checkout', id: 'g_1', name: 'Checkout', match: 'exact' }), 'Checkout → URL is exactly /checkout');
assert.strictEqual(ui.describeGoal({ type: 'url', url_match: '/thanks', id: 'thanks' }), 'thanks → URL contains /thanks');
assert.strictEqual(ui.describeGoal({ type: 'element', selector: '#step-confirmation', name: 'Confirmation' }), 'Confirmation → element appears #step-confirmation');
assert.strictEqual(
  ui.goalResultLabel({ type: 'element', label: 'Confirmation', detail: '#step-confirmation', key: 'done' }),
  'Confirmation · Element appears #step-confirmation'
);
assert.strictEqual(
  ui.goalResultLabel({ type: 'custom', label: 'Paid', detail: 'payment_complete', key: 'paid' }),
  'Paid · Custom event payment_complete'
);
assert.strictEqual(
  ui.goalResultLabel({
    type: 'custom',
    label: 'Paid',
    detail: 'checkout_step',
    when: [{ key: 'step_name', value: 'confirmation' }],
  }),
  'Paid · Custom event checkout_step where step_name = confirmation'
);
assert.strictEqual(
  ui.goalResultLabel({
    type: 'custom',
    label: 'Paid',
    detail: 'checkout_step',
    when: [{ key: 'step_name', value: 'confirmation' }, { key: 'step', value: '4' }],
  }),
  'Paid · Custom event checkout_step where step_name = confirmation and step = 4'
);
assert.strictEqual(ui.goalResultLabel({ type: 'custom', label: 'Custom event', detail: 'payment_complete' }), 'Custom event payment_complete');
assert.strictEqual(ui.describeGoal({ type: 'custom', name: 'Paid', event: 'payment_complete' }), 'Paid → custom event payment_complete');
assert.strictEqual(ui.describeGoal({ type: 'custom', name: 'Details', event: 'checkout_step', step: 2 }), 'Details → custom event checkout_step · funnel step 2');
const funnelHtml = ui.renderFunnel({
  activation_delays: true,
  baseline_step: 3,
  steps: [
    { step: 1, key: 'basket', label: 'Basket' },
    { step: 2, key: 'details', label: 'Details' },
    { step: 3, key: 'payment', label: 'Payment' },
  ],
  variants: [{
    variant_name: 'Control',
    steps: [
      { step: 1, label: 'Basket', visitors: null, unmeasured: true, rate_of_step_1: null, drop_off: null },
      { step: 2, label: 'Details', visitors: null, unmeasured: true, rate_of_step_1: null, drop_off: null },
      { step: 3, label: 'Payment', visitors: 4, unmeasured: false, rate_of_step_1: 100, drop_off: null },
    ],
  }],
}, { kind: 'owner' });
assert.ok(funnelHtml.includes('No variant data'));
assert.ok(funnelHtml.includes('Details'));
assert.ok(funnelHtml.includes('Not counted. Visitors were not in a variant yet.'));
assert.ok(funnelHtml.includes('Include test traffic'));
assert.ok(funnelHtml.includes('of step 3'));
assert.ok(!funnelHtml.includes('100% drop-off'));
assert.strictEqual(ui.renderFunnel({ steps: [] }, { kind: 'viewer' }), '');
assert.strictEqual(
  ui.describeGoal({
    type: 'custom',
    name: 'Paid',
    event: 'checkout_step',
    when: [{ key: 'step_name', value: 'confirmation' }],
  }),
  'Paid → custom event checkout_step where step_name = confirmation'
);
assert.ok(ui.CUSTOM_GOAL_HELP.includes('Only when…'));
assert.ok(ui.CUSTOM_GOAL_HELP.includes('step_name'));
assert.ok(ui.CUSTOM_GOAL_HELP.includes('pivitlab'));
assert.ok(ui.CUSTOM_GOAL_HELP.includes('payment_complete'));
assert.ok(ui.CUSTOM_GOAL_HELP.includes('window.pivit = window.pivit || []'));
assert.ok(!ui.CUSTOM_GOAL_HELP.includes('Pivitlab'));
assert.strictEqual(ui.auditActionLabel('datalayer_events'), 'Updated dataLayer events');
assert.strictEqual(ui.auditActionLabel('experiment_integrations'), 'Updated test integrations');
assert.strictEqual(
  ui.auditDetailText({
    action: 'experiment_integrations',
    detail: { name: 'Home hero', ga4_enabled: false, datalayer_events: true },
  }),
  'Home hero. Send to GA4 off. dataLayer events on'
);
assert.strictEqual(ui.goalResultLabel({ type: 'click', label: 'Buy button', detail: '.buy' }), 'Buy button · Click .buy');
assert.strictEqual(ui.goalResultLabel({ type: 'url', label: 'Thanks', detail: '/thanks' }), 'Thanks · Visited a URL /thanks');
assert.ok(ui.ELEMENT_GOAL_HELP.includes('pivitlab'));
assert.ok(ui.ELEMENT_GOAL_HELP.includes('#step-confirmation'));
assert.ok(ui.ELEMENT_GOAL_HELP.includes('The address does not have to change.'));
assert.ok(!ui.ELEMENT_GOAL_HELP.includes('Pivitlab'));

assert.strictEqual(ui.canAddVariant(2), true);
assert.strictEqual(ui.canAddVariant(3), false);
assert.strictEqual(ui.canAddVariant(4), false);
assert.strictEqual(ui.variantCapMessage(2), '');
assert.strictEqual(ui.variantCapMessage(3), 'A test can have at most 3 variants, including Control.');
assert.ok(ui.variantCapMessage(5).includes('still run'));

const healthHtml = ui.renderHealth({
  show: true,
  checks: [
    { state: 'green', title: 'Traffic split', detail: 'The traffic split matches the weights you set.' },
    { state: 'red', title: 'Goals', detail: 'These variants do not measure the same goals.' },
  ],
});
assert.ok(healthHtml.includes('health-card green'));
assert.ok(healthHtml.includes('health-card red'));
assert.ok(healthHtml.includes('The traffic split matches the weights you set.'));
assert.strictEqual(ui.renderHealth({ show: false, checks: [] }), '');
assert.strictEqual(ui.escapeHtml(`<b class="x">'`), '&lt;b class=&quot;x&quot;&gt;&#39;');

const here = 'https://pivit.click';
assert.strictEqual(ui.displayOrigin('https://pivitlab.com', here), 'https://pivitlab.com');
assert.strictEqual(ui.displayOrigin('https://pivitlab.com/', here), 'https://pivitlab.com');
assert.strictEqual(ui.displayOrigin('  https://pivitlab.com///  ', here), 'https://pivitlab.com');
assert.strictEqual(ui.displayOrigin(null, here), here);
assert.strictEqual(ui.displayOrigin(undefined, here), here);
assert.strictEqual(ui.displayOrigin('', here), here);
assert.strictEqual(ui.displayOrigin('   ', here), here);
assert.strictEqual(ui.displayOrigin('https://pivitlab.com/snippet', here), here);
assert.strictEqual(ui.displayOrigin('https://user:pass@pivitlab.com', here), here);
assert.strictEqual(ui.displayOrigin('javascript:alert(1)', here), here);
assert.strictEqual(ui.displayOrigin('pivitlab.com', here), here);
assert.strictEqual(ui.displayOrigin('https://evil.com"', here), here);
assert.strictEqual(ui.displayOrigin('https://pivitlab.com:443', here), 'https://pivitlab.com');
assert.strictEqual(ui.displayOrigin('http://localhost:3000/', here), 'http://localhost:3000');

assert.strictEqual(
  ui.snippetTag(ui.displayOrigin('https://pivitlab.com', here)),
  '<script src="https://pivitlab.com/snippet/ab.js" data-api="https://pivitlab.com"></script>'
);
assert.strictEqual(
  ui.snippetTag(ui.displayOrigin(null, here)),
  '<script src="https://pivit.click/snippet/ab.js" data-api="https://pivit.click"></script>'
);
assert.strictEqual(
  ui.clientLoginUrl(ui.displayOrigin('https://pivitlab.com/', here)),
  'https://pivitlab.com/login.html?role=client'
);
assert.strictEqual(
  ui.clientLoginUrl(ui.displayOrigin(null, here)),
  'https://pivit.click/login.html?role=client'
);

assert.strictEqual(ui.shouldShowSignpost(true, null), true);
assert.strictEqual(ui.shouldShowSignpost(true, ''), true);
assert.strictEqual(ui.shouldShowSignpost(true, '0'), true);
assert.strictEqual(ui.shouldShowSignpost(true, '1'), false);
assert.strictEqual(ui.shouldShowSignpost(false, null), false);
assert.strictEqual(ui.shouldShowSignpost(false, '1'), false);

const fernhill = [
  { id: 'site2', domains: ['site2-spa.netlify.app'] },
  { id: 'site3', domains: ['site3-checkout.netlify.app'] },
];
assert.strictEqual(ui.wizardDraftFromStorage(null), null);
assert.strictEqual(ui.wizardDraftFromStorage({ expId: 'exp-1', name: 'Old', editing: false }), null);
assert.strictEqual(ui.wizardDraftFromStorage({ expId: 'exp-1', name: 'Old' }), null);
const kept = ui.wizardDraftFromStorage({ name: 'Fresh', url: '/pricing', editing: false });
assert.strictEqual(kept.name, 'Fresh');
assert.strictEqual(kept.expId, undefined);
assert.strictEqual(kept.busy, false);
const editing = ui.wizardDraftFromStorage({ expId: 'exp-2', name: 'Shop', editing: true, siteChosen: false });
assert.strictEqual(editing.expId, 'exp-2');
assert.strictEqual(editing.name, 'Shop');
assert.strictEqual(editing.siteChosen, true);
assert.strictEqual(editing.busy, false);
const freshLock = ui.wizardFieldLock(false);
assert.strictEqual(freshLock.name, false);
assert.strictEqual(freshLock.url, false);
assert.strictEqual(freshLock.site, false);
assert.strictEqual(freshLock.testType, false);
const savedLock = ui.wizardFieldLock(true);
assert.strictEqual(savedLock.name, false);
assert.strictEqual(savedLock.url, false);
assert.strictEqual(savedLock.site, false);
assert.strictEqual(savedLock.testType, true);
assert.ok(ui.SITE_REMOVE_EXPLANATION.includes('pivitlab will not remove the site'));
assert.ok(ui.SITE_REMOVE_EXPLANATION.includes('archived'));
assert.strictEqual(ui.auditActionLabel('site_removed'), 'Removed a site');
assert.strictEqual(ui.auditActionLabel('site_edited'), 'Edited a site');
assert.strictEqual(ui.wizardSiteValue(fernhill, ''), '');
assert.strictEqual(ui.wizardSiteValue(fernhill, 'site3'), 'site3');
assert.strictEqual(ui.wizardSiteValue([{ id: 'only' }], ''), 'only');
assert.strictEqual(ui.wizardSiteValue(fernhill, 'missing'), '');
const mismatch = ui.domainMismatchMessage(
  'https://site2-spa.netlify.app/shop',
  ['site3-checkout.netlify.app']
);
assert.ok(mismatch.includes('site2-spa.netlify.app'));
assert.ok(mismatch.includes('site3-checkout.netlify.app'));
assert.ok(mismatch.includes('Choose the site'));
const lockedMismatch = ui.domainMismatchMessage(
  'https://site2-spa.netlify.app/',
  ['site3-checkout.netlify.app'],
  { locked: true }
);
assert.ok(lockedMismatch.includes('Create it again'));
assert.ok(!lockedMismatch.includes('Choose the site that owns'));
assert.strictEqual(ui.domainMismatchMessage('https://www.site3-checkout.netlify.app/play', ['site3-checkout.netlify.app']), '');
assert.strictEqual(ui.domainMismatchMessage('/play', ['site3-checkout.netlify.app']), '');
assert.ok(mismatch.includes('Preview and the live test will not run'));
assert.ok(lockedMismatch.includes('Preview and the live test will not run'));

const fernhillSites = [
  { id: 'shop', domains: ['fernhill-shop.netlify.app', 'demo.pivitlab.com'] },
  { id: 'site2', domains: ['site2-spa.netlify.app'] },
  { id: 'site3', domains: ['site3-checkout.netlify.app'] },
];
assert.strictEqual(ui.wizardSiteValue(fernhillSites, ''), '');
assert.strictEqual(ui.wizardSiteValue(fernhillSites, 'site2'), 'site2');
assert.deepStrictEqual(ui.siteDomainsFor(fernhillSites, 'site2'), ['site2-spa.netlify.app']);
assert.deepStrictEqual(
  ui.siteDomainsFor(fernhillSites, ui.wizardSiteValue(fernhillSites, 'site3')),
  ['site3-checkout.netlify.app']
);
const onlySite = [{ id: 'site2', domains: ['site2-spa.netlify.app'] }];
assert.strictEqual(ui.wizardSiteValue(onlySite, ''), 'site2');
assert.strictEqual(ui.wizardSiteValue(onlySite, 'remembered-shop'), 'site2');
assert.deepStrictEqual(
  ui.siteDomainsFor(onlySite, ui.wizardSiteValue(onlySite, 'remembered-shop')),
  ['site2-spa.netlify.app']
);
assert.deepStrictEqual(ui.siteDomainsFor(fernhillSites, ''), []);
assert.deepStrictEqual(ui.siteDomainsFor(fernhillSites, 'missing'), []);
const reviewWarning = ui.reviewDomainWarning(
  ['https://fernhill-shop.netlify.app/', ''],
  ui.siteDomainsFor(fernhillSites, ui.wizardSiteValue(fernhillSites, 'site2')),
  ['site2-spa.netlify.app'],
  { locked: true }
);
assert.ok(reviewWarning.includes('fernhill-shop.netlify.app'));
assert.ok(reviewWarning.includes('site2-spa.netlify.app'));
assert.ok(reviewWarning.includes('Preview and the live test will not run on this page'));
assert.ok(reviewWarning.includes('Create it again'));
const hostsOnly = ui.reviewDomainWarning(
  ['https://fernhill-shop.netlify.app/'],
  [],
  ['site2-spa.netlify.app'],
  { locked: true }
);
assert.ok(hostsOnly.includes('site2-spa.netlify.app'));
assert.ok(hostsOnly.includes('will not run'));
assert.strictEqual(ui.reviewDomainWarning(
  ['https://www.site2-spa.netlify.app/shop'],
  ['site2-spa.netlify.app'],
  ['site2-spa.netlify.app']
), '');
const shopOnRecord = ui.reviewDomainWarning(
  ['https://fernhill-shop.netlify.app/'],
  ['fernhill-shop.netlify.app'],
  ['site2-spa.netlify.app'],
  { locked: true }
);
assert.ok(shopOnRecord.includes('site2-spa.netlify.app'));
assert.strictEqual(ui.startMismatchPrompt(''), '');
assert.ok(ui.startMismatchPrompt(reviewWarning).endsWith('\n\nStart this test anyway?'));
assert.strictEqual(ui.wizardReviewAction(false), 'Save as draft');
assert.strictEqual(ui.wizardReviewAction(true), 'Open the experiment');
assert.strictEqual(ui.wizardContinueDecision({ step: 1, busy: true }, 1000).ok, false);
assert.strictEqual(ui.wizardContinueDecision({ step: 1, busy: false, advancedAt: 1000 }, 1200).reason, 'guard');
const forward = ui.wizardContinueDecision({ step: 1, busy: false, advancedAt: 0 }, 5000);
assert.strictEqual(forward.ok, true);
assert.strictEqual(forward.step, 2);
assert.strictEqual(forward.step - forward.from, 1);
assert.strictEqual(ui.wizardContinueDecision({ step: 2, busy: false }, 0).step, 3);
assert.strictEqual(ui.wizardContinueDecision({ step: 4, busy: false }, 0).step, 5);
assert.strictEqual(ui.wizardContinueDecision({ step: 5, busy: false }, 0).reason, 'save');
assert.strictEqual(ui.wizardContinueDecision({ step: 5, busy: false }, 0).step, 5);

const EXP_A = '#experiment/11111111-1111-1111-1111-111111111111';
const EXP_B = '#experiment/22222222-2222-2222-2222-222222222222';
assert.strictEqual(ui.routeScrollReset(null, '#create'), false);
assert.strictEqual(ui.routeScrollReset('#home', '#create'), true);
assert.strictEqual(ui.routeScrollReset('#create', '#create'), false);
assert.strictEqual(ui.routeScrollReset('#create', '#preview'), true);
assert.strictEqual(ui.routeScrollReset(EXP_A + '/overview', EXP_A + '/results'), false);
assert.strictEqual(ui.routeScrollReset(EXP_A, EXP_A + '/overview'), false);
assert.strictEqual(ui.routeScrollReset(EXP_A + '/results', EXP_B + '/overview'), true);
assert.strictEqual(ui.routeScrollReset('#home', '#sites'), false);
assert.strictEqual(ui.routeScrollReset('#create', '#sites-card'), false);
assert.strictEqual(ui.routeScrollReset(EXP_A + '/results', '#srm-panel'), false);
assert.strictEqual(ui.routeScrollReset('#sites', '#home'), true);
assert.strictEqual(ui.routeScrollReset('#sites', '#create'), true);
assert.strictEqual(ui.routeScrollReset('#audit', '#audit?page=2'), false);
assert.strictEqual(ui.routeScrollReset('#team?x=1', '#users'), true);
assert.strictEqual(ui.routeFocusKey('#sites'), '');
assert.strictEqual(ui.routeFocusKey('#srm-panel'), '');
assert.strictEqual(ui.routeFocusKey('#home'), '#home');
assert.strictEqual(ui.routeFocusKey(EXP_A + '/goals'), 'experiment:11111111-1111-1111-1111-111111111111');

assert.strictEqual(ui.wizardSkipsInstall({ verified: true }), true);
assert.strictEqual(ui.wizardSkipsInstall({ verified: false }), false);
assert.strictEqual(ui.wizardSkipsInstall(null), false);
assert.deepStrictEqual(ui.wizardStepPlan(false).map((step) => step.label), ['Basics', 'Variants', 'Goals', 'Install', 'Review']);
assert.deepStrictEqual(ui.wizardStepPlan(true).map((step) => step.step), [1, 2, 3, 5]);
assert.strictEqual(ui.wizardAdjacentStep(3, 1, false), 4);
assert.strictEqual(ui.wizardAdjacentStep(3, 1, true), 5);
assert.strictEqual(ui.wizardAdjacentStep(5, -1, false), 4);
assert.strictEqual(ui.wizardAdjacentStep(5, -1, true), 3);
assert.strictEqual(ui.wizardAdjacentStep(1, -1, true), 1);
assert.strictEqual(ui.wizardAdjacentStep(4, 1, false), 5);
assert.strictEqual(ui.SNIPPET_INSTALLED_LINE, 'Snippet installed');
const dashboard = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
assert.strictEqual(dashboard.split("getElementById('wizard-next').addEventListener").length - 1, 1);
assert.ok(dashboard.includes('stopImmediatePropagation'));
assert.ok(dashboard.includes('wizardContinueDecision'));
assert.ok(dashboard.includes('id="wizard-site-mismatch"'));
assert.ok(dashboard.includes('id="settings-site-mismatch"'));
assert.ok(dashboard.includes("next.textContent = 'Save as draft'"));
assert.ok(!dashboard.includes("next.textContent = 'Save plan'"));
assert.ok(!dashboard.includes("next.textContent = 'Review'"));
assert.ok(dashboard.includes('wizardReviewAction'));
assert.ok(!dashboard.includes('id="wizard-save-draft"'));
assert.ok(dashboard.includes('>Save sample-size plan</button>'));
assert.ok(!dashboard.includes('>Save plan</button>'));
assert.ok(dashboard.includes('Whole page (no element chosen)'));
assert.ok(!dashboard.includes('Any page that matches the URL rule'));
assert.ok(dashboard.includes('A goal is needed before this test can be started'));
assert.ok(dashboard.includes('id="wizard-add-goal"'));
assert.ok(dashboard.includes('id="wizard-fix-url"'));
assert.ok(dashboard.includes('Back to the page URL'));
assert.ok(dashboard.includes('id="wizard-review-mismatch"'));
assert.ok(dashboard.includes('startMismatchPrompt'));
const summaryFn = dashboard.slice(dashboard.indexOf('function renderWizardSummary'), dashboard.indexOf('async function saveWizardPlan'));
assert.ok(summaryFn.includes('refreshWizardDomainWarning'));
const syncFn = dashboard.slice(dashboard.indexOf('function syncWizardMatch'), dashboard.indexOf('function hostFromPageUrl'));
assert.ok(syncFn.includes('refreshWizardDomainWarning'));
assert.ok(syncFn.indexOf('if (!window.PivitUrl)') < syncFn.indexOf('refreshWizardDomainWarning'));
const hostsListener = dashboard.slice(
  dashboard.indexOf("getElementById('wizard-hosts').addEventListener"),
  dashboard.indexOf("getElementById('wizard-next').addEventListener")
);
assert.ok(hostsListener.includes('refreshWizardDomainWarning'));
const urlListener = dashboard.slice(
  dashboard.indexOf("getElementById('wizard-url').addEventListener"),
  dashboard.indexOf("getElementById('wizard-match').addEventListener")
);
assert.ok(urlListener.includes('refreshWizardDomainWarning'));
const siteChange = dashboard.slice(dashboard.indexOf("if (id === 'wizard-site')"), dashboard.indexOf("if (!select.value) {\n      select.value = chosenSiteId"));
assert.ok(siteChange.includes('refreshWizardDomainWarning'));
assert.ok(siteChange.includes('wizard.siteId'));

assert.strictEqual(
  ui.SIGNALS_HELP,
  'Signals counts visits, top pages and sources. It respects the site\'s cookie consent. It is a £10 a month bolt-on.'
);
assert.strictEqual(ui.PAID_FEATURES_NOTE, 'Signals, GA4 and dataLayer events come with paid tests.');
assert.strictEqual(ui.signalsHelpText(true), ui.SIGNALS_HELP);
assert.strictEqual(ui.signalsHelpText(false), ui.SIGNALS_HELP_HIDDEN);
assert.ok(!ui.signalsHelpText(false).includes('£'));
assert.strictEqual(ui.paidFeaturesNote(true), ui.PAID_FEATURES_NOTE);
assert.strictEqual(ui.paidFeaturesNote(false), 'Want us to run a test for you? See heclr.com.');
assert.strictEqual(ui.ga4UnpaidNote(true), ui.GA4_UNPAID_NOTE);
assert.ok(!ui.ga4UnpaidNote(false).includes('paid plans'));
assert.strictEqual(ui.ga4AdminHelp(true), ui.GA4_ADMIN_HELP);
assert.ok(!ui.ga4AdminHelp(false).includes('Paid plan'));
assert.ok(ui.ga4AdminHelp(false).includes('every agency'));
assert.ok(!ui.ga4AdminHelp(false).includes('priced plans'));
assert.strictEqual(ui.ga4OffLine(true), 'Send to GA4 is on paid plans. This agency does not have it yet.');
assert.ok(!ui.ga4OffLine(false).includes('paid'));
assert.strictEqual(ui.sitesSignalsHelp(true, true).text, ui.PAID_FEATURES_NOTE);
assert.ok(ui.sitesSignalsHelp(false, true).html.includes('https://heclr.com'));
assert.strictEqual(ui.sitesSignalsHelp(false, false).text, ui.SIGNALS_HELP_HIDDEN);
assert.strictEqual(ui.snapshotNoteHtml('', { superadmin: false }), '');
assert.strictEqual(
  ui.snapshotNoteHtml(ui.FUTILITY_FLAGGED_NOTE, { superadmin: false }),
  ui.FUTILITY_PUBLIC_NOTE
);
assert.strictEqual(
  ui.snapshotNoteHtml(ui.FUTILITY_FLAGGED_NOTE.replace(/\u201c|\u201d/g, '"'), { membership: 'owner' }),
  ui.FUTILITY_PUBLIC_NOTE
);
const adminFutility = ui.snapshotNoteHtml(ui.FUTILITY_FLAGGED_NOTE, { superadmin: true });
assert.ok(adminFutility.startsWith('<strong>Owner note.</strong> '));
assert.ok(adminFutility.includes('second day'));
assert.ok(!adminFutility.includes(ui.FUTILITY_PUBLIC_NOTE));
const otherNote = ui.snapshotNoteHtml('May end inconclusive. This note is only on your dashboard.', { superadmin: false });
assert.ok(otherNote.startsWith('<strong>Owner note.</strong> '));
assert.ok(otherNote.includes('May end inconclusive.'));
assert.strictEqual(ui.SIGNALS_WAITING, 'Data appears here once visits come in.');
assert.ok(ui.SIGNALS_OFF_MEMBER.includes('Owner'));
assert.strictEqual(ui.signalsSampleNote(1), 'Sample rate: every visit');
assert.strictEqual(ui.signalsSampleNote(0.5), 'Sample rate: 50% of visits');
assert.strictEqual(ui.signalsVisitsLabel(1), '1 visit');
assert.strictEqual(ui.signalsVisitsLabel(1200), '1,200 visits');
assert.strictEqual(ui.auditActionLabel('signals_settings'), 'Updated Signals');
assert.strictEqual(ui.auditDetailText({ action: 'signals_settings', detail: { enabled: false } }), 'Off');
const chart = ui.signalsChartHtml([
  { day: '2026-11-28', visits: 0 },
  { day: '2026-11-29', visits: 4 },
]);
assert.ok(chart.includes('role="img"'));
assert.ok(chart.includes('28 Nov'));
assert.ok(chart.includes('29 Nov'));
const table = ui.signalsTableHtml([{ path: '<script>', visits: 2 }], 'path');
assert.ok(table.includes('&lt;script&gt;'));
assert.ok(!table.includes('<script>'));
assert.ok(dashboard.includes('id="page-signals"'));
assert.ok(dashboard.includes('id="nav-page-signals"'));
const sidebarNav = dashboard.slice(dashboard.indexOf('class="sidebar-nav"'), dashboard.indexOf('class="sidebar-foot"'));
const navOrder = [
  '>Experiments</button>',
  'id="nav-page-sites" data-go="#sites"',
  'id="nav-page-team" data-go="#team" hidden',
];
let navAt = -1;
navOrder.forEach((label) => {
  const next = sidebarNav.indexOf(label);
  assert.ok(next > navAt, label);
  navAt = next;
});
assert.ok(!sidebarNav.includes('>Create experiment</button>'));
assert.ok(!sidebarNav.includes('>Preview &amp; manage</button>'));
assert.ok(!sidebarNav.includes('>Start &amp; pause</button>'));
assert.ok(!sidebarNav.includes('>Home</button>'));
assert.ok(!sidebarNav.includes('href="/help.html"'));
assert.ok(dashboard.includes('id="page-create"'));
assert.ok(dashboard.includes('id="page-preview"'));
assert.ok(dashboard.includes('id="page-status"'));
assert.ok(dashboard.includes('function placeSidebarFoot()'));
assert.ok(dashboard.includes('.app-shell > .sidebar-foot'));
assert.ok(dashboard.includes('.sidebar > .sidebar-foot { display: none; }'));
const sidebarFoot = dashboard.slice(dashboard.indexOf('class="sidebar-foot"'), dashboard.indexOf('class="main-area"'));
const footOrder = ['>Help</a>', '>Privacy</a>', '>Terms</a>', '>Log out</button>'];
let footAt = -1;
footOrder.forEach((label) => {
  const next = sidebarFoot.indexOf(label);
  assert.ok(next > footAt, label);
  footAt = next;
});
assert.ok(dashboard.includes('aria-current'));
assert.ok(dashboard.includes('group.hidden'));
assert.strictEqual(ui.grantWord('editor'), 'Edit');
assert.strictEqual(ui.grantWord('viewer'), 'View');
assert.deepStrictEqual(ui.grantChipLabels({
  role: 'owner',
  site_grants: [{ name: 'Shop', role: 'editor' }],
}), []);
assert.deepStrictEqual(ui.grantChipLabels({
  role: 'collaborator',
  site_grants: [
    { name: 'Shop', role: 'editor' },
    { name: 'Blog', role: 'viewer' },
  ],
}), [
  { name: 'Shop', label: 'Edit' },
  { name: 'Blog', label: 'View' },
]);
assert.strictEqual(
  ui.COLLABORATOR_EMPTY,
  "You don't have a site yet. Ask the owner to give you access."
);
assert.ok(dashboard.includes(ui.COLLABORATOR_EMPTY));
assert.ok(ui.grantRemoveConfirm(
  { email: 'ada@example.co.uk', kind: 'user' },
  { name: 'Shop' }
).body.includes('They lose that site only.'));
const foot = ['Help', 'Privacy', 'Terms', 'Log out'];
assert.deepStrictEqual(ui.visibleNav({
  membership: 'collaborator',
  site_grants: [{ site_id: 'shop', role: 'editor' }],
}), ['Experiments', 'Sites'].concat(foot));
assert.deepStrictEqual(ui.visibleNav({
  membership: 'collaborator',
  site_grants: [{ site_id: 'shop', role: 'viewer' }, { site_id: 'blog', role: 'viewer' }],
}), ['Experiments', 'Sites'].concat(foot));
assert.deepStrictEqual(ui.visibleNav({
  membership: 'collaborator',
  site_grants: [],
}), ['Experiments'].concat(foot));
assert.strictEqual(ui.visibleNav({ membership: 'owner', site_grants: [] }), null);
assert.strictEqual(ui.visibleNav({ membership: 'member' }), null);
const editor = {
  membership: 'collaborator',
  site_grants: [{ site_id: 'shop', role: 'editor' }],
};
const viewer = {
  membership: 'collaborator',
  site_grants: [{ site_id: 'shop', role: 'viewer' }],
};
const none = { membership: 'collaborator', site_grants: [] };
assert.strictEqual(ui.allowedHash(editor, '#create'), true);
assert.strictEqual(ui.allowedHash(editor, '#preview'), true);
assert.strictEqual(ui.allowedHash(editor, '#status'), true);
assert.strictEqual(ui.allowedHash(editor, '#signals'), true);
assert.strictEqual(ui.allowedHash(editor, '#sites'), true);
assert.strictEqual(ui.allowedHash(editor, '#integrations'), false);
assert.strictEqual(ui.allowedHash(editor, '#audit'), false);
assert.strictEqual(ui.allowedHash(editor, '#team'), false);
assert.strictEqual(ui.allowedHash(editor, '#users'), false);
assert.strictEqual(ui.allowedHash(editor, '#account'), true);
assert.strictEqual(ui.allowedHash(viewer, '#preview'), true);
assert.strictEqual(ui.allowedHash(viewer, '#signals'), true);
assert.strictEqual(ui.allowedHash(viewer, '#create'), false);
assert.strictEqual(ui.allowedHash(viewer, '#status'), false);
assert.strictEqual(ui.allowedHash(none, '#home'), true);
assert.strictEqual(ui.allowedHash(none, '#account'), true);
assert.strictEqual(ui.allowedHash(none, '#sites'), false);
assert.strictEqual(ui.allowedHash(none, '#preview'), false);
assert.strictEqual(ui.allowedHash({ membership: 'member' }, '#integrations'), true);
assert.strictEqual(ui.allowedHash({ membership: 'owner' }, '#audit'), true);
assert.ok(/id="home-alerts"[^>]*\bhidden\b/.test(dashboard));
assert.ok(dashboard.includes('function syncHomeAlerts'));
assert.ok(dashboard.includes('pivitlab-snippet-traffic'));
assert.ok(!dashboard.includes('id="host-hits-card" open'));
const homeBlock = dashboard.slice(dashboard.indexOf('id="page-home"'), dashboard.indexOf('id="page-integrations"'));
const homeOrder = ['<h1 tabindex="-1">Experiments</h1>', 'id="home-alerts"', 'id="exp-list-table"', 'id="first-run"', 'id="sites-card"', 'id="host-hits-card"'];
let homeAt = -1;
homeOrder.forEach((label) => {
  const next = homeBlock.indexOf(label);
  assert.ok(next > homeAt, label);
  homeAt = next;
});
assert.ok(!homeBlock.includes('id="invite-card"'));
const usersBlock = dashboard.slice(dashboard.indexOf('id="page-users"'), dashboard.indexOf('id="page-account"'));
assert.ok(usersBlock.includes('id="invite-card"'));
assert.ok(dashboard.includes('id="page-account"'));
assert.ok(dashboard.includes('href="#account">Account</a>'));
assert.ok(!sidebarFoot.includes('>Sign out everywhere</button>'));
assert.strictEqual(ui.roleBadgeLabel({ membership: 'collaborator', site_grants: [{ role: 'editor' }] }), 'Edit');
assert.strictEqual(ui.roleBadgeLabel({ membership: 'collaborator', site_grants: [{ role: 'viewer' }] }), 'View');
assert.strictEqual(ui.roleBadgeLabel({ membership: 'collaborator', site_grants: [] }), '');
assert.ok(dashboard.includes('UI.visibleNav'));
assert.ok(dashboard.includes('id="team-access"'));
assert.ok(!dashboard.includes('id="team-role"'));
const accessSelect = dashboard.slice(
  dashboard.indexOf('<select id="team-access">'),
  dashboard.indexOf('</select>', dashboard.indexOf('<select id="team-access">'))
);
assert.ok(accessSelect.includes('>Edit</option>'));
assert.ok(accessSelect.includes('>View</option>'));
assert.ok(!accessSelect.includes('Owner'));
assert.ok(!accessSelect.includes('Member'));
const roleCell = dashboard.slice(dashboard.indexOf('function teamRoleCell'), dashboard.indexOf('function teamEditorHtml'));
assert.ok(roleCell.includes('>Owner</option>'));
assert.ok(roleCell.includes('>Member</option>'));
assert.ok(dashboard.includes('<h2>This agency</h2>'));
const usersType = dashboard.slice(
  dashboard.indexOf('<select id="users-type">'),
  dashboard.indexOf('</select>', dashboard.indexOf('<select id="users-type">'))
);
assert.ok(usersType.includes('>Owner</option>'));
assert.ok(usersType.includes('>Member</option>'));
assert.ok(dashboard.includes('id="sites-signals-help"'));
assert.ok(dashboard.includes('UI.sitesSignalsHelp'));
assert.ok(dashboard.includes('BillingUI.isBillingEnabled'));
assert.ok(dashboard.includes('free_test_only'));
assert.ok(dashboard.includes('billing_enabled'));
assert.ok(dashboard.includes('UI.snapshotNoteHtml'));
assert.ok(dashboard.includes('class="btn btn-primary" data-open='));
assert.ok(dashboard.includes('function testTrafficToolsMarkup'));
assert.ok(dashboard.includes('sessionMe.superadmin !== true'));
assert.ok(dashboard.includes('.plan-free-tick'));
assert.ok(dashboard.includes('#health-panel { margin-bottom: 20px; }'));
assert.ok(dashboard.includes('.peek-banner.owner-note { margin: 16px 0; }'));
assert.ok(!dashboard.includes('Pivitlab'));

assert.strictEqual(ui.PHONE_BASICS_QUERY, '(max-width: 720px)');
assert.strictEqual(ui.phoneBasicsQuery(), '(max-width: 720px)');
assert.strictEqual(ui.desktopOnlySentence('Managing team members and roles'), 'Managing team members and roles is available on desktop.');
assert.strictEqual(ui.desktopOnlySentence('Setting up integrations'), 'Setting up integrations is available on desktop.');
assert.strictEqual(ui.desktopOnlySentence('The getting-started checklist'), 'The getting-started checklist is available on desktop.');
assert.strictEqual(ui.desktopOnlySentence('  Editing goals.  '), 'Editing goals is available on desktop.');
assert.strictEqual(ui.desktopOnlySentence(''), '');
assert.strictEqual(ui.desktopOnlySentence(['', '  ']), '');
assert.strictEqual(
  ui.desktopOnlySentence(['The visits chart', 'top pages', 'top sources']),
  'The visits chart, top pages and top sources are available on desktop.'
);
assert.strictEqual(
  ui.desktopOnlySentence('Snippet traffic|Send to GA4'),
  'Snippet traffic and Send to GA4 are available on desktop.'
);
assert.strictEqual(
  ui.desktopOnlySentence(['Send to GA4', 'dataLayer events']),
  'Send to GA4 and dataLayer events are available on desktop.'
);
const teamNote = ui.desktopOnlyNoteInner('Managing team members and roles');
assert.ok(teamNote.includes('class="phone-only-icon"'));
assert.ok(teamNote.includes('aria-hidden="true"'));
assert.ok(teamNote.includes('<span>Managing team members and roles is available on desktop.</span>'));
assert.ok(ui.desktopOnlyNoteInner('<b>Team</b>').includes('&lt;b&gt;Team&lt;/b&gt; is available on desktop.'));
assert.strictEqual(ui.desktopOnlyNoteInner(''), '');
assert.strictEqual(ui.isPhoneBasics(true), true);
assert.strictEqual(ui.isPhoneBasics(false), false);
assert.strictEqual(ui.isPhoneBasics(undefined), false);
assert.strictEqual(ui.phoneDesktopRoute('#create'), true);
assert.strictEqual(ui.phoneDesktopRoute('#preview'), true);
assert.strictEqual(ui.phoneDesktopRoute('#integrations'), true);
assert.strictEqual(ui.phoneDesktopRoute('#team'), true);
assert.strictEqual(ui.phoneDesktopRoute('#users'), true);
assert.strictEqual(ui.phoneDesktopRoute('#audit?page=2'), true);
assert.strictEqual(ui.phoneDesktopRoute('#home'), false);
assert.strictEqual(ui.phoneDesktopRoute('#sites'), false);
assert.strictEqual(ui.phoneDesktopRoute('#status'), false);
assert.strictEqual(ui.phoneDesktopRoute('#signals'), false);
assert.strictEqual(ui.phoneDesktopRoute('#account'), false);
assert.strictEqual(ui.phoneDesktopRoute('#experiment/11111111-1111-1111-1111-111111111111/results'), false);
assert.strictEqual(ui.phoneDesktopAction('preview'), true);
assert.strictEqual(ui.phoneDesktopAction('make-edits'), true);
assert.strictEqual(ui.phoneDesktopAction('archive-experiment'), true);
assert.strictEqual(ui.phoneDesktopAction('test-traffic'), true);
assert.strictEqual(ui.phoneDesktopAction('set-status'), false);
assert.strictEqual(ui.phoneDesktopAction('tab'), false);
assert.ok(dashboard.includes('function phoneBasics()'));
assert.ok(dashboard.includes('if (phoneBasics()) return;'));
assert.ok(dashboard.includes('UI.phoneDesktopAction(action)'));
const phoneRoutes = ['page-create', 'page-preview', 'page-integrations', 'page-team', 'page-users', 'page-audit'];
phoneRoutes.forEach((id) => {
  const open = dashboard.indexOf(`id="${id}"`);
  assert.ok(open > -1, id);
  assert.ok(dashboard.slice(open, open + 80).includes('phone-route'), id);
});
assert.ok(!dashboard.slice(dashboard.indexOf('id="page-status"'), dashboard.indexOf('id="page-status"') + 80).includes('phone-route'));
assert.ok(!dashboard.slice(dashboard.indexOf('id="page-signals"'), dashboard.indexOf('id="page-signals"') + 80).includes('phone-route'));
assert.ok(dashboard.includes('@media (max-width: 720px)'));
assert.ok(dashboard.includes('.phone-route > :not(.phone-only-note)'));
assert.ok(dashboard.includes('id="new-experiment-phone"'));
assert.ok(dashboard.includes('<th>Site</th>'));
assert.ok(dashboard.includes('data-label="Result"'));
assert.ok(dashboard.includes('class="phone-extra"'));
assert.ok(dashboard.includes('id="host-hits-card"'));
assert.ok(dashboard.includes('snippet-traffic phone-hide'));
assert.ok(dashboard.includes('id="settings-danger"'));
assert.ok(dashboard.includes('id="signals-chart" class="phone-hide"'));
assert.ok(dashboard.includes('data-snippet-test'));
assert.ok(!dashboard.includes('Only available on desktop'));
assert.ok(!dashboard.includes('Only available on Desktop'));
assert.ok(dashboard.includes('function paintDesktopOnlyNotes'));
assert.ok(dashboard.includes('UI.desktopOnlyNoteInner'));
assert.ok(dashboard.includes('function desktopOnlyLabelsFor'));
assert.ok(dashboard.includes('.phone-only-note .phone-only-icon'));
assert.ok(dashboard.includes('background: #1c2436'));
const desktopNoteRule = dashboard.slice(dashboard.indexOf('.phone-only-note {'), dashboard.indexOf('.phone-only-note .phone-only-icon'));
assert.ok(desktopNoteRule.includes('display: none'));
assert.ok(dashboard.includes('.phone-only-note { display: flex; }'));
const desktopLabels = [...dashboard.matchAll(/data-desktop-only="([^"]+)"/g)].map((match) => match[1]);
assert.ok(desktopLabels.length >= 16, `expected a label on every notice, got ${desktopLabels.length}`);
desktopLabels.forEach((label) => {
  const sentence = ui.desktopOnlySentence(label);
  assert.ok(/ (is|are) available on desktop\.$/.test(sentence), sentence);
});
[
  'Creating an experiment',
  'The getting-started checklist',
  'Snippet traffic',
  'Setting up integrations',
  'The visits chart|top pages|top sources',
  'Previewing and managing variants',
  'Reading the audit log',
  'Managing team members and roles',
  'Managing users across agencies',
  'Editing variants',
  'Editing goals',
  'Managing test traffic',
  'The results table|charts|Bayesian analysis',
  'Send to GA4|dataLayer events',
  'Archiving or deleting this experiment',
  'Archiving this experiment',
].forEach((label) => {
  assert.ok(desktopLabels.includes(label), label);
});
assert.ok(dashboard.includes('data-desktop-also="Send to GA4"'));
assert.ok(dashboard.includes('data-desktop-also-for="ga4-admin-card"'));
function labelsIn(slice) {
  return [...slice.matchAll(/data-desktop-only="([^"]+)"/g)].map((match) => match[1]);
}
function assertUniqueLabels(slice, name) {
  const found = labelsIn(slice);
  assert.strictEqual(new Set(found).size, found.length, `${name} repeats a notice`);
}
const homeSlice = dashboard.slice(dashboard.indexOf('id="page-home"'), dashboard.indexOf('id="page-integrations"'));
assertUniqueLabels(homeSlice, 'home');
assert.deepStrictEqual(labelsIn(homeSlice), [
  'Creating an experiment',
  'The getting-started checklist',
  'Snippet traffic',
]);
['page-integrations', 'page-signals', 'page-create', 'page-preview', 'page-audit', 'page-team', 'page-users'].forEach((id) => {
  const open = dashboard.indexOf(`id="${id}"`);
  const next = dashboard.indexOf('id="page-', open + 10);
  assertUniqueLabels(dashboard.slice(open, next), id);
});
const detailFn = dashboard.slice(dashboard.indexOf('function renderDetail'), dashboard.indexOf('function detailPreviewPage'));
assertUniqueLabels(detailFn, 'experiment');
const detailPanels = [...detailFn.matchAll(/data-tab-panel="([^"]+)"[\s\S]*?(?=<div data-tab-panel=|`;)/g)];
detailPanels.forEach((panel) => assertUniqueLabels(panel[0], panel[1]));
const routeFn = dashboard.slice(dashboard.indexOf('async function applyRoute'), dashboard.indexOf('function agencyCanChange'));
assert.ok(routeFn.indexOf('collaboratorBlocked') > -1);
assert.ok(routeFn.indexOf('collaboratorBlocked') < routeFn.indexOf("hash === '#create'"));
assert.ok(routeFn.includes('function focusRouteHeading') || dashboard.includes('function focusRouteHeading'));
assert.ok(dashboard.includes('prefers-reduced-motion: reduce'));
assert.ok(dashboard.includes('heading.focus({ preventScroll: true })'));
assert.ok(dashboard.includes('UI.routeScrollReset'));
assert.ok(dashboard.includes('tabindex="-1"'));
assert.ok(dashboard.includes('class="wizard-primary"'));
assert.ok(dashboard.includes('id="wizard-advanced"'));
assert.ok(dashboard.includes('<summary>Advanced</summary>'));
assert.ok(dashboard.includes('class="wizard-installed-label">Snippet installed</span>'));
assert.ok(dashboard.includes('wizard-snippet-installed-btn'));
assert.ok(dashboard.slice(dashboard.indexOf('id="wizard-snippet-installed"'), dashboard.indexOf('id="wizard-card"')).includes('plan-free-tick'));
assert.ok(dashboard.includes('id="wizard-snippet-installed-btn"'));
assert.ok(dashboard.includes('aria-haspopup="dialog"'));
assert.ok(dashboard.includes('openSnippetTest(siteId, button)'));
assert.ok(dashboard.includes('UI.wizardAdjacentStep'));
assert.ok(dashboard.includes('UI.wizardSkipsInstall'));
const createStep = dashboard.slice(dashboard.indexOf('id="wizard-step-1"'), dashboard.indexOf('id="wizard-step-2"'));
assert.ok(createStep.includes('id="wizard-name"'));
assert.ok(createStep.includes('id="wizard-site"'));
assert.ok(createStep.indexOf('id="wizard-name"') < createStep.indexOf('id="wizard-site"'));
assert.ok(createStep.indexOf('id="wizard-url"') < createStep.indexOf('id="wizard-advanced"'));
assert.ok(createStep.indexOf('<summary>Advanced</summary>') < createStep.indexOf('id="wizard-type"'));
['wizard-type', 'wizard-match', 'wizard-element', 'wizard-hosts', 'wizard-client', 'wizard-activation', 'wizard-ga4', 'wizard-datalayer', 'wizard-integrations-owner'].forEach((id) => {
  assert.ok(createStep.includes(`id="${id}"`), id);
});
assert.ok(!createStep.includes('An Owner sets Send to GA4 and dataLayer events.'));
assert.ok(createStep.includes('Live tests count real visitors and wait at least 14 days.'));
assert.ok(!createStep.includes('fixed sample of'));
assert.ok(!createStep.includes('This looks for about four seconds'));
assert.ok(!createStep.includes('This is the usual setting'));
assert.ok(createStep.includes('Sites this experiment may run on.'));
assert.ok(!createStep.includes('Separate extra domains'));
assert.ok(!createStep.includes('value="manual"'));
assert.ok(dashboard.includes('manualActivationOffered'));
assert.ok(dashboard.includes('trammlTemplateOffered'));
assert.ok(dashboard.includes('New from template: Tramml AI Arrival Catch'));
assert.strictEqual(ui.trammlTemplateOffered({ superadmin: true }), true);
assert.strictEqual(ui.trammlTemplateOffered({ membership: 'owner' }), false);
assert.ok(dashboard.includes('the page calls pivit.activate'));
assert.ok(dashboard.includes('function wizardMaySetIntegrations()'));
assert.ok(dashboard.includes('function wizardCreateIntegrationBody()'));
assert.ok(dashboard.includes('...wizardCreateIntegrationBody()'));
assert.ok(dashboard.includes("return UI.collaboratorKind(sessionMe) !== 'edit';"));
assert.ok(dashboard.includes('id="page-create" class="page phone-route"'));
assert.ok(dashboard.includes('data-desktop-only="Creating an experiment"'));
assert.ok(dashboard.slice(dashboard.indexOf('id="page-create"'), dashboard.indexOf('id="page-create"') + 280).includes('phone-only-note'));

const siteRowCss = dashboard.slice(dashboard.indexOf('.site-row {'), dashboard.indexOf('.snippet-check'));
const siteRowPhoneAt = siteRowCss.indexOf('@media (max-width: 720px)');
assert.ok(siteRowPhoneAt > -1);
const siteRowBase = siteRowCss.slice(0, siteRowPhoneAt);
const siteRowPhone = siteRowCss.slice(siteRowPhoneAt);
assert.ok(siteRowBase.includes('justify-content: space-between'));
assert.ok(siteRowBase.includes('.site-main { flex: 1 1 0%; min-width: 0; }'));
assert.ok(!siteRowBase.includes('flex-direction: column'));
assert.ok(siteRowPhone.includes('flex-direction: column'));
assert.ok(siteRowPhone.includes('justify-content: flex-start'));
assert.ok(siteRowPhone.includes('overflow-wrap: anywhere'));
assert.ok(siteRowPhone.includes('min-width: 0'));
assert.ok(siteRowPhone.includes('.site-status { display: block;'));
assert.ok(!siteRowPhone.includes('position:'));
assert.ok(!/margin:\s*-/.test(siteRowPhone));
assert.ok(dashboard.includes('class="site-main"'));
assert.ok(dashboard.includes('class="site-name"'));
assert.ok(dashboard.includes('class="hint site-domain"'));
assert.ok(dashboard.includes('class="hint site-status"'));
const sitesCardFn = dashboard.slice(dashboard.indexOf('function paintSitesCard'), dashboard.indexOf('function showFormWarning'));
assert.ok(sitesCardFn.includes('>Edit</button>'));
assert.ok(sitesCardFn.includes('>Remove</button>'));
assert.ok(sitesCardFn.includes('>Test your snippet</button>'));
assert.ok(sitesCardFn.includes('class="btn-ghost" data-site-edit-toggle'));
assert.ok(sitesCardFn.includes('class="btn-danger" data-site-remove'));
assert.ok(!sitesCardFn.includes('phone-hide" data-site-edit'));
assert.ok(!sitesCardFn.includes('phone-hide" data-site-remove'));
const integrationsFn = dashboard.slice(dashboard.indexOf('function paintIntegrations'), dashboard.indexOf('function siteListSignature'));
assert.ok(integrationsFn.includes('class="site-row"'));
assert.ok(integrationsFn.includes('class="site-main"'));
assert.ok(integrationsFn.includes('class="site-name"'));

console.log('admin-ui tests passed');
