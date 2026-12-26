import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import TodayFirstThings from '../TodayFirstThings';
import { analyzeInboxText } from '../../../utils/inboxService';
import { createTask } from '../../../utils/tasksService';
import { createProject } from '../../../utils/projectsService';
import {
    carryOverTasks,
    startDailyPlan,
} from '../../../utils/dailyPlanService';

jest.mock('react-i18next', () => {
    const t = (_key: string, fallback: string) => fallback;
    return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

jest.mock('../../../utils/inboxService', () => ({
    ...jest.requireActual('../../../utils/inboxService'),
    analyzeInboxText: jest.fn(),
}));

let mockProjects: { uid: string; name: string }[] = [];
jest.mock('../../../store/useStore', () => ({
    useStore: {
        getState: () => ({
            areasStore: { areas: [] },
            projectsStore: { projects: mockProjects },
        }),
    },
}));

jest.mock('../../../utils/tasksService', () => ({
    createTask: jest.fn(),
}));

jest.mock('../../../utils/projectsService', () => ({
    createProject: jest.fn(),
}));

jest.mock('../../../utils/dailyPlanService', () => ({
    carryOverTasks: jest.fn(),
    startDailyPlan: jest.fn(),
}));

const TODAY = '2026-12-26';

const analysis = (text: string, extra: Record<string, unknown> = {}) => ({
    parsed_tags: [],
    parsed_projects: [],
    cleaned_content: text,
    parsed_due_date: null,
    parsed_due_time: null,
    parsed_reminder_at: null,
    parsed_date_text: null,
    parsed_recurrence: null,
    parsed_person: null,
    parsed_assignee: null,
    parsed_area: null,
    suggested_type: 'task',
    suggested_reason: null,
    ...extra,
});

const type = (text: string) => {
    const input = screen.getByTestId('first-things-input');
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: 'Enter' });
};

describe('TodayFirstThings', () => {
    let nextUid: number;

    beforeEach(() => {
        jest.clearAllMocks();
        nextUid = 1;
        mockProjects = [];
        (analyzeInboxText as jest.Mock).mockImplementation(
            async (text: string) => {
                if (text === 'Call the dentist tomorrow') {
                    return analysis('Call the dentist', {
                        parsed_due_date: '2026-12-27',
                    });
                }
                if (text === 'Draft the budget +Work #money') {
                    return analysis('Draft the budget', {
                        parsed_projects: ['Work'],
                        parsed_tags: ['money'],
                    });
                }
                return analysis(text);
            }
        );
        (createTask as jest.Mock).mockImplementation(async (task) => ({
            ...task,
            uid: `t${nextUid++}`,
        }));
        (createProject as jest.Mock).mockResolvedValue({ uid: 'p1' });
        (carryOverTasks as jest.Mock).mockResolvedValue({});
        (startDailyPlan as jest.Mock).mockResolvedValue({});
    });

    it('turns each line into a task and starts today with them', async () => {
        const onDone = jest.fn();
        render(<TodayFirstThings date={TODAY} onDone={onDone} />);

        type('Buy milk');
        type('Draft the budget +Work #money');
        await screen.findByText('Draft the budget');
        fireEvent.click(screen.getByTestId('first-things-submit'));

        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(createTask).toHaveBeenCalledTimes(2);
        expect(createTask).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'Draft the budget',
                project_uid: 'p1',
                tags: [{ name: 'money' }],
            })
        );
        expect(carryOverTasks).toHaveBeenCalledWith(TODAY, ['t1', 't2']);
        expect(startDailyPlan).toHaveBeenCalledWith(TODAY);
    });

    it('makes a task for a line dated another day but keeps it off today', async () => {
        const onDone = jest.fn();
        render(<TodayFirstThings date={TODAY} onDone={onDone} />);

        type('Buy milk');
        type('Call the dentist tomorrow');
        await screen.findByText('Call the dentist');
        fireEvent.click(screen.getByTestId('first-things-submit'));

        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(createTask).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'Call the dentist',
                due_date: '2026-12-27',
            })
        );
        expect(carryOverTasks).toHaveBeenCalledWith(TODAY, ['t1']);
    });

    it('does not start the day when every line is for another day', async () => {
        const onDone = jest.fn();
        render(<TodayFirstThings date={TODAY} onDone={onDone} />);

        type('Call the dentist tomorrow');
        fireEvent.click(screen.getByTestId('first-things-submit'));

        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(createTask).toHaveBeenCalledTimes(1);
        expect(carryOverTasks).not.toHaveBeenCalled();
        expect(startDailyPlan).not.toHaveBeenCalled();
    });

    it('counts what is still typed in the box as a line', async () => {
        const onDone = jest.fn();
        render(<TodayFirstThings date={TODAY} onDone={onDone} />);

        fireEvent.change(screen.getByTestId('first-things-input'), {
            target: { value: 'Water the plants' },
        });
        fireEvent.click(screen.getByTestId('first-things-submit'));

        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(createTask).toHaveBeenCalledWith(
            expect.objectContaining({ name: 'Water the plants' })
        );
    });

    it('uses a project that already exists instead of making another', async () => {
        mockProjects = [{ uid: 'existing', name: 'work' }];
        const onDone = jest.fn();
        render(<TodayFirstThings date={TODAY} onDone={onDone} />);

        type('Draft the budget +Work #money');
        fireEvent.click(screen.getByTestId('first-things-submit'));

        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(createProject).not.toHaveBeenCalled();
        expect(createTask).toHaveBeenCalledWith(
            expect.objectContaining({ project_uid: 'existing' })
        );
    });

    it('adds each line of a pasted list', async () => {
        render(<TodayFirstThings date={TODAY} onDone={jest.fn()} />);

        fireEvent.paste(screen.getByTestId('first-things-input'), {
            clipboardData: { getData: () => 'One\nTwo\n\nThree' },
        });

        expect(await screen.findByText('One')).toBeInTheDocument();
        expect(screen.getByText('Two')).toBeInTheDocument();
        expect(screen.getByText('Three')).toBeInTheDocument();
    });

    it('never makes the same task twice when trying again after an error', async () => {
        (carryOverTasks as jest.Mock)
            .mockRejectedValueOnce(new Error('Network down'))
            .mockResolvedValueOnce({});
        const onDone = jest.fn();
        render(<TodayFirstThings date={TODAY} onDone={onDone} />);

        type('Buy milk');
        type('Pay rent');
        fireEvent.click(screen.getByTestId('first-things-submit'));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Network down'
        );
        expect(createTask).toHaveBeenCalledTimes(2);

        fireEvent.click(screen.getByTestId('first-things-submit'));

        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(createTask).toHaveBeenCalledTimes(2);
        expect(carryOverTasks).toHaveBeenLastCalledWith(TODAY, ['t1', 't2']);
    });

    it('cannot be sent empty', () => {
        render(<TodayFirstThings date={TODAY} onDone={jest.fn()} />);

        expect(screen.getByTestId('first-things-submit')).toBeDisabled();
    });
});
