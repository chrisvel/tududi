const { upcomingPrice } = require('../../../services/pricingService');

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
