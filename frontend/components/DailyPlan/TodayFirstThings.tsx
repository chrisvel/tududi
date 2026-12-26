import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircleIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { Task } from '../../entities/Task';
import { Project } from '../../entities/Project';
import {
    analyzeInboxText,
    applyAnalysisToTask,
    InboxAnalysis,
} from '../../utils/inboxService';
import { createTask } from '../../utils/tasksService';
import { createProject } from '../../utils/projectsService';
import { carryOverTasks, startDailyPlan } from '../../utils/dailyPlanService';
import { useStore } from '../../store/useStore';

// What Today shows an account that has no tasks of its own yet, in place of
// the planning card and its row of zeros: one box, one thing per line. Each
// line becomes a task; the ones for today (or with no date) go on today's
// plan, which then starts, and lines dated on another day stay off it.
// Tags, +projects and dates parse as they do in the Add box.

interface Line {
    id: number;
    text: string;
    analysis: InboxAnalysis | null;
    createdUid: string | null;
}

interface TodayFirstThingsProps {
    date: string;
    onDone: () => void;
}

const MAX_LINES = 30;

const chipClass =
    'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium';

const formatDay = (iso: string, language: string): string => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Intl.DateTimeFormat(language, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
    }).format(new Date(y, m - 1, d));
};

const TodayFirstThings: React.FC<TodayFirstThingsProps> = ({
    date,
    onDone,
}) => {
    const { t, i18n } = useTranslation();
    const [lines, setLines] = useState<Line[]>([]);
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const nextId = useRef(1);
    // Lines already turned into tasks keep their uid here as well as in
    // state, so a retry after an error never makes the same task twice.
    const created = useRef(new Map<number, string>());

    const prompts = [
        t('dailyPlan.firstThings.promptWork', 'Something from work'),
        t('dailyPlan.firstThings.promptHome', 'Something at home'),
        t(
            'dailyPlan.firstThings.promptPutOff',
            'The thing you keep putting off'
        ),
    ];

    const analyze = (id: number, text: string) =>
        analyzeInboxText(text)
            .then((analysis) =>
                setLines((prev) =>
                    prev.map((line) =>
                        line.id === id ? { ...line, analysis } : line
                    )
                )
            )
            .catch(() => undefined);

    // A paste of several lines adds each of them.
    const addLines = (raw: string): Line[] => {
        const texts = raw
            .split(/\r?\n/)
            .map((text) => text.trim())
            .filter(Boolean)
            .slice(0, Math.max(0, MAX_LINES - lines.length));
        const added = texts.map((text) => ({
            id: nextId.current++,
            text,
            analysis: null,
            createdUid: null,
        }));
        if (added.length === 0) return [];
        setLines((prev) => [...prev, ...added]);
        added.forEach((line) => analyze(line.id, line.text));
        return added;
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            addLines(draft);
            setDraft('');
        }
    };

    const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
        const text = event.clipboardData.getData('text');
        if (!/\r?\n/.test(text.trim())) return;
        event.preventDefault();
        addLines(`${draft}${text}`);
        setDraft('');
    };

    const removeLine = (id: number) =>
        setLines((prev) => prev.filter((line) => line.id !== id));

    const addToToday = async () => {
        if (busy) return;
        // Whatever is still in the box counts as a last line.
        const pending = addLines(draft);
        setDraft('');
        const current = [...lines, ...pending];
        if (current.length === 0) return;

        setBusy(true);
        setError(null);
        try {
            const projects = new Map<string, Project>();
            const planned: string[] = [];

            for (const line of current) {
                let uid = created.current.get(line.id) ?? null;
                let analysis = line.analysis;
                if (!analysis) {
                    analysis = await analyzeInboxText(line.text).catch(
                        () => null
                    );
                }
                if (!uid) {
                    let task = {
                        name: analysis?.cleaned_content?.trim() || line.text,
                    } as Task;
                    task = applyAnalysisToTask(task, analysis);
                    if (analysis?.parsed_tags?.length) {
                        task.tags = analysis.parsed_tags.map((name) => ({
                            name,
                        }));
                    }
                    const projectName = analysis?.parsed_projects?.[0];
                    if (projectName) {
                        const key = projectName.toLowerCase();
                        let project =
                            projects.get(key) ||
                            useStore
                                .getState()
                                .projectsStore?.projects?.find(
                                    (p) => p.name?.toLowerCase() === key
                                );
                        if (!project) {
                            project = await createProject({
                                name: projectName,
                                status: 'planned',
                            });
                        }
                        projects.set(key, project);
                        task.project_uid = project.uid;
                    }
                    const saved = await createTask(task);
                    uid = saved.uid || null;
                    if (uid) created.current.set(line.id, uid);
                    const lineUid = uid;
                    setLines((prev) =>
                        prev.map((l) =>
                            l.id === line.id
                                ? { ...l, createdUid: lineUid, analysis }
                                : l
                        )
                    );
                }
                const due = analysis?.parsed_due_date?.slice(0, 10) || null;
                if (uid && (!due || due === date)) planned.push(uid);
            }

            if (planned.length > 0) {
                await carryOverTasks(date, planned);
                await startDailyPlan(date);
            }
            onDone();
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : t(
                          'dailyPlan.firstThings.error',
                          'Could not add these. Try again.'
                      )
            );
        } finally {
            setBusy(false);
        }
    };

    const count = lines.length;

    return (
        <section
            className="mx-auto mt-6 sm:mt-12 w-full max-w-2xl rounded-3xl bg-white p-6 sm:p-12 flex flex-col gap-6 dark:bg-gray-900"
            data-testid="today-first-things"
        >
            <div className="flex flex-col gap-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    {t('dailyPlan.firstThings.kicker', 'A fresh start')}
                </p>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-gray-900 dark:text-gray-100">
                    {t('dailyPlan.firstThings.title', "What's on your mind?")}
                </h2>
                <p className="max-w-xl text-[15px] leading-relaxed text-gray-600 dark:text-gray-400">
                    {t(
                        'dailyPlan.firstThings.subtitle',
                        'Write one thing per line and press Enter after each. They go on your plan for today, and you can sort them out later.'
                    )}
                </p>
            </div>

            <div>
                <input
                    type="text"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    disabled={busy}
                    autoFocus
                    placeholder={
                        count < prompts.length
                            ? prompts[count]
                            : t(
                                  'dailyPlan.firstThings.placeholderMore',
                                  'Anything else?'
                              )
                    }
                    aria-label={t(
                        'dailyPlan.firstThings.inputLabel',
                        'Something on your mind'
                    )}
                    data-testid="first-things-input"
                    className="w-full rounded-xl bg-gray-50 dark:bg-gray-800/60 px-4 py-3 text-base sm:text-lg text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:opacity-60"
                />
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                    {t(
                        'dailyPlan.firstThings.hintSyntax',
                        'Try "Call the dentist tomorrow #home" or "Draft the budget +Work".'
                    )}
                </p>
            </div>

            {count > 0 && (
                <ul
                    className="space-y-2 max-h-72 overflow-y-auto"
                    data-testid="first-things-lines"
                >
                    {lines.map((line) => {
                        const due = line.analysis?.parsed_due_date;
                        const tags = line.analysis?.parsed_tags || [];
                        const project = line.analysis?.parsed_projects?.[0];
                        const title =
                            line.analysis?.cleaned_content?.trim() || line.text;
                        return (
                            <li
                                key={line.id}
                                className="flex items-start gap-3 rounded-lg bg-gray-50 dark:bg-gray-800/60 px-4 py-2.5"
                            >
                                <CheckCircleIcon
                                    className={`h-5 w-5 mt-0.5 flex-shrink-0 ${
                                        line.createdUid
                                            ? 'text-emerald-500'
                                            : 'text-gray-300 dark:text-gray-600'
                                    }`}
                                />
                                <div className="flex-1 min-w-0">
                                    <p className="text-gray-900 dark:text-gray-100 break-words">
                                        {title}
                                    </p>
                                    {(due || tags.length > 0 || project) && (
                                        <div className="mt-1 flex flex-wrap gap-1.5">
                                            {due &&
                                                due.slice(0, 10) !== date && (
                                                    <span
                                                        className={`${chipClass} bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300`}
                                                        title={t(
                                                            'dailyPlan.firstThings.notToday',
                                                            'Stays off today: it is for another day'
                                                        )}
                                                    >
                                                        {formatDay(
                                                            due,
                                                            i18n.language
                                                        )}
                                                    </span>
                                                )}
                                            {project && (
                                                <span
                                                    className={`${chipClass} bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300`}
                                                >
                                                    {project}
                                                </span>
                                            )}
                                            {tags.map((tag) => (
                                                <span
                                                    key={tag}
                                                    className={`${chipClass} bg-gray-200/70 text-gray-600 dark:bg-gray-700 dark:text-gray-300`}
                                                >
                                                    #{tag}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                {!line.createdUid && (
                                    <button
                                        type="button"
                                        onClick={() => removeLine(line.id)}
                                        disabled={busy}
                                        aria-label={t(
                                            'dailyPlan.firstThings.remove',
                                            'Remove'
                                        )}
                                        className="flex-shrink-0 rounded-md p-1 text-gray-400 hover:text-gray-600 hover:bg-gray-200/70 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                                    >
                                        <XMarkIcon className="h-4 w-4" />
                                    </button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}

            {error && (
                <p
                    className="rounded-lg bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-300"
                    role="alert"
                >
                    {error}
                </p>
            )}

            <div className="flex flex-wrap items-center gap-5">
                <button
                    type="button"
                    onClick={addToToday}
                    disabled={(count === 0 && !draft.trim()) || busy}
                    data-testid="first-things-submit"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-gray-900 px-6 text-sm font-semibold text-white transition-colors hover:bg-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-gray-900 dark:bg-gray-100 dark:text-gray-900 dark:hover:bg-blue-400"
                >
                    {busy
                        ? t('dailyPlan.firstThings.adding', 'Adding...')
                        : t('dailyPlan.firstThings.submit', 'Add to today')}
                </button>
            </div>
        </section>
    );
};

export default TodayFirstThings;
