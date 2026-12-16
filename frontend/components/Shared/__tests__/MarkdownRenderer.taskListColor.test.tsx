import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import MarkdownRenderer from '../MarkdownRenderer';

// The mock renders each line as a list item through the renderer's ul/ol/li
// overrides. Like react-markdown with remark-gfm, it gives a list with a task
// item the class "contains-task-list" and each task item the class
// "task-list-item"; plain lists and items get no className. A content
// starting with "1." renders an ordered list.
jest.mock('react-markdown', () => {
    return function ReactMarkdown({ children, components }: any) {
        const lines = (children as string).split('\n');
        const items = lines.map((line) => {
            const task = line.match(/^(?:-|\d+\.)\s+\[[ xX]\]\s+(.*)$/);
            return task
                ? { text: task[1], className: 'task-list-item' }
                : { text: line.replace(/^(?:-|\d+\.)\s+/, '') };
        });
        const isTaskList = items.some((item) => item.className);
        const List = (children as string).startsWith('1.')
            ? components.ol
            : components.ul;
        const Li = components.li;
        return (
            <div className="markdown-content">
                <List
                    {...(isTaskList ? { className: 'contains-task-list' } : {})}
                >
                    {items.map((item, idx) => (
                        <Li key={idx} className={item.className}>
                            {item.text}
                        </Li>
                    ))}
                </List>
            </div>
        );
    };
});

jest.mock('remark-gfm', () => ({}));
jest.mock('rehype-highlight', () => ({}));
jest.mock('highlight.js', () => ({
    configure: jest.fn(),
    highlightElement: jest.fn(),
}));

describe('MarkdownRenderer - task list colors', () => {
    it('keeps the text colors on a list made only of task items', () => {
        render(<MarkdownRenderer content={'- [ ] First\n- [ ] Second'} />);

        const list = screen.getByRole('list');
        expect(list).toHaveClass(
            'list-disc',
            'text-gray-700',
            'dark:text-gray-300',
            'contains-task-list'
        );
        for (const item of screen.getAllByRole('listitem')) {
            expect(item).toHaveClass(
                'text-gray-700',
                'dark:text-gray-300',
                'task-list-item'
            );
        }
    });

    it('keeps the text colors on an ordered task list', () => {
        render(<MarkdownRenderer content={'1. [ ] First\n2. [x] Second'} />);

        expect(screen.getByRole('list')).toHaveClass(
            'list-decimal',
            'dark:text-gray-300',
            'contains-task-list'
        );
    });

    it('styles plain lists as before', () => {
        render(<MarkdownRenderer content={'- First\n- Second'} />);

        expect(screen.getByRole('list')).toHaveClass('dark:text-gray-300');
        for (const item of screen.getAllByRole('listitem')) {
            expect(item).toHaveClass('dark:text-gray-300');
        }
    });

    it('keeps the task list classes when a note color is set', () => {
        render(
            <MarkdownRenderer
                content={'- [ ] First\n- [ ] Second'}
                noteColor="#fde68a"
            />
        );

        const list = screen.getByRole('list');
        expect(list).toHaveClass('contains-task-list');
        expect(list).not.toHaveClass('dark:text-gray-300');
        expect(screen.getAllByRole('listitem')[0]).toHaveClass(
            'task-list-item'
        );
    });
});
