// Tramml AI Arrival Catch preset: domain normalisation, goal lists, snippet
// config, and the platform-admin UI gate. Database creation is covered in
// tramml-template-db.test.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const template = require('../src/tramml-template');
const ui = require('../public/admin-ui');
const { buildPlan } = require('../src/plan');

assert.strictEqual(template.normaliseClientDomain('cantsaythat.co.uk').domain, 'cantsaythat.co.uk');
assert.strictEqual(template.normaliseClientDomain('https://cantsaythat.co.uk/').domain, 'cantsaythat.co.uk');
assert.strictEqual(template.normaliseClientDomain('https://www.cantsaythat.co.uk/shop').domain, 'cantsaythat.co.uk');
assert.strictEqual(template.normaliseClientDomain('  HTTPS://CantSayThat.co.uk/path/  ').domain, 'cantsaythat.co.uk');
assert.strictEqual(template.normaliseClientDomain('').ok, false);
assert.strictEqual(template.normaliseClientDomain('not a domain').ok, false);
assert.strictEqual(template.normaliseClientDomain('localhost').ok, false);

assert.strictEqual(template.experimentName('cantsaythat.co.uk'), 'Tramml AI Arrival Catch (50/50) – cantsaythat.co.uk');

assert.strictEqual(template.normaliseGoalPreset('ecommerce').preset, 'ecommerce');
assert.strictEqual(template.normaliseGoalPreset('lead-gen').preset, 'lead-gen');
assert.strictEqual(template.normaliseGoalPreset('lead_gen').preset, 'lead-gen');
assert.strictEqual(template.normaliseGoalPreset('Lead-gen').preset, 'lead-gen');
assert.strictEqual(template.normaliseGoalPreset('shop').ok, false);

const ecommerce = template.templateGoals('ecommerce');
assert.strictEqual(ecommerce.length, 3);
assert.deepStrictEqual(ecommerce[0], { name: 'Purchase', type: 'custom', event: 'purchase', primary: true });
assert.deepStrictEqual(ecommerce[1], { name: 'Add to bag', type: 'custom', event: 'add_to_cart' });
assert.deepStrictEqual(ecommerce[2], { name: 'Begin checkout', type: 'custom', event: 'begin_checkout' });

const lead = template.templateGoals('lead-gen');
assert.strictEqual(lead.length, 2);
assert.deepStrictEqual(lead[0], { name: 'Lead / Enquiry', type: 'custom', event: 'generate_lead', primary: true });
assert.deepStrictEqual(lead[1], { name: 'CTA click', type: 'click', selector: '.cta' });

const planned = buildPlan({
  baseline_rate: 0.03,
  effect_choice: 'small',
  min_runtime_days: 14,
  variant_count: 2,
  weights: [50, 50],
});
assert.strictEqual(planned.ok, true);
assert.strictEqual(planned.plan.effect_choice, 'small');
assert.strictEqual(planned.plan.min_runtime_days, 14);
assert.strictEqual(planned.plan.relative_effect, 0.05);

const experiment = {
  id: '11111111-1111-4111-8111-111111111111',
  activation_type: 'manual',
  variants: [
    { id: 'control-id', name: 'Control', traffic_split: 50 },
    { id: 'arrival-id', name: 'Arrival', traffic_split: 50 },
  ],
};
assert.strictEqual(template.isTrammlArrivalCatch(experiment), true);
assert.strictEqual(template.isTrammlArrivalCatch({ activation_type: 'page_load', variants: experiment.variants }), false);
assert.strictEqual(template.isTrammlArrivalCatch({
  activation_type: 'manual',
  variants: [{ id: 'a', name: 'Control' }, { id: 'b', name: 'Challenger' }],
}), false);
assert.deepStrictEqual(template.pivitlabConfig(experiment), {
  pivitlab: {
    experiment_id: experiment.id,
    variant_map: {
      'control-id': 'control',
      'arrival-id': 'arrival',
    },
  },
});
assert.ok(template.pivitlabConfigText(experiment).includes('"experiment_id": "11111111-1111-4111-8111-111111111111"'));
assert.strictEqual(
  template.activationCall(experiment.id),
  "window.pivit.push(['activate', '11111111-1111-4111-8111-111111111111'])"
);

assert.strictEqual(template.templateOffered({ superadmin: true }), true);
assert.strictEqual(template.templateOffered({ superadmin: true, viewAs: true }), false);
assert.strictEqual(template.templateOffered({ membership: 'owner' }), false);
assert.strictEqual(template.templateOffered(null), false);

assert.strictEqual(ui.trammlTemplateOffered({ superadmin: true }), true);
assert.strictEqual(ui.trammlTemplateOffered({ superadmin: true, view_as: { id: 'x' } }), false);
assert.strictEqual(ui.trammlTemplateOffered({ membership: 'owner' }), false);
assert.strictEqual(ui.trammlTemplateOffered({ membership: 'member' }), false);
assert.strictEqual(ui.trammlTemplateOffered(null), false);
assert.strictEqual(ui.trammlSnippetOffered({ superadmin: true }, experiment), true);
assert.strictEqual(ui.trammlSnippetOffered({ membership: 'owner' }, experiment), false);
assert.strictEqual(ui.trammlSnippetOffered({ superadmin: true }, { activation_type: 'manual', variants: [] }), false);
assert.deepStrictEqual(ui.trammlSnippetConfig(experiment), template.pivitlabConfig(experiment));
assert.strictEqual(ui.trammlActivationCall(experiment.id), template.activationCall(experiment.id));

const dashboard = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
assert.ok(dashboard.includes('id="tramml-template-btn"'));
assert.ok(dashboard.includes('New from template: Tramml AI Arrival Catch'));
assert.ok(dashboard.includes('trammlTemplateOffered'));
assert.ok(dashboard.includes('trammlSnippetOffered'));
assert.ok(dashboard.includes('/api/experiments/from-template'));
assert.ok(dashboard.includes('id="tramml-snippet-config"'));
assert.ok(!dashboard.includes('Pivitlab'));

const terms = fs.readFileSync(path.join(__dirname, '../public/terms.html'), 'utf8');
assert.ok(!terms.includes('from-template'));
const billing = fs.readFileSync(path.join(__dirname, '../src/billing.js'), 'utf8');
assert.ok(!billing.includes('from-template'));
const snippet = fs.readFileSync(path.join(__dirname, '../snippet/ab.js'), 'utf8');
assert.ok(!snippet.includes('from-template'));

console.log('tramml template tests passed');
