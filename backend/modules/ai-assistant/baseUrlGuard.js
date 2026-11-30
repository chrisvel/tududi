'use strict';

const { assertSafeUrl } = require('../url/ssrfGuard');
const {
    allowPrivateHosts,
    assertSafeCalDavUrl,
} = require('../caldav/services/safe-request');

// A user's own ai_base_url drives a server-side request, so by default it
// must be a public http(s) URL on the default port. A self-hosted LLM on the
// LAN (#2133) follows the same switch as CalDAV, calendar feeds, Apprise and
// webhooks: CALDAV_ALLOW_PRIVATE_HOSTS=true opens private addresses and any
// port, and link-local (cloud metadata) stays refused.
async function assertSafeAiBaseUrl(url) {
    if (allowPrivateHosts()) {
        await assertSafeCalDavUrl(url);
        return;
    }
    await assertSafeUrl(url);
}

module.exports = { assertSafeAiBaseUrl };
