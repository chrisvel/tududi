import {
    COLOR_THEMES,
    DEFAULT_COLOR_THEME,
    type ColorThemeId,
} from '../constants/colorThemes';

const STORAGE_KEY = 'colorTheme';

export const resolveColorTheme = (value: unknown): ColorThemeId =>
    COLOR_THEMES.find((theme) => theme.id === value)?.id ?? DEFAULT_COLOR_THEME;

// Kept in the browser as well as on the account, so the first paint already
// has the right colours.
export const applyColorTheme = (value: unknown): void => {
    const id = resolveColorTheme(value);
    document.documentElement.dataset.theme = id;
    localStorage.setItem(STORAGE_KEY, id);

    const { browserColor } = COLOR_THEMES.find((theme) => theme.id === id)!;
    document
        .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
        .forEach((meta) => {
            meta.content = meta.media.includes('dark')
                ? browserColor.dark
                : browserColor.light;
        });
};

export const applyStoredColorTheme = (): void =>
    applyColorTheme(localStorage.getItem(STORAGE_KEY));
