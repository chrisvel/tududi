import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import PomodoroTimer from '../PomodoroTimer';
import {
    playPomodoroAlarm,
    primePomodoroAlert,
    showPomodoroNotification,
} from '../../../utils/pomodoroAlert';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../../../utils/pomodoroAlert', () => ({
    playPomodoroAlarm: jest.fn(),
    primePomodoroAlert: jest.fn(),
    showPomodoroNotification: jest.fn().mockResolvedValue(undefined),
}));

describe('PomodoroTimer', () => {
    beforeEach(() => {
        localStorage.clear();
        jest.clearAllMocks();
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('ends on time from the clock and sounds the alarm with a notification', () => {
        const { container } = render(<PomodoroTimer />);
        fireEvent.click(container.firstChild as HTMLElement);
        fireEvent.click(screen.getByLabelText('pomodoro.play'));
        expect(primePomodoroAlert).toHaveBeenCalledTimes(1);

        // A background tab may run only a few ticks; the clock still counts
        act(() => {
            jest.setSystemTime(new Date('2026-12-09T10:25:00Z'));
            jest.advanceTimersByTime(1000);
        });

        expect(screen.getByText('00:00')).toBeInTheDocument();
        expect(screen.getByText(/pomodoro.complete$/)).toBeInTheDocument();
        expect(playPomodoroAlarm).toHaveBeenCalledTimes(1);
        expect(showPomodoroNotification).toHaveBeenCalledWith(
            'pomodoro.complete',
            'pomodoro.completeMessage'
        );
    });

    it('shows the time left while it runs', () => {
        const { container } = render(<PomodoroTimer />);
        fireEvent.click(container.firstChild as HTMLElement);
        fireEvent.click(screen.getByLabelText('pomodoro.play'));

        act(() => {
            jest.setSystemTime(new Date('2026-12-09T10:09:59Z'));
            jest.advanceTimersByTime(1000);
        });

        expect(screen.getByText('15:00')).toBeInTheDocument();
        expect(playPomodoroAlarm).not.toHaveBeenCalled();
    });
});
