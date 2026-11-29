const express = require('express');
const { requireAuth, requireSuperadmin } = require('../middleware/auth');
const { publicServerError } = require('../public-error');
const { tooMany } = require('../rate-limit');
const { turnstileOk } = require('../turnstile');
const { accessRequestsEnabled } = require('../access-flag');
const { VIEW_ONLY_MESSAGE } = require('../membership-access');
const { denyCollaboratorAccount } = require('../site-access');
const {
  submitAccessRequest,
  listAccessRequests,
  listPendingAccessRequests,
  createInviteForRequest,
} = require('../access-requests');
const { approveAccessRequest, declineAccessRequest } = require('../site-invite');

const publicRouter = express.Router();

publicRouter.post('/', async (req, res) => {
  try {
    if (!accessRequestsEnabled()) return res.status(404).json({ error: 'not found' });
    if (!(await turnstileOk(req))) return res.status(400).json({ error: 'Please try again.' });
    const result = await submitAccessRequest(req);
    if (!result.ok) {
      if (result.retryAfter) res.set('Retry-After', String(result.retryAfter));
      return res.status(result.status).json({ error: result.error });
    }
    res.status(201).json({ ok: true });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

const adminRouter = express.Router();
adminRouter.use(requireSuperadmin);

adminRouter.get('/', async (req, res) => {
  try {
    const requests = await listAccessRequests();
    res.json({ enabled: accessRequestsEnabled(), requests });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

adminRouter.post('/:id/invite', async (req, res) => {
  try {
    const result = await createInviteForRequest({
      id: req.params.id,
      userId: req.superadmin.id,
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    if (result.already) return res.json({ already: true, request: result.request });
    res.status(201).json({
      code: result.code,
      request: result.request,
      invite: {
        id: result.invite.id,
        hint: result.invite.hint,
        note: result.invite.note,
        expires_at: result.invite.expires_at,
        created_at: result.invite.created_at,
      },
    });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

function ownerOrAdmin(req, res, next) {
  requireAuth(['owner'])(req, res, () => {
    if (denyCollaboratorAccount(req, res)) return;
    if (req.account.superadmin === true && req.account.viewAs !== true) return next();
    if (req.account.role === 'owner') return next();
    if (req.account.role === 'member') {
      return res.status(403).json({ error: VIEW_ONLY_MESSAGE });
    }
    return res.status(404).json({ error: 'not found' });
  });
}

function sendReview(res, result) {
  if (!result || result.ok === false) {
    if (result && result.status === 429) return tooMany(res, result.retryAfter);
    const status = result && result.status ? result.status : 400;
    return res.status(status).json({ error: result && result.error ? result.error : 'not found' });
  }
  res.set('Cache-Control', 'no-store');
  const body = { request: result.request };
  if (result.invite) body.invite = result.invite;
  if (result.link) body.link = result.link;
  if (result.emailed != null) body.emailed = result.emailed === true;
  if (result.emailError) body.email_error = result.emailError;
  return res.status(result.status || 200).json(body);
}

const reviewRouter = express.Router();

reviewRouter.get('/pending', ownerOrAdmin, async (req, res) => {
  try {
    const requests = await listPendingAccessRequests();
    res.set('Cache-Control', 'no-store');
    res.json({ requests });
  } catch (err) {
    res.status(500).json(publicServerError(err));
  }
});

reviewRouter.post('/:id/approve', ownerOrAdmin, async (req, res) => {
  try {
    const body = req.body || {};
    const result = await approveAccessRequest({
      accountId: req.account.id,
      actorUserId: req.account.userId,
      superadmin: req.account.superadmin === true && req.account.viewAs !== true,
      requestId: req.params.id,
      siteId: body.site_id,
      role: body.role,
      ip: req.ip,
    });
    return sendReview(res, result);
  } catch (err) {
    return res.status(500).json(publicServerError(err));
  }
});

reviewRouter.post('/:id/decline', ownerOrAdmin, async (req, res) => {
  try {
    const result = await declineAccessRequest({
      accountId: req.account.id,
      actorUserId: req.account.userId,
      superadmin: req.account.superadmin === true && req.account.viewAs !== true,
      requestId: req.params.id,
      ip: req.ip,
    });
    return sendReview(res, result);
  } catch (err) {
    return res.status(500).json(publicServerError(err));
  }
});

module.exports = publicRouter;
module.exports.adminRouter = adminRouter;
module.exports.reviewRouter = reviewRouter;
