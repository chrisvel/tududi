const secretCipher = require('../../../../shared/crypto/secretCipher');

const KEY_VARS = [
    'TUDUDI_ENCRYPTION_KEY',
    'TUDUDI_OIDC_SECRET_ENCRYPTION_KEY',
    'TUDUDI_SESSION_SECRET',
];

function withKeys(keys) {
    const env = { ...process.env };
    KEY_VARS.forEach((name) => delete env[name]);
    jest.replaceProperty(process, 'env', { ...env, ...keys });
}

describe('secretCipher key material', () => {
    afterEach(() => jest.restoreAllMocks());

    it('has no key when none of the variables is set', () => {
        withKeys({});
        expect(secretCipher.hasKeyMaterial()).toBe(false);
        expect(secretCipher.keySource()).toBeNull();
        expect(() => secretCipher.encrypt('x')).toThrow(
            /TUDUDI_ENCRYPTION_KEY/
        );
    });

    it('prefers TUDUDI_ENCRYPTION_KEY, then the OIDC key, then the session secret', () => {
        withKeys({ TUDUDI_SESSION_SECRET: 's' });
        expect(secretCipher.keySource()).toBe('TUDUDI_SESSION_SECRET');

        withKeys({
            TUDUDI_SESSION_SECRET: 's',
            TUDUDI_OIDC_SECRET_ENCRYPTION_KEY: 'o',
        });
        expect(secretCipher.keySource()).toBe(
            'TUDUDI_OIDC_SECRET_ENCRYPTION_KEY'
        );

        withKeys({
            TUDUDI_SESSION_SECRET: 's',
            TUDUDI_OIDC_SECRET_ENCRYPTION_KEY: 'o',
            TUDUDI_ENCRYPTION_KEY: 'e',
        });
        expect(secretCipher.keySource()).toBe('TUDUDI_ENCRYPTION_KEY');
    });

    it('round-trips a value', () => {
        withKeys({ TUDUDI_ENCRYPTION_KEY: 'k' });
        const stored = secretCipher.encrypt('hello');
        expect(secretCipher.isEncrypted(stored)).toBe(true);
        expect(secretCipher.decrypt(stored)).toBe('hello');
    });

    it('treats the new and the old variable with the same value as the same key', () => {
        withKeys({ TUDUDI_OIDC_SECRET_ENCRYPTION_KEY: 'same' });
        const stored = secretCipher.encrypt('hello');

        withKeys({ TUDUDI_ENCRYPTION_KEY: 'same' });
        expect(secretCipher.decryptWithSource(stored)).toEqual({
            plaintext: 'hello',
            source: 'TUDUDI_ENCRYPTION_KEY',
        });
    });

    it('still reads values written under the session secret after a dedicated key is added', () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        const old = secretCipher.encrypt('old secret');

        withKeys({
            TUDUDI_SESSION_SECRET: 'session',
            TUDUDI_ENCRYPTION_KEY: 'new key',
        });
        const fresh = secretCipher.encrypt('new secret');

        expect(secretCipher.decryptWithSource(old)).toEqual({
            plaintext: 'old secret',
            source: 'TUDUDI_SESSION_SECRET',
        });
        expect(secretCipher.decryptWithSource(fresh).source).toBe(
            'TUDUDI_ENCRYPTION_KEY'
        );
    });

    it('refuses a value when no configured key opens it', () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        const stored = secretCipher.encrypt('secret');

        withKeys({ TUDUDI_SESSION_SECRET: 'rotated' });
        expect(() => secretCipher.decrypt(stored)).toThrow();
    });

    it('passes plain values through untouched', () => {
        withKeys({});
        expect(secretCipher.decrypt('plain')).toBe('plain');
        expect(secretCipher.decrypt(null)).toBeNull();
    });
});
