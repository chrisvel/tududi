const { User, OIDCIdentity } = require('../models');
const { findValidTokenByValue } = require('../modules/users/apiTokenService');
const { validateAccessToken } = require('../modules/oidc/service');
const providerConfig = require('../modules/oidc/providerConfig');
const oauthSettings = require('../modules/oauth/settings');
const oauthService = require('../modules/oauth/service');

// How often a user's last_seen_at is written: once per quarter of an hour
// at most, so a busy session does not write on every request.
const LAST_SEEN_EVERY_MS = 15 * 60 * 1000;

// Records that the user is here. Fire and forget, like an API token's
// last_used_at: the request never waits for it or fails because of it.
const touchLastSeen = (user) => {
    const now = new Date();
    const seen = user.last_seen_at ? new Date(user.last_seen_at) : null;
    if (seen && now - seen < LAST_SEEN_EVERY_MS) return;
    user.last_seen_at = now;
    User.update(
        { last_seen_at: now },
        { where: { id: user.id }, hooks: false }
    ).catch((err) => {
        console.error('Failed to update user last_seen_at:', err);
    });
};

const normalizeIssuer = (issuer) => String(issuer || '').replace(/\/+$/, '');

const getBearerToken = (req) => {
    const authHeader = req.headers?.authorization || '';
    const [scheme, token] = authHeader.split(' ');
    if (scheme && token && scheme.toLowerCase() === 'bearer') {
        return token.trim();
    }
    return null;
};

// The full path a request came in on; requireAuth is mounted on /api and
// /api/v1, so req.path alone drops that prefix.
const requestPath = (req) => `${req.baseUrl || ''}${req.path || ''}`;

// Sends a 401 with WWW-Authenticate pointing OAuth clients at the
// authorization server (RFC 9728): tududi's own one, or, when that is off and
// OIDC is enabled, the outside identity provider.
const unauthorized = (res, message, req) => {
    if (oauthSettings.isEnabled()) {
        const path = requestPath(req);
        const metadataUrl = oauthSettings.isMcpPath(path)
            ? oauthSettings.protectedResourceMetadataUrl(path)
            : oauthSettings.protectedResourceMetadataUrl();
        res.set(
            'WWW-Authenticate',
            `Bearer resource_metadata="${metadataUrl}"`
        );
    } else if ((process.env.OIDC_ENABLED || '').toLowerCase() === 'true') {
        const baseUrl = process.env.BASE_URL?.replace(/\/$/, ''); // trim trailing slash
        if (baseUrl) {
            res.set(
                'WWW-Authenticate',
                `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`
            );
        }
    }
    return res.status(401).json({ error: message });
};

const requireAuth = async (req, res, next) => {
    try {
        // Skip authentication for health check, login routes, and current_user
        const skipPaths = ['/api/health', '/api/login', '/api/current_user'];
        if (skipPaths.includes(req.path) || req.originalUrl === '/api/health') {
            return next();
        }

        if (req.session && req.session.userId) {
            const user = await User.findByPk(req.session.userId);
            if (!user) {
                req.session.destroy();
                return res.status(401).json({ error: 'User not found' });
            }
            req.currentUser = user;
            touchLastSeen(user);
            return next();
        }

        const bearerToken = getBearerToken(req);
        if (!bearerToken) {
            return unauthorized(res, 'Authentication required', req);
        }

        if (bearerToken.startsWith('tt_')) {
            // Tududi API key - validate via bcrypt
            const apiToken = await findValidTokenByValue(bearerToken);
            if (!apiToken) {
                return unauthorized(res, 'Invalid or expired API token', req);
            }

            const user = await User.findByPk(apiToken.user_id);
            if (!user) {
                return unauthorized(res, 'User not found', req);
            }

            req.currentUser = user;
            req.authToken = apiToken;
            touchLastSeen(user);

            // Update last_used_at asynchronously (non-blocking) to avoid slowing down the request
            // Only update if it hasn't been updated in the last 5 minutes to reduce database writes
            const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
            if (
                !apiToken.last_used_at ||
                apiToken.last_used_at < fiveMinutesAgo
            ) {
                // Fire and forget - don't await this update
                apiToken.update({ last_used_at: new Date() }).catch((err) => {
                    console.error('Failed to update token last_used_at:', err);
                });
            }

            return next();
        }

        if (oauthService.isAccessToken(bearerToken)) {
            // A token from tududi's own OAuth server: it opens the MCP
            // endpoint and nothing else.
            const result = oauthSettings.isEnabled()
                ? await oauthService.authenticateAccessToken(bearerToken)
                : null;
            if (!result) {
                return unauthorized(
                    res,
                    'Invalid or expired access token',
                    req
                );
            }
            if (!oauthSettings.isMcpPath(requestPath(req))) {
                res.set(
                    'WWW-Authenticate',
                    'Bearer error="insufficient_scope", scope="mcp"'
                );
                return res.status(403).json({
                    error: 'This token only works with the MCP endpoint',
                });
            }
            req.currentUser = result.user;
            req.oauthGrant = result.grant;
            touchLastSeen(result.user);
            return next();
        }

        // OAuth2 JWT - validate via OIDC provider JWKS
        if ((process.env.OIDC_ENABLED || '').toLowerCase() === 'true') {
            let payload;
            try {
                payload = await validateAccessToken(bearerToken);
            } catch (err) {
                console.error('JWT validation failed:', err);
                return unauthorized(
                    res,
                    'Invalid or expired access token',
                    req
                );
            }

            // A subject is only unique within one provider, so the identity is
            // looked up for the provider that issued the token.
            const identityWhere = { subject: payload.sub };
            if (payload.iss) {
                const providers = await providerConfig.getAllProviders();
                const provider = providers.find(
                    (p) =>
                        normalizeIssuer(p.issuer) ===
                        normalizeIssuer(payload.iss)
                );
                if (!provider) {
                    console.warn(
                        `[OIDC] Bearer token issuer ${payload.iss} does not match any configured provider`
                    );
                    return unauthorized(
                        res,
                        'No account found for this identity. Please log in via OIDC first.',
                        req
                    );
                }
                identityWhere.provider_slug = provider.slug;
            }

            const identity = await OIDCIdentity.findOne({
                where: identityWhere,
                include: [{ model: User, as: 'User' }],
            });

            if (!identity?.User) {
                return unauthorized(
                    res,
                    'No account found for this identity. Please log in via OIDC first.',
                    req
                );
            }

            req.currentUser = identity.User;
            touchLastSeen(identity.User);
            return next();
        }

        return unauthorized(res, 'Invalid or expired API token', req);
    } catch (error) {
        console.error('Authentication error:', error);
        res.status(500).json({ error: 'Authentication error' });
    }
};

module.exports = {
    requireAuth,
    LAST_SEEN_EVERY_MS,
};
