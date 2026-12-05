const express = require('express');
const { requireSuperadmin } = require('../middleware/auth');
const { isUuid } = require('../site-domain');
const { publicServerError } = require('../public-error');
const { recordAudit } = require('../audit');
const billing = require('../billing');

const router = express.Router();

router.use(requireSuperadmin);

router.get('/billing', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ tests: await billing.listForAdmin(new Date()) });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

async function owned(req, res) {
  if (!isUuid(req.params.id)) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  const experiment = await billing.loadExperiment(req.params.id);
  if (!experiment) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  return experiment;
}

router.post('/billing/:id/invoice', async (req, res) => {
  try {
    const experiment = await owned(req, res);
    if (!experiment) return;
    const result = await billing.createTestInvoice({
      experiment,
      amountPence: req.body && req.body.amount_pence,
    });
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    await recordAudit(dbAudit(), {
      accountId: experiment.account_id,
      userId: req.superadmin.id,
      actorLabel: 'superadmin',
      action: 'billing_invoice',
      targetType: 'experiment',
      targetId: experiment.id,
      detail: {
        name: experiment.name,
        amount_pence: result.amount_pence,
        invoice_id: result.invoice_id,
      },
      ip: req.ip,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

router.post('/billing/:id/close', async (req, res) => {
  try {
    const experiment = await owned(req, res);
    if (!experiment) return;
    const reason = req.body && req.body.reason;
    const result = await billing.closeWithoutCharge({ experiment, reason });
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    await recordAudit(dbAudit(), {
      accountId: experiment.account_id,
      userId: req.superadmin.id,
      actorLabel: 'superadmin',
      action: 'billing_close',
      targetType: 'experiment',
      targetId: experiment.id,
      detail: { name: experiment.name, reason: String(reason || '').trim() },
      ip: req.ip,
    });
    res.json({ ok: true, already: result.already === true });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

function dbAudit() {
  return require('../db');
}

module.exports = router;
