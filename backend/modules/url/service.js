'use strict';

const https = require('https');
const http = require('http');
const { URL } = require('url');
const { logError } = require('../../services/logService');
const { assertSafeUrl, publicOnlyLookup } = require('./ssrfGuard');

const MAX_REDIRECTS = 5;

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

const NAMED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ndash: '–',
    mdash: '—',
    hellip: '…',
    lsquo: '‘',
    rsquo: '’',
    sbquo: '‚',
    ldquo: '“',
    rdquo: '”',
    bdquo: '„',
    laquo: '«',
    raquo: '»',
    middot: '·',
    bull: '•',
    copy: '©',
    reg: '®',
    trade: '™',
    euro: '€',
    pound: '£',
    times: '×',
};

// Decodes numeric entities and the named ones that show up in page titles.
// One pass, so "&amp;lt;" becomes "&lt;" and not "<".
function decodeEntities(value) {
    return value.replace(
        /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]+));/g,
        (match, dec, hex, name) => {
            if (name) {
                return Object.prototype.hasOwnProperty.call(
                    NAMED_ENTITIES,
                    name.toLowerCase()
                )
                    ? NAMED_ENTITIES[name.toLowerCase()]
                    : match;
            }
            const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
            if (
                !code ||
                code > 0x10ffff ||
                (code >= 0xd800 && code <= 0xdfff)
            ) {
                return match;
            }
            return String.fromCodePoint(code);
        }
    );
}

const ATTRIBUTE_PATTERN =
    /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttributes(tag) {
    const attributes = {};
    const body = tag.replace(/^<meta\b/i, '').replace(/\/?>$/, '');
    for (const match of body.matchAll(ATTRIBUTE_PATTERN)) {
        const name = match[1].toLowerCase();
        if (!(name in attributes)) {
            attributes[name] = match[2] ?? match[3] ?? match[4] ?? '';
        }
    }
    return attributes;
}

// Maps each meta property/name (lowercased) to its content, first one wins.
// Attribute order and quote style do not matter, and a value may contain
// the other quote character ("Don't").
function collectMetaTags(html) {
    const meta = {};
    for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
        const attributes = parseAttributes(tag);
        const key = (
            attributes.property ||
            attributes.name ||
            ''
        ).toLowerCase();
        if (key && attributes.content !== undefined && !(key in meta)) {
            meta[key] = attributes.content;
        }
    }
    return meta;
}

function cleanText(value, maxLength) {
    if (!value) {
        return null;
    }
    let text = decodeEntities(value).replace(/\s+/g, ' ').trim();
    if (!text) {
        return null;
    }
    if (text.length > maxLength) {
        text = text.substring(0, maxLength) + '...';
    }
    return text;
}

function extractMetadataFromHtml(html) {
    try {
        const meta = collectMetaTags(html);
        const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);

        const title = cleanText(
            meta['og:title'] ||
                meta['twitter:title'] ||
                (titleMatch && titleMatch[1]),
            100
        );
        const rawImage = meta['og:image'] || meta['twitter:image'];
        const image = rawImage ? decodeEntities(rawImage).trim() || null : null;
        const description = cleanText(
            meta['og:description'] ||
                meta['twitter:description'] ||
                meta.description,
            150
        );

        return { title, image, description };
    } catch (error) {
        logError('Error parsing HTML:', error);
        return { title: null, image: null, description: null };
    }
}

function charsetFromContentType(contentType) {
    const match = /charset\s*=\s*["']?([^\s"';]+)/i.exec(contentType || '');
    return match ? match[1] : null;
}

// Decodes the page with the charset from the Content-Type header, else the
// one a <meta> tag declares, else UTF-8 (Shift_JIS and EUC-KR pages came out
// as mojibake when everything was read as UTF-8).
function decodeHtml(buffer, contentType) {
    let charset = charsetFromContentType(contentType);
    if (!charset) {
        const head = buffer.toString('latin1');
        const metaCharset =
            /<meta[^>]+charset\s*=\s*["']?\s*([^\s"'/>;]+)/i.exec(head);
        charset = metaCharset ? metaCharset[1] : null;
    }
    try {
        return new TextDecoder(charset || 'utf-8').decode(buffer);
    } catch {
        return new TextDecoder('utf-8').decode(buffer);
    }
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

// The metadata fetch uses Node's http/https clients rather than fetch() so
// the connection can be pinned: publicOnlyLookup re-resolves the host when
// the socket opens and refuses a private address, which closes the gap
// between assertSafeUrl's DNS check and the request (DNS rebinding).
function fetchMetadataViaHttp(normalizedUrl, maxRedirects = MAX_REDIRECTS) {
    return new Promise((resolve) => {
        let finished = false;
        const fallbackResolve = (metadata, sourceUrl = normalizedUrl) => {
            if (finished) {
                return;
            }
            finished = true;
            clearTimeout(globalTimeout);
            resolve(finalizeMetadata(metadata, sourceUrl));
        };

        const globalTimeout = setTimeout(() => {
            fallbackResolve(null);
        }, 6000);

        function makeRequest(currentUrl, redirectCount = 0) {
            if (redirectCount > maxRedirects) {
                clearTimeout(globalTimeout);
                fallbackResolve(null);
                return;
            }

            assertSafeUrl(currentUrl)
                .then(() => performRequest(currentUrl, redirectCount))
                .catch((error) => {
                    logError('Blocked unsafe URL for metadata fetch:', error);
                    clearTimeout(globalTimeout);
                    fallbackResolve(null);
                });
        }

        function performRequest(currentUrl, redirectCount) {
            try {
                const urlObj = new URL(currentUrl);
                const isHttps = urlObj.protocol === 'https:';
                const client = isHttps ? https : http;

                const options = {
                    hostname: urlObj.hostname,
                    port: urlObj.port || (isHttps ? 443 : 80),
                    path: urlObj.pathname + urlObj.search || '/',
                    method: 'GET',
                    timeout: 4000,
                    lookup: publicOnlyLookup,
                    headers: {
                        'User-Agent':
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    },
                };

                const req = client.request(options, (res) => {
                    let resolvedForRequest = false;
                    const conclude = (metadata) => {
                        if (resolvedForRequest) {
                            return;
                        }
                        resolvedForRequest = true;
                        fallbackResolve(metadata, currentUrl);
                    };

                    if (
                        [301, 302, 303, 307, 308].includes(res.statusCode) &&
                        res.headers.location
                    ) {
                        const redirectUrl = new URL(
                            res.headers.location,
                            currentUrl
                        ).href;
                        res.resume();
                        makeRequest(redirectUrl, redirectCount + 1);
                        return;
                    }

                    if (res.statusCode < 200 || res.statusCode >= 400) {
                        conclude(null);
                        return;
                    }

                    const contentType = res.headers['content-type'];
                    if (contentType && !contentType.includes('text/html')) {
                        res.resume();
                        conclude(null);
                        return;
                    }

                    // Bytes are kept as they arrive and decoded once, so a
                    // multi-byte character split across chunks stays whole.
                    const chunks = [];
                    let totalBytes = 0;
                    const maxBytes = 40000;
                    let foundMeta = false;
                    const parse = () =>
                        extractMetadataFromHtml(
                            decodeHtml(Buffer.concat(chunks), contentType)
                        );

                    res.on('data', (chunk) => {
                        const remaining = maxBytes - totalBytes;
                        if (remaining <= 0) {
                            return;
                        }
                        const piece =
                            chunk.length > remaining
                                ? chunk.subarray(0, remaining)
                                : chunk;
                        chunks.push(piece);
                        totalBytes += piece.length;
                        if (totalBytes >= maxBytes) {
                            res.destroy();
                            conclude(parse());
                            return;
                        }

                        // Markers are ASCII, so a latin1 view finds them in
                        // any ASCII-compatible charset.
                        const seen = Buffer.concat(chunks).toString('latin1');
                        if (
                            !foundMeta &&
                            (seen.includes('og:title') ||
                                seen.includes('twitter:title') ||
                                seen.includes('</title>'))
                        ) {
                            foundMeta = true;
                        }

                        if (foundMeta && seen.includes('</head>')) {
                            res.destroy();
                            conclude(parse());
                        }
                    });

                    res.on('end', () => {
                        conclude(parse());
                    });
                    res.on('error', () => {
                        conclude(null);
                    });
                });

                req.on('error', () => {
                    fallbackResolve(null);
                });

                req.on('timeout', () => {
                    req.destroy();
                    fallbackResolve(null);
                });

                req.end();
            } catch (error) {
                clearTimeout(globalTimeout);
                fallbackResolve(null);
            }
        }

        makeRequest(normalizedUrl);
    });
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
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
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

    return finalizeMetadata(extractMetadataFromHtml(html), normalizedUrl);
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
