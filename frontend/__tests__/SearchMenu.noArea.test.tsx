import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import SearchMenu from '../components/UniversalSearch/SearchMenu';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, fallback?: string) => fallback ?? key,
    }),
}));

jest.mock('../components/Shared/ToastContext', () => ({
    useToast: () => ({
        showSuccessToast: jest.fn(),
        showErrorToast: jest.fn(),
    }),
}));

jest.mock('../components/UniversalSearch/SearchResults', () => ({
    __esModule: true,
    default: ({ selectedExtras }: any) => (
        <span data-testid="extras">{selectedExtras.join(',')}</span>
    ),
}));

describe('SearchMenu no area filter', () => {
    beforeEach(() => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => [],
        }) as jest.Mock;
    });

    it('can be combined with has no Project', async () => {
        await act(async () => {
            render(
                <MemoryRouter>
                    <SearchMenu
                        searchQuery=""
                        selectedFilters={['Task']}
                        onFilterToggle={jest.fn()}
                        onClose={jest.fn()}
                    />
                </MemoryRouter>
            );
        });
        fireEvent.click(screen.getByText('search.criteria'));

        fireEvent.click(screen.getByText('search.extrasFilter.hasNoProject'));
        fireEvent.click(screen.getByText('search.extrasFilter.hasNoArea'));

        expect(screen.getByTestId('extras').textContent).toBe(
            'no_project,no_area'
        );
    });
});
