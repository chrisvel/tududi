'use strict';

const express = require('express');
const router = express.Router();
const controller = require('./controller');

// Mounted before requireAuth: it has its own token, not a user's.
router.get('/churn-report', controller.requireToken, controller.report);

module.exports = router;
