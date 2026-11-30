import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowPathIcon } from '@heroicons/react/24/outline';
import {
    fetchAdminSubscriptions,
    AdminSubscription,
    AdminSubscriptionList,
} from '../../utils/adminBillingService';
import {
    ADMIN_TABLE_WRAPPER,
    SortHeader,
    useSortedRows,
} from './SortableTable';

const formatMoney = (cents: number, currency: string | null) => {
    if (!currency) return '';
    try {
        return new Intl.NumberFormat(undefined, {
            style: 'currency',
            currency,
        }).format(cents / 100);
    } catch {
        return `${(cents / 100).toFixed(2)} ${currency}`;
    }
};

const formatDate = (value: string | null) =>
    value ? new Date(value).toLocaleDateString() : '';

const time = (value: string | null) =>
    value ? new Date(value).getTime() : null;

// Every subscription at the payment provider, read live: who pays, for
// which plan, monthly or yearly, how much, since when and the next bill.
const AdminSubscriptionsTable: React.FC = () => {
    const { t } = useTranslation();
    const [data, setData] = useState<AdminSubscriptionList | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [showEnded, setShowEnded] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            setData(await fetchAdminSubscriptions());
        } catch (err: any) {
            setError(err.message || 'Failed to load subscriptions');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const all = data?.subscriptions ?? [];
    const rows = showEnded ? all : all.filter((s) => s.paying);
    const endedCount = all.length - (data?.paying_count ?? 0);

    const { sorted, sortKey, sortDir, toggle } =
        useSortedRows<AdminSubscription>(
            rows,
            {
                customer: (s) => s.user_email || s.email,
                plan: (s) => s.plan,
                interval: (s) => s.interval,
                amount: (s) => s.amount,
                started: (s) => time(s.started_at),
                next: (s) => time(s.next_billed_at),
                status: (s) => s.status,
            },
            { key: 'started', dir: 'desc' }
        );

    const intervalLabel = (interval: string | null) =>
        interval === 'year'
            ? t('admin.billing.subscriptions.yearly', 'Yearly')
            : interval === 'month'
              ? t('admin.billing.subscriptions.monthly', 'Monthly')
              : interval || '';

    const header = (column: string, label: string) => (
        <SortHeader
            column={column}
            label={label}
            sortKey={sortKey}
            sortDir={sortDir}
            onSort={toggle}
        />
    );

    return (
        <section className="mb-8" data-testid="admin-subscriptions">
            <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
                <div>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                        {t(
                            'admin.billing.subscriptions.title',
                            'Paying customers'
                        )}
                    </h2>
                    {data && (
                        <p
                            className="text-sm text-gray-500 dark:text-gray-400"
                            data-testid="admin-subscriptions-summary"
                        >
                            {t('admin.billing.subscriptions.summary', {
                                defaultValue: '{{count}} paying',
                                count: data.paying_count,
                            })}
                            {data.monthly_totals.map((m) => (
                                <span key={m.currency}>
                                    {' · '}
                                    {t('admin.billing.subscriptions.perMonth', {
                                        defaultValue: '{{amount}} a month',
                                        amount: formatMoney(
                                            m.amount,
                                            m.currency
                                        ),
                                    })}
                                    {' · '}
                                    {t('admin.billing.subscriptions.perYear', {
                                        defaultValue: '{{amount}} a year',
                                        amount: formatMoney(
                                            m.amount * 12,
                                            m.currency
                                        ),
                                    })}
                                </span>
                            ))}
                        </p>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    {endedCount > 0 && (
                        <button
                            type="button"
                            onClick={() => setShowEnded((on) => !on)}
                            aria-pressed={showEnded}
                            className={`px-3 py-1.5 rounded text-sm ${
                                showEnded
                                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-100'
                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700'
                            }`}
                            data-testid="admin-subscriptions-show-ended"
                        >
                            {t('admin.billing.subscriptions.showEnded', {
                                defaultValue: 'Show cancelled ({{count}})',
                                count: endedCount,
                            })}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={load}
                        disabled={loading}
                        title={t(
                            'admin.billing.subscriptions.refresh',
                            'Refresh'
                        )}
                        className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700"
                    >
                        <ArrowPathIcon
                            className={`w-5 h-5 text-gray-500 ${loading ? 'animate-spin' : ''}`}
                        />
                    </button>
                </div>
            </div>

            <div className={ADMIN_TABLE_WRAPPER}>
                <table className="min-w-full text-sm">
                    <thead className="bg-gray-50 dark:bg-gray-900 text-left text-gray-600 dark:text-gray-300">
                        <tr>
                            {header(
                                'customer',
                                t(
                                    'admin.billing.subscriptions.customer',
                                    'Customer'
                                )
                            )}
                            {header('plan', t('admin.billing.plan', 'Plan'))}
                            {header(
                                'interval',
                                t(
                                    'admin.billing.subscriptions.billing',
                                    'Billing'
                                )
                            )}
                            {header(
                                'amount',
                                t('admin.billing.subscriptions.price', 'Price')
                            )}
                            {header(
                                'started',
                                t('admin.billing.subscriptions.since', 'Since')
                            )}
                            {header(
                                'next',
                                t(
                                    'admin.billing.subscriptions.nextBill',
                                    'Next bill'
                                )
                            )}
                            {header(
                                'status',
                                t('admin.billing.status', 'Status')
                            )}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                        {loading && !data ? (
                            <tr>
                                <td
                                    className="px-4 py-3 text-gray-500"
                                    colSpan={7}
                                >
                                    {t('common.loading', 'Loading...')}
                                </td>
                            </tr>
                        ) : error ? (
                            <tr>
                                <td
                                    className="px-4 py-3 text-red-600"
                                    colSpan={7}
                                >
                                    {error}
                                </td>
                            </tr>
                        ) : sorted.length === 0 ? (
                            <tr>
                                <td
                                    className="px-4 py-3 text-gray-500"
                                    colSpan={7}
                                >
                                    {t(
                                        'admin.billing.subscriptions.empty',
                                        'No paying customers yet'
                                    )}
                                </td>
                            </tr>
                        ) : (
                            sorted.map((s) => (
                                <tr
                                    key={s.subscription_id}
                                    className={`text-gray-900 dark:text-gray-100 ${
                                        s.paying ? '' : 'opacity-60'
                                    }`}
                                    data-testid={`admin-subscription-${s.subscription_id}`}
                                >
                                    <td className="px-4 py-2">
                                        <div>{s.user_email || s.email}</div>
                                        {(s.user_name || s.name) && (
                                            <div className="text-xs text-gray-500">
                                                {s.user_name || s.name}
                                            </div>
                                        )}
                                    </td>
                                    <td className="px-4 py-2 capitalize">
                                        {(s.plan || '').replace('_', ' ')}
                                    </td>
                                    <td className="px-4 py-2">
                                        <span
                                            className={`px-2 py-0.5 rounded text-xs whitespace-nowrap ${
                                                s.interval === 'year'
                                                    ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200'
                                                    : 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200'
                                            }`}
                                        >
                                            {intervalLabel(s.interval)}
                                        </span>
                                    </td>
                                    <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                                        {formatMoney(s.amount, s.currency)}
                                    </td>
                                    <td className="px-4 py-2 text-gray-600 dark:text-gray-400 whitespace-nowrap">
                                        {formatDate(s.started_at)}
                                    </td>
                                    <td className="px-4 py-2 text-gray-600 dark:text-gray-400 whitespace-nowrap">
                                        {s.ends_at
                                            ? t(
                                                  'admin.billing.subscriptions.endsOn',
                                                  {
                                                      defaultValue:
                                                          'Ends {{date}}',
                                                      date: formatDate(
                                                          s.ends_at
                                                      ),
                                                  }
                                              )
                                            : formatDate(s.next_billed_at)}
                                    </td>
                                    <td className="px-4 py-2">
                                        <span
                                            className={`px-2 py-0.5 rounded text-xs ${
                                                s.status === 'past_due'
                                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
                                                    : s.status === 'active'
                                                      ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200'
                                                      : 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200'
                                            }`}
                                        >
                                            {s.status}
                                        </span>
                                        {s.cancel_at_period_end && (
                                            <span className="ml-1 text-xs text-gray-500">
                                                {t(
                                                    'admin.billing.cancelling',
                                                    'cancelling'
                                                )}
                                            </span>
                                        )}
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
        </section>
    );
};

export default AdminSubscriptionsTable;
