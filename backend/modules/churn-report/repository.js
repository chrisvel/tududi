'use strict';

const { Op, fn, col } = require('sequelize');
const {
    sequelize,
    User,
    BillingAccount,
    BillingEvent,
    SiteVisit,
    ChurnCounter,
} = require('../../models');

// The provider event types behind each number: Paddle's name, then Stripe's.
const STARTED = ['subscription.created', 'customer.subscription.created'];
const CANCELED = ['subscription.canceled', 'customer.subscription.deleted'];
const PAYMENT_FAILED = ['subscription.past_due', 'invoice.payment_failed'];

// People who signed up themselves. A member added to someone's account is
// not a customer of their own.
const OWNER = { created_by_user_id: null };

const between = (from, to) => ({ [Op.gte]: from, [Op.lt]: to });

class ChurnReportRepository {
    countOwners() {
        return User.count({ where: OWNER });
    }

    countSignups(from, to) {
        return User.count({
            where: { ...OWNER, created_at: between(from, to) },
        });
    }

    countBillingAccounts(where) {
        return BillingAccount.count({ where });
    }

    // Cloud trials that ended in the window and never became a subscription.
    countTrialsEndedUnpaid(from, to) {
        return BillingAccount.count({
            where: {
                trial_started_at: { [Op.ne]: null },
                trial_ends_at: between(from, to),
                provider_subscription_id: null,
                override_plan: null,
            },
        });
    }

    // Distinct customers with one of these provider events. Only processed
    // events count: the payment account also sells other products, and
    // their events are recorded here as skipped.
    countCustomersWithEvent(types, from, to) {
        return BillingEvent.count({
            distinct: true,
            col: 'user_id',
            where: {
                type: types,
                status: 'processed',
                user_id: { [Op.ne]: null },
                created_at: between(from, to),
            },
        });
    }

    countStarted(from, to) {
        return this.countCustomersWithEvent(STARTED, from, to);
    }

    countCanceled(from, to) {
        return this.countCustomersWithEvent(CANCELED, from, to);
    }

    countPaymentFailed(from, to) {
        return this.countCustomersWithEvent(PAYMENT_FAILED, from, to);
    }

    // Ids of the accounts that opened the app between two UTC days, `to` not
    // included.
    async activeUserIds(from, to) {
        const rows = await SiteVisit.findAll({
            attributes: ['user_id'],
            where: {
                surface: 'app',
                user_id: { [Op.ne]: null },
                day: between(from, to),
            },
            group: ['user_id'],
            raw: true,
        });
        return new Set(rows.map((r) => r.user_id));
    }

    // Metric name to total between two UTC days, `to` not included.
    async counters(from, to) {
        const rows = await ChurnCounter.findAll({
            attributes: ['metric', [fn('SUM', col('count')), 'total']],
            where: { day: between(from, to) },
            group: ['metric'],
            raw: true,
        });
        return new Map(rows.map((r) => [r.metric, Number(r.total)]));
    }

    findBillingAccount(userId, transaction) {
        return BillingAccount.findOne({
            where: { user_id: userId },
            transaction,
        });
    }

    addToCounter(day, metric, transaction) {
        return sequelize.query(
            `INSERT INTO churn_counters (day, metric, count, created_at, updated_at)
             VALUES (:day, :metric, 1, NOW(), NOW())
             ON CONFLICT (day, metric) DO UPDATE
             SET count = churn_counters.count + 1, updated_at = NOW()`,
            { replacements: { day, metric }, transaction }
        );
    }
}

module.exports = new ChurnReportRepository();
