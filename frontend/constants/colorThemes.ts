// Colour themes a user can pick on the Appearance page. The colours live in
// tailwind.palettes.js under the same ids.
export type ColorThemeId = 'classic' | 'sage' | 'clay' | 'mulberry';

export interface ColorTheme {
    id: ColorThemeId;
    name: string;
    // The page colour behind the top bar, for the browser's own chrome.
    browserColor: { light: string; dark: string };
}

export const DEFAULT_COLOR_THEME: ColorThemeId = 'classic';

export const COLOR_THEMES: ColorTheme[] = [
    {
        id: 'classic',
        name: 'Classic',
        browserColor: { light: '#f3f4f6', dark: '#1f2937' },
    },
    {
        id: 'sage',
        name: 'Sage',
        browserColor: { light: '#edf3f0', dark: '#17302c' },
    },
    {
        id: 'clay',
        name: 'Clay',
        browserColor: { light: '#f3eeea', dark: '#2e241d' },
    },
    {
        id: 'mulberry',
        name: 'Mulberry',
        browserColor: { light: '#f3eef0', dark: '#2d2229' },
    },
];

// For inline styles, where a Tailwind class cannot be used.
export const ACCENT_COLOR = 'rgb(var(--tt-blue-500))';
