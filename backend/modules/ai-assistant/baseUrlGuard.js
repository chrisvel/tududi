'use strict';

const { Agent } = require('undici');
const { assertSafeUrl } = require('../url/ssrfGuard');
const {
    allowPrivateHosts,
    assertSafeCalDavUrl,
    guardedLookup,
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

// Resolves the host again when the socket opens and applies the same rule
// (link-local always refused, other private addresses unless
// CALDAV_ALLOW_PRIVATE_HOSTS=true), so the address checked above is the only
// kind of address the request can reach.
const guardedDispatcher = new Agent({ connect: { lookup: guardedLookup } });

module.exports = { assertSafeAiBaseUrl, guardedDispatcher };
