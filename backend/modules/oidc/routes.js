const express = require('express');
const router = express.Router();
const controller = require('./controller');
const { requireAuth } = require('../../middleware/auth');
const {
    oidcLimiter,
    authenticatedApiLimiter,
    authFailureLimiter,
} = require('../../middleware/rateLimiter');

router.get('/providers', controller.listProviders);

router.get('/auth/:slug', oidcLimiter, controller.initiateAuth);

router.get('/callback/:slug', oidcLimiter, controller.handleCallback);

router.post(
    '/link/:slug',
    authFailureLimiter,
    requireAuth,
    authenticatedApiLimiter,
    controller.initiateLink
);

router.delete(
    '/unlink/:identityId',
    authFailureLimiter,
    requireAuth,
    controller.unlinkIdentity
);

router.get(
    '/identities',
    authFailureLimiter,
    requireAuth,
    controller.getUserIdentities
);

module.exports = router;
