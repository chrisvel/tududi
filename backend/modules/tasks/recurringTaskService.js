const moment = require('moment-timezone');
const {
    getWeekdayInTimezone,
    isAfterRecurrenceEnd,
} = require('../../utils/timezone-utils');

// The monthly calculations read calendar fields in UTC, but a due date is the
// user's local day (stored as the end of that day in UTC). Run them on the
// local date and clock, then turn the result back into an instant.
const inLocalTime = (fromDate, timezone, calculate) => {
    const local = moment.tz(fromDate, timezone);
    const next = calculate(
        new Date(
            Date.UTC(
                local.year(),
                local.month(),
                local.date(),
                local.hours(),
                local.minutes(),
                local.seconds(),
                local.milliseconds()
            )
        )
    );
    return moment
        .tz(
            {
                year: next.getUTCFullYear(),
                month: next.getUTCMonth(),
                date: next.getUTCDate(),
                hour: next.getUTCHours(),
                minute: next.getUTCMinutes(),
                second: next.getUTCSeconds(),
                millisecond: next.getUTCMilliseconds(),
            },
            timezone
        )
        .toDate();
};

const calculateNextDueDate = (task, fromDate, timezone = 'UTC') => {
    if (
        !task ||
        !task.recurrence_type ||
        !fromDate ||
        isNaN(fromDate.getTime())
    ) {
        return null;
    }

    const startDate = new Date(fromDate.getTime());

    switch (task.recurrence_type) {
        case 'daily':
            return inLocalTime(startDate, timezone, (date) =>
                calculateDailyRecurrence(date, task.recurrence_interval || 1)
            );

        case 'weekly':
            return inLocalTime(startDate, timezone, (date) =>
                calculateWeeklyRecurrence(
                    date,
                    task.recurrence_interval || 1,
                    task.recurrence_weekday,
                    task.recurrence_weekdays,
                    'UTC'
                )
            );

        case 'monthly':
            return inLocalTime(startDate, timezone, (date) =>
                calculateMonthlyRecurrence(
                    date,
                    task.recurrence_interval || 1,
                    task.recurrence_month_day
                )
            );

        case 'monthly_weekday':
            return inLocalTime(startDate, timezone, (date) =>
                calculateMonthlyWeekdayRecurrence(
                    date,
                    task.recurrence_interval || 1,
                    task.recurrence_weekday,
                    task.recurrence_week_of_month
                )
            );

        case 'monthly_last_day':
            return inLocalTime(startDate, timezone, (date) =>
                calculateMonthlyLastDayRecurrence(
                    date,
                    task.recurrence_interval || 1
                )
            );

        default:
            return null;
    }
};

const calculateDailyRecurrence = (fromDate, interval) => {
    const nextDate = new Date(fromDate);
    nextDate.setUTCDate(nextDate.getUTCDate() + interval);
    return nextDate;
};

const calculateWeeklyRecurrence = (
    fromDate,
    interval,
    weekday,
    weekdays,
    timezone = 'UTC'
) => {
    const nextDate = new Date(fromDate);

    // Handle multiple weekdays (e.g. Tuesday AND Thursday)
    const parsedWeekdays = weekdays
        ? Array.isArray(weekdays)
            ? weekdays
            : JSON.parse(weekdays)
        : null;

    if (parsedWeekdays && parsedWeekdays.length > 0) {
        const sorted = [...parsedWeekdays].sort((a, b) => a - b);
        // Read the weekday in the user's timezone, not getUTCDay(): fromDate
        // may represent "local midnight" as a UTC instant, whose UTC calendar
        // day is the previous day for positive-UTC-offset timezones.
        const currentDay = getWeekdayInTimezone(nextDate, timezone);

        // Find next weekday in calendar order (accounting for week wrap)
        let nextWeekday = null;
        let daysToNext = null;

        for (let i = 1; i <= 7; i++) {
            const testDay = (currentDay + i) % 7;
            if (sorted.includes(testDay)) {
                nextWeekday = testDay;
                daysToNext = i;
                break;
            }
        }

        if (daysToNext === null) {
            // No weekday found (shouldn't happen), fallback
            daysToNext = interval * 7;
        } else if (daysToNext < 7) {
            // Next weekday is within current 7-day period
            // Determine if we should skip weeks based on interval
            const isAdjacentDay = daysToNext === 1;

            // Determine if current day is the last weekday in the pattern
            // (considering calendar order, where the highest day number is last,
            // except Sunday(0) which wraps around)
            const maxWeekday = Math.max(...sorted);
            const isOnLastWeekday = currentDay === maxWeekday;

            // Special case: if pattern includes Sunday(0), check if we're on it
            // and all other weekdays are higher (meaning we're at the end of the pattern)
            const hasSunday = sorted.includes(0);
            const isOnSundayWithHigherDays =
                currentDay === 0 && sorted.every((d) => d === 0 || d > 0);

            // Counting from a day outside the pattern (completed on another
            // weekday, or no due date) starts a fresh cycle, so the interval
            // applies in full.
            const isOffPattern = !sorted.includes(currentDay);

            if (
                interval > 1 &&
                (isOffPattern ||
                    (!isAdjacentDay &&
                        (isOnLastWeekday || isOnSundayWithHigherDays)))
            ) {
                // Off the pattern, or on the last weekday of the pattern
                // cycle: add interval skip
                daysToNext += (interval - 1) * 7;
            }
        } else {
            // Next occurrence is 7 days away, add interval skip
            daysToNext += (interval - 1) * 7;
        }

        nextDate.setUTCDate(nextDate.getUTCDate() + daysToNext);
    } else if (weekday !== null && weekday !== undefined) {
        const currentWeekday = getWeekdayInTimezone(nextDate, timezone);
        let daysUntilTarget = (weekday - currentWeekday + 7) % 7;

        if (daysUntilTarget === 0) {
            daysUntilTarget = interval * 7;
        } else if (interval > 1 && daysUntilTarget < 7) {
            daysUntilTarget += (interval - 1) * 7;
        }

        nextDate.setUTCDate(nextDate.getUTCDate() + daysUntilTarget);
    } else {
        nextDate.setUTCDate(nextDate.getUTCDate() + interval * 7);
    }

    return nextDate;
};

const calculateMonthlyRecurrence = (fromDate, interval, dayOfMonth) => {
    const nextDate = new Date(fromDate);
    const targetDay = dayOfMonth || fromDate.getUTCDate();

    const targetMonth = nextDate.getUTCMonth() + interval;
    const targetYear = nextDate.getUTCFullYear() + Math.floor(targetMonth / 12);
    const finalMonth = targetMonth % 12;

    const maxDay = new Date(
        Date.UTC(targetYear, finalMonth + 1, 0)
    ).getUTCDate();
    const finalDay = Math.min(targetDay, maxDay);

    const result = new Date(
        Date.UTC(
            targetYear,
            finalMonth,
            finalDay,
            fromDate.getUTCHours(),
            fromDate.getUTCMinutes(),
            fromDate.getUTCSeconds(),
            fromDate.getUTCMilliseconds()
        )
    );

    return result;
};

const calculateMonthlyWeekdayRecurrence = (
    fromDate,
    interval,
    weekday,
    weekOfMonth
) => {
    // Step to the target month from its year and month, not with setUTCMonth:
    // from the 29th-31st that overflows into the month after (30 January +
    // 1 month = "30 February" = 2 March), which would skip a month.
    const totalMonths = fromDate.getUTCMonth() + interval;
    const targetYear = fromDate.getUTCFullYear() + Math.floor(totalMonths / 12);
    const targetMonth = totalMonths % 12;

    const firstOfMonth = new Date(Date.UTC(targetYear, targetMonth, 1));
    const firstWeekday = firstOfMonth.getUTCDay();

    const daysToAdd = (weekday - firstWeekday + 7) % 7;
    const firstOccurrence = new Date(firstOfMonth);
    firstOccurrence.setUTCDate(1 + daysToAdd);

    const targetDate = new Date(firstOccurrence);
    targetDate.setUTCDate(firstOccurrence.getUTCDate() + (weekOfMonth - 1) * 7);

    if (targetDate.getUTCMonth() !== targetMonth) {
        targetDate.setUTCDate(targetDate.getUTCDate() - 7);
    }

    targetDate.setUTCHours(
        fromDate.getUTCHours(),
        fromDate.getUTCMinutes(),
        fromDate.getUTCSeconds(),
        fromDate.getUTCMilliseconds()
    );

    return targetDate;
};

const calculateMonthlyLastDayRecurrence = (fromDate, interval) => {
    // Calculate target year and month directly to avoid date overflow
    // (e.g., Jan 31 + 1 month via setUTCMonth would overflow to March)
    const currentMonth = fromDate.getUTCMonth();
    const currentYear = fromDate.getUTCFullYear();

    const totalMonths = currentMonth + interval;
    const targetYear = currentYear + Math.floor(totalMonths / 12);
    const targetMonth = totalMonths % 12;

    // Get last day of target month by creating date at day 0 of following month
    const lastDayOfMonth = new Date(
        Date.UTC(
            targetYear,
            targetMonth + 1, // next month
            0, // day 0 = last day of previous month
            fromDate.getUTCHours(),
            fromDate.getUTCMinutes(),
            fromDate.getUTCSeconds(),
            fromDate.getUTCMilliseconds()
        )
    );

    return lastDayOfMonth;
};

const getFirstWeekdayOfMonth = (year, month, weekday) => {
    const firstOfMonth = new Date(year, month, 1);
    const firstWeekday = firstOfMonth.getDay();
    const daysToAdd = (weekday - firstWeekday + 7) % 7;
    return new Date(year, month, 1 + daysToAdd);
};

const getLastWeekdayOfMonth = (year, month, weekday) => {
    const lastOfMonth = new Date(year, month + 1, 0);
    const lastWeekday = lastOfMonth.getDay();
    const daysToSubtract = (lastWeekday - weekday + 7) % 7;
    return new Date(year, month, lastOfMonth.getDate() - daysToSubtract);
};

const getNthWeekdayOfMonth = (year, month, weekday, n) => {
    const firstOccurrence = getFirstWeekdayOfMonth(year, month, weekday);
    const targetDate = new Date(firstOccurrence);
    targetDate.setDate(firstOccurrence.getDate() + (n - 1) * 7);

    if (targetDate.getMonth() !== month) {
        return null;
    }

    return targetDate;
};

// The end date is the last day the task can fall on, in the user's timezone.
const shouldGenerateNextTask = (task, nextDate, timezone = 'UTC') =>
    !isAfterRecurrenceEnd(nextDate, task.recurrence_end_date, timezone);

const calculateVirtualOccurrences = (
    task,
    count = 7,
    startFrom = null,
    userTimezone = 'UTC'
) => {
    const occurrences = [];

    // Parse start date properly in user's timezone
    let currentDate;
    if (startFrom) {
        if (typeof startFrom === 'string') {
            // Parse date string in user's timezone
            currentDate = moment.tz(startFrom, userTimezone).toDate();
        } else {
            currentDate = new Date(startFrom);
        }
    } else if (task.due_date) {
        // Parse task due_date in UTC (since it comes from database)
        currentDate = new Date(task.due_date);
    } else {
        // Get current date in user's timezone
        currentDate = moment.tz(userTimezone).startOf('day').toDate();
    }

    let iterationCount = 0;
    const MAX_ITERATIONS = 100;

    while (occurrences.length < count && iterationCount < MAX_ITERATIONS) {
        if (!shouldGenerateNextTask(task, currentDate, userTimezone)) {
            break;
        }

        // Date-only occurrences stay a calendar string. A timed occurrence
        // must keep the real instant: a YYYY-MM-DD string is parsed as UTC
        // midnight, so Upcoming would show that clock (00:00, or 12:00 in
        // UTC+12) instead of the stored due time.
        const dateInUserTz = moment
            .utc(currentDate)
            .tz(userTimezone)
            .format('YYYY-MM-DD');

        occurrences.push({
            due_date: task.due_has_time ? new Date(currentDate) : dateInUserTz,
            is_virtual: true,
        });

        if (task.due_has_time) {
            // For timed recurrences, advance the calendar date using local
            // calendar arithmetic in userTimezone so advancing days/weeks is
            // immune to UTC hour shifts across DST (e.g. 00:30 on the autumn
            // fall-back day). Then rebuild the next instant with the parent's
            // local wall-clock time.
            const currentLocal = moment.tz(currentDate, userTimezone);
            let nextDateInUserTz;
            if (task.recurrence_type === 'daily') {
                nextDateInUserTz = currentLocal
                    .add(task.recurrence_interval || 1, 'days')
                    .format('YYYY-MM-DD');
            } else if (
                task.recurrence_type === 'weekly' &&
                !task.recurrence_weekdays &&
                (task.recurrence_weekday === null ||
                    task.recurrence_weekday === undefined ||
                    task.recurrence_weekday === currentLocal.day())
            ) {
                nextDateInUserTz = currentLocal
                    .add(task.recurrence_interval || 1, 'weeks')
                    .format('YYYY-MM-DD');
            } else {
                const localMidday = moment
                    .tz(
                        `${currentLocal.format('YYYY-MM-DD')} 12:00:00`,
                        'YYYY-MM-DD HH:mm:ss',
                        userTimezone
                    )
                    .toDate();
                const nextMidday = calculateNextDueDate(
                    task,
                    localMidday,
                    userTimezone
                );
                if (!nextMidday) break;
                nextDateInUserTz = moment(nextMidday)
                    .tz(userTimezone)
                    .format('YYYY-MM-DD');
            }

            const parentInstant = task.due_date
                ? moment.utc(task.due_date)
                : moment.utc(startFrom || currentDate);
            const parentLocal = parentInstant.tz(userTimezone);
            currentDate = moment
                .tz(
                    `${nextDateInUserTz} ${parentLocal.format('HH:mm:ss.SSS')}`,
                    'YYYY-MM-DD HH:mm:ss.SSS',
                    userTimezone
                )
                .toDate();
        } else {
            currentDate = calculateNextDueDate(task, currentDate, userTimezone);
            if (!currentDate) break;
        }

        iterationCount++;
    }

    return occurrences;
};

module.exports = {
    calculateNextDueDate,
    calculateDailyRecurrence,
    calculateWeeklyRecurrence,
    calculateMonthlyRecurrence,
    calculateMonthlyWeekdayRecurrence,
    calculateMonthlyLastDayRecurrence,
    calculateVirtualOccurrences,
    shouldGenerateNextTask,
    getFirstWeekdayOfMonth,
    getLastWeekdayOfMonth,
    getNthWeekdayOfMonth,
    _getFirstWeekdayOfMonth: getFirstWeekdayOfMonth,
    _getLastWeekdayOfMonth: getLastWeekdayOfMonth,
    _getNthWeekdayOfMonth: getNthWeekdayOfMonth,
    _shouldGenerateNextTask: shouldGenerateNextTask,
};
