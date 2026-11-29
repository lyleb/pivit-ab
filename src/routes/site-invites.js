const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { publicServerError } = require('../public-error');
const { tooMany } = require('../rate-limit');
const { denyCollaboratorAccount } = require('../site-access');
const {
  createSiteInvite,
  listSiteInvites,
  revokeSiteInvite,
  resendSiteInvite,
  setSiteGrantRole,
  removeSiteGrant,
} = require('../site-invite');

const router = express.Router();

router.use(requireAuth(['owner']));
router.use((req, res, next) => {
  if (denyCollaboratorAccount(req, res)) return;
  next();
});

function sendResult(res, result) {
  if (!result || result.ok === false) {
    if (result && result.status === 429) return tooMany(res, result.retryAfter);
    const status = result && result.status ? result.status : 400;
    const error = result && result.error ? result.error : 'not found';
    return res.status(status).json({ error });
  }
  res.set('Cache-Control', 'no-store');
  const body = {};
  if (result.invites) body.invites = result.invites;
  if (result.invite) body.invite = result.invite;
  if (result.grant) body.grant = result.grant;
  if (result.link) body.link = result.link;
  if (result.emailed != null) body.emailed = result.emailed === true;
  if (result.emailError) body.email_error = result.emailError;
  if (result.resent) body.resent = true;
  if (result.changed != null) body.changed = result.changed === true;
  if (result.removed) body.removed = true;
  if (result.id) body.id = result.id;
  return res.status(result.status || 200).json(body);
}

router.get('/', async (req, res) => {
  try {
    const result = await listSiteInvites({
      accountId: req.account.id,
      actorUserId: req.account.userId,
    });
    return sendResult(res, result);
  } catch (err) {
    return res.status(500).json(publicServerError(err));
  }
});

router.post('/', async (req, res) => {
  try {
    const body = req.body || {};
    const result = await createSiteInvite({
      accountId: req.account.id,
      actorUserId: req.account.userId,
      email: body.email,
      sites: body.sites,
      send: body.send === true,
      ip: req.ip,
    });
    return sendResult(res, result);
  } catch (err) {
    return res.status(500).json(publicServerError(err));
  }
});

router.post('/:id/revoke', async (req, res) => {
  try {
    const result = await revokeSiteInvite({
      accountId: req.account.id,
      actorUserId: req.account.userId,
      inviteId: req.params.id,
      ip: req.ip,
    });
    return sendResult(res, result);
  } catch (err) {
    return res.status(500).json(publicServerError(err));
  }
});

router.post('/:id/resend', async (req, res) => {
  try {
    const result = await resendSiteInvite({
      accountId: req.account.id,
      actorUserId: req.account.userId,
      inviteId: req.params.id,
      ip: req.ip,
    });
    return sendResult(res, result);
  } catch (err) {
    return res.status(500).json(publicServerError(err));
  }
});

const grants = express.Router();

grants.use(requireAuth(['owner']));
grants.use((req, res, next) => {
  if (denyCollaboratorAccount(req, res)) return;
  next();
});

grants.patch('/:id', async (req, res) => {
  try {
    const result = await setSiteGrantRole({
      accountId: req.account.id,
      actorUserId: req.account.userId,
      grantId: req.params.id,
      role: req.body && req.body.role,
      ip: req.ip,
    });
    return sendResult(res, result);
  } catch (err) {
    return res.status(500).json(publicServerError(err));
  }
});

grants.delete('/:id', async (req, res) => {
  try {
    const result = await removeSiteGrant({
      accountId: req.account.id,
      actorUserId: req.account.userId,
      grantId: req.params.id,
      ip: req.ip,
    });
    return sendResult(res, result);
  } catch (err) {
    return res.status(500).json(publicServerError(err));
  }
});

module.exports = router;
module.exports.grants = grants;
