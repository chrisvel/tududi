'use strict';

// Walks every stored secret and brings it to the current key:
//   - plain values (rows written before encryption) get encrypted
//   - CalDAV passwords in the older JSON format move to secretCipher
//   - with reencryptOld, values written under an older key are rewritten
//     under the current one, and the startup check value follows
//
// Works on raw rows so model getters and setters stay out of the way. Each
// update only applies if the row still holds the value that was read, so it
// is safe while the app is running. Values no configured key opens are left
// alone and counted as unreadable.

const { QueryTypes } = require('sequelize');
const secretCipher = require('../shared/crypto/secretCipher');
const {
    CANARY_SETTING,
    CANARY_PLAINTEXT,
} = require('../shared/crypto/keyCanary');
const caldavCipher = require('../modules/caldav/services/encryption-service');

const COLUMNS = [
    ['users', 'ai_api_key'],
    ['users', 'apprise_url'],
    ['users', 'apprise_key'],
    ['users', 'telegram_bot_token'],
    ['calendar_feeds', 'url_encrypted'],
    ['webhooks', 'url'],
    ['webhooks', 'secret'],
    ['user_mfa', 'secret_encrypted'],
    ['caldav_remote_calendars', 'password_encrypted'],
];

// Secrets inside JSON rows of the settings table.
const SETTING_FIELDS = {
    oidc_config: (config) =>
        (config.providers || []).map((provider) => ({
            get: () => provider.clientSecret,
            set: (value) => {
                provider.clientSecret = value;
            },
        })),
    vapid_keys: (keys) => [
        {
            get: () => keys.privateKey,
            set: (value) => {
                keys.privateKey = value;
            },
        },
    ],
};

// What to do with one stored value. Returns { kind, value } where value is
// the replacement, or undefined to leave it.
function transform(stored, reencryptOld) {
    const current = secretCipher.keySource();

    if (secretCipher.isEncrypted(stored)) {
        let opened;
        try {
            opened = secretCipher.decryptWithSource(stored);
        } catch {
            return { kind: 'unreadable' };
        }
        if (opened.source === current) return { kind: 'current' };
        return reencryptOld
            ? {
                  kind: 'reencrypted',
                  value: secretCipher.encrypt(opened.plaintext),
              }
            : { kind: 'old-key' };
    }

    if (caldavCipher.isLegacyEncrypted(stored)) {
        let plaintext;
        try {
            plaintext = caldavCipher.legacyDecrypt(stored);
        } catch {
            return { kind: 'unreadable' };
        }
        return { kind: 'converted', value: secretCipher.encrypt(plaintext) };
    }

    return { kind: 'encrypted', value: secretCipher.encrypt(stored) };
}

function tally(report, name, kind, changed) {
    const row = (report.columns[name] ||= {});
    row[kind] = (row[kind] || 0) + 1;
    if (kind === 'unreadable') report.unreadable += 1;
    if (changed) report.changed += 1;
}

async function rotateColumn(sequelize, table, column, options, report) {
    const rows = await sequelize.query(
        `SELECT id, "${column}" AS value FROM "${table}" WHERE "${column}" IS NOT NULL AND "${column}" <> ''`,
        { type: QueryTypes.SELECT, logging: false }
    );

    for (const row of rows) {
        const result = transform(row.value, options.reencryptOld);
        let changed = false;
        if (result.value !== undefined && !options.dryRun) {
            const [, count] = await sequelize.query(
                `UPDATE "${table}" SET "${column}" = :next WHERE id = :id AND "${column}" = :prev`,
                {
                    type: QueryTypes.UPDATE,
                    logging: false,
                    replacements: {
                        next: result.value,
                        id: row.id,
                        prev: row.value,
                    },
                }
            );
            changed = count > 0;
        }
        tally(report, `${table}.${column}`, result.kind, changed);
    }
}

async function rotateSettings(sequelize, options, report) {
    for (const [key, fieldsOf] of Object.entries(SETTING_FIELDS)) {
        const [row] = await sequelize.query(
            'SELECT value FROM settings WHERE key = :key',
            { type: QueryTypes.SELECT, logging: false, replacements: { key } }
        );
        if (!row) continue;

        let parsed;
        try {
            parsed = JSON.parse(row.value);
        } catch {
            continue;
        }

        let dirty = false;
        const kinds = [];
        for (const field of fieldsOf(parsed)) {
            const stored = field.get();
            if (!stored) continue;
            const result = transform(stored, options.reencryptOld);
            kinds.push(result.kind);
            if (result.value !== undefined) {
                field.set(result.value);
                dirty = true;
            }
        }

        let changed = false;
        if (dirty && !options.dryRun) {
            const [, count] = await sequelize.query(
                'UPDATE settings SET value = :next WHERE key = :key AND value = :prev',
                {
                    type: QueryTypes.UPDATE,
                    logging: false,
                    replacements: {
                        next: JSON.stringify(parsed),
                        key,
                        prev: row.value,
                    },
                }
            );
            changed = count > 0;
        }
        kinds.forEach((kind, i) =>
            tally(report, `settings.${key}`, kind, changed && i === 0)
        );
    }
}

// The check value moves to the current key only once nothing stored still
// needs an older one; otherwise dropping the old key would pass the startup
// check and then fail on the secrets.
async function moveCanary(sequelize, options, report) {
    if (!options.reencryptOld || options.dryRun || report.unreadable > 0) {
        return;
    }
    const [row] = await sequelize.query(
        'SELECT value FROM settings WHERE key = :key',
        {
            type: QueryTypes.SELECT,
            logging: false,
            replacements: { key: CANARY_SETTING },
        }
    );
    if (!row) return;

    const result = transform(row.value, true);
    if (result.kind !== 'reencrypted') return;
    await sequelize.query(
        'UPDATE settings SET value = :next WHERE key = :key AND value = :prev',
        {
            type: QueryTypes.UPDATE,
            logging: false,
            replacements: {
                next: secretCipher.encrypt(CANARY_PLAINTEXT),
                key: CANARY_SETTING,
                prev: row.value,
            },
        }
    );
    report.canaryMoved = true;
}

async function rotateSecrets(
    sequelize,
    { reencryptOld = true, dryRun = false } = {}
) {
    if (!secretCipher.hasKeyMaterial()) {
        throw new Error(
            'No encryption key is set: set TUDUDI_ENCRYPTION_KEY (or TUDUDI_SESSION_SECRET)'
        );
    }

    const options = { reencryptOld, dryRun };
    const report = {
        key: secretCipher.keySource(),
        columns: {},
        changed: 0,
        unreadable: 0,
        canaryMoved: false,
    };

    for (const [table, column] of COLUMNS) {
        await rotateColumn(sequelize, table, column, options, report);
    }
    await rotateSettings(sequelize, options, report);
    await moveCanary(sequelize, options, report);

    return report;
}

// Startup pass: encrypt plain and older-format values with whatever key is
// configured, without touching values under an older key. Never blocks the
// start.
async function encryptPlainSecretsOnStart(sequelize) {
    if (!secretCipher.hasKeyMaterial()) return null;
    try {
        const report = await rotateSecrets(sequelize, { reencryptOld: false });
        if (report.changed > 0) {
            console.log(
                `Encryption: encrypted ${report.changed} stored secret(s) that were plain or in an older format.`
            );
        }
        return report;
    } catch (error) {
        console.error('Encryption: could not encrypt stored secrets:', error);
        return null;
    }
}

module.exports = { rotateSecrets, encryptPlainSecretsOnStart, COLUMNS };
