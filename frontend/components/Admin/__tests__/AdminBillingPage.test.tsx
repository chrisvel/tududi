import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import AdminBillingPage from '../AdminBillingPage';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, fallback?: any) => {
            const template =
                typeof fallback === 'string'
                    ? fallback
                    : (fallback?.defaultValue ?? key);
            const vars = typeof fallback === 'object' ? fallback : {};
            return Object.keys(vars).reduce(
                (out, name) => out.replace(`{{${name}}}`, String(vars[name])),
                template
            );
        },
    }),
}));

const toast = { showErrorToast: jest.fn(), showSuccessToast: jest.fn() };
jest.mock('../../Shared/ToastContext', () => ({
    useToast: () => toast,
}));

const fetchAdminBilling = jest.fn();
const fetchAdminSubscriptions = jest.fn();
jest.mock('../../../utils/adminBillingService', () => ({
    fetchAdminBilling: (...args: any[]) => fetchAdminBilling(...args),
    fetchAdminSubscriptions: () => fetchAdminSubscriptions(),
    setPlanOverride: jest.fn(),
    clearPlanOverride: jest.fn(),
    syncAccountFromProvider: jest.fn(),
}));

const account = (overrides: Record<string, unknown>) => ({
    user_id: 1,
    email: 'a@example.com',
    name: null,
    plan: 'free',
    status: 'none',
    trial_ends_at: null,
    current_period_end: null,
    cancel_at_period_end: false,
    override_plan: null,
    override_expires_at: null,
    provider: null,
    provider_customer_id: null,
    provider_subscription_id: null,
    ai_requests_this_month: 0,
    ai_tokens_this_month: 0,
    access: 'free',
    trial_days_left: null,
    read_only_until: null,
    ...overrides,
});

const subscription = (overrides: Record<string, unknown>) => ({
    provider: 'paddle',
    subscription_id: 'sub_1',
    customer_id: 'ctm_1',
    email: 'payer@example.com',
    name: 'Payer',
    status: 'active',
    plan: 'pro',
    interval: 'month',
    amount: 500,
    currency: 'EUR',
    started_at: '2026-11-25T10:00:00.000Z',
    next_billed_at: '2026-12-25T10:00:00.000Z',
    ends_at: null,
    cancel_at_period_end: false,
    paying: true,
    user_id: 1,
    user_email: 'payer@example.com',
    user_name: 'Payer',
    ...overrides,
});

describe('Admin billing page', () => {
    beforeEach(() => {
        fetchAdminSubscriptions.mockReset();
        fetchAdminSubscriptions.mockResolvedValue({
            paying_count: 2,
            monthly_totals: [{ currency: 'EUR', amount: 917 }],
            subscriptions: [
                subscription({}),
                subscription({
                    subscription_id: 'sub_2',
                    email: 'yearly@example.com',
                    user_email: 'yearly@example.com',
                    interval: 'year',
                    amount: 5000,
                }),
                subscription({
                    subscription_id: 'sub_3',
                    status: 'canceled',
                    paying: false,
                    ends_at: '2026-11-28T00:00:00.000Z',
                }),
            ],
        });
        fetchAdminBilling.mockReset();
        fetchAdminBilling.mockResolvedValue({
            summary: [],
            on_trial: 1,
            total: 2,
            accounts: [
                account({
                    user_id: 1,
                    access: 'trial',
                    trial_ends_at: '2026-10-18T00:00:00.000Z',
                    trial_days_left: 12,
                }),
                account({
                    user_id: 2,
                    email: 'b@example.com',
                    read_only_until: '2026-11-01T00:00:00.000Z',
                }),
            ],
        });
    });

    it('marks trial accounts with the days left, and ended ones', async () => {
        render(<AdminBillingPage />);
        expect(
            await screen.findByTestId('admin-billing-trial-1')
        ).toHaveTextContent('12 days left');
        expect(
            screen.getByTestId('admin-billing-trial-ended-2')
        ).toHaveTextContent('Trial ended');
        expect(screen.getByText('On trial').nextSibling).toHaveTextContent('1');
    });

    it('filters to trials', async () => {
        render(<AdminBillingPage />);
        await screen.findByTestId('admin-billing-trial-1');
        fireEvent.click(screen.getByTestId('admin-billing-trials-only'));
        await waitFor(() =>
            expect(fetchAdminBilling).toHaveBeenLastCalledWith('', 1, 'trial')
        );
    });

    it('lists paying customers with billing interval, and hides cancelled ones', async () => {
        render(<AdminBillingPage />);
        const yearly = await screen.findByTestId('admin-subscription-sub_2');
        expect(yearly).toHaveTextContent('yearly@example.com');
        expect(yearly).toHaveTextContent('Yearly');
        expect(yearly).toHaveTextContent('50');
        expect(
            screen.getByTestId('admin-subscription-sub_1')
        ).toHaveTextContent('Monthly');
        expect(
            screen.getByTestId('admin-subscriptions-summary')
        ).toHaveTextContent('2 paying');
        expect(screen.queryByTestId('admin-subscription-sub_3')).toBeNull();

        fireEvent.click(screen.getByTestId('admin-subscriptions-show-ended'));
        expect(
            screen.getByTestId('admin-subscription-sub_3')
        ).toBeInTheDocument();
    });
});
