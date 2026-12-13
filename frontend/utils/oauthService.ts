import { getApiPath } from '../config/paths';
import { getCsrfToken } from './csrfService';

// tududi's own OAuth server lets MCP clients (claude.ai connectors, ChatGPT,
// the Claude apps) connect without an API key. The client sends the browser
// to /oauth/consent?request=..., where the user allows or declines; Connected
// apps in the MCP tab lists and removes what was allowed.

export interface OAuthConsentRequest {
    client_name: string | null;
    client_uri: string | null;
    redirect_host: string | null;
    scopes: string[];
    expires_at: string;
}

export interface OAuthConnection {
    uid: string;
    client_name: string | null;
    client_uri: string | null;
    redirect_host: string | null;
    created_at: string;
    last_used_at: string | null;
}

export interface OAuthConnections {
    enabled: boolean;
    server_url: string | null;
    connections: OAuthConnection[];
}

export class OAuthRequestError extends Error {
    status: number;

    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

const send = async <T>(
    path: string,
    method: string,
    fallback: string
): Promise<T> => {
    const response = await fetch(getApiPath(path), {
        method,
        credentials: 'include',
        headers:
            method !== 'GET' ? { 'x-csrf-token': await getCsrfToken() } : {},
    });
    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new OAuthRequestError(data.error || fallback, response.status);
    }
    if (response.status === 204) return undefined as T;
    return response.json();
};

const requestPath = (requestId: string) =>
    `oauth/requests/${encodeURIComponent(requestId)}`;

export const getConsentRequest = (requestId: string) =>
    send<OAuthConsentRequest>(
        requestPath(requestId),
        'GET',
        'Could not load this request'
    );

export const approveConsentRequest = (requestId: string) =>
    send<{ redirect_url: string }>(
        `${requestPath(requestId)}/approve`,
        'POST',
        'Could not allow access'
    );

export const denyConsentRequest = (requestId: string) =>
    send<{ redirect_url: string }>(
        `${requestPath(requestId)}/deny`,
        'POST',
        'Could not decline access'
    );

export const listOAuthConnections = () =>
    send<OAuthConnections>(
        'oauth/connections',
        'GET',
        'Could not load connected apps'
    );

export const revokeOAuthConnection = (uid: string) =>
    send<void>(
        `oauth/connections/${encodeURIComponent(uid)}`,
        'DELETE',
        'Could not disconnect the app'
    );

// Hands the browser back to the app that asked, with its code or error.
export const followRedirect = (url: string) => {
    window.location.assign(url);
};

// A consent link opened while signed out goes through /login first; this
// remembers where to come back to. sessionStorage, so it stays in the tab
// that started the connection and is gone when the tab closes.
const RESUME_KEY = 'tududi:oauth-consent-resume';

export const rememberConsentPage = (path: string) => {
    try {
        sessionStorage.setItem(RESUME_KEY, path);
    } catch {
        // Storage off (private mode): the user starts again from the app.
    }
};

export const pendingConsentPage = (): string | null => {
    try {
        const path = sessionStorage.getItem(RESUME_KEY);
        return path && path.startsWith('/oauth/consent?') ? path : null;
    } catch {
        return null;
    }
};

export const clearConsentPage = () => {
    try {
        sessionStorage.removeItem(RESUME_KEY);
    } catch {
        // Nothing stored.
    }
};
