import { DEFAULT_SHORTCUTS, formatShortcutDisplay } from '../keyboardShortcutsService';

const setPlatform = (platform: string) => {
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
};

describe('formatShortcutDisplay', () => {
    it('uses Mac key names on a Mac', () => {
        setPlatform('MacIntel');
        expect(formatShortcutDisplay(DEFAULT_SHORTCUTS[1])).toBe('Option + Shift + T');
    });

    it('uses Alt elsewhere', () => {
        setPlatform('Win32');
        expect(formatShortcutDisplay(DEFAULT_SHORTCUTS[1])).toBe('Alt + Shift + T');
    });
});
