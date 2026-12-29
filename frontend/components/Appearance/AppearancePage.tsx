import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    SunIcon,
    MoonIcon,
    ComputerDesktopIcon,
    PhotoIcon,
    NoSymbolIcon,
} from '@heroicons/react/24/outline';
import { CheckCircleIcon } from '@heroicons/react/24/solid';
import { useStore } from '../../store/useStore';
import { useToast } from '../Shared/ToastContext';
import { updateUiSettings } from '../../utils/profileService';
import { applyColorTheme, resolveColorTheme } from '../../utils/colorTheme';
import { COLOR_THEMES, type ColorThemeId } from '../../constants/colorThemes';
import {
    CONTENT_BACKGROUNDS,
    contentBackgroundUrl,
} from '../../constants/contentBackgrounds';

type Mode = 'light' | 'dark' | 'system';

interface AppearanceChange {
    theme?: Mode;
    colorTheme?: ColorThemeId;
    contentBackground?: string | null;
}

interface AppearancePageProps {
    isDarkMode: boolean;
    setAppearance: (mode: Mode) => void;
}

// The mode in use on this browser, which the sidebar toggle can change too.
const currentMode = (): Mode => {
    const stored = localStorage.getItem('isDarkMode');
    if (stored === null) return 'system';
    return stored === 'true' ? 'dark' : 'light';
};

interface BackgroundCardProps {
    label: string;
    caption?: string;
    imageUrl?: string;
    selected: boolean;
    onSelect: () => void;
}

const BackgroundCard: React.FC<BackgroundCardProps> = ({
    label,
    caption,
    imageUrl,
    selected,
    onSelect,
}) => (
    <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="group text-left focus:outline-none"
    >
        <div
            className={`relative aspect-[16/10] overflow-hidden rounded-md bg-gray-100 dark:bg-gray-800 transition-shadow ${
                selected
                    ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-white dark:ring-offset-gray-900'
                    : 'group-focus-visible:ring-2 group-focus-visible:ring-blue-400'
            }`}
        >
            {imageUrl ? (
                <img
                    src={imageUrl}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
            ) : (
                <NoSymbolIcon className="absolute inset-0 m-auto h-5 w-5 text-gray-400 dark:text-gray-500" />
            )}
            {selected && (
                <CheckCircleIcon className="absolute top-1 right-1 h-4 w-4 text-white drop-shadow" />
            )}
        </div>
        <p className="mt-1 text-xs font-medium text-gray-800 dark:text-gray-200 truncate">
            {label}
        </p>
        {caption && (
            <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                {caption}
            </p>
        )}
    </button>
);

interface ThemeCardProps {
    id: ColorThemeId;
    name: string;
    selected: boolean;
    onSelect: () => void;
}

// A small drawing of the app. data-theme gives the drawing its own theme's
// colours whatever the page around it uses.
const ThemeCard: React.FC<ThemeCardProps> = ({
    id,
    name,
    selected,
    onSelect,
}) => (
    <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="group text-left focus:outline-none"
    >
        <div
            className={`rounded-md transition-shadow ${
                selected
                    ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-white dark:ring-offset-gray-900'
                    : 'group-focus-visible:ring-2 group-focus-visible:ring-blue-400'
            }`}
        >
            <div
                data-theme={id}
                aria-hidden="true"
                className="flex aspect-[16/10] gap-1.5 overflow-hidden rounded-md bg-gray-200 dark:bg-gray-900 p-1.5"
            >
                <div className="w-1/4 space-y-1.5 pt-1.5">
                    <div className="h-1.5 rounded-full bg-gray-900 dark:bg-gray-100" />
                    <div className="h-1.5 w-3/4 rounded-full bg-gray-400" />
                    <div className="h-1.5 w-3/4 rounded-full bg-gray-400" />
                </div>
                <div className="flex-1 space-y-1.5 rounded bg-gray-100 dark:bg-gray-800 p-2">
                    <div className="ml-auto h-2.5 w-1/4 rounded-full bg-blue-500" />
                    <div className="space-y-1.5 rounded bg-white dark:bg-gray-900 p-2">
                        <div className="h-1.5 w-3/4 rounded-full bg-gray-700 dark:bg-gray-300" />
                        <div className="h-1.5 w-1/2 rounded-full bg-gray-300 dark:bg-gray-600" />
                        <div className="h-1.5 w-1/3 rounded-full bg-current text-blue-600 dark:text-blue-400" />
                    </div>
                </div>
            </div>
        </div>
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-gray-800 dark:text-gray-200">
            {name}
            {selected && <CheckCircleIcon className="h-4 w-4 text-blue-500" />}
        </p>
    </button>
);

const AppearancePage: React.FC<AppearancePageProps> = ({
    isDarkMode,
    setAppearance,
}) => {
    const { t } = useTranslation();
    const { showErrorToast } = useToast();
    const contentBackground = useStore(
        (state) => state.userSettingsStore.contentBackground
    );
    const setContentBackground = useStore(
        (state) => state.userSettingsStore.setContentBackground
    );
    const [mode, setMode] = useState<Mode>(currentMode);
    const [colorTheme, setColorTheme] = useState<ColorThemeId>(() =>
        resolveColorTheme(document.documentElement.dataset.theme)
    );
    const saves = useRef<Promise<void>>(Promise.resolve());
    const latest = useRef<AppearanceChange | null>(null);

    useEffect(() => setMode(currentMode()), [isDarkMode]);

    const show = (next: AppearanceChange) => {
        if (next.theme) {
            setAppearance(next.theme);
            setMode(next.theme);
        }
        if (next.colorTheme) {
            applyColorTheme(next.colorTheme);
            setColorTheme(next.colorTheme);
        }
        if (next.contentBackground !== undefined) {
            setContentBackground(next.contentBackground);
        }
    };

    // Choices show and save on click. Saves run one after another, so quick
    // clicks end on the last one.
    const change = (next: AppearanceChange) => {
        const previous: AppearanceChange = {
            ...(next.theme && { theme: mode }),
            ...(next.colorTheme && { colorTheme }),
            ...(next.contentBackground !== undefined && { contentBackground }),
        };

        show(next);
        latest.current = next;
        saves.current = saves.current.then(async () => {
            try {
                await updateUiSettings({ appearance: { ...next } });
            } catch {
                if (latest.current === next) show(previous);
                showErrorToast(
                    t('profile.errorMessage', 'Failed to update profile')
                );
            }
        });
    };

    const modes = [
        {
            id: 'light' as const,
            label: t('profile.lightMode', 'Light'),
            Icon: SunIcon,
        },
        {
            id: 'dark' as const,
            label: t('profile.darkMode', 'Dark'),
            Icon: MoonIcon,
        },
        {
            id: 'system' as const,
            label: t('profile.systemMode', 'System'),
            Icon: ComputerDesktopIcon,
        },
    ];

    return (
        <div className="w-full px-4 sm:px-6 lg:px-8 pt-4 pb-8">
            <div className="w-full max-w-7xl mx-auto">
                <h2 className="mb-8 text-2xl font-light">
                    {t('profile.appearance', 'Appearance')}
                </h2>
                <div className="rounded-2xl bg-white dark:bg-gray-900 p-5 sm:p-8">
                    {/* Theme */}
                    <div className="mb-8">
                        <h4 className="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4">
                            {t('profile.theme', 'Theme')}
                        </h4>
                        <div
                            className="grid grid-cols-2 sm:grid-cols-4 gap-4"
                            data-testid="color-theme-cards"
                        >
                            {COLOR_THEMES.map((theme) => (
                                <ThemeCard
                                    key={theme.id}
                                    id={theme.id}
                                    name={theme.name}
                                    selected={colorTheme === theme.id}
                                    onSelect={() =>
                                        change({ colorTheme: theme.id })
                                    }
                                />
                            ))}
                        </div>
                    </div>

                    {/* Light, dark or system */}
                    <div className="mb-8">
                        <h4 className="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4">
                            {t('profile.colorMode', 'Mode')}
                        </h4>
                        <div className="inline-flex rounded-md border border-gray-300 dark:border-gray-600 overflow-hidden">
                            {modes.map(({ id, label, Icon }, index) => (
                                <button
                                    key={id}
                                    type="button"
                                    onClick={() => change({ theme: id })}
                                    aria-pressed={mode === id}
                                    className={`flex items-center justify-center px-5 max-sm:px-3 py-2 text-sm font-medium transition-colors ${
                                        index > 0
                                            ? 'border-l border-gray-300 dark:border-gray-600'
                                            : ''
                                    } ${
                                        mode === id
                                            ? 'bg-blue-500 text-white'
                                            : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-600'
                                    }`}
                                >
                                    <Icon className="h-4 w-4 mr-2" />
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Background */}
                    <div>
                        <h4 className="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2 flex items-center gap-2">
                            <PhotoIcon className="w-4 h-4" />
                            {t('profile.contentBackground', 'Background')}
                        </h4>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                            {t(
                                'profile.contentBackgroundDescription',
                                'Show a photo behind the main content area. Photos come from Unsplash and are credited to their photographers.'
                            )}
                        </p>
                        <div
                            className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-3"
                            data-testid="content-background-cards"
                        >
                            <BackgroundCard
                                label={t(
                                    'profile.contentBackgroundNone',
                                    'None'
                                )}
                                selected={!contentBackground}
                                onSelect={() =>
                                    change({ contentBackground: null })
                                }
                            />
                            {CONTENT_BACKGROUNDS.map((bg) => (
                                <BackgroundCard
                                    key={bg.id}
                                    label={bg.name}
                                    caption={bg.photographer}
                                    imageUrl={contentBackgroundUrl(bg, 'thumb')}
                                    selected={contentBackground === bg.id}
                                    onSelect={() =>
                                        change({ contentBackground: bg.id })
                                    }
                                />
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default AppearancePage;
