#!/usr/bin/env node

// Re-encrypts every stored secret with the current key, so an older key can
// be removed afterwards. See docs/32-encryption-keys.md.
//
//   npm run secrets:rotate              rewrite what needs it
//   npm run secrets:rotate -- --dry-run report only
//
// Exits 1 when some value could not be opened with any configured key; those
// are left as they are and the old key is still needed for them.

try {
    require('dotenv').config();
} catch (_) {}
const { sequelize } = require('../models');
const { rotateSecrets } = require('../services/secretRotation');

const LABELS = {
    current: 'current key',
    'old-key': 'older key',
    reencrypted: 're-encrypted',
    encrypted: 'were plain, encrypted',
    converted: 'older CalDAV format, converted',
    unreadable: 'UNREADABLE',
};

async function main() {
    const dryRun = process.argv.includes('--dry-run');
    const report = await rotateSecrets(sequelize, { dryRun });

    console.log(
        `${dryRun ? 'Dry run: nothing written. ' : ''}Current key: ${report.key}`
    );
    for (const [name, kinds] of Object.entries(report.columns)) {
        const parts = Object.entries(kinds).map(
            ([kind, n]) => `${n} ${LABELS[kind] || kind}`
        );
        console.log(`  ${name}: ${parts.join(', ')}`);
    }
    if (Object.keys(report.columns).length === 0) {
        console.log('  no stored secrets');
    }
    if (!dryRun) console.log(`Rewritten: ${report.changed}`);
    if (report.canaryMoved) {
        console.log('The startup check now uses the current key.');
    }

    if (report.unreadable > 0) {
        console.error(
            `${report.unreadable} value(s) could not be opened with any configured key. Keep the old key set, or re-enter those secrets.`
        );
        return 1;
    }
    if (!dryRun) {
        console.log(
            'Every secret now uses the current key; older keys can be removed.'
        );
    }
    return 0;
}

main()
    .then((code) => sequelize.close().then(() => process.exit(code)))
    .catch((error) => {
        console.error('Rotation failed:', error.message);
        process.exit(1);
    });
