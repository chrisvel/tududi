'use strict';

const { getConfig } = require('../../config/config');
const secretCipher = require('../../shared/crypto/secretCipher');

// tududi's own OAuth server, which lets MCP clients that sign in with OAuth
// (claude.ai connectors, ChatGPT, the Claude mobile apps) reach /api/mcp
// without an API key.
//
// It is on unless:
//   - TUDUDI_MCP_OAUTH=false switches it off;
//   - the public URL is plain http on a non-loopback host: OAuth clients
//     refuse an authorization server that isn't https;
//   - there is no key to encrypt client secrets with (TUDUDI_ENCRYPTION_KEY
//     or TUDUDI_SESSION_SECRET, see secretCipher.js).
//
// With it off, an instance with OIDC_ENABLED and OIDC_ISSUER_URL points MCP
// clients at that identity provider instead (protectedResource.js), as
// before. Bearer tokens from that provider are accepted either way.

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// Paths the MCP endpoint answers on, relative to the public URL.
const MCP_PATHS = ['/api/mcp', `/api/${process.env.API_VERSION || 'v1'}/mcp`];

const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;
const AUTHORIZATION_REQUEST_TTL_SECONDS = 10 * 60;
const AUTHORIZATION_CODE_TTL_SECONDS = 5 * 60;

const SCOPE = 'mcp';

function parseUrl(value) {
    try {
        return new URL(value);
    } catch {
        return null;
    }
}

// Read on each call, not from the config snapshot, so a changed environment
// (and the test suite) is seen.
const publicApiUrl = () =>
    process.env.BACKEND_URL || process.env.BASE_URL || getConfig().backendUrl;

const publicAppUrl = () =>
    process.env.FRONTEND_URL || process.env.BASE_URL || getConfig().frontendUrl;

// The issuer: the public origin the API answers on.
function issuerUrl() {
    const url = parseUrl(publicApiUrl());
    return url ? url.origin : null;
}

function isEnabled() {
    if ((process.env.TUDUDI_MCP_OAUTH || '').toLowerCase() === 'false') {
        return false;
    }
    if (!secretCipher.hasKeyMaterial()) return false;
    const url = parseUrl(publicApiUrl());
    if (!url) return false;
    return url.protocol === 'https:' || LOOPBACK_HOSTS.has(url.hostname);
}

// The consent page lives in the web app, which is on another port in
// development (webpack on :8080).
function consentPageUrl(requestId) {
    const base = String(publicAppUrl() || '').replace(/\/+$/, '');
    return `${base}/oauth/consent?request=${encodeURIComponent(requestId)}`;
}

function mcpResourceUrl(mcpPath = MCP_PATHS[0]) {
    return `${issuerUrl()}${mcpPath}`;
}

function protectedResourceMetadataUrl(mcpPath = MCP_PATHS[0]) {
    return `${issuerUrl()}/.well-known/oauth-protected-resource${mcpPath}`;
}

function isMcpPath(path) {
    const trimmed = String(path || '').replace(/\/+$/, '');
    return MCP_PATHS.includes(trimmed);
}

// A client names the server it wants a token for (RFC 8707). Any address on
// this instance is accepted; the token works on the MCP endpoint either way.
function isOwnResource(resource) {
    if (!resource) return true;
    const url = parseUrl(resource);
    return !!url && url.origin === issuerUrl();
}

module.exports = {
    MCP_PATHS,
    SCOPE,
    ACCESS_TOKEN_TTL_SECONDS,
    REFRESH_TOKEN_TTL_SECONDS,
    AUTHORIZATION_REQUEST_TTL_SECONDS,
    AUTHORIZATION_CODE_TTL_SECONDS,
    isEnabled,
    issuerUrl,
    consentPageUrl,
    mcpResourceUrl,
    protectedResourceMetadataUrl,
    isMcpPath,
    isOwnResource,
};
