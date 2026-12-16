import React, { useEffect, useState } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldCheckIcon } from '@heroicons/react/24/outline';
import { getAssetPath } from '../../config/paths';
import {
    OAuthConsentRequest,
    approveConsentRequest,
    clearConsentPage,
    denyConsentRequest,
    followRedirect,
    getConsentRequest,
    rememberConsentPage,
} from '../../utils/oauthService';

interface OAuthConsentProps {
    isSignedIn: boolean;
    isDarkMode: boolean;
}

// The page an MCP client (claude.ai, ChatGPT, Cursor) sends the browser to
// from /oauth/authorize. It asks the signed-in user whether the app may use
// their tududi; the answer sends the browser back to the app.
const OAuthConsent: React.FC<OAuthConsentProps> = ({
    isSignedIn,
    isDarkMode,
}) => {
    const { t } = useTranslation();
    const location = useLocation();
    const [searchParams] = useSearchParams();
    const requestId = searchParams.get('request') || '';
    const [request, setRequest] = useState<OAuthConsentRequest | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!isSignedIn) return;
        clearConsentPage();
        if (!requestId) {
            setError(
                t(
                    'oauthConsent.expired',
                    'This link has expired or was already used. Start again from the app you are connecting.'
                )
            );
            return;
        }
        getConsentRequest(requestId)
            .then(setRequest)
            .catch((err: Error) => setError(err.message));
    }, [isSignedIn, requestId, t]);

    if (!isSignedIn) {
        rememberConsentPage(`${location.pathname}${location.search}`);
        return <Navigate to="/login" replace />;
    }

    const answer = async (allow: boolean) => {
        setBusy(true);
        setError(null);
        try {
            const { redirect_url } = allow
                ? await approveConsentRequest(requestId)
                : await denyConsentRequest(requestId);
            followRedirect(redirect_url);
        } catch (err) {
            setError((err as Error).message);
            setBusy(false);
        }
    };

    const appName =
        request?.client_name ||
        request?.redirect_host ||
        t('oauthConsent.unknownApp', 'An app');

    return (
        <div className="bg-gray-100 dark:bg-gray-900 min-h-screen px-4 flex flex-col items-center justify-center">
            <img
                src={getAssetPath(
                    isDarkMode ? 'wide-logo-light.png' : 'wide-logo-dark.png'
                )}
                alt="tududi"
                className="h-9 w-auto mb-8"
            />
            <div className="w-full max-w-md bg-white dark:bg-gray-800 rounded-xl shadow-sm p-8">
                {error ? (
                    <p
                        role="alert"
                        className="text-center text-gray-700 dark:text-gray-200"
                    >
                        {error}
                    </p>
                ) : !request ? (
                    <p className="text-center text-gray-500 dark:text-gray-400">
                        {t('common.loading', 'Loading...')}
                    </p>
                ) : (
                    <>
                        <div className="flex justify-center mb-4">
                            <ShieldCheckIcon className="h-10 w-10 text-blue-500" />
                        </div>
                        <h1 className="text-center text-xl font-semibold text-gray-900 dark:text-white mb-2">
                            {t(
                                'oauthConsent.title',
                                '{{app}} wants to use your tududi',
                                { app: appName }
                            )}
                        </h1>
                        {request.redirect_host && (
                            <p className="text-center text-sm text-gray-500 dark:text-gray-400 mb-6">
                                {t(
                                    'oauthConsent.returnsTo',
                                    'You will be sent back to {{host}}',
                                    { host: request.redirect_host }
                                )}
                            </p>
                        )}
                        <div className="bg-gray-50 dark:bg-gray-900/40 rounded-lg p-4 mb-6 text-sm text-gray-700 dark:text-gray-300 space-y-2">
                            <p>
                                {t(
                                    'oauthConsent.access',
                                    'It will be able to read and change your tasks, projects, notes, areas, habits and inbox through MCP, as you.'
                                )}
                            </p>
                            <p className="text-gray-500 dark:text-gray-400">
                                {t(
                                    'oauthConsent.revoke',
                                    'You can disconnect it at any time under Profile, MCP.'
                                )}
                            </p>
                        </div>
                        <div className="flex gap-3">
                            <button
                                type="button"
                                onClick={() => answer(false)}
                                disabled={busy}
                                className="flex-1 px-4 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-60"
                            >
                                {t('oauthConsent.deny', 'Cancel')}
                            </button>
                            <button
                                type="button"
                                onClick={() => answer(true)}
                                disabled={busy}
                                className="flex-1 px-4 py-2 rounded-lg bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-60"
                            >
                                {t('oauthConsent.allow', 'Allow')}
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

export default OAuthConsent;
