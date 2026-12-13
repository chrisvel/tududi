'use strict';

// Client secrets are encrypted; secretCipher derives its key from this.
process.env.TUDUDI_SESSION_SECRET =
    process.env.TUDUDI_SESSION_SECRET || 'mcp-oauth-test-session-secret';

const crypto = require('crypto');
const request = require('supertest');
const app = require('../../app');
const { OAuthGrant } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const { createApiToken } = require('../../modules/users/apiTokenService');

const ORIGIN = 'https://app.example.com';
const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';

// jest.replaceProperty restores automatically between tests (restoreMocks).
const withEnv = (vars) =>
    jest.replaceProperty(process, 'env', { ...process.env, ...vars });

const base64url = (buffer) =>
    buffer
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

const newPkce = () => {
    const verifier = base64url(crypto.randomBytes(32));
    const challenge = base64url(
        crypto.createHash('sha256').update(verifier).digest()
    );
    return { verifier, challenge };
};

const mcpCall = (token) =>
    request(app)
        .post('/api/mcp')
        .set('Authorization', `Bearer ${token}`)
        .set('Content-Type', 'application/json')
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', method: 'tools/list', id: 1 });

async function registerClient(overrides = {}) {
    const res = await request(app)
        .post('/oauth/register')
        .send({
            redirect_uris: [REDIRECT_URI],
            client_name: 'Claude',
            token_endpoint_auth_method: 'client_secret_post',
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            ...overrides,
        });
    return res;
}

// Runs /oauth/authorize and returns the consent request id from the
// redirect to the web app.
async function startAuthorization(client, pkce, extra = {}) {
    const res = await request(app)
        .get('/oauth/authorize')
        .query({
            response_type: 'code',
            client_id: client.client_id,
            redirect_uri: REDIRECT_URI,
            code_challenge: pkce.challenge,
            code_challenge_method: 'S256',
            state: 'state-123',
            resource: `${ORIGIN}/api/mcp`,
            ...extra,
        });
    expect(res.status).toBe(302);
    const location = new URL(res.headers.location);
    expect(`${location.origin}${location.pathname}`).toBe(
        `${ORIGIN}/oauth/consent`
    );
    return location.searchParams.get('request');
}

function exchangeCode(client, code, verifier, extra = {}) {
    return request(app)
        .post('/oauth/token')
        .type('form')
        .send({
            grant_type: 'authorization_code',
            code,
            code_verifier: verifier,
            redirect_uri: REDIRECT_URI,
            client_id: client.client_id,
            client_secret: client.client_secret,
            ...extra,
        });
}

describe('MCP OAuth server', () => {
    let user;
    let agent;

    beforeEach(async () => {
        withEnv({
            BASE_URL: ORIGIN,
            BACKEND_URL: ORIGIN,
            FRONTEND_URL: ORIGIN,
            OIDC_ENABLED: undefined,
            OIDC_ISSUER_URL: undefined,
            TUDUDI_MCP_OAUTH: undefined,
        });
        user = await createTestUser({
            email: `oauth_${Date.now()}_${Math.random()}@example.com`,
        });
        agent = request.agent(app);
        await agent
            .post('/api/login')
            .send({ email: user.email, password: 'password123' });
    });

    // Signs the user in to the consent page, allows it and returns the code.
    async function authorizeAndApprove(client, pkce) {
        const requestId = await startAuthorization(client, pkce);
        const res = await agent.post(
            `/api/oauth/requests/${requestId}/approve`
        );
        expect(res.status).toBe(200);
        const redirect = new URL(res.body.redirect_url);
        expect(`${redirect.origin}${redirect.pathname}`).toBe(REDIRECT_URI);
        expect(redirect.searchParams.get('state')).toBe('state-123');
        expect(redirect.searchParams.get('iss')).toBe(ORIGIN);
        return redirect.searchParams.get('code');
    }

    async function connect() {
        const client = (await registerClient()).body;
        const pkce = newPkce();
        const code = await authorizeAndApprove(client, pkce);
        const tokens = await exchangeCode(client, code, pkce.verifier);
        expect(tokens.status).toBe(200);
        return { client, pkce, code, tokens: tokens.body };
    }

    describe('discovery', () => {
        it('serves protected resource metadata for the MCP endpoint', async () => {
            const res = await request(app).get(
                '/.well-known/oauth-protected-resource/api/mcp'
            );
            expect(res.status).toBe(200);
            expect(res.body.resource).toBe(`${ORIGIN}/api/mcp`);
            expect(res.body.authorization_servers).toEqual([ORIGIN]);
            expect(res.body.scopes_supported).toEqual(['mcp']);
        });

        it('serves the root protected resource document too', async () => {
            const res = await request(app).get(
                '/.well-known/oauth-protected-resource'
            );
            expect(res.status).toBe(200);
            expect(res.body.authorization_servers).toEqual([ORIGIN]);
        });

        it('serves authorization server metadata with /oauth endpoints', async () => {
            const res = await request(app).get(
                '/.well-known/oauth-authorization-server'
            );
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({
                issuer: ORIGIN,
                authorization_endpoint: `${ORIGIN}/oauth/authorize`,
                token_endpoint: `${ORIGIN}/oauth/token`,
                registration_endpoint: `${ORIGIN}/oauth/register`,
                revocation_endpoint: `${ORIGIN}/oauth/revoke`,
                code_challenge_methods_supported: ['S256'],
            });
        });

        it('points a 401 on /api/mcp at the path-specific metadata', async () => {
            const res = await request(app)
                .post('/api/mcp')
                .send({ jsonrpc: '2.0', method: 'tools/list', id: 1 });
            expect(res.status).toBe(401);
            expect(res.headers['www-authenticate']).toBe(
                `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/api/mcp"`
            );
        });

        it('is off on a plain http public address', async () => {
            withEnv({
                BASE_URL: 'http://tududi.lan',
                BACKEND_URL: 'http://tududi.lan',
            });
            // Falls through to the web app instead.
            const res = await request(app).get(
                '/.well-known/oauth-authorization-server'
            );
            expect(res.body.issuer).toBeUndefined();
            const register = await registerClient();
            expect(register.status).toBe(404);
        });

        it('is off when TUDUDI_MCP_OAUTH=false', async () => {
            withEnv({ TUDUDI_MCP_OAUTH: 'false' });
            const res = await request(app).get(
                '/.well-known/oauth-authorization-server'
            );
            expect(res.body.issuer).toBeUndefined();
            const register = await registerClient();
            expect(register.status).toBe(404);
        });

        it('takes over discovery from an outside identity provider', async () => {
            withEnv({
                OIDC_ENABLED: 'true',
                OIDC_ISSUER_URL: 'https://id.example.com',
            });
            const res = await request(app).get(
                '/.well-known/oauth-protected-resource'
            );
            expect(res.status).toBe(200);
            expect(res.body.authorization_servers).toEqual([ORIGIN]);
        });

        it('hands discovery back to the outside provider when off', async () => {
            withEnv({
                OIDC_ENABLED: 'true',
                OIDC_ISSUER_URL: 'https://id.example.com',
                TUDUDI_MCP_OAUTH: 'false',
            });
            const res = await request(app).get(
                '/.well-known/oauth-protected-resource'
            );
            expect(res.status).toBe(200);
            expect(res.body.authorization_servers).toEqual([
                'https://id.example.com',
            ]);
        });
    });

    describe('client registration', () => {
        it('registers a client and stores its secret encrypted', async () => {
            const res = await registerClient();
            expect(res.status).toBe(201);
            expect(res.body.client_id).toBeDefined();
            expect(res.body.client_secret).toBeDefined();

            const { OAuthClient } = require('../../models');
            const row = await OAuthClient.findOne({
                where: { client_id: res.body.client_id },
            });
            expect(row.client_secret).not.toBe(res.body.client_secret);
            expect(row.metadata.client_name).toBe('Claude');
        });

        it('accepts loopback http and app schemes', async () => {
            const res = await registerClient({
                redirect_uris: [
                    'http://127.0.0.1:33418/callback',
                    'cursor://anysphere.cursor-mcp/oauth/callback',
                ],
                token_endpoint_auth_method: 'none',
            });
            expect(res.status).toBe(201);
            expect(res.body.client_secret).toBeUndefined();
        });

        it('refuses plain http redirects to other hosts', async () => {
            const res = await registerClient({
                redirect_uris: ['http://evil.example/callback'],
            });
            expect(res.status).toBe(400);
            expect(res.body.error).toBe('invalid_client_metadata');
        });
    });

    describe('authorization', () => {
        it('shows the consent request to the signed-in user', async () => {
            const client = (await registerClient()).body;
            const requestId = await startAuthorization(client, newPkce());

            const res = await agent.get(`/api/oauth/requests/${requestId}`);
            expect(res.status).toBe(200);
            expect(res.body.client_name).toBe('Claude');
            expect(res.body.redirect_host).toBe('claude.ai');
        });

        it('needs a signed-in session to see or answer a request', async () => {
            const client = (await registerClient()).body;
            const requestId = await startAuthorization(client, newPkce());

            const anonymous = await request(app).post(
                `/api/oauth/requests/${requestId}/approve`
            );
            expect(anonymous.status).toBe(401);

            const { rawToken } = await createApiToken({
                userId: user.id,
                name: 'key',
            });
            const withKey = await request(app)
                .post(`/api/oauth/requests/${requestId}/approve`)
                .set('Authorization', `Bearer ${rawToken}`);
            expect(withKey.status).toBe(403);
        });

        it('sends access_denied back when the user declines', async () => {
            const client = (await registerClient()).body;
            const requestId = await startAuthorization(client, newPkce());

            const res = await agent.post(
                `/api/oauth/requests/${requestId}/deny`
            );
            expect(res.status).toBe(200);
            const redirect = new URL(res.body.redirect_url);
            expect(redirect.searchParams.get('error')).toBe('access_denied');
            expect(redirect.searchParams.get('state')).toBe('state-123');

            const again = await agent.post(
                `/api/oauth/requests/${requestId}/approve`
            );
            expect(again.status).toBe(404);
        });

        it('answers a request only once', async () => {
            const client = (await registerClient()).body;
            const requestId = await startAuthorization(client, newPkce());
            await agent.post(`/api/oauth/requests/${requestId}/approve`);

            const again = await agent.post(
                `/api/oauth/requests/${requestId}/approve`
            );
            expect(again.status).toBe(404);
        });

        it('refuses a resource on another server', async () => {
            const client = (await registerClient()).body;
            const res = await request(app).get('/oauth/authorize').query({
                response_type: 'code',
                client_id: client.client_id,
                redirect_uri: REDIRECT_URI,
                code_challenge: newPkce().challenge,
                code_challenge_method: 'S256',
                resource: 'https://other.example.com/mcp',
            });
            expect(res.status).toBe(302);
            const location = new URL(res.headers.location);
            expect(location.searchParams.get('error')).toBe('invalid_target');
        });

        it('refuses an unregistered redirect address', async () => {
            const client = (await registerClient()).body;
            const res = await request(app).get('/oauth/authorize').query({
                response_type: 'code',
                client_id: client.client_id,
                redirect_uri: 'https://evil.example/callback',
                code_challenge: newPkce().challenge,
                code_challenge_method: 'S256',
            });
            expect(res.status).toBe(400);
        });
    });

    describe('tokens', () => {
        it('gives an access token that opens the MCP endpoint', async () => {
            const { tokens } = await connect();
            expect(tokens.access_token).toMatch(/^tto_[0-9a-f]{64}$/);
            expect(tokens.refresh_token).toMatch(/^ttr_[0-9a-f]{64}$/);
            expect(tokens.token_type).toBe('Bearer');
            expect(tokens.expires_in).toBe(3600);

            const res = await mcpCall(tokens.access_token);
            expect(res.status).toBe(200);
        });

        it('does not open the rest of the API', async () => {
            const { tokens } = await connect();
            const res = await request(app)
                .get('/api/tasks')
                .set('Authorization', `Bearer ${tokens.access_token}`);
            expect(res.status).toBe(403);
        });

        it('refuses a wrong PKCE verifier', async () => {
            const client = (await registerClient()).body;
            const pkce = newPkce();
            const code = await authorizeAndApprove(client, pkce);
            const res = await exchangeCode(client, code, newPkce().verifier);
            expect(res.status).toBe(400);
            expect(res.body.error).toBe('invalid_grant');
        });

        it('refuses a wrong client secret', async () => {
            const client = (await registerClient()).body;
            const pkce = newPkce();
            const code = await authorizeAndApprove(client, pkce);
            const res = await exchangeCode(client, code, pkce.verifier, {
                client_secret: 'nope',
            });
            expect(res.status).toBe(400);
            expect(res.body.error).toBe('invalid_client');
        });

        it('refuses a code issued to another client', async () => {
            const client = (await registerClient()).body;
            const other = (await registerClient()).body;
            const pkce = newPkce();
            const code = await authorizeAndApprove(client, pkce);
            const res = await exchangeCode(other, code, pkce.verifier);
            expect(res.status).toBe(400);
            expect(res.body.error).toBe('invalid_grant');
        });

        it('takes the connection down when a code is replayed', async () => {
            const { client, pkce, code, tokens } = await connect();

            const replay = await exchangeCode(client, code, pkce.verifier);
            expect(replay.status).toBe(400);
            expect(replay.body.error).toBe('invalid_grant');

            const res = await mcpCall(tokens.access_token);
            expect(res.status).toBe(401);
        });

        it('rotates both tokens on refresh', async () => {
            const { client, tokens } = await connect();

            const refreshed = await request(app)
                .post('/oauth/token')
                .type('form')
                .send({
                    grant_type: 'refresh_token',
                    refresh_token: tokens.refresh_token,
                    client_id: client.client_id,
                    client_secret: client.client_secret,
                });
            expect(refreshed.status).toBe(200);
            expect(refreshed.body.access_token).not.toBe(tokens.access_token);

            expect((await mcpCall(tokens.access_token)).status).toBe(401);
            expect((await mcpCall(refreshed.body.access_token)).status).toBe(
                200
            );

            const reuse = await request(app)
                .post('/oauth/token')
                .type('form')
                .send({
                    grant_type: 'refresh_token',
                    refresh_token: tokens.refresh_token,
                    client_id: client.client_id,
                    client_secret: client.client_secret,
                });
            expect(reuse.status).toBe(400);
            expect(reuse.body.error).toBe('invalid_grant');
        });

        it('refuses an expired access token', async () => {
            const { tokens } = await connect();
            await OAuthGrant.update(
                { access_expires_at: new Date(Date.now() - 1000) },
                { where: { user_id: user.id } }
            );
            expect((await mcpCall(tokens.access_token)).status).toBe(401);
        });

        it('revokes through the revocation endpoint', async () => {
            const { client, tokens } = await connect();
            const res = await request(app)
                .post('/oauth/revoke')
                .type('form')
                .send({
                    token: tokens.refresh_token,
                    client_id: client.client_id,
                    client_secret: client.client_secret,
                });
            expect(res.status).toBe(200);
            expect((await mcpCall(tokens.access_token)).status).toBe(401);
        });

        it('stops working when the instance turns OAuth off', async () => {
            const { tokens } = await connect();
            withEnv({ TUDUDI_MCP_OAUTH: 'false' });
            expect((await mcpCall(tokens.access_token)).status).toBe(401);
        });
    });

    describe('connected apps', () => {
        it('lists connections with the server address', async () => {
            await connect();
            const res = await agent.get('/api/oauth/connections');
            expect(res.status).toBe(200);
            expect(res.body.enabled).toBe(true);
            expect(res.body.server_url).toBe(`${ORIGIN}/api/mcp`);
            expect(res.body.connections).toHaveLength(1);
            expect(res.body.connections[0]).toMatchObject({
                client_name: 'Claude',
                redirect_host: 'claude.ai',
            });
            expect(res.body.connections[0]).not.toHaveProperty(
                'access_token_hash'
            );
        });

        it('disconnects an app', async () => {
            const { tokens } = await connect();
            const list = await agent.get('/api/oauth/connections');
            const { uid } = list.body.connections[0];

            const res = await agent.delete(`/api/oauth/connections/${uid}`);
            expect(res.status).toBe(204);
            expect((await mcpCall(tokens.access_token)).status).toBe(401);
        });

        it("cannot disconnect another user's app", async () => {
            await connect();
            const list = await agent.get('/api/oauth/connections');
            const { uid } = list.body.connections[0];

            const other = await createTestUser({
                email: `other_${Date.now()}@example.com`,
            });
            const otherAgent = request.agent(app);
            await otherAgent
                .post('/api/login')
                .send({ email: other.email, password: 'password123' });

            const res = await otherAgent.delete(
                `/api/oauth/connections/${uid}`
            );
            expect(res.status).toBe(404);
            expect(await OAuthGrant.count({ where: { uid } })).toBe(1);
        });
    });
});
