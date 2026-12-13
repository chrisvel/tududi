'use strict';

const express = require('express');
const controller = require('./controller');

// Signed-in routes behind requireAuth, mounted at /api/oauth: the consent
// page and Connected apps.
const router = express.Router();

router.get('/requests/:requestId', controller.getRequest);
router.post('/requests/:requestId/approve', controller.approve);
router.post('/requests/:requestId/deny', controller.deny);
router.get('/connections', controller.listConnections);
router.delete('/connections/:uid', controller.revokeConnection);

module.exports = router;
