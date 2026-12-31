import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useSortable } from '@dnd-kit/sortable';
import SortableItem from '../SortableItem';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (_key: string, fallback?: string) => fallback ?? _key,
    }),
}));

const mockListeners = {
    onMouseDown: jest.fn(),
    onTouchStart: jest.fn(),
    onKeyDown: jest.fn(),
};

jest.mock('@dnd-kit/sortable', () => ({
    useSortable: jest.fn(),
}));

const renderItem = (children: React.ReactNode) =>
    render(
        <SortableItem
            id="task-1"
            label="Buy milk"
            roleDescription="sortable task"
            testIdPrefix="sortable-task"
        >
            {children}
        </SortableItem>
    );

describe('SortableItem drag listeners', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(useSortable).mockReturnValue({
            attributes: { role: 'button', tabIndex: 0 },
            listeners: mockListeners,
            setNodeRef: jest.fn(),
            transform: null,
            transition: undefined,
            isDragging: false,
        } as any);
    });

    it('starts a drag from the card chrome so rows can still be reordered', () => {
        renderItem(<span>Buy milk</span>);

        fireEvent.mouseDown(screen.getByTestId('sortable-task-task-1'));

        expect(mockListeners.onMouseDown).toHaveBeenCalledTimes(1);
    });

    it('does not start a drag when mousedown is on an input', () => {
        renderItem(<input aria-label="Task name" defaultValue="Buy milk" />);

        fireEvent.mouseDown(screen.getByLabelText('Task name'));

        expect(mockListeners.onMouseDown).not.toHaveBeenCalled();
    });

    it('does not start a drag when mousedown is on a textarea', () => {
        renderItem(
            <textarea aria-label="Task note" defaultValue="Some details" />
        );

        fireEvent.mouseDown(screen.getByLabelText('Task note'));

        expect(mockListeners.onTouchStart).not.toHaveBeenCalled();
        expect(mockListeners.onMouseDown).not.toHaveBeenCalled();
    });

    it('does not start a drag when mousedown is on a contenteditable field', () => {
        renderItem(
            <div
                contentEditable
                suppressContentEditableWarning
                data-testid="task-note"
            >
                Some details
            </div>
        );

        fireEvent.mouseDown(screen.getByTestId('task-note'));

        expect(mockListeners.onMouseDown).not.toHaveBeenCalled();
    });

    it('does not start a drag when mousedown is on selectable task text', () => {
        renderItem(<span>Buy milk</span>);

        fireEvent.mouseDown(screen.getByText('Buy milk'));

        expect(mockListeners.onMouseDown).not.toHaveBeenCalled();
    });

    it('does not start a drag from a [data-no-dnd] region', () => {
        renderItem(<div data-no-dnd>A longer task description</div>);

        fireEvent.mouseDown(screen.getByText('A longer task description'));

        expect(mockListeners.onMouseDown).not.toHaveBeenCalled();
    });

    it('does not start a drag from a button or menu control', () => {
        renderItem(
            <button type="button" aria-label="More actions">
                Menu
            </button>
        );

        fireEvent.mouseDown(
            screen.getByRole('button', { name: 'More actions' })
        );

        expect(mockListeners.onMouseDown).not.toHaveBeenCalled();
    });

    it('does not start a touch drag from an input', () => {
        renderItem(<input aria-label="Task name" defaultValue="Buy milk" />);

        fireEvent.touchStart(screen.getByLabelText('Task name'));

        expect(mockListeners.onTouchStart).not.toHaveBeenCalled();
    });

    it('does not start a keyboard drag from an input', () => {
        renderItem(<input aria-label="Task name" defaultValue="Buy milk" />);

        fireEvent.keyDown(screen.getByLabelText('Task name'), {
            key: ' ',
            code: 'Space',
        });

        expect(mockListeners.onKeyDown).not.toHaveBeenCalled();
    });

    it('starts a keyboard drag from the item itself', () => {
        renderItem(<span>Buy milk</span>);

        fireEvent.keyDown(screen.getByTestId('sortable-task-task-1'), {
            key: ' ',
            code: 'Space',
        });

        expect(mockListeners.onKeyDown).toHaveBeenCalledTimes(1);
    });
});
