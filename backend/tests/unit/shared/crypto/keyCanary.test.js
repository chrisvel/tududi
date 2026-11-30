const { Setting } = require('../../../../models');
const {
    checkEncryptionKey,
    EncryptionKeyMismatchError,
    CANARY_SETTING,
} = require('../../../../shared/crypto/keyCanary');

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

const canaryRow = () => Setting.findOne({ where: { key: CANARY_SETTING } });

describe('encryption key check at startup', () => {
    beforeEach(async () => {
        await Setting.destroy({ where: { key: CANARY_SETTING } });
    });

    afterEach(() => jest.restoreAllMocks());

    it('does nothing when there is no key and no check value yet', async () => {
        withKeys({});
        expect(await checkEncryptionKey(Setting)).toEqual({ status: 'no-key' });
        expect(await canaryRow()).toBeNull();
    });

    it('writes the check value on the first start with a key', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        expect(await checkEncryptionKey(Setting)).toEqual({
            status: 'created',
            source: 'TUDUDI_SESSION_SECRET',
        });
        expect((await canaryRow()).value).toMatch(/^enc:v1:/);
    });

    it('passes on the next start with the same key', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        await checkEncryptionKey(Setting);
        expect((await checkEncryptionKey(Setting)).status).toBe('ok');
    });

    it('passes, and keeps the check value, when a new key is added next to the old one', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        await checkEncryptionKey(Setting);
        const before = (await canaryRow()).value;

        withKeys({
            TUDUDI_SESSION_SECRET: 'session',
            TUDUDI_ENCRYPTION_KEY: 'new key',
        });
        expect(await checkEncryptionKey(Setting)).toEqual({
            status: 'old-key',
            source: 'TUDUDI_SESSION_SECRET',
        });
        expect((await canaryRow()).value).toBe(before);
    });

    it('stops when the key changed', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        await checkEncryptionKey(Setting);

        withKeys({ TUDUDI_SESSION_SECRET: 'rotated' });
        await expect(checkEncryptionKey(Setting)).rejects.toThrow(
            EncryptionKeyMismatchError
        );
    });

    it('stops when the key was removed', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        await checkEncryptionKey(Setting);

        withKeys({});
        await expect(checkEncryptionKey(Setting)).rejects.toThrow(
            /no encryption key is set any more/
        );
    });

    it('tells how to recover in the error', async () => {
        await Setting.create({ key: CANARY_SETTING, value: 'enc:v1:a:b:c' });
        withKeys({ TUDUDI_ENCRYPTION_KEY: 'k' });

        await expect(checkEncryptionKey(Setting)).rejects.toThrow(
            /DELETE FROM settings WHERE key = 'secret_cipher_canary'/
        );
    });

    it('rereads the value when another process wrote it first', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        const realCreate = Setting.create.bind(Setting);
        jest.spyOn(Setting, 'create').mockImplementationOnce(async (values) => {
            await realCreate(values);
            const error = new Error('duplicate');
            error.name = 'SequelizeUniqueConstraintError';
            throw error;
        });

        expect((await checkEncryptionKey(Setting)).status).toBe('ok');
    });
});
