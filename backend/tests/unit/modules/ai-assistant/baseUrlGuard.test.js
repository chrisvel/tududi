const dns = require('dns');
const http = require('http');
const {
    guardedDispatcher,
} = require('../../../../modules/ai-assistant/baseUrlGuard');

describe('guardedDispatcher', () => {
    let server;
    let port;

    beforeAll(async () => {
        server = http.createServer((req, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"reached":true}');
        });
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        port = server.address().port;
    });

    afterAll(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('refuses a host that resolves to loopback when the socket opens', async () => {
        // The save-time check saw a public answer; the connect-time lookup
        // now answers with loopback, the way a rebinding host would.
        jest.spyOn(dns, 'lookup').mockImplementation(
            (hostname, options, callback) => {
                callback(null, [{ address: '127.0.0.1', family: 4 }]);
            }
        );

        await expect(
            fetch(`http://rebind.example.test:${port}/v1/chat/completions`, {
                method: 'POST',
                body: '{}',
                dispatcher: guardedDispatcher,
            })
        ).rejects.toMatchObject({
            cause: expect.objectContaining({
                message: expect.stringMatching(/private, local, or internal/),
            }),
        });
    });
});
