const dns = require('dns');
const EventEmitter = require('events');

jest.mock('http', () => ({ request: jest.fn() }));
jest.mock('https', () => ({ request: jest.fn() }));

const https = require('https');
const urlService = require('../../../../modules/url/service');

// Public IP - stands in for any hostname the tests use so DNS resolution
// never depends on real network access.
const PUBLIC_IP = '93.184.216.34';

function mockHttpResponse(mod, { statusCode, headers = {}, body = '' }) {
    mod.request.mockImplementationOnce((options, callback) => {
        const res = new EventEmitter();
        res.statusCode = statusCode;
        res.headers = headers;
        res.resume = jest.fn();
        res.destroy = jest.fn();
        callback(res);
        const chunks = Array.isArray(body) ? body : body ? [body] : [];
        for (const chunk of chunks) {
            process.nextTick(() => res.emit('data', Buffer.from(chunk)));
        }
        process.nextTick(() => res.emit('end'));

        const req = new EventEmitter();
        req.end = jest.fn();
        return req;
    });
}

const { publicOnlyLookup } = require('../../../../modules/url/ssrfGuard');

describe('UrlService SSRF protections', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // Only the third-party proxy fallback still uses fetch.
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
        mockHttpResponse(https, {
            statusCode: 302,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });

        const result = await urlService.getTitle('https://example.com/');

        // Only the initial request is made; the private hop is refused.
        expect(https.request).toHaveBeenCalledTimes(1);
        const fetched = global.fetch.mock.calls.map((call) => call[0]);
        expect(fetched.every((url) => !url.includes('169.254.169.254'))).toBe(
            true
        );
        expect(result.title).toBe(null);
    });

    it('follows a redirect to a public host and extracts its metadata', async () => {
        mockHttpResponse(https, {
            statusCode: 302,
            headers: { location: 'https://example.com/landing' },
        });
        mockHttpResponse(https, {
            statusCode: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
            body: '<html><head><title>Landing Page</title></head></html>',
        });

        const result = await urlService.getTitle('https://example.com/');

        expect(https.request).toHaveBeenCalledTimes(2);
        expect(result.title).toBe('Landing Page');
    });

    it('pins every connection to a public address at connect time', async () => {
        mockHttpResponse(https, {
            statusCode: 200,
            headers: { 'content-type': 'text/html' },
            body: '<html><head><title>Pinned</title></head></html>',
        });

        await urlService.getTitle('https://example.com/');

        const [options] = https.request.mock.calls[0];
        expect(options.lookup).toBe(publicOnlyLookup);
    });

    it('ignores a response that is not HTML', async () => {
        mockHttpResponse(https, {
            statusCode: 200,
            headers: { 'content-type': 'application/json' },
            body: '{"title":"not a page"}',
        });

        const result = await urlService.getTitle('https://example.com/');
        expect(result.title).toBe(null);
    });

    describe('metadata decoding', () => {
        const page = (head, headers = { 'content-type': 'text/html' }) =>
            mockHttpResponse(https, {
                statusCode: 200,
                headers,
                body: Buffer.isBuffer(head)
                    ? head
                    : `<html><head>${head}</head><body></body></html>`,
            });

        it('decodes numeric entities in the title', async () => {
            page(
                '<title>The Hitchhiker&#039;s Guide &#x2014; Wikipedia</title>'
            );

            const result = await urlService.getTitle('https://example.com/');
            expect(result.title).toBe("The Hitchhiker's Guide — Wikipedia");
        });

        it('decodes &amp; in og:image and the description', async () => {
            page(
                '<title>T</title>' +
                    '<meta property="og:image" content="https://img.example.com/a.png?w=1&amp;h=2">' +
                    '<meta name="description" content="Kent&#x27;s &quot;blog&quot;">'
            );

            const result = await urlService.getTitle('https://example.com/');
            expect(result.image).toBe('https://img.example.com/a.png?w=1&h=2');
            expect(result.description).toBe('Kent\'s "blog"');
        });

        it('decodes entities only once', async () => {
            page('<title>a &amp;lt; b</title>');

            const result = await urlService.getTitle('https://example.com/');
            expect(result.title).toBe('a &lt; b');
        });

        it('reads meta tags with content before property', async () => {
            page(
                '<meta content="Jenkins" property="og:title">' +
                    "<meta content='/logo.png' property='og:image'>"
            );

            const result = await urlService.getTitle('https://example.com/');
            expect(result.title).toBe('Jenkins');
            expect(result.image).toBe('https://example.com/logo.png');
        });

        it('keeps an apostrophe inside a double-quoted value', async () => {
            page(`<meta property="og:title" content="Don't Panic">`);

            const result = await urlService.getTitle('https://example.com/');
            expect(result.title).toBe("Don't Panic");
        });

        it('decodes a Shift_JIS page using the Content-Type charset', async () => {
            page(
                Buffer.concat([
                    Buffer.from('<html><head><title>'),
                    Buffer.from('89bf8a692e636f6d', 'hex'),
                    Buffer.from('</title></head></html>'),
                ]),
                { 'content-type': 'text/html; charset=Shift_JIS' }
            );

            const result = await urlService.getTitle('https://example.com/');
            expect(result.title).toBe('価格.com');
        });

        it('decodes an EUC-KR page using its meta charset', async () => {
            page(
                Buffer.concat([
                    Buffer.from('<html><head><meta charset="euc-kr"><title>'),
                    Buffer.from('bfb9bdba3234', 'hex'),
                    Buffer.from('</title></head></html>'),
                ])
            );

            const result = await urlService.getTitle('https://example.com/');
            expect(result.title).toBe('예스24');
        });

        it('keeps a UTF-8 character that is split across chunks', async () => {
            const bytes = Buffer.from(
                '<html><head><title>Café</title></head></html>'
            );
            const cut = bytes.indexOf(0xc3) + 1;
            mockHttpResponse(https, {
                statusCode: 200,
                headers: { 'content-type': 'text/html; charset=utf-8' },
                body: [bytes.subarray(0, cut), bytes.subarray(cut)],
            });

            const result = await urlService.getTitle('https://example.com/');
            expect(result.title).toBe('Café');
        });
    });
});
