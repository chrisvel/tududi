'use strict';

const express = require('express');
const { handleProtectedResource } = require('./protectedResource');
const { createOAuthServerRouter } = require('./server');

const router = express.Router();

// tududi's own OAuth server for MCP clients; falls through when it is off.
router.use(createOAuthServerRouter());

// An outside identity provider as the authorization server (OIDC_ISSUER_URL).
router.get('/.well-known/oauth-protected-resource', handleProtectedResource);

// Every request passes through here, so only OAuth paths enter the router:
// each extra router layer counts toward Express's synchronous-step limit,
// past which it defers with setImmediate (and under fake timers, never
// comes back).
const isOAuthPath = (path) =>
    path.startsWith('/oauth/') || path.startsWith('/.well-known/oauth-');

module.exports = (req, res, next) =>
    isOAuthPath(req.path) ? router(req, res, next) : next();
