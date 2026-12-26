import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import SubscriptionRequired from '../SubscriptionRequired';
import {
    fetchBillingCatalog,
    fetchBillingStatus,
} from '../../../utils/billingService';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, opts?: any) => {
            if (typeof opts === 'string') return opts;
            return (opts?.defaultValue || key).replace(
                /\{\{(\w+)\}\}/g,
                (_: string, name: string) => String(opts?.[name] ?? '')
            );
        },
    }),
}));

jest.mock('../../../utils/billingService', () => ({
    fetchBillingStatus: jest.fn(),
    fetchBillingCatalog: jest.fn(),
    goToCheckout: jest.fn(),
    syncCheckout: jest.fn(),
}));

const intervals = { month: true, year: true };

const setup = (next: unknown) => {
    (fetchBillingStatus as jest.Mock).mockResolvedValue({
        reason: 'trial',
        active: true,
        trial_ends_at: '2026-12-30T12:00:00Z',
        billing_configured: true,
        checkout_available: true,
        pricing: { currency: 'EUR', monthly: 5, annual: 50, next },
        intervals,
        plans_available: [
            { key: 'pro', seats: 1, intervals },
            { key: 'team_3', seats: 3, intervals },
        ],
    });
    (fetchBillingCatalog as jest.Mock).mockResolvedValue({
        plans: [{ key: 'pro', name: 'Pro' }],
        intervals,
    });
    render(
        <MemoryRouter>
            <SubscriptionRequired />
        </MemoryRouter>
    );
};

describe('SubscriptionRequired', () => {
    it('says the trial already has the AI assistant and a member', async () => {
        setup(null);
        expect(
            await screen.findByText(/It includes the AI assistant/)
        ).toHaveTextContent('one member you can add');
    });

    it('says Pro is for one person until a Team plan is picked', async () => {
        setup(null);
        expect(
            await screen.findByTestId('subscription-pro-seats')
        ).toHaveTextContent('Pro is for one person');
        fireEvent.change(screen.getByTestId('subscription-plan'), {
            target: { value: 'team_3' },
        });
        expect(screen.queryByTestId('subscription-pro-seats')).toBeNull();
    });

    it('announces a coming price rise', async () => {
        setup({ monthly: 7, annual: 70, from: '2027-01-01T00:00:00.000Z' });
        const note = await screen.findByTestId('subscription-next-price');
        expect(note).toHaveTextContent('2027');
        expect(note).toHaveTextContent('€7 a month or €70 a year');
    });

    it('says nothing about the price when no rise is coming', async () => {
        setup(null);
        await screen.findByTestId('subscription-pro-seats');
        expect(screen.queryByTestId('subscription-next-price')).toBeNull();
    });
});
