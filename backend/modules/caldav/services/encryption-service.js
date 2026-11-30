// Remote CalDAV passwords. New values go through the shared secretCipher, the
// same key as every other stored secret (TUDUDI_ENCRYPTION_KEY or the session
// secret). Values written by the older scheme (JSON with iv/encrypted/authTag
// under ENCRYPTION_KEY or SECRET_KEY) still decrypt, and
// services/secretRotation.js moves them to the shared format.

const crypto = require('crypto');
const { getConfig } = require('../../../config/config');
const secretCipher = require('../../../shared/crypto/secretCipher');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;

function getLegacyKey() {
    const config = getConfig();
    const key = config.encryptionKey || config.secretKey;

    if (!key) {
        if (process.env.NODE_ENV === 'test') {
            return Buffer.from(
                'test-encryption-key-32-chars-long!!!',
                'utf-8'
            ).slice(0, 32);
        }
        throw new Error(
            'No encryption key found. Set TUDUDI_ENCRYPTION_KEY (or TUDUDI_SESSION_SECRET)'
        );
    }

    return Buffer.from(key, 'utf-8').slice(0, 32);
}

function isLegacyEncrypted(data) {
    if (!data || typeof data !== 'string') {
        return false;
    }

    try {
        const parsed = JSON.parse(data);
        return (
            parsed &&
            typeof parsed === 'object' &&
            'iv' in parsed &&
            'encrypted' in parsed &&
            'authTag' in parsed
        );
    } catch {
        return false;
    }
}

function legacyEncrypt(text) {
    const key = getLegacyKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    return JSON.stringify({
        iv: iv.toString('hex'),
        encrypted,
        authTag: cipher.getAuthTag().toString('hex'),
    });
}

function legacyDecrypt(encryptedData) {
    const key = getLegacyKey();
    const data = JSON.parse(encryptedData);

    if (!data.iv || !data.encrypted || !data.authTag) {
        throw new Error('Invalid encrypted data format');
    }

    const decipher = crypto.createDecipheriv(
        ALGORITHM,
        key,
        Buffer.from(data.iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(data.authTag, 'hex'));

    let decrypted = decipher.update(data.encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
}

function encrypt(text) {
    if (!text) {
        throw new Error('Cannot encrypt empty text');
    }

    try {
        // Instances with only ENCRYPTION_KEY / SECRET_KEY set (no session
        // secret) keep writing the older format rather than failing.
        return secretCipher.hasKeyMaterial()
            ? secretCipher.encrypt(text)
            : legacyEncrypt(text);
    } catch (error) {
        throw new Error(`Encryption failed: ${error.message}`);
    }
}

function decrypt(encryptedData) {
    if (!encryptedData) {
        throw new Error('Cannot decrypt empty data');
    }

    try {
        if (secretCipher.isEncrypted(encryptedData)) {
            return secretCipher.decrypt(encryptedData);
        }
        return legacyDecrypt(encryptedData);
    } catch (error) {
        if (
            error.message.includes(
                'Unsupported state or unable to authenticate data'
            )
        ) {
            throw new Error(
                'Decryption failed: Invalid auth tag or tampered data'
            );
        }
        throw new Error(`Decryption failed: ${error.message}`);
    }
}

function isEncrypted(data) {
    return secretCipher.isEncrypted(data) || isLegacyEncrypted(data);
}

module.exports = {
    encrypt,
    decrypt,
    isEncrypted,
    isLegacyEncrypted,
    legacyDecrypt,
};
