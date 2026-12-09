import React from 'react';
import {
    render,
    screen,
    fireEvent,
    waitFor,
    act,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import TaskRow from '../TaskRow';
import { TaskRowExpansionProvider } from '../TaskRow/TaskRowExpansionContext';
import { Task } from '../../../entities/Task';
import * as tasksService from '../../../utils/tasksService';
import * as inboxService from '../../../utils/inboxService';
import {
    useTaskPanel,
    TASK_PANEL_SAVED_EVENT,
    TASK_PANEL_DELETED_EVENT,
} from '../../../store/taskPanelStore';

import { useStore } from '../../../store/useStore';

const navigateMock = jest.fn();

jest.mock('react-router-dom', () => ({
    useNavigate: () => navigateMock,
    useLocation: () => ({ pathname: '/today', search: '' }),
    Link: ({ children, to }: any) => <a href={to}>{children}</a>,
}));

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (_key: string, fallback?: string) => fallback ?? _key,
    }),
    initReactI18next: { type: '3rdParty', init: () => {} },
}));

jest.mock('../../../i18n', () => ({
    __esModule: true,
    default: { language: 'en' },
}));

jest.mock('../../Shared/ToastContext', () => ({
    useToast: () => ({
        showSuccessToast: jest.fn(),
        showErrorToast: jest.fn(),
        showUndoToast: jest.fn(),
    }),
}));

jest.mock('../../../utils/tasksService', () => ({
    toggleTaskCompletion: jest.fn(),
    updateTask: jest.fn(),
    fetchSubtasks: jest.fn().mockResolvedValue([]),
    deleteTask: jest.fn(),
    fetchTaskByUid: jest.fn(),
    TASK_RELATIONS_CHANGED_EVENT: 'taskRelationsChanged',
}));

jest.mock('../../../utils/peopleService', () => ({
    fetchPeople: jest.fn().mockResolvedValue([]),
    fetchAssignablePeopleForProject: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../utils/profileService', () => ({
    getFirstDayOfWeek: jest.fn().mockResolvedValue(1),
    getLocaleFirstDayOfWeek: jest.fn().mockReturnValue(1),
}));

jest.mock('../../../store/useStore', () => {
    const state: any = {
        tagsStore: { tags: [], loadTags: jest.fn(), addNewTags: jest.fn() },
        projectsStore: { projects: [] },
        areasStore: { areas: [] },
    };
    const useStore: any = (selector: any) => selector(state);
    useStore.getState = () => state;
    return { useStore };
});

jest.mock('../../../utils/inboxService', () => ({
    analyzeInboxText: jest.fn(async (text: string) => ({
        cleaned_content: text,
        parsed_tags: [],
        parsed_projects: [],
        parsed_area: null,
        parsed_due_date: null,
    })),
}));

jest.mock('../../Inbox/QuickCaptureInput', () => {
    const React = jest.requireActual('react');
    const ComposerStub = React.forwardRef(
        (
            { initialValue, onTextChange, onSubmitOverride, onEscape }: any,
            ref: any
        ) => {
            const input = React.useRef(null);
            React.useImperativeHandle(ref, () => ({
                focus: () => input.current?.focus(),
                submit: async () => {},
            }));
            return (
                <input
                    ref={input}
                    defaultValue={initialValue}
                    onChange={(e) => onTextChange(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter')
                            onSubmitOverride(e.currentTarget.value);
                        if (e.key === 'Escape') onEscape();
                    }}
                />
            );
        }
    );
    ComposerStub.displayName = 'ComposerStub';
    return { __esModule: true, default: ComposerStub };
});

jest.mock('../../Shared/MarkdownRenderer', () => ({
    __esModule: true,
    default: ({
        content,
        onContentChange,
    }: {
        content: string;
        onContentChange?: (next: string) => void;
    }) => (
        <div>
            {content}
            {onContentChange && (
                <input
                    type="checkbox"
                    onClick={(e) => e.stopPropagation()}
                    onChange={() =>
                        onContentChange(content.replace('[ ]', '[x]'))
                    }
                />
            )}
        </div>
    ),
}));

// The status control + heavy editors are exercised elsewhere; keep this test
// focused on row layout + expansion. The stub only picks a status.
jest.mock('../TaskStatusControl', () => ({
    __esModule: true,
    default: ({ task, onTaskUpdate, onToggleCompletion }: any) => (
        <div data-testid="status-control">
            {['in_progress', 'done'].map((status) => (
                <button
                    key={status}
                    aria-label={`pick ${status}`}
                    onClick={() => onTaskUpdate?.({ ...task, status })}
                />
            ))}
            {onToggleCompletion && (
                <button
                    type="button"
                    aria-label={`complete ${task.name}`}
                    onClick={() => onToggleCompletion()}
                />
            )}
        </div>
    ),
}));

const baseTask = (over: Partial<Task> = {}): Task => ({
    id: 1,
    uid: 'task-1',
    name: 'Buy tickets',
    status: 'not_started',
    completed_at: null,
    ...over,
});

const renderRow = (task: Task, props: any = {}) =>
    render(
        <TaskRowExpansionProvider>
            <TaskRow
                task={task}
                projects={[]}
                onTaskUpdate={jest.fn().mockResolvedValue(undefined)}
                onTaskDelete={jest.fn()}
                {...props}
            />
        </TaskRowExpansionProvider>
    );

describe('TaskRow', () => {
    beforeEach(() => {
        navigateMock.mockClear();
        useTaskPanel.getState().close();
    });

    it('renders the task title collapsed', () => {
        renderRow(baseTask());
        expect(screen.getByText('Buy tickets')).toBeInTheDocument();
        expect(
            screen.queryByPlaceholderText('Task name')
        ).not.toBeInTheDocument();
    });

    describe('area chip', () => {
        const state = (useStore as any).getState();
        const projectTask = () =>
            baseTask({
                project_id: 10,
                Project: { id: 10, uid: 'p1', name: 'Gym' } as any,
            });

        beforeEach(() => {
            state.projectsStore.projects = [
                { id: 10, uid: 'p1', name: 'Gym', area_id: 1 },
            ];
            state.areasStore.areas = [{ id: 1, uid: 'a1', name: 'Health' }];
        });
        afterEach(() => {
            state.projectsStore.projects = [];
            state.areasStore.areas = [];
        });

        it('shows the area a task takes from its project', () => {
            renderRow(projectTask());
            expect(screen.getByTestId('task-row-area')).toHaveTextContent(
                'Health'
            );
        });

        it('hides the area on the area page', () => {
            renderRow(projectTask(), { hideAreaName: true });
            expect(screen.queryByTestId('task-row-area')).toBeNull();
        });
    });

    it('shows the blocked badge when a linked task starts blocking it (#1810)', async () => {
        (tasksService.fetchTaskByUid as jest.Mock).mockResolvedValue(
            baseTask({ is_blocked: true, blocked_by_count: 1 })
        );
        renderRow(baseTask());
        expect(screen.queryByTestId('task-blocked-badge')).toBeNull();

        window.dispatchEvent(
            new CustomEvent(tasksService.TASK_RELATIONS_CHANGED_EVENT, {
                detail: { taskUids: ['other-task', 'task-1'] },
            })
        );

        expect(
            await screen.findByTestId('task-blocked-badge')
        ).toBeInTheDocument();
        expect(tasksService.fetchTaskByUid).toHaveBeenCalledWith('task-1');
    });

    it('ignores relation changes for unrelated tasks', () => {
        (tasksService.fetchTaskByUid as jest.Mock).mockClear();
        renderRow(baseTask());
        window.dispatchEvent(
            new CustomEvent(tasksService.TASK_RELATIONS_CHANGED_EVENT, {
                detail: { taskUids: ['a', 'b'] },
            })
        );
        expect(tasksService.fetchTaskByUid).not.toHaveBeenCalled();
    });

    it('expands into the quick-edit panel on click', () => {
        renderRow(baseTask());
        fireEvent.click(screen.getByText('Buy tickets'));
        expect(screen.getByDisplayValue('Buy tickets')).toBeInTheDocument();
        expect(navigateMock).not.toHaveBeenCalled();
    });

    it('shows the task note when the row is expanded (#1668)', () => {
        renderRow(baseTask({ note: 'Gate B, seat 12' }));
        fireEvent.click(screen.getByText('Buy tickets'));

        const preview = screen.getByTestId('task-row-note-preview');
        expect(preview).toHaveTextContent('Gate B, seat 12');
        expect(
            screen.queryByPlaceholderText('Add a note...')
        ).not.toBeInTheDocument();

        fireEvent.click(preview);
        expect(screen.getByPlaceholderText('Add a note...')).toHaveValue(
            'Gate B, seat 12'
        );
    });

    it('saves the note when a checkbox in the preview is ticked (#1765)', async () => {
        const updateTaskMock = tasksService.updateTask as jest.Mock;
        updateTaskMock.mockReset();
        updateTaskMock.mockResolvedValue(baseTask({ note: '- [x] milk' }));
        renderRow(baseTask({ note: '- [ ] milk' }));
        fireEvent.click(screen.getByText('Buy tickets'));

        fireEvent.click(screen.getByRole('checkbox'));

        await waitFor(() =>
            expect(updateTaskMock).toHaveBeenCalledWith('task-1', {
                note: '- [x] milk',
            })
        );
        expect(screen.getByTestId('task-row-note-preview')).toHaveTextContent(
            '- [x] milk'
        );
        expect(
            screen.queryByPlaceholderText('Add a note...')
        ).not.toBeInTheDocument();
    });

    it('shows no note preview for a task without a note', () => {
        renderRow(baseTask());
        fireEvent.click(screen.getByText('Buy tickets'));
        expect(
            screen.queryByTestId('task-row-note-preview')
        ).not.toBeInTheDocument();
    });

    it('hides the title-row comment/subtask badges while editing, so the growing input does not push them to the far right', () => {
        const task = baseTask({
            comments_count: 3,
            subtasks: [
                {
                    id: 2,
                    uid: 'sub-1',
                    name: 'Sub',
                    status: 'not_started',
                    completed_at: null,
                } as Task,
            ],
        });
        renderRow(task);

        expect(screen.getByTitle('{{count}} comments')).toBeInTheDocument();
        expect(screen.getByTitle('Show subtasks')).toBeInTheDocument();

        fireEvent.click(screen.getByText('Buy tickets'));

        expect(
            screen.queryByTitle('{{count}} comments')
        ).not.toBeInTheDocument();
        expect(screen.queryByTitle('Show subtasks')).not.toBeInTheDocument();
    });

    it('collapses on Escape', () => {
        renderRow(baseTask());
        fireEvent.click(screen.getByText('Buy tickets'));
        expect(screen.getByDisplayValue('Buy tickets')).toBeInTheDocument();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(
            screen.queryByDisplayValue('Buy tickets')
        ).not.toBeInTheDocument();
    });

    it('collapses on a click outside the row', () => {
        renderRow(baseTask());
        fireEvent.click(screen.getByText('Buy tickets'));
        expect(screen.getByDisplayValue('Buy tickets')).toBeInTheDocument();
        fireEvent.mouseDown(document.body);
        expect(
            screen.queryByDisplayValue('Buy tickets')
        ).not.toBeInTheDocument();
    });

    it('keeps only one row expanded at a time', () => {
        render(
            <TaskRowExpansionProvider>
                <TaskRow
                    task={baseTask({ id: 1, uid: 'a', name: 'Task A' })}
                    projects={[]}
                    onTaskUpdate={jest.fn().mockResolvedValue(undefined)}
                    onTaskDelete={jest.fn()}
                />
                <TaskRow
                    task={baseTask({ id: 2, uid: 'b', name: 'Task B' })}
                    projects={[]}
                    onTaskUpdate={jest.fn().mockResolvedValue(undefined)}
                    onTaskDelete={jest.fn()}
                />
            </TaskRowExpansionProvider>
        );
        fireEvent.click(screen.getByText('Task A'));
        expect(screen.getByDisplayValue('Task A')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Task B'));
        expect(screen.getByDisplayValue('Task B')).toBeInTheDocument();
        expect(screen.queryByDisplayValue('Task A')).not.toBeInTheDocument();
    });

    describe('virtual occurrences of a recurring task', () => {
        const occurrence = (index: number) =>
            baseTask({
                id: 7,
                uid: 'weekly-1',
                name: `Weekly review ${index}`,
                virtual_id: `7_occurrence_${index}`,
                is_virtual_occurrence: true,
                occurrence_index: index,
            });

        const renderOccurrences = () =>
            render(
                <TaskRowExpansionProvider>
                    {[0, 1, 2].map((i) => (
                        <TaskRow
                            key={i}
                            task={occurrence(i)}
                            projects={[]}
                            onTaskUpdate={jest
                                .fn()
                                .mockResolvedValue(undefined)}
                            onTaskDelete={jest.fn()}
                        />
                    ))}
                </TaskRowExpansionProvider>
            );

        it('expands only the occurrence that was clicked (#1549)', () => {
            renderOccurrences();
            fireEvent.click(screen.getByText('Weekly review 1'));

            expect(
                screen.getByDisplayValue('Weekly review 1')
            ).toBeInTheDocument();
            expect(
                screen.queryByDisplayValue('Weekly review 0')
            ).not.toBeInTheDocument();
            expect(
                screen.queryByDisplayValue('Weekly review 2')
            ).not.toBeInTheDocument();
        });

        it('keeps the clicked occurrence open when pressing inside its panel (#1548)', () => {
            renderOccurrences();
            fireEvent.click(screen.getByText('Weekly review 1'));

            fireEvent.mouseDown(screen.getByTestId('task-row-open-panel'));

            expect(
                screen.getByDisplayValue('Weekly review 1')
            ).toBeInTheDocument();
        });
    });

    describe('actions menu', () => {
        it('opens the side panel from Edit without expanding the row', () => {
            renderRow(baseTask());
            fireEvent.click(screen.getByTestId('task-actions-menu-button'));
            fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
            expect(useTaskPanel.getState().uid).toBe('task-1');
            expect(navigateMock).not.toHaveBeenCalled();
            expect(
                screen.queryByDisplayValue('Buy tickets')
            ).not.toBeInTheDocument();
        });

        it('deletes the task after confirming', () => {
            const onTaskDelete = jest.fn();
            renderRow(baseTask(), { onTaskDelete });
            fireEvent.click(screen.getByTestId('task-actions-menu-button'));
            fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
            expect(onTaskDelete).not.toHaveBeenCalled();
            fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
            expect(onTaskDelete).toHaveBeenCalledWith('task-1');
        });

        it('closes on a click outside the menu', () => {
            renderRow(baseTask());
            fireEvent.click(screen.getByTestId('task-actions-menu-button'));
            expect(screen.getByRole('menu')).toBeInTheDocument();
            fireEvent.mouseDown(document.body);
            expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        });
    });

    it('copies the task link from the title icon without opening the row', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.assign(navigator, { clipboard: { writeText } });
        renderRow(baseTask(), { disableExpand: true });

        fireEvent.click(screen.getByTestId('task-copy-link'));

        await waitFor(() =>
            expect(writeText).toHaveBeenCalledWith(
                `${window.location.origin}/task/task-1`
            )
        );
        expect(navigateMock).not.toHaveBeenCalled();
    });

    it('links habit rows to the habit page', () => {
        renderRow(baseTask({ habit_mode: true }));
        expect(screen.getByTestId('task-copy-link')).toHaveAttribute(
            'href',
            `${window.location.origin}/habit/task-1`
        );
    });

    it('opens the side panel when expansion is disabled', () => {
        renderRow(baseTask(), { disableExpand: true });
        fireEvent.click(screen.getByText('Buy tickets'));
        expect(useTaskPanel.getState().uid).toBe('task-1');
        expect(navigateMock).not.toHaveBeenCalled();
    });

    it('opens the side panel from the expanded row toolbar', () => {
        renderRow(baseTask());
        fireEvent.click(screen.getByText('Buy tickets'));
        fireEvent.click(screen.getByTestId('task-row-open-panel'));
        expect(useTaskPanel.getState().uid).toBe('task-1');
    });

    it('shows a save from the side panel without a list reload', async () => {
        renderRow(baseTask());
        act(() => {
            window.dispatchEvent(
                new CustomEvent(TASK_PANEL_SAVED_EVENT, {
                    detail: { task: baseTask({ name: 'Buy train tickets' }) },
                })
            );
        });
        expect(screen.getByText('Buy train tickets')).toBeInTheDocument();
    });

    it('hides the row when the side panel deletes its task', () => {
        renderRow(baseTask());
        act(() => {
            window.dispatchEvent(
                new CustomEvent(TASK_PANEL_DELETED_EVENT, {
                    detail: { uid: 'other' },
                })
            );
        });
        expect(screen.getByText('Buy tickets')).toBeInTheDocument();
        act(() => {
            window.dispatchEvent(
                new CustomEvent(TASK_PANEL_DELETED_EVENT, {
                    detail: { uid: 'task-1' },
                })
            );
        });
        expect(screen.queryByText('Buy tickets')).not.toBeInTheDocument();
    });

    it('routes habit tasks to the habit page', () => {
        renderRow(baseTask({ habit_mode: true }));
        fireEvent.click(screen.getByText('Buy tickets'));
        expect(navigateMock).toHaveBeenCalledWith(
            '/habit/task-1',
            expect.anything()
        );
    });

    it('saves an edited title via updateTask with a field-only payload', async () => {
        const updateTaskMock = tasksService.updateTask as jest.Mock;
        updateTaskMock.mockResolvedValue({
            ...baseTask(),
            name: 'Buy 2 tickets',
        });
        const onTaskUpdate = jest.fn().mockResolvedValue(undefined);
        render(
            <TaskRowExpansionProvider>
                <TaskRow
                    task={baseTask()}
                    projects={[]}
                    onTaskUpdate={onTaskUpdate}
                    onTaskDelete={jest.fn()}
                />
            </TaskRowExpansionProvider>
        );
        fireEvent.click(screen.getByText('Buy tickets'));
        const input = screen.getByDisplayValue('Buy tickets');
        fireEvent.change(input, { target: { value: 'Buy 2 tickets' } });
        fireEvent.blur(input);
        await waitFor(() =>
            expect(updateTaskMock).toHaveBeenCalledWith('task-1', {
                name: 'Buy 2 tickets',
            })
        );
        const payload = updateTaskMock.mock.calls[0][1];
        expect(payload).not.toHaveProperty('subtasks');
    });

    it('moves #tags typed in the title into the tags field', async () => {
        const updateTaskMock = tasksService.updateTask as jest.Mock;
        updateTaskMock.mockReset();
        updateTaskMock.mockResolvedValue({
            ...baseTask(),
            name: 'Buy tickets',
        });
        (inboxService.analyzeInboxText as jest.Mock).mockResolvedValueOnce({
            cleaned_content: 'Buy tickets',
            parsed_tags: ['errand'],
            parsed_projects: [],
            parsed_area: null,
            parsed_due_date: null,
        });
        renderRow(baseTask(), { onTaskUpdate: jest.fn() });
        fireEvent.click(screen.getByText('Buy tickets'));
        const input = screen.getByDisplayValue('Buy tickets');
        fireEvent.change(input, { target: { value: 'Buy tickets #errand' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await waitFor(() =>
            expect(updateTaskMock).toHaveBeenCalledWith('task-1', {
                name: 'Buy tickets',
                tags: [{ name: 'errand' }],
            })
        );
    });

    describe('status picked from the status menu (#1805)', () => {
        const updateTaskMock = tasksService.updateTask as jest.Mock;
        beforeEach(() => updateTaskMock.mockReset());

        it('leaves saving to the page by default', () => {
            const onTaskUpdate = jest.fn().mockResolvedValue(undefined);
            renderRow(baseTask(), { onTaskUpdate });
            fireEvent.click(screen.getByLabelText('pick in_progress'));
            expect(updateTaskMock).not.toHaveBeenCalled();
            expect(onTaskUpdate).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'in_progress' })
            );
        });

        it('saves the status itself when the page asks it to', async () => {
            updateTaskMock.mockResolvedValue({
                ...baseTask(),
                status: 'in_progress',
            });
            const onTaskUpdate = jest.fn().mockResolvedValue(undefined);
            renderRow(baseTask(), { onTaskUpdate, saveStatusChanges: true });
            fireEvent.click(screen.getByLabelText('pick in_progress'));
            await waitFor(() =>
                expect(onTaskUpdate).toHaveBeenCalledWith(
                    expect.objectContaining({ status: 'in_progress' })
                )
            );
            expect(updateTaskMock).toHaveBeenCalledWith('task-1', {
                status: 'in_progress',
            });
        });

        it('hands a Done pick to the completion handler', async () => {
            updateTaskMock.mockResolvedValue({
                ...baseTask(),
                status: 'done',
            });
            const onTaskUpdate = jest.fn().mockResolvedValue(undefined);
            const onTaskCompletionToggle = jest.fn();
            renderRow(baseTask(), {
                onTaskUpdate,
                onTaskCompletionToggle,
                saveStatusChanges: true,
            });
            fireEvent.click(screen.getByLabelText('pick done'));
            await waitFor(() =>
                expect(onTaskCompletionToggle).toHaveBeenCalledWith(
                    expect.objectContaining({ status: 'done' })
                )
            );
            expect(onTaskUpdate).not.toHaveBeenCalled();
        });
    });

    it('does not ask about open blockers after the blocking subtasks are completed (#2083)', async () => {
        const subtask = baseTask({
            id: 2,
            uid: 'sub-1',
            name: 'Book hotel',
            status: 'not_started',
        });
        const parent = baseTask({
            is_blocked: true,
            blocked_by_count: 1,
            subtasks: [subtask],
        });
        const updateTaskMock = tasksService.updateTask as jest.Mock;
        updateTaskMock.mockReset();
        updateTaskMock.mockResolvedValue({ ...subtask, status: 'done' });
        const toggleMock = tasksService.toggleTaskCompletion as jest.Mock;
        toggleMock.mockReset();
        toggleMock.mockResolvedValue({
            ...parent,
            status: 'done',
            is_blocked: false,
            blocked_by_count: 0,
        });
        const fetchMock = tasksService.fetchTaskByUid as jest.Mock;
        fetchMock.mockReset();
        fetchMock.mockResolvedValue({
            ...parent,
            is_blocked: false,
            blocked_by_count: 0,
        });

        renderRow(parent);
        expect(screen.getByTestId('task-blocked-badge')).toBeInTheDocument();

        fireEvent.click(screen.getByTitle('Show subtasks'));
        const donePicks = await screen.findAllByLabelText('pick done');
        fireEvent.click(donePicks[donePicks.length - 1]);

        await waitFor(() =>
            expect(updateTaskMock).toHaveBeenCalledWith('sub-1', {
                status: 'done',
            })
        );
        // The list row must drop the stale blocker count before the parent
        // is completed, otherwise the confirmation still fires.
        await waitFor(() =>
            expect(screen.queryByTestId('task-blocked-badge')).toBeNull()
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'complete Buy tickets' })
        );

        await waitFor(() =>
            expect(toggleMock).toHaveBeenCalledWith(
                'task-1',
                expect.objectContaining({ uid: 'task-1' })
            )
        );
        expect(screen.queryByText('Task is blocked')).not.toBeInTheDocument();
        expect(
            screen.queryByText(/Complete it anyway/)
        ).not.toBeInTheDocument();
    });

    it('still asks before completing a task the server says is blocked', async () => {
        const parent = baseTask({
            is_blocked: true,
            blocked_by_count: 1,
        });
        const fetchMock = tasksService.fetchTaskByUid as jest.Mock;
        fetchMock.mockReset();
        fetchMock.mockResolvedValue(parent);
        const toggleMock = tasksService.toggleTaskCompletion as jest.Mock;
        toggleMock.mockReset();

        renderRow(parent);
        fireEvent.click(
            screen.getByRole('button', { name: 'complete Buy tickets' })
        );

        expect(await screen.findByText('Task is blocked')).toBeInTheDocument();
        expect(screen.getByText(/Complete it anyway/)).toBeInTheDocument();
        expect(toggleMock).not.toHaveBeenCalled();
    });

    describe('status picked on a subtask row (#1914)', () => {
        const updateTaskMock = tasksService.updateTask as jest.Mock;
        beforeEach(() => updateTaskMock.mockReset());

        it('saves the subtask status even though the page does not', async () => {
            const subtask = baseTask({
                id: 2,
                uid: 'sub-1',
                name: 'Book hotel',
            });
            updateTaskMock.mockResolvedValue({
                ...subtask,
                status: 'in_progress',
            });
            renderRow(baseTask({ subtasks: [subtask] }));
            fireEvent.click(screen.getByTitle('Show subtasks'));
            const picks = await screen.findAllByLabelText('pick in_progress');
            fireEvent.click(picks[picks.length - 1]);
            await waitFor(() =>
                expect(updateTaskMock).toHaveBeenCalledWith('sub-1', {
                    status: 'in_progress',
                })
            );
        });
    });
});
