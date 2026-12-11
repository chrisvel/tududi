import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import SidebarInsights from '../SidebarInsights';
import { useStore } from '../../../store/useStore';

let aiAllowed = true;

jest.mock('../../../hooks/useTrialStatus', () => ({
    useAiAllowed: () => aiAllowed,
}));

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, fallback?: any) =>
            typeof fallback === 'string' ? fallback : key,
    }),
}));

const location = {
    pathname: '/today',
    search: '',
    hash: '',
    state: null,
    key: 'k',
} as any;

describe('SidebarInsights', () => {
    beforeEach(() => {
        localStorage.setItem('insightsSidebarCollapsed', 'false');
        aiAllowed = true;
        useStore.setState((state: any) => ({
            userSettingsStore: {
                ...state.userSettingsStore,
                aiAssistantEnabled: true,
            },
        }));
    });

    afterEach(() => {
        localStorage.clear();
    });

    it('links Daily Brief next to Productivity Assistant and Reports', () => {
        const handleNavClick = jest.fn();
        render(
            <SidebarInsights
                handleNavClick={handleNavClick}
                location={location}
            />
        );

        expect(screen.getByText('Productivity Assistant')).toBeInTheDocument();
        expect(screen.getByText('Reports')).toBeInTheDocument();

        fireEvent.click(screen.getByText('Daily Brief'));

        expect(handleNavClick).toHaveBeenCalledWith(
            '/insights/daily-brief',
            'Daily Brief',
            expect.anything()
        );
    });

    it('hides Daily Brief when the AI assistant is turned off', () => {
        useStore.setState((state: any) => ({
            userSettingsStore: {
                ...state.userSettingsStore,
                aiAssistantEnabled: false,
            },
        }));

        render(
            <SidebarInsights handleNavClick={jest.fn()} location={location} />
        );

        expect(screen.getByText('Productivity Assistant')).toBeInTheDocument();
        expect(screen.getByText('Reports')).toBeInTheDocument();
        expect(screen.queryByText('Daily Brief')).toBeNull();
    });

    it('hides Daily Brief when AI is locked for the account', () => {
        aiAllowed = false;

        render(
            <SidebarInsights handleNavClick={jest.fn()} location={location} />
        );

        expect(screen.getByText('Reports')).toBeInTheDocument();
        expect(screen.queryByText('Daily Brief')).toBeNull();
    });
});
