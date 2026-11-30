const { QueryTypes } = require('sequelize');
const {
    sequelize,
    User,
    Setting,
    CalDAVCalendar,
    CalDAVRemoteCalendar,
} = require('../../models');
const secretCipher = require('../../shared/crypto/secretCipher');
const caldavCipher = require('../../modules/caldav/services/encryption-service');
const {
    checkEncryptionKey,
    CANARY_SETTING,
} = require('../../shared/crypto/keyCanary');
const {
    rotateSecrets,
    encryptPlainSecretsOnStart,
} = require('../../services/secretRotation');
const { createTestUser } = require('../helpers/testUtils');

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

async function rawUser(id) {
    const [row] = await sequelize.query(
        'SELECT telegram_bot_token, ai_api_key FROM users WHERE id = :id',
        { type: QueryTypes.SELECT, replacements: { id } }
    );
    return row;
}

async function setRaw(id, column, value) {
    await sequelize.query(
        `UPDATE users SET "${column}" = :value WHERE id = :id`,
        {
            type: QueryTypes.UPDATE,
            replacements: { id, value },
        }
    );
}

const TOKEN = '123456:ABC-telegram-token';

describe('Telegram bot token at rest', () => {
    afterEach(() => jest.restoreAllMocks());

    it('is stored encrypted and read back plain', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        const user = await createTestUser({
            email: `tg_${Date.now()}@example.com`,
        });
        await user.update({ telegram_bot_token: TOKEN });

        expect((await rawUser(user.id)).telegram_bot_token).toMatch(/^enc:v1:/);
        const reloaded = await User.findByPk(user.id);
        expect(reloaded.telegram_bot_token).toBe(TOKEN);
        expect(reloaded.toJSON().telegram_bot_token).toBe(TOKEN);
    });

    it('is encrypted through a bulk update too', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        const user = await createTestUser({
            email: `tg-bulk_${Date.now()}@example.com`,
        });
        await User.update(
            { telegram_bot_token: TOKEN },
            { where: { id: user.id } }
        );

        expect((await rawUser(user.id)).telegram_bot_token).toMatch(/^enc:v1:/);
        expect((await User.findByPk(user.id)).telegram_bot_token).toBe(TOKEN);
    });

    it('reads a token saved before encryption as it is', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        const user = await createTestUser({
            email: `tg-plain_${Date.now()}@example.com`,
        });
        await setRaw(user.id, 'telegram_bot_token', TOKEN);

        expect((await User.findByPk(user.id)).telegram_bot_token).toBe(TOKEN);
    });

    it('stays plain on a server with no key', async () => {
        withKeys({});
        const user = await createTestUser({
            email: `tg-nokey_${Date.now()}@example.com`,
        });
        await user.update({ telegram_bot_token: TOKEN });

        expect((await rawUser(user.id)).telegram_bot_token).toBe(TOKEN);
    });
});

describe('secret rotation', () => {
    let user;

    beforeEach(async () => {
        await Setting.destroy({
            where: { key: [CANARY_SETTING, 'vapid_keys', 'oidc_config'] },
        });
        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        user = await createTestUser({
            email: `rotate_${Date.now()}@example.com`,
        });
        await setRaw(user.id, 'ai_api_key', secretCipher.encrypt('sk-ai'));
        await setRaw(user.id, 'telegram_bot_token', TOKEN);
        await Setting.create({
            key: 'vapid_keys',
            value: JSON.stringify({
                publicKey: 'pub',
                privateKey: secretCipher.encrypt('vapid-private'),
            }),
        });
        await Setting.create({
            key: 'oidc_config',
            value: JSON.stringify({
                enabled: true,
                providers: [
                    {
                        slug: 'g',
                        clientSecret: secretCipher.encrypt('client-secret'),
                    },
                ],
            }),
        });
        await checkEncryptionKey(Setting);
    });

    afterEach(() => jest.restoreAllMocks());

    it('encrypts plain values at startup and leaves older-key values alone', async () => {
        withKeys({
            TUDUDI_SESSION_SECRET: 'session',
            TUDUDI_ENCRYPTION_KEY: 'new key',
        });
        const before = await rawUser(user.id);

        await encryptPlainSecretsOnStart(sequelize);

        const after = await rawUser(user.id);
        expect(
            secretCipher.decryptWithSource(after.telegram_bot_token)
        ).toEqual({ plaintext: TOKEN, source: 'TUDUDI_ENCRYPTION_KEY' });
        expect(after.ai_api_key).toBe(before.ai_api_key);
    });

    it('reports without writing on a dry run', async () => {
        withKeys({
            TUDUDI_SESSION_SECRET: 'session',
            TUDUDI_ENCRYPTION_KEY: 'new key',
        });
        const before = await rawUser(user.id);

        const report = await rotateSecrets(sequelize, { dryRun: true });

        expect(report.columns['users.ai_api_key']['reencrypted']).toBe(1);
        expect(report.changed).toBe(0);
        expect(await rawUser(user.id)).toEqual(before);
    });

    it('moves everything to the new key so the old one can go', async () => {
        withKeys({
            TUDUDI_SESSION_SECRET: 'session',
            TUDUDI_ENCRYPTION_KEY: 'new key',
        });
        const report = await rotateSecrets(sequelize);
        expect(report.unreadable).toBe(0);
        expect(report.canaryMoved).toBe(true);

        // A different session secret now; only the new key is left.
        withKeys({
            TUDUDI_SESSION_SECRET: 'rotated',
            TUDUDI_ENCRYPTION_KEY: 'new key',
        });
        expect((await checkEncryptionKey(Setting)).status).toBe('ok');
        const after = await rawUser(user.id);
        expect(secretCipher.decrypt(after.ai_api_key)).toBe('sk-ai');
        expect((await User.findByPk(user.id)).telegram_bot_token).toBe(TOKEN);

        const vapid = JSON.parse(
            (await Setting.findOne({ where: { key: 'vapid_keys' } })).value
        );
        expect(secretCipher.decrypt(vapid.privateKey)).toBe('vapid-private');
        const oidc = JSON.parse(
            (await Setting.findOne({ where: { key: 'oidc_config' } })).value
        );
        expect(secretCipher.decrypt(oidc.providers[0].clientSecret)).toBe(
            'client-secret'
        );

        // A second run has nothing left to do.
        const again = await rotateSecrets(sequelize);
        expect(again.changed).toBe(0);
    });

    it('keeps the startup check on the old key while something cannot be read', async () => {
        withKeys({ TUDUDI_SESSION_SECRET: 'somewhere else' });
        const foreign = secretCipher.encrypt('foreign');
        withKeys({
            TUDUDI_SESSION_SECRET: 'session',
            TUDUDI_ENCRYPTION_KEY: 'new key',
        });
        await setRaw(user.id, 'ai_api_key', foreign);

        const report = await rotateSecrets(sequelize);

        expect(report.unreadable).toBe(1);
        expect(report.canaryMoved).toBe(false);
        expect((await rawUser(user.id)).ai_api_key).toBe(foreign);
        expect((await checkEncryptionKey(Setting)).status).toBe('old-key');
    });

    it('converts CalDAV passwords saved in the older format', async () => {
        withKeys({});
        const legacy = caldavCipher.encrypt('dav-password');
        expect(caldavCipher.isLegacyEncrypted(legacy)).toBe(true);

        withKeys({ TUDUDI_SESSION_SECRET: 'session' });
        const calendar = await CalDAVCalendar.create({
            uid: `rotate-cal-${Date.now()}`,
            user_id: user.id,
            name: 'Cal',
            enabled: true,
            sync_direction: 'bidirectional',
            sync_interval_minutes: 15,
            conflict_resolution: 'last_write_wins',
        });
        const remote = await CalDAVRemoteCalendar.create({
            user_id: user.id,
            local_calendar_id: calendar.id,
            name: 'Remote',
            server_url: 'https://caldav.example.com',
            calendar_path: '/calendars/test/tasks/',
            username: 'u',
            password_encrypted: legacy,
            auth_type: 'basic',
            enabled: true,
            sync_direction: 'bidirectional',
        });

        await encryptPlainSecretsOnStart(sequelize);

        const stored = (await CalDAVRemoteCalendar.findByPk(remote.id))
            .password_encrypted;
        expect(stored).toMatch(/^enc:v1:/);
        expect(caldavCipher.decrypt(stored)).toBe('dav-password');
    });
});
