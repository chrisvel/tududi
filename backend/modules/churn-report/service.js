'use strict';

const { Op } = require('sequelize');
const { getConfig } = require('../../config/config');
const entitlements = require('../../services/entitlementsService');
const repository = require('./repository');

const DAY_MS = 24 * 60 * 60 * 1000;
const SUBSCRIBED = ['active', 'trialing', 'past_due'];
const PAYING = ['active', 'past_due'];

const NOTES = [
    'Every number is a total. Windows are complete UTC days and end at the last midnight; previous is the same number of days before.',
    'subscriptions_canceled counts subscriptions that ended. One set to end later is under now.canceling until it does.',
    'accounts_deleted holds every deletion; subscribed ones are also in subscriptions_canceled.',
    'active is accounts that opened the web app. went_quiet were active in the previous window and not in this one. Deleted accounts are in neither, and use only through the API, MCP or CalDAV is not seen.',
];

const dayOf = (date) => new Date(date).toISOString().slice(0, 10);

class ChurnReportService {
    async window(from, to) {
        const [
            signups,
            started,
            trialsEnded,
            canceled,
            paymentFailed,
            deleted,
        ] = await Promise.all([
            repository.countSignups(from, to),
            repository.countStarted(from, to),
            repository.countTrialsEndedUnpaid(from, to),
            repository.countCanceled(from, to),
            repository.countPaymentFailed(from, to),
            repository.counters(dayOf(from), dayOf(to)),
        ]);
        const gone = (metric) => deleted.get(metric) || 0;
        return {
            signups: signups + gone('signups'),
            subscriptions_started: started,
            trials_ended_unpaid: trialsEnded + gone('trials_ended_unpaid'),
            subscriptions_canceled: canceled + gone('deleted_subscribed'),
            payments_failed: paymentFailed,
            accounts_deleted: {
                total:
                    gone('deleted_subscribed') +
                    gone('deleted_trial_unpaid') +
                    gone('deleted_other'),
                subscribed: gone('deleted_subscribed'),
                trial_unpaid: gone('deleted_trial_unpaid'),
                other: gone('deleted_other'),
            },
        };
    }

    async activity(start, middle, end) {
        const [current, previous] = await Promise.all([
            repository.activeUserIds(dayOf(middle), dayOf(end)),
            repository.activeUserIds(dayOf(start), dayOf(middle)),
        ]);
        const returned = [...previous].filter((id) => current.has(id)).length;
        return {
            active: current.size,
            previous_active: previous.size,
            returned,
            went_quiet: previous.size - returned,
        };
    }

    async compare(end, days) {
        const middle = new Date(end.getTime() - days * DAY_MS);
        const start = new Date(middle.getTime() - days * DAY_MS);
        const [current, previous, activity] = await Promise.all([
            this.window(middle, end),
            this.window(start, middle),
            getConfig().visits?.enabled === false
                ? null
                : this.activity(start, middle, end),
        ]);
        return { current, previous, activity };
    }

    async report(now = new Date()) {
        const end = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
        );
        const count = (where) => repository.countBillingAccounts(where);
        const [accounts, onTrial, paying, pastDue, canceling, week, month] =
            await Promise.all([
                repository.countOwners(),
                count({
                    trial_ends_at: { [Op.gt]: now },
                    status: { [Op.notIn]: SUBSCRIBED },
                    override_plan: null,
                }),
                count({ status: PAYING }),
                count({ status: 'past_due' }),
                count({ status: SUBSCRIBED, cancel_at_period_end: true }),
                this.compare(end, 7),
                this.compare(end, 28),
            ]);
        return {
            product: 'tududi',
            generated_at: now.toISOString(),
            timezone: 'UTC',
            day: dayOf(end.getTime() - DAY_MS),
            notes: NOTES,
            now: {
                accounts,
                on_trial: onTrial,
                paying,
                past_due: pastDue,
                canceling,
            },
            last_7_days: week,
            last_28_days: month,
        };
    }

    // Called inside the transaction that erases an account, before its rows
    // go. Adds to the days the account would have counted on, so a later
    // deletion does not rewrite the past. Members are not customers of their
    // own, so removing one is not counted.
    async recordDeletion(user, transaction, now = new Date()) {
        if (!entitlements.isHostedMode() || user.created_by_user_id) return;
        const account = await repository.findBillingAccount(
            user.id,
            transaction
        );
        const add = (date, metric) =>
            repository.addToCounter(dayOf(date), metric, transaction);

        await add(user.created_at, 'signups');

        const trialUnpaid = !!(
            account?.trial_started_at &&
            account.trial_ends_at &&
            !account.provider_subscription_id &&
            !account.override_plan
        );
        if (trialUnpaid) {
            // Leaving during the trial ends it today.
            const ended = Math.min(new Date(account.trial_ends_at), now);
            await add(ended, 'trials_ended_unpaid');
        }

        // The status is read here, after the subscription was cancelled at
        // the provider: if its webhook got in first the account already says
        // canceled and that event is counted, otherwise the webhook will
        // find no account and only this is.
        if (SUBSCRIBED.includes(account?.status)) {
            await add(now, 'deleted_subscribed');
        } else if (trialUnpaid) {
            await add(now, 'deleted_trial_unpaid');
        } else {
            await add(now, 'deleted_other');
        }
    }
}

module.exports = new ChurnReportService();
