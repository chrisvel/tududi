import React from 'react';
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import AppearancePage from '../AppearancePage';
import { CONTENT_BACKGROUNDS } from '../../../constants/contentBackgrounds';
import { useStore } from '../../../store/useStore';
import { updateUiSettings } from '../../../utils/profileService';

jest.mock('react-i18next', () => {
    const t = (key: string, fallback?: any) =>
        typeof fallback === 'string' ? fallback : key;
    const value = { t };
    return { useTranslation: () => value };
});

jest.mock('../../../utils/profileService', () => ({
    updateUiSettings: jest.fn(),
}));

const showErrorToast = jest.fn();
jest.mock('../../Shared/ToastContext', () => ({
    useToast: () => ({ showErrorToast }),
}));

const save = updateUiSettings as jest.Mock;
const setAppearance = jest.fn();

const renderPage = (contentBackground: string | null = null) => {
    useStore
        .getState()
        .userSettingsStore.setContentBackground(contentBackground);
    render(<AppearancePage isDarkMode={false} setAppearance={setAppearance} />);
};

const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('AppearancePage', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        save.mockResolvedValue({ success: true });
        localStorage.setItem('isDarkMode', 'false');
        document.documentElement.dataset.theme = 'classic';
    });

    it('shows a card for None and for every photo, with None selected by default', () => {
        renderPage();

        expect(
            within(screen.getByTestId('content-background-cards')).getAllByRole(
                'button'
            )
        ).toHaveLength(CONTENT_BACKGROUNDS.length + 1);
        expect(button('None')).toHaveAttribute('aria-pressed', 'true');
    });

    it('shows each photo with its photographer and marks the chosen one', () => {
        renderPage('misty-forest');

        const card = button(/Misty Forest/);
        expect(card).toHaveAttribute('aria-pressed', 'true');
        expect(card).toHaveTextContent('Adrian Infernus');
        expect(card.querySelector('img')?.getAttribute('src')).toContain(
            'backgrounds/misty-forest-thumb.webp'
        );
        expect(button('None')).toHaveAttribute('aria-pressed', 'false');
    });

    it('applies and saves each choice on click', async () => {
        renderPage();

        fireEvent.click(button('Sage'));
        fireEvent.click(button('System'));
        fireEvent.click(button(/Blue Ink/));

        expect(document.documentElement.dataset.theme).toBe('sage');
        expect(setAppearance).toHaveBeenCalledWith('system');
        expect(button(/Blue Ink/)).toHaveAttribute('aria-pressed', 'true');
        await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
        expect(save.mock.calls.map(([settings]) => settings)).toEqual([
            { appearance: { colorTheme: 'sage' } },
            { appearance: { theme: 'system' } },
            { appearance: { contentBackground: 'blue-ink' } },
        ]);
    });

    it('goes back to the previous choice when saving fails', async () => {
        save.mockRejectedValue(new Error('offline'));
        renderPage();

        await act(async () => {
            fireEvent.click(button('Sage'));
        });

        await waitFor(() => expect(showErrorToast).toHaveBeenCalled());
        expect(document.documentElement.dataset.theme).toBe('classic');
        expect(button('Classic')).toHaveAttribute('aria-pressed', 'true');
    });
});
