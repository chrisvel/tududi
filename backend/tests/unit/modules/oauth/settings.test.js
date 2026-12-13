'use strict';

const settings = require('../../../../modules/oauth/settings');

// Without BACKEND_URL / FRONTEND_URL / BASE_URL the config defaults apply:
// the API on :3002 and the web app (where the consent page lives) on :8080.
describe('OAuth settings defaults', () => {
    beforeEach(() => {
        jest.replaceProperty(process, 'env', {
            ...process.env,
            BACKEND_URL: undefined,
            FRONTEND_URL: undefined,
            BASE_URL: undefined,
            TUDUDI_MCP_OAUTH: undefined,
            TUDUDI_SESSION_SECRET: 'settings-test-secret',
        });
    });

    it('uses the configured API address as issuer', () => {
        expect(settings.issuerUrl()).toBe('http://localhost:3002');
        expect(settings.isEnabled()).toBe(true);
    });

    it('sends the consent page to the web app address', () => {
        expect(settings.consentPageUrl('abc')).toBe(
            'http://localhost:8080/oauth/consent?request=abc'
        );
    });

    it('is off on a plain http address that is not loopback', () => {
        process.env.BACKEND_URL = 'http://tududi.lan';
        expect(settings.isEnabled()).toBe(false);
    });
});
