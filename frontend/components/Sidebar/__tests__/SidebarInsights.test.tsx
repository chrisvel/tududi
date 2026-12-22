import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import SidebarInsights from '../SidebarInsights';
import { useStore } from '../../../store/useStore';

let aiAllowed = true;

jest.mock('../../../hooks/useTrialStatus', () => {
    const ReactActual = jest.requireActual('react');
    return {
        useAiAllowed: () => {
            ReactActual.useState(null);
            return aiAllowed;
        },
    };
});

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

    it('keeps hook order stable when the AI assistant is toggled on while mounted', () => {
        useStore.setState((state: any) => ({
            userSettingsStore: {
                ...state.userSettingsStore,
                aiAssistantEnabled: false,
            },
        }));

        render(
            <SidebarInsights handleNavClick={jest.fn()} location={location} />
        );
        expect(screen.queryByText('Daily Brief')).toBeNull();

        act(() => {
            useStore.setState((state: any) => ({
                userSettingsStore: {
                    ...state.userSettingsStore,
                    aiAssistantEnabled: true,
                },
            }));
        });

        expect(screen.getByText('Daily Brief')).toBeInTheDocument();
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
