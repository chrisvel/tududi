import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import HabitSettings, { settingsFromHabit } from '../HabitSettings';
import { Task } from '../../../entities/Task';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, fallback?: any) =>
            typeof fallback === 'string' ? fallback : key,
    }),
}));

jest.mock('../../../utils/dateUtils', () => ({
    getIntlLocale: () => 'en-US',
}));

const renderSettings = (habit: Partial<Task>) =>
    render(
        <HabitSettings
            values={settingsFromHabit({ name: 'Read', ...habit } as Task)}
            firstDayOfWeek={1}
            onChange={jest.fn()}
        />
    );

describe('HabitSettings', () => {
    it('gives a new habit without a color the default accent, so the day picker shows', () => {
        const { container } = renderSettings({ habit_color: null });
        const root = container.firstChild as HTMLElement;
        expect(root.style.getPropertyValue('--accent-light')).not.toBe('');
        expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(
            7
        );
    });

    it('follows the chosen habit color', () => {
        const { container } = renderSettings({ habit_color: 'blue' });
        const blue = (
            container.firstChild as HTMLElement
        ).style.getPropertyValue('--accent-light');
        const { container: other } = renderSettings({ habit_color: 'red' });
        expect(
            (other.firstChild as HTMLElement).style.getPropertyValue(
                '--accent-light'
            )
        ).not.toBe(blue);
    });
});
