import { handleAuthResponse, getPostHeadersWithCsrf } from './authUtils';
import { getApiPath } from '../config/paths';
import type { BillingStatus } from '../entities/Billing';

export interface AdminBillingAccount {
    user_id: number;
    email: string;
    name?: string | null;
    plan: string;
    status: string;
    trial_ends_at: string | null;
    current_period_end: string | null;
    cancel_at_period_end: boolean;
    override_plan: string | null;
    override_expires_at: string | null;
    provider: string | null;
    provider_customer_id: string | null;
    provider_subscription_id: string | null;
    ai_requests_this_month: number;
    ai_tokens_this_month: number;
    // What the account's access resolves to: trial, subscription, override,
    // grace or free.
    access: string;
    // While the trial runs, the days left (a started day counts).
    trial_days_left: number | null;
    // After an unpaid trial: read-only until this date, then deleted.
    read_only_until: string | null;
}

export interface AdminBillingSummaryRow {
    plan: string;
    status: string;
    count: number;
}

export interface AdminBillingList {
    summary: AdminBillingSummaryRow[];
    on_trial: number;
    total: number;
    accounts: AdminBillingAccount[];
}

export interface AdminBillingDetail {
    user: { id: number; email: string; name?: string | null };
    status: BillingStatus;
    account: Record<string, unknown> | null;
}

export const fetchAdminBilling = async (
    q = '',
    page = 1,
    filter?: 'trial'
): Promise<AdminBillingList> => {
    const params = new URLSearchParams({ page: String(page) });
    if (q) params.set('q', q);
    if (filter) params.set('filter', filter);
    const response = await fetch(getApiPath(`admin/billing?${params}`), {
        credentials: 'include',
        headers: { Accept: 'application/json' },
    });
    await handleAuthResponse(response, 'Failed to load billing accounts.');
    return response.json();
};

export const setPlanOverride = async (
    userId: number,
    payload: { plan: string; expires_at?: string | null; reason?: string }
): Promise<AdminBillingDetail> => {
    const response = await fetch(
        getApiPath(`admin/billing/${userId}/override`),
        {
            method: 'PUT',
            credentials: 'include',
            headers: await getPostHeadersWithCsrf(),
            body: JSON.stringify(payload),
        }
    );
    await handleAuthResponse(response, 'Failed to set the plan override.');
    return response.json();
};

export const clearPlanOverride = async (
    userId: number
): Promise<AdminBillingDetail> => {
    const response = await fetch(
        getApiPath(`admin/billing/${userId}/override`),
        {
            method: 'DELETE',
            credentials: 'include',
            headers: await getPostHeadersWithCsrf(),
        }
    );
    await handleAuthResponse(response, 'Failed to clear the plan override.');
    return response.json();
};

export const syncAccountFromProvider = async (
    userId: number
): Promise<AdminBillingDetail> => {
    const response = await fetch(getApiPath(`admin/billing/${userId}/sync`), {
        method: 'POST',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
    });
    await handleAuthResponse(
        response,
        'Failed to sync from the payment provider.'
    );
    return response.json();
};

export interface AdminSubscription {
    provider: string;
    subscription_id: string;
    customer_id: string | null;
    email: string | null;
    name: string | null;
    status: string;
    plan: string | null;
    interval: 'month' | 'year' | string | null;
    // Price per billing period in the currency's smallest unit (cents).
    amount: number;
    currency: string | null;
    started_at: string | null;
    next_billed_at: string | null;
    ends_at: string | null;
    cancel_at_period_end: boolean;
    paying: boolean;
    user_id: number | null;
    user_email: string | null;
    user_name: string | null;
}

export interface AdminSubscriptionList {
    subscriptions: AdminSubscription[];
    paying_count: number;
    // Monthly recurring revenue per currency, in cents (yearly / 12).
    monthly_totals: { currency: string; amount: number }[];
}

export const fetchAdminSubscriptions =
    async (): Promise<AdminSubscriptionList> => {
        const response = await fetch(
            getApiPath('admin/billing/subscriptions'),
            {
                credentials: 'include',
                headers: { Accept: 'application/json' },
            }
        );
        await handleAuthResponse(response, 'Failed to load subscriptions.');
        return response.json();
    };
