'use strict';

const moment = require('moment-timezone');
const { Op, fn, col } = require('sequelize');
const { getConfig } = require('../config/config');
const entitlements = require('./entitlementsService');
const { isAdmin } = require('./rolesService');
const { logError } = require('./logService');
const { deliver } = require('./emailDeliveryService');
const { getSafeTimezone } = require('../utils/timezone-utils');

// Nudges for Cloud account owners: one the morning after the account
// started to someone who has not been back (hourly job, in their own
// timezone), one to an account still empty a couple of days after it
// started, and one to an account that had things in it and went quiet (both
// from the daily account lifecycle job). Members, admins and read-only
// accounts are left out. The email log (email_deliveries) is what stops any
// of them from going out twice, and from overlapping: someone who had the
// next-morning email gets neither the empty account email nor a come back
// email for the same quiet spell.

const DAY_MS = 24 * 60 * 60 * 1000;

// An account counts as started when its trial did (on verifying the email),
// or when it was made where there are no trials. Empty accounts older than
// EMPTY_UNTIL_DAYS are left alone, so turning this on does not email every
// old empty account at once.
const EMPTY_AFTER_DAYS = 2;
const EMPTY_UNTIL_DAYS = 14;

// Quiet for QUIET_DAYS gets the email; quiet for longer than
// QUIET_UNTIL_DAYS is taken as gone and left alone.
const QUIET_DAYS = 7;
const QUIET_UNTIL_DAYS = 30;

// A 7-day trial is over (and the account read-only) before seven quiet
// days pass, so a running trial gets the come back email after
// TRIAL_QUIET_DAYS instead, but only while more days are left than the
// first trial reminder's (3), so the two never go out together.
const TRIAL_QUIET_DAYS = 2;

// The next-morning email goes out between NEXT_MORNING_FROM_HOUR and
// NEXT_MORNING_UNTIL_HOUR, local time, on the calendar day after the account
// started; the hourly job sends it in the first run in that window (later
// runs cover one missed, as during a deploy). An account that started less
// than NEXT_MORNING_MIN_HOURS before is left for the empty account email.
const NEXT_MORNING_FROM_HOUR = 8;
const NEXT_MORNING_UNTIL_HOUR = 12;
const NEXT_MORNING_MIN_HOURS = 10;
const HOUR_MS = 60 * 60 * 1000;

function models() {
    return require('../models');
}

const base = () => getConfig().frontendUrl.replace(/\/$/, '');

// The last time each user made a task, project, note, area or inbox item,
// or completed a task, as a Map of user id to Date. Recurring instances are
// made by the scheduler and do not count. Users with none are missing.
async function lastActivity(userIds = null) {
    const { Task, Project, Note, Area, InboxItem } = models();
    const scope = userIds ? { user_id: userIds } : {};
    const kinds = [
        [Task, 'created_at', { recurring_parent_id: null }],
        [Task, 'completed_at', { completed_at: { [Op.ne]: null } }],
        [Project, 'created_at', {}],
        [Note, 'created_at', {}],
        [Area, 'created_at', {}],
        [InboxItem, 'created_at', {}],
    ];
    const results = await Promise.all(
        kinds.map(([Model, field, where]) =>
            Model.findAll({
                attributes: ['user_id', [fn('MAX', col(field)), 'last']],
                where: { ...where, ...scope },
                group: ['user_id'],
                raw: true,
            })
        )
    );
    const last = new Map();
    for (const row of results.flat()) {
        if (!row.last) continue;
        const at = new Date(row.last);
        const seen = last.get(row.user_id);
        if (!seen || at > seen) last.set(row.user_id, at);
    }
    return last;
}

// Why this user should not get either email, or null. On the way it works
// out the end of their own running trial, for the line that says so.
async function whyNot(user) {
    if (!entitlements.isHostedMode()) return 'Only on Cloud';
    if (!user.email_verified) return 'The email address is not verified';
    if (user.created_by_user_id) {
        return 'Members added by someone else are left out';
    }
    if (await isAdmin(user.id)) return 'Admins are left out';
    const ent = await entitlements.getEntitlements(user.id);
    if (ent.read_only) return 'The account is read-only';
    return null;
}

async function emailVars(user, path) {
    const ent = await entitlements.getEntitlements(user.id);
    const trialEndsOn =
        ent.reason === 'trial' && ent.trial_ends_at
            ? new Date(ent.trial_ends_at)
            : null;
    return { url: `${base()}${path}`, trialEndsOn };
}

async function emptyAccountVars(user) {
    return emailVars(user, '/inbox');
}

async function comeBackVars(user) {
    return emailVars(user, '/today/plan');
}

async function nextMorningVars(user) {
    return emailVars(user, '/today');
}

async function sendNextMorning(user, { triggeredBy = null } = {}) {
    return deliver('nextMorning', {
        user,
        triggeredBy,
        vars: await nextMorningVars(user),
    });
}

async function sendEmptyAccount(user, { triggeredBy = null } = {}) {
    return deliver('emptyAccount', {
        user,
        triggeredBy,
        vars: await emptyAccountVars(user),
    });
}

async function sendComeBack(user, { triggeredBy = null } = {}) {
    return deliver('comeBack', {
        user,
        triggeredBy,
        vars: await comeBackVars(user),
    });
}

// When each of `userIds` was last sent `email` (a name, or a list of names
// for the latest of any of them), as a Map of id to Date.
async function lastSent(email, userIds) {
    if (!userIds.length) return new Map();
    const rows = await models().EmailDelivery.findAll({
        attributes: ['user_id', [fn('MAX', col('created_at')), 'last']],
        where: { email, status: 'sent', user_id: userIds },
        group: ['user_id'],
        raw: true,
    });
    return new Map(rows.map((r) => [r.user_id, new Date(r.last)]));
}

function isOn() {
    if (!entitlements.isHostedMode()) return false;
    const { isEmailEnabled } = require('./emailService');
    return isEmailEnabled();
}

async function sendEach(users, send, label) {
    const sent = [];
    for (const user of users) {
        try {
            if (await whyNot(user)) continue;
            const result = await send(user);
            if (result.success) sent.push(user.id);
        } catch (error) {
            logError(error, `Could not send the ${label} email to ${user.id}`);
        }
    }
    return sent;
}

const USER_FIELDS = [
    'id',
    'email',
    'language',
    'email_verified',
    'created_by_user_id',
    'created_at',
];

// When each user's account started: their trial's start, else sign-up.
async function startedAt(users) {
    const accounts = await models().BillingAccount.findAll({
        attributes: ['user_id', 'trial_started_at'],
        where: { user_id: users.map((u) => u.id) },
        raw: true,
    });
    const trialStart = new Map(
        accounts.map((a) => [a.user_id, a.trial_started_at])
    );
    return new Map(
        users.map((u) => [u.id, new Date(trialStart.get(u.id) || u.created_at)])
    );
}

// Owners who started EMPTY_AFTER_DAYS to EMPTY_UNTIL_DAYS ago, have made
// nothing, and never got this email.
async function nudgeEmptyAccounts({ now = new Date() } = {}) {
    if (!isOn()) return [];
    const { User } = models();
    const from = new Date(now.getTime() - EMPTY_UNTIL_DAYS * DAY_MS);
    const to = new Date(now.getTime() - EMPTY_AFTER_DAYS * DAY_MS);

    // A trial starts at or after sign-up, so anyone who started in the
    // window signed up no later than its end.
    const users = await User.findAll({
        attributes: USER_FIELDS,
        where: {
            email_verified: true,
            created_by_user_id: null,
            email: { [Op.ne]: null },
            created_at: { [Op.lte]: to },
        },
    });
    if (!users.length) return [];
    const start = await startedAt(users);
    const started = users.filter((u) => {
        const at = start.get(u.id);
        return at >= from && at <= to;
    });
    if (!started.length) return [];

    // The next-morning email already asked them to start; this one would
    // say the same thing a day later.
    const startedIds = started.map((u) => u.id);
    const [active, sent] = await Promise.all([
        lastActivity(startedIds),
        lastSent(['emptyAccount', 'nextMorning'], startedIds),
    ]);
    const empty = started.filter((u) => !active.has(u.id) && !sent.has(u.id));
    return sendEach(empty, (user) => sendEmptyAccount(user), 'empty account');
}

// When each running, never-paid trial among `userIds` ends, as a Map of id
// to Date.
async function runningTrialEnds(userIds, now) {
    if (!userIds.length) return new Map();
    const lifecycle = require('./trialLifecycleService');
    const accounts = await models().BillingAccount.findAll({
        attributes: ['user_id', 'trial_ends_at'],
        where: lifecycle.unpaidTrialWhere({
            user_id: userIds,
            trial_ends_at: { [Op.gt]: now },
        }),
        raw: true,
    });
    return new Map(accounts.map((a) => [a.user_id, new Date(a.trial_ends_at)]));
}

// Owners whose last activity was QUIET_DAYS to QUIET_UNTIL_DAYS ago, or
// TRIAL_QUIET_DAYS or more on a trial, and who have had neither this email
// nor the next-morning one since. A trial within the trial reminders' days
// of its end gets none: the reminders go out then.
async function nudgeQuietAccounts({ now = new Date() } = {}) {
    if (!isOn()) return [];
    const from = new Date(now.getTime() - QUIET_UNTIL_DAYS * DAY_MS);
    const to = new Date(now.getTime() - TRIAL_QUIET_DAYS * DAY_MS);
    const longQuiet = new Date(now.getTime() - QUIET_DAYS * DAY_MS);
    const { TRIAL_REMINDER_DAYS } = require('./trialLifecycleService');
    const remindersFrom = new Date(
        now.getTime() + Math.max(...TRIAL_REMINDER_DAYS) * DAY_MS
    );

    const active = await lastActivity();
    const quietIds = [...active]
        .filter(([, at]) => at >= from && at <= to)
        .map(([id]) => id);
    if (!quietIds.length) return [];

    const [users, sent, trialEnds] = await Promise.all([
        models().User.findAll({
            attributes: USER_FIELDS,
            where: {
                id: quietIds,
                email_verified: true,
                created_by_user_id: null,
                email: { [Op.ne]: null },
            },
        }),
        lastSent(['comeBack', 'nextMorning'], quietIds),
        runningTrialEnds(quietIds, now),
    ]);
    const due = users.filter((u) => {
        const last = active.get(u.id);
        const trialEnd = trialEnds.get(u.id);
        if (trialEnd) {
            if (trialEnd <= remindersFrom) return false;
        } else if (last > longQuiet) {
            return false;
        }
        const at = sent.get(u.id);
        return !at || at < last;
    });
    return sendEach(due, (user) => sendComeBack(user), 'come back');
}

// The calendar day of `at` in `timezone`, as YYYY-MM-DD.
const localDay = (at, timezone) => moment(at).tz(timezone).format('YYYY-MM-DD');

// Why `user`, whose account started at `start`, should not get the
// next-morning email at `now`, or null. `lastActive` is their last activity.
function nextMorningSkip(user, start, now, lastActive = null) {
    const timezone = getSafeTimezone(user.timezone);
    const local = moment(now).tz(timezone);
    const startDay = localDay(start, timezone);
    const nextDay = moment
        .tz(startDay, 'YYYY-MM-DD', timezone)
        .add(1, 'day')
        .format('YYYY-MM-DD');
    if (local.format('YYYY-MM-DD') !== nextDay) return 'Not the next day';
    if (
        local.hour() < NEXT_MORNING_FROM_HOUR ||
        local.hour() >= NEXT_MORNING_UNTIL_HOUR
    ) {
        return 'Not the morning';
    }
    if (now - start < NEXT_MORNING_MIN_HOURS * HOUR_MS) {
        return 'Started too late the day before';
    }
    // Coming back means using tududi on a later day than the first.
    const back = [user.last_seen_at, lastActive].some(
        (at) => at && localDay(at, timezone) > startDay
    );
    return back ? 'They came back' : null;
}

// Owners whose account started the day before (in their timezone) and who
// have not been back since, once ever, in their morning. Runs hourly.
async function nudgeNextMorning({ now = new Date() } = {}) {
    if (!isOn()) return [];
    // Every timezone's next morning falls within three days of the start.
    const users = await models().User.findAll({
        attributes: [...USER_FIELDS, 'timezone', 'last_seen_at'],
        where: {
            email_verified: true,
            created_by_user_id: null,
            email: { [Op.ne]: null },
            created_at: {
                [Op.gte]: new Date(now.getTime() - 3 * DAY_MS),
                [Op.lte]: new Date(
                    now.getTime() - NEXT_MORNING_MIN_HOURS * HOUR_MS
                ),
            },
        },
    });
    if (!users.length) return [];
    const start = await startedAt(users);
    const ids = users.map((u) => u.id);
    const [active, sent] = await Promise.all([
        lastActivity(ids),
        lastSent(['nextMorning', 'emptyAccount'], ids),
    ]);
    const due = users.filter(
        (u) =>
            !sent.has(u.id) &&
            !nextMorningSkip(u, start.get(u.id), now, active.get(u.id))
    );
    return sendEach(due, (user) => sendNextMorning(user), 'next morning');
}

module.exports = {
    EMPTY_AFTER_DAYS,
    QUIET_DAYS,
    TRIAL_QUIET_DAYS,
    NEXT_MORNING_FROM_HOUR,
    NEXT_MORNING_UNTIL_HOUR,
    lastActivity,
    lastSent,
    whyNot,
    emptyAccountVars,
    comeBackVars,
    nextMorningVars,
    nextMorningSkip,
    sendEmptyAccount,
    sendComeBack,
    sendNextMorning,
    nudgeEmptyAccounts,
    nudgeQuietAccounts,
    nudgeNextMorning,
};
