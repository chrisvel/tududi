import React from 'react';
import { useTranslation } from 'react-i18next';
import { Task } from '../../entities/Task';
import { Project } from '../../entities/Project';
import { DailyPlanItem, PlanCandidates } from '../../utils/dailyPlanService';
import { CalendarEvent } from '../../utils/calendarFeedsService';
import NowCard from './NowCard';
import AgendaList from './AgendaList';
import NotPlannedDrawer from './NotPlannedDrawer';
import PlanTips from './PlanTips';
import WrapUpCard from './WrapUpCard';
import { PlanTip } from './tips';
import { AiWrapUp } from '../../utils/dailyPlanService';

interface TodayPlannedProps {
    items: DailyPlanItem[];
    events: CalendarEvent[];
    candidates: PlanCandidates | null;
    now: number;
    busyUid: string | null;
    onToggleDone: (item: DailyPlanItem) => void;
    onHabitCheckIn: (
        item: DailyPlanItem,
        options?: { value?: number }
    ) => Promise<void>;
    onHabitUndo: (item: DailyPlanItem) => Promise<void>;
    onPushLater: (item: DailyPlanItem) => void;
    onAdd: (task: Task) => void;
    projects: Project[];
    onPlannedTaskUpdate: (task: Task) => Promise<void>;
    onPlannedTaskComplete: (task: Task) => void;
    onPlannedTaskDelete: (taskUid: string) => Promise<void>;
    onReorderUntimed: (orderedUids: string[]) => void;
    onCandidateUpdate: (task: Task) => Promise<void>;
    onCandidateDelete: (taskUid: string) => Promise<void>;
    tips: PlanTip[];
    onMoveMissed: () => void;
    onPlaceTip: (tip: Extract<PlanTip, { kind: 'gapFit' }>) => void;
    wrapUp: {
        show: boolean;
        date: string;
        value: AiWrapUp | null;
        onGenerated: (wrapUp: AiWrapUp) => void;
    };
}

const TodayPlanned: React.FC<TodayPlannedProps> = ({
    items,
    events,
    candidates,
    now,
    busyUid,
    onToggleDone,
    onHabitCheckIn,
    onHabitUndo,
    onPushLater,
    onAdd,
    projects,
    onPlannedTaskUpdate,
    onPlannedTaskComplete,
    onPlannedTaskDelete,
    onReorderUntimed,
    onCandidateUpdate,
    onCandidateDelete,
    tips,
    onMoveMissed,
    onPlaceTip,
    wrapUp,
}) => {
    const { t } = useTranslation();
    const allDay = events.filter((e) => e.all_day);

    return (
        <div className="flex flex-col gap-5" data-testid="today-planned">
            {allDay.length > 0 && (
                <p className="text-sm text-gray-600 dark:text-gray-400">
                    {t('dailyPlan.allDay', 'All day')}:{' '}
                    {allDay.map((e) => e.title).join(', ')}
                </p>
            )}

            {wrapUp.show && (
                <WrapUpCard
                    date={wrapUp.date}
                    wrapUp={wrapUp.value}
                    onGenerated={wrapUp.onGenerated}
                />
            )}

            <NowCard
                items={items}
                events={events}
                now={now}
                onDone={onToggleDone}
                onPushLater={onPushLater}
                busyUid={busyUid}
            />

            {tips.length > 0 && (
                <PlanTips
                    tips={tips}
                    onMoveMissed={onMoveMissed}
                    onPlace={onPlaceTip}
                    compact
                />
            )}

            <AgendaList
                items={items}
                events={events}
                now={now}
                projects={projects}
                onTaskUpdate={onPlannedTaskUpdate}
                onTaskComplete={onPlannedTaskComplete}
                onTaskDelete={onPlannedTaskDelete}
                onReorderUntimed={onReorderUntimed}
                onHabitCheckIn={onHabitCheckIn}
                onHabitUndo={onHabitUndo}
                busyUid={busyUid}
            />

            <NotPlannedDrawer
                candidates={candidates}
                plannedUids={new Set(items.map((item) => item.task_uid))}
                onAdd={onAdd}
                projects={projects}
                onTaskUpdate={onCandidateUpdate}
                onTaskDelete={onCandidateDelete}
            />
        </div>
    );
};

export default TodayPlanned;
