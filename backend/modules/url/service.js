'use strict';

const { URL } = require('url');
const { parseHTML, preview } = require('linkpeek');
const { createPinnedFetch } = require('linkpeek/node');
const { logError } = require('../../services/logService');
const {
    assertSafeUrl,
    publicOnlyLookup,
    UnsafeUrlError,
} = require('./ssrfGuard');

const MAX_REDIRECTS = 5;
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36';

const getFetchImplementation = () =>
    typeof fetch === 'function' ? fetch : null;

const fetchWithTimeout = async (url, options = {}, timeoutMs = 7000) => {
    const fetchFn = getFetchImplementation();
    if (!fetchFn) {
        throw new Error('Fetch API is not available in this environment');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetchFn(url, {
            ...options,
            signal: controller.signal,
        });
        return response;
    } finally {
        clearTimeout(timeout);
    }
};

// Maps linkpeek's result onto the preview card: title, image, description.
// linkpeek parses the page with a real HTML parser, so entities are decoded
// once, attribute order and quoting don't matter, and the charset comes from
// the Content-Type header or <meta charset>.
function toPreviewMetadata({ title, image, description }) {
    if (title && title.length > 100) {
        title = title.substring(0, 100) + '...';
    }
    if (description && description.length > 150) {
        description = description.substring(0, 150) + '...';
    }
    return { title, image, description };
}

// Helper function to resolve relative URLs to absolute URLs
function resolveUrl(baseUrl, relativeUrl) {
    try {
        return new URL(relativeUrl, baseUrl).href;
    } catch {
        return relativeUrl;
    }
}

// Helper function to handle YouTube URLs specially
function handleYouTubeUrl(url) {
    const youtubeRegex =
        /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
    const match = url.match(youtubeRegex);

    if (match) {
        const videoId = match[1];

        // For now, return basic YouTube info - this is fast and reliable
        return {
            title: 'YouTube Video',
            image: `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
            description: 'YouTube video',
        };
    }

    return null;
}

const finalizeMetadata = (metadata, sourceUrl) => {
    if (!metadata) {
        return null;
    }

    const enriched = { ...metadata };

    if (
        enriched.image &&
        !enriched.image.startsWith('http') &&
        !enriched.image.startsWith('//')
    ) {
        enriched.image = resolveUrl(sourceUrl, enriched.image);
    }

    if (!enriched.title) {
        try {
            enriched.title = new URL(sourceUrl).hostname;
        } catch {
            enriched.title = sourceUrl;
        }
    }

    return enriched;
};

// Pages are fetched with linkpeek/node's pinned fetch: each hop resolves the
// host once through publicOnlyLookup, which refuses a private address, and
// the socket connects to that exact address. That closes the gap between
// assertSafeUrl's DNS check and the request (DNS rebinding).
const pinnedFetch = createPinnedFetch({
    lookup: (hostname) =>
        new Promise((resolve, reject) => {
            publicOnlyLookup(hostname, { all: true }, (error, addresses) =>
                error ? reject(error) : resolve(addresses)
            );
        }),
});

async function fetchMetadataViaHttp(normalizedUrl) {
    let contentType = '';
    // assertSafeUrl still vets every hop, redirects included.
    const guardedFetch = async (url, init) => {
        await assertSafeUrl(url);
        const response = await pinnedFetch(url, init);
        contentType = response.headers.get('content-type') || '';
        return response;
    };

    try {
        const result = await preview(normalizedUrl, {
            fetch: guardedFetch,
            timeout: 6000,
            maxBytes: 40000,
            maxRedirects: MAX_REDIRECTS,
            userAgent: USER_AGENT,
            headers: {
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
        });

        if (
            result.statusCode >= 400 ||
            (contentType && !contentType.includes('text/html'))
        ) {
            return null;
        }

        return finalizeMetadata(toPreviewMetadata(result), result.url);
    } catch (error) {
        if (
            error.code === 'PRIVATE_NETWORK_BLOCKED' ||
            error.cause instanceof UnsafeUrlError
        ) {
            logError('Blocked unsafe URL for metadata fetch:', error);
        }
        return null;
    }
}

async function fetchMetadataViaProxy(normalizedUrl) {
    const fetchFn = getFetchImplementation();
    if (!fetchFn) {
        return null;
    }

    const proxiedUrl = `https://r.jina.ai/${normalizedUrl}`;

    const response = await fetchWithTimeout(
        proxiedUrl,
        {
            method: 'GET',
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml',
            },
        },
        7000
    );

    if (!response || !response.ok) {
        return null;
    }

    const html = await response.text();
    if (!html) {
        return null;
    }

    return finalizeMetadata(
        toPreviewMetadata(parseHTML(html, normalizedUrl)),
        normalizedUrl
    );
}

// Helper function to fetch URL metadata with proper redirect/timeout handling
async function fetchUrlMetadata(url) {
    if (!url) {
        return null;
    }

    let normalizedUrl = url.trim();
    if (
        !normalizedUrl.startsWith('http://') &&
        !normalizedUrl.startsWith('https://')
    ) {
        normalizedUrl = `https://${normalizedUrl}`;
    }

    try {
        const parsedUrl = new URL(normalizedUrl);
        const hostname = parsedUrl.hostname.toLowerCase();

        if (
            hostname === 'youtube.com' ||
            hostname.endsWith('.youtube.com') ||
            hostname === 'youtu.be'
        ) {
            const youtubeMetadata = handleYouTubeUrl(normalizedUrl);
            if (youtubeMetadata) {
                return youtubeMetadata;
            }
        }
    } catch (error) {
        logError('Error parsing URL for YouTube check:', error);
    }

    try {
        await assertSafeUrl(normalizedUrl);
    } catch (error) {
        logError('Blocked unsafe URL for metadata fetch:', error);
        return null;
    }

    const httpMetadata = await fetchMetadataViaHttp(normalizedUrl);
    if (httpMetadata) {
        return httpMetadata;
    }

    try {
        const proxyMetadata = await fetchMetadataViaProxy(normalizedUrl);
        if (proxyMetadata) {
            return proxyMetadata;
        }
    } catch (error) {
        logError('Error fetching URL metadata via proxy:', error);
    }

    return null;
}

class UrlService {
    async getTitle(url) {
        if (!url) {
            return { error: 'URL parameter is required' };
        }

        const metadata = await fetchUrlMetadata(url);

        if (metadata && metadata.title) {
            return {
                url,
                title: metadata.title,
                image: metadata.image,
                description: metadata.description,
            };
        } else {
            return {
                url,
                title: null,
                image: null,
                description: null,
                error: 'Could not extract metadata',
            };
        }
    }

    async extractFromText(text) {
        if (!text) {
            return { error: 'Text parameter is required' };
        }

        // Enhanced URL extraction - look for URLs with or without protocol
        const urlWithProtocolRegex = /(https?:\/\/[^\s]+)/gi;
        const urlWithoutProtocolRegex =
            /(?:^|\s)((?:www\.)?[a-z0-9]+([\-\.]{1}[a-z0-9]+)*\.[a-z]{2,5}(?::[0-9]{1,5})?(?:\/[^\s]*)?)/gi;

        let urls = text.match(urlWithProtocolRegex);

        // If no URLs with protocol found, look for URLs without protocol
        if (!urls) {
            const matches = text.match(urlWithoutProtocolRegex);
            if (matches) {
                // Clean up the matches (remove leading whitespace)
                urls = matches.map((match) => match.trim());
            }
        }

        if (urls && urls.length > 0) {
            const firstUrl = urls[0];
            const metadata = await fetchUrlMetadata(firstUrl);

            if (metadata && metadata.title) {
                return {
                    found: true,
                    url: firstUrl,
                    title: metadata.title,
                    image: metadata.image,
                    description: metadata.description,
                    originalText: text,
                };
            } else {
                return {
                    found: true,
                    url: firstUrl,
                    title: null,
                    image: null,
                    description: null,
                    originalText: text,
                };
            }
        } else {
            return { found: false };
        }
    }
}

module.exports = new UrlService();
