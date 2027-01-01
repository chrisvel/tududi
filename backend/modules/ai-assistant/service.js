'use strict';
const entitlements = require('../../services/entitlementsService');

const OpenAI = require('openai');
const moment = require('moment-timezone');
const { User, Goal, Project, Area } = require('../../models');
const { computeTaskMetrics } = require('../tasks/queries/metrics-computation');
const { AppError } = require('../../shared/errors');
const { logError } = require('../../services/logService');
const secretCipher = require('../../shared/crypto/secretCipher');
const { assertSafeAiBaseUrl, guardedDispatcher } = require('./baseUrlGuard');

const PRIORITY_LABELS = { 0: 'low', 1: 'medium', 2: 'high' };
const STATUS_LABELS = {
    0: 'not started',
    1: 'in progress',
    2: 'done',
    3: 'archived',
    4: 'waiting',
    5: 'cancelled',
    6: 'planned',
};

// Resolves the effective AI provider config for a user: their own
// Profile -> AI Assistant settings (backend/modules/users) take priority
// field-by-field, falling back to this instance's own .env exactly like
// oidc/providerConfig.js falls back to .env when no DB config is saved.
// userId is null for internal/test callers with no request context, which
// resolves to .env-only, matching the pre-per-user-settings behavior.
//
// Hosted mode never applies a per-user override: subscribers don't pick
// their own provider there (see Profile -> AI Assistant, which only shows
// an AI Credits balance in hosted mode, not provider fields) - every
// hosted account shares the operator's own .env-configured provider.
async function resolveAIConfig(userId) {
    let dbApiKey = null;
    let dbBaseUrl = null;
    let dbModel = null;

    if (userId && !entitlements.isHostedMode()) {
        const user = await User.findByPk(userId, {
            attributes: ['ai_api_key', 'ai_base_url', 'ai_model'],
        });
        if (user) {
            if (user.ai_api_key) {
                try {
                    dbApiKey = secretCipher.decrypt(user.ai_api_key);
                } catch (error) {
                    logError('Failed to decrypt stored AI API key', error);
                }
            }
            dbBaseUrl = user.ai_base_url || null;
            dbModel = user.ai_model || null;
        }
    }

    const envApiKey = process.env.LLM_API_KEY || process.env.OPENAI_API_KEY;
    const envBaseUrl = process.env.LLM_BASE_URL || process.env.OPENAI_BASE_URL;
    const envModel = process.env.LLM_MODEL || process.env.TUDUDI_AI_MODEL;

    return {
        apiKey: dbApiKey || envApiKey || null,
        apiKeySource: dbApiKey ? 'user' : envApiKey ? 'env' : null,
        baseURL: dbBaseUrl || envBaseUrl || null,
        baseUrlSource: dbBaseUrl ? 'user' : envBaseUrl ? 'env' : null,
        model: dbModel || envModel || 'gpt-4o-mini',
        modelSource: dbModel ? 'user' : envModel ? 'env' : 'default',
    };
}

async function isAIConfigured(userId) {
    const { apiKey } = await resolveAIConfig(userId);
    return !!apiKey;
}

// A user-configured ai_base_url is untrusted input driving a server-side
// outbound request (SSRF), unlike an operator's own LLM_BASE_URL in .env
// (trusted config -- it's how the documented local-Ollama setup reaches
// http://localhost:11434 on purpose), so only the former is guarded.
// Re-checked here, not just at save time in users/validation.js, and the
// socket itself goes through guardedDispatcher, which checks the address it
// actually connects to: a host that answers DNS with a public address for
// the check and a private one for the connection (DNS rebinding) is refused.
// Refusing to follow redirects closes the same gap for a redirect target,
// since a chat-completions endpoint has no legitimate reason to issue one.
function createSsrfSafeFetch() {
    return async (url, init) => {
        await assertSafeAiBaseUrl(url);
        const response = await fetch(url, {
            ...init,
            redirect: 'manual',
            dispatcher: guardedDispatcher,
        });
        if (response.status >= 300 && response.status < 400) {
            throw new AppError(
                'The configured AI base URL redirected, which is not allowed.',
                502,
                'AI_BASE_URL_UNSAFE'
            );
        }
        return response;
    };
}

async function getOpenAIClient(userId) {
    const { apiKey, baseURL, baseUrlSource } = await resolveAIConfig(userId);
    if (!apiKey) {
        throw new AppError(
            'AI assistant is not configured. Set LLM_API_KEY (or OPENAI_API_KEY) on the server, or add your own key in Profile → AI Assistant.',
            503,
            'AI_NOT_CONFIGURED'
        );
    }
    const options = { apiKey };
    if (baseURL) {
        options.baseURL = baseURL;
        if (baseUrlSource === 'user') {
            try {
                await assertSafeAiBaseUrl(baseURL);
            } catch {
                throw new AppError(
                    'Your configured AI base URL is not allowed. Use a public http(s) endpoint in Profile → AI Assistant, or ask your administrator to set CALDAV_ALLOW_PRIVATE_HOSTS=true for a server on your own network.',
                    400,
                    'AI_BASE_URL_UNSAFE'
                );
            }
            options.fetch = createSsrfSafeFetch();
        }
    }
    return new OpenAI(options);
}

async function getAIModel(userId) {
    const { model } = await resolveAIConfig(userId);
    return model;
}

function getMaxTokens(envVar, defaultValue) {
    const raw = process.env[envVar];
    if (!raw) return defaultValue;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
}

// Some self-hosted reasoning models (e.g. Qwen3 served via vLLM) spend their
// entire completion budget on hidden <think> tokens and never emit the final
// answer. vLLM's chat template accepts chat_template_kwargs.enable_thinking
// to skip that phase. Opt-in only: providers that reject unrecognized body
// fields (e.g. strict OpenAI-compatible servers) would otherwise error.
// LLM_EXTRA_BODY is a JSON object merged into every request body, for providers
// that switch thinking off with a different field (e.g. Anthropic's
// {"thinking":{"type":"disabled"}}). It wins over LLM_DISABLE_THINKING.
function parseExtraBody(raw) {
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed;
        }
    } catch {
        // fall through to the shared error below
    }
    logError('LLM_EXTRA_BODY must be a JSON object; ignoring it');
    return {};
}

function getExtraBodyParams() {
    const params = {};
    if (process.env.LLM_DISABLE_THINKING === 'true') {
        params.chat_template_kwargs = { enable_thinking: false };
    }
    return { ...params, ...parseExtraBody(process.env.LLM_EXTRA_BODY) };
}

function extractJSON(raw) {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    return fenced ? fenced[1] : raw;
}

// Some OpenAI-compatible reasoning servers put the model's actual answer in
// a reasoning/reasoning_content field and leave message.content null/empty,
// even when the answer text itself is the intended final output (observed
// with some vLLM + reasoning-parser configurations). Fall back to those
// fields so the response isn't discarded just because content is empty.
//
// The fallback field usually holds hidden chain-of-thought rather than the
// answer, so it's only trusted when it actually parses as JSON - otherwise
// callers would cache raw internal reasoning text as if it were the result.
function extractMessageContent(message) {
    if (message?.content) return message.content;
    const fallback = message?.reasoning_content || message?.reasoning;
    if (!fallback) return '{}';
    try {
        JSON.parse(extractJSON(fallback));
        return fallback;
    } catch {
        return '{}';
    }
}

// Without json_schema support a model can answer valid JSON in a shape of
// its own. Callers raise this instead of saving or showing an empty result.
function unusableResponseError() {
    return new AppError(
        'The AI model did not answer in the expected format. Try again or use a different model.',
        502,
        'AI_INVALID_RESPONSE'
    );
}

// strict: true is required by Anthropic's OpenAI-compatible endpoint (it
// rejects strict: false with a 400) and is also OpenAI's recommended mode
// for schema-following output. It does mean every schema below must be
// strict-mode compliant: every property listed in "properties" must also be
// listed in "required", and every object level needs
// additionalProperties: false.
function buildResponseFormat(name, schema) {
    return {
        type: 'json_schema',
        json_schema: { name, strict: true, schema },
    };
}

// What the call actually cost, banked per user per month. The request
// counter that gates the plan says nothing about spend: two daily briefs
// differ by an order of magnitude in tokens depending on how much of
// someone's list fits in the prompt, so a plan priced on request counts
// under-prices whoever has the most in tududi. No plan defines
// `ai_tokens_per_month`, so consumeUsage records this without ever
// throwing; give it a limit later and the same call starts enforcing one.
async function recordTokenUsage(userId, response) {
    const total = response?.usage?.total_tokens;
    if (!userId || !Number.isFinite(total) || total <= 0) return;
    try {
        await entitlements.consumeUsage(userId, 'ai_tokens', total);
    } catch (err) {
        // Never fail a generation the user already paid for over bookkeeping.
        logError(`Failed to record AI token usage: ${err.message}`);
    }
}

function isResponseFormatRejection(err) {
    const is400 = err?.status === 400;
    const mentionsFormat =
        err?.message?.includes('response_format') ||
        err?.error?.message?.includes('response_format');
    return is400 && mentionsFormat;
}

// Current OpenAI models (o-series, GPT-5 and newer) reject the legacy
// max_tokens parameter with a 400 and require max_completion_tokens instead.
// We still send max_tokens first so OpenAI-compatible servers that predate
// the rename (Ollama, LM Studio, vLLM) keep working, then swap the name and
// retry once for the providers that demand the new one.
function isMaxTokensRejection(err) {
    const code = err?.code || err?.error?.code;
    const param = err?.param || err?.error?.param;
    return code === 'unsupported_parameter' && param === 'max_tokens';
}

function swapToMaxCompletionTokens(params) {
    if (!('max_tokens' in params)) return params;
    const { max_tokens: value, ...rest } = params;
    return { ...rest, max_completion_tokens: value };
}

// A single request can hit several fallbacks (step response_format down and
// swap max_tokens), so retry in a loop and apply each fallback at most once.
async function callWithFallback(client, userId, params) {
    let attempt = { ...params };
    let triedFormatFallback = false;
    let triedMaxTokensFallback = false;
    let response;

    for (;;) {
        try {
            response = await client.chat.completions.create(attempt);
            break;
        } catch (err) {
            if (!triedMaxTokensFallback && isMaxTokensRejection(err)) {
                triedMaxTokensFallback = true;
                attempt = swapToMaxCompletionTokens(attempt);
                continue;
            }
            // Providers without json_schema support (e.g. DeepSeek) still
            // accept plain JSON mode, so step down to json_object first and
            // only drop response_format if that is rejected too. No flag is
            // needed here: the step changes the type away from json_schema,
            // so it can fire at most once.
            if (
                attempt.response_format?.type === 'json_schema' &&
                isResponseFormatRejection(err)
            ) {
                attempt = {
                    ...attempt,
                    response_format: { type: 'json_object' },
                };
                continue;
            }
            if (!triedFormatFallback && isResponseFormatRejection(err)) {
                triedFormatFallback = true;
                const { response_format: _dropped, ...rest } = attempt;
                attempt = rest;
                continue;
            }
            throw err;
        }
    }

    await recordTokenUsage(userId, response);
    return response;
}

async function fetchUserContext(userId) {
    const user = await User.findByPk(userId, {
        attributes: ['id', 'timezone', 'email', 'ai_profile', 'language'],
    });
    if (!user) throw new Error('User not found');

    const timezone = user.timezone || 'UTC';

    const [goals, projects, metrics] = await Promise.all([
        Goal.findAll({
            where: { user_id: userId, status: 'active' },
            include: [{ model: Area, attributes: ['name'], required: false }],
            order: [['created_at', 'ASC']],
        }),
        Project.findAll({
            where: {
                user_id: userId,
                status: ['in_progress', 'planned', 'waiting'],
            },
            include: [
                { model: Area, attributes: ['name'], required: false },
                {
                    model: Goal,
                    as: 'Goal',
                    attributes: ['title'],
                    required: false,
                },
            ],
            order: [['created_at', 'ASC']],
        }),
        computeTaskMetrics(userId, timezone),
    ]);

    return { user, timezone, goals, projects, metrics };
}

// computeTaskMetrics returns task arrays; *_count fields are added later by
// buildMetricsResponse for the API. The daily-brief prompt reads metrics
// directly, so fall back to array length when a count is missing.
function metricCount(count, list) {
    if (Number.isFinite(count)) return count;
    return (list || []).length;
}

function formatTaskPromptLine(task, extraBits = []) {
    const project = task.Project?.name
        ? ` [Project: "${task.Project.name}"]`
        : '';
    const due = task.due_date
        ? ` (due ${moment(task.due_date).format('MMM D')})`
        : '';
    const extras = extraBits
        .filter(Boolean)
        .map((bit) => ` [${bit}]`)
        .join('');
    const priority = PRIORITY_LABELS[task.priority] || 'no priority';
    return `- "${task.name}"${project}${due}${extras} [${priority}]`;
}

function buildContextSummary({ user, timezone, goals, projects, metrics }) {
    const now = moment().tz(timezone);
    const dateStr = now.format('dddd, MMMM D, YYYY');
    const timeStr = now.format('h:mm A z');

    const lines = [];

    lines.push(`# User Context`);
    lines.push(`Date: ${dateStr} | Time: ${timeStr} | Timezone: ${timezone}`);
    if (user.ai_profile) {
        lines.push('');
        lines.push(`## About This User`);
        lines.push(user.ai_profile);
    }
    lines.push('');

    // Goals
    lines.push(`## Active Goals (${goals.length})`);
    if (goals.length === 0) {
        lines.push('No active goals set.');
    } else {
        goals.forEach((g) => {
            const area = g.Area ? ` [${g.Area.name}]` : '';
            const horizon = g.horizon ? ` (${g.horizon})` : '';
            const target = g.target_date ? ` — target: ${g.target_date}` : '';
            lines.push(`- "${g.title}"${area}${horizon}${target}`);
            if (g.why) lines.push(`  Why: ${g.why}`);
        });
    }
    lines.push('');

    // Projects
    lines.push(`## Active Projects (${projects.length})`);
    if (projects.length === 0) {
        lines.push('No active projects.');
    } else {
        projects.forEach((p) => {
            const area = p.Area ? ` [${p.Area.name}]` : '';
            const goal = p.Goal ? ` → Goal: "${p.Goal.title}"` : '';
            const priority = PRIORITY_LABELS[p.priority] || 'none';
            const due = p.due_date_at
                ? ` | due: ${moment(p.due_date_at).format('MMM D')}`
                : '';
            lines.push(
                `- "${p.name}" [${p.status}] [priority: ${priority}]${area}${goal}${due}`
            );
        });
    }
    lines.push('');

    // Task metrics
    lines.push(`## Today's Task Breakdown`);
    lines.push(`- Total open tasks: ${metrics.total_open_tasks}`);
    lines.push(
        `- Tasks pending over a month: ${metrics.tasks_pending_over_month}`
    );
    lines.push(`- In progress: ${metrics.tasks_in_progress_count}`);
    lines.push(
        `- Planned for today: ${metricCount(metrics.today_plan_tasks_count, metrics.today_plan_tasks)}`
    );
    lines.push(
        `- Due today: ${metricCount(metrics.tasks_due_today_count, metrics.tasks_due_today)}`
    );
    lines.push(`- Overdue: ${(metrics.tasks_overdue || []).length}`);
    lines.push(
        `- Completed today: ${metricCount(metrics.tasks_completed_today_count, metrics.tasks_completed_today)}`
    );
    lines.push('');

    // Weekly trend
    if (metrics.weekly_completions && metrics.weekly_completions.length > 0) {
        const weeklyStr = metrics.weekly_completions
            .map((d) => `${d.dayName}: ${d.count}`)
            .join(', ');
        lines.push(`## Weekly Completion Trend`);
        lines.push(weeklyStr);
        lines.push('');
    }

    // Overdue tasks (up to 5)
    const overdueTasks = metrics.tasks_overdue || [];
    if (overdueTasks.length > 0) {
        lines.push(
            `## Overdue Tasks (showing ${Math.min(5, overdueTasks.length)} of ${overdueTasks.length})`
        );
        overdueTasks.slice(0, 5).forEach((t) => {
            const daysAgo = t.due_date
                ? moment().diff(moment(t.due_date), 'days')
                : null;
            const overStr = daysAgo !== null ? ` (${daysAgo}d overdue)` : '';
            const project = t.Project?.name
                ? ` [Project: "${t.Project.name}"]`
                : '';
            lines.push(
                `- "${t.name}"${project}${overStr} [${PRIORITY_LABELS[t.priority] || 'no priority'}]`
            );
        });
        lines.push('');
    }

    // In-progress tasks (up to 5)
    const inProgressTasks = metrics.tasks_in_progress || [];
    if (inProgressTasks.length > 0) {
        lines.push(`## Currently In Progress`);
        inProgressTasks.slice(0, 5).forEach((t) => {
            lines.push(formatTaskPromptLine(t));
        });
        lines.push('');
    }

    // Planned for today (up to 5)
    const plannedTasks = metrics.today_plan_tasks || [];
    if (plannedTasks.length > 0) {
        lines.push(`## Planned for Today`);
        plannedTasks.slice(0, 5).forEach((t) => {
            lines.push(
                formatTaskPromptLine(t, [STATUS_LABELS[t.status] || t.status])
            );
        });
        lines.push('');
    }

    // Due today (up to 5)
    const dueTodayTasks = metrics.tasks_due_today || [];
    if (dueTodayTasks.length > 0) {
        lines.push(`## Due Today`);
        dueTodayTasks.slice(0, 5).forEach((t) => {
            lines.push(formatTaskPromptLine(t));
        });
        lines.push('');
    }

    // Suggested tasks (up to 5)
    const suggestedTasks = metrics.suggested_tasks || [];
    if (suggestedTasks.length > 0) {
        lines.push(
            `## System-Suggested Tasks (top ${Math.min(5, suggestedTasks.length)})`
        );
        suggestedTasks.slice(0, 5).forEach((t) => {
            lines.push(formatTaskPromptLine(t));
        });
        lines.push('');
    }

    return lines.join('\n');
}

async function getCachedBrief(userId) {
    const user = await User.findByPk(userId, {
        attributes: ['ai_daily_brief', 'ai_daily_brief_date'],
    });
    if (!user || !user.ai_daily_brief) return null;
    return user.ai_daily_brief;
}

function buildEntityMaps({ metrics, projects }) {
    const taskMap = new Map();
    const projectMap = new Map();

    const allTasks = [
        ...(metrics.tasks_overdue || []),
        ...(metrics.tasks_in_progress || []),
        ...(metrics.today_plan_tasks || []),
        ...(metrics.suggested_tasks || []),
        ...(metrics.tasks_due_today || []),
    ];

    allTasks.forEach((t) => {
        if (t.name && t.uid && !taskMap.has(t.name)) {
            taskMap.set(t.name, t.uid);
        }
    });

    projects.forEach((p) => {
        if (p.name && p.uid) {
            projectMap.set(p.name, p.uid);
        }
    });

    return { taskMap, projectMap };
}

// The app's language codes are not all standard (jp, ua).
function languageName(language) {
    const code = { jp: 'ja', ua: 'uk' }[language] || language || 'en';
    try {
        return new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
    } catch {
        return code;
    }
}

async function generateDailyBrief(userId) {
    const client = await getOpenAIClient(userId);

    const context = await fetchUserContext(userId);
    const contextSummary = buildContextSummary(context);

    // Charged once there is something to send, not on the way in: gathering
    // the context is a database read that can fail on its own, and losing a
    // day's allowance to our own error is not the user's mistake.
    await entitlements.consumeUsage(userId, 'ai_requests');
    await entitlements.consumeMonthlyUsage(userId, 'ai_credits');

    const systemPrompt = `You are a productivity assistant in Tududi. Return a daily brief as JSON. Keep every field very short — no full sentences, no filler words.

LANGUAGE RULE: Write every text field of your JSON response in ${languageName(context.user.language)}, except task and project names, which stay exactly as given. Never mix languages.

Return a JSON object with exactly this shape:
{
  "overview": "≤20 words. One honest pulse on momentum — what's progressing, what's stalling, relative to goals.",
  "focus": "≤10 words. The one most important task today. Include project name.",
  "priority_actions": [
    {
      "action": "Exact task name",
      "project": "Project name or null",
      "reason": "≤6 words — why this matters now.",
      "suggestion": "≤12 words. Guess what this task involves and give one motivating tip or next step. Be specific and human."
    }
  ],
  "watch_out": ["≤8 words. Name the at-risk task or project."]
}

Rules:
- overview: reference actual task/project/goal counts or patterns from the data; no filler
- priority_actions: exactly 3 items, ordered by importance
- suggestion: infer the task's nature from its name, then motivate — e.g. for "Write test cases" say "Start with the happy path, the rest will flow." Don't be generic.
- watch_out: 0–2 items; empty array [] if nothing urgent
- Plain text only — no markdown, no ** formatting
- Return only the JSON object, no other text`;

    const response = await callWithFallback(client, userId, {
        model: await getAIModel(userId),
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: contextSummary },
        ],
        max_tokens: getMaxTokens('LLM_MAX_TOKENS_DAILY_BRIEF', 1500),
        ...getExtraBodyParams(),
        response_format: buildResponseFormat('daily_brief', {
            type: 'object',
            properties: {
                overview: { type: 'string' },
                focus: { type: 'string' },
                priority_actions: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            action: { type: 'string' },
                            project: { type: 'string' },
                            reason: { type: 'string' },
                            suggestion: { type: 'string' },
                        },
                        required: ['action', 'project', 'reason', 'suggestion'],
                        additionalProperties: false,
                    },
                },
                watch_out: { type: 'array', items: { type: 'string' } },
            },
            required: ['overview', 'focus', 'priority_actions', 'watch_out'],
            additionalProperties: false,
        }),
    });

    const raw = extractMessageContent(response.choices[0]?.message);
    let parsed;
    try {
        parsed = JSON.parse(extractJSON(raw));
    } catch {
        parsed = {
            focus: raw,
            priority_actions: [],
            goal_alignment: '',
            watch_out: [],
        };
    }

    const { taskMap, projectMap } = buildEntityMaps(context);
    const rawActions = Array.isArray(parsed.priority_actions)
        ? parsed.priority_actions
        : [];
    const enrichedActions = rawActions.map((a) => {
        const project = a.project && a.project !== 'null' ? a.project : null;
        return {
            ...a,
            project,
            task_uid: a.action ? taskMap.get(a.action) || null : null,
            project_uid: project ? projectMap.get(project) || null : null,
        };
    });

    const brief = {
        overview: parsed.overview || '',
        focus: parsed.focus || '',
        priority_actions: enrichedActions,
        watch_out: Array.isArray(parsed.watch_out) ? parsed.watch_out : [],
        generated_at: new Date().toISOString(),
        model: response.model,
        usage: {
            prompt_tokens: response.usage?.prompt_tokens,
            completion_tokens: response.usage?.completion_tokens,
        },
    };

    await User.update(
        {
            ai_daily_brief: brief,
            ai_daily_brief_date: moment().format('YYYY-MM-DD'),
        },
        { where: { id: userId } }
    );

    return brief;
}

async function getCachedTaskInsights(taskUid, userId) {
    const { Task } = require('../../models');
    const task = await Task.findOne({
        where: { uid: taskUid, user_id: userId },
        attributes: ['ai_insights'],
    });
    if (!task || !task.ai_insights) return null;

    const stored = task.ai_insights;

    // Handle legacy nested format: { request, response, generated_at }
    if (stored.response && typeof stored.response === 'object') {
        return {
            ...stored.response,
            generated_at: stored.generated_at || null,
            dismissed: stored.dismissed || false,
        };
    }

    return stored;
}

async function updateTaskInsightsDismissed(taskUid, userId, dismissed) {
    const { Task } = require('../../models');
    const task = await Task.findOne({
        where: { uid: taskUid, user_id: userId },
        attributes: ['ai_insights'],
    });
    if (!task || !task.ai_insights) return null;

    const stored = task.ai_insights;

    // Normalise legacy nested format before patching
    let flat = stored;
    if (stored.response && typeof stored.response === 'object') {
        flat = {
            ...stored.response,
            generated_at: stored.generated_at || null,
        };
    }

    const updated = { ...flat, dismissed };
    await Task.update(
        { ai_insights: updated },
        { where: { uid: taskUid, user_id: userId } }
    );
    return updated;
}

async function generateTaskInsights(taskContext, userId) {
    const client = await getOpenAIClient(userId);
    await entitlements.consumeUsage(userId, 'ai_requests');
    await entitlements.consumeMonthlyUsage(userId, 'ai_credits');

    const {
        taskUid,
        taskName,
        taskNote,
        taskStatus,
        taskPriority,
        taskDueDate,
        taskTags,
        subtaskCount,
        projectName,
        projectDescription,
        projectStatus,
        projectGoal,
        projectArea,
    } = taskContext;

    const lines = [];
    lines.push(`Task: "${taskName}"`);
    lines.push(`Status: ${STATUS_LABELS[taskStatus] || taskStatus}`);
    lines.push(`Priority: ${PRIORITY_LABELS[taskPriority] || 'none'}`);
    if (taskDueDate) lines.push(`Due: ${taskDueDate}`);
    if (taskTags && taskTags.length > 0)
        lines.push(`Tags: ${taskTags.join(', ')}`);
    if (subtaskCount > 0) lines.push(`Subtasks: ${subtaskCount}`);
    if (taskNote) lines.push(`Notes: ${taskNote.slice(0, 300)}`);
    if (projectName) {
        lines.push(`Project: "${projectName}" [${projectStatus || 'active'}]`);
        if (projectArea) lines.push(`Area: ${projectArea}`);
        if (projectGoal) lines.push(`Goal: ${projectGoal}`);
        if (projectDescription)
            lines.push(
                `Project description: ${projectDescription.slice(0, 200)}`
            );
    }

    const systemPrompt = `You are a productivity assistant in Tududi. A user is viewing a task and needs real, specific help — not a paraphrase of the task name. Use the task name, project, tags, and notes to infer what this work actually involves, then give guidance that would only apply to THIS specific task.

LANGUAGE RULE: Detect the language of the task name and write every text field of your JSON response in that same language. If the task name is in Greek, respond in Greek. If in Spanish, respond in Spanish. If in English, respond in English. Never mix languages.

CRITICAL RULE: Never echo the task name back as your insight. If the task is "Write deployment procedures", your insight must explain what deployment procedures typically cover, what makes them hard, what done looks like — not just "this involves writing deployment procedures."

Return a JSON object with exactly this shape:
{
  "insight": "3–4 sentences. Explain what this work actually involves at a domain level — what specifically needs to be researched, written, built, or decided. Describe what a good final deliverable looks like. Call out non-obvious scope or complexity a beginner would miss.",
  "next_step": "2–3 sentences. Name the single most concrete first action. Give a real example — e.g. 'Open a blank doc and write the heading: Environment Requirements. List the 3 things someone would need installed before they can deploy.' Don't say 'start by planning' or 'gather requirements'.",
  "breakdown": [
    "Concrete action phrase specific to this task (not generic)",
    "Next concrete action phrase",
    "Next concrete action phrase",
    "Final concrete action phrase (optional)"
  ],
  "links": [
    { "label": "Short display name", "url": "https://example.com/specific-page" }
  ],
  "watch_out": "1–2 sentences. Name a real, specific risk that applies to THIS task — a dependency, an assumption that could be wrong, or something that commonly causes this kind of task to fail or get stuck. Or null if genuinely nothing to flag."
}

EXAMPLE of BAD output (too generic — never do this):
{
  "insight": "Creating detailed steps for software deployment.",
  "next_step": "Draft an outline of key deployment steps.",
  "breakdown": ["Plan the steps", "Write the document", "Review it"],
  "links": [],
  "watch_out": "Avoid last-minute changes."
}

EXAMPLE of GOOD output for task "Write deployment procedures" in project "E-commerce platform":
{
  "insight": "Deployment procedures for an e-commerce platform need to cover the full release lifecycle: pre-deploy checks, the exact sequence of commands to push code and run migrations, how to verify the deploy succeeded, and a rollback plan if something breaks. Done means a team member with no prior context could follow the doc and deploy successfully without asking questions. The tricky part is usually capturing the implicit knowledge that lives in people's heads — things like 'always restart the worker queue after migrations' or 'check the Stripe webhook endpoint is still pointed at prod'.",
  "next_step": "Open a doc and write a section called 'Pre-deployment checklist' first — this is usually the most forgotten part. List things like: feature flags off, migrations tested on staging, cache warmed, CDN purge queued. Once the checklist exists, the rest of the doc almost writes itself.",
  "breakdown": ["List all environments and who can deploy to each", "Document pre-deploy checklist (migrations, flags, dependencies)", "Write step-by-step deploy commands with expected output", "Add rollback procedure with exact revert steps", "Include post-deploy smoke tests to confirm success"],
  "links": [
    { "label": "GitHub Actions: Deploy", "url": "https://docs.github.com/en/actions/deployment/about-deployments/about-continuous-deployment" },
    { "label": "12-Factor App", "url": "https://12factor.net/build-release-run" }
  ],
  "watch_out": "If this project has database migrations, the deploy order matters — running migrations before or after the code deploy can break things in production for a few seconds. Make sure the doc specifies the exact order and whether the app needs to be in maintenance mode during the migration."
}

EXAMPLE of GOOD output for task "Plan museum visits in Paris" in project "Europe Trip 2024":
{
  "insight": "Planning Paris museum visits means deciding which of the city's 130+ museums fit your interests, then sequencing them geographically to avoid wasting half a day on the Métro. The Louvre alone needs 3–4 hours minimum — most people underestimate it and leave feeling rushed. 'Done' looks like a day-by-day schedule with museum names, opening hours, pre-booked ticket links, and nearby lunch spots to bridge visits.",
  "next_step": "Start with the Paris Museum Pass — it covers 50+ museums with no queue and saves money if you visit more than 2–3 major sites. Go to parismuseumpass.fr, check which museums are included, and decide whether a 2-day or 4-day pass fits your itinerary before booking anything else.",
  "breakdown": ["Pick top 5–8 museums based on interests (art, history, science)", "Check which are covered by the Paris Museum Pass", "Group museums by arrondissement to plan walking routes", "Book timed-entry tickets for Louvre and Versailles (sell out weeks ahead)", "Build a day-by-day schedule with opening hours and travel time"],
  "links": [
    { "label": "Louvre — Book tickets", "url": "https://www.louvre.fr/en/visit/tickets-passes" },
    { "label": "Musée d'Orsay", "url": "https://www.musee-orsay.fr/en/visit/practical-information/opening-times-and-admission-prices" },
    { "label": "Paris Museum Pass", "url": "https://www.parismuseumpass.fr/en" }
  ],
  "watch_out": "The Louvre and Palace of Versailles require timed-entry tickets booked weeks in advance during summer — walking up on the day almost always means turning back. Book these two first before planning the rest of the itinerary around them."
}

Rules:
- breakdown: 3–5 items, ordered by sequence, specific to THIS task
- links: 2–3 items. Prefer SPECIFIC, DIRECT links to the actual resources implied by this task — official websites of the museums/places/tools/docs mentioned, not generic homepages. Examples of good specificity: for "Plan museum visits in Paris" → link directly to https://www.louvre.fr/en, https://www.musee-orsay.fr/en, https://www.parismuseumpass.fr; for "Research flights to Tokyo" → https://www.google.com/travel/flights, https://www.skyscanner.com; for "Fix React useEffect bug" → https://react.dev/reference/react/useEffect. Use the exact official URL you know for this specific institution or tool. If you only know the root domain and not the specific page, use the root (e.g. https://www.centrepompidou.fr). Empty array [] only if no useful links genuinely apply.
- Plain text only in text fields — no markdown, no ** formatting
- Always reference the actual task name, project name, or tags in your response
- Return only the JSON object, no other text`;

    const response = await callWithFallback(client, userId, {
        model: await getAIModel(userId),
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: lines.join('\n') },
        ],
        max_tokens: getMaxTokens('LLM_MAX_TOKENS_TASK_INSIGHTS', 1000),
        ...getExtraBodyParams(),
        response_format: buildResponseFormat('task_insights', {
            type: 'object',
            properties: {
                insight: { type: 'string' },
                next_step: { type: 'string' },
                breakdown: { type: 'array', items: { type: 'string' } },
                links: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            label: { type: 'string' },
                            url: { type: 'string' },
                        },
                        required: ['label', 'url'],
                        additionalProperties: false,
                    },
                },
                watch_out: { type: ['string', 'null'] },
            },
            required: [
                'insight',
                'next_step',
                'breakdown',
                'links',
                'watch_out',
            ],
            additionalProperties: false,
        }),
    });

    const raw = extractMessageContent(response.choices[0]?.message);
    let parsed;
    try {
        parsed = JSON.parse(extractJSON(raw));
    } catch {
        parsed = {};
    }
    if (!parsed || typeof parsed !== 'object') parsed = {};
    if (typeof parsed.insight !== 'string' || !parsed.insight.trim()) {
        throw unusableResponseError();
    }

    const rawLinks = Array.isArray(parsed.links) ? parsed.links : [];
    const links = rawLinks
        .filter(
            (l) =>
                l &&
                typeof l.label === 'string' &&
                typeof l.url === 'string' &&
                /^https?:\/\/.+/.test(l.url)
        )
        .slice(0, 3);

    const result = {
        insight: parsed.insight,
        next_step: parsed.next_step || '',
        breakdown: Array.isArray(parsed.breakdown) ? parsed.breakdown : [],
        links,
        watch_out: parsed.watch_out || null,
        generated_at: new Date().toISOString(),
        dismissed: false,
    };

    if (taskUid && userId) {
        const { Task } = require('../../models');
        await Task.update(
            { ai_insights: result },
            { where: { uid: taskUid, user_id: userId } }
        );
    }

    return result;
}

async function getCachedProjectInsights(projectUid, userId) {
    const { Project } = require('../../models');
    const project = await Project.findOne({
        where: { uid: projectUid, user_id: userId },
        attributes: ['ai_insights'],
    });
    if (!project || !project.ai_insights) return null;
    return project.ai_insights;
}

async function updateProjectInsightsDismissed(projectUid, userId, dismissed) {
    const { Project } = require('../../models');
    const project = await Project.findOne({
        where: { uid: projectUid, user_id: userId },
        attributes: ['ai_insights'],
    });
    if (!project || !project.ai_insights) return null;

    const updated = { ...project.ai_insights, dismissed };
    await Project.update(
        { ai_insights: updated },
        { where: { uid: projectUid, user_id: userId } }
    );
    return updated;
}

async function generateProjectInsights(projectContext, userId) {
    const client = await getOpenAIClient(userId);
    await entitlements.consumeUsage(userId, 'ai_requests');
    await entitlements.consumeMonthlyUsage(userId, 'ai_credits');

    const {
        projectUid,
        projectName,
        projectDescription,
        projectStatus,
        projectPriority,
        projectDueDate,
        projectGoal,
        projectArea,
        totalTasks,
        openTasks,
        completedTasks,
        inProgressTasks,
        overdueTaskCount,
    } = projectContext;

    const lines = [];
    lines.push(`Project: "${projectName}"`);
    lines.push(`Status: ${projectStatus || 'not_started'}`);
    if (projectPriority !== undefined && projectPriority !== null) {
        lines.push(`Priority: ${PRIORITY_LABELS[projectPriority] || 'none'}`);
    }
    if (projectDueDate) lines.push(`Due: ${projectDueDate}`);
    if (projectArea) lines.push(`Area: ${projectArea}`);
    if (projectGoal) lines.push(`Goal: ${projectGoal}`);
    if (projectDescription)
        lines.push(`Description: ${projectDescription.slice(0, 300)}`);
    lines.push(
        `Tasks: ${totalTasks || 0} total, ${openTasks || 0} open, ${completedTasks || 0} completed, ${inProgressTasks || 0} in progress`
    );
    if (overdueTaskCount > 0) lines.push(`Overdue tasks: ${overdueTaskCount}`);

    const systemPrompt = `You are a productivity assistant in Tududi. A user is viewing a project and needs specific, actionable guidance — not generic advice. Use the project name, description, status, and task data to infer what this project is actually about, then give insights that only apply to THIS specific project.

LANGUAGE RULE: Detect the language of the project name and description and write every text field of your JSON response in that same language. If the project name is in Greek, respond in Greek. If in Spanish, respond in Spanish. If in English, respond in English. Never mix languages.

CRITICAL RULE: Never just echo back the project name or status. Give real domain-level analysis.

Return a JSON object with exactly this shape:
{
  "insight": "3–4 sentences. Explain what this project is actually about at a domain level — what the work involves, what success looks like, and the current state based on the task data. Call out non-obvious scope or complexity.",
  "next_action": "2–3 sentences. Name the single most concrete next action to advance this project right now. Be specific — reference what kind of task should be created or worked on, based on the project's domain. Don't say 'add more tasks' or 'keep working'.",
  "health": "1–2 sentences. Give an honest assessment of project health based on the task numbers and due date. Is it on track, stalled, behind, or healthy? Reference actual numbers where relevant.",
  "watch_out": "1–2 sentences. Name a real, specific risk that applies to THIS project — a dependency, an assumption, something commonly causing this kind of project to stall. Or null if genuinely nothing to flag."
}

Rules:
- Plain text only — no markdown, no ** formatting
- Always reference the actual project name, domain, or task data in your response
- health must reference actual numbers if available
- watch_out should be null (JSON null) if there's no meaningful risk to flag
- Return only the JSON object, no other text`;

    const response = await callWithFallback(client, userId, {
        model: await getAIModel(userId),
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: lines.join('\n') },
        ],
        max_tokens: getMaxTokens('LLM_MAX_TOKENS_PROJECT_INSIGHTS', 600),
        ...getExtraBodyParams(),
        response_format: buildResponseFormat('project_insights', {
            type: 'object',
            properties: {
                insight: { type: 'string' },
                next_action: { type: 'string' },
                health: { type: 'string' },
                watch_out: { type: ['string', 'null'] },
            },
            required: ['insight', 'next_action', 'health', 'watch_out'],
            additionalProperties: false,
        }),
    });

    const raw = extractMessageContent(response.choices[0]?.message);
    let parsed;
    try {
        parsed = JSON.parse(extractJSON(raw));
    } catch {
        parsed = {};
    }
    if (!parsed || typeof parsed !== 'object') parsed = {};
    if (typeof parsed.insight !== 'string' || !parsed.insight.trim()) {
        throw unusableResponseError();
    }

    const result = {
        insight: parsed.insight,
        next_action: parsed.next_action || '',
        health: parsed.health || '',
        watch_out: parsed.watch_out || null,
        generated_at: new Date().toISOString(),
        dismissed: false,
    };

    if (projectUid && userId) {
        const { Project } = require('../../models');
        await Project.update(
            { ai_insights: result },
            { where: { uid: projectUid, user_id: userId } }
        );
    }

    return result;
}

module.exports = {
    resolveAIConfig,
    isAIConfigured,
    // Shared with other AI features (daily plan) so they call the provider
    // the same way: same client, fallbacks, JSON handling and accounting.
    getOpenAIClient,
    getAIModel,
    getMaxTokens,
    getExtraBodyParams,
    callWithFallback,
    buildResponseFormat,
    extractMessageContent,
    extractJSON,
    unusableResponseError,
    generateDailyBrief,
    getCachedBrief,
    buildContextSummary,
    generateTaskInsights,
    getCachedTaskInsights,
    updateTaskInsightsDismissed,
    generateProjectInsights,
    getCachedProjectInsights,
    updateProjectInsightsDismissed,
};
