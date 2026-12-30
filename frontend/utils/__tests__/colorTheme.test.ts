import { applyColorTheme, applyStoredColorTheme } from '../colorTheme';
import { COLOR_THEMES } from '../../constants/colorThemes';
import { PALETTES } from '../../../tailwind.palettes';

describe('colorTheme', () => {
    beforeEach(() => {
        localStorage.clear();
        delete document.documentElement.dataset.theme;
    });

    it('has a palette for every theme on offer', () => {
        expect(COLOR_THEMES.map((theme) => theme.id)).toEqual(
            Object.keys(PALETTES)
        );
    });

    it('applies a theme and brings it back on the next load', () => {
        applyColorTheme('sage');
        expect(document.documentElement.dataset.theme).toBe('sage');

        delete document.documentElement.dataset.theme;
        applyStoredColorTheme();
        expect(document.documentElement.dataset.theme).toBe('sage');
    });

    it.each([undefined, null, 'gone'])('falls back to classic for %p', (id) => {
        applyColorTheme(id);
        expect(document.documentElement.dataset.theme).toBe('classic');
    });
});
