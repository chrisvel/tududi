import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import Calendar from '../Calendar';
import { updateTask } from '../../utils/tasksService';
import { fetchCalendarFeeds } from '../../utils/calendarFeedsService';

jest.mock('react-i18next', () => {
    const value = {
        t: (key: string, fallback?: unknown) =>
            typeof fallback === 'string' ? fallback : key,
        i18n: { language: 'en' },
    };
    return {
        useTranslation: () => value,
        initReactI18next: { type: '3rdParty', init: () => {} },
    };
});

jest.mock('../../i18n', () => ({ __esModule: true, default: {} }));

jest.mock('../Shared/ToastContext', () => ({
    useToast: () => ({ showErrorToast: jest.fn() }),
}));

jest.mock('../../utils/tasksService', () => ({ updateTask: jest.fn() }));
jest.mock('../../utils/calendarFeedsService');

// Each event is a button that drops itself on 2 October: on the day in the
// month view, on the 09:00 row in the week view.
jest.mock('../Calendar/CalendarMonthView', () => ({
    __esModule: true,
    default: ({ events, onEventDrop }: any) =>
        events.map((event: any) => (
            <button
                key={event.id}
                onClick={() => onEventDrop(event.id, new Date(2026, 9, 2))}
            >
                {`${event.title} ${event.start.toTimeString().slice(0, 5)}`}
            </button>
        )),
}));
jest.mock('../Calendar/CalendarWeekView', () => ({
    __esModule: true,
    default: ({ events, onEventDrop }: any) =>
        events.map((event: any) => (
            <button
                key={event.id}
                onClick={() => onEventDrop(event.id, new Date(2026, 9, 2), 9)}
            >
                {`${event.title} ${event.start.toTimeString().slice(0, 5)}`}
            </button>
        )),
}));

const tasks = [
    {
        id: 1,
        uid: 'timed',
        name: 'Dentist',
        due_date: '2026-09-24',
        due_time: '15:30',
        due_has_time: true,
    },
    {
        id: 2,
        uid: 'whole-day',
        name: 'Pay rent',
        due_date: '2026-09-24',
        due_time: null,
        due_has_time: false,
    },
    {
        id: 3,
        uid: 'deferred',
        name: 'Call back',
        due_date: null,
        defer_until: new Date(2026, 8, 24, 11, 15).toISOString(),
    },
];

const renderCalendar = () =>
    render(
        <MemoryRouter>
            <Calendar />
        </MemoryRouter>
    );

describe('Calendar due times', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (updateTask as jest.Mock).mockResolvedValue({});
        (fetchCalendarFeeds as jest.Mock).mockResolvedValue([]);
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ tasks }),
        }) as unknown as typeof fetch;
    });

    it('places a task at its due time, and a whole-day task at midnight', async () => {
        renderCalendar();

        expect(await screen.findByText('Dentist 15:30')).toBeInTheDocument();
        expect(screen.getByText('Pay rent 00:00')).toBeInTheDocument();
    });

    it('keeps the time when a task is dropped on another day', async () => {
        renderCalendar();

        fireEvent.click(await screen.findByText('Dentist 15:30'));
        fireEvent.click(screen.getByText('Pay rent 00:00'));
        fireEvent.click(screen.getByText('Call back 11:15'));

        await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(3));
        expect(updateTask).toHaveBeenCalledWith('timed', {
            due_date: '2026-10-02',
            due_time: '15:30',
        });
        expect(updateTask).toHaveBeenCalledWith('whole-day', {
            due_date: '2026-10-02',
            due_time: null,
        });
        expect(updateTask).toHaveBeenCalledWith('deferred', {
            defer_until: new Date(2026, 9, 2, 11, 15).toISOString(),
        });
    });

    it('saves the hour a task is dropped on', async () => {
        renderCalendar();
        await screen.findByText('Dentist 15:30');
        fireEvent.click(screen.getByText('calendar.week'));

        fireEvent.click(screen.getByText('Dentist 15:30'));

        await waitFor(() =>
            expect(updateTask).toHaveBeenCalledWith('timed', {
                due_date: '2026-10-02',
                due_time: '09:00',
            })
        );
        expect(screen.getByText('Dentist 09:00')).toBeInTheDocument();
    });
});
