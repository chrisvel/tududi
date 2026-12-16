'use strict';

// Client secrets are encrypted; secretCipher derives its key from this.
process.env.TUDUDI_SESSION_SECRET =
    process.env.TUDUDI_SESSION_SECRET || 'mcp-oauth-test-session-secret';

const request = require('supertest');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
    StreamableHTTPClientTransport,
} = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const {
    UnauthorizedError,
} = require('@modelcontextprotocol/sdk/client/auth.js');
const app = require('../../app');
const { createTestUser } = require('../helpers/testUtils');

// Connects with the MCP SDK's own OAuth client, the code Claude Code and
// other SDK-based apps run: discovery from the 401, dynamic registration,
// PKCE, the consent page, the token exchange, then a real tools/list.
describe('MCP OAuth with the SDK client', () => {
    let server;
    let baseUrl;

    beforeAll(async () => {
        server = app.listen(0, '127.0.0.1');
        await new Promise((resolve) => server.once('listening', resolve));
        baseUrl = `http://localhost:${server.address().port}`;
    });

    afterAll(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    it('signs in, gets a token and lists tools', async () => {
        jest.replaceProperty(process, 'env', {
            ...process.env,
            BASE_URL: baseUrl,
            BACKEND_URL: baseUrl,
            FRONTEND_URL: baseUrl,
            OIDC_ENABLED: undefined,
            OIDC_ISSUER_URL: undefined,
            TUDUDI_MCP_OAUTH: undefined,
        });

        const user = await createTestUser({
            email: `sdk_${Date.now()}@example.com`,
        });
        const browser = request.agent(app);
        await browser
            .post('/api/login')
            .send({ email: user.email, password: 'password123' });

        const store = {};
        let authorizationUrl;
        const authProvider = {
            get redirectUrl() {
                return 'http://127.0.0.1:5555/callback';
            },
            get clientMetadata() {
                return {
                    client_name: 'SDK test client',
                    redirect_uris: ['http://127.0.0.1:5555/callback'],
                    grant_types: ['authorization_code', 'refresh_token'],
                    response_types: ['code'],
                    token_endpoint_auth_method: 'client_secret_post',
                };
            },
            clientInformation: () => store.client,
            saveClientInformation: (info) => {
                store.client = info;
            },
            tokens: () => store.tokens,
            saveTokens: (tokens) => {
                store.tokens = tokens;
            },
            redirectToAuthorization: (url) => {
                authorizationUrl = url;
            },
            saveCodeVerifier: (verifier) => {
                store.verifier = verifier;
            },
            codeVerifier: () => store.verifier,
        };

        const mcpUrl = new URL(`${baseUrl}/api/mcp`);
        const first = new StreamableHTTPClientTransport(mcpUrl, {
            authProvider,
        });
        await expect(
            new Client({ name: 'test', version: '1.0.0' }).connect(first)
        ).rejects.toBeInstanceOf(UnauthorizedError);
        expect(store.client.client_id).toBeDefined();
        expect(authorizationUrl.pathname).toBe('/oauth/authorize');

        // The browser opens the authorization URL and lands on the consent
        // page, where the signed-in user allows it.
        const authorize = await fetch(authorizationUrl, {
            redirect: 'manual',
        });
        expect(authorize.status).toBe(302);
        const consent = new URL(authorize.headers.get('location'));
        expect(consent.pathname).toBe('/oauth/consent');
        const approved = await browser.post(
            `/api/oauth/requests/${consent.searchParams.get('request')}/approve`
        );
        const code = new URL(approved.body.redirect_url).searchParams.get(
            'code'
        );

        await first.finishAuth(code);
        expect(store.tokens.access_token).toMatch(/^tto_/);

        const client = new Client({ name: 'test', version: '1.0.0' });
        await client.connect(
            new StreamableHTTPClientTransport(mcpUrl, { authProvider })
        );
        const { tools } = await client.listTools();
        expect(tools.map((t) => t.name)).toContain('list_tasks');
        await client.close();
    });
});
