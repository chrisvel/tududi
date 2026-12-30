import React from 'react';
import { useTranslation } from 'react-i18next';
import {
    CalendarIcon,
    ExclamationTriangleIcon,
} from '@heroicons/react/24/outline';
import { CheckCircleIcon } from '@heroicons/react/24/solid';
import { DndContext, closestCenter, DragEndEvent } from '@dnd-kit/core';
import {
    arrayMove,
    SortableContext,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { Task } from '../../entities/Task';
import { Project } from '../../entities/Project';
import { DailyPlanItem } from '../../utils/dailyPlanService';
import { CalendarEvent } from '../../utils/calendarFeedsService';
import TaskRow from '../Task/TaskRow';
import HabitCheckIn from '../Habits/HabitCheckIn';
import { habitAccentStyle } from '../../utils/habitUtils';
import { TASK_SHEET_CLASS } from '../Task/taskSheet';
import {
    buildAgenda,
    formatDuration,
    formatMinute,
    intlLocale,
    isItemDone,
    itemEnd,
    pickCurrentItem,
} from './planUtils';
import CalendarBadge from './CalendarBadge';
import CalendarEventTitle from './CalendarEventTitle';
import SortableItem from '../Shared/SortableItem';
import {
    resetSortableCursor,
    sortableCursorHandlers,
    swallowNextClick,
    useSortableSensors,
} from '../Shared/sortableList';

interface AgendaListProps {
    items: DailyPlanItem[];
    events: CalendarEvent[];
    now: number;
    projects: Project[];
    onTaskUpdate: (task: Task) => Promise<void>;
    // Called with the saved task after its checkbox is toggled.
    onTaskComplete?: (task: Task) => void;
    onTaskDelete: (taskUid: string) => Promise<void>;
    // Makes the "Anytime" tasks draggable; timed ones follow the clock.
    // Called with their task uids in the new order.
    onReorderUntimed?: (orderedUids: string[]) => void;
    onHabitCheckIn: (
        item: DailyPlanItem,
        options?: { value?: number }
    ) => Promise<void>;
    onHabitUndo: (item: DailyPlanItem) => Promise<void>;
    busyUid?: string | null;
}

// A timed block whose end has passed while the task is still open.
export const isItemLate = (item: DailyPlanItem, now: number): boolean =>
    item.start_minute !== null && itemEnd(item) <= now && !isItemDone(item);

const AgendaList: React.FC<AgendaListProps> = ({
    items,
    events,
    now,
    projects,
    onTaskUpdate,
    onTaskComplete,
    onTaskDelete,
    onReorderUntimed,
    onHabitCheckIn,
    onHabitUndo,
    busyUid,
}) => {
    const { t, i18n } = useTranslation();
    const sensors = useSortableSensors();
    const agenda = buildAgenda(items, events);
    const current = pickCurrentItem(items, now);
    const currentUid =
        current && current.state === 'now' ? current.item.task_uid : null;

    if (agenda.length === 0) return null;

    // The "now" line goes before the first entry that has not started yet;
    // untimed tasks always come after it.
    const nowIndex = (() => {
        const index = agenda.findIndex(
            (entry) => entry.start === null || entry.start > now
        );
        return index === -1 ? agenda.length : index;
    })();
    const nowMarker = (
        <div
            key="now-marker"
            className="flex items-center gap-3"
            aria-label={t('dailyPlan.nowMarker', 'Now, {{time}}', {
                time: formatMinute(now),
            })}
            data-testid="now-marker"
        >
            <span className="w-12 shrink-0 text-xs font-medium text-red-500/80 sm:w-32 dark:text-red-400/70">
                {formatMinute(now)}
            </span>
            <div className="relative flex-1">
                <span className="absolute -left-1 -top-[3px] h-1.5 w-1.5 rounded-full bg-red-500/70 dark:bg-red-400/60" />
                <div className="border-t border-red-500/40 dark:border-red-400/30" />
            </div>
        </div>
    );

    const untimedUids = items
        .filter((item) => item.start_minute === null)
        .map((item) => item.task_uid);

    const list = (
        <section className="flex flex-col gap-2" data-testid="agenda-list">
            {agenda.flatMap((entry, index) => {
                const marker = index === nowIndex ? [nowMarker] : [];
                if (entry.kind === 'event') {
                    const { event } = entry;
                    return [
                        ...marker,
                        <div
                            key={`event-${event.feed_uid}-${event.uid}-${event.start}`}
                            className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3"
                        >
                            <span className="shrink-0 whitespace-nowrap text-xs text-gray-500 sm:w-32 sm:text-sm dark:text-gray-400">
                                {formatMinute(event.start_minute ?? 0)}–
                                {formatMinute(event.end_minute ?? 0)}
                            </span>
                            <div className="flex min-w-0 flex-1 items-center gap-3 rounded-lg bg-gray-100/70 px-3 py-2 dark:bg-gray-800/40">
                                <CalendarIcon
                                    className="h-5 w-5 shrink-0 text-gray-500"
                                    aria-label={t(
                                        'dailyPlan.calendarEvent',
                                        'Calendar event'
                                    )}
                                />
                                <CalendarEventTitle
                                    event={event}
                                    className="min-w-0 flex-1 truncate text-sm text-gray-700 dark:text-gray-300"
                                />
                                <CalendarBadge
                                    name={event.feed_name}
                                    color={event.color}
                                />
                            </div>
                        </div>,
                    ];
                }

                const { item } = entry;
                const isCurrent = item.task_uid === currentUid;
                const late = isItemLate(item, now);
                const when =
                    item.start_minute !== null
                        ? `${formatMinute(item.start_minute)} · ${formatDuration(item.duration_minutes)}`
                        : `${t('dailyPlan.anytime', 'Anytime')} · ${formatDuration(item.duration_minutes)}`;

                const doneIcon = (
                    <CheckCircleIcon
                        className={`shrink-0 text-green-500 ${
                            item.task.habit_mode ? 'h-6 w-6' : 'h-5 w-5'
                        }`}
                        aria-label={t(
                            'dailyPlan.doneForToday',
                            'Done for today'
                        )}
                    />
                );
                const taskRow = (
                    <TaskRow
                        task={item.task}
                        projects={projects}
                        onTaskUpdate={onTaskUpdate}
                        onTaskCompletionToggle={(task) => {
                            if (onTaskComplete) onTaskComplete(task);
                            else void onTaskUpdate(task);
                        }}
                        onTaskDelete={onTaskDelete}
                        compact
                        saveStatusChanges
                    />
                );

                const row = (
                    <div
                        key={`task-${item.task_uid}`}
                        className={`flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3${
                            item.in_focus === false ? ' opacity-50' : ''
                        }`}
                        data-testid={`agenda-task-${item.task_uid}`}
                    >
                        <span
                            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs sm:w-32 sm:text-sm ${
                                late
                                    ? 'font-medium text-amber-700 dark:text-amber-400'
                                    : isCurrent
                                      ? 'font-medium text-blue-700 dark:text-blue-400'
                                      : 'text-gray-600 dark:text-gray-400'
                            }`}
                        >
                            {when}
                            {late && (
                                <ExclamationTriangleIcon
                                    className="h-4 w-4 shrink-0"
                                    aria-label={t(
                                        'dailyPlan.lateWarning',
                                        'Time passed and not done yet'
                                    )}
                                    data-testid={`late-${item.task_uid}`}
                                />
                            )}
                        </span>
                        <div className="min-w-0 flex-1">
                            {item.occurrence_done ? (
                                // The task itself is open again for its next
                                // due date, so it is shown as done here
                                // without a checkbox that would complete the
                                // next occurrence too.
                                <div
                                    className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 dark:bg-gray-900"
                                    data-testid={`occurrence-done-${item.task_uid}`}
                                >
                                    {!item.task.habit_mode && doneIcon}
                                    <span className="min-w-0 flex-1 truncate text-[15px] font-medium tracking-tight text-gray-400 line-through dark:text-gray-500">
                                        {item.task.name}
                                    </span>
                                    {item.task.habit_mode && (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                void onHabitUndo(item)
                                            }
                                            disabled={busyUid === item.task_uid}
                                            aria-pressed
                                            aria-label={`${t('dailyPlan.ai.undo', 'Undo')}: ${item.task.name}`}
                                            title={t(
                                                'dailyPlan.ai.undo',
                                                'Undo'
                                            )}
                                            className="shrink-0 rounded-full p-1 hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800"
                                            data-testid={`habit-undo-${item.task_uid}`}
                                        >
                                            {doneIcon}
                                        </button>
                                    )}
                                    {!item.task.habit_mode &&
                                        item.task.due_date && (
                                            <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                                                {t(
                                                    'dailyPlan.nextOccurrence',
                                                    'Next on {{date}}',
                                                    {
                                                        date: new Intl.DateTimeFormat(
                                                            intlLocale(
                                                                i18n.language
                                                            ),
                                                            {
                                                                month: 'short',
                                                                day: 'numeric',
                                                            }
                                                        ).format(
                                                            new Date(
                                                                `${item.task.due_date.slice(0, 10)}T12:00:00`
                                                            )
                                                        ),
                                                    }
                                                )}
                                            </span>
                                        )}
                                </div>
                            ) : (
                                // A one-row sheet, so agenda tasks match the
                                // task lists elsewhere.
                                <div className={TASK_SHEET_CLASS}>
                                    {item.task.habit_mode ? (
                                        <div className="flex items-center gap-2 pr-3">
                                            <div className="min-w-0 flex-1">
                                                {taskRow}
                                            </div>
                                            <div
                                                className="shrink-0"
                                                style={habitAccentStyle(
                                                    item.task
                                                )}
                                                data-testid={`habit-check-in-${item.task_uid}`}
                                            >
                                                <HabitCheckIn
                                                    habit={item.task}
                                                    done={false}
                                                    onCheckIn={(options) =>
                                                        onHabitCheckIn(
                                                            item,
                                                            options
                                                        )
                                                    }
                                                />
                                            </div>
                                        </div>
                                    ) : (
                                        taskRow
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                );

                return [
                    ...marker,
                    onReorderUntimed && item.start_minute === null ? (
                        <SortableItem
                            key={`task-${item.task_uid}`}
                            id={item.task_uid}
                            label={item.task.name}
                            roleDescription={t(
                                'sortable.task',
                                'sortable task'
                            )}
                            testIdPrefix="sortable-agenda-task"
                        >
                            {row}
                        </SortableItem>
                    ) : (
                        row
                    ),
                ];
            })}
            {nowIndex === agenda.length && nowMarker}
        </section>
    );

    if (!onReorderUntimed || untimedUids.length < 2) return list;

    const handleDragEnd = ({ active, over }: DragEndEvent) => {
        resetSortableCursor();
        if (!over || active.id === over.id) return;
        swallowNextClick();
        const from = untimedUids.indexOf(active.id as string);
        const to = untimedUids.indexOf(over.id as string);
        if (from === -1 || to === -1) return;
        onReorderUntimed(arrayMove(untimedUids, from, to));
    };

    return (
        <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            {...sortableCursorHandlers}
            onDragEnd={handleDragEnd}
        >
            <SortableContext
                items={untimedUids}
                strategy={verticalListSortingStrategy}
            >
                {list}
            </SortableContext>
        </DndContext>
    );
};

export default AgendaList;
