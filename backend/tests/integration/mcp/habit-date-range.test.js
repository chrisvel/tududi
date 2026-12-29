'use strict';

const request = require('supertest');
const moment = require('moment-timezone');
const app = require('../../../app');
const { createTestUser } = require('../../helpers/testUtils');
const {
    createApiToken: createApiTokenFromService,
} = require('../../../modules/users/apiTokenService');

// Issue #2208: MCP get_habit_completions / get_habit_stats read YYYY-MM-DD
// ranges as UTC midnight, so a single day is empty, the end day is dropped,
// and west-of-UTC users are shifted one local day back.

function parseSseResponse(text) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('data: ')) {
            try {
                return JSON.parse(lines[i].slice(6));
            } catch {
                continue;
            }
        }
    }
    return null;
}

function getToolContent(response) {
    const jsonRpc = parseSseResponse(response.text);
    if (!jsonRpc || !jsonRpc.result) {
        throw new Error(
            `Unexpected MCP response: ${response.text.slice(0, 200)}`
        );
    }
    let content = null;
    if (jsonRpc.result.content && jsonRpc.result.content[0]) {
        try {
            content = JSON.parse(jsonRpc.result.content[0].text);
        } catch {
            content = { _rawError: jsonRpc.result.content[0].text };
        }
    }
    return { content, isError: jsonRpc.result.isError === true };
}

function localIso(timezone, day, time) {
    return moment.tz(`${day} ${time}`, timezone).toISOString();
}

describe('MCP habit date-only ranges (issue #2208)', () => {
    async function createApiToken(userId) {
        const { rawToken } = await createApiTokenFromService({
            userId,
            name: 'MCP Test Token',
            expiresAt: null,
        });
        return rawToken;
    }

    async function callMcpTool(tokenValue, toolName, params = {}) {
        return request(app)
            .post('/api/mcp')
            .set('Authorization', `Bearer ${tokenValue}`)
            .set('Content-Type', 'application/json')
            .set('Accept', 'application/json, text/event-stream')
            .send({
                jsonrpc: '2.0',
                method: 'tools/call',
                params: {
                    name: toolName,
                    arguments: params,
                },
                id: 1,
            });
    }

    async function setupHabit(timezone, checkIns) {
        const user = await createTestUser({
            email: `habit-range-${timezone.replace(/\W/g, '_')}-${Date.now()}@example.com`,
            timezone,
        });
        const token = await createApiToken(user.id);

        const created = getToolContent(
            await callMcpTool(token, 'create_habit', {
                name: 'Run',
                habit_target_value: 10,
                habit_unit: 'km',
            })
        );
        expect(created.isError).toBe(false);
        const uid = created.content.habit.uid;

        for (const checkIn of checkIns) {
            const logged = getToolContent(
                await callMcpTool(token, 'log_habit_completion', {
                    uid,
                    completed_at: localIso(timezone, checkIn.day, checkIn.time),
                    value: checkIn.value,
                })
            );
            expect(logged.isError).toBe(false);
        }

        return { token, uid };
    }

    async function completions(token, uid, startDate, endDate) {
        const { content, isError } = getToolContent(
            await callMcpTool(token, 'get_habit_completions', {
                uid,
                start_date: startDate,
                end_date: endDate,
            })
        );
        expect(isError).toBe(false);
        const checkIns = (content.completions || []).filter((c) => !c.skipped);
        return {
            count: checkIns.length,
            value: checkIns.reduce((sum, c) => sum + (c.value || 0), 0),
        };
    }

    async function stats(token, uid, startDate, endDate) {
        const { content, isError } = getToolContent(
            await callMcpTool(token, 'get_habit_stats', {
                uid,
                start_date: startDate,
                end_date: endDate,
            })
        );
        expect(isError).toBe(false);
        return {
            count: content.totalCompletions,
            value: content.totalValue,
        };
    }

    describe('America/New_York (west of UTC)', () => {
        const tz = 'America/New_York';
        let token;
        let uid;

        beforeEach(async () => {
            ({ token, uid } = await setupHabit(tz, [
                { day: '2026-12-30', time: '20:00', value: 3 },
                { day: '2026-12-31', time: '12:00', value: 7 },
            ]));
        });

        it('returns the local day for a single-day YYYY-MM-DD range', async () => {
            await expect(
                completions(token, uid, '2026-12-31', '2026-12-31')
            ).resolves.toEqual({ count: 1, value: 7 });
            await expect(
                completions(token, uid, '2026-12-30', '2026-12-30')
            ).resolves.toEqual({ count: 1, value: 3 });
            await expect(
                stats(token, uid, '2026-12-31', '2026-12-31')
            ).resolves.toEqual({ count: 1, value: 7 });
            await expect(
                stats(token, uid, '2026-12-30', '2026-12-30')
            ).resolves.toEqual({ count: 1, value: 3 });
        });

        it('includes the full end_date day of a multi-day date-only range', async () => {
            await expect(
                completions(token, uid, '2026-12-30', '2026-12-31')
            ).resolves.toEqual({ count: 2, value: 10 });
            await expect(
                stats(token, uid, '2026-12-30', '2026-12-31')
            ).resolves.toEqual({ count: 2, value: 10 });
        });

        it('agrees between get_habit_completions and get_habit_stats', async () => {
            const ranges = [
                ['2026-12-31', '2026-12-31'],
                ['2026-12-30', '2026-12-30'],
                ['2026-12-30', '2026-12-31'],
            ];
            for (const [start, end] of ranges) {
                const listed = await completions(token, uid, start, end);
                const summarized = await stats(token, uid, start, end);
                expect(summarized).toEqual(listed);
            }
        });
    });

    describe('Asia/Kolkata (east of UTC)', () => {
        const tz = 'Asia/Kolkata';
        let token;
        let uid;

        beforeEach(async () => {
            ({ token, uid } = await setupHabit(tz, [
                { day: '2026-12-30', time: '20:00', value: 3 },
                { day: '2026-12-31', time: '12:00', value: 7 },
            ]));
        });

        it('returns the local day and agrees between the two tools', async () => {
            const ranges = [
                ['2026-12-31', '2026-12-31', { count: 1, value: 7 }],
                ['2026-12-30', '2026-12-30', { count: 1, value: 3 }],
                ['2026-12-30', '2026-12-31', { count: 2, value: 10 }],
            ];
            for (const [start, end, expected] of ranges) {
                const listed = await completions(token, uid, start, end);
                const summarized = await stats(token, uid, start, end);
                expect(listed).toEqual(expected);
                expect(summarized).toEqual(expected);
            }
        });
    });

    describe('full ISO timestamps', () => {
        it('still filters by the given instants for web UI / ISO callers', async () => {
            const tz = 'America/New_York';
            const { token, uid } = await setupHabit(tz, [
                { day: '2026-12-30', time: '20:00', value: 3 },
                { day: '2026-12-31', time: '12:00', value: 7 },
            ]);

            const start = localIso(tz, '2026-12-30', '00:00');
            const end = moment.tz('2026-12-31 23:59:59.999', tz).toISOString();
            await expect(completions(token, uid, start, end)).resolves.toEqual({
                count: 2,
                value: 10,
            });
            await expect(stats(token, uid, start, end)).resolves.toEqual({
                count: 2,
                value: 10,
            });

            const firstCheckIn = localIso(tz, '2026-12-30', '20:00');
            await expect(
                completions(token, uid, firstCheckIn, firstCheckIn)
            ).resolves.toEqual({ count: 1, value: 3 });
        });
    });
});
