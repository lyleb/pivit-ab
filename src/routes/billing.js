const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { refuseViewOnly, VIEW_ONLY_MESSAGE } = require('../membership-access');
const { collaboratorRole, allows, ACTIONS, OWNER_ONLY_MESSAGE } = require('../site-access');
const { isUuid } = require('../site-domain');
const { publicServerError } = require('../public-error');
const billing = require('../billing');

const router = express.Router();
const owner = requireAuth(['owner']);

async function loadOwned(req, res, { write }) {
  if (!isUuid(req.params.id)) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  const experiment = await billing.loadExperiment(req.params.id);
  if (!experiment || experiment.account_id !== req.account.id) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  const granted = collaboratorRole(req.account, experiment.site_id);
  if (granted === 'none') {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  if (write) {
    if (refuseViewOnly(req, res)) return null;
    if (granted === 'viewer') {
      res.status(403).json({ error: VIEW_ONLY_MESSAGE });
      return null;
    }
    if (granted === 'editor' && !allows(req.account, granted, ACTIONS.start)) {
      res.status(403).json({ error: OWNER_ONLY_MESSAGE });
      return null;
    }
  }
  return experiment;
}

async function viewer(req) {
  const email = await billing.accountContact(req.account.id, req.account.userId);
  return { email, name: (req.account && req.account.name) || email };
}

router.get('/:id/billing', owner, async (req, res) => {
  try {
    const experiment = await loadOwned(req, res, { write: false });
    if (!experiment) return;
    const who = await viewer(req);
    res.set('Cache-Control', 'no-store');
    res.json(await billing.billingView({
      experiment,
      userName: who.name,
      userEmail: who.email,
    }));
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

router.post('/:id/billing/checkout', owner, async (req, res) => {
  try {
    const experiment = await loadOwned(req, res, { write: true });
    if (!experiment) return;
    const who = await viewer(req);
    const body = req.body || {};
    const result = await billing.startCheckout({
      experiment,
      planId: body.plan,
      country: body.country,
      postcode: body.postcode,
      consent: body.consent === true,
      email: who.email,
      name: who.name,
    });
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    res.json({
      url: result.url || '',
      fallback: result.fallback === true,
      mailto: result.mailto || '',
    });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

router.post('/:id/billing/portal', owner, async (req, res) => {
  try {
    const experiment = await loadOwned(req, res, { write: true });
    if (!experiment) return;
    const result = await billing.portalSession(experiment);
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    res.json({ url: result.url });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

module.exports = router;
