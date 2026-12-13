'use strict';

const service = require('./service');
const settings = require('./settings');

// Only a signed-in browser may answer the consent page: an API key or an
// OAuth token must not be able to hand out another connection.
function requireBrowserSession(req, res) {
    if (
        !req.session ||
        !req.currentUser ||
        req.session.userId !== req.currentUser.id
    ) {
        res.status(403).json({ error: 'Sign in to answer this request' });
        return false;
    }
    return true;
}

const notFound = (res) =>
    res.status(404).json({
        error: 'This link has expired or was already used. Start again from the app you are connecting.',
    });

async function getRequest(req, res, next) {
    try {
        if (!requireBrowserSession(req, res)) return;
        const request = await service.getConsentRequest(req.params.requestId);
        if (!request) return notFound(res);
        res.json(request);
    } catch (err) {
        next(err);
    }
}

async function approve(req, res, next) {
    try {
        if (!requireBrowserSession(req, res)) return;
        const redirectUrl = await service.approveRequest(
            req.params.requestId,
            req.currentUser.id
        );
        if (!redirectUrl) return notFound(res);
        res.json({ redirect_url: redirectUrl });
    } catch (err) {
        next(err);
    }
}

async function deny(req, res, next) {
    try {
        if (!requireBrowserSession(req, res)) return;
        const redirectUrl = await service.denyRequest(req.params.requestId);
        if (!redirectUrl) return notFound(res);
        res.json({ redirect_url: redirectUrl });
    } catch (err) {
        next(err);
    }
}

async function listConnections(req, res, next) {
    try {
        const enabled = settings.isEnabled();
        res.json({
            enabled,
            server_url: enabled ? settings.mcpResourceUrl() : null,
            connections: await service.listConnections(req.currentUser.id),
        });
    } catch (err) {
        next(err);
    }
}

async function revokeConnection(req, res, next) {
    try {
        const removed = await service.revokeConnection(
            req.currentUser.id,
            req.params.uid
        );
        if (!removed) {
            return res.status(404).json({ error: 'Connection not found' });
        }
        res.status(204).end();
    } catch (err) {
        next(err);
    }
}

module.exports = {
    getRequest,
    approve,
    deny,
    listConnections,
    revokeConnection,
};
