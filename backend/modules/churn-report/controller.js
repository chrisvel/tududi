'use strict';

const crypto = require('crypto');
const { getConfig } = require('../../config/config');
const service = require('./service');

const digest = (value) => crypto.createHash('sha256').update(value).digest();

const churnReportController = {
    // The token opens this one report and nothing else. Without one
    // configured the route does not exist.
    requireToken(req, res, next) {
        const expected = getConfig().churnReport.token;
        if (!expected) return res.status(404).json({ error: 'Not found' });
        const match = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
        const given = match ? match[1] : '';
        if (!crypto.timingSafeEqual(digest(given), digest(expected))) {
            res.set('WWW-Authenticate', 'Bearer');
            return res.status(401).json({ error: 'Unauthorized' });
        }
        return next();
    },

    async report(req, res, next) {
        try {
            res.set('Cache-Control', 'no-store');
            res.json(await service.report());
        } catch (error) {
            next(error);
        }
    },
};

module.exports = churnReportController;
