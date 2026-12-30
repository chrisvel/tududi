const moment = require('moment-timezone');
const {
    calculateNextDueDate,
    calculateDailyRecurrence,
    calculateWeeklyRecurrence,
    calculateMonthlyRecurrence,
    calculateMonthlyWeekdayRecurrence,
    calculateMonthlyLastDayRecurrence,
    calculateVirtualOccurrences,
} = require('../../../../modules/tasks/recurringTaskService');

describe('RecurringTaskService - UTC Consistency', () => {
    describe('calculateDailyRecurrence', () => {
        it('should add days using UTC date methods', () => {
            const startDate = new Date(Date.UTC(2026, 0, 15, 23, 59, 59, 999));
            const result = calculateDailyRecurrence(startDate, 1);

            expect(result.getUTCDate()).toBe(16);
            expect(result.getUTCMonth()).toBe(0);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should handle month boundaries in UTC', () => {
            const jan31 = new Date(Date.UTC(2026, 0, 31, 12, 0, 0, 0));
            const result = calculateDailyRecurrence(jan31, 1);

            expect(result.getUTCDate()).toBe(1);
            expect(result.getUTCMonth()).toBe(1);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should handle year boundaries in UTC', () => {
            const dec31 = new Date(Date.UTC(2025, 11, 31, 23, 59, 59, 999));
            const result = calculateDailyRecurrence(dec31, 1);

            expect(result.getUTCDate()).toBe(1);
            expect(result.getUTCMonth()).toBe(0);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should preserve time component', () => {
            const startDate = new Date(Date.UTC(2026, 0, 15, 23, 59, 59, 999));
            const result = calculateDailyRecurrence(startDate, 1);

            expect(result.getUTCHours()).toBe(23);
            expect(result.getUTCMinutes()).toBe(59);
            expect(result.getUTCSeconds()).toBe(59);
            expect(result.getUTCMilliseconds()).toBe(999);
        });

        it('should work correctly for large intervals', () => {
            const startDate = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0));
            const result = calculateDailyRecurrence(startDate, 365);

            expect(result.getUTCDate()).toBe(1);
            expect(result.getUTCMonth()).toBe(0);
            expect(result.getUTCFullYear()).toBe(2027);
        });

        it('should work correctly with interval=7 (weekly equivalent)', () => {
            const monday = new Date(Date.UTC(2026, 2, 9, 0, 0, 0, 0));
            const result = calculateDailyRecurrence(monday, 7);

            expect(result.getUTCDate()).toBe(16);
            expect(result.getUTCDay()).toBe(1);
        });
    });

    describe('calculateWeeklyRecurrence', () => {
        it('should calculate next weekday using UTC day of week', () => {
            const tuesday = new Date(Date.UTC(2026, 2, 10, 12, 0, 0, 0));
            const result = calculateWeeklyRecurrence(tuesday, 1, 4, null);

            expect(result.getUTCDay()).toBe(4);
            expect(result.getUTCDate()).toBe(12);
        });

        it('should handle week boundaries across UTC midnight', () => {
            const saturday = new Date(Date.UTC(2026, 2, 14, 23, 59, 59, 999));
            const result = calculateWeeklyRecurrence(saturday, 1, 1, null);

            expect(result.getUTCDay()).toBe(1);
            expect(result.getUTCDate()).toBe(16);
        });

        it('should handle bi-weekly recurrence', () => {
            const monday = new Date(Date.UTC(2026, 2, 9, 0, 0, 0, 0));
            const result = calculateWeeklyRecurrence(monday, 2, 1, null);

            expect(result.getUTCDate()).toBe(23);
            expect(result.getUTCDay()).toBe(1);
        });

        it('should handle multiple weekdays correctly', () => {
            const tuesday = new Date(Date.UTC(2026, 2, 10, 0, 0, 0, 0));
            const weekdays = [2, 4];
            const result = calculateWeeklyRecurrence(
                tuesday,
                1,
                null,
                weekdays
            );

            expect(result.getUTCDay()).toBe(4);
            expect(result.getUTCDate()).toBe(12);
        });

        it('should wrap to next week when past all weekdays in current week', () => {
            const friday = new Date(Date.UTC(2026, 2, 13, 0, 0, 0, 0));
            const weekdays = [1, 3];
            const result = calculateWeeklyRecurrence(friday, 1, null, weekdays);

            expect(result.getUTCDay()).toBe(1);
            expect(result.getUTCDate()).toBe(16);
        });

        it('should handle month boundaries when wrapping weeks', () => {
            const thursday = new Date(Date.UTC(2026, 0, 29, 0, 0, 0, 0));
            const result = calculateWeeklyRecurrence(thursday, 1, 1, null);

            expect(result.getUTCDay()).toBe(1);
            expect(result.getUTCMonth()).toBe(1);
            expect(result.getUTCDate()).toBe(2);
        });

        it('should preserve time component', () => {
            const tuesday = new Date(Date.UTC(2026, 2, 10, 14, 30, 45, 123));
            const result = calculateWeeklyRecurrence(tuesday, 1, 4, null);

            expect(result.getUTCHours()).toBe(14);
            expect(result.getUTCMinutes()).toBe(30);
            expect(result.getUTCSeconds()).toBe(45);
            expect(result.getUTCMilliseconds()).toBe(123);
        });
    });

    describe('calculateMonthlyRecurrence', () => {
        it('should use UTC month and date for calculations', () => {
            const jan15 = new Date(Date.UTC(2026, 0, 15, 12, 0, 0, 0));
            const result = calculateMonthlyRecurrence(jan15, 1, 15);

            expect(result.getUTCDate()).toBe(15);
            expect(result.getUTCMonth()).toBe(1);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should handle Jan 31 → Feb 28 in non-leap year', () => {
            const jan31 = new Date(Date.UTC(2026, 0, 31, 0, 0, 0, 0));
            const result = calculateMonthlyRecurrence(jan31, 1, 31);

            expect(result.getUTCDate()).toBe(28);
            expect(result.getUTCMonth()).toBe(1);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should handle Jan 31 → Feb 29 in leap year', () => {
            const jan31 = new Date(Date.UTC(2024, 0, 31, 0, 0, 0, 0));
            const result = calculateMonthlyRecurrence(jan31, 1, 31);

            expect(result.getUTCDate()).toBe(29);
            expect(result.getUTCMonth()).toBe(1);
            expect(result.getUTCFullYear()).toBe(2024);
        });

        it('should handle month-end clamping for short months', () => {
            const jan31 = new Date(Date.UTC(2026, 0, 31, 0, 0, 0, 0));
            const result = calculateMonthlyRecurrence(jan31, 3, 31);

            expect(result.getUTCDate()).toBe(30);
            expect(result.getUTCMonth()).toBe(3);
        });

        it('should handle year rollover', () => {
            const dec15 = new Date(Date.UTC(2025, 11, 15, 0, 0, 0, 0));
            const result = calculateMonthlyRecurrence(dec15, 1, 15);

            expect(result.getUTCDate()).toBe(15);
            expect(result.getUTCMonth()).toBe(0);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should preserve UTC time component', () => {
            const jan15 = new Date(Date.UTC(2026, 0, 15, 23, 59, 59, 999));
            const result = calculateMonthlyRecurrence(jan15, 1, 15);

            expect(result.getUTCHours()).toBe(23);
            expect(result.getUTCMinutes()).toBe(59);
            expect(result.getUTCSeconds()).toBe(59);
            expect(result.getUTCMilliseconds()).toBe(999);
        });

        it('should handle multi-month intervals', () => {
            const jan15 = new Date(Date.UTC(2026, 0, 15, 0, 0, 0, 0));
            const result = calculateMonthlyRecurrence(jan15, 3, 15);

            expect(result.getUTCDate()).toBe(15);
            expect(result.getUTCMonth()).toBe(3);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should handle intervals that span multiple years', () => {
            const jan15 = new Date(Date.UTC(2026, 0, 15, 0, 0, 0, 0));
            const result = calculateMonthlyRecurrence(jan15, 15, 15);

            expect(result.getUTCDate()).toBe(15);
            expect(result.getUTCMonth()).toBe(3);
            expect(result.getUTCFullYear()).toBe(2027);
        });
    });

    describe('calculateMonthlyWeekdayRecurrence', () => {
        it('should find Nth weekday of month using UTC', () => {
            const firstMonday = new Date(Date.UTC(2026, 2, 2, 0, 0, 0, 0));
            const result = calculateMonthlyWeekdayRecurrence(
                firstMonday,
                1,
                1,
                2
            );

            expect(result.getUTCDay()).toBe(1);
            expect(result.getUTCMonth()).toBe(3);
            const date = result.getUTCDate();
            expect(date).toBeGreaterThanOrEqual(8);
            expect(date).toBeLessThanOrEqual(14);
        });

        it('should handle 1st weekday of month', () => {
            const someMonday = new Date(Date.UTC(2026, 2, 16, 0, 0, 0, 0));
            const result = calculateMonthlyWeekdayRecurrence(
                someMonday,
                1,
                1,
                1
            );

            expect(result.getUTCDay()).toBe(1);
            expect(result.getUTCMonth()).toBe(3);
            expect(result.getUTCDate()).toBeLessThanOrEqual(7);
        });

        it('does not skip February after a last Friday on the 30th', () => {
            // 30 January 2026 is the last (5th-week) Friday of January.
            const lastFridayOfJanuary = new Date(
                Date.UTC(2026, 0, 30, 0, 0, 0, 0)
            );
            const result = calculateMonthlyWeekdayRecurrence(
                lastFridayOfJanuary,
                1,
                5,
                5
            );

            expect(result.toISOString()).toBe('2026-02-27T00:00:00.000Z');
        });

        it('does not skip November after a last Saturday on the 31st', () => {
            const lastSaturdayOfOctober = new Date(
                Date.UTC(2026, 9, 31, 0, 0, 0, 0)
            );
            const result = calculateMonthlyWeekdayRecurrence(
                lastSaturdayOfOctober,
                1,
                6,
                5
            );

            expect(result.toISOString()).toBe('2026-11-28T00:00:00.000Z');
        });

        it('should handle 3rd Friday of month', () => {
            const someFriday = new Date(Date.UTC(2026, 2, 20, 0, 0, 0, 0));
            const result = calculateMonthlyWeekdayRecurrence(
                someFriday,
                1,
                5,
                3
            );

            expect(result.getUTCDay()).toBe(5);
            expect(result.getUTCMonth()).toBe(3);
            const date = result.getUTCDate();
            expect(date).toBeGreaterThanOrEqual(15);
            expect(date).toBeLessThanOrEqual(21);
        });

        it('should handle overflow when 5th week does not exist', () => {
            const someDay = new Date(Date.UTC(2026, 2, 1, 0, 0, 0, 0));
            const result = calculateMonthlyWeekdayRecurrence(someDay, 1, 1, 5);

            expect(result.getUTCMonth()).toBe(3);
            const date = result.getUTCDate();
            expect(date).toBeLessThan(29);
        });

        it('should preserve UTC time component', () => {
            const monday = new Date(Date.UTC(2026, 2, 2, 15, 30, 45, 500));
            const result = calculateMonthlyWeekdayRecurrence(monday, 1, 1, 1);

            expect(result.getUTCHours()).toBe(15);
            expect(result.getUTCMinutes()).toBe(30);
            expect(result.getUTCSeconds()).toBe(45);
            expect(result.getUTCMilliseconds()).toBe(500);
        });
    });

    describe('calculateMonthlyLastDayRecurrence', () => {
        it('should calculate last day of next month', () => {
            const jan31 = new Date(Date.UTC(2026, 0, 31, 0, 0, 0, 0));
            const result = calculateMonthlyLastDayRecurrence(jan31, 1);

            expect(result.getUTCDate()).toBe(28);
            expect(result.getUTCMonth()).toBe(1);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should handle February in leap year', () => {
            const jan31 = new Date(Date.UTC(2024, 0, 31, 0, 0, 0, 0));
            const result = calculateMonthlyLastDayRecurrence(jan31, 1);

            expect(result.getUTCDate()).toBe(29);
            expect(result.getUTCMonth()).toBe(1);
        });

        it('should handle 31-day months', () => {
            const feb28 = new Date(Date.UTC(2026, 1, 28, 0, 0, 0, 0));
            const result = calculateMonthlyLastDayRecurrence(feb28, 1);

            expect(result.getUTCDate()).toBe(31);
            expect(result.getUTCMonth()).toBe(2);
        });

        it('should handle 30-day months', () => {
            const mar31 = new Date(Date.UTC(2026, 2, 31, 0, 0, 0, 0));
            const result = calculateMonthlyLastDayRecurrence(mar31, 1);

            expect(result.getUTCDate()).toBe(30);
            expect(result.getUTCMonth()).toBe(3);
        });

        it('should handle year boundaries', () => {
            const dec31 = new Date(Date.UTC(2025, 11, 31, 0, 0, 0, 0));
            const result = calculateMonthlyLastDayRecurrence(dec31, 1);

            expect(result.getUTCDate()).toBe(31);
            expect(result.getUTCMonth()).toBe(0);
            expect(result.getUTCFullYear()).toBe(2026);
        });

        it('should preserve UTC time component', () => {
            const jan31 = new Date(Date.UTC(2026, 0, 31, 23, 59, 59, 999));
            const result = calculateMonthlyLastDayRecurrence(jan31, 1);

            expect(result.getUTCHours()).toBe(23);
            expect(result.getUTCMinutes()).toBe(59);
            expect(result.getUTCSeconds()).toBe(59);
            expect(result.getUTCMilliseconds()).toBe(999);
        });
    });

    describe('calculateVirtualOccurrences', () => {
        it('should generate consistent dates in UTC', () => {
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };
            const startDate = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0));

            const occurrences = calculateVirtualOccurrences(task, 7, startDate);

            expect(occurrences).toHaveLength(7);
            expect(occurrences[0].due_date).toBe('2026-01-01');
            expect(occurrences[1].due_date).toBe('2026-01-02');
            expect(occurrences[6].due_date).toBe('2026-01-07');
        });

        it('keeps the clock when the series has a due time', () => {
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
                due_has_time: true,
            };
            const startDate = new Date(Date.UTC(2026, 0, 1, 15, 30, 0, 0));

            const occurrences = calculateVirtualOccurrences(
                task,
                3,
                startDate,
                'UTC'
            );

            expect(occurrences).toHaveLength(3);
            expect(occurrences[0].due_date).toBeInstanceOf(Date);
            expect(occurrences[0].due_date.toISOString()).toBe(
                '2026-01-01T15:30:00.000Z'
            );
            expect(occurrences[1].due_date.toISOString()).toBe(
                '2026-01-02T15:30:00.000Z'
            );
            expect(occurrences[2].due_date.toISOString()).toBe(
                '2026-01-03T15:30:00.000Z'
            );
        });

        it('keeps wall-clock due time across autumn DST transition in Europe/Berlin', () => {
            const timezone = 'Europe/Berlin';
            // 2026-10-24 09:00 CEST (UTC+2) is 2026-10-24T07:00:00.000Z
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
                due_has_time: true,
                due_date: moment.tz('2026-10-24 09:00', timezone).toDate(),
            };

            const occurrences = calculateVirtualOccurrences(
                task,
                4,
                null,
                timezone
            );

            expect(occurrences).toHaveLength(4);
            const formatted = occurrences.map((o) => ({
                date: moment(o.due_date).tz(timezone).format('YYYY-MM-DD'),
                time: moment(o.due_date).tz(timezone).format('HH:mm'),
            }));

            expect(formatted).toEqual([
                { date: '2026-10-24', time: '09:00' },
                { date: '2026-10-25', time: '09:00' },
                { date: '2026-10-26', time: '09:00' },
                { date: '2026-10-27', time: '09:00' },
            ]);
        });

        it('should respect end date limit', () => {
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
                recurrence_end_date: new Date(Date.UTC(2026, 0, 5, 23, 59, 59)),
            };
            const startDate = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0));

            const occurrences = calculateVirtualOccurrences(
                task,
                10,
                startDate
            );

            expect(occurrences.length).toBeLessThanOrEqual(5);
        });

        it.each([
            ['UTC', '2030-04-08T23:59:59.999Z'],
            ['Asia/Tokyo', '2030-04-08T14:59:59.999Z'],
            ['America/New_York', '2030-04-09T03:59:59.999Z'],
        ])('should include the end date in %s', (timezone, dueDate) => {
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
                due_date: new Date(dueDate),
                recurrence_end_date: new Date('2030-04-10T00:00:00.000Z'),
            };

            const occurrences = calculateVirtualOccurrences(
                task,
                7,
                null,
                timezone
            );

            expect(occurrences.map((o) => o.due_date)).toEqual([
                '2030-04-08',
                '2030-04-09',
                '2030-04-10',
            ]);
        });

        it('should handle weekly recurrence', () => {
            const task = {
                recurrence_type: 'weekly',
                recurrence_interval: 1,
                recurrence_weekday: 1,
            };
            const monday = new Date(Date.UTC(2026, 2, 9, 0, 0, 0, 0));

            const occurrences = calculateVirtualOccurrences(task, 3, monday);

            expect(occurrences).toHaveLength(3);
            expect(occurrences[0].due_date).toBe('2026-03-09');
            expect(occurrences[1].due_date).toBe('2026-03-16');
            expect(occurrences[2].due_date).toBe('2026-03-23');
        });

        it('should handle monthly recurrence across months', () => {
            const task = {
                recurrence_type: 'monthly',
                recurrence_interval: 1,
                recurrence_month_day: 15,
            };
            const jan15 = new Date(Date.UTC(2026, 0, 15, 0, 0, 0, 0));

            const occurrences = calculateVirtualOccurrences(task, 3, jan15);

            expect(occurrences).toHaveLength(3);
            expect(occurrences[0].due_date).toBe('2026-01-15');
            expect(occurrences[1].due_date).toBe('2026-02-15');
            expect(occurrences[2].due_date).toBe('2026-03-15');
        });

        it('should mark all occurrences as virtual', () => {
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };
            const startDate = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0));

            const occurrences = calculateVirtualOccurrences(task, 3, startDate);

            occurrences.forEach((occurrence) => {
                expect(occurrence.is_virtual).toBe(true);
            });
        });

        it('keeps Europe/Berlin wall clock across autumn DST for daily timed virtual rows', () => {
            const moment = require('moment-timezone');
            // 2026-10-24 09:00 Europe/Berlin is still CEST (UTC+2) → 07:00Z
            // 2026-10-25 is the first day after the clocks fall back (CET UTC+1).
            const start = moment
                .tz('2026-10-24 09:00:00', 'Europe/Berlin')
                .toDate();
            const task = {
                due_date: start,
                due_has_time: true,
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };

            const occurrences = calculateVirtualOccurrences(
                task,
                4,
                start,
                'Europe/Berlin'
            );

            expect(occurrences).toHaveLength(4);
            const localHours = occurrences.map((o) =>
                moment(o.due_date)
                    .tz('Europe/Berlin')
                    .format('YYYY-MM-DD HH:mm')
            );
            expect(localHours).toEqual([
                '2026-10-24 09:00',
                '2026-10-25 09:00',
                '2026-10-26 09:00',
                '2026-10-27 09:00',
            ]);
        });

        it('advances daily 00:30 task across autumn DST without getting stuck', () => {
            const moment = require('moment-timezone');
            const start = moment
                .tz('2026-10-24 00:30:00', 'Europe/Berlin')
                .toDate();
            const task = {
                due_date: start,
                due_has_time: true,
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };

            const occurrences = calculateVirtualOccurrences(
                task,
                5,
                start,
                'Europe/Berlin'
            );

            expect(occurrences).toHaveLength(5);
            const localFormatted = occurrences.map((o) =>
                moment(o.due_date)
                    .tz('Europe/Berlin')
                    .format('YYYY-MM-DD HH:mm')
            );
            expect(localFormatted).toEqual([
                '2026-10-24 00:30',
                '2026-10-25 00:30',
                '2026-10-26 00:30',
                '2026-10-27 00:30',
                '2026-10-28 00:30',
            ]);
        });

        it('advances weekly 00:30 task across autumn DST to next Sunday without landing on Saturday', () => {
            const moment = require('moment-timezone');
            const start = moment
                .tz('2026-10-18 00:30:00', 'Europe/Berlin')
                .toDate();
            const task = {
                due_date: start,
                due_has_time: true,
                recurrence_type: 'weekly',
                recurrence_interval: 1,
                recurrence_weekday: 0,
            };

            const occurrences = calculateVirtualOccurrences(
                task,
                4,
                start,
                'Europe/Berlin'
            );

            expect(occurrences).toHaveLength(4);
            const localFormatted = occurrences.map((o) =>
                moment(o.due_date)
                    .tz('Europe/Berlin')
                    .format('YYYY-MM-DD HH:mm')
            );
            expect(localFormatted).toEqual([
                '2026-10-18 00:30',
                '2026-10-25 00:30',
                '2026-11-01 00:30',
                '2026-11-08 00:30',
            ]);
        });

        it('advances daily 00:30 and 02:30 tasks across spring 2027 DST change', () => {
            const moment = require('moment-timezone');
            const start0030 = moment
                .tz('2027-03-27 00:30:00', 'Europe/Berlin')
                .toDate();
            const task0030 = {
                due_date: start0030,
                due_has_time: true,
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };

            const occurrences0030 = calculateVirtualOccurrences(
                task0030,
                4,
                start0030,
                'Europe/Berlin'
            );

            expect(occurrences0030).toHaveLength(4);
            const formatted0030 = occurrences0030.map((o) =>
                moment(o.due_date)
                    .tz('Europe/Berlin')
                    .format('YYYY-MM-DD HH:mm')
            );
            expect(formatted0030).toEqual([
                '2027-03-27 00:30',
                '2027-03-28 00:30',
                '2027-03-29 00:30',
                '2027-03-30 00:30',
            ]);

            const start0230 = moment
                .tz('2027-03-27 02:30:00', 'Europe/Berlin')
                .toDate();
            const task0230 = {
                due_date: start0230,
                due_has_time: true,
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };

            const occurrences0230 = calculateVirtualOccurrences(
                task0230,
                4,
                start0230,
                'Europe/Berlin'
            );

            expect(occurrences0230).toHaveLength(4);
            const formatted0230 = occurrences0230.map((o) =>
                moment(o.due_date)
                    .tz('Europe/Berlin')
                    .format('YYYY-MM-DD HH:mm')
            );
            expect(formatted0230).toEqual([
                '2027-03-27 02:30',
                '2027-03-28 03:30',
                '2027-03-29 02:30',
                '2027-03-30 02:30',
            ]);
        });

        it('should respect MAX_ITERATIONS to prevent infinite loops', () => {
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };
            const startDate = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0));

            const occurrences = calculateVirtualOccurrences(
                task,
                1000,
                startDate
            );

            expect(occurrences.length).toBeLessThanOrEqual(100);
        });
    });

    describe('calculateNextDueDate - UTC Independence', () => {
        it('should calculate daily recurrence identically regardless of server timezone', () => {
            const startDate = new Date(Date.UTC(2026, 0, 15, 12, 0, 0, 0));
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };

            const result = calculateNextDueDate(task, startDate);

            expect(result.toISOString().split('T')[0]).toBe('2026-01-16');
            expect(result.getUTCDate()).toBe(16);
        });

        it('should preserve UTC midnight when calculating', () => {
            const midnight = new Date(Date.UTC(2026, 0, 15, 0, 0, 0, 0));
            const task = {
                recurrence_type: 'daily',
                recurrence_interval: 1,
            };

            const result = calculateNextDueDate(task, midnight);

            expect(result.getUTCHours()).toBe(0);
            expect(result.getUTCMinutes()).toBe(0);
            expect(result.getUTCSeconds()).toBe(0);
            expect(result.getUTCMilliseconds()).toBe(0);
        });

        it('should keep a monthly due date on its local day in the user timezone', () => {
            const localDay = (date, tz) =>
                moment.tz(date, tz).format('YYYY-MM-DD');
            // date-only due dates are stored as the end of the local day
            const endOfDay = (day, tz) =>
                moment.tz(day, tz).endOf('day').toDate();

            const monthly = {
                recurrence_type: 'monthly',
                recurrence_interval: 1,
                recurrence_month_day: 15,
            };
            const lastDay = {
                recurrence_type: 'monthly_last_day',
                recurrence_interval: 1,
            };

            for (const tz of ['America/New_York', 'Europe/Berlin']) {
                expect(
                    localDay(
                        calculateNextDueDate(
                            monthly,
                            endOfDay('2026-03-15', tz),
                            tz
                        ),
                        tz
                    )
                ).toBe('2026-04-15');
                expect(
                    localDay(
                        calculateNextDueDate(
                            lastDay,
                            endOfDay('2026-03-31', tz),
                            tz
                        ),
                        tz
                    )
                ).toBe('2026-04-30');
            }
        });

        it('should keep daily and weekly due dates on local days across DST', () => {
            const tz = 'Europe/Berlin'; // DST starts 2027-03-28
            const local = (date) =>
                moment.tz(date, tz).format('YYYY-MM-DD HH:mm');
            const endOfDay = (day) => moment.tz(day, tz).endOf('day').toDate();

            const daily = { recurrence_type: 'daily', recurrence_interval: 1 };
            const monday = {
                recurrence_type: 'weekly',
                recurrence_interval: 1,
                recurrence_weekday: 1,
            };

            expect(
                local(calculateNextDueDate(daily, endOfDay('2027-03-27'), tz))
            ).toBe('2027-03-28 23:59');
            expect(
                local(calculateNextDueDate(monday, endOfDay('2027-03-22'), tz))
            ).toBe('2027-03-29 23:59');
            expect(
                local(
                    calculateNextDueDate(
                        daily,
                        moment.tz('2027-03-27 09:00', tz).toDate(),
                        tz
                    )
                )
            ).toBe('2027-03-28 09:00');
        });

        it('should handle null or invalid input gracefully', () => {
            expect(calculateNextDueDate(null, new Date())).toBeNull();
            expect(calculateNextDueDate({}, new Date())).toBeNull();
            expect(
                calculateNextDueDate({ recurrence_type: 'daily' }, null)
            ).toBeNull();
            expect(
                calculateNextDueDate(
                    { recurrence_type: 'daily' },
                    new Date('invalid')
                )
            ).toBeNull();
        });

        it('should return null for unknown recurrence type', () => {
            const task = {
                recurrence_type: 'unknown',
                recurrence_interval: 1,
            };
            const result = calculateNextDueDate(
                task,
                new Date(Date.UTC(2026, 0, 1))
            );

            expect(result).toBeNull();
        });
    });
});
