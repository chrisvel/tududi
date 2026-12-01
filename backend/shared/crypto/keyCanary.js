'use strict';

// A known value encrypted with secretCipher and kept in the settings table.
// At startup it must still decrypt: if it doesn't, the encryption key changed
// (a new TUDUDI_SESSION_SECRET, a lost TUDUDI_ENCRYPTION_KEY) and every
// stored secret is unreadable too. Better to stop with a clear message than
// to run with webhooks, calendar feeds, AI keys and two-factor sign-in
// failing one request at a time.
//
// The canary keeps the key it was first written with. It is not rewritten
// when a newer key is added, because older values may still need the old
// key; it passes as long as any configured key opens it.

const secretCipher = require('./secretCipher');

const CANARY_SETTING = 'secret_cipher_canary';
const CANARY_PLAINTEXT = 'tududi-secret-cipher-canary';

class EncryptionKeyMismatchError extends Error {}

function mismatchMessage(reason) {
    return [
        `Encryption key check failed: ${reason}.`,
        'Secrets saved earlier (webhooks, calendar feeds, Apprise, AI keys, two-factor sign-in, SSO client secrets) cannot be read with the key this server has now.',
        'Fix: start with the previous TUDUDI_ENCRYPTION_KEY / TUDUDI_SESSION_SECRET (both can be set; every configured key is tried).',
        `If the old key is lost for good, accept that those secrets are gone and clear the check: DELETE FROM settings WHERE key = '${CANARY_SETTING}';`,
    ].join('\n');
}

async function checkEncryptionKey(Setting) {
    const row = await Setting.findOne({ where: { key: CANARY_SETTING } });

    if (!secretCipher.hasKeyMaterial()) {
        if (row) {
            throw new EncryptionKeyMismatchError(
                mismatchMessage('no encryption key is set any more')
            );
        }
        return { status: 'no-key' };
    }

    if (!row) {
        try {
            await Setting.create({
                key: CANARY_SETTING,
                value: secretCipher.encrypt(CANARY_PLAINTEXT),
            });
        } catch (error) {
            // Another process starting at the same moment wrote it first.
            if (error.name !== 'SequelizeUniqueConstraintError') throw error;
            return checkEncryptionKey(Setting);
        }
        return { status: 'created', source: secretCipher.keySource() };
    }

    let opened;
    try {
        opened = secretCipher.decryptWithSource(row.value);
    } catch {
        opened = null;
    }
    if (!opened || opened.plaintext !== CANARY_PLAINTEXT) {
        throw new EncryptionKeyMismatchError(
            mismatchMessage('the stored check value does not decrypt')
        );
    }

    return {
        status: opened.source === secretCipher.keySource() ? 'ok' : 'old-key',
        source: opened.source,
    };
}

module.exports = {
    checkEncryptionKey,
    EncryptionKeyMismatchError,
    CANARY_SETTING,
    CANARY_PLAINTEXT,
};
