'use strict';

const crypto = require('crypto');
const { Op } = require('sequelize');
const {
    InvalidGrantError,
    InvalidTargetError,
    InvalidTokenError,
    InvalidClientMetadataError,
} = require('@modelcontextprotocol/sdk/server/auth/errors.js');
const {
    OAuthClient,
    OAuthAuthorizationCode,
    OAuthGrant,
    User,
    sequelize,
} = require('../../models');
const secretCipher = require('../../shared/crypto/secretCipher');
const settings = require('./settings');

const ACCESS_PREFIX = 'tto_';
const REFRESH_PREFIX = 'ttr_';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

const randomToken = (prefix = '') =>
    `${prefix}${crypto.randomBytes(32).toString('hex')}`;

// Tokens, codes and request ids are 256-bit random values, so a plain
// SHA-256 is enough to keep them out of the database in usable form.
const hashToken = (value) =>
    crypto.createHash('sha256').update(String(value)).digest('hex');

const secondsFromNow = (seconds) => new Date(Date.now() + seconds * 1000);

const isAccessToken = (value) =>
    typeof value === 'string' && value.startsWith(ACCESS_PREFIX);

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

// A redirect must be https, http on this machine (desktop apps), or an app's
// own scheme (cursor://, vscode://). Plain http elsewhere would hand the code
// to anyone on the network path.
function isAllowedRedirectUri(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    if (url.hash) return false;
    if (url.protocol === 'https:') return true;
    if (url.protocol === 'http:') return LOOPBACK_HOSTS.has(url.hostname);
    return /^[a-z][a-z0-9+.-]*:$/i.test(url.protocol);
}

function serializeClient(row) {
    if (!row) return undefined;
    const metadata = row.metadata || {};
    let clientSecret;
    if (row.client_secret) {
        try {
            clientSecret = secretCipher.decrypt(row.client_secret);
        } catch (err) {
            // The key changed: the client can no longer authenticate and has
            // to register again.
            console.error('[OAuth] Could not decrypt a client secret');
            return undefined;
        }
    }
    return {
        ...metadata,
        client_id: row.client_id,
        client_id_issued_at: row.client_id_issued_at,
        ...(clientSecret
            ? {
                  client_secret: clientSecret,
                  client_secret_expires_at: row.client_secret_expires_at || 0,
              }
            : {}),
    };
}

async function removeStaleRows() {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await OAuthAuthorizationCode.destroy({
        where: { expires_at: { [Op.lt]: dayAgo } },
    });
    await OAuthGrant.destroy({
        where: { refresh_expires_at: { [Op.lt]: new Date() } },
    });
    // Clients nobody connected within a week of registering.
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    await OAuthClient.destroy({
        where: {
            created_at: { [Op.lt]: weekAgo },
            client_id: {
                [Op.notIn]: sequelize.literal(
                    '(SELECT DISTINCT client_id FROM oauth_grants)'
                ),
            },
        },
    });
}

const clientsStore = {
    async getClient(clientId) {
        if (typeof clientId !== 'string' || clientId.length > 64) {
            return undefined;
        }
        const row = await OAuthClient.findOne({
            where: { client_id: clientId },
        });
        return serializeClient(row);
    },

    async registerClient(client) {
        const redirectUris = client.redirect_uris || [];
        if (
            redirectUris.length === 0 ||
            redirectUris.length > 10 ||
            !redirectUris.every(isAllowedRedirectUri)
        ) {
            throw new InvalidClientMetadataError(
                'redirect_uris must be https, http on localhost, or an app scheme'
            );
        }

        removeStaleRows().catch((err) =>
            console.error('[OAuth] Cleanup failed:', err.message)
        );

        const {
            client_id: clientId,
            client_secret: clientSecret,
            client_secret_expires_at: secretExpiresAt,
            client_id_issued_at: issuedAt,
            ...metadata
        } = client;

        if (typeof metadata.client_name === 'string') {
            metadata.client_name = metadata.client_name.slice(0, 100);
        }

        await OAuthClient.create({
            client_id: clientId,
            client_secret: clientSecret
                ? secretCipher.encrypt(clientSecret)
                : null,
            client_secret_expires_at: clientSecret
                ? secretExpiresAt || 0
                : null,
            client_id_issued_at: issuedAt,
            metadata,
        });

        return client;
    },
};

// ---------------------------------------------------------------------------
// Authorization page
// ---------------------------------------------------------------------------

// Called by the SDK's /oauth/authorize handler once the client and redirect
// address check out. Saves the request and sends the browser to the consent
// page in the web app, which signs the user in first if needed.
async function authorize(client, params, res) {
    if (!settings.isOwnResource(params.resource?.href)) {
        throw new InvalidTargetError('Unknown resource');
    }
    const requestId = randomToken();
    await OAuthAuthorizationCode.create({
        request_id: hashToken(requestId),
        client_id: client.client_id,
        redirect_uri: params.redirectUri,
        code_challenge: params.codeChallenge,
        state: params.state ?? null,
        // One capability exists (MCP), so every connection gets exactly it,
        // whatever the client asked for.
        scopes: [settings.SCOPE],
        resource: params.resource?.href || null,
        expires_at: secondsFromNow(settings.AUTHORIZATION_REQUEST_TTL_SECONDS),
    });
    res.redirect(302, settings.consentPageUrl(requestId));
}

async function findPendingRequest(requestId) {
    if (typeof requestId !== 'string' || requestId.length > 128) return null;
    return OAuthAuthorizationCode.findOne({
        where: {
            request_id: hashToken(requestId),
            user_id: null,
            code_hash: null,
            expires_at: { [Op.gt]: new Date() },
        },
    });
}

function redirectWith(redirectUri, params) {
    const url = new URL(redirectUri);
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) {
            url.searchParams.set(key, value);
        }
    }
    return url.href;
}

function describeClient(client, redirectUri) {
    let redirectHost = null;
    try {
        const url = new URL(redirectUri);
        redirectHost = url.host || `${url.protocol}//`;
    } catch {
        redirectHost = null;
    }
    return {
        client_name: client?.client_name || null,
        client_uri: client?.client_uri || null,
        redirect_host: redirectHost,
    };
}

// What the consent page shows. Null when the link is unknown, expired or
// already answered.
async function getConsentRequest(requestId) {
    const row = await findPendingRequest(requestId);
    if (!row) return null;
    const client = await clientsStore.getClient(row.client_id);
    if (!client) return null;
    return {
        ...describeClient(client, row.redirect_uri),
        scopes: row.scopes || [],
        expires_at: row.expires_at,
    };
}

// The user allowed it: issue a one-time code and return where the browser
// goes next. Null when the request is gone.
async function approveRequest(requestId, userId) {
    const row = await findPendingRequest(requestId);
    if (!row) return null;
    const code = randomToken();
    const [updated] = await OAuthAuthorizationCode.update(
        {
            user_id: userId,
            code_hash: hashToken(code),
            expires_at: secondsFromNow(settings.AUTHORIZATION_CODE_TTL_SECONDS),
        },
        { where: { id: row.id, user_id: null, code_hash: null } }
    );
    if (updated !== 1) return null;
    return redirectWith(row.redirect_uri, {
        code,
        state: row.state,
        iss: settings.issuerUrl(),
    });
}

async function denyRequest(requestId) {
    const row = await findPendingRequest(requestId);
    if (!row) return null;
    await row.destroy();
    return redirectWith(row.redirect_uri, {
        error: 'access_denied',
        error_description: 'The user did not allow access',
        state: row.state,
        iss: settings.issuerUrl(),
    });
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

function newTokenPair() {
    const accessToken = randomToken(ACCESS_PREFIX);
    const refreshToken = randomToken(REFRESH_PREFIX);
    return {
        accessToken,
        refreshToken,
        fields: {
            access_token_hash: hashToken(accessToken),
            access_expires_at: secondsFromNow(
                settings.ACCESS_TOKEN_TTL_SECONDS
            ),
            refresh_token_hash: hashToken(refreshToken),
            refresh_expires_at: secondsFromNow(
                settings.REFRESH_TOKEN_TTL_SECONDS
            ),
        },
    };
}

function tokenResponse({ accessToken, refreshToken }, scopes) {
    return {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: settings.ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: refreshToken,
        scope: (scopes || []).join(' ') || undefined,
    };
}

async function findIssuedCode(client, code) {
    if (typeof code !== 'string' || code.length > 128) return null;
    const row = await OAuthAuthorizationCode.findOne({
        where: { code_hash: hashToken(code) },
    });
    if (!row || row.client_id !== client.client_id) return null;
    return row;
}

// A code used twice means someone else may hold it: take down the connection
// the first use made (RFC 6749 section 4.1.2).
async function refuseReplayedCode(row) {
    if (row.grant_id) {
        await OAuthGrant.destroy({ where: { id: row.grant_id } });
    }
    throw new InvalidGrantError('Authorization code already used');
}

// The SDK checks PKCE with this before it calls exchangeAuthorizationCode.
async function challengeForAuthorizationCode(client, code) {
    const row = await findIssuedCode(client, code);
    if (!row) throw new InvalidGrantError('Invalid authorization code');
    if (row.used_at) await refuseReplayedCode(row);
    if (row.expires_at <= new Date()) {
        throw new InvalidGrantError('Authorization code expired');
    }
    return row.code_challenge;
}

async function exchangeAuthorizationCode(
    client,
    code,
    _codeVerifier,
    redirectUri,
    resource
) {
    const row = await findIssuedCode(client, code);
    if (!row) throw new InvalidGrantError('Invalid authorization code');

    if (row.used_at) await refuseReplayedCode(row);
    if (row.expires_at <= new Date()) {
        throw new InvalidGrantError('Authorization code expired');
    }
    if (redirectUri !== undefined && redirectUri !== row.redirect_uri) {
        throw new InvalidGrantError('redirect_uri does not match');
    }
    if (
        resource &&
        (!settings.isOwnResource(resource.href) ||
            (row.resource && row.resource !== resource.href))
    ) {
        throw new InvalidTargetError('Unknown resource');
    }

    return sequelize.transaction(async (transaction) => {
        const [claimed] = await OAuthAuthorizationCode.update(
            { used_at: new Date() },
            { where: { id: row.id, used_at: null }, transaction }
        );
        if (claimed !== 1) {
            throw new InvalidGrantError('Authorization code already used');
        }
        const pair = newTokenPair();
        const grant = await OAuthGrant.create(
            {
                user_id: row.user_id,
                client_id: client.client_id,
                scopes: row.scopes || [],
                resource: row.resource,
                ...pair.fields,
            },
            { transaction }
        );
        await OAuthAuthorizationCode.update(
            { grant_id: grant.id },
            { where: { id: row.id }, transaction }
        );
        return tokenResponse(pair, grant.scopes);
    });
}

async function exchangeRefreshToken(client, refreshToken, scopes, resource) {
    if (typeof refreshToken !== 'string' || refreshToken.length > 128) {
        throw new InvalidGrantError('Invalid refresh token');
    }
    const grant = await OAuthGrant.findOne({
        where: { refresh_token_hash: hashToken(refreshToken) },
    });
    if (
        !grant ||
        grant.client_id !== client.client_id ||
        grant.refresh_expires_at <= new Date()
    ) {
        throw new InvalidGrantError('Invalid refresh token');
    }
    if (resource && !settings.isOwnResource(resource.href)) {
        throw new InvalidTargetError('Unknown resource');
    }
    // A refresh can narrow the scopes it was granted, never widen them.
    const granted = grant.scopes || [];
    const nextScopes =
        scopes && scopes.length > 0
            ? scopes.filter((s) => granted.includes(s))
            : granted;

    const pair = newTokenPair();
    const [updated] = await OAuthGrant.update(
        { ...pair.fields, scopes: nextScopes },
        {
            where: {
                id: grant.id,
                refresh_token_hash: grant.refresh_token_hash,
            },
        }
    );
    if (updated !== 1) throw new InvalidGrantError('Invalid refresh token');
    return tokenResponse(pair, nextScopes);
}

async function findGrantForAccessToken(token) {
    if (!isAccessToken(token) || token.length > 128) return null;
    const grant = await OAuthGrant.findOne({
        where: { access_token_hash: hashToken(token) },
    });
    if (!grant || grant.access_expires_at <= new Date()) return null;
    return grant;
}

async function verifyAccessToken(token) {
    const grant = await findGrantForAccessToken(token);
    if (!grant) throw new InvalidTokenError('Invalid or expired access token');
    return {
        token,
        clientId: grant.client_id,
        scopes: grant.scopes || [],
        expiresAt: Math.floor(grant.access_expires_at.getTime() / 1000),
        extra: { userId: grant.user_id, grantId: grant.id },
    };
}

// For requireAuth: the user behind an access token, or null.
async function authenticateAccessToken(token) {
    const grant = await findGrantForAccessToken(token);
    if (!grant) return null;
    const user = await User.findByPk(grant.user_id);
    if (!user) return null;

    const throttle = new Date(Date.now() - LAST_USED_THROTTLE_MS);
    if (!grant.last_used_at || grant.last_used_at < throttle) {
        grant.update({ last_used_at: new Date() }).catch((err) => {
            console.error('[OAuth] Failed to update last_used_at:', err);
        });
    }
    return { user, grant };
}

async function revokeToken(client, request) {
    const token = request?.token;
    if (typeof token !== 'string' || token.length > 128) return;
    const hash = hashToken(token);
    await OAuthGrant.destroy({
        where: {
            client_id: client.client_id,
            [Op.or]: [
                { access_token_hash: hash },
                { refresh_token_hash: hash },
            ],
        },
    });
}

// ---------------------------------------------------------------------------
// Connected apps
// ---------------------------------------------------------------------------

async function listConnections(userId) {
    const grants = await OAuthGrant.findAll({
        where: {
            user_id: userId,
            refresh_expires_at: { [Op.gt]: new Date() },
        },
        order: [['created_at', 'DESC']],
    });
    const clientIds = [...new Set(grants.map((g) => g.client_id))];
    const clients = clientIds.length
        ? await OAuthClient.findAll({ where: { client_id: clientIds } })
        : [];
    const byId = new Map(clients.map((c) => [c.client_id, c.metadata || {}]));
    return grants.map((grant) => {
        const metadata = byId.get(grant.client_id) || {};
        const redirect = (metadata.redirect_uris || [])[0];
        return {
            uid: grant.uid,
            ...describeClient(metadata, redirect),
            created_at: grant.created_at,
            last_used_at: grant.last_used_at,
        };
    });
}

async function revokeConnection(userId, uid) {
    const removed = await OAuthGrant.destroy({
        where: { user_id: userId, uid: String(uid) },
    });
    return removed > 0;
}

const provider = {
    get clientsStore() {
        return clientsStore;
    },
    authorize,
    challengeForAuthorizationCode,
    exchangeAuthorizationCode,
    exchangeRefreshToken,
    verifyAccessToken,
    revokeToken,
};

module.exports = {
    ACCESS_PREFIX,
    provider,
    clientsStore,
    isAccessToken,
    isAllowedRedirectUri,
    getConsentRequest,
    approveRequest,
    denyRequest,
    authenticateAccessToken,
    listConnections,
    revokeConnection,
};
