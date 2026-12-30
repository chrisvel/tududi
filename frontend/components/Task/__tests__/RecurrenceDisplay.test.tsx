import React from 'react';
import { render, screen } from '@testing-library/react';
import RecurrenceDisplay from '../RecurrenceDisplay';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (_key: string, fallback?: string) => fallback ?? _key,
    }),
}));

jest.mock('../../../utils/profileService', () => ({
    getFirstDayOfWeek: jest.fn(() => new Promise(() => {})),
    getLocaleFirstDayOfWeek: jest.fn(() => 1),
}));

describe('RecurrenceDisplay', () => {
    // Fails west of UTC (TZ=America/New_York) if the date is read in local time.
    it('shows the stored end day in any timezone', () => {
        render(
            <RecurrenceDisplay
                recurrenceType="daily"
                recurrenceInterval={1}
                recurrenceEndDate="2030-04-10T00:00:00.000Z"
            />
        );

        const endDay = new Date(2030, 3, 10).toLocaleDateString();
        expect(screen.getByText(`Until ${endDay}`)).toBeInTheDocument();
    });
});
