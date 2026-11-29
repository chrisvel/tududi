const fs = require('fs');
const path = require('path');

describe('docker-entrypoint.sh privilege drop', () => {
    const script = fs.readFileSync(
        path.join(__dirname, '../../../../scripts/docker-entrypoint.sh'),
        'utf8'
    );

    it('passes the target group to su-exec so PGID is applied, not the user primary group', () => {
        const suExecLine = script
            .split('\n')
            .find((line) => line.trim().startsWith('exec su-exec'));

        expect(suExecLine).toBeDefined();
        expect(suExecLine).toContain('su-exec "$TARGET_USER:$TARGET_GROUP"');
    });
});
