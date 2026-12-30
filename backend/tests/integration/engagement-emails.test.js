const moment = require('moment-timezone');
const {
    BillingAccount,
    EmailDelivery,
    Role,
    Task,
    User,
    sequelize,
} = require('../../models');
const { getConfig } = require('../../config/config');
const entitlements = require('../../services/entitlementsService');
const emailService = require('../../services/emailService');
const engagement = require('../../services/engagementEmailService');
const { createTestUser } = require('../helpers/testUtils');

jest.mock('../../services/emailService', () => ({
    ...jest.requireActual('../../services/emailService'),
    isEmailEnabled: jest.fn(() => true),
    sendEmail: jest.fn(async () => ({ success: true })),
}));

const config = getConfig();
const DAY = 24 * 60 * 60 * 1000;
const inDays = (n) => new Date(Date.now() + n * DAY);
let seq = 0;
const uniqueEmail = (p) => `${p}_${Date.now()}_${seq++}@example.com`;

// Sign-up time, set by hand so a test can pick the hour it happened.
const setCreatedAt = (user, at) =>
    sequelize.query('UPDATE users SET created_at = :at WHERE id = :id', {
        replacements: { at, id: user.id },
    });

// `hour`:`minute` in `tz`, `days` after `from`'s calendar day there.
const localAt = (from, tz, days, hour, minute = 30) =>
    moment(from)
        .tz(tz)
        .startOf('day')
        .add(days, 'day')
        .hour(hour)
        .minute(minute)
        .toDate();

const deliveries = (user, email) =>
    EmailDelivery.count({ where: { user_id: user.id, email } });

const sentTo = (user) =>
    emailService.sendEmail.mock.calls
        .map(([mail]) => mail)
        .filter((mail) => mail.to === user.email);

// The nudges: the morning after sign-up (hourly job), an account still
// empty a couple of days in, and one that had things in it and went quiet.
describe('Engagement emails', () => {
    beforeEach(async () => {
        config.hosted.enabled = true;
        config.hosted.requireSubscription = false;
        entitlements.invalidate();
        emailService.isEmailEnabled.mockReturnValue(true);
        emailService.sendEmail.mockClear();
        emailService.sendEmail.mockResolvedValue({ success: true });
        // The first user made is an admin, and admins are left out.
        const admin = await createTestUser({ email: uniqueEmail('adm') });
        await Role.update({ is_admin: true }, { where: { user_id: admin.id } });
    });

    afterEach(() => {
        config.hosted.enabled = false;
        config.hosted.requireSubscription = false;
        entitlements.invalidate();
    });

    describe('empty account', () => {
        it('goes once to an owner who made nothing in the first days', async () => {
            const user = await createTestUser({ email: uniqueEmail('empty') });

            expect(
                await engagement.nudgeEmptyAccounts({ now: inDays(1) })
            ).not.toContain(user.id);

            const sent = await engagement.nudgeEmptyAccounts({
                now: inDays(3),
            });
            expect(sent).toContain(user.id);
            const [mail] = sentTo(user);
            expect(mail.subject).toBe('Your tududi is still empty');
            expect(mail.text).toContain('/inbox');

            expect(
                await engagement.nudgeEmptyAccounts({ now: inDays(4) })
            ).not.toContain(user.id);
            expect(
                await EmailDelivery.count({
                    where: { user_id: user.id, email: 'emptyAccount' },
                })
            ).toBe(1);
        });

        it('leaves out owners who made something, members and old accounts', async () => {
            const busy = await createTestUser({ email: uniqueEmail('busy') });
            await Task.create({ name: 'Something', user_id: busy.id });
            const owner = await createTestUser({ email: uniqueEmail('own') });
            const member = await createTestUser({
                email: uniqueEmail('member'),
                created_by_user_id: owner.id,
            });

            const sent = await engagement.nudgeEmptyAccounts({
                now: inDays(3),
            });
            expect(sent).not.toContain(busy.id);
            expect(sent).not.toContain(member.id);
            expect(sent).toContain(owner.id);

            const old = await createTestUser({ email: uniqueEmail('old') });
            expect(
                await engagement.nudgeEmptyAccounts({ now: inDays(20) })
            ).not.toContain(old.id);
        });

        it('says when a running trial ends', async () => {
            const user = await createTestUser({ email: uniqueEmail('trial') });
            await entitlements.startTrial(user.id);
            entitlements.invalidate(user.id);

            await engagement.nudgeEmptyAccounts({ now: inDays(3) });
            const [mail] = sentTo(user);
            expect(mail.text).toContain('Your free trial runs until');
        });

        it('sends nothing on a self-hosted instance', async () => {
            config.hosted.enabled = false;
            await createTestUser({ email: uniqueEmail('self') });
            expect(
                await engagement.nudgeEmptyAccounts({ now: inDays(3) })
            ).toEqual([]);
        });
    });

    describe('come back', () => {
        it('goes once per quiet spell', async () => {
            const user = await createTestUser({ email: uniqueEmail('quiet') });
            const task = await Task.create({
                name: 'Started',
                user_id: user.id,
            });

            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(3) })
            ).not.toContain(user.id);
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(8) })
            ).toContain(user.id);
            expect(sentTo(user)[0].subject).toBe(
                'Your tasks are where you left them'
            );
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(9) })
            ).not.toContain(user.id);

            // Back after the email, then quiet again.
            await task.update({ status: 2, completed_at: inDays(10) });
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(18) })
            ).toContain(user.id);
        });

        it('reaches a trial after two quiet days, while it still runs', async () => {
            const user = await createTestUser({ email: uniqueEmail('trialq') });
            await entitlements.startTrial(user.id);
            entitlements.invalidate(user.id);
            await Task.create({ name: 'Started', user_id: user.id });

            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(1) })
            ).not.toContain(user.id);
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(2.5) })
            ).toContain(user.id);
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(3.5) })
            ).not.toContain(user.id);
            expect(await deliveries(user, 'comeBack')).toBe(1);
        });

        it('keeps seven quiet days for an account that is not on a trial', async () => {
            const user = await createTestUser({ email: uniqueEmail('paid') });
            await Task.create({ name: 'Started', user_id: user.id });

            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(2.5) })
            ).not.toContain(user.id);
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(6.5) })
            ).not.toContain(user.id);
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(7.5) })
            ).toContain(user.id);
        });

        it("leaves a trial alone within the trial reminders' days of its end", async () => {
            const user = await createTestUser({ email: uniqueEmail('ending') });
            await entitlements.startTrial(user.id);
            entitlements.invalidate(user.id);
            await Task.create({ name: 'Started', user_id: user.id });

            // Four and a half days in, the 7-day trial has 2.5 days left.
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(4.5) })
            ).not.toContain(user.id);

            // A longer trial, quiet for a week but ending in two days.
            await BillingAccount.update(
                { trial_ends_at: inDays(10) },
                { where: { user_id: user.id } }
            );
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(8) })
            ).not.toContain(user.id);
        });

        it("counts the next-morning email as this quiet spell's nudge", async () => {
            const user = await createTestUser({ email: uniqueEmail('nmq') });
            await entitlements.startTrial(user.id);
            entitlements.invalidate(user.id);
            await Task.create({ name: 'Started', user_id: user.id });
            await EmailDelivery.create({
                user_id: user.id,
                email: 'nextMorning',
                recipient: user.email,
                subject: 'Two minutes for today?',
                language: 'en',
                status: 'sent',
            });

            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(2.5) })
            ).not.toContain(user.id);
            expect(await deliveries(user, 'comeBack')).toBe(0);
        });

        it('leaves alone accounts quiet for over a month', async () => {
            const user = await createTestUser({ email: uniqueEmail('gone') });
            await Task.create({ name: 'Long ago', user_id: user.id });
            expect(
                await engagement.nudgeQuietAccounts({ now: inDays(40) })
            ).not.toContain(user.id);
        });
    });

    describe('next morning', () => {
        const TZ = 'Europe/Athens';

        // An owner in Athens who signed up yesterday at 15:00 their time.
        const signedUpYesterday = async (prefix, tz = TZ, attrs = {}) => {
            const user = await createTestUser({
                email: uniqueEmail(prefix),
                timezone: tz,
                ...attrs,
            });
            const at = localAt(new Date(), tz, -1, 15, 0);
            await setCreatedAt(user, at);
            return { user, at };
        };

        it('goes once, in the morning of the day after sign-up, in their timezone', async () => {
            const { user, at } = await signedUpYesterday('morning');

            expect(
                await engagement.nudgeNextMorning({
                    now: localAt(at, TZ, 1, 7),
                })
            ).not.toContain(user.id);

            expect(
                await engagement.nudgeNextMorning({
                    now: localAt(at, TZ, 1, 8, 10),
                })
            ).toContain(user.id);
            const [mail] = sentTo(user);
            expect(mail.subject).toBe('Two minutes for today?');
            expect(mail.text).toContain('/today');

            // Later runs that morning, and the morning after, send nothing.
            await engagement.nudgeNextMorning({ now: localAt(at, TZ, 1, 9) });
            await engagement.nudgeNextMorning({ now: localAt(at, TZ, 2, 9) });
            expect(await deliveries(user, 'nextMorning')).toBe(1);
        });

        it("follows each owner's own timezone", async () => {
            const { user: tokyo, at } = await signedUpYesterday(
                'tokyo',
                'Asia/Tokyo'
            );
            const { user: athens } = await signedUpYesterday('athens');
            await setCreatedAt(athens, at);

            // 09:30 in Tokyo is 02:30 in Athens.
            const sent = await engagement.nudgeNextMorning({
                now: localAt(at, 'Asia/Tokyo', 1, 9),
            });
            expect(sent).toContain(tokyo.id);
            expect(sent).not.toContain(athens.id);
        });

        it('is not sent after noon, so a missed morning is not sent late', async () => {
            const { user, at } = await signedUpYesterday('noon');

            expect(
                await engagement.nudgeNextMorning({
                    now: localAt(at, TZ, 1, 12, 10),
                })
            ).not.toContain(user.id);
        });

        it('waits for a late sign-up to have had a night', async () => {
            const user = await createTestUser({
                email: uniqueEmail('late'),
                timezone: TZ,
            });
            const at = localAt(new Date(), TZ, -1, 23, 50);
            await setCreatedAt(user, at);

            expect(
                await engagement.nudgeNextMorning({
                    now: localAt(at, TZ, 1, 8, 10),
                })
            ).not.toContain(user.id);
            expect(
                await engagement.nudgeNextMorning({
                    now: localAt(at, TZ, 1, 10, 10),
                })
            ).toContain(user.id);
        });

        it('leaves out anyone who came back on a later day', async () => {
            const { user, at } = await signedUpYesterday('back');
            await User.update(
                { last_seen_at: localAt(at, TZ, 1, 7, 0) },
                { where: { id: user.id }, hooks: false }
            );
            const { user: busy } = await signedUpYesterday('busy');
            await Task.create({
                name: 'Made early',
                user_id: busy.id,
                created_at: localAt(at, TZ, 1, 6, 0),
            });

            const sent = await engagement.nudgeNextMorning({
                now: localAt(at, TZ, 1, 9),
            });
            expect(sent).not.toContain(user.id);
            expect(sent).not.toContain(busy.id);
        });

        it('still goes to someone only seen on the day they signed up', async () => {
            const { user, at } = await signedUpYesterday('sameday');
            await User.update(
                { last_seen_at: localAt(at, TZ, 0, 22, 0) },
                { where: { id: user.id }, hooks: false }
            );

            expect(
                await engagement.nudgeNextMorning({
                    now: localAt(at, TZ, 1, 9),
                })
            ).toContain(user.id);
        });

        it('leaves out members and unverified accounts', async () => {
            const { user: owner, at } = await signedUpYesterday('owner');
            const { user: member } = await signedUpYesterday('member', TZ, {
                created_by_user_id: owner.id,
            });
            const { user: unverified } = await signedUpYesterday('unv', TZ, {
                email_verified: false,
            });

            const sent = await engagement.nudgeNextMorning({
                now: localAt(at, TZ, 1, 9),
            });
            expect(sent).toContain(owner.id);
            expect(sent).not.toContain(member.id);
            expect(sent).not.toContain(unverified.id);
        });

        it('is never followed by the empty account email', async () => {
            const { user, at } = await signedUpYesterday('nodouble');
            await engagement.nudgeNextMorning({ now: localAt(at, TZ, 1, 9) });

            expect(
                await engagement.nudgeEmptyAccounts({ now: inDays(3) })
            ).not.toContain(user.id);
            expect(await deliveries(user, 'emptyAccount')).toBe(0);
        });

        it('is not sent to someone who already had the empty account email', async () => {
            const { user, at } = await signedUpYesterday('emptyfirst');
            await engagement.sendEmptyAccount(user);

            expect(
                await engagement.nudgeNextMorning({
                    now: localAt(at, TZ, 1, 9),
                })
            ).not.toContain(user.id);
        });

        it('sends nothing on a self-hosted instance', async () => {
            const { at } = await signedUpYesterday('selfhost');
            config.hosted.enabled = false;
            expect(
                await engagement.nudgeNextMorning({
                    now: localAt(at, TZ, 1, 9),
                })
            ).toEqual([]);
        });
    });
});
