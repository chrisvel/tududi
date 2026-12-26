'use strict';

const { getConfig } = require('../config/config');

// A decided price rise (pricing.next), or null when there is none or it has
// already started. `from` is a calendar day and starts at midnight UTC, so
// show it as a UTC date.
function upcomingPrice(pricing = getConfig().pricing, now = new Date()) {
    const next = pricing?.next;
    if (!next?.from) return null;
    const from = new Date(`${next.from}T00:00:00Z`);
    if (Number.isNaN(from.getTime()) || from <= now) return null;
    return { monthly: next.monthly, annual: next.annual, from };
}

module.exports = { upcomingPrice };
