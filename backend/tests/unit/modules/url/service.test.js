const dns = require('dns');

// Every page request goes through the DNS-pinned fetch from linkpeek/node;
// the tests answer those requests themselves instead of opening sockets.
const mockPinnedFetch = jest.fn();
const mockPinnedFetchOptions = {};
jest.mock('linkpeek/node', () => ({
    ...jest.requireActual('linkpeek/node'),
    createPinnedFetch: (options) => {
        Object.assign(mockPinnedFetchOptions, options);
        return mockPinnedFetch;
    },
}));

const urlService = require('../../../../modules/url/service');

// Public IP - stands in for any hostname the tests use so DNS resolution
// never depends on real network access.
const PUBLIC_IP = '93.184.216.34';

function mockResponse({ status = 200, headers = {}, body = null }) {
    mockPinnedFetch.mockResolvedValueOnce(
        new Response(body, { status, headers })
    );
}

function mockHtml(html, contentType = 'text/html; charset=utf-8') {
    mockResponse({ headers: { 'content-type': contentType }, body: html });
}

const requestedUrls = () => mockPinnedFetch.mock.calls.map((call) => call[0]);

describe('UrlService SSRF protections', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // Only the third-party proxy fallback still uses the global fetch.
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 404,
            headers: { get: () => null },
            text: async () => '',
        });
        jest.spyOn(dns.promises, 'lookup').mockResolvedValue([
            { address: PUBLIC_IP, family: 4 },
        ]);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        delete global.fetch;
    });

    it('does not follow a redirect that points at a private IP', async () => {
        mockResponse({
            status: 302,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });

        const result = await urlService.getTitle('https://example.com/');

        // Only the initial request is made; the private hop is refused.
        expect(requestedUrls()).toEqual(['https://example.com/']);
        const fetched = global.fetch.mock.calls.map((call) => call[0]);
        expect(fetched.every((url) => !url.includes('169.254.169.254'))).toBe(
            true
        );
        expect(result.title).toBe(null);
    });

    it('does not follow a redirect to a non-standard port', async () => {
        mockResponse({
            status: 302,
            headers: { location: 'https://example.com:8443/admin' },
        });

        const result = await urlService.getTitle('https://example.com/');

        expect(requestedUrls()).toEqual(['https://example.com/']);
        expect(result.title).toBe(null);
    });

    it('follows a redirect to a public host and extracts its metadata', async () => {
        mockResponse({
            status: 302,
            headers: { location: 'https://example.com/landing' },
        });
        mockHtml('<html><head><title>Landing Page</title></head></html>');

        const result = await urlService.getTitle('https://example.com/');

        expect(requestedUrls()).toEqual([
            'https://example.com/',
            'https://example.com/landing',
        ]);
        expect(result.title).toBe('Landing Page');
    });

    it('fetches every page through the DNS-pinned fetch', async () => {
        mockHtml('<html><head><title>Pinned</title></head></html>');

        const result = await urlService.getTitle('https://example.com/');

        expect(mockPinnedFetch).toHaveBeenCalledTimes(1);
        expect(result.title).toBe('Pinned');
    });

    it('pins connections with a lookup that refuses private addresses', async () => {
        jest.spyOn(dns, 'lookup').mockImplementation((host, options, cb) =>
            cb(null, [{ address: '10.0.0.5', family: 4 }])
        );

        await expect(
            mockPinnedFetchOptions.lookup('rebind.example')
        ).rejects.toThrow('private/reserved');
    });

    it('ignores a response that is not HTML', async () => {
        mockResponse({
            headers: { 'content-type': 'application/json' },
            body: '{"title":"not a page"}',
        });

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe(null);
    });

    it('ignores an error page', async () => {
        mockResponse({
            status: 404,
            headers: { 'content-type': 'text/html' },
            body: '<html><head><title>Not Found</title></head></html>',
        });

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe(null);
    });
});

describe('UrlService metadata extraction', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        global.fetch = jest.fn().mockResolvedValue({ ok: false });
        jest.spyOn(dns.promises, 'lookup').mockResolvedValue([
            { address: PUBLIC_IP, family: 4 },
        ]);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        delete global.fetch;
    });

    it('decodes numeric character references in the title', async () => {
        mockHtml(
            '<html><head><title>The Hitchhiker&#039;s Guide &#x2013; Wikipedia</title></head></html>'
        );

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe("The Hitchhiker's Guide – Wikipedia");
    });

    it('decodes &amp; in og:image so the query string survives', async () => {
        mockHtml(
            '<html><head><title>Card</title>' +
                '<meta property="og:image" content="https://cdn.example.com/og.png?w=1200&amp;h=630"></head></html>'
        );

        const result = await urlService.getTitle('https://example.com/');
        expect(result.image).toBe(
            'https://cdn.example.com/og.png?w=1200&h=630'
        );
    });

    it('reads meta tags whose content comes before property or name', async () => {
        mockHtml(
            '<html><head>' +
                "<meta content='Jenkins' property='og:title'>" +
                "<meta content='/images/logo.png' property='og:image'>" +
                "<meta content='Build great things at any scale' name='description'>" +
                '</head></html>'
        );

        const result = await urlService.getTitle('https://example.com/page');
        expect(result.title).toBe('Jenkins');
        expect(result.image).toBe('https://example.com/images/logo.png');
        expect(result.description).toBe('Build great things at any scale');
    });

    it('keeps apostrophes inside double-quoted content', async () => {
        mockHtml(
            '<html><head><meta property="og:title" content="Don\'t Panic">' +
                '<meta name="description" content="It\'s a guide"></head></html>'
        );

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe("Don't Panic");
        expect(result.description).toBe("It's a guide");
    });

    it('decodes a Shift_JIS page', async () => {
        // "日本語" encoded as Shift_JIS, declared only in a <meta charset>.
        const body = Buffer.concat([
            Buffer.from('<html><head><meta charset="Shift_JIS"><title>'),
            Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]),
            Buffer.from('</title></head></html>'),
        ]);
        mockResponse({ headers: { 'content-type': 'text/html' }, body });

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe('日本語');
    });

    it('decodes a UTF-8 character split across two chunks', async () => {
        const bytes = Buffer.from(
            '<html><head><title>Café</title></head></html>'
        );
        const split = bytes.indexOf(0xc3) + 1; // between the two bytes of "é"
        const body = new ReadableStream({
            start(controller) {
                controller.enqueue(bytes.subarray(0, split));
                controller.enqueue(bytes.subarray(split));
                controller.close();
            },
        });
        mockResponse({ headers: { 'content-type': 'text/html' }, body });

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe('Café');
    });

    it('keeps the title and description length limits', async () => {
        mockHtml(
            `<html><head><title>${'t'.repeat(120)}</title>` +
                `<meta name="description" content="${'d'.repeat(200)}"></head></html>`
        );

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe(`${'t'.repeat(100)}...`);
        expect(result.description).toBe(`${'d'.repeat(150)}...`);
    });

    it('falls back to the hostname when a page has no title', async () => {
        mockHtml('<html><head></head><body>Hello</body></html>');

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe('example.com');
    });
});
