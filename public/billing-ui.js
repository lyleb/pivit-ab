// Plan step and the platform-admin Billing list. No DOM lookups, so the
// markup can be checked without a browser. Loaded on the dashboard as
// window.BillingUI and via require() in the billing tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BillingUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // GET /api/setup sets billing_enabled from PIVIT_BILLING_ENABLED.
  // Unset, or anything other than true, hides plans, prices and card steps.
  function isBillingEnabled(setup) {
    return !!(setup && setup.billing_enabled === true);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function planStepModel(payload) {
    if (!payload || payload.kind === 'demo' || payload.show === false) {
      return { show: false };
    }
    if (payload.kind === 'free') {
      return { show: true, mode: 'free' };
    }
    const status = payload.status || 'none';
    const card = payload.card || null;
    if (status === 'closed_no_charge') {
      return { show: true, mode: 'closed', card };
    }
    if (card && !card.removed && (status === 'card_on_file' || status === 'invoiced' || status === 'paid' || status === 'payment_failed')) {
      return {
        show: true,
        mode: 'saved',
        status,
        card,
        planName: planLabel(payload),
        priceLabel: payload.quoted_price_label || '',
        canUpdate: payload.can_update_card === true,
      };
    }
    const plans = Array.isArray(payload.plans) ? payload.plans : [];
    const selected = plans.some((plan) => plan.id === payload.plan) ? payload.plan : (plans[0] && plans[0].id) || '';
    return {
      show: true,
      mode: payload.checkout ? 'card' : 'quote',
      plans,
      selected,
      countries: Array.isArray(payload.countries) ? payload.countries : [],
      country: payload.country || 'GB',
      postcode: payload.postcode || '',
      mailto: payload.mailto || {},
      enterpriseMailto: payload.enterprise_mailto || 'mailto:info@pivitlab.com',
      status,
    };
  }

  function planLabel(payload) {
    const plans = Array.isArray(payload.plans) ? payload.plans : [];
    const match = plans.find((plan) => plan.id === payload.plan);
    if (match) return match.name;
    if (payload.plan === 'getting_going') return 'Getting going';
    if (payload.plan === 'going_places') return 'Going places';
    return 'your plan';
  }

  function consentFor(model) {
    const plan = (model.plans || []).find((item) => item.id === model.selected) || (model.plans || [])[0];
    return plan && plan.consent ? plan.consent : '';
  }

  function priceLine(plan) {
    return `From ${plan.price_label} <span class="vat">excl. VAT</span>`;
  }

  function planStepHtml(model) {
    if (!model || !model.show) return '';
    if (model.mode === 'free') {
      return `<section class="card plan-step plan-step-free" id="plan-step-card">
        <h2>Plan and card</h2>
        <p class="plan-free"><span class="plan-free-tick" aria-hidden="true"></span><span>This test is free. No card needed.</span></p>
      </section>`;
    }
    if (model.mode === 'closed') {
      return `<section class="card plan-step" id="plan-step-card">
        <h2>Plan and card</h2>
        <p>This test was closed without a charge. The card has been removed. Nothing is due.</p>
      </section>`;
    }
    if (model.mode === 'saved') {
      const card = model.card || {};
      const exp = card.exp_month && card.exp_year ? `${card.exp_month}/${card.exp_year}` : '';
      const warn = card.expiring
        ? ` <span class="card-expiring">Expires within 30 days.</span>`
        : '';
      const update = model.canUpdate
        ? `<p><button type="button" class="btn-ghost" data-action="update-card">Update card</button></p>`
        : '';
      const failed = model.status === 'payment_failed'
        ? `<p class="error-msg">The charge after the test did not go through. Use the link in the email from pivitlab, or update the card.</p>`
        : '';
      return `<section class="card plan-step" id="plan-step-card">
        <h2>Plan and card</h2>
        ${failed}
        <p>Card saved for ${escapeHtml(model.planName)}${model.priceLabel ? ` (${escapeHtml(model.priceLabel)} <span class="vat">excl. VAT</span>)` : ''}. ${escapeHtml(card.brand || 'Card')} ending ${escapeHtml(card.last4 || '')}${exp ? `, expires ${escapeHtml(exp)}` : ''}.${warn}</p>
        <p>The test can go live. The card is charged once after the test finishes. If pivitlab cannot run on your site, you will not be charged and the card will be removed.</p>
        ${update}
      </section>`;
    }
    const options = (model.plans || []).map((plan) => {
      const checked = plan.id === model.selected ? ' checked' : '';
      return `<label class="plan-option">
        <input type="radio" name="billing-plan" value="${escapeHtml(plan.id)}" data-consent="${escapeHtml(plan.consent || '')}"${checked}>
        <span><strong>${escapeHtml(plan.name)}</strong><br><span class="hint">${priceLine(plan)}. ${escapeHtml(plan.detail || '')}</span></span>
      </label>`;
    }).join('');
    const enterprise = `<p class="hint">Enterprise or Agency is arranged with us. <a href="${escapeHtml(model.enterpriseMailto)}">Contact us</a>.</p>`;
    if (model.mode === 'quote') {
      const links = (model.plans || []).map((plan) => {
        const href = (model.mailto && model.mailto[plan.id]) || '';
        return `<p><a href="${escapeHtml(href)}">Request a quote for ${escapeHtml(plan.name)} (from ${escapeHtml(plan.price_label)} excl. VAT)</a></p>`;
      }).join('');
      return `<section class="card plan-step" id="plan-step-card">
        <h2>Plan and card</h2>
        <p>Card saving is not available right now. Request a quote and we will confirm the price before the test starts. Your first test is still free.</p>
        <div class="plan-options">${options}</div>
        ${links}
        ${enterprise}
      </section>`;
    }
    const countries = (model.countries || []).map((country) => (
      `<option value="${escapeHtml(country.code)}"${country.code === model.country ? ' selected' : ''}>${escapeHtml(country.name)}</option>`
    )).join('');
    return `<section class="card plan-step" id="plan-step-card">
      <h2>Plan and card</h2>
      <p class="hint" style="margin-top:0;">The card is checked now and charged once after the test finishes. Nothing is taken today.</p>
      <div class="plan-options" id="billing-plan-options">${options}</div>
      <p class="consent-line" id="billing-consent-line">${escapeHtml(consentFor(model))}</p>
      <label class="check" for="billing-consent"><input type="checkbox" id="billing-consent"> I agree to that charge</label>
      <div class="wizard-primary">
        <div>
          <label for="billing-country">Billing country</label>
          <select id="billing-country">${countries}</select>
        </div>
        <div>
          <label for="billing-postcode">Postcode</label>
          <input id="billing-postcode" value="${escapeHtml(model.postcode || '')}" autocomplete="postal-code" maxlength="16">
        </div>
      </div>
      <p><button type="button" data-action="save-card">Save card</button></p>
      <div id="billing-card-note" role="alert" hidden></div>
      ${enterprise}
    </section>`;
  }

  function cardCell(card) {
    if (!card || !card.last4 || card.removed) return '—';
    const exp = card.exp_month && card.exp_year ? `${card.exp_month}/${card.exp_year}` : '';
    const warn = card.expiring ? '<br><span class="card-expiring">Expires within 30 days</span>' : '';
    return `${escapeHtml(card.brand || 'Card')} ···· ${escapeHtml(card.last4)}${exp ? `<br>${escapeHtml(exp)}` : ''}${warn}`;
  }

  function billingTableHtml(tests) {
    const rows = Array.isArray(tests) ? tests : [];
    if (!rows.length) return '<p class="hint">No tests yet.</p>';
    const body = rows.map((row) => {
      const price = row.quoted_price_label
        ? `${escapeHtml(row.quoted_price_label)} <span class="vat">excl. VAT</span>`
        : '—';
      const invoice = row.can_invoice
        ? `<button type="button" data-billing-action="invoice" data-id="${escapeHtml(row.id)}" data-name="${escapeHtml(row.name)}" data-pence="${escapeHtml(row.quoted_price_pence == null ? '' : row.quoted_price_pence)}">Create invoice</button>`
        : '';
      const close = row.can_close
        ? `<button type="button" class="btn-ghost" data-billing-action="close" data-id="${escapeHtml(row.id)}" data-name="${escapeHtml(row.name)}">Close without charge</button>`
        : '';
      return `<tr data-billing-test="${escapeHtml(row.id)}">
        <td>${escapeHtml(row.name || '')}<div class="hint">${escapeHtml(row.experiment_status || '')}</div></td>
        <td>${escapeHtml(row.account_name || '')}</td>
        <td>${escapeHtml(row.site || '—')}</td>
        <td>${escapeHtml(row.plan_name || '')}</td>
        <td>${price}</td>
        <td>${escapeHtml(row.status_label || '')}</td>
        <td>${cardCell(row.card)}</td>
        <td class="billing-actions">${invoice}${close}</td>
      </tr>`;
    }).join('');
    return `<div class="table-scroll" tabindex="0" role="region" aria-label="Billing (scrolls sideways)">
      <table>
        <thead>
          <tr>
            <th>Test</th><th>Account</th><th>Site</th><th>Plan</th><th>Quoted price</th><th>Status</th><th>Card</th><th></th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
  }

  function cardNoteHtml(message, mailto) {
    const text = String(message || '').trim();
    if (!text) return '';
    const link = mailto
      ? `<p><a href="${escapeHtml(mailto)}">Request a quote</a></p>`
      : '';
    return `<p class="error-msg">${escapeHtml(text)}</p>${link}`;
  }

  // Assigns the note in one go, so a second failed Save card replaces the
  // previous message and link instead of adding another.
  function fillCardNote(note, message, mailto) {
    if (!note) return;
    const html = cardNoteHtml(message, mailto);
    note.innerHTML = html;
    note.hidden = !html;
  }

  function beginCardSave(state, button) {
    if (!state || state.inFlight) return false;
    if (button && button.disabled) return false;
    state.inFlight = true;
    if (button) button.disabled = true;
    return true;
  }

  function endCardSave(state, button) {
    if (state) state.inFlight = false;
    if (button) button.disabled = false;
  }

  function poundsToPence(value) {
    const text = String(value == null ? '' : value).trim().replace(/£/g, '').replace(/,/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    const parts = text.split('.');
    const pounds = Number(parts[0]);
    const pence = parts[1] ? Number(parts[1].padEnd(2, '0')) : 0;
    if (!Number.isInteger(pounds) || !Number.isInteger(pence)) return null;
    return pounds * 100 + pence;
  }

  return {
    isBillingEnabled,
    escapeHtml,
    planStepModel,
    planStepHtml,
    billingTableHtml,
    cardNoteHtml,
    fillCardNote,
    beginCardSave,
    endCardSave,
    poundsToPence,
    cardCell,
  };
});
