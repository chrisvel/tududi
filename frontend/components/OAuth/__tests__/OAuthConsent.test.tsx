import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import OAuthConsent from '../OAuthConsent';
import * as oauthService from '../../../utils/oauthService';

jest.mock('react-i18next', () => {
    const t = (key: string, fallback?: any, options?: any) => {
        const text = typeof fallback === 'string' ? fallback : key;
        return text.replace(/\{\{(\w+)\}\}/g, (_, name) =>
            String(options?.[name] ?? '')
        );
    };
    const value = { t };
    return { useTranslation: () => value };
});

jest.mock('../../../utils/oauthService', () => ({
    getConsentRequest: jest.fn(),
    approveConsentRequest: jest.fn(),
    denyConsentRequest: jest.fn(),
    rememberConsentPage: jest.fn(),
    clearConsentPage: jest.fn(),
    followRedirect: jest.fn(),
}));

const mocked = oauthService as jest.Mocked<typeof oauthService>;

const renderPage = (isSignedIn: boolean) =>
    render(
        <MemoryRouter initialEntries={['/oauth/consent?request=abc']}>
            <Routes>
                <Route
                    path="/oauth/consent"
                    element={
                        <OAuthConsent
                            isSignedIn={isSignedIn}
                            isDarkMode={false}
                        />
                    }
                />
                <Route path="/login" element={<div>Login page</div>} />
            </Routes>
        </MemoryRouter>
    );

describe('OAuthConsent', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mocked.getConsentRequest.mockResolvedValue({
            client_name: 'Claude',
            client_uri: null,
            redirect_host: 'claude.ai',
            scopes: ['mcp'],
            expires_at: new Date().toISOString(),
        });
    });

    it('sends a signed-out visitor to sign in and remembers the page', () => {
        renderPage(false);

        expect(screen.getByText('Login page')).toBeInTheDocument();
        expect(mocked.rememberConsentPage).toHaveBeenCalledWith(
            '/oauth/consent?request=abc'
        );
        expect(mocked.getConsentRequest).not.toHaveBeenCalled();
    });

    it('names the app and where it returns to', async () => {
        renderPage(true);

        expect(
            await screen.findByText('Claude wants to use your tududi')
        ).toBeInTheDocument();
        expect(
            screen.getByText('You will be sent back to claude.ai')
        ).toBeInTheDocument();
        expect(mocked.clearConsentPage).toHaveBeenCalled();
    });

    it('allows access and follows the redirect', async () => {
        mocked.approveConsentRequest.mockResolvedValue({
            redirect_url: 'https://claude.ai/cb?code=x',
        });
        renderPage(true);

        fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));

        await waitFor(() =>
            expect(mocked.followRedirect).toHaveBeenCalledWith(
                'https://claude.ai/cb?code=x'
            )
        );
        expect(mocked.approveConsentRequest).toHaveBeenCalledWith('abc');
    });

    it('declines and follows the redirect', async () => {
        mocked.denyConsentRequest.mockResolvedValue({
            redirect_url: 'https://claude.ai/cb?error=access_denied',
        });
        renderPage(true);

        fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

        await waitFor(() =>
            expect(mocked.followRedirect).toHaveBeenCalledWith(
                'https://claude.ai/cb?error=access_denied'
            )
        );
    });

    it('shows why when the link is no longer valid', async () => {
        mocked.getConsentRequest.mockRejectedValue(
            new Error('This link has expired or was already used.')
        );
        renderPage(true);

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'This link has expired or was already used.'
        );
    });
});
