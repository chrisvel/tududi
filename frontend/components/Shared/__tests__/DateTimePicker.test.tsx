import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import DateTimePicker from '../DateTimePicker';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, fallback?: any) =>
            typeof fallback === 'string' ? fallback : key,
        i18n: { language: 'en' },
    }),
}));

jest.mock('../../../utils/localeUtils', () => ({
    resolveUserLocale: () => 'en-US',
}));

jest.mock('../../../utils/profileService', () => ({
    getFirstDayOfWeek: jest.fn().mockResolvedValue(1),
    getLocaleFirstDayOfWeek: jest.fn().mockReturnValue(1),
}));

describe('DateTimePicker shortcuts', () => {
    beforeEach(() => {
        jest.useFakeTimers({ now: new Date(2026, 9, 28, 16, 10) }); // Wednesday
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const open = (value: string, onChange: jest.Mock) => {
        render(<DateTimePicker value={value} onChange={onChange} />);
        fireEvent.click(screen.getAllByRole('button')[0]);
    };

    it('sets a whole-day date at local midnight when empty', () => {
        const onChange = jest.fn();
        open('', onChange);

        fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));

        expect(onChange).toHaveBeenCalledWith(
            new Date(2026, 9, 29, 0, 0).toISOString()
        );
        expect(
            screen.queryByRole('button', { name: 'Weekend' })
        ).not.toBeInTheDocument();
    });

    it('keeps the time of an existing value', () => {
        const onChange = jest.fn();
        open(new Date(2026, 9, 20, 9, 30).toISOString(), onChange);

        fireEvent.click(screen.getByRole('button', { name: 'Weekend' }));

        expect(onChange).toHaveBeenCalledWith(
            new Date(2026, 9, 31, 9, 30).toISOString()
        );
    });
});

describe('DateTimePicker month navigation', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it.each([
        ['back', new Date(2026, 11, 31), 'December 2026', 'November 2026'],
        ['forward', new Date(2027, 0, 31), 'January 2027', 'February 2027'],
    ])('does not skip a month on the 31st going %s', (way, now, from, to) => {
        jest.useFakeTimers({ now });
        render(<DateTimePicker value="" onChange={jest.fn()} />);
        fireEvent.click(screen.getAllByRole('button')[0]);

        const header = screen.getByText(from).parentElement as HTMLElement;
        const buttons = header.querySelectorAll('button');
        fireEvent.click(buttons[way === 'back' ? 0 : 1]);

        expect(screen.getByText(to)).toBeInTheDocument();
    });
});
