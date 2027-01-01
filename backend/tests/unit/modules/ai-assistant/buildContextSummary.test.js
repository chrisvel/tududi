'use strict';

const moment = require('moment-timezone');
const aiAssistantService = require('../../../../modules/ai-assistant/service');

// Mirrors computeTaskMetrics() output: task arrays, no *_count fields
// except tasks_in_progress_count (the only count that function returns).
function metricsFromCompute(overrides = {}) {
    return {
        total_open_tasks: 8,
        tasks_pending_over_month: 1,
        tasks_in_progress_count: 1,
        tasks_in_progress: [
            {
                name: 'Write the brief',
                priority: 2,
                due_date: '2027-01-15',
                Project: { name: 'AI' },
            },
        ],
        tasks_due_today: [
            {
                name: 'Pay the invoice',
                priority: 1,
                due_date: '2027-01-01',
                Project: { name: 'Finance' },
            },
        ],
        tasks_overdue: [],
        today_plan_tasks: [
            {
                name: 'Plan the sprint',
                status: 1,
                priority: 1,
                due_date: '2027-01-02',
                Project: { name: 'Product' },
            },
        ],
        suggested_tasks: [
            {
                name: 'Review docs',
                priority: 0,
            },
        ],
        tasks_completed_today: [{ name: 'Morning standup' }],
        weekly_completions: [],
        ...overrides,
    };
}

function buildSummary(metricsOverrides = {}) {
    return aiAssistantService.buildContextSummary({
        user: {},
        timezone: 'UTC',
        goals: [],
        projects: [],
        metrics: metricsFromCompute(metricsOverrides),
    });
}

describe('AI Assistant - buildContextSummary', () => {
    it('uses array lengths for today counts when *_count is absent', () => {
        const summary = buildSummary();

        expect(summary).toMatch(/- Planned for today: 1$/m);
        expect(summary).toMatch(/- Due today: 1$/m);
        expect(summary).toMatch(/- Completed today: 1$/m);
        expect(summary).not.toMatch(/undefined/);
    });

    it('falls back to 0 when both the count and the array are missing', () => {
        const summary = aiAssistantService.buildContextSummary({
            user: {},
            timezone: 'UTC',
            goals: [],
            projects: [],
            metrics: {
                total_open_tasks: 0,
                tasks_pending_over_month: 0,
                tasks_in_progress_count: 0,
            },
        });

        expect(summary).toMatch(/- Planned for today: 0$/m);
        expect(summary).toMatch(/- Due today: 0$/m);
        expect(summary).toMatch(/- Completed today: 0$/m);
        expect(summary).not.toMatch(/undefined/);
    });

    it('prefers explicit *_count values when they are present', () => {
        const summary = buildSummary({
            today_plan_tasks_count: 4,
            tasks_due_today_count: 3,
            tasks_completed_today_count: 2,
        });

        expect(summary).toMatch(/- Planned for today: 4$/m);
        expect(summary).toMatch(/- Due today: 3$/m);
        expect(summary).toMatch(/- Completed today: 2$/m);
    });

    it('lists tasks from metrics.tasks_due_today under Due Today', () => {
        const summary = buildSummary();

        expect(summary).toMatch(/^## Due Today$/m);
        expect(summary).toMatch(/- "Pay the invoice".*\[Project: "Finance"\]/);
    });

    it('omits the Due Today section when there are no due-today tasks', () => {
        const summary = buildSummary({ tasks_due_today: [] });

        expect(summary).not.toMatch(/^## Due Today$/m);
    });

    it('includes due dates on in-progress, planned, suggested, and due-today lines', () => {
        const summary = buildSummary({
            suggested_tasks: [
                {
                    name: 'Book flights',
                    priority: 2,
                    due_date: '2027-03-20',
                },
            ],
        });

        const jan15 = moment('2027-01-15').format('MMM D');
        const jan1 = moment('2027-01-01').format('MMM D');
        const jan2 = moment('2027-01-02').format('MMM D');
        const mar20 = moment('2027-03-20').format('MMM D');

        expect(summary).toMatch(new RegExp(`Write the brief".*due ${jan15}`));
        expect(summary).toMatch(new RegExp(`Plan the sprint".*due ${jan2}`));
        expect(summary).toMatch(new RegExp(`Pay the invoice".*due ${jan1}`));
        expect(summary).toMatch(new RegExp(`Book flights".*due ${mar20}`));
    });

    it('keeps task lines clean when a due date is absent', () => {
        const summary = buildSummary();
        const reviewLine = summary
            .split('\n')
            .find((line) => line.includes('"Review docs"'));

        expect(reviewLine).toBeDefined();
        expect(reviewLine).not.toMatch(/due/i);
        expect(reviewLine).not.toMatch(/undefined|null/);
    });
});
