'use strict';

const { getConfig } = require('../config/config');

// The day a decided price rise (pricing.next) starts, or null when there is
// none. `from` is a calendar day and starts at midnight UTC, so show it as a
// UTC date.
function riseDate(pricing) {
    if (!pricing?.next?.from) return null;
    const from = new Date(`${pricing.next.from}T00:00:00Z`);
    return Number.isNaN(from.getTime()) ? null : from;
}

// A decided price rise, or null when there is none or it has already started.
function upcomingPrice(pricing = getConfig().pricing, now = new Date()) {
    const from = riseDate(pricing);
    if (!from || from <= now) return null;
    return {
        monthly: pricing.next.monthly,
        annual: pricing.next.annual,
        from,
    };
}

// The prices to show right now: the configured ones until a decided rise
// starts, then the new ones, with no deploy or restart in between. The
// early-bird price ends with it.
function currentPricing(pricing = getConfig().pricing, now = new Date()) {
    const from = riseDate(pricing);
    if (!from || from > now) return pricing;
    return {
        ...pricing,
        monthly: pricing.next.monthly,
        annual: pricing.next.annual,
        standard: pricing.next.annual,
        launchActive: false,
    };
}

module.exports = { currentPricing, upcomingPrice };
