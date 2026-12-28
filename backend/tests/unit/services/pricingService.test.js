const {
    currentPricing,
    upcomingPrice,
} = require('../../../services/pricingService');

const pricing = (next) => ({ currency: 'EUR', monthly: 5, annual: 50, next });
const rise = { monthly: 7, annual: 70, from: '2027-01-01' };

describe('upcomingPrice', () => {
    it('gives the rise until the day it starts', () => {
        const before = new Date('2026-12-31T23:59:59Z');
        expect(upcomingPrice(pricing(rise), before)).toEqual({
            monthly: 7,
            annual: 70,
            from: new Date('2027-01-01T00:00:00Z'),
        });
    });

    it('is null once the rise has started', () => {
        const start = new Date('2027-01-01T00:00:00Z');
        expect(upcomingPrice(pricing(rise), start)).toBeNull();
    });

    it('is null without a rise or with a bad date', () => {
        expect(upcomingPrice(pricing(null))).toBeNull();
        expect(upcomingPrice(pricing({ ...rise, from: 'soon' }))).toBeNull();
    });
});

describe('currentPricing', () => {
    it('keeps the configured price until the day the rise starts', () => {
        const before = new Date('2026-12-31T23:59:59Z');
        expect(currentPricing(pricing(rise), before)).toEqual(pricing(rise));
    });

    it('gives the new price from that day, with no early-bird price', () => {
        const start = new Date('2027-01-01T00:00:00Z');
        const now = currentPricing(
            { ...pricing(rise), standard: 60, launchActive: true },
            start
        );
        expect(now).toMatchObject({
            currency: 'EUR',
            monthly: 7,
            annual: 70,
            standard: 70,
            launchActive: false,
        });
    });

    it('changes nothing without a rise or with a bad date', () => {
        expect(currentPricing(pricing(null)).monthly).toBe(5);
        expect(currentPricing(pricing({ ...rise, from: 'soon' })).annual).toBe(
            50
        );
    });
});
