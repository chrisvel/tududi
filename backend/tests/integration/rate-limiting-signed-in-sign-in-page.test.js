jest.mock('../../config/config', () => {
    const actual = jest.requireActual('../../config/config');
    return {
        ...actual,
        getConfig: () => {
            const config = actual.getConfig();
            return {
                ...config,
                trustProxy: 1,
                rateLimiting: {
                    ...config.rateLimiting,
                    enabled: true,
                    authenticatedApi: { windowMs: 15 * 60 * 1000, max: 3 },
                },
            };
        },
    };
});

const request = require('supertest');
const app = require('../../app');
const { createTestUser } = require('../helpers/testUtils');

describe('signed-in limit and the sign-in page', () => {
    it('still serves the sign-in options once a session is over its budget', async () => {
        const user = await createTestUser({
            email: 'signed-in-limit@example.com',
        });
        const agent = request.agent(app);
        const ip = '10.30.0.1';
        await agent
            .post('/api/login')
            .set('X-Forwarded-For', ip)
            .send({ email: user.email, password: 'password123' })
            .expect(200);

        // Use up the per-user budget, as many open tabs polling would
        for (let i = 0; i < 3; i++) {
            const response = await agent
                .get('/api/inbox')
                .set('X-Forwarded-For', ip);
            expect(response.status).not.toBe(429);
        }
        const limited = await agent
            .get('/api/inbox')
            .set('X-Forwarded-For', ip);
        expect(limited.status).toBe(429);

        // The login page still sends the session cookie
        for (const path of [
            '/password-auth-status',
            '/oidc/providers',
            '/current_user',
        ]) {
            const response = await agent
                .get(`/api${path}`)
                .set('X-Forwarded-For', ip);
            expect(response.status).not.toBe(429);
        }
    });
});
