import { Task } from '../entities/Task';
import type { FocusScopeParams } from './focus';
import {
    handleAuthResponse,
    getDefaultHeaders,
    getPostHeadersWithCsrf,
} from './authUtils';
import { getApiPath } from '../config/paths';

export interface DailyPlanItem {
    task_uid: string;
    position: number;
    start_minute: number | null;
    duration_minutes: number;
    task: Task;
    // A recurring task whose occurrence for this day is done; the task
    // itself has moved on to its next due date.
    occurrence_done?: boolean;
    // Only sent when the plan was asked for with a Focus scope: false for
    // an item outside it (the item stays, the page dims it).
    in_focus?: boolean;
}

export interface AiWrapUp {
    summary: string;
    wins: string[];
    carry_over: { task_uid: string; name?: string; reason: string }[];
    pattern: string;
    generated_at: string;
}

export interface DailyPlan {
    uid: string;
    date: string;
    started_at: string | null;
    ai_wrap_up?: AiWrapUp | null;
    items: DailyPlanItem[];
}

export interface AiDraftItem {
    task_uid: string;
    start_minute: number | null;
    duration_minutes: number;
    reason: string;
    task: Task;
}

export interface AiDraft {
    date: string;
    mode: 'fill' | 'replace';
    summary: string;
    items: AiDraftItem[];
    skipped: { task_uid: string; name: string; reason: string }[];
}

// Minutes after local midnight, in the user's timezone
export interface DayHours {
    start: number;
    end: number;
}

export interface DailyPlanResponse {
    date: string;
    day_hours?: DayHours;
    // False when the account owns no tasks yet (see TodayFirstThings).
    has_tasks?: boolean;
    plan: DailyPlan | null;
}

export interface InboxCandidate {
    uid: string;
    title: string | null;
    content: string;
    created_at: string;
}

export interface PlanCandidates {
    tagged_today: Task[];
    in_progress: Task[];
    overdue: Task[];
    due_today: Task[];
    suggested: Task[];
    inbox: InboxCandidate[];
    inbox_count: number;
    // Task uids in the user's ranking order (Profile > Planning).
    ranked?: string[];
    // How many tasks qualify as suggested in all; `suggested` holds the
    // first ones up to the Planning setting or the limit asked for.
    suggested_total?: number;
}

export type RankingGroup =
    'tagged_today' | 'overdue' | 'due_today' | 'in_progress' | 'suggested';
export type RankingBucket = `${RankingGroup}:${'project' | 'none'}`;

export interface PlanRanking {
    order: RankingBucket[];
    default_order: RankingBucket[];
}

export type ProjectStatusKey =
    | 'not_started'
    | 'planned'
    | 'in_progress'
    | 'waiting'
    | 'done'
    | 'cancelled';
export type SuggestionTieBreak = 'recently_touched' | 'newest' | 'oldest';

// Which tasks count as "Everything else" (Profile > Planning).
export interface SuggestionSettings {
    projectStatuses: ProjectStatusKey[];
    includeNoProject: boolean;
    excludedProjectIds: number[];
    tieBreak: SuggestionTieBreak;
    staleAfterDays: number | null;
    horizonDays: number;
    maxSuggestions: number;
}

export interface SuggestionSettingsResponse {
    settings: SuggestionSettings;
    defaults: SuggestionSettings;
    options: {
        projectStatuses: ProjectStatusKey[];
        tieBreak: SuggestionTieBreak[];
        staleAfterDays: (number | null)[];
        horizonDays: number[];
        maxSuggestions: number[];
    };
}

export interface PlanItemInput {
    task_uid: string;
    start_minute: number | null;
    duration_minutes: number;
}

const withQuery = (
    path: string,
    params: Record<string, string | undefined>
) => {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value) search.set(key, value);
    });
    const query = search.toString();
    return query ? `${path}?${query}` : path;
};

// `scope` is the Focus scope (see utils/focus.ts); the plan keeps all its
// items and marks the ones outside it.
export const fetchDailyPlan = async (
    date?: string,
    scope: FocusScopeParams = {}
): Promise<DailyPlanResponse> => {
    const response = await fetch(
        getApiPath(withQuery('daily-plan', { date, ...scope })),
        {
            credentials: 'include',
            headers: getDefaultHeaders(),
            cache: 'no-store',
        }
    );
    await handleAuthResponse(response, 'Failed to load the day plan.');
    return response.json();
};

// `suggestedLimit` asks for more suggestions than the Planning setting
// sends at first; the planner raises it page by page from "Show more".
export const fetchPlanCandidates = async (
    suggestedLimit?: number | null,
    scope: FocusScopeParams = {}
): Promise<PlanCandidates> => {
    const response = await fetch(
        getApiPath(
            withQuery('daily-plan/candidates', {
                suggested_limit: suggestedLimit
                    ? String(suggestedLimit)
                    : undefined,
                ...scope,
            })
        ),
        {
            credentials: 'include',
            headers: getDefaultHeaders(),
            cache: 'no-store',
        }
    );
    await handleAuthResponse(response, 'Failed to load tasks to plan.');
    return response.json();
};

export const fetchPlanRanking = async (): Promise<PlanRanking> => {
    const response = await fetch(getApiPath('daily-plan/ranking'), {
        credentials: 'include',
        headers: getDefaultHeaders(),
    });
    await handleAuthResponse(response, 'Failed to load the planning order.');
    return response.json();
};

export const savePlanRanking = async (
    order: RankingBucket[]
): Promise<PlanRanking> => {
    const response = await fetch(getApiPath('daily-plan/ranking'), {
        method: 'PUT',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
        body: JSON.stringify({ order }),
    });
    await handleAuthResponse(response, 'Failed to save the planning order.');
    return response.json();
};

export const fetchSuggestionSettings =
    async (): Promise<SuggestionSettingsResponse> => {
        const response = await fetch(getApiPath('daily-plan/suggestions'), {
            credentials: 'include',
            headers: getDefaultHeaders(),
        });
        await handleAuthResponse(
            response,
            'Failed to load your suggestion settings.'
        );
        return response.json();
    };

export const saveSuggestionSettings = async (
    settings: Partial<SuggestionSettings>
): Promise<SuggestionSettingsResponse> => {
    const response = await fetch(getApiPath('daily-plan/suggestions'), {
        method: 'PUT',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
        body: JSON.stringify(settings),
    });
    await handleAuthResponse(
        response,
        'Failed to save your suggestion settings.'
    );
    return response.json();
};

export const fetchDayHours = async (): Promise<DayHours> => {
    const response = await fetch(getApiPath('daily-plan/hours'), {
        credentials: 'include',
        headers: getDefaultHeaders(),
    });
    await handleAuthResponse(response, 'Failed to load your day hours.');
    return response.json();
};

export const saveDayHours = async (hours: DayHours): Promise<DayHours> => {
    const response = await fetch(getApiPath('daily-plan/hours'), {
        method: 'PUT',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
        body: JSON.stringify(hours),
    });
    await handleAuthResponse(response, 'Failed to save your day hours.');
    return response.json();
};

export const saveDailyPlanItems = async (
    date: string,
    items: PlanItemInput[]
): Promise<DailyPlanResponse> => {
    const response = await fetch(
        getApiPath(`daily-plan/${encodeURIComponent(date)}`),
        {
            method: 'PUT',
            credentials: 'include',
            headers: await getPostHeadersWithCsrf(),
            body: JSON.stringify({ items }),
        }
    );
    await handleAuthResponse(response, 'Failed to save the day plan.');
    return response.json();
};

export const startDailyPlan = async (
    date: string
): Promise<DailyPlanResponse> => {
    const response = await fetch(
        getApiPath(`daily-plan/${encodeURIComponent(date)}/start`),
        {
            method: 'POST',
            credentials: 'include',
            headers: await getPostHeadersWithCsrf(),
        }
    );
    await handleAuthResponse(response, 'Failed to start the day.');
    return response.json();
};

export const clearDailyPlan = async (
    date: string
): Promise<DailyPlanResponse> => {
    const response = await fetch(
        getApiPath(`daily-plan/${encodeURIComponent(date)}`),
        {
            method: 'DELETE',
            credentials: 'include',
            headers: await getPostHeadersWithCsrf(),
        }
    );
    await handleAuthResponse(response, 'Failed to clear the day plan.');
    return response.json();
};

export const toPlanItemInputs = (items: DailyPlanItem[]): PlanItemInput[] =>
    items.map((item) => ({
        task_uid: item.task_uid,
        start_minute: item.start_minute,
        duration_minutes: item.duration_minutes,
    }));

export const draftDayWithAi = async (
    date: string,
    mode: 'fill' | 'replace'
): Promise<AiDraft> => {
    const response = await fetch(getApiPath('daily-plan/ai/draft'), {
        method: 'POST',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
        body: JSON.stringify({ date, mode }),
    });
    await handleAuthResponse(response, 'Could not draft the day.');
    return response.json();
};

export const estimateWithAi = async (
    taskUids: string[]
): Promise<Record<string, number>> => {
    const response = await fetch(getApiPath('daily-plan/ai/estimates'), {
        method: 'POST',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
        body: JSON.stringify({ task_uids: taskUids }),
    });
    await handleAuthResponse(response, 'Could not estimate the tasks.');
    const body: { estimates: { task_uid: string; minutes: number }[] } =
        await response.json();
    return Object.fromEntries(
        body.estimates.map((e) => [e.task_uid, e.minutes])
    );
};

export const wrapUpDayWithAi = async (
    date: string
): Promise<{ date: string; wrap_up: AiWrapUp }> => {
    const response = await fetch(
        getApiPath(`daily-plan/${encodeURIComponent(date)}/ai/wrap-up`),
        {
            method: 'POST',
            credentials: 'include',
            headers: await getPostHeadersWithCsrf(),
        }
    );
    await handleAuthResponse(response, 'Could not wrap up the day.');
    return response.json();
};

export const carryOverTasks = async (
    date: string,
    taskUids: string[]
): Promise<DailyPlanResponse> => {
    const response = await fetch(
        getApiPath(`daily-plan/${encodeURIComponent(date)}/carry-over`),
        {
            method: 'POST',
            credentials: 'include',
            headers: await getPostHeadersWithCsrf(),
            body: JSON.stringify({ task_uids: taskUids }),
        }
    );
    await handleAuthResponse(response, 'Could not add the tasks.');
    return response.json();
};
