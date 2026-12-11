const { maskEmail } = require('../../../utils/mask-email');

describe('maskEmail', () => {
    it('keeps only the first character of the local part and the domain', () => {
        expect(maskEmail('alice@example.com')).toBe('a***@example.com');
    });

    it('never contains the full local part', () => {
        const masked = maskEmail('john.doe@example.com');
        expect(masked).not.toContain('john.doe');
        expect(masked).toBe('j***@example.com');
    });

    it('masks a one-character local part', () => {
        expect(maskEmail('a@example.com')).toBe('a***@example.com');
    });

    it('fully masks values that are not an address', () => {
        expect(maskEmail('not-an-email')).toBe('***');
        expect(maskEmail('@example.com')).toBe('***');
        expect(maskEmail('')).toBe('***');
        expect(maskEmail(undefined)).toBe('***');
        expect(maskEmail(null)).toBe('***');
    });
});
