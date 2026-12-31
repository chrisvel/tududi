const {
    parseDueDate,
    parseRecurrence,
    parsePersonRef,
    parseAreaRefs,
} = require('../../../modules/inbox/nlpParsers');
const {
    processInboxItem,
} = require('../../../modules/inbox/inboxProcessingService');

// Friday 2026-09-25, 13:00 in Athens
const NOW = new Date('2026-09-25T10:00:00Z');
const options = { referenceDate: NOW, timezone: 'Europe/Athens' };

describe('inbox natural-language parsing', () => {
    beforeAll(() => {
        jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick'] });
    });

    afterAll(() => {
        jest.useRealTimers();
    });

    describe('parseDueDate', () => {
        it.each([
            ['Call plumber tomorrow', '2026-09-26', 'tomorrow'],
            ['Submit form today', '2026-09-25', 'today'],
            ['Book table next fri', '2026-10-02', 'next fri'],
            ['Follow up in 3 days', '2026-09-28', 'in 3 days'],
            ['Renew passport Oct 12', '2026-10-12', 'Oct 12'],
            ['Pay invoice on monday', '2026-09-28', 'on monday'],
        ])('parses "%s"', (text, date, phrase) => {
            const result = parseDueDate(text, options);
            expect(result).toMatchObject({ date, text: phrase });
            expect(result.removable).toBe(true);
        });

        it.each([
            'I may call later',
            'Buy 3 apples',
            'Walk in the sun',
            'Email me@example.com',
            '#tomorrow is a tag',
            '+"Tomorrow Project" stuff',
            'Read https://example.com/2026/10/12/post',
            'Plan the march',
        ])('ignores "%s"', (text) => {
            expect(parseDueDate(text, options)).toBeNull();
        });

        it('parses the time but keeps a phrase with a time in the title', () => {
            const result = parseDueDate('Dentist tomorrow at 3pm', options);
            expect(result.date).toBe('2026-09-26');
            expect(result.time).toBe('15:00');
            expect(result.removable).toBe(false);
        });

        it.each([
            ['Pay water meter until next thursday', 'until next thursday'],
            ['Send report by friday', 'by friday'],
            ['Taxes due by Oct 12', 'due by Oct 12'],
            ['Renew card before tomorrow', 'before tomorrow'],
        ])('takes the lead word with the phrase in "%s"', (text, phrase) => {
            const result = parseDueDate(text, options);
            expect(result.text).toBe(phrase);
            expect(text.slice(result.index)).toBe(phrase);
        });

        it('leaves the lead word when the phrase has a time', () => {
            const result = parseDueDate(
                'Call back by tomorrow at 3pm',
                options
            );
            expect(result.text).toBe('tomorrow at 3pm');
        });

        it('returns no time for a date-only phrase', () => {
            const result = parseDueDate('Dentist tomorrow', options);
            expect(result.time).toBeNull();
        });

        it('uses the user timezone for "today"', () => {
            const lateEvening = new Date('2026-09-25T22:30:00Z');
            expect(
                parseDueDate('Call today', {
                    referenceDate: lateEvening,
                    timezone: 'Europe/Athens',
                }).date
            ).toBe('2026-09-26');
            expect(
                parseDueDate('Call today', {
                    referenceDate: lateEvening,
                    timezone: 'UTC',
                }).date
            ).toBe('2026-09-25');
        });

        it('resolves relative dates against the reference date', () => {
            const captured = new Date('2026-09-20T09:00:00Z');
            expect(
                parseDueDate('Call tomorrow', {
                    referenceDate: captured,
                    timezone: 'UTC',
                }).date
            ).toBe('2026-09-21');
        });

        it('parses German relative dates and German due-date lead words', () => {
            expect(
                parseDueDate('Rechnung spätestens bis morgen', {
                    ...options,
                    language: 'de',
                })
            ).toMatchObject({
                date: '2026-09-26',
                text: 'spätestens bis morgen',
            });
        });

        it('falls back to English dates for a German-language user', () => {
            expect(
                parseDueDate('Call plumber tomorrow', {
                    ...options,
                    language: 'de',
                })
            ).toMatchObject({ date: '2026-09-26', text: 'tomorrow' });
        });
    });

    describe('parseRecurrence', () => {
        it.each([
            [
                'Journal every day',
                { recurrence_type: 'daily', recurrence_interval: 1 },
                '2026-09-25',
            ],
            [
                'Water plants every 3 days',
                { recurrence_type: 'daily', recurrence_interval: 3 },
                '2026-09-25',
            ],
            [
                'Call mom every other week',
                { recurrence_type: 'weekly', recurrence_interval: 2 },
                '2026-09-25',
            ],
            [
                'Standup every weekday',
                {
                    recurrence_type: 'weekly',
                    recurrence_weekdays: [1, 2, 3, 4, 5],
                },
                '2026-09-28',
            ],
            [
                'Gym every mon, wed and fri',
                { recurrence_type: 'weekly', recurrence_weekdays: [1, 3, 5] },
                '2026-09-28',
            ],
            [
                'Pay rent every month on the 1st',
                { recurrence_type: 'monthly', recurrence_month_day: 1 },
                '2026-10-01',
            ],
            [
                'Review every last friday',
                {
                    recurrence_type: 'monthly_weekday',
                    recurrence_weekday: 5,
                    recurrence_week_of_month: 5,
                },
                '2026-09-25',
            ],
            [
                'Invoice every first monday',
                {
                    recurrence_type: 'monthly_weekday',
                    recurrence_weekday: 1,
                    recurrence_week_of_month: 1,
                },
                '2026-10-05',
            ],
            [
                'Report every last day of the month',
                { recurrence_type: 'monthly_last_day' },
                '2026-09-30',
            ],
            [
                'Journal daily',
                { recurrence_type: 'daily', recurrence_interval: 1 },
                '2026-09-25',
            ],
        ])('parses "%s"', (text, recurrence, date) => {
            const result = parseRecurrence(text, options);
            expect(result.recurrence).toMatchObject(recurrence);
            expect(result.date).toBe(date);
        });

        it('leaves "weekly" alone inside a title', () => {
            expect(parseRecurrence('Write weekly report', options)).toBeNull();
        });

        it.each([
            [
                'Journal täglich',
                { recurrence_type: 'daily', recurrence_interval: 1 },
            ],
            [
                'Wasser alle 2 Wochen',
                { recurrence_type: 'weekly', recurrence_interval: 2 },
            ],
            [
                'Sport jeden Montag',
                { recurrence_type: 'weekly', recurrence_weekdays: [1] },
            ],
            [
                'Büro werktags',
                {
                    recurrence_type: 'weekly',
                    recurrence_weekdays: [1, 2, 3, 4, 5],
                },
            ],
        ])('parses German recurrence phrase "%s"', (text, recurrence) => {
            expect(
                parseRecurrence(text, { ...options, language: 'de' }).recurrence
            ).toMatchObject(recurrence);
        });

        it('falls back to English recurrence for a German-language user', () => {
            expect(
                parseRecurrence('Journal every Monday', {
                    ...options,
                    language: 'de',
                }).recurrence
            ).toMatchObject({
                recurrence_type: 'weekly',
                recurrence_weekdays: [1],
            });
        });
    });

    describe('parsePersonRef', () => {
        it('parses a single-word name', () => {
            expect(parsePersonRef('Call @Maria about it')).toEqual({
                name: 'Maria',
                text: '@Maria',
                index: 5,
            });
        });

        it('parses a quoted full name', () => {
            expect(parsePersonRef('Meet @"Anna Smith" soon')).toMatchObject({
                name: 'Anna Smith',
                text: '@"Anna Smith"',
            });
        });

        it('drops trailing punctuation', () => {
            expect(parsePersonRef('Ask @Maria, then leave').name).toBe('Maria');
        });

        it('stays fast on a long run of punctuation inside the name', () => {
            const text = `@a${'!'.repeat(200000)}b`;
            const started = Date.now();
            const ref = parsePersonRef(text);
            expect(Date.now() - started).toBeLessThan(1000);
            expect(ref.name).toBe(text.slice(1));
        });

        it('ignores email addresses', () => {
            expect(parsePersonRef('Email bob@example.com')).toBeNull();
        });

        it('reads an escaped quote in a quoted name', () => {
            expect(
                parsePersonRef('Call @"Ann \\"Jo\\" Lee" today')
            ).toMatchObject({
                name: 'Ann "Jo" Lee',
                text: '@"Ann \\"Jo\\" Lee"',
            });
        });
    });

    describe('parseAreaRefs', () => {
        it('reads an escaped quote in a quoted area name', () => {
            expect(
                parseAreaRefs('Pack ~"Mom\'s \\"big\\" move" boxes')
            ).toEqual([
                {
                    name: 'Mom\'s "big" move',
                    text: '~"Mom\'s \\"big\\" move"',
                    index: 5,
                },
            ]);
        });
    });

    describe('processInboxItem', () => {
        it('strips the date and suggests a task', () => {
            const result = processInboxItem(
                'Call plumber tomorrow #home',
                options
            );
            expect(result).toMatchObject({
                cleaned_content: 'Call plumber',
                parsed_due_date: '2026-09-26',
                parsed_date_text: 'tomorrow',
                parsed_recurrence: null,
                suggested_type: 'task',
                suggested_reason: 'date_detected',
            });
        });

        it('finds no date inside a project name with an escaped quote', () => {
            const result = processInboxItem(
                '+"Q4 \\" Friday plan" call bob',
                options
            );
            expect(result.parsed_projects).toEqual(['Q4 " Friday plan']);
            expect(result.parsed_due_date).toBeNull();
        });

        it('leaves no dangling "until" in the title', () => {
            const result = processInboxItem(
                'Visit plumbers office to pay for water meter until next thursday',
                options
            );
            expect(result.cleaned_content).toBe(
                'Visit plumbers office to pay for water meter'
            );
            expect(result.parsed_due_date).toBe('2026-10-01');
        });

        it('returns recurrence with its first due date', () => {
            const result = processInboxItem(
                'Pay rent every month on the 1st +Home',
                options
            );
            expect(result.cleaned_content).toBe('Pay rent');
            expect(result.parsed_due_date).toBe('2026-10-01');
            expect(result.parsed_recurrence).toMatchObject({
                recurrence_type: 'monthly',
                recurrence_month_day: 1,
            });
        });

        it('skips dates when parseDates is false', () => {
            const result = processInboxItem('Call plumber tomorrow', {
                ...options,
                parseDates: false,
            });
            expect(result.parsed_due_date).toBeNull();
            expect(result.cleaned_content).toBe('Call plumber tomorrow');
            expect(result.suggested_type).toBeNull();
        });

        it('keeps an unresolved @person in the title', () => {
            const result = processInboxItem('Call @nobody', options);
            expect(result.parsed_person).toBe('nobody');
            expect(result.cleaned_content).toBe('Call @nobody');
            expect(result.suggested_type).toBeNull();
        });

        it('strips a resolved @person and suggests a task', () => {
            const result = processInboxItem('Call @"Anna Smith" +Home', {
                ...options,
                personResolved: true,
            });
            expect(result.cleaned_content).toBe('Call');
            expect(result.parsed_projects).toEqual(['Home']);
            expect(result.suggested_reason).toBe('person_detected');
        });

        it('still treats a URL with a date as a bookmark candidate', () => {
            const result = processInboxItem(
                'https://example.com read tomorrow',
                options
            );
            expect(result.suggested_reason).toBe('url_detected');
        });
    });
});
