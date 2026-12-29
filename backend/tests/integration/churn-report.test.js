const request = require('supertest');
const app = require('../../app');
const { getConfig } = require('../../config/config');
const {
    User,
    BillingAccount,
    BillingEvent,
    SiteVisit,
    ChurnCounter,
    sequelize,
} = require('../../models');
const { eraseUserAccount } = require('../../services/accountErasureService');
const { createTestUser } = require('../helpers/testUtils');

const TOKEN = 'churn-report-test-token-0123456789';
const DAY_MS = 24 * 60 * 60 * 1000;

// Noon UTC, `n` days before today: well inside a complete day.
const daysAgo = (n) => {
    const now = new Date();
    return new Date(
        Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate(),
            12
        ) -
            n * DAY_MS
    );
};
const dayKey = (date) => date.toISOString().slice(0, 10);

const get = (token = TOKEN) => {
    const req = request(app).get('/api/churn-report');
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

let n = 0;
const makeUser = async (signedUp, fields = {}) => {
    n += 1;
    const user = await createTestUser({
        email: `churn${n}@example.com`,
        ...fields,
    });
    await sequelize.query('UPDATE users SET created_at = :at WHERE id = :id', {
        replacements: { at: signedUp, id: user.id },
    });
    return User.findByPk(user.id);
};

const event = async (type, user, at, status = 'processed') => {
    n += 1;
    const row = await BillingEvent.create({
        provider_event_id: `evt_${n}`,
        type,
        status,
        user_id: user?.id || null,
    });
    await sequelize.query(
        'UPDATE billing_events SET created_at = :at WHERE id = :id',
        { replacements: { at, id: row.id } }
    );
};

const visit = (user, at) =>
    SiteVisit.create({
        surface: 'app',
        path: '/today',
        visitor_hash: `h${user.id}`,
        day: dayKey(at),
        user_id: user.id,
    });

describe('GET /api/churn-report', () => {
    const { hosted, churnReport } = getConfig();
    const before = { hosted: hosted.enabled, token: churnReport.token };

    beforeEach(() => {
        hosted.enabled = true;
        churnReport.token = TOKEN;
    });
    afterAll(() => {
        hosted.enabled = before.hosted;
        churnReport.token = before.token;
    });

    describe('access', () => {
        it('refuses a missing or wrong token', async () => {
            expect((await get(null)).status).toBe(401);
            expect((await get('nope')).status).toBe(401);
        });

        it('does not exist without a configured token', async () => {
            churnReport.token = '';
            expect((await get()).status).toBe(404);
            expect((await get(null)).status).toBe(404);
        });

        it('does not open anything else', async () => {
            const res = await request(app)
                .get('/api/admin/overview')
                .set('Authorization', `Bearer ${TOKEN}`);
            expect(res.status).toBe(401);
        });
    });

    it('counts signups, trials, subscriptions and activity per window', async () => {
        const fresh = await makeUser(daysAgo(2));
        const older = await makeUser(daysAgo(10));
        await makeUser(daysAgo(0)); // today is not a complete day
        await makeUser(daysAgo(2), { created_by_user_id: older.id });

        await BillingAccount.create({
            user_id: fresh.id,
            status: 'active',
            provider_subscription_id: 'sub_1',
            cancel_at_period_end: true,
        });
        await BillingAccount.create({
            user_id: older.id,
            status: 'none',
            trial_started_at: daysAgo(10),
            trial_ends_at: daysAgo(3),
        });
        await event('subscription.created', fresh, daysAgo(2));
        await event('subscription.canceled', older, daysAgo(9));
        // Redelivered as another event: still one customer
        await event('subscription.canceled', older, daysAgo(9));
        // Another product on the same payment account
        await event('subscription.canceled', null, daysAgo(2), 'skipped');
        await event('subscription.past_due', fresh, daysAgo(1));

        await visit(fresh, daysAgo(2));
        await visit(fresh, daysAgo(9));
        await visit(older, daysAgo(9));

        const res = await get();

        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.body.day).toBe(dayKey(daysAgo(1)));
        expect(res.body.now).toEqual({
            accounts: 3,
            on_trial: 0,
            paying: 1,
            past_due: 0,
            canceling: 1,
        });
        const { current, previous, activity } = res.body.last_7_days;
        expect(current).toMatchObject({
            signups: 1,
            subscriptions_started: 1,
            trials_ended_unpaid: 1,
            subscriptions_canceled: 0,
            payments_failed: 1,
        });
        expect(previous).toMatchObject({
            signups: 1,
            subscriptions_canceled: 1,
        });
        expect(activity).toEqual({
            active: 1,
            previous_active: 2,
            returned: 1,
            went_quiet: 1,
        });
    });

    it('holds totals only, with nothing that identifies an account', async () => {
        const user = await makeUser(daysAgo(2));
        await BillingAccount.create({
            user_id: user.id,
            status: 'active',
            provider_subscription_id: 'sub_secret',
            provider_customer_id: 'ctm_secret',
        });
        const { text } = await get();
        for (const secret of [user.email, user.uid, 'sub_', 'ctm_', '@']) {
            expect(text).not.toContain(secret);
        }
    });

    describe('deleted accounts', () => {
        const counters = async () =>
            Object.fromEntries(
                (await ChurnCounter.findAll({ raw: true })).map((r) => [
                    `${r.day} ${r.metric}`,
                    r.count,
                ])
            );

        it('keeps the signup and the cancellation of a paying account', async () => {
            const user = await makeUser(daysAgo(3));
            await BillingAccount.create({
                user_id: user.id,
                status: 'active',
            });

            await eraseUserAccount(user.id);

            expect(await counters()).toEqual({
                [`${dayKey(daysAgo(3))} signups`]: 1,
                [`${dayKey(daysAgo(0))} deleted_subscribed`]: 1,
            });
            const { current } = (await get()).body.last_7_days;
            expect(current.signups).toBe(1);
        });

        it('keeps an unpaid trial on the day it ended', async () => {
            for (let i = 0; i < 2; i++) {
                const user = await makeUser(daysAgo(20));
                await BillingAccount.create({
                    user_id: user.id,
                    status: 'none',
                    trial_started_at: daysAgo(20),
                    trial_ends_at: daysAgo(4),
                });
                await eraseUserAccount(user.id);
            }

            expect(await counters()).toEqual({
                [`${dayKey(daysAgo(20))} signups`]: 2,
                [`${dayKey(daysAgo(4))} trials_ended_unpaid`]: 2,
                [`${dayKey(daysAgo(0))} deleted_trial_unpaid`]: 2,
            });
            const { current } = (await get()).body.last_7_days;
            expect(current.trials_ended_unpaid).toBe(2);
        });

        it('reports deletions and adds the subscribed ones to cancellations', async () => {
            await ChurnCounter.bulkCreate([
                {
                    day: dayKey(daysAgo(1)),
                    metric: 'deleted_subscribed',
                    count: 2,
                },
                { day: dayKey(daysAgo(1)), metric: 'deleted_other', count: 1 },
            ]);
            const { current } = (await get()).body.last_7_days;
            expect(current.subscriptions_canceled).toBe(2);
            expect(current.accounts_deleted).toEqual({
                total: 3,
                subscribed: 2,
                trial_unpaid: 0,
                other: 1,
            });
        });

        it('does not count members, or anything on a self-hosted instance', async () => {
            const owner = await makeUser(daysAgo(5));
            const member = await makeUser(daysAgo(5), {
                created_by_user_id: owner.id,
            });
            await eraseUserAccount(member.id);
            hosted.enabled = false;
            await eraseUserAccount(owner.id);
            expect(await counters()).toEqual({});
        });
    });
});
