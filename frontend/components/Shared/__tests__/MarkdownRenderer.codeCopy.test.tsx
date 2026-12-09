import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MarkdownRenderer from '../MarkdownRenderer';

// Renders a fenced code block through the component's own pre override.
jest.mock('react-markdown', () => {
    return function ReactMarkdown({ components }: any) {
        const Pre = components?.pre || 'pre';
        return (
            <div className="markdown-content">
                <Pre>
                    <code>echo hello</code>
                </Pre>
            </div>
        );
    };
});
jest.mock('remark-gfm', () => ({}));
jest.mock('rehype-highlight', () => ({}));

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (_key: string, fallback: string) => fallback,
    }),
}));

jest.mock('../../../store/useStore', () => {
    const state = { notesStore: { notes: [] } };
    return {
        useStore: (selector: (s: typeof state) => unknown) => selector(state),
    };
});

describe('MarkdownRenderer code block copy', () => {
    it('copies without submitting the form around it (#2149)', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.assign(navigator, { clipboard: { writeText } });
        const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault());

        render(
            <MemoryRouter>
                <form onSubmit={onSubmit}>
                    <MarkdownRenderer content={'```bash\necho hello\n```'} />
                </form>
            </MemoryRouter>
        );

        fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));

        await waitFor(() =>
            expect(writeText).toHaveBeenCalledWith('echo hello')
        );
        expect(onSubmit).not.toHaveBeenCalled();
    });
});
