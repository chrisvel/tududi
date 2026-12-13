'use strict';

const express = require('express');
const {
    authorizationHandler,
} = require('@modelcontextprotocol/sdk/server/auth/handlers/authorize.js');
const {
    tokenHandler,
} = require('@modelcontextprotocol/sdk/server/auth/handlers/token.js');
const {
    clientRegistrationHandler,
} = require('@modelcontextprotocol/sdk/server/auth/handlers/register.js');
const {
    revocationHandler,
} = require('@modelcontextprotocol/sdk/server/auth/handlers/revoke.js');
const settings = require('./settings');
const { provider } = require('./service');

// The OAuth endpoints MCP clients use, built from the MCP SDK's handlers.
// The SDK's own mcpAuthRouter puts them at /register, /authorize and /token,
// and /register is the web app's sign-up page, so they live under /oauth/
// and the metadata below says so. Registered client secrets don't expire:
// a connector registers once and stays connected.

const OAUTH_BASE = '/oauth';
const ENDPOINTS = {
    authorization: '/oauth/authorize',
    token: '/oauth/token',
    registration: '/oauth/register',
    revocation: '/oauth/revoke',
};

const SERVICE_DOCUMENTATION =
    'https://github.com/chrisvel/tududi/blob/main/docs/14-mcp-integration.md';

function authorizationServerMetadata() {
    const issuer = settings.issuerUrl();
    return {
        issuer,
        service_documentation: SERVICE_DOCUMENTATION,
        authorization_endpoint: `${issuer}${ENDPOINTS.authorization}`,
        token_endpoint: `${issuer}${ENDPOINTS.token}`,
        registration_endpoint: `${issuer}${ENDPOINTS.registration}`,
        revocation_endpoint: `${issuer}${ENDPOINTS.revocation}`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
        revocation_endpoint_auth_methods_supported: [
            'client_secret_post',
            'none',
        ],
        scopes_supported: [settings.SCOPE],
        authorization_response_iss_parameter_supported: true,
    };
}

function protectedResourceMetadata(mcpPath) {
    return {
        resource: settings.mcpResourceUrl(mcpPath),
        authorization_servers: [settings.issuerUrl()],
        scopes_supported: [settings.SCOPE],
        bearer_methods_supported: ['header'],
        resource_name: 'tududi',
        resource_documentation: SERVICE_DOCUMENTATION,
    };
}

function sendMetadata(res, body) {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'public, max-age=3600');
    res.json(body);
}

// Off (TUDUDI_MCP_OAUTH=false, http public URL, outside identity provider):
// every route falls through, so /.well-known/oauth-protected-resource keeps
// its old behaviour and /oauth/* is a 404.
const onlyWhenEnabled = (req, res, next) =>
    settings.isEnabled() ? next() : next('router');

// The SDK rate-limits each endpoint per address; the test suite runs many
// flows from one address.
const sdkRateLimit = () =>
    process.env.NODE_ENV === 'test' ? false : undefined;

// Mounted at /oauth.
const relative = (endpoint) => endpoint.slice(OAUTH_BASE.length);

function createEndpointsRouter() {
    const rateLimit = sdkRateLimit();
    const router = express.Router();
    router.use(onlyWhenEnabled);

    router.use(
        relative(ENDPOINTS.authorization),
        authorizationHandler({ provider, rateLimit })
    );
    router.use(
        relative(ENDPOINTS.token),
        tokenHandler({ provider, rateLimit })
    );
    router.use(
        relative(ENDPOINTS.registration),
        clientRegistrationHandler({
            clientsStore: provider.clientsStore,
            clientSecretExpirySeconds: 0,
            rateLimit,
        })
    );
    router.use(
        relative(ENDPOINTS.revocation),
        revocationHandler({ provider, rateLimit })
    );

    return router;
}

// Mounted at /.well-known.
function createMetadataRouter() {
    const router = express.Router();
    router.use(onlyWhenEnabled);

    router.get('/oauth-authorization-server', (req, res) =>
        sendMetadata(res, authorizationServerMetadata())
    );

    // RFC 9728: the path-specific document for each MCP address, and the
    // root document, which some clients ask for first.
    settings.MCP_PATHS.forEach((mcpPath) => {
        router.get(`/oauth-protected-resource${mcpPath}`, (req, res) =>
            sendMetadata(res, protectedResourceMetadata(mcpPath))
        );
    });
    router.get('/oauth-protected-resource', (req, res) =>
        sendMetadata(res, protectedResourceMetadata())
    );

    return router;
}

module.exports = {
    createEndpointsRouter,
    createMetadataRouter,
    authorizationServerMetadata,
    protectedResourceMetadata,
};
