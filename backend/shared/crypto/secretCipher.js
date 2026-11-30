'use strict';

// Encrypts small secrets (OIDC client secrets, AI keys, webhook and calendar
// addresses, two-factor secrets) before they enter the database. One
// algorithm, versioned so a future scheme change doesn't break old rows.
//
// Key material, in order of preference:
//   1. TUDUDI_ENCRYPTION_KEY
//   2. TUDUDI_OIDC_SECRET_ENCRYPTION_KEY (the older name, still honoured)
//   3. derived from TUDUDI_SESSION_SECRET, so self-hosters who set that get
//      encryption without another required variable
//
// New values are written with the first key available. Reading tries every
// key that is set, so moving to TUDUDI_ENCRYPTION_KEY does not lock out
// values written under the session secret: keep the old variable set until
// those values have been saved again. GCM authenticates, so a wrong key
// fails instead of returning garbage.

const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // recommended nonce size for GCM
const VERSION = 'v1';
const HKDF_INFO = Buffer.from('tududi-secret-cipher');

const SOURCES = {
    ENCRYPTION_KEY: 'TUDUDI_ENCRYPTION_KEY',
    OIDC_KEY: 'TUDUDI_OIDC_SECRET_ENCRYPTION_KEY',
    SESSION_SECRET: 'TUDUDI_SESSION_SECRET',
};

function hashKey(value) {
    return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function candidateKeys() {
    const keys = [];
    const add = (source, key) => {
        if (!keys.some((k) => k.key.equals(key))) keys.push({ source, key });
    };

    if (process.env.TUDUDI_ENCRYPTION_KEY) {
        add(SOURCES.ENCRYPTION_KEY, hashKey(process.env.TUDUDI_ENCRYPTION_KEY));
    }
    if (process.env.TUDUDI_OIDC_SECRET_ENCRYPTION_KEY) {
        add(
            SOURCES.OIDC_KEY,
            hashKey(process.env.TUDUDI_OIDC_SECRET_ENCRYPTION_KEY)
        );
    }
    if (process.env.TUDUDI_SESSION_SECRET) {
        const derived = crypto.hkdfSync(
            'sha256',
            Buffer.from(process.env.TUDUDI_SESSION_SECRET, 'utf8'),
            Buffer.alloc(0),
            HKDF_INFO,
            32
        );
        add(SOURCES.SESSION_SECRET, Buffer.from(derived));
    }

    return keys;
}

function hasKeyMaterial() {
    return candidateKeys().length > 0;
}

// The variable new values are encrypted with, or null when none is set.
function keySource() {
    const [current] = candidateKeys();
    return current ? current.source : null;
}

function encrypt(plaintext) {
    const [current] = candidateKeys();
    if (!current) {
        throw new Error(
            'No key material available: set TUDUDI_ENCRYPTION_KEY or TUDUDI_SESSION_SECRET'
        );
    }

    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, current.key, iv);
    const ciphertext = Buffer.concat([
        cipher.update(String(plaintext), 'utf8'),
        cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return [
        'enc',
        VERSION,
        iv.toString('base64'),
        tag.toString('base64'),
        ciphertext.toString('base64'),
    ].join(':');
}

function isEncrypted(value) {
    return typeof value === 'string' && value.startsWith('enc:v1:');
}

function decryptWith(key, value) {
    const [, , ivB64, tagB64, ciphertextB64] = value.split(':');
    const decipher = crypto.createDecipheriv(
        ALGORITHM,
        key,
        Buffer.from(ivB64, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
        decipher.update(Buffer.from(ciphertextB64, 'base64')),
        decipher.final(),
    ]).toString('utf8');
}

// Decrypts and reports which variable's key opened the value. Throws when
// no configured key does.
function decryptWithSource(value) {
    const keys = candidateKeys();
    if (keys.length === 0) {
        throw new Error(
            'No key material available to decrypt stored secret: set TUDUDI_ENCRYPTION_KEY or TUDUDI_SESSION_SECRET'
        );
    }

    let lastError;
    for (const { source, key } of keys) {
        try {
            return { plaintext: decryptWith(key, value), source };
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

function decrypt(value) {
    if (!isEncrypted(value)) {
        // Nothing to decrypt: callers pass this through for plaintext values
        // (e.g. rows written before encryption was required).
        return value;
    }
    return decryptWithSource(value).plaintext;
}

module.exports = {
    encrypt,
    decrypt,
    decryptWithSource,
    isEncrypted,
    hasKeyMaterial,
    keySource,
};
