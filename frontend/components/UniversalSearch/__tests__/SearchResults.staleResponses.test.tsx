import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import SearchResults from '../SearchResults';
import { searchUniversal } from '../../../utils/searchService';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string) => key,
    }),
}));

jest.mock('../../../utils/focus', () => ({
    useFocus: () => null,
    focusKey: () => '',
    focusScopeParams: () => ({}),
}));

jest.mock('../../../utils/searchService', () => ({
    searchUniversal: jest.fn(),
}));

const mockSearchUniversal = searchUniversal as jest.MockedFunction<
    typeof searchUniversal
>;

interface Deferred {
    promise: Promise<any>;
    resolve: (value: any) => void;
}

const deferred = (): Deferred => {
    let resolve!: (value: any) => void;
    const promise = new Promise<any>((res) => {
        resolve = res;
    });
    return { promise, resolve };
};

const result = (name: string) => ({
    type: 'Task' as const,
    id: 1,
    name,
});

const props = (searchQuery: string, selectedFilters: string[] = ['Task']) => ({
    searchQuery,
    selectedFilters,
    selectedPriority: null,
    selectedStatus: null,
    selectedDue: null,
    selectedDefer: null,
    selectedTags: [],
    selectedExtras: [],
    onClose: jest.fn(),
});

const renderResults = (searchQuery: string, selectedFilters?: string[]) =>
    render(
        <MemoryRouter>
            <SearchResults {...props(searchQuery, selectedFilters)} />
        </MemoryRouter>
    );

const WAIT = { timeout: 3000 };

describe('SearchResults stale responses', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('keeps the newest results when the previous search resolves last', async () => {
        const apple = deferred();
        const banana = deferred();
        mockSearchUniversal
            .mockReturnValueOnce(apple.promise)
            .mockReturnValueOnce(banana.promise);

        const { rerender } = renderResults('Apple');
        await waitFor(
            () => expect(mockSearchUniversal).toHaveBeenCalledTimes(1),
            WAIT
        );

        rerender(
            <MemoryRouter>
                <SearchResults {...props('Banana')} />
            </MemoryRouter>
        );
        await waitFor(
            () => expect(mockSearchUniversal).toHaveBeenCalledTimes(2),
            WAIT
        );

        await act(async () => {
            banana.resolve({ results: [result('Banana task')] });
            await banana.promise;
        });
        expect(await screen.findByText('Banana task')).toBeInTheDocument();

        await act(async () => {
            apple.resolve({ results: [result('Apple task')] });
            await apple.promise;
        });

        expect(screen.getByText('Banana task')).toBeInTheDocument();
        expect(screen.queryByText('Apple task')).not.toBeInTheDocument();
    });

    it('ignores an older search that resolves while the newest is still loading', async () => {
        const apple = deferred();
        const banana = deferred();
        mockSearchUniversal
            .mockReturnValueOnce(apple.promise)
            .mockReturnValueOnce(banana.promise);

        const { rerender } = renderResults('Apple');
        await waitFor(
            () => expect(mockSearchUniversal).toHaveBeenCalledTimes(1),
            WAIT
        );

        rerender(
            <MemoryRouter>
                <SearchResults {...props('Banana')} />
            </MemoryRouter>
        );
        await waitFor(
            () => expect(mockSearchUniversal).toHaveBeenCalledTimes(2),
            WAIT
        );

        await act(async () => {
            apple.resolve({ results: [result('Apple task')] });
            await apple.promise;
        });

        expect(screen.queryByText('Apple task')).not.toBeInTheDocument();
        expect(screen.getByTestId('search-loading')).toBeInTheDocument();

        await act(async () => {
            banana.resolve({ results: [result('Banana task')] });
            await banana.promise;
        });
        expect(await screen.findByText('Banana task')).toBeInTheDocument();
    });

    it('does not restore results or stay loading after the query is cleared', async () => {
        const apple = deferred();
        mockSearchUniversal.mockReturnValueOnce(apple.promise);

        const { rerender } = renderResults('Apple');
        await waitFor(
            () => expect(mockSearchUniversal).toHaveBeenCalledTimes(1),
            WAIT
        );

        rerender(
            <MemoryRouter>
                <SearchResults {...props('', [])} />
            </MemoryRouter>
        );

        expect(
            await screen.findByTestId('search-empty', {}, WAIT)
        ).toBeInTheDocument();
        expect(screen.queryByTestId('search-loading')).not.toBeInTheDocument();

        await act(async () => {
            apple.resolve({ results: [result('Apple task')] });
            await apple.promise;
        });

        expect(screen.queryByText('Apple task')).not.toBeInTheDocument();
        expect(screen.getByTestId('search-empty')).toBeInTheDocument();
    });
});
