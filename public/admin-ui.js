// Pure UI decisions for the owner admin. Kept free of DOM so the draft/empty
// rules can be checked without a browser. Loaded as a classic script in the
// dashboard (window.PivitUI) and via require() in scripts/admin-ui.test.js.
(function (root, factory) {
  const plan = (typeof module === 'object' && module.exports) ? require('../src/plan') : root.PivitPlan;
  const api = factory(plan);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PivitUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (plan) {
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function shortUrl(url) {
    if (!url) return '—';
    let text = String(url).replace(/^https?:\/\//i, '').replace(/\/$/, '');
    if (text.length > 42) text = text.slice(0, 40) + '…';
    return text;
  }

  // "variant-b" → "B" so the experiments list can read "B leading · 68% prob. best".
  function shortVariantLabel(name) {
    const text = String(name || '').trim();
    if (!text) return 'Variant';
    if (/^control$/i.test(text)) return 'Control';
    const matched = text.match(/^(?:variant|challenger)[\s_-]*([a-z0-9]+)$/i);
    if (matched) return matched[1].length <= 2 ? matched[1].toUpperCase() : matched[1];
    return text;
  }

  function visitorTotal(bayes) {
    if (!bayes) return 0;
    const total = Number(bayes.total_visitors);
    return Number.isFinite(total) && total > 0 ? total : 0;
  }

  // Signal column on the experiments list.
  // A running test does not announce a winner from a live probability.
  // The server sends mode; without one, the column stays a health check.
  function signalText(status, reading) {
    if (status === 'draft') return 'No data yet';
    const mode = reading && reading.mode;
    const days = reading ? Number(reading.days_elapsed) || 0 : 0;
    const min = reading ? Number(reading.min_runtime_days) || 0 : 0;
    if (mode === 'unplanned') return status === 'paused' ? 'Paused · set a plan' : 'Set a plan';
    if (mode === 'data_problem') return status === 'paused' ? 'Paused · data problem' : 'Data problem';
    if (mode === 'verdict') return status === 'paused' ? 'Paused · verdict ready' : 'Verdict ready';
    if (mode === 'peeked') return 'Peeked · not a verdict';
    if (mode === 'blind') {
      const head = status === 'paused' ? 'Paused · health check' : 'Health check';
      return min ? `${head} · ${days} of ${min} days` : head;
    }
    const visitors = visitorTotal(reading);
    if (status === 'paused') return visitors === 0 ? 'Paused · last: Control' : 'Paused';
    if (status === 'archived') return visitors === 0 ? 'No data yet' : 'Archived';
    if (status === 'running') return visitors === 0 ? 'No data yet' : 'Health check';
    return 'No data yet';
  }

  function plannerShell(prefix) {
    const id = escapeHtml(prefix);
    return `<div class="planner" data-planner="${id}">
      <h2>How big a change are you looking for?</h2>
      <p class="hint">You can leave the suggestion. pivitlab turns it into the visitors you need, and saves a plan either way. The percentage on a button is the relative change to detect. The baseline conversion rate is separate, and you can change it under Advanced.</p>
      <div class="choice-grid">
      <div class="choice-row" role="radiogroup" aria-label="Size of change">
        <button type="button" class="choice" data-plan-choice="small" aria-pressed="false"><span class="choice-label">Small change</span><span class="choice-hint">about 5% relative</span></button>
        <button type="button" class="choice" data-plan-choice="medium" aria-pressed="true"><span class="choice-label">Medium</span><span class="choice-hint">about 10% relative</span></button>
        <button type="button" class="choice" data-plan-choice="big" aria-pressed="false"><span class="choice-label">Big</span><span class="choice-hint">about 20% relative</span></button>
        <button type="button" class="choice" data-plan-choice="custom" aria-pressed="false"><span class="choice-label">Custom</span><span class="choice-hint">your own figures</span></button>
      </div>
      </div>
      <p class="plan-sentence" id="${id}-plan-sentence"></p>
      <p class="hint" id="${id}-plan-meta"></p>
      <p class="hint" id="${id}-baseline-note"></p>
      <details class="plan-more">
        <summary>More info</summary>
        <div class="accordion-body">
          <h3>Why traffic sets how long a test takes</h3>
          <p>A test is like flipping a coin to check whether it is weighted.</p>
          <ul>
            <li><strong>Flip it 10 times, get 6 heads.</strong> That could easily be luck. You can't tell.</li>
            <li><strong>Flip it 1,000 times, get 600 heads.</strong> That's no accident. The coin is weighted.</li>
          </ul>
          <p>Your website works the same way. Every visitor is a flip of the coin. Conversion rates go up and down by themselves, so a few extra sales after a change might just be a good week. The more visitors you have, the sooner you can tell a real improvement from luck.</p>
          <ul>
            <li><strong>More visitors, a faster answer.</strong> Double your traffic and the test takes roughly half as long.</li>
            <li><strong>Small changes are hard to spot.</strong> A tiny difference is easily lost in the everyday ups and downs. Halve the change you're looking for and you need about four times the visitors.</li>
            <li><strong>Fewer sales means slower learning.</strong> What counts is conversions. A page where 1 in 100 people buy needs far more visitors than one where 1 in 10 do.</li>
          </ul>
          <p>pivitlab reads the result once, at the planned sample. The weeks below are how long those visitors take to arrive. The test also waits out the minimum runtime, and it does not call a winner before both are in.</p>
          <h3>Small, medium and large sites</h3>
          <div id="${id}-site-examples"></div>
        </div>
      </details>
      <details>
        <summary>Advanced</summary>
        <div class="accordion-body">
          <label for="${id}-baseline">Assumed baseline conversion rate (%)</label>
          <p class="hint">How many visitors convert today. pivitlab assumes 3% until there is past data, and you can change it. This is not the relative change selected above.</p>
          <input id="${id}-baseline" type="number" min="0.1" max="99" step="0.1" value="3">
          <label for="${id}-relative">Relative change to detect (%)</label>
          <p class="hint">The size of change this plan is built to detect. Medium is about 10% relative. It is not the baseline conversion rate.</p>
          <input id="${id}-relative" type="number" min="1" max="200" step="0.5" value="10">
          <label for="${id}-weekly">Visitors you expect in a week</label>
          <input id="${id}-weekly" type="number" min="0" step="1">
          <label for="${id}-weeks">Minimum runtime (weeks)</label>
          <input id="${id}-weeks" type="number" min="1" max="26" step="1" value="2">
          <p class="hint" id="${id}-week-warn"></p>
          <p class="hint" id="${id}-maths"></p>
        </div>
      </details>
    </div>`;
  }

  // Draft, or a test that has not recorded a visitor, must not show rates or
  // a Bayesian read (those sit near 50/50 with no evidence).
  function resultsGated(status, visitors) {
    return status === 'draft' || !(Number(visitors) > 0);
  }

  function overviewBanner(status, visitors) {
    if (status === 'draft') {
      return {
        show: true,
        text: 'Not running — Bayesian and conversion rates stay hidden until you collect traffic. Install the snippet, then start.',
      };
    }
    if (!(Number(visitors) > 0)) {
      return {
        show: true,
        text: 'No traffic yet — rates and probability best stay hidden until visitors arrive.',
      };
    }
    return { show: false, text: '' };
  }

  function showNextSteps(status, visitors) {
    return status === 'draft' || !(Number(visitors) > 0);
  }

  // Overview checklist. A line links to the tab that does the work, and a
  // tick means that part is already done. The card goes away once every
  // line is ticked. Snippet verification lives on Sites. Start and pause
  // live on the experiment header.
  function experimentNextSteps(experiment, site) {
    const exp = experiment || {};
    const variants = Array.isArray(exp.variants) ? exp.variants : [];
    const challenger = variants.some((variant) => {
      if (!variant) return false;
      const name = String(variant.name || '').trim();
      if (name && !/^control$/i.test(name)) return true;
      return Array.isArray(variant.changes) && variant.changes.length > 0;
    });
    const variantsDone = variants.length > 1 || challenger;
    const sharedGoals = Array.isArray(exp.goals) ? exp.goals.length : 0;
    const variantGoals = variants.some((variant) => variant && Array.isArray(variant.goals) && variant.goals.length > 0);
    const goalDone = sharedGoals > 0 || variantGoals;
    const snippetDone = !!(site && site.verified === true);
    const startedDone = exp.status === 'running' || exp.status === 'paused' || !!exp.started_at;
    const steps = [
      { id: 'variants', label: 'Variants added', tab: 'variants', done: variantsDone },
      { id: 'goal', label: 'Goal set', tab: 'goals', done: goalDone },
      { id: 'snippet', label: 'Snippet verified', tab: 'sites', done: snippetDone },
      { id: 'started', label: 'Started', tab: 'start', done: startedDone },
    ];
    return { visible: steps.some((step) => !step.done), steps };
  }

  function nextStepControl(step) {
    const label = escapeHtml(step.label);
    const name = step.done ? `Done: ${label}` : label;
    if (step.tab === 'sites') {
      return `<button type="button" class="linkish" data-go="#sites" aria-label="${name}">${label}</button>`;
    }
    if (step.tab === 'start') {
      return `<button type="button" class="linkish" data-action="focus-start" aria-label="${name}">${label}</button>`;
    }
    return `<button type="button" class="linkish" data-action="tab" data-tab="${escapeHtml(step.tab)}" aria-label="${name}">${label}</button>`;
  }

  function nextStepsHtml(experiment, site) {
    const state = experimentNextSteps(experiment, site);
    if (!state.visible) return '';
    const items = state.steps.map((step) => {
      const klass = step.done ? ' class="is-done"' : '';
      const tick = step.done ? '✓' : '';
      return `<li${klass}><span class="tick" aria-hidden="true">${tick}</span>${nextStepControl(step)}</li>`;
    }).join('');
    return `<div class="card" id="next-steps"><div class="kicker">Next steps</div><ul class="next-steps">${items}</ul></div>`;
  }

  // A plan saved before the duration cap can still say "roughly 8,187 weeks".
  // Rebuild the sentence from the figures so that number is not shown.
  function displayPlanSentence(stored) {
    if (!stored || typeof stored !== 'object') return '';
    if (stored.demo === true) return stored.sentence || '';
    if (plan && typeof plan.planSentence === 'function' && stored.visitors_per_variant != null) {
      return plan.planSentence({
        visitorsPerVariant: stored.visitors_per_variant,
        estimatedWeeks: stored.estimated_weeks,
      });
    }
    const text = String(stored.sentence || '');
    if (/\b[\d,]{4,}\s+weeks?\b/.test(text)) {
      return plan && plan.DURATION_WAITING
        ? plan.DURATION_WAITING
        : "We'll estimate duration once your site has some traffic.";
    }
    return text;
  }

  function statusAction(status) {
    if (status === 'draft') return { label: 'Start experiment', next: 'running' };
    if (status === 'running') return { label: 'Pause', next: 'paused' };
    if (status === 'paused') return { label: 'Resume', next: 'running' };
    return null;
  }

  // cacheMs is the snippet's config cache. 0 means the next page load, because
  // the snippet asks again every time and does not keep the answer.
  function liveTimingNote(cacheMs) {
    const ms = Number(cacheMs);
    let when = 'on the next page load';
    if (Number.isFinite(ms) && ms >= 1000) {
      if (ms >= 60000) {
        const minutes = Math.max(1, Math.round(ms / 60000));
        when = minutes === 1 ? 'within 1 minute' : `within ${minutes} minutes`;
      } else {
        const seconds = Math.max(1, Math.round(ms / 1000));
        when = seconds === 1 ? 'within 1 second' : `within ${seconds} seconds`;
      }
    }
    return `A start, a pause, or a rollback goes live ${when}. Pausing stops the variant for every new page load. A tab that is already open keeps what it has until that person reloads.`;
  }

  // A read that started before a confirmed write must not paint the old status.
  // A read that started after the write is the newer server state.
  function displayedStatus(readStatus, confirm, readStartedAt) {
    if (!confirm || confirm.status == null || confirm.status === '') return readStatus;
    if (Number(readStartedAt) < Number(confirm.at) && readStatus !== confirm.status) return confirm.status;
    return readStatus;
  }

  const PLAN_PRESETS = { small: 5, medium: 10, big: 20 };

  // Same baseline, change and variants as the plan on screen. Weekly traffic
  // is the only thing that changes, and the sentences are buildPlan's own.
  function trafficGuideHtml(input) {
    if (!plan || typeof plan.siteDurationExamples !== 'function') {
      return '<p class="hint">Examples are unavailable.</p>';
    }
    const examples = plan.siteDurationExamples(input || {});
    const failed = examples.find((row) => !row.ok);
    if (!examples.length || failed) {
      const message = failed && failed.error ? failed.error : 'Enter a baseline and a change to see these examples.';
      return `<p class="hint">${escapeHtml(message)}</p>`;
    }
    const small = examples.find((row) => row.id === 'small');
    const intro = small
      ? `<p class="hint">Same baseline, change and variants as the plan above. Only the weekly visits change. A small site is ${escapeHtml(small.range)}.</p>`
      : '';
    const cards = examples.map((row) => {
      let sentence = row.sentence;
      if (Number(row.estimated_weeks) > (plan.MAX_DURATION_WEEKS || 52)) {
        const visitors = Number(row.visitors_per_variant).toLocaleString('en-GB');
        sentence = `You'll need about ${visitors} visitors per variant. More than a year at ${row.weekly_label} visits a week.`;
      }
      return `<section class="site-example">
        <h3>${escapeHtml(row.label)}</h3>
        <p class="range">${escapeHtml(row.range)}, at ${escapeHtml(row.weekly_label)} visits a week</p>
        <p class="plan-sentence">${escapeHtml(sentence)}</p>
      </section>`;
    }).join('');
    return `${intro}<div class="site-examples">${cards}</div>`;
  }

  function plannerChoice(relativePct) {
    const value = Number(relativePct);
    if (!Number.isFinite(value)) return 'custom';
    const match = Object.keys(PLAN_PRESETS).find((key) => Math.abs(PLAN_PRESETS[key] - value) < 0.05);
    return match || 'custom';
  }

  // Typing any figure leaves the presets. A relative value that lands on
  // 5, 10 or 20 selects that preset again.
  function plannerSelectionAfterEdit(field, relativePct) {
    if (field === 'relative') return plannerChoice(relativePct);
    return 'custom';
  }

  function showSupportBar({ superadmin, viewing, otherAccounts } = {}) {
    if (viewing) return true;
    return superadmin === true && Number(otherAccounts) > 0;
  }

  function supportViewCopy(viewing, name) {
    if (viewing) {
      const label = name ? String(name) : 'this agency';
      return `Support view: you are looking at ${label}, read-only. This view is logged.`;
    }
    return 'Support view: see another agency read-only. Every view is logged.';
  }

  // Visible role names. The session role and the database columns stay as they are.
  function roleBadgeLabel({ superadmin, membership, viewer, site_grants } = {}) {
    if (viewer === true) return 'Viewer';
    if (superadmin === true) return 'Platform admin';
    if (membership === 'member') return 'Member';
    if (membership === 'collaborator') {
      const kind = collaboratorKind({ membership, site_grants });
      if (kind === 'edit') return 'Edit';
      if (kind === 'view') return 'View';
      return '';
    }
    return 'Owner';
  }

  function membershipWord(role) {
    if (role === 'owner') return 'Owner';
    if (role === 'member') return 'Member';
    return role || 'unknown';
  }

  function grantWord(role) {
    if (role === 'editor') return 'Edit';
    if (role === 'viewer') return 'View';
    return '';
  }

  function auditActorLabel(label) {
    const text = label == null ? '' : String(label);
    if (text === 'superadmin') return 'Platform admin';
    if (text === 'client') return 'Viewer';
    return text || 'Unknown';
  }

  const OWNER_PASSWORD_BANNER = 'You signed in with the owner password. Day to day, sign in by email at info@heclr.com. This password is only the fallback.';

  function showOwnerPasswordBanner(emergency, dismissed) {
    return emergency === true && dismissed !== true;
  }

  const MAX_VARIANTS = 3;

  function canAddVariant(count) {
    return Number(count) < MAX_VARIANTS;
  }

  // Shown when a test is already at the limit, and a gentler line when an
  // older test has more than three and must keep running.
  function variantCapMessage(count) {
    const n = Number(count) || 0;
    if (n > MAX_VARIANTS) {
      return `This test has ${n} variants. New tests are limited to 3, including Control. These extra variants still run.`;
    }
    if (n >= MAX_VARIANTS) return 'A test can have at most 3 variants, including Control.';
    return '';
  }

  const ELEMENT_GOAL_HELP = 'A CSS selector. Once someone is in the test, pivitlab counts a conversion the first time this element is on the page. The address does not have to change. For example, #step-confirmation on a checkout.';
  const CUSTOM_GOAL_HELP = 'The event name your site sends, such as payment_complete. pivitlab counts pivit.track(\'payment_complete\'), including a call queued before the snippet loads with window.pivit = window.pivit || []. Only when… can require up to 3 properties, such as step_name = confirmation. Every one has to match. pivit.track(\'checkout_step\', { step_name: \'confirmation\' }) sends those properties. A dataLayer push counts only when Count dataLayer events is switched on for the site and ticked for this test. Each visitor counts once. Help has the code to paste.';

  function goalKind(type) {
    if (type === 'url') return 'Visited a URL';
    if (type === 'element') return 'Element appears';
    if (type === 'custom') return 'Custom event';
    return 'Click';
  }

  function customWhenText(when) {
    if (!Array.isArray(when) || !when.length) return '';
    const parts = [];
    for (let i = 0; i < when.length && parts.length < 3; i++) {
      const item = when[i];
      if (!item || item.key == null || item.value == null) continue;
      const key = String(item.key).trim();
      const value = String(item.value).trim();
      if (!key || !value) continue;
      parts.push(key + ' = ' + value);
    }
    return parts.length ? ' where ' + parts.join(' and ') : '';
  }

  function funnelStepSuffix(goal) {
    const step = Number(goal && goal.step);
    if (!Number.isInteger(step) || step < 1 || step > 5) return '';
    return ' · funnel step ' + step;
  }

  function describeChange(change) {
    if (!change || typeof change !== 'object') return '';
    const sel = change.selector ? String(change.selector) : '';
    switch (change.type) {
      case 'text': return sel ? `Change text on ${sel}` : 'Change text';
      case 'html': return sel ? `Replace HTML on ${sel}` : 'Replace HTML';
      case 'hide': return sel ? `Hide ${sel}` : 'Hide';
      case 'show': return sel ? `Show ${sel}` : 'Show';
      case 'style': return sel ? `Inline styles on ${sel}` : 'Inline styles';
      case 'stylesheet': return sel ? `Add CSS rules (for ${sel})` : 'Custom CSS for this variant';
      case 'page_css': return 'Page CSS';
      case 'page_js': return 'Page JavaScript';
      case 'banner': {
        const place = change.position === 'bottom' ? 'bottom' : 'top';
        let extra = '';
        if (change.countdown === 'midnight') extra = ', counting down to UK midnight';
        else if (change.countdown === 'fixed') extra = ', counting down to a fixed time';
        return `Banner at the ${place}${extra}`;
      }
      case 'replace': return sel ? `Replace element ${sel}` : 'Replace element';
      case 'attr': return `Set ${change.attr || 'attribute'}${sel ? ` on ${sel}` : ''}`;
      case 'js': return sel ? `Custom JS on ${sel}` : 'Custom JS';
      case 'remove': return sel ? `Remove ${sel}` : 'Remove';
      case 'delete': {
        const label = String(change.label || '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
        return 'Deleted: ' + (label || sel || 'element');
      }
      case 'duplicate': return sel ? `Duplicate ${sel}` : 'Duplicate';
      case 'insert_before': return sel ? `Insert HTML above ${sel}` : 'Insert HTML above';
      case 'insert_after': return sel ? `Insert HTML below ${sel}` : 'Insert HTML below';
      default: return change.type ? `${change.type}${sel ? ` on ${sel}` : ''}` : '';
    }
  }

  function describeGoal(goal) {
    if (!goal) return '';
    const type = goal.type || 'click';
    const label = goal.name || goal.id || (type === 'url' ? 'Visited URL' : (type === 'element' ? 'Element appears' : (type === 'custom' ? 'Custom event' : 'Click')));
    let text = label;
    if (type === 'url') {
      const target = goal.url_match || '';
      const how = {
        contains: 'contains',
        exact: 'is exactly',
        starts_with: 'starts with',
        regex: 'matches',
      }[goal.match || 'contains'] || 'contains';
      text = target ? `${label} → URL ${how} ${target}` : label;
    } else if (type === 'element') {
      const target = goal.selector || goal.detail || '';
      text = target ? `${label} → element appears ${target}` : label;
    } else if (type === 'custom') {
      const eventName = goal.event || goal.detail || '';
      const where = customWhenText(goal.when);
      text = eventName ? `${label} → custom event ${eventName}${where}` : label;
    } else {
      const target = goal.selector || '';
      text = target ? `${label} → ${target}` : label;
    }
    return text + funnelStepSuffix(goal);
  }

  // Results headings name the type, so a click, a URL and an element that
  // appears are not just three names in a list.
  function goalResultLabel(goal) {
    if (!goal) return '';
    const type = goal.type || 'click';
    const name = goal.label || goal.name || goal.key || goal.id || '';
    const detail = goal.detail || (type === 'url' ? (goal.url_match || '') : (type === 'custom' ? (goal.event || '') : (goal.selector || '')));
    const kind = goalKind(type);
    if (type === 'element') {
      return detail ? (name ? `${name} · Element appears ${detail}` : `Element appears ${detail}`) : (name ? `${name} · Element appears` : 'Element appears');
    }
    if (type === 'custom') {
      const eventName = detail || goal.event || '';
      const where = customWhenText(goal.when);
      const body = eventName ? `Custom event ${eventName}${where}` : 'Custom event';
      if (name && eventName && name !== eventName && name !== 'Custom event') return `${name} · ${body}`;
      if (eventName) return body;
      return name || 'Custom event';
    }
    if (detail) return name ? `${name} · ${kind} ${detail}` : `${kind} ${detail}`;
    return name ? `${name} · ${kind}` : kind;
  }

  const FUTILITY_FLAGGED_NOTE = 'Futility was flagged today. The viewer sees \u201cUnlikely to finish in time\u201d only after a second day in a row. It does not say which version is ahead.';
  const FUTILITY_PUBLIC_NOTE = 'Unlikely to finish in time at current traffic.';

  function plainNote(text) {
    return String(text || '').replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").trim();
  }

  // The stored owner note explains the two-day rule. A platform admin still
  // sees that. Everyone else gets the short line, with no "Owner note" label.
  function snapshotNoteHtml(note, me) {
    const text = String(note || '').trim();
    if (!text) return '';
    const flagged = plainNote(text) === plainNote(FUTILITY_FLAGGED_NOTE);
    if (flagged && !(me && me.superadmin === true)) return escapeHtml(FUTILITY_PUBLIC_NOTE);
    return '<strong>Owner note.</strong> ' + escapeHtml(text);
  }

  function renderHealth(report) {
    if (!report || !report.show || !Array.isArray(report.checks)) return '';
    const cards = report.checks.map((check) => {
      const state = check.state === 'red' || check.state === 'amber' || check.state === 'green' ? check.state : 'amber';
      const label = state === 'green' ? 'OK' : (state === 'red' ? 'Problem' : 'Check');
      return `<section class="health-card ${state}"><div class="state">${escapeHtml(label)}</div><h3>${escapeHtml(check.title || '')}</h3><p>${escapeHtml(check.detail || '')}</p></section>`;
    }).join('');
    return `<h2>Health</h2><div class="health-grid">${cards}</div>`;
  }

  // Shown in results when the health panel is hidden (a paused or archived test).
  // Running tests already show the same sentences on the health card.
  function renderChangeApplied(rows) {
    const lines = (rows || []).filter((row) => row && row.rate != null && row.text);
    if (!lines.length) return '';
    const body = lines.map((row) => {
      const klass = row.state === 'amber' ? 'warn-text' : 'hint';
      return `<p class="${klass}">${escapeHtml(row.text)}</p>`;
    }).join('');
    return `<div class="card"><h2>Changes</h2>${body}</div>`;
  }

  function revisionLabel(value) {
    const n = Number(value);
    const revision = Number.isInteger(n) && n >= 1 ? n : 1;
    return 'Revision ' + revision;
  }

  function renderRevisionNotice(summary) {
    if (!summary) return '';
    const changed = Array.isArray(summary.changed_while_running) ? summary.changed_while_running : [];
    const spans = summary.spans === true;
    if (!changed.length && !spans) return '';
    const blocks = ['<h2 style="margin:0 0 8px;">Versions of this test</h2>'];
    changed.forEach((row) => {
      if (!row || !row.label) return;
      blocks.push(`<p class="revision-lead" style="font-size:1.25rem;font-weight:750;margin:0 0 8px;">${escapeHtml(row.label)}</p>`);
    });
    if (spans) {
      blocks.push(`<p style="font-size:1.05rem;margin:0 0 8px;">${escapeHtml(summary.notice || '')}</p>`);
      const items = (summary.revisions || []).map((row) => `<li>${escapeHtml(row && row.line || '')}</li>`).join('');
      if (items) blocks.push(`<ul style="margin:0;padding-left:1.2em;font-size:1.05rem;">${items}</ul>`);
    }
    return `<div class="revision-notice" role="status">${blocks.join('')}</div>`;
  }

  function formatCreated(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // scheme://host[:port] only. Blocks quotes and other characters that would
  // break out of the snippet tag's src and data-api attributes.
  const SAFE_ORIGIN = /^https?:\/\/(?:(?:[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)|\[[a-f0-9:]+\])(?::\d+)?$/i;

  // Server-configured public origin for the snippet tag and viewer login link.
  // Empty or anything that is not an http(s) origin returns fallback.
  // The dashboard passes null. It must not substitute location.origin.
  function displayOrigin(configured, fallback) {
    if (typeof configured !== 'string') return fallback;
    const value = configured.trim();
    if (!value) return fallback;
    let url;
    try {
      url = new URL(value);
    } catch (err) {
      return fallback;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return fallback;
    if (url.username || url.password) return fallback;
    if (url.search || url.hash) return fallback;
    if (url.pathname !== '/' && url.pathname !== '' && !/^\/+$/.test(url.pathname)) return fallback;
    if (!SAFE_ORIGIN.test(url.origin)) return fallback;
    return url.origin;
  }

  function snippetTag(origin, siteKey) {
    const closeTag = '</' + 'script>';
    const key = typeof siteKey === 'string' ? siteKey.trim() : '';
    const keyed = /^site_[a-f0-9]{16,80}$/i.test(key);
    const src = keyed
      ? `${origin}/snippet/ab.js?site=${encodeURIComponent(key)}`
      : `${origin}/snippet/ab.js`;
    const siteAttr = keyed ? ` data-site="${key}"` : '';
    return `<script src="${src}" data-api="${origin}"${siteAttr}>${closeTag}`;
  }

  // One line, next to the copied snippet. The failure guide lives in the check.
  const GTM_SETUP_LINE = 'If you use Google Tag Manager, paste the snippet as a Custom HTML tag and publish the container.';

  function formatSeen(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/London',
    }).format(date);
  }

  function snippetSiteHost(site) {
    const host = site && site.domains && site.domains[0];
    return typeof host === 'string' ? host : '';
  }

  function snippetTestView(site) {
    const host = snippetSiteHost(site);
    const label = host || (site && site.name) || '';
    const rawKey = site && typeof site.public_key === 'string' ? site.public_key.trim() : '';
    const key = /^site_[a-f0-9]{16,80}$/i.test(rawKey) ? rawKey : '';
    const url = /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : '';
    if (site && site.verified) {
      const when = formatSeen(site.verified_at);
      return {
        verified: true,
        text: when ? `Verified. Last seen ${when}.` : 'Verified.',
        label,
        key,
        url,
      };
    }
    return { verified: false, text: 'Not seen yet.', label, key, url };
  }

  const INSTALL_WAITING = 'Waiting for a page on your site to load the snippet.';
  const INSTALL_BANNER = 'We have not seen the snippet on your site yet. You can build a test, and you can start it once the check ticks.';

  // The check line on the setup screen. A server message wins when the visit
  // arrived without this account's site key. A verified site always shows the
  // success line, even if an older note is still on the payload.
  function installCheckLine(site, domain) {
    const name = domain || (site && site.domains && site.domains[0]) || (site && site.name) || 'your site';
    if (site && site.verified) {
      return { text: `We can see pivitlab on ${name}.`, problem: false, banner: '' };
    }
    const message = site && site.install_check && typeof site.install_check.message === 'string'
      ? site.install_check.message.trim()
      : '';
    if (message) return { text: message, problem: true, banner: message };
    return { text: INSTALL_WAITING, problem: false, banner: INSTALL_BANNER };
  }

  const GETTING_STARTED_LINKS = {
    site: '#sites-card',
    snippet: '#sites-card',
    test: '#create',
    preview: '#preview',
    started: '#status',
  };
  const GETTING_STARTED_ORDER = ['site', 'snippet', 'test', 'preview', 'started'];
  // Owner-only actions. A Member or a View person still sees the step.
  const GETTING_STARTED_OWNER = { site: true, snippet: false, test: true, preview: false, started: true };
  const GETTING_STARTED_SHARED = 'Each step ticks from what pivitlab has actually seen. You can create a test before the snippet has been seen. You cannot start a test until it has.';

  function gettingStartedAllowed(canChange, id) {
    if (canChange === true) return true;
    if (canChange && typeof canChange === 'object') return canChange[id] === true;
    return GETTING_STARTED_OWNER[id] !== true;
  }

  // Which Start here step is open. The facts still come from the account.
  // One step is open: the first that has not ticked. Earlier ticks stay as
  // one line. Later steps stay as titles. `action` is the button, and it is
  // off when this person cannot do that step. `waiting` is unchanged, and
  // the card does not print it on every row.
  function gettingStartedState(checklist, canChange) {
    const steps = checklist && Array.isArray(checklist.steps) ? checklist.steps : [];
    const done = {};
    GETTING_STARTED_ORDER.forEach((id) => {
      const found = steps.find((step) => step && step.id === id);
      done[id] = !!(found && found.done);
    });
    const openId = GETTING_STARTED_ORDER.find((id) => !done[id]) || '';
    function waiting(id) {
      if (done[id]) return '';
      if ((id === 'snippet' || id === 'test') && !done.site) return 'Available once you have added a site';
      if ((id === 'preview' || id === 'started') && !done.test) return 'Available once you have created a test';
      if ((id === 'preview' || id === 'started') && !done.snippet) return 'Available once your snippet has been seen';
      return '';
    }
    return GETTING_STARTED_ORDER.map((id) => ({
      id,
      done: done[id],
      hidden: false,
      open: id === openId,
      future: !done[id] && id !== openId,
      action: id === openId && gettingStartedAllowed(canChange, id),
      waiting: waiting(id),
      href: GETTING_STARTED_LINKS[id],
    }));
  }

  function gettingStartedProgress(states) {
    const steps = Array.isArray(states) ? states : [];
    const total = steps.length;
    const done = steps.filter((step) => step && step.done === true).length;
    return {
      done,
      total,
      label: done + ' of ' + total + ' done',
      ratio: total ? done / total : 0,
    };
  }

  // The card is absent once the account has finished, or once a test has
  // been started, or once it has been hidden. A finished card does not stay
  // on screen as a summary.
  function gettingStartedVisible(checklist) {
    if (!checklist || checklist.visible !== true) return false;
    if (checklist.complete === true) return false;
    return true;
  }

  function clientLoginUrl(origin) {
    return `${origin}/login.html?role=client`;
  }

  // The address the owner opens to mark this browser as a test visit.
  // Anything that is not a plain hostname falls back to a sample, so the
  // checklist never prints a value that could break out of the page.
  function previewExampleUrl(domain) {
    const fallback = 'https://example.co.uk/?pivit_qa=1';
    if (typeof domain !== 'string') return fallback;
    let host = domain.trim().toLowerCase();
    if (host.startsWith('www.')) host = host.slice(4);
    if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.') || host.includes('..')) return fallback;
    return `https://${host}/?pivit_qa=1`;
  }

  // Whether the Make edits desktop note should appear. `matches` is the
  // narrow-or-touch media query; `stored` is the dismissal flag ('1' hides it).
  function shouldShowSignpost(matches, stored) {
    return !!matches && stored !== '1';
  }

  // Phones, about 720px and under, keep a short list of jobs. Anything else
  // is one notice, not a second app. `matches` is that media query.
  const PHONE_BASICS_QUERY = '(max-width: 720px)';

  // One sentence for a section phones do not show. Pass the activity
  // ("Managing team members and roles") or several that sit together
  // ("The visits chart", "top pages", "top sources"). A pipe also splits
  // a single string, which is what the data-desktop-only attribute uses.
  function desktopOnlyLabels(value) {
    const source = Array.isArray(value) ? value : String(value || '').split('|');
    return source.map((item) => String(item || '').trim().replace(/\.+$/, '')).filter(Boolean);
  }

  function joinDesktopLabels(list) {
    if (list.length <= 1) return list[0] || '';
    if (list.length === 2) return `${list[0]} and ${list[1]}`;
    return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  }

  function desktopOnlySentence(value) {
    const list = desktopOnlyLabels(value);
    if (!list.length) return '';
    const lead = joinDesktopLabels(list);
    const verb = list.length === 1 ? 'is' : 'are';
    return `${lead} ${verb} available on desktop.`;
  }

  const DESKTOP_ONLY_ICON = '<svg class="phone-only-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"></circle><path fill="currentColor" d="M7.2 6.9h1.6V12H7.2zm0-2.9h1.6v1.6H7.2z"></path></svg>';

  function desktopOnlyNoteInner(value) {
    const sentence = desktopOnlySentence(value);
    if (!sentence) return '';
    return `${DESKTOP_ONLY_ICON}<span>${escapeHtml(sentence)}</span>`;
  }

  function phoneBasicsQuery() {
    return PHONE_BASICS_QUERY;
  }

  function isPhoneBasics(matches) {
    return matches === true;
  }

  function phoneDesktopRoute(hash) {
    const text = String(hash || '');
    const base = text.split('?')[0];
    if (base === '#create' || base === '#preview' || base === '#integrations') return true;
    if (auditRoute(text) || teamRoute(text) || usersRoute(text)) return true;
    return false;
  }

  const PHONE_DESKTOP_ACTIONS = {
    'edit-basics': true,
    preview: true,
    'preview-variant': true,
    'make-edits': true,
    'archive-experiment': true,
    'delete-experiment': true,
    'reveal-early': true,
    'test-traffic': true,
  };

  function phoneDesktopAction(action) {
    return PHONE_DESKTOP_ACTIONS[action] === true;
  }

  const DEMO_RUNTIME_NOTE = 'The 14-day minimum runtime is skipped because this is a demo test. That is only allowed for a demo test. A live test still waits at least 14 days.';

  function isDemoTest(experiment) {
    if (!experiment) return false;
    if (experiment.test_type === 'demo') return true;
    return !!(experiment.plan && experiment.plan.demo === true);
  }

  function demoBadgeHtml() {
    return '<span class="badge demo">Demo</span>';
  }

  // Split OK / Split skewed / Too early. The server decides the state
  // (p < 0.01, hidden as a verdict until 100 visitors). This only paints the pill.
  // A link to #srm-panel. Pass an experiment id on a list row so the dashboard
  // can open that test's results before scrolling.
  function splitPillHtml(check, experimentId) {
    if (!check || !check.label) return '';
    const state = check.state === 'ok' || check.state === 'skewed' ? check.state : 'early';
    const id = experimentId ? ` data-open-srm="${escapeHtml(experimentId)}"` : '';
    return `<a class="split-pill ${state}" href="#srm-panel"${id} title="${escapeHtml(check.tooltip || '')}">${escapeHtml(check.label)}</a>`;
  }

  function demoRuntimeNote() {
    return DEMO_RUNTIME_NOTE;
  }

  const AUDIT_PAGE_SIZE = 25;

  const AUDIT_ACTION_LABELS = {
    test_traffic_remove: 'Removed test traffic',
    test_traffic_restore: 'Restored test traffic',
    reveal: 'Revealed early',
    role_change: 'Changed a role',
    signin: 'Signed in',
    emergency_signin: 'Signed in with the owner password',
    signout_everywhere: 'Signed out everywhere',
    signup: 'Signed up',
    email_verified: 'Verified email',
    signup_requested: 'Asked to sign up',
    signin_failed: 'Failed sign-in',
    site_added: 'Added a site',
    site_edited: 'Edited a site',
    site_removed: 'Removed a site',
    site_verified: 'Verified a site',
    snippet_recheck: 'Re-checked the snippet',
    domain_conflict: 'Flagged a domain clash',
    invite_created: 'Created an invite',
    invite_revoked: 'Revoked an invite',
    account_invite_created: 'Created an agency invite',
    account_invite_resent: 'Resent an agency invite',
    account_invite_revoked: 'Revoked an agency invite',
    account_invite_accepted: 'Accepted an agency invite',
    site_invite_created: 'Created a site invite',
    site_invite_resent: 'Resent a site invite',
    site_invite_revoked: 'Revoked a site invite',
    site_invite_accepted: 'Accepted a site invite',
    site_grant_created: 'Granted site access',
    site_grant_changed: 'Changed site access',
    site_grant_removed: 'Removed site access',
    access_request_invite: 'Created an invite from a request',
    access_request_approved: 'Approved an access request',
    access_request_declined: 'Declined an access request',
    view_as: 'Started a support view',
    view_as_stop: 'Stopped a support view',
    review_request: 'Asked for a review',
    review_decided: 'Marked a review as seen',
    conclusion_drafted: 'Drafted a conclusion',
    conclusion_released: 'Released a conclusion',
    conclusion_approved: 'Approved a conclusion',
    email_bounce: 'Email bounced',
    'user.suspended': 'Suspended sign-in',
    'user.unsuspended': 'Allowed sign-in again',
    'user.archived': 'Archived a person',
    'user.restored': 'Restored a person',
    'user.deleted': 'Deleted a person',
    'membership.removed': 'Removed from the agency',
    'viewer.created': 'Created a Viewer',
    'viewer.updated': 'Edited a Viewer',
    'viewer.password_reset': 'Reset a Viewer password',
    'viewer.deleted': 'Deleted a Viewer',
    ga4_settings: 'Updated Send to GA4',
    datalayer_events: 'Updated dataLayer events',
    signals_settings: 'Updated Signals',
    experiment_integrations: 'Updated test integrations',
    paid_plan: 'Changed the paid plan',
    agency_archive: 'Archived an agency',
    agency_restore: 'Restored an agency',
    agency_delete: 'Deleted an agency',
  };

  function auditActionLabel(action) {
    if (AUDIT_ACTION_LABELS[action]) return AUDIT_ACTION_LABELS[action];
    return String(action || '').replace(/_/g, ' ');
  }

  function auditDetailText(entry) {
    const detail = (entry && entry.detail) || {};
    if (entry && (entry.action === 'agency_archive' || entry.action === 'agency_restore' || entry.action === 'agency_delete')) {
      return detail.name ? String(detail.name) : '';
    }
    if (entry && String(entry.action || '').indexOf('user.') === 0) {
      if (detail.label) return String(detail.label);
      if (detail.email) return String(detail.email);
      if (detail.username) return String(detail.username);
    }
    if (entry && String(entry.action || '').indexOf('account_invite_') === 0) {
      const who = detail.email ? String(detail.email) : '';
      const role = membershipWord(detail.role);
      if (who && (role === 'Owner' || role === 'Member')) return `${who}, ${role}`;
      return who || '';
    }
    if (entry && String(entry.action || '').indexOf('site_invite_') === 0) {
      const who = detail.email ? String(detail.email) : '';
      const named = (Array.isArray(detail.sites) ? detail.sites : []).map((site) => {
        const name = site && site.name ? String(site.name) : '';
        const access = grantWord(site && site.role);
        if (name && access) return `${name}: ${access}`;
        return name || access;
      }).filter(Boolean);
      if (who && named.length) return `${who}. ${named.join('. ')}`;
      return who || named.join('. ');
    }
    if (entry && String(entry.action || '').indexOf('site_grant_') === 0) {
      const who = detail.email ? String(detail.email) : '';
      const access = grantWord(detail.role || detail.to_role);
      const name = detail.site_name ? String(detail.site_name) : '';
      if (who && name && access) return `${who}. ${name}: ${access}`;
      if (name && access) return `${name}: ${access}`;
      return who || access;
    }
    if (entry && (entry.action === 'access_request_approved' || entry.action === 'access_request_declined')) {
      const who = detail.email ? String(detail.email) : '';
      const access = grantWord(detail.role);
      const name = detail.site_name ? String(detail.site_name) : '';
      if (who && name && access) return `${who}. ${name}: ${access}`;
      return who;
    }
    if (entry && entry.action === 'role_change') {
      const who = detail.email ? `${detail.email}, ` : '';
      return `${who}from ${membershipWord(detail.from_role)} to ${membershipWord(detail.to_role)}`;
    }
    if (entry && entry.action === 'membership.removed') {
      const who = detail.email ? String(detail.email) : '';
      const role = membershipWord(detail.role);
      if (who && (role === 'Owner' || role === 'Member')) return `${who}, ${role}`;
      return who;
    }
    if (entry && entry.action === 'paid_plan') {
      return detail.paid_plan === true ? 'Paid plan on' : 'Paid plan off';
    }
    if (entry && entry.action === 'ga4_settings') {
      const state = detail.enabled === true ? 'On' : 'Off';
      return detail.measurement_id ? `${state}. ${detail.measurement_id}` : state;
    }
    if (entry && entry.action === 'datalayer_events') {
      return detail.datalayer_events === true ? 'On' : 'Off';
    }
    if (entry && entry.action === 'signals_settings') {
      return detail.enabled === true ? 'On' : 'Off';
    }
    if (entry && entry.action === 'experiment_integrations') {
      const name = detail.name ? `${detail.name}. ` : '';
      const ga4 = detail.ga4_enabled === true ? 'Send to GA4 on' : 'Send to GA4 off';
      const layer = detail.datalayer_events === true ? 'dataLayer events on' : 'dataLayer events off';
      return `${name}${ga4}. ${layer}`;
    }
    if (entry && String(entry.action || '').indexOf('viewer.') === 0) {
      const name = detail.name ? String(detail.name) : '';
      const username = detail.username ? String(detail.username) : '';
      if (name && username && name.toLowerCase() !== username.toLowerCase()) return `${name} (${username})`;
      return name || username;
    }
    if (detail.visitor_count != null || detail.event_count != null || (detail.criteria && detail.criteria.kind === 'peek')) {
      const visitors = Number(detail.visitor_count) || 0;
      const events = Number(detail.event_count) || 0;
      const criteria = detail.criteria || {};
      let what = 'Test traffic';
      if (criteria.kind === 'peek') what = 'Early look';
      else if (criteria.mode === 'all') what = 'All test traffic';
      else if (criteria.mode === 'prefix' && criteria.prefix) what = `Prefix ${criteria.prefix}`;
      const visitorWord = visitors === 1 ? 'visitor' : 'visitors';
      const eventWord = events === 1 ? 'event' : 'events';
      return `${what}. ${visitors} ${visitorWord}, ${events} ${eventWord}.`;
    }
    if (detail.host) return String(detail.host);
    if (detail.website) return String(detail.website);
    if (detail.name) return String(detail.name);
    return '';
  }

  function auditRoute(hash) {
    const text = String(hash || '');
    if (text !== '#audit' && !text.startsWith('#audit?')) return null;
    const params = new URLSearchParams(text.includes('?') ? text.slice(text.indexOf('?') + 1) : '');
    const page = parseInt(params.get('page') || '1', 10);
    return {
      test: params.get('test') || '',
      user: params.get('user') || '',
      action: params.get('action') || '',
      page: Number.isFinite(page) && page > 0 ? page : 1,
    };
  }

  function auditHash(state) {
    const current = state || {};
    const params = new URLSearchParams();
    if (current.test) params.set('test', current.test);
    if (current.user) params.set('user', current.user);
    if (current.action) params.set('action', current.action);
    if (current.page && Number(current.page) > 1) params.set('page', String(current.page));
    const query = params.toString();
    return query ? `#audit?${query}` : '#audit';
  }

  function auditQuery(state) {
    const current = state || {};
    const params = new URLSearchParams();
    if (current.test) params.set('test', current.test);
    if (current.user) params.set('user', current.user);
    if (current.action) params.set('action', current.action);
    params.set('page', String(current.page && current.page > 0 ? current.page : 1));
    params.set('page_size', String(current.pageSize || AUDIT_PAGE_SIZE));
    return `/api/audit?${params.toString()}`;
  }

  const DOMAIN_IN_USE_WARNING = 'This domain is already in use. A test runs only where this site\'s snippet is installed.';

  // One site is used as it is. Several sites use a remembered id, and never
  // the first row, until the owner has chosen.
  function siteChoiceState(sites, rememberedId) {
    const list = Array.isArray(sites) ? sites : [];
    if (list.length === 1) return { required: false, site: list[0], sites: list };
    const site = rememberedId
      ? (list.find((item) => item && item.id === rememberedId) || null)
      : null;
    return { required: list.length > 1 && !site, site, sites: list };
  }

  function auditPageLabel(page, total, pageSize) {
    const size = Number(pageSize) > 0 ? Number(pageSize) : AUDIT_PAGE_SIZE;
    const pages = Math.max(1, Math.ceil((Number(total) || 0) / size));
    const current = Math.min(Math.max(1, Number(page) || 1), pages);
    return `Page ${current} of ${pages}`;
  }

  // Users screen. The list comes from GET /api/admin/users. Decisions here
  // stay free of the DOM so the filters and the guard rails can be tested
  // without a browser. The sentences match the API.

  const USERS_GUARD_SELF = "You can't change your own access.";
  const USERS_GUARD_LAST_ADMIN = 'pivitlab needs at least one Platform admin.';
  const USERS_GUARD_LAST_OWNER = 'This agency needs at least one Owner.';

  const USERS_TYPE_LABELS = {
    platform_admin: 'Platform admin',
    owner: 'Owner',
    member: 'Member',
    viewer: 'Viewer',
  };

  const USERS_STATUS_LABELS = {
    active: 'Active',
    suspended: 'Suspended',
    archived: 'Archived',
  };

  function usersText(value) {
    return String(value || '').trim().toLowerCase();
  }

  function personOpen(person) {
    return !!(person && !person.suspended && !person.archived);
  }

  function personTypes(person) {
    if (!person) return [];
    if (person.kind === 'viewer' || person.role === 'viewer') return ['viewer'];
    const types = [];
    if (person.superadmin) types.push('platform_admin');
    if (person.role === 'owner') types.push('owner');
    if (person.role === 'member') types.push('member');
    return types;
  }

  function personTypeLabel(person) {
    const types = personTypes(person);
    if (!types.length) return '—';
    return types.map((type) => USERS_TYPE_LABELS[type] || type).join(' · ');
  }

  function personStatusKeys(person) {
    if (!person) return ['active'];
    const keys = [];
    if (person.archived) keys.push('archived');
    if (person.suspended) keys.push('suspended');
    if (!keys.length) keys.push('active');
    return keys;
  }

  function personStatusLabel(person) {
    return personStatusKeys(person).map((key) => USERS_STATUS_LABELS[key] || key).join(' · ');
  }

  function personIdentity(person) {
    if (!person) return { primary: '—', secondary: '' };
    if (person.kind === 'viewer') {
      const name = String(person.name || '').trim();
      const username = String(person.username || '').trim();
      if (name && username && name.toLowerCase() !== username.toLowerCase()) {
        return { primary: name, secondary: username };
      }
      return { primary: name || username || '—', secondary: '' };
    }
    const email = String(person.email || '').trim();
    return { primary: email || '—', secondary: '' };
  }

  function personSearchText(person) {
    const identity = personIdentity(person);
    return [
      identity.primary,
      identity.secondary,
      person && person.email,
      person && person.username,
      person && person.name,
      person && person.account_name,
      personTypeLabel(person),
      personStatusLabel(person),
    ].filter(Boolean).join(' ').toLowerCase();
  }

  function activePlatformAdminCount(people) {
    const ids = new Set();
    (people || []).forEach((person) => {
      if (!person || person.kind === 'viewer' || !person.superadmin || !personOpen(person)) return;
      ids.add(String(person.id).toLowerCase());
    });
    return ids.size;
  }

  // True when suspending or archiving this person would leave an agency
  // with no active Owner. Checked across every agency they own, not only
  // the row on screen.
  function soleOwner(person, people) {
    if (!person || person.kind === 'viewer') return false;
    const self = String(person.id).toLowerCase();
    const accounts = new Set();
    (people || []).forEach((row) => {
      if (!row || row.kind === 'viewer') return;
      if (String(row.id).toLowerCase() !== self) return;
      if (row.role === 'owner' && row.account_id) accounts.add(String(row.account_id));
    });
    for (const accountId of accounts) {
      const covered = (people || []).some((other) => {
        if (!other || other.kind === 'viewer') return false;
        if (String(other.account_id) !== accountId) return false;
        if (String(other.id).toLowerCase() === self) return false;
        if (other.role !== 'owner') return false;
        return personOpen(other);
      });
      if (!covered) return true;
    }
    return false;
  }

  // Same order as the API: last Platform admin, then last Owner, then yourself.
  // A person who is already suspended or archived is not "open", so closing
  // them further is allowed.
  function closingBlock(person, people, selfEmail) {
    if (!person || person.kind === 'viewer' || !personOpen(person)) return '';
    if (person.superadmin && activePlatformAdminCount(people) < 2) return USERS_GUARD_LAST_ADMIN;
    if (soleOwner(person, people)) return USERS_GUARD_LAST_OWNER;
    if (selfEmail && person.email && usersText(person.email) === usersText(selfEmail)) {
      return USERS_GUARD_SELF;
    }
    return '';
  }

  function otherPlatformAdmin(person, people) {
    const self = String(person.id).toLowerCase();
    return (people || []).some((other) => {
      if (!other || other.kind === 'viewer' || !other.superadmin) return false;
      return String(other.id).toLowerCase() !== self;
    });
  }

  // An Owner who is suspended or archived still counts. Delete is permanent,
  // so the agency must keep someone who can be restored.
  function soleRemainingOwner(person, people) {
    if (!person || person.kind === 'viewer') return false;
    const self = String(person.id).toLowerCase();
    const accounts = new Set();
    (people || []).forEach((row) => {
      if (!row || row.kind === 'viewer') return;
      if (String(row.id).toLowerCase() !== self) return;
      if (row.role === 'owner' && row.account_id) accounts.add(String(row.account_id));
    });
    for (const accountId of accounts) {
      const covered = (people || []).some((other) => {
        if (!other || other.kind === 'viewer') return false;
        if (String(other.account_id) !== accountId) return false;
        if (String(other.id).toLowerCase() === self) return false;
        if (other.role !== 'owner') return false;
        return true;
      });
      if (!covered) return true;
    }
    return false;
  }

  function personDeleteBlock(person, people, selfEmail) {
    if (!person || person.kind === 'viewer') return '';
    if (person.superadmin && !otherPlatformAdmin(person, people)) return USERS_GUARD_LAST_ADMIN;
    if (soleRemainingOwner(person, people)) return USERS_GUARD_LAST_OWNER;
    if (selfEmail && person.email && usersText(person.email) === usersText(selfEmail)) {
      return USERS_GUARD_SELF;
    }
    return '';
  }

  function personActions(person, people, selfEmail) {
    const block = closingBlock(person, people, selfEmail);
    const actions = [];
    if (!person) return { actions, reason: '' };
    if (person.suspended) actions.push({ id: 'unsuspend', label: 'Unsuspend', blocked: '' });
    else actions.push({ id: 'suspend', label: 'Suspend', blocked: block, danger: true });
    if (person.archived) actions.push({ id: 'restore', label: 'Restore', blocked: '' });
    else actions.push({ id: 'archive', label: 'Archive', blocked: personOpen(person) ? block : '', danger: true });
    if (person.suspended || person.archived) {
      actions.push({
        id: 'delete',
        label: 'Delete',
        blocked: personDeleteBlock(person, people, selfEmail),
        danger: true,
      });
    }
    const reason = actions.map((action) => action.blocked).find(Boolean) || '';
    return { actions, reason };
  }

  function personConfirm(action, person) {
    const who = personIdentity(person).primary;
    const copy = {
      suspend: {
        title: 'Suspend sign-in?',
        confirm: 'Suspend',
        danger: true,
        body: `Suspend sign-in for ${who}? They are signed out of every agency straight away and cannot sign in until you allow it again.`,
      },
      unsuspend: {
        title: 'Allow sign-in again?',
        confirm: 'Unsuspend',
        danger: false,
        body: `Allow ${who} to sign in again?`,
      },
      archive: {
        title: 'Archive this person?',
        confirm: 'Archive',
        danger: true,
        body: `Archive ${who}? They disappear from lists and dropdowns in every agency, including the audit log. They can still sign in until you suspend them. You can restore them later.`,
      },
      restore: {
        title: 'Restore this person?',
        confirm: 'Restore',
        danger: false,
        body: `Restore ${who}? They show in lists and dropdowns again.`,
      },
      delete: {
        title: 'Delete this person?',
        confirm: 'Delete',
        danger: true,
        typed: true,
        prompt: person && person.kind === 'viewer' ? 'Type their username' : 'Type their email',
        body: `Delete ${who}? This cannot be undone. pivitlab removes their name, email or username, password and sign-in tokens, and their place in every agency. The audit log stays, under a label that does not name them.`,
      },
    };
    return copy[action] || null;
  }

  function personConfirmPhrase(person) {
    if (!person) return '';
    if (person.kind === 'viewer') return String(person.username || '').trim();
    return String(person.email || '').trim();
  }

  function personConfirmReady(action, person, typed) {
    if (action !== 'delete') return true;
    const expected = personConfirmPhrase(person);
    if (!expected) return false;
    return usersText(typed) === usersText(expected);
  }

  function personAccessPatch(action) {
    if (action === 'suspend') return { suspended: true };
    if (action === 'unsuspend') return { suspended: false };
    if (action === 'archive') return { archived: true };
    if (action === 'restore') return { archived: false };
    return null;
  }

  function personAccessPath(person) {
    if (!person || !person.id) return '';
    const id = encodeURIComponent(String(person.id));
    if (person.kind === 'viewer') return `/api/admin/clients/${id}`;
    return `/api/admin/users/${id}`;
  }

  function personRowKey(person) {
    if (!person) return '';
    return [person.kind || 'user', person.id || '', person.account_id || '', person.role || ''].join(':');
  }

  function personDoneMessage(action) {
    return {
      suspend: 'Sign-in suspended.',
      unsuspend: 'Sign-in allowed again.',
      archive: 'Archived. They stay hidden from lists until you restore them.',
      restore: 'Restored.',
      delete: 'Deleted. The audit log keeps the history without their personal details.',
    }[action] || '';
  }

  function filterPeople(people, options) {
    const opts = options || {};
    const query = String(opts.query || '').trim().toLowerCase();
    const type = opts.type || '';
    const status = opts.status || '';
    const agency = opts.agency == null ? '' : String(opts.agency);
    const showArchived = opts.showArchived === true || status === 'archived';
    return (people || []).filter((person) => {
      if (!person) return false;
      if (person.archived && !showArchived) return false;
      if (type && personTypes(person).indexOf(type) === -1) return false;
      if (status === 'active' && (person.suspended || person.archived)) return false;
      if (status === 'suspended' && !person.suspended) return false;
      if (status === 'archived' && !person.archived) return false;
      if (agency === 'none' && person.account_id) return false;
      if (agency && agency !== 'none' && String(person.account_id) !== agency) return false;
      if (query && personSearchText(person).indexOf(query) === -1) return false;
      return true;
    });
  }

  function peopleAgencies(people) {
    const map = new Map();
    (people || []).forEach((person) => {
      if (!person || !person.account_id || person.account_archived) return;
      if (!map.has(String(person.account_id))) {
        map.set(String(person.account_id), person.account_name || 'Agency');
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => {
      const byName = String(a.name).localeCompare(String(b.name), 'en-GB');
      if (byName) return byName;
      return String(a.id).localeCompare(String(b.id));
    });
  }

  function peopleAgencyOptions(people) {
    return {
      agencies: peopleAgencies(people),
      none: (people || []).some((person) => person && !person.account_id),
    };
  }

  function hiddenArchivedCount(people, options) {
    const opts = options || {};
    if (opts.showArchived === true || opts.status === 'archived') return 0;
    const widened = Object.assign({}, opts, { showArchived: true });
    return filterPeople(people, widened).length - filterPeople(people, opts).length;
  }

  function usersSummary({ shown, total, archivedHidden, filtered } = {}) {
    const visible = Number(shown) || 0;
    const all = Number(total) || 0;
    const hidden = Number(archivedHidden) || 0;
    const narrowing = filtered === true;
    if (all === 0) return 'No one to show.';
    if (visible === 0 && hidden > 0 && !narrowing) {
      return hidden === 1 ? '1 archived person is hidden.' : `${hidden} archived people are hidden.`;
    }
    if (visible === 0 && hidden > 0) {
      const extra = hidden === 1 ? '1 archived person is hidden.' : `${hidden} archived people are hidden.`;
      return `No one matches. ${extra}`;
    }
    if (visible === 0) return 'No one matches these filters.';
    const noun = visible === 1 ? '1 person' : `${visible} people`;
    if (hidden > 0) {
      const extra = hidden === 1 ? '1 archived person is hidden.' : `${hidden} archived people are hidden.`;
      return `Showing ${noun}. ${extra}`;
    }
    if (visible !== all) return `Showing ${noun} of ${all}.`;
    return `Showing ${noun}.`;
  }

  const AGENCY_ARCHIVED_BANNER = 'This agency is archived. Tests are not running on its sites. Everything is kept. Restore it to turn the tests back on.';
  const AGENCY_ARCHIVED_MEMBER = 'This agency is archived. Tests are not running on its sites. Ask an Owner to restore it.';
  const AGENCY_ORIGINAL = 'This is the original agency. It stays so snippets that were installed before site keys keep working.';

  function agencyDeleteSummary(sites, experiments) {
    const siteCount = Number(sites) || 0;
    const experimentCount = Number(experiments) || 0;
    const siteText = siteCount === 1 ? '1 site' : `${siteCount} sites`;
    const experimentText = experimentCount === 1 ? '1 experiment' : `${experimentCount} experiments`;
    return `This deletes ${siteText}, ${experimentText} and all their results. This can't be undone.`;
  }

  function filterAgencies(agencies, options) {
    const showArchived = !!(options && options.showArchived);
    return (agencies || []).filter((agency) => {
      if (!agency) return false;
      if (agency.archived && !showArchived) return false;
      return true;
    });
  }

  function agenciesSummary({ shown, archivedHidden } = {}) {
    const visible = Number(shown) || 0;
    const hidden = Number(archivedHidden) || 0;
    if (visible === 0 && hidden > 0) {
      return hidden === 1 ? '1 archived agency is hidden.' : `${hidden} archived agencies are hidden.`;
    }
    if (visible === 0) return 'No agencies to show.';
    const noun = visible === 1 ? '1 agency' : `${visible} agencies`;
    if (hidden > 0) {
      const extra = hidden === 1 ? '1 archived agency is hidden.' : `${hidden} archived agencies are hidden.`;
      return `Showing ${noun}. ${extra}`;
    }
    return `Showing ${noun}.`;
  }

  function agencyActions(agency) {
    if (!agency) return { actions: [], reason: '' };
    if (agency.legacy) return { actions: [], reason: AGENCY_ORIGINAL };
    if (agency.archived) {
      return {
        actions: [
          { id: 'restore', label: 'Restore' },
          { id: 'delete', label: 'Delete', danger: true },
        ],
        reason: '',
      };
    }
    return {
      actions: [{ id: 'archive', label: 'Archive', danger: true }],
      reason: '',
    };
  }

  function agencyConfirm(action, agency) {
    const name = agency && agency.name ? agency.name : 'this agency';
    if (action === 'archive') {
      return {
        title: 'Archive this agency?',
        confirm: 'Archive',
        danger: true,
        typed: false,
        body: `Archive ${name}? It disappears from lists, and tests stop running on its sites. Everything is kept. You can restore it later.`,
      };
    }
    if (action === 'restore') {
      return {
        title: 'Restore this agency?',
        confirm: 'Restore',
        danger: false,
        typed: false,
        body: `Restore ${name}? It shows in lists again, and its tests go back to the state they were in.`,
      };
    }
    if (action === 'delete') {
      const summary = agency && agency.summary
        ? agency.summary
        : agencyDeleteSummary(agency && agency.sites, agency && agency.experiments);
      return {
        title: 'Delete this agency?',
        confirm: 'Delete this agency',
        danger: true,
        typed: true,
        body: summary,
        warning: agency && agency.sign_out_warning ? agency.sign_out_warning : '',
      };
    }
    return null;
  }

  function agencyNameReady(agency, typed) {
    if (!agency || !agency.name) return false;
    return String(typed || '').trim() === String(agency.name).trim();
  }

  function agencyDoneMessage(action, name) {
    const who = name || 'The agency';
    return {
      archive: `${who} is archived. Tests are not running on its sites. You can restore it.`,
      restore: `${who} is restored. Its tests are back as they were.`,
      delete: `${who} is deleted.`,
    }[action] || '';
  }

  function canOpenBilling(me) {
    if (!me || me.superadmin !== true) return false;
    if (me.view_as && me.view_as.id) return false;
    return true;
  }

  function billingDeniedMessage(me) {
    if (me && me.view_as && me.view_as.id) return 'Stop the support view before you open Billing.';
    return 'Billing is only for a platform admin.';
  }

  function billingRoute(hash) {
    const text = String(hash || '');
    const q = text.indexOf('?');
    const base = q === -1 ? text : text.slice(0, q);
    if (base !== '#billing') return null;
    const params = new URLSearchParams(q === -1 ? '' : text.slice(q + 1));
    const test = params.get('test') || '';
    return { page: 'billing', test };
  }

  function canOpenUsers(me) {
    if (!me || me.superadmin !== true) return false;
    if (me.view_as && me.view_as.id) return false;
    return true;
  }

  function usersDeniedMessage(me) {
    if (me && me.view_as && me.view_as.id) return 'Stop the support view before you manage users.';
    return 'Users is only for a Platform admin.';
  }

  function usersRoute(hash) {
    const text = String(hash || '');
    if (text === '#users' || text.startsWith('#users?')) return { page: 'users' };
    return null;
  }

  const VIEW_ONLY_NOTE = 'You have view-only access. Ask an Owner to make changes.';
  const COLLABORATOR_EMPTY = 'You don\'t have a site yet. Ask the owner to give you access.';

  // A collaborator is Edit if any grant is Edit, View if every grant is View,
  // and none when they can sign in but no site is left. Owners, Members and
  // a support view are not collaborators here.
  function collaboratorKind(me) {
    if (!me || me.membership !== 'collaborator') return '';
    if (me.superadmin === true) return '';
    if (me.view_as && me.view_as.id) return '';
    const grants = Array.isArray(me.site_grants) ? me.site_grants : [];
    let edit = false;
    let view = false;
    grants.forEach((grant) => {
      if (!grant) return;
      if (grant.role === 'editor') edit = true;
      else if (grant.role === 'viewer') view = true;
    });
    if (edit) return 'edit';
    if (view) return 'view';
    return 'none';
  }

  // Sidebar labels, then the links that stay at the bottom. Null means the
  // person is not a collaborator, so the Owner and Member nav stays.
  // Create, Preview and Start stay off this list. Old links still open those
  // pages when allowedHash says so.
  function visibleNav(me) {
    const kind = collaboratorKind(me);
    if (!kind) return null;
    const foot = ['Help', 'Privacy', 'Terms', 'Log out'];
    if (kind === 'none') return ['Experiments'].concat(foot);
    return ['Experiments', 'Sites'].concat(foot);
  }

  // Collaborators keep the routes they could open before the nav was shortened.
  // Owners, Members and a support view are not limited here.
  function allowedHash(me, hash) {
    const kind = collaboratorKind(me);
    if (!kind) return true;
    const text = String(hash || '#home');
    const base = text.split('?')[0];
    if (base === '#home' || base === '#account' || base === '' || base === '#sites-card') return true;
    if (kind === 'none') return false;
    if (/^#experiment\//i.test(base)) return true;
    if (auditRoute(base) || teamRoute(base) || usersRoute(base) || billingRoute(base)) return false;
    if (base === '#integrations') return false;
    if (kind === 'view' && (base === '#create' || base === '#status')) return false;
    return true;
  }

  function canEditSite(me, siteId) {
    if (collaboratorKind(me) !== 'edit' || !siteId) return false;
    const id = String(siteId).toLowerCase();
    return (me.site_grants || []).some((grant) => (
      grant && grant.role === 'editor' && String(grant.site_id).toLowerCase() === id
    ));
  }

  // The create-test wizard is not the experiment open on the detail page.
  // Editing follows the site the wizard is saving. With no site yet, an
  // editor can still fill the steps. A viewer stays read-only.
  function canEditWizard(me, siteId) {
    if (canChangeAgency(me)) return true;
    const id = siteId == null ? '' : String(siteId).trim();
    if (id) return canEditSite(me, id);
    return collaboratorKind(me) === 'edit';
  }

  function canCreateExperiment(me) {
    if (canChangeAgency(me)) return true;
    return collaboratorKind(me) === 'edit';
  }

  function showViewOnlyBanner(me) {
    if (!me || canChangeAgency(me)) return false;
    if (me.membership === 'member') return true;
    return collaboratorKind(me) === 'view';
  }

  function grantChipLabels(person) {
    if (!person || person.role !== 'collaborator') return [];
    return (person.site_grants || []).map((grant) => ({
      name: grant && grant.name ? String(grant.name) : '',
      label: grantWord(grant && grant.role),
    })).filter((chip) => chip.name && chip.label);
  }

  function accessRequestLine(request) {
    const name = request && String(request.name || '').trim();
    return (name || 'Someone') + ' requested access';
  }

  function grantRemoveConfirm(person, grant) {
    const who = personIdentity(person).primary || 'this person';
    const site = grant && grant.name ? String(grant.name) : 'this site';
    return {
      title: 'Remove this site?',
      confirm: 'Remove',
      danger: true,
      body: 'Remove ' + site + ' from ' + who + '? They lose that site only.',
    };
  }

  // Owners, the emergency password, and a platform admin can change the agency.
  // A Member cannot. A support view cannot. A Viewer cannot.
  function canChangeAgency(me) {
    if (!me || me.role === 'client') return false;
    if (me.view_as && me.view_as.id) return false;
    if (me.superadmin === true) return true;
    if (me.emergency === true) return true;
    return me.membership === 'owner';
  }

  function canManageTeam(me) {
    if (!me || me.membership !== 'owner') return false;
    if (me.view_as && me.view_as.id) return false;
    return true;
  }

  // Clear test traffic is for an agency Owner or a platform admin.
  // A support view is read-only, and a Member does not get the button.
  function canClearTestTraffic(me) {
    return canChangeAgency(me);
  }

  function canOpenTeam(me) {
    if (!me) return false;
    if (me.view_as && me.view_as.id) return false;
    return me.membership === 'owner' || me.membership === 'member';
  }

  function teamDeniedMessage(me) {
    if (me && me.view_as && me.view_as.id) return 'Stop the support view before you open Team.';
    return 'Team is for people in this agency.';
  }

  function teamSame(left, right) {
    return String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase();
  }

  function teamOwners(people, person) {
    const self = String(person && person.id || '').toLowerCase();
    return (people || []).filter((row) => {
      if (!row || row.kind === 'viewer' || row.role !== 'owner') return false;
      return String(row.id).toLowerCase() !== self;
    });
  }

  // The last Owner stays. You cannot remove yourself. A Viewer has no membership.
  function teamRemoveBlock(person, people, selfEmail) {
    if (!person || person.kind === 'viewer') return '';
    if (person.role === 'owner') {
      const others = teamOwners(people, person);
      const activeOthers = others.filter((row) => !row.suspended && !row.archived);
      if (!others.length || (!person.suspended && !person.archived && !activeOthers.length)) {
        return USERS_GUARD_LAST_OWNER;
      }
    }
    if (selfEmail && person.email && teamSame(person.email, selfEmail)) return USERS_GUARD_SELF;
    return '';
  }

  function teamRoleLocked(person, people) {
    if (!person || person.kind === 'viewer' || person.role !== 'owner') return false;
    const others = teamOwners(people, person);
    if (!others.length) return true;
    if (person.suspended || person.archived) return false;
    return !others.some((row) => !row.suspended && !row.archived);
  }

  function teamActions(person, people, selfEmail, canManage) {
    if (!canManage || !person) return { actions: [], reason: '', roleLocked: false };
    if (person.kind === 'viewer') {
      const actions = [];
      if (person.archived) {
        actions.push({ id: 'restore', label: 'Restore' });
      } else {
        actions.push({ id: 'edit', label: 'Edit' });
        actions.push({ id: 'password', label: 'Reset password' });
        if (person.suspended) actions.push({ id: 'unsuspend', label: 'Unsuspend' });
        else actions.push({ id: 'suspend', label: 'Suspend', danger: true });
        actions.push({ id: 'archive', label: 'Archive', danger: true });
      }
      return { actions, reason: '', roleLocked: false };
    }
    const removeBlock = teamRemoveBlock(person, people, selfEmail);
    const roleLocked = teamRoleLocked(person, people);
    const reason = removeBlock || (roleLocked ? USERS_GUARD_LAST_OWNER : '');
    return {
      actions: [{ id: 'remove', label: 'Remove', danger: true, blocked: removeBlock }],
      reason,
      roleLocked,
    };
  }

  function teamConfirm(action, person) {
    const who = personIdentity(person).primary;
    const copy = {
      remove: {
        title: 'Remove from this agency?',
        confirm: 'Remove',
        danger: true,
        body: `Remove ${who} from this agency? Their pivitlab account stays, and any other agency they belong to is left as it is. They lose access here.`,
      },
      suspend: {
        title: 'Suspend this Viewer?',
        confirm: 'Suspend',
        danger: true,
        body: `Suspend sign-in for ${who}? They are signed out straight away and cannot sign in until you allow it again.`,
      },
      unsuspend: {
        title: 'Allow sign-in again?',
        confirm: 'Unsuspend',
        danger: false,
        body: `Allow ${who} to sign in again?`,
      },
      archive: {
        title: 'Archive this Viewer?',
        confirm: 'Archive',
        danger: true,
        body: `Archive ${who}? They disappear from lists in this agency. They can still sign in until you suspend them. You can restore them later.`,
      },
      restore: {
        title: 'Restore this Viewer?',
        confirm: 'Restore',
        danger: false,
        body: `Restore ${who}? They show in lists again.`,
      },
    };
    return copy[action] || null;
  }

  function teamDoneMessage(action) {
    return {
      remove: 'Removed from this agency. Their pivitlab account stays.',
      suspend: 'Viewer sign-in suspended.',
      unsuspend: 'Viewer sign-in allowed again.',
      archive: 'Archived. They stay hidden until you restore them.',
      restore: 'Restored.',
      edit: 'Viewer updated.',
      password: 'Password reset. It is shown once.',
      create: 'Viewer created. The password is shown once.',
      role: 'Role updated.',
    }[action] || '';
  }

  function filterTeamPeople(people, options) {
    const showArchived = !!(options && options.showArchived);
    return (people || []).filter((person) => person && (showArchived || !person.archived));
  }

  function teamSummary({ shown, archivedHidden } = {}) {
    const visible = Number(shown) || 0;
    const hidden = Number(archivedHidden) || 0;
    if (visible === 0 && hidden > 0) {
      return hidden === 1 ? '1 archived person is hidden.' : `${hidden} archived people are hidden.`;
    }
    if (visible === 0) return 'No one to show.';
    const noun = visible === 1 ? '1 person' : `${visible} people`;
    if (hidden > 0) {
      const extra = hidden === 1 ? '1 archived person is hidden.' : `${hidden} archived people are hidden.`;
      return `Showing ${noun}. ${extra}`;
    }
    return `Showing ${noun}.`;
  }

  function teamPeopleHint(canManage) {
    if (canManage) {
      return 'Change a role, or remove someone from this agency. Removing someone does not delete their pivitlab account. Viewers can be edited, suspended, archived or restored here.';
    }
    return 'You can see everyone in this agency. Only an Owner can make changes.';
  }

  function teamStatusNote(person) {
    if (!person || person.kind === 'viewer') return '';
    if (!person.suspended && !person.archived) return '';
    return 'A Platform admin manages their sign-in. You can remove them from this agency.';
  }

  function teamRoute(hash) {
    const text = String(hash || '');
    if (text === '#team' || text.startsWith('#team?')) return { page: 'team' };
    return null;
  }

  function teamFreshMessage(result) {
    const data = result || {};
    if (data.email_error) return String(data.email_error);
    if (data.resent === true) {
      return "We've emailed a new link. It replaces the previous one. The link is shown once.";
    }
    if (data.emailed === true) {
      return "We've emailed the invite. The link is shown once, in case you also want to copy it.";
    }
    return 'The link is shown once. It has not been emailed.';
  }

  function teamSentLabel(row) {
    return row && row.last_sent_at ? 'Emailed' : 'Link only';
  }

  const GA4_HELP = 'When this is switched on, pivitlab sends this site\'s GA4 an event called experience_impression each time a visitor is shown a variant, and again when a single-page app changes the address. The same page view is sent once. The event records the test name and id, and the variant name and id. GA4 also gets them together in exp_variant_string, which is the same shape VWO and Optimizely use. Register exp_variant_string as a custom dimension, then use it in a report or an exploration to compare variants. pivitlab uses the gtag or dataLayer already on the page. It does not load Google Analytics, and it does not set Google cookies. If the page has neither, nothing is sent. If the page uses Google Tag Manager, pivitlab pushes one dataLayer object and does not also call gtag, so the visit is not counted twice. Create a Data Layer Variable for each of exp_variant_string, experiment_id, experiment_name, variant_id and variant_name. Create a Custom Event trigger named experience_impression, and a GA4 Event tag that maps those parameters to the variables. A page that uses gtag.js and not Tag Manager still uses gtag. If Google Consent Mode is in use, the event is sent only when analytics storage is allowed. Preview links and visits with ?pivit_qa=1 are not sent.';
  const GA4_UNPAID_NOTE = 'Send to GA4 is included on paid plans. A Platform admin has to mark this agency as paid in pivitlab before it can be switched on.';
  const GA4_UNPAID_NOTE_HIDDEN = 'A platform admin has to switch Send to GA4 on for this agency in pivitlab before it can be used.';
  const GA4_ADMIN_HELP = 'pivitlab has no priced plans yet. Paid plan is the switch that lets an agency use Send to GA4. The line above is how many sites have it switched on.';
  const GA4_ADMIN_HELP_HIDDEN = 'Send to GA4 is available for every agency. The line above is how many sites have it switched on.';
  const GA4_OFF_PAID = 'Send to GA4 is on paid plans. This agency does not have it yet.';
  const GA4_OFF_HIDDEN = 'Send to GA4 is not switched on for this agency yet.';

  function ga4UptakeText(count) {
    const n = Math.max(0, Math.round(Number(count) || 0));
    if (n === 1) return '1 site has Send to GA4 switched on.';
    return `${n} sites have Send to GA4 switched on.`;
  }

  const ACTIVATION_HINTS = {
    page_load: 'The test starts when the address matches.',
    element: 'pivitlab watches for this element for the whole visit. The visitor is counted only after it appears. Visitors who never see it are left out. A selector saved under Only run when this element is on the page is not used for this start.',
    js_condition: 'pivitlab checks this expression when the page changes, and every half a second, for up to 10 minutes. A condition that throws does not break the page. After repeated errors, checking stops and one message is written to the console. Only someone who can write page JavaScript can set or change this. pivitlab checks that when you save.',
    manual: 'The visitor is counted only after the page calls pivit.activate with this test\'s key. The call can be queued before the snippet loads. Preview still shows the variant straight away. Test traffic rules are unchanged.',
  };

  function activationHint(type) {
    return ACTIVATION_HINTS[type] || ACTIVATION_HINTS.page_load;
  }

  // Owners, Members and collaborators start a test when the page loads, when
  // an element appears, or when a JavaScript condition is true. pivit.activate
  // stays with the platform admin. A test that already uses it still offers
  // the option, so opening it does not clear the saved start.
  function manualActivationOffered(me, currentType) {
    if (me && me.superadmin === true) return true;
    return currentType === 'manual';
  }

  // The Tramml template is a platform-admin onboarding shortcut. Agency
  // owners never see the entry point, even when a test already uses
  // pivit.activate.
  function trammlTemplateOffered(me) {
    if (!me || me.superadmin !== true) return false;
    if (me.view_as && me.view_as.id) return false;
    return true;
  }

  function trammlVariantByName(variants, name) {
    const wanted = String(name || '').trim().toLowerCase();
    return (variants || []).find((variant) => String(variant && variant.name || '').trim().toLowerCase() === wanted) || null;
  }

  function trammlArrivalCatchTest(experiment) {
    if (!experiment || experiment.activation_type !== 'manual') return false;
    const variants = experiment.variants || [];
    return !!(trammlVariantByName(variants, 'Control') && trammlVariantByName(variants, 'Arrival'));
  }

  function trammlSnippetOffered(me, experiment) {
    return !!(me && me.superadmin === true && trammlArrivalCatchTest(experiment));
  }

  function trammlSnippetConfig(experiment) {
    const variants = (experiment && experiment.variants) || [];
    const control = trammlVariantByName(variants, 'Control');
    const arrival = trammlVariantByName(variants, 'Arrival');
    const variantMap = {};
    if (control && control.id) variantMap[control.id] = 'control';
    if (arrival && arrival.id) variantMap[arrival.id] = 'arrival';
    return {
      pivitlab: {
        experiment_id: experiment && experiment.id ? String(experiment.id) : '',
        variant_map: variantMap,
      },
    };
  }

  function trammlSnippetConfigText(experiment) {
    return JSON.stringify(trammlSnippetConfig(experiment), null, 2);
  }

  function trammlActivationCall(experimentId) {
    const id = String(experimentId || '').trim();
    return "window.pivit.push(['activate', '" + id.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'])";
  }

  function activationStartText(type, value) {
    if (type === 'element') return 'When this element appears: ' + String(value || '');
    if (type === 'js_condition') return 'When this JavaScript condition is true: ' + String(value || '');
    if (type === 'manual') return 'When the page calls pivit.activate';
    return 'When the page loads';
  }

  // The two calls do the same thing. The queue is safe before the snippet loads.
  function manualActivationSnippet(testKey) {
    const raw = String(testKey || '').trim();
    const key = (raw || 'YOUR_TEST_KEY').replace(/\\/g, '\\\\').replace(/'/g, '\\\'');
    return [
      'window.pivit = window.pivit || [];',
      "window.pivit.push(['activate', '" + key + "']);",
      '',
      "pivit.activate('" + key + "');",
    ].join('\n');
  }

  function funnelPercent(value) {
    if (value == null || !Number.isFinite(Number(value))) return '';
    const n = Number(value);
    return n.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1') + '%';
  }

  // kind is owner, viewer, or test. An empty step list renders nothing.
  // Unmeasured steps are shown, and they are not drawn as a drop-off.
  function renderFunnel(funnel, options) {
    const opts = options || {};
    if (!funnel || !Array.isArray(funnel.steps) || funnel.steps.length === 0) return '';
    const kind = opts.kind || 'owner';
    const baseline = funnel.baseline_step;
    const notes = [];
    if (kind === 'test') {
      notes.push('Test traffic only. Opening this is not an early look.');
    } else if (kind === 'owner') {
      notes.push('Each visitor counts once, and only if they reached the earlier counted steps first. Visits with ?pivit_qa=1 are left out unless you tick Include test traffic.');
      notes.push('The new and returning filter does not change this funnel.');
    } else {
      notes.push('Each visitor counts once, and only if they reached the earlier counted steps first.');
    }
    const anyUnmeasured = (funnel.variants || []).some((variant) =>
      (variant.steps || []).some((row) => row.unmeasured)
    );
    if (funnel.activation_delays && anyUnmeasured) {
      notes.push('This test does not start on page load. A step with no variant data is left out, because visitors were not in a variant yet.');
    }
    const cards = (funnel.variants || []).map((variant) => {
      const rows = (variant.steps || []).map((row) => {
        if (row.unmeasured) {
          return `<div class="funnel-step is-unmeasured">
            <div class="funnel-num">${escapeHtml(String(row.step))}</div>
            <div>
              <div class="funnel-label">${escapeHtml(row.label || '')}</div>
              <div class="funnel-count">No variant data</div>
              <p class="hint">Not counted. Visitors were not in a variant yet.</p>
            </div>
          </div>`;
        }
        const rate = funnelPercent(row.rate_of_step_1);
        const ofStep = baseline != null && rate
          ? ` <span class="hint">of step ${escapeHtml(String(baseline))}</span>`
          : '';
        const width = Math.max(0, Math.min(100, Number(row.rate_of_step_1) || 0));
        const drop = row.drop_off == null
          ? ''
          : `<p class="hint">${escapeHtml(funnelPercent(row.drop_off))} drop-off${row.drop_off_count == null ? '' : ' (' + escapeHtml(String(row.drop_off_count)) + ')'}</p>`;
        return `<div class="funnel-step">
          <div class="funnel-num">${escapeHtml(String(row.step))}</div>
          <div>
            <div class="funnel-label">${escapeHtml(row.label || '')}</div>
            <div class="funnel-count">${escapeHtml(String(row.visitors))} <span class="hint">visitors</span>${rate ? ' · ' + escapeHtml(rate) : ''}${ofStep}</div>
            <div class="funnel-bar" aria-hidden="true"><span style="width:${width}%"></span></div>
            ${drop}
          </div>
        </div>`;
      }).join('');
      return `<section class="funnel-variant"><h3>${escapeHtml(variant.variant_name || 'Variant')}</h3>${rows}</section>`;
    }).join('');
    return `<div class="goal-funnel"><h2>Funnel</h2>${notes.map((line) => `<p class="hint">${escapeHtml(line)}</p>`).join('')}${cards}</div>`;
  }

  // The create wizard does not inherit the remembered site. One site is used
  // as it is. Several sites stay on "Choose a site" until chosenId is one of them.
  // Ids are compared as text so a remembered id still matches the site record.
  // A stored wizard with an experiment id is a previous test. Create starts
  // clean unless the owner is explicitly editing that test.
  function wizardDraftFromStorage(saved) {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
    if (saved.expId && saved.editing !== true) return null;
    return Object.assign({}, saved, {
      busy: false,
      advancedAt: 0,
      siteChosen: saved.expId ? true : saved.siteChosen === true,
    });
  }

  // Name, page, site and the other Basics fields stay editable after the
  // draft exists. Test type cannot change: a demo test cannot become live,
  // and a live test cannot become a demo.
  function wizardFieldLock(hasExperiment) {
    return {
      name: false,
      url: false,
      site: false,
      match: false,
      testType: !!hasExperiment,
    };
  }

  const SITE_REMOVE_EXPLANATION = 'The snippet on this website will stop. pivitlab will not remove the site while a test is running. Pause that test first. Draft and paused tests on this site are archived. Their results stay, and you can still open them. Tests that were already archived stay archived.';

  function wizardSiteValue(sites, chosenId) {
    const list = Array.isArray(sites) ? sites : [];
    if (list.length === 1 && list[0] && list[0].id != null && String(list[0].id) !== '') {
      return String(list[0].id);
    }
    const wanted = chosenId == null ? '' : String(chosenId);
    if (wanted && list.some((site) => site && site.id != null && String(site.id) === wanted)) {
      return wanted;
    }
    return '';
  }

  function siteDomainsFor(sites, siteId) {
    const list = Array.isArray(sites) ? sites : [];
    const id = siteId == null ? '' : String(siteId);
    if (!id) return [];
    const site = list.find((item) => item && item.id != null && String(item.id) === id);
    if (!site || !Array.isArray(site.domains)) return [];
    return site.domains.slice();
  }

  function normalisedDomainHost(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : ('https://' + text.replace(/^\/\//, ''));
    try {
      let host = new URL(withScheme).hostname.toLowerCase().replace(/\.$/, '');
      if (host.startsWith('www.')) host = host.slice(4);
      if (!host || host === 'localhost' || host.endsWith('.localhost')) return '';
      if (/^\d+(\.\d+){3}$/.test(host)) return '';
      // A path such as /play is not a site. new URL('https:///play') would
      // otherwise treat "play" as a hostname.
      if (!host.includes('.')) return '';
      return host;
    } catch (err) {
      return '';
    }
  }

  function domainMismatchMessage(pageUrl, domains, options) {
    const host = normalisedDomainHost(pageUrl);
    if (!host) return '';
    const list = [];
    const source = Array.isArray(domains) ? domains : String(domains || '').split(/[\s,]+/);
    source.forEach((item) => {
      const normalised = normalisedDomainHost(item);
      if (normalised && list.indexOf(normalised) === -1) list.push(normalised);
    });
    if (!list.length || list.indexOf(host) !== -1) return '';
    const base = 'This page is on ' + host + ', which is not one of this site\'s domains (' + list.join(', ') + '). Preview and the live test will not run on this page. They only run where this site\'s snippet is installed.';
    if (options && options.locked) {
      return base + ' This test is already saved on the other site. Create it again on the site that owns this page.';
    }
    return base + ' Choose the site that owns this page.';
  }

  // Site domains are the snippet's site. Allowed hosts are the domains shown
  // on the review. Either list can leave the page uncovered.
  function reviewDomainWarning(pageUrls, siteDomains, allowedHosts, options) {
    const urls = Array.isArray(pageUrls) ? pageUrls : [pageUrls];
    let message = '';
    for (let i = 0; i < urls.length; i += 1) {
      message = domainMismatchMessage(urls[i], siteDomains, options);
      if (message) return message;
    }
    for (let i = 0; i < urls.length; i += 1) {
      message = domainMismatchMessage(urls[i], allowedHosts, options);
      if (message) return message;
    }
    return '';
  }

  function startMismatchPrompt(message) {
    const text = String(message || '').trim();
    if (!text) return '';
    return text + '\n\nStart this test anyway?';
  }

  function wizardReviewAction(planSaved) {
    return planSaved ? 'Open the experiment' : 'Save as draft';
  }

  const WIZARD_CONTINUE_GUARD_MS = 600;

  // Continue moves one step. A second click while the first is running, or
  // in the short quiet period after it, does not move again.
  function wizardContinueDecision(state, now) {
    const step = Number(state && state.step);
    const at = Number(now);
    const last = Number(state && state.advancedAt) || 0;
    if (!state || state.busy === true) return { ok: false, reason: 'busy' };
    if (Number.isFinite(at) && last > 0 && at >= last && at - last < WIZARD_CONTINUE_GUARD_MS) {
      return { ok: false, reason: 'guard' };
    }
    if (!Number.isInteger(step) || step < 1 || step > 5) return { ok: false, reason: 'step' };
    if (step === 5) return { ok: true, reason: 'save', from: 5, step: 5 };
    return { ok: true, reason: 'advance', from: step, step: step + 1 };
  }

  // A real page gets a key. Experiment tabs share one key. Audit, Team and
  // Users ignore the query. An in-page anchor (#sites, #sites-card, #srm-panel)
  // has no key, so it does not scroll the window to the top.
  function routeFocusKey(hash) {
    const text = String(hash || '#home');
    const exp = text.match(/^#experiment\/([0-9a-f-]{36})(?:\/|$|\?)/i);
    if (exp) return 'experiment:' + exp[1].toLowerCase();
    const base = text.split('?')[0];
    if (base === '#audit' || base === '#team' || base === '#users' || base === '#billing') return base;
    if (base === '#home' || base === '#create' || base === '#preview' || base === '#status'
      || base === '#integrations' || base === '#signals' || base === '#account') {
      return base;
    }
    return '';
  }

  function routeScrollReset(fromHash, toHash) {
    if (fromHash == null) return false;
    const to = routeFocusKey(toHash);
    if (!to) return false;
    return routeFocusKey(fromHash) !== to;
  }

  const SNIPPET_INSTALLED_LINE = 'Snippet installed';

  function wizardSkipsInstall(site) {
    return !!(site && site.verified === true);
  }

  function wizardStepPlan(skipInstall) {
    const steps = [
      { step: 1, label: 'Basics' },
      { step: 2, label: 'Variants' },
      { step: 3, label: 'Goals' },
    ];
    if (!skipInstall) steps.push({ step: 4, label: 'Install' });
    steps.push({ step: 5, label: 'Review' });
    return steps;
  }

  function wizardAdjacentStep(step, direction, skipInstall) {
    const plan = wizardStepPlan(skipInstall);
    const index = plan.findIndex((item) => item.step === Number(step));
    const current = Number(step);
    if (index < 0) return Number.isInteger(current) ? current : 1;
    const next = plan[index + (direction < 0 ? -1 : 1)];
    return next ? next.step : plan[index].step;
  }

  function ga4AgencySitesText(count) {
    const n = Math.max(0, Math.round(Number(count) || 0));
    if (n === 1) return '1 site switched on';
    return `${n} sites switched on`;
  }

  const SIGNALS_HELP = 'Signals counts visits, top pages and sources. It respects the site\'s cookie consent. It is a £10 a month bolt-on.';
  const SIGNALS_HELP_HIDDEN = 'Signals counts visits, top pages and sources. It respects the site\'s cookie consent.';
  const PAID_FEATURES_NOTE = 'Signals, GA4 and dataLayer events come with paid tests.';
  const HECLR_RUN_LINE = 'Want us to run a test for you? See heclr.com.';
  const HECLR_RUN_HTML = 'Want us to run a test for you? See <a href="https://heclr.com">heclr.com</a>.';

  function signalsHelpText(billingOn) {
    return billingOn === true ? SIGNALS_HELP : SIGNALS_HELP_HIDDEN;
  }

  function paidFeaturesNote(billingOn) {
    return billingOn === true ? PAID_FEATURES_NOTE : HECLR_RUN_LINE;
  }

  function ga4UnpaidNote(billingOn) {
    return billingOn === true ? GA4_UNPAID_NOTE : GA4_UNPAID_NOTE_HIDDEN;
  }

  function ga4AdminHelp(billingOn) {
    return billingOn === true ? GA4_ADMIN_HELP : GA4_ADMIN_HELP_HIDDEN;
  }

  function ga4OffLine(billingOn) {
    return billingOn === true ? GA4_OFF_PAID : GA4_OFF_HIDDEN;
  }

  // Sites help under the site list. html is set only for the heclr link,
  // which is a fixed string. text is used for every other line.
  function sitesSignalsHelp(billingOn, freeOnly) {
    if (freeOnly) {
      if (billingOn === true) return { html: '', text: PAID_FEATURES_NOTE };
      return { html: HECLR_RUN_HTML, text: '' };
    }
    return { html: '', text: signalsHelpText(billingOn) };
  }
  const SIGNALS_WAITING = 'Data appears here once visits come in.';
  const SIGNALS_OFF = 'Signals is off for this site.';
  const SIGNALS_OFF_MEMBER = 'Signals is off for this site. An Owner can switch it on.';
  const SIGNALS_AGENCY_NOTE = 'This agency counts visits on every site.';

  function signalsSampleNote(rate) {
    const n = Number(rate);
    if (!Number.isFinite(n) || n >= 1) return 'Sample rate: every visit';
    const pct = Math.round(n * 1000) / 10;
    const shown = Number.isInteger(pct) ? String(pct) : String(pct);
    return `Sample rate: ${shown}% of visits`;
  }

  function signalsDayLabel(iso) {
    const parts = String(iso || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !n)) return String(iso || '');
    const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  }

  function signalsVisitsLabel(count) {
    const n = Number(count) || 0;
    return `${n.toLocaleString('en-GB')} ${n === 1 ? 'visit' : 'visits'}`;
  }

  function signalsChartHtml(series) {
    const rows = Array.isArray(series) ? series : [];
    if (!rows.length) return '';
    const max = rows.reduce((n, row) => Math.max(n, Number(row.visits) || 0), 0);
    const total = rows.reduce((n, row) => n + (Number(row.visits) || 0), 0);
    const first = signalsDayLabel(rows[0].day);
    const last = signalsDayLabel(rows[rows.length - 1].day);
    const bars = rows.map((row) => {
      const visits = Number(row.visits) || 0;
      const pct = max > 0 ? Math.max(visits > 0 ? 4 : 0, Math.round((visits / max) * 100)) : 0;
      const label = `${signalsDayLabel(row.day)}, ${visits === 1 ? '1 visit' : `${visits.toLocaleString('en-GB')} visits`}`;
      return `<div class="signals-col"><div class="signals-bar" style="height:${pct}%" title="${escapeHtml(label)}"></div></div>`;
    }).join('');
    const summary = `Daily visits from ${first} to ${last}. ${signalsVisitsLabel(total)}.`;
    return `<div class="signals-chart" role="img" aria-label="${escapeHtml(summary)}"><div class="signals-bars">${bars}</div><div class="signals-axis"><span>${escapeHtml(first)}</span><span>${escapeHtml(last)}</span></div></div>`;
  }

  function signalsTableHtml(rows, field) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return '<p class="hint">None in this range.</p>';
    const body = list.map((row) => {
      const visits = Number(row.visits) || 0;
      return `<tr><td>${escapeHtml(row[field])}</td><td class="num">${visits.toLocaleString('en-GB')}</td></tr>`;
    }).join('');
    return `<table><tbody>${body}</tbody></table>`;
  }

  function demoPlanHtml() {
    return `<div class="demo-plan" data-demo-plan="1">
      <h2>Demo plan</h2>
      <p>This is a demo test on pivitlab. It counts pivit_qa, is_test and v_pt visitors only. Real visitors are ignored and are not bucketed.</p>
      <p>The planned sample is fixed at 100 visitors per variant. The plan cannot be changed, and the test cannot be switched to live.</p>
      <p>${escapeHtml(DEMO_RUNTIME_NOTE)}</p>
    </div>`;
  }

  return {
    escapeHtml,
    shortUrl,
    shortVariantLabel,
    signalText,
    plannerShell,
    trafficGuideHtml,
    resultsGated,
    overviewBanner,
    showNextSteps,
    experimentNextSteps,
    nextStepsHtml,
    displayPlanSentence,
    statusAction,
    liveTimingNote,
    displayedStatus,
    PLAN_PRESETS,
    plannerChoice,
    plannerSelectionAfterEdit,
    showSupportBar,
    supportViewCopy,
    roleBadgeLabel,
    membershipWord,
    grantWord,
    COLLABORATOR_EMPTY,
    collaboratorKind,
    visibleNav,
    allowedHash,
    canEditSite,
    canEditWizard,
    canCreateExperiment,
    showViewOnlyBanner,
    grantChipLabels,
    accessRequestLine,
    grantRemoveConfirm,
    auditActorLabel,
    OWNER_PASSWORD_BANNER,
    showOwnerPasswordBanner,
    ELEMENT_GOAL_HELP,
    CUSTOM_GOAL_HELP,
    describeGoal,
    describeChange,
    goalResultLabel,
    renderFunnel,
    MAX_VARIANTS,
    canAddVariant,
    variantCapMessage,
    renderHealth,
    snapshotNoteHtml,
    FUTILITY_PUBLIC_NOTE,
    FUTILITY_FLAGGED_NOTE,
    renderChangeApplied,
    revisionLabel,
    renderRevisionNotice,
    formatCreated,
    displayOrigin,
    snippetTag,
    GTM_SETUP_LINE,
    formatSeen,
    snippetTestView,
    DOMAIN_IN_USE_WARNING,
    siteChoiceState,
    installCheckLine,
    gettingStartedState,
    gettingStartedProgress,
    gettingStartedVisible,
    GETTING_STARTED_SHARED,
    clientLoginUrl,
    previewExampleUrl,
    shouldShowSignpost,
    PHONE_BASICS_QUERY,
    desktopOnlySentence,
    desktopOnlyNoteInner,
    phoneBasicsQuery,
    isPhoneBasics,
    phoneDesktopRoute,
    phoneDesktopAction,
    isDemoTest,
    demoBadgeHtml,
    splitPillHtml,
    demoRuntimeNote,
    demoPlanHtml,
    AUDIT_PAGE_SIZE,
    auditActionLabel,
    auditDetailText,
    auditRoute,
    auditHash,
    auditQuery,
    auditPageLabel,
    USERS_GUARD_SELF,
    USERS_GUARD_LAST_ADMIN,
    USERS_GUARD_LAST_OWNER,
    personTypes,
    personTypeLabel,
    personStatusKeys,
    personStatusLabel,
    personIdentity,
    personActions,
    personDeleteBlock,
    personConfirm,
    personConfirmPhrase,
    personConfirmReady,
    personAccessPatch,
    personAccessPath,
    personRowKey,
    personDoneMessage,
    filterPeople,
    peopleAgencyOptions,
    hiddenArchivedCount,
    usersSummary,
    canOpenBilling,
    billingDeniedMessage,
    billingRoute,
    canOpenUsers,
    usersDeniedMessage,
    AGENCY_ARCHIVED_BANNER,
    AGENCY_ARCHIVED_MEMBER,
    AGENCY_ORIGINAL,
    agencyDeleteSummary,
    filterAgencies,
    agenciesSummary,
    agencyActions,
    agencyConfirm,
    agencyNameReady,
    agencyDoneMessage,
    usersRoute,
    canManageTeam,
    canChangeAgency,
    VIEW_ONLY_NOTE,
    canClearTestTraffic,
    canOpenTeam,
    teamDeniedMessage,
    teamRemoveBlock,
    teamRoleLocked,
    teamActions,
    teamConfirm,
    teamDoneMessage,
    filterTeamPeople,
    teamSummary,
    teamPeopleHint,
    teamStatusNote,
    teamRoute,
    teamFreshMessage,
    teamSentLabel,
    GA4_HELP,
    GA4_UNPAID_NOTE,
    GA4_UNPAID_NOTE_HIDDEN,
    SIGNALS_HELP,
    SIGNALS_HELP_HIDDEN,
    PAID_FEATURES_NOTE,
    HECLR_RUN_LINE,
    HECLR_RUN_HTML,
    signalsHelpText,
    paidFeaturesNote,
    ga4UnpaidNote,
    ga4AdminHelp,
    ga4OffLine,
    sitesSignalsHelp,
    SIGNALS_WAITING,
    SIGNALS_OFF,
    SIGNALS_OFF_MEMBER,
    SIGNALS_AGENCY_NOTE,
    signalsSampleNote,
    signalsDayLabel,
    signalsVisitsLabel,
    signalsChartHtml,
    signalsTableHtml,
    GA4_ADMIN_HELP,
    activationHint,
    manualActivationOffered,
    trammlTemplateOffered,
    trammlArrivalCatchTest,
    trammlSnippetOffered,
    trammlSnippetConfig,
    trammlSnippetConfigText,
    trammlActivationCall,
    activationStartText,
    manualActivationSnippet,
    ga4UptakeText,
    ga4AgencySitesText,
    wizardDraftFromStorage,
    wizardFieldLock,
    SITE_REMOVE_EXPLANATION,
    wizardSiteValue,
    siteDomainsFor,
    domainMismatchMessage,
    reviewDomainWarning,
    startMismatchPrompt,
    wizardReviewAction,
    WIZARD_CONTINUE_GUARD_MS,
    wizardContinueDecision,
    routeFocusKey,
    routeScrollReset,
    SNIPPET_INSTALLED_LINE,
    wizardSkipsInstall,
    wizardStepPlan,
    wizardAdjacentStep,
  };
});
