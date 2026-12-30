import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import AttachmentCard from '../AttachmentCard';
import { FileAttachment } from '../../../entities/Attachment';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, fallback?: string) => fallback ?? key,
    }),
}));

const attachment: FileAttachment = {
    uid: 'a1',
    original_filename: 'photo.png',
    stored_filename: 'photo-1.png',
    file_size: 1024,
    mime_type: 'image/png',
    file_url: '/uploads/photo-1.png',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
};

// The task side panel wraps its body in a <form>, so the card's buttons must
// not submit it (that saved and closed the panel instead of deleting).
describe('AttachmentCard inside a form', () => {
    it.each([
        ['common.preview', 'onPreview'],
        ['common.download', 'onDownload'],
        ['common.delete', 'onDelete'],
    ] as const)(
        'runs its %s action without submitting the form',
        (title, handler) => {
            const handlers = {
                onPreview: jest.fn(),
                onDownload: jest.fn(),
                onDelete: jest.fn(),
            };
            const onSubmit = jest.fn((e: React.FormEvent) =>
                e.preventDefault()
            );
            render(
                <form onSubmit={onSubmit}>
                    <AttachmentCard
                        attachment={attachment}
                        isPreviewOpen={false}
                        {...handlers}
                    />
                </form>
            );

            fireEvent.click(screen.getByTitle(title));

            expect(handlers[handler]).toHaveBeenCalledWith(attachment);
            expect(onSubmit).not.toHaveBeenCalled();
        }
    );
});
