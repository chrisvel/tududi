// Counters are never fetched under test; give the stars chip a number so the
// hero renders as it does in production.
jest.mock('../../modules/landing/stats', () => {
    const actual = jest.requireActual('../../modules/landing/stats');
    return { getStats: () => ({ ...actual.getStats(), githubStars: 1234 }) };
});

const request = require('supertest');
const { XMLValidator } = require('fast-xml-parser');
const app = require('../../app');
const { getConfig } = require('../../config/config');
const { hostSwitch } = require('../../modules/landing/routes');
const {
    preloadCatalogs,
    createI18n,
    LOCALES,
    LOCALE_CODES,
} = require('../../modules/landing/i18n');

// The marketing page is served only on the hostnames in config.landing,
// which the host switch reads on every request, so the live config object
// is changed here and restored after. The rest of the suite runs with the
// list empty and covers the default: every host gets the app shell.
describe('Landing page', () => {
    const config = getConfig();
    const original = { ...config.landing };

    beforeAll(() => {
        config.landing.hosts = ['tududi.com', 'www.tududi.com'];
        config.landing.siteUrl = 'https://tududi.com';
        config.landing.appUrl = 'https://app.tududi.com';
    });

    afterAll(() => {
        Object.assign(config.landing, original);
    });

    it('renders the English page on a landing host', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/html/);
        expect(res.text).toContain('<html lang="en"');
        expect(res.text).toContain('https://app.tududi.com/register');
        expect(res.text).toContain('https://app.tududi.com/login');
        // The waitlist posts to the site's own endpoint, not a third party
        expect(res.text).toContain('action="/waitlist"');
        // Every locale, itself included, plus x-default
        const hreflangs = res.text.match(/hreflang="/g) || [];
        expect(hreflangs.length).toBeGreaterThanOrEqual(LOCALES.length + 1);
        expect(res.text).toContain(
            'rel="canonical" href="https://tududi.com/"'
        );
        // Fonts, icons and counters are served from here, so nothing but
        // consented analytics leaves the page.
        expect(res.headers['content-security-policy']).not.toMatch(
            /fonts\.googleapis|fonts\.gstatic|cdnjs|api\.github\.com/
        );
        // Every form on the page posts back here, nowhere else.
        expect(res.headers['content-security-policy']).toContain(
            "form-action 'self';"
        );
    });

    it('loads nothing from third parties until analytics is allowed', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.status).toBe(200);

        expect(res.text).not.toMatch(
            /fonts\.googleapis|fonts\.gstatic|cdnjs\.cloudflare|img\.shields\.io|api\.github\.com/
        );
        expect(res.text).toContain('/landing-assets/fonts/fonts.css');
        // gtag.js is only named inside the loader, never as a script tag.
        expect(res.text).not.toMatch(/<script[^>]+googletagmanager/);
        // DYNETEQ stats is cookieless, so it is the one script that loads
        // without asking, and the policy allows it.
        expect(res.text).toContain(
            '<script defer src="https://dyneteq.com/admin/s.js"></script>'
        );
        expect(res.headers['content-security-policy']).toMatch(
            /script-src [^;]*https:\/\/dyneteq\.com/
        );
        expect(res.headers['content-security-policy']).toMatch(
            /connect-src [^;]*https:\/\/dyneteq\.com/
        );
        expect(res.text).toContain(
            "localStorage.getItem('tududi_analytics') === 'granted'"
        );
        // The banner ships hidden and the script reveals it, with refusing
        // as one click like accepting, and a footer link to reopen it.
        expect(res.text).toMatch(
            /<div class="consent" id="consent"[^>]* hidden>/
        );
        expect(res.text).toContain('data-consent="denied"');
        expect(res.text).toContain('data-consent="granted"');
        expect(res.text).toContain('data-consent-open');
    });

    it('serves the self-hosted fonts and icons', async () => {
        for (const asset of [
            '/landing-assets/fonts/fonts.css',
            '/landing-assets/fonts/inter-latin.woff2',
            '/landing-assets/vendor/fontawesome/css/all.min.css',
            '/landing-assets/vendor/fontawesome/webfonts/fa-solid-900.woff2',
        ]) {
            const res = await request(app).get(asset).set('Host', 'tududi.com');
            expect(res.status).toBe(200);
        }
    });

    it('renders other locales at their own path', async () => {
        const res = await request(app).get('/fr').set('Host', 'tududi.com');
        expect(res.status).toBe(200);
        expect(res.text).toContain('<html lang="fr"');
        expect(res.text).toContain(
            'rel="canonical" href="https://tududi.com/fr"'
        );
    });

    it('collapses /fr/ and /en onto the canonical URLs', async () => {
        const slash = await request(app).get('/fr/').set('Host', 'tududi.com');
        expect(slash.status).toBe(301);
        expect(slash.headers.location).toBe('/fr');
        const en = await request(app).get('/en').set('Host', 'www.tududi.com');
        expect(en.status).toBe(301);
        expect(en.headers.location).toBe('/');
    });

    it('remembers the language in a cookie and lets ?hl=en override it', async () => {
        const first = await request(app).get('/de').set('Host', 'tududi.com');
        const cookie = first.headers['set-cookie'].find((c) =>
            c.startsWith('tududi_lang=')
        );
        expect(cookie).toContain('tududi_lang=de');
        const back = await request(app)
            .get('/')
            .set('Host', 'tududi.com')
            .set('Cookie', 'tududi_lang=de');
        expect(back.status).toBe(302);
        expect(back.headers.location).toBe('/de');
        expect(back.headers.vary).toContain('Cookie');
        const forced = await request(app)
            .get('/?hl=en')
            .set('Host', 'tududi.com')
            .set('Cookie', 'tududi_lang=de');
        expect(forced.status).toBe(200);
        expect(forced.text).toContain('<html lang="en"');
    });

    it('sends product paths on a landing host to the app', async () => {
        const res = await request(app)
            .get('/login?next=%2Ftoday')
            .set('Host', 'tududi.com');
        expect(res.status).toBe(301);
        expect(res.headers.location).toBe(
            'https://app.tududi.com/login?next=%2Ftoday'
        );
        const post = await request(app)
            .post('/api-keys')
            .set('Host', 'tududi.com');
        expect(post.status).toBe(404);
        // A protocol-relative request line must not become an off-site redirect
        const offsite = await request(app)
            .get('//evil.example/x')
            .set('Host', 'tududi.com');
        expect(offsite.status).toBe(404);
    });

    it('sends old shared links and app files to the app', async () => {
        for (const p of [
            '/task/abc',
            '/project/abc-my-project',
            '/public/notes/token123',
            '/today/plan',
            '/favicon.ico',
            '/sw.js',
            '/locales/en/translation.json',
        ]) {
            const res = await request(app).get(p).set('Host', 'tududi.com');
            expect([p, res.status]).toEqual([p, 301]);
            expect(res.headers.location).toBe(`https://app.tududi.com${p}`);
        }
    });

    it('answers a path that is no page with a real 404', async () => {
        for (const p of [
            '/this-page-does-not-exist',
            '/teams/x',
            '/wp-login.php',
        ]) {
            const res = await request(app).get(p).set('Host', 'tududi.com');
            expect([p, res.status]).toEqual([p, 404]);
            expect(res.headers['x-robots-tag']).toBe('noindex');
            expect(res.text).toContain(
                '<meta name="robots" content="noindex">'
            );
            expect(res.text).toContain('data-testid="not-found"');
            expect(res.text).not.toContain('<div id="root"');
        }
        const fr = await request(app)
            .get('/nope')
            .set('Host', 'tududi.com')
            .set('Cookie', 'tududi_lang=fr');
        expect(fr.status).toBe(404);
        expect(fr.text).toContain('Page introuvable');
    });

    it('points /pricing and /features at their sections', async () => {
        const pricing = await request(app)
            .get('/pricing')
            .set('Host', 'tududi.com');
        expect(pricing.status).toBe(301);
        expect(pricing.headers.location).toBe('/#pricing');
        const features = await request(app)
            .get('/features')
            .set('Host', 'tududi.com');
        expect(features.status).toBe(301);
        expect(features.headers.location).toBe('/#features');
    });

    it('sends /blog to the blog host, keeping the post', async () => {
        const blogUrl = config.landing.blogUrl;
        config.landing.blogUrl = 'https://blog.tududi.com';
        try {
            const root = await request(app)
                .get('/blog')
                .set('Host', 'tududi.com');
            expect(root.status).toBe(301);
            expect(root.headers.location).toBe('https://blog.tududi.com/');
            const post = await request(app)
                .get('/blog/a-post?ref=x')
                .set('Host', 'tududi.com');
            expect(post.status).toBe(301);
            expect(post.headers.location).toBe(
                'https://blog.tududi.com/a-post?ref=x'
            );
        } finally {
            config.landing.blogUrl = blogUrl;
        }
        // Without a blog host the app's own /blog answers.
        config.landing.blogUrl = null;
        try {
            const res = await request(app)
                .get('/blog')
                .set('Host', 'tududi.com');
            expect(res.status).toBe(301);
            expect(res.headers.location).toBe('https://app.tududi.com/blog');
        } finally {
            config.landing.blogUrl = blogUrl;
        }
    });

    it('keeps the API reachable on a landing host', async () => {
        const res = await request(app)
            .get('/api/health')
            .set('Host', 'tududi.com');
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('ok');
    });

    it('serves the assets and the favicon on the landing host', async () => {
        const logo = await request(app)
            .get('/landing-assets/wide-logo-dark.png')
            .set('Host', 'tududi.com');
        expect(logo.status).toBe(200);
        expect(logo.headers['content-type']).toMatch(/png/);
        const icon = await request(app)
            .get('/landing-assets/favicon.ico')
            .set('Host', 'tududi.com');
        expect(icon.status).toBe(200);
    });

    it('answers robots.txt itself instead of redirecting to the app', async () => {
        // X's crawler reads robots.txt before fetching a card's image.
        const res = await request(app)
            .get('/robots.txt')
            .set('Host', 'tududi.com');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/^text\/plain/);
        expect(res.text).toContain('User-agent: *');
        expect(res.text).toContain('Sitemap: https://tududi.com/sitemap.xml');
    });

    it('serves a security.txt that has not expired', async () => {
        const res = await request(app)
            .get('/.well-known/security.txt')
            .set('Host', 'tududi.com');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/^text\/plain/);
        expect(res.text).toContain(
            'Contact: https://github.com/chrisvel/tududi/security/advisories/new'
        );
        expect(res.text).toContain(
            'Canonical: https://tududi.com/.well-known/security.txt'
        );
        const expires = Date.parse(res.text.match(/^Expires: (.+)$/m)[1]);
        const year = 365 * 24 * 60 * 60 * 1000;
        expect(expires).toBeGreaterThan(Date.now());
        expect(expires).toBeLessThan(Date.now() + year);
    });

    it('serves a sitemap of every marketing page with hreflang alternates', async () => {
        const res = await request(app)
            .get('/sitemap.xml')
            .set('Host', 'tududi.com');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/^application\/xml/);
        expect(XMLValidator.validate(res.text)).toBe(true);

        const locs = [...res.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
            (m) => m[1]
        );
        expect(locs).toEqual(
            expect.arrayContaining([
                'https://tududi.com/',
                'https://tududi.com/de',
                'https://tududi.com/cloud',
                'https://tududi.com/de/cloud',
                'https://tududi.com/contact',
                'https://tududi.com/terms',
                'https://tududi.com/privacy',
                'https://tududi.com/refunds',
            ])
        );
        // Home and cloud in every locale, plus contact and the legal pages.
        expect(locs).toHaveLength(LOCALE_CODES.length * 2 + 4);
        expect(new Set(locs).size).toBe(locs.length);
        expect(res.text).toContain(
            '<xhtml:link rel="alternate" hreflang="x-default" href="https://tududi.com/cloud"/>'
        );

        // Every listed page is one the landing host answers itself.
        for (const loc of locs) {
            const page = await request(app)
                .get(new URL(loc).pathname)
                .set('Host', 'tududi.com');
            expect(page.status).toBe(200);
        }
    });

    it('gives the landing and cloud pages a link preview card', async () => {
        for (const path of ['/', '/de', '/cloud']) {
            const res = await request(app).get(path).set('Host', 'tududi.com');
            expect(res.status).toBe(200);
            expect(res.text).toContain(
                '<meta name="twitter:card" content="summary_large_image">'
            );
            expect(res.text).toMatch(
                /<meta property="og:title" content="[^"]+">/
            );
            expect(res.text).toMatch(
                /<meta property="og:description" content="[^"]+">/
            );
            // Crawlers need an absolute image URL; a relative one is ignored.
            expect(res.text).toContain(
                '<meta property="og:image" content="https://tududi.com/landing-assets/og-3.png">'
            );
        }
        const image = await request(app)
            .get('/landing-assets/og-3.png')
            .set('Host', 'tududi.com');
        expect(image.status).toBe(200);
        expect(image.headers['content-type']).toBe('image/png');
    });

    it('gives link previews their own lines, apart from the search title', async () => {
        const en = await request(app).get('/').set('Host', 'tududi.com');
        expect(en.text).toContain(
            '<meta property="og:title" content="Every project, person and deadline under one roof | tududi">'
        );
        expect(en.text).toContain(
            '<title>tududi: a calm life management system for busy people</title>'
        );
        const de = await request(app).get('/de').set('Host', 'tududi.com');
        expect(de.text).toContain(
            '<meta property="og:title" content="Jedes Projekt, jede Person und jede Frist unter einem Dach | tududi">'
        );
    });

    it('serves the cloud page, in English and in other locales', async () => {
        const en = await request(app).get('/cloud').set('Host', 'tududi.com');
        expect(en.status).toBe(200);
        expect(en.text).toContain('https://app.tududi.com/register');
        expect(en.text).toContain(
            'rel="canonical" href="https://tududi.com/cloud"'
        );
        expect(en.text).toContain(
            'hreflang="fr" href="https://tududi.com/fr/cloud"'
        );

        const fr = await request(app)
            .get('/fr/cloud')
            .set('Host', 'tududi.com');
        expect(fr.status).toBe(200);
        expect(fr.text).toContain('<html lang="fr"');

        const alias = await request(app)
            .get('/en/cloud')
            .set('Host', 'tududi.com');
        expect(alias.status).toBe(301);
        expect(alias.headers.location).toBe('/cloud');
    });

    it('makes Cloud signup the only offer in the hero', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const heroStart = res.text.indexOf('<section class="hero"');
        const hero = res.text.slice(
            heroStart,
            res.text.indexOf('</section>', heroStart)
        );

        // The filled button registers, and nothing in the hero links away.
        expect(hero).toContain('https://app.tududi.com/register');

        // Self-hosting and the repository are both near the foot of the page,
        // not peer buttons up here, and the first viewport does not sell the
        // licence. The stars and MCP chips went too: the first viewport is
        // written for someone who has never opened GitHub.
        expect(hero).not.toContain('#self-host');
        expect(hero).not.toContain('github.com/chrisvel');
        expect(hero).not.toMatch(/\bMIT\b|open source|MCP/i);
        expect(hero).not.toContain('stars on GitHub');
        expect(hero).toContain(
            'Every project, person and deadline under one roof.'
        );

        // Still reachable further down, on the pricing card and in the footer.
        const belowHero = res.text.slice(
            res.text.indexOf('</section>', heroStart)
        );
        expect(belowHero).toContain('https://github.com/chrisvel/tududi');
    });

    it('sells Pro and every Team size from one card on the homepage', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const card = res.text.slice(
            res.text.indexOf('<section id="pricing"'),
            res.text.indexOf('<section id="faq"')
        );
        expect(card.match(/class="price-card"/g)).toHaveLength(1);
        // One person by the month is what shows before anyone picks.
        expect(card).toContain('data-show="plan:solo every:month">');
        for (const n of [3, 5, 10, 15, 20, 25, 30, 40]) {
            expect(card).toContain(`data-set="size:${n}"`);
            for (const every of ['month', 'year']) {
                expect(card).toContain(
                    `data-show="plan:team size:${n} every:${every}" hidden>`
                );
            }
        }
        // 5 seats at €5 and €50, worked out on the server.
        expect(card).toMatch(
            /plan:team size:5 every:month" hidden>\s*<p class="price-amount"><strong>€25</
        );
        expect(card).toMatch(
            /plan:team size:5 every:year" hidden>\s*<p class="price-amount"><strong>€250</
        );
        expect(card).toContain('More than 40 people?');
        expect(card).toContain('href="/contact"');
    });

    it('sells Pro and every Team size from one card with a picker on /cloud', async () => {
        const res = await request(app).get('/cloud').set('Host', 'tududi.com');
        const from = res.text.indexOf('data-plan-picker>');
        const card = res.text.slice(from, res.text.indexOf('</script>', from));
        expect(res.text.match(/data-plan-picker>/g)).toHaveLength(1);
        expect(res.text).not.toContain('plan-grid-duo');
        expect(card).toContain('<option value="1"');
        expect(card).toContain('>Just me</option>');
        for (const n of [3, 5, 10, 15, 20, 25, 30, 40]) {
            expect(card).toContain(`>Team of ${n}</option>`);
        }
        // Each option carries its own totals: 5 seats at €5 and €50.
        expect(card).toMatch(
            /value="5"\s+data-monthly="€25"\s+data-annual="€250"/
        );
        expect(card).toContain(
            'Sold in sizes of 3, 5, 10, 15, 20, 25, 30, 40 seats, you included. A team of 5 is €25 a month.'
        );
        expect(card).toContain('More than 40 people?');
        expect(card).toContain('href="/contact"');
    });

    it('gives every switch button a panel and opens on one of them', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        // The page's own script, after the footer, has data-set in a comment.
        const markup = res.text.slice(0, res.text.indexOf('<footer'));
        const shows = [...markup.matchAll(/data-show="([^"]+)"/g)].flatMap(
            (m) => m[1].split(' ')
        );
        const buttons = [
            ...markup.matchAll(/data-set="([^"]+)"[^>]*aria-pressed="(\w+)"/g),
        ];
        expect(buttons.length).toBeGreaterThan(20);
        const pressed = {};
        for (const [, pair, state] of buttons) {
            expect(shows).toContain(pair);
            const group = pair.split(':')[0];
            pressed[group] = (pressed[group] || 0) + (state === 'true' ? 1 : 0);
        }
        // Exactly one button per switch is down, and every panel's group has
        // a switch.
        expect(new Set(Object.values(pressed))).toEqual(new Set([1]));
        for (const pair of shows) {
            expect(Object.keys(pressed)).toContain(pair.split(':')[0]);
        }
    });

    it('shows the building by project, by week and by person', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        for (const pair of [
            'view:projects',
            'view:quarter',
            'view:people',
            'who:work',
            'who:home',
        ]) {
            expect(res.text).toContain(`data-set="${pair}"`);
        }
        expect(res.text).toContain('An example with sample data.');
    });

    it('announces a decided price rise until the day it starts', async () => {
        const next = config.landing.pricing.next;
        try {
            config.landing.pricing.next = {
                monthly: 7,
                annual: 70,
                from: '2999-01-01',
            };
            const upcoming = await request(app)
                .get('/cloud')
                .set('Host', 'tududi.com');
            expect(upcoming.text).toContain(
                'From 1 January 2999 the price per person goes to €7 a month or €70 a year.'
            );

            config.landing.pricing.next = { ...next, from: '2000-01-01' };
            const started = await request(app)
                .get('/cloud')
                .set('Host', 'tududi.com');
            expect(started.text).not.toContain('the price per person goes to');
        } finally {
            config.landing.pricing.next = next;
        }
    });

    it('moves to the new price on the day, without a restart', async () => {
        const next = config.landing.pricing.next;
        const home = () => request(app).get('/').set('Host', 'tududi.com');
        const rise = { monthly: 7, annual: 70 };
        try {
            config.landing.pricing.next = { ...rise, from: '2999-01-01' };
            const before = await home();
            expect(before.text).toContain(
                '<p class="price-amount"><strong>€5</strong>'
            );
            expect(before.text).toContain('the price per person goes to €7');

            // The page above is cached for hours; the new price must not be.
            config.landing.pricing.next = { ...rise, from: '2000-01-01' };
            const after = await home();
            expect(after.text).toContain(
                '<p class="price-amount"><strong>€7</strong>'
            );
            expect(after.text).toContain(
                '<p class="price-amount"><strong>€70</strong>'
            );
            expect(after.text).not.toMatch(/€5\D|€50\D/);
            expect(after.text).not.toContain('the price per person goes to');

            const cloud = await request(app)
                .get('/cloud')
                .set('Host', 'tududi.com');
            expect(cloud.text).toContain('€70');
            expect(cloud.text).not.toMatch(/€5\D|€50\D/);
        } finally {
            config.landing.pricing.next = next;
        }
    });

    it('leaves self-hosting out of the page', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.text).not.toContain('id="self-host"');
        expect(res.text).not.toContain('href="#self-host"');
        expect(res.text).not.toContain('docker pull chrisvel/tududi:latest');
        expect(res.text).not.toContain('id="faq-requirements"');
        expect(res.text).not.toContain('Prefer to run it on your own server?');

        const pricing = res.text.slice(res.text.indexOf('id="pricing"'));
        expect(pricing).not.toContain(
            'tududi is open source and can be run on your own server'
        );
        expect(pricing).not.toContain('Self-host (advanced)');
    });

    it('shows the building and sharing before any feature', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const sharing = res.text.indexOf('<section id="sharing"');
        expect(sharing).toBeGreaterThan(-1);
        expect(res.text.indexOf('data-set="view:projects"')).toBeLessThan(
            sharing
        );
        expect(sharing).toBeLessThan(res.text.indexOf('<section id="plan"'));
        expect(res.text).toContain('Share one project');
    });

    it('keeps self-hosting out of the FAQ', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.text).not.toContain('Is tududi really free?');
        expect(res.text).not.toContain(
            'Why pay for Cloud when self-hosting is free?'
        );
        expect(res.text).not.toContain(
            'The free way to use tududi is to run it on your own server'
        );
        expect(res.text).toContain('id="faq-trust"');
        expect(res.text).toContain('Can I trust you with my data?');
    });

    it('quotes a 14-day money-back guarantee and no AI credit count', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.text).toContain('14-day money-back guarantee');
        expect(res.text).not.toContain('30-day');
        expect(res.text).not.toMatch(/AI credits/i);
        const pricing = res.text.slice(
            res.text.indexOf('id="pricing"'),
            res.text.indexOf('class="compare')
        );
        expect(pricing).toContain(
            'AI day planning, calendar feeds and CalDAV sync'
        );
    });

    it('walks through capture, planning and Today before the feature list', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const planAt = res.text.indexOf('id="plan"');
        expect(planAt).toBeGreaterThan(-1);
        expect(planAt).toBeLessThan(res.text.indexOf('id="features"'));

        const section = res.text.slice(
            planAt,
            res.text.indexOf('</section>', planAt)
        );
        ['capture-close.webp', 'plan-light.png', 'today-light.png'].forEach(
            (img) =>
                expect(section).toContain(`/landing-assets/screenshots/${img}`)
        );
        expect(section).toContain('Plan my day, with AI');

        const nav = res.text.slice(
            res.text.indexOf('<div class="nav-wrap">'),
            res.text.indexOf('<section class="hero"')
        );
        const desktop = nav.slice(0, nav.indexOf('id="nav-mobile"'));
        const mobile = nav.slice(nav.indexOf('id="nav-mobile"'));
        expect(desktop.match(/href="#plan"/g)).toHaveLength(1);
        expect(mobile.match(/href="#plan"/g)).toHaveLength(1);
    });

    it('lists every feature in four groups, capture and planning first', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const at = res.text.indexOf('<section id="features"');
        const section = res.text.slice(at, res.text.indexOf('</section>', at));
        const total = Object.keys(
            require('../../modules/landing/locales/en/landing.json').features
                .cards
        ).length;
        expect(section.match(/class="feature"/g)).toHaveLength(total);
        expect(section).toContain(`All ${total} features are in every plan.`);
        expect(section.match(/data-show="features:/g)).toHaveLength(4);
        const first = section.slice(
            section.indexOf('data-show="features:capture"'),
            section.indexOf('data-show="features:whole"')
        );
        expect(first).toContain('One box for everything');
        expect(first).toContain('Plan my day');
        expect(first).toContain('Today with your calendar');
    });

    it('plays the hero loop with the still as its poster', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.text).toContain(
            'src="/landing-assets/screenshots/hero.mp4"'
        );
        expect(res.text).toContain(
            'poster="/landing-assets/screenshots/hero-light.png"'
        );
        expect(res.text).toContain('prefers-reduced-motion: reduce');
        const video = await request(app)
            .get('/landing-assets/screenshots/hero.mp4')
            .set('Host', 'tududi.com');
        expect(video.status).toBe(200);
        expect(video.headers['content-type']).toMatch(/video\/mp4/);
    });

    it('serves the picture behind every feature that has one', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const shots = [
            ...res.text.matchAll(
                /data-shot="(\/landing-assets\/screenshots\/features\/[^"]+)"/g
            ),
        ].map((m) => m[1]);
        expect(shots.length).toBeGreaterThanOrEqual(18);
        for (const src of new Set(shots)) {
            const img = await request(app).get(src).set('Host', 'tududi.com');
            expect(img.status).toBe(200);
        }
    });

    it('has no Resources menu in the nav or the footer', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.text).not.toContain('>Resources<');
        expect(res.text).not.toContain(
            'https://docs.tududi.com" class="nav-link"'
        );
        expect(res.text).not.toContain('github.com/users/chrisvel/projects/2');
    });

    it('serves the new screenshots', async () => {
        for (const img of [
            'capture-close.webp',
            'plan-light.png',
            'today-light.png',
        ]) {
            const res = await request(app)
                .get(`/landing-assets/screenshots/${img}`)
                .set('Host', 'tududi.com');
            expect(res.status).toBe(200);
        }
    });

    it('compares Cloud with Todoist, TickTick and Notion, not self-hosting', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const at = res.text.indexOf('<table class="compare">');
        expect(at).toBeGreaterThan(-1);
        const table = res.text.slice(
            at,
            res.text.indexOf('compare-footnote', at)
        );
        [
            'tududi Cloud',
            'Todoist Pro',
            'TickTick Premium',
            'Notion Plus',
        ].forEach((vendor) => expect(table).toContain(vendor));
        expect(table).not.toContain('Self-host');
        ['Eisenhower matrix', 'CalDAV task sync'].forEach((row) =>
            expect(table).toContain(row)
        );
        // Telegram is opt-in and off by default, so it is not a selling point.
        expect(table).not.toContain('Telegram');
        expect(res.text).toContain('from their public pricing pages');
    });

    it('shows no MCP config code and no Daily Brief', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.text).not.toContain('mcpServers');
        expect(res.text).not.toContain('claude_desktop_config.json');
        expect(res.text).not.toContain('Daily Brief');
    });

    it('keeps the footer brand free of open source wording', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const brandStart = res.text.indexOf('<div class="footer-brand">');
        const brand = res.text.slice(
            brandStart,
            res.text.indexOf('</div>', brandStart)
        );
        expect(brand).not.toMatch(/open|github/i);
        expect(res.text).toContain('href="/contact"');
    });

    it('has one price card, and it owns the register link', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const pricing = res.text.slice(
            res.text.indexOf('<section id="pricing"'),
            res.text.indexOf('<section id="faq"')
        );
        expect(pricing).toContain('https://app.tududi.com/register');
        expect(pricing.match(/class="price-card"/g)).toHaveLength(1);
    });

    it('gives every FAQ answer an anchor inside one of the groups', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        const faq = res.text.slice(res.text.indexOf('<section id="faq"'));
        for (const id of [
            'faq-trust',
            'faq-commercial-use',
            'faq-free-plan',
            'faq-mcp',
        ]) {
            expect(faq).toContain(`id="${id}"`);
        }
        expect(faq.match(/data-show="ask:/g)).toHaveLength(4);
    });

    it('offers the trial everywhere it sells Cloud once trials are on', async () => {
        const hosted = getConfig().hosted;
        const saved = { enabled: hosted.enabled, trialDays: hosted.trialDays };
        hosted.enabled = true;
        hosted.trialDays = 7;
        try {
            const res = await request(app).get('/').set('Host', 'tududi.com');
            const heroOpen = res.text.indexOf('<section class="hero"');
            const hero = res.text.slice(
                heroOpen,
                res.text.indexOf('</section>', heroOpen)
            );
            expect(hero).toContain('Start free');
            expect(hero).toContain(
                'Free for 7 days, no card needed. Then €5 a month'
            );
            expect(res.text).toContain('7-day free trial, no card needed');
            expect(res.text).not.toContain('no trial clock');
            expect(res.text).toContain(
                'The trial includes the AI assistant with a smaller allowance'
            );
            const closingOpen = res.text.indexOf('<section class="closing"');
            const closing = res.text.slice(
                closingOpen,
                res.text.indexOf('</section>', closingOpen)
            );
            expect(closing).toContain('Try it free for 7 days');
            expect(closing).toContain('Start free');
            expect(res.text).toContain('Trial and work use');

            const cloud = await request(app)
                .get('/cloud')
                .set('Host', 'tududi.com');
            expect(cloud.text).toContain('Try it free for 7 days');
            expect(cloud.text).toContain(
                'The trial includes the AI assistant with a smaller allowance'
            );

            const terms = await request(app)
                .get('/terms')
                .set('Host', 'tududi.com');
            expect(terms.text).toContain('free trial of 7 days');
            expect(terms.text).toContain('one member you can add');
            const privacy = await request(app)
                .get('/privacy')
                .set('Host', 'tududi.com');
            expect(privacy.text).toContain(
                'Trial accounts that never subscribe'
            );
        } finally {
            Object.assign(hosted, saved);
        }
    });

    it('never implies Cloud is free or has a trial while trials are off', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');

        // Scoped to where the offer is actually made. The FAQ says the words
        // "free plan" and "no card" while denying both, so asserting over the
        // whole document would fail on the honest answer.
        // End the hero at its own closing tag: slicing to the proof bar runs
        // through the comment above it, whose "no cards" is about visual style.
        const heroOpen = res.text.indexOf('<section class="hero"');
        const hero = res.text.slice(
            heroOpen,
            res.text.indexOf('</section>', heroOpen)
        );
        const pricingOpen = res.text.indexOf('<section id="pricing"');
        const cloudCard = res.text.slice(
            pricingOpen,
            res.text.indexOf('class="fineprint"', pricingOpen)
        );
        [hero, cloudCard].forEach((region) => {
            expect(region).not.toMatch(/free (account|plan|tier|trial)/i);
            expect(region).not.toMatch(/start free|\bno card\b/i);
        });

        // The price is on the card, and the FAQ answers the question head on.
        expect(cloudCard).toMatch(/€5/);
        expect(cloudCard).toMatch(/€50/);
        expect(res.text).toContain('Is there a free plan or a trial');
        expect(res.text).not.toContain('The trial includes the AI assistant');
        expect(res.text).not.toContain('Start free');
        expect(res.text).not.toContain('Trial and work use');

        // Nothing on the page offers a free self-hosted way round the price.
        expect(res.text).not.toMatch(/free, if you run the server yourself/i);
        expect(res.text).not.toContain('can be run on your own server');
    });

    it('sells no Business Licence anywhere on the page', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');

        // The card, the comparison footnote and the footer link all went
        // together: a lone "Business licence" link under a page that no longer
        // offers one reads as something half-deleted.
        expect(res.text).not.toMatch(/business licence/i);
        expect(res.text).not.toContain('licensing@tududi.com');

        // The question it existed to answer is still answered, in the FAQ.
        expect(res.text).toContain('Can I use tududi at work');
        expect(res.text).toMatch(/MIT licence permits commercial use/);
    });

    describe('legal pages', () => {
        it.each([
            ['/terms', 'Terms of Service'],
            ['/privacy', 'Privacy Policy'],
            ['/refunds', 'Refund Policy'],
        ])('serves %s on the landing host', async (url, title) => {
            const res = await request(app).get(url).set('Host', 'tududi.com');
            expect(res.status).toBe(200);
            expect(res.text).toContain(`<h1>${title}</h1>`);
            expect(res.text).toContain(
                `rel="canonical" href="https://tududi.com${url}"`
            );
            expect(res.text).toContain('<article lang="en"');
            expect(res.text).toContain('mailto:info@tududi.com');
            expect(res.headers['content-security-policy']).toBeDefined();
        });

        it('keeps the document English but the chrome in the visitor language, without changing it', async () => {
            const res = await request(app)
                .get('/privacy')
                .set('Host', 'tududi.com')
                .set('Cookie', 'tududi_lang=de');
            expect(res.status).toBe(200);
            expect(res.text).toContain('<html lang="de"');
            expect(res.text).toContain('<h1>Privacy Policy</h1>');
            expect(res.headers['set-cookie']).toBeUndefined();
        });

        it('links every legal page from the footer', async () => {
            const res = await request(app).get('/fr').set('Host', 'tududi.com');
            expect(res.text).toContain('href="/terms"');
            expect(res.text).toContain('href="/privacy"');
            expect(res.text).toContain('href="/refunds"');
            expect(res.text).toContain('Confidentialité');
        });

        it('leaves /terms on the app host to the app', async () => {
            const res = await request(app)
                .get('/terms')
                .set('Host', 'app.tududi.com');
            expect(res.text).not.toContain('<h1>Terms of Service</h1>');
        });
    });

    it('sends /cloud on the app host to the app, not the marketing page', async () => {
        const res = await request(app)
            .get('/cloud')
            .set('Host', 'app.tududi.com');
        expect(res.text).toContain('<div id="root"');
    });

    describe('the release-notes signup', () => {
        const { WaitlistSubscriber } = require('../../models');

        it('stores an address and answers the same way twice', async () => {
            const email = `wait_${Date.now()}@tududi-test.dev`;
            const first = await request(app)
                .post('/waitlist')
                .set('Host', 'tududi.com')
                .type('form')
                .send({ email, source: 'hero', locale: 'en' });
            expect(first.status).toBe(303);
            expect(first.headers.location).toBe('/?joined=1#waitlist');

            const row = await WaitlistSubscriber.findOne({ where: { email } });
            expect(row.source).toBe('hero');
            expect(row.submission_count).toBe(1);

            // A second go looks identical from outside, so the form cannot
            // be used to test whether an address is already on the list.
            const again = await request(app)
                .post('/waitlist')
                .set('Host', 'tududi.com')
                .type('form')
                .send({ email, source: 'footer', locale: 'en' });
            expect(again.status).toBe(303);
            expect(again.headers.location).toBe(first.headers.location);
            await row.reload();
            expect(row.submission_count).toBe(2);
            expect(await WaitlistSubscriber.count({ where: { email } })).toBe(
                1
            );
        });

        it('lower-cases the address and comes back in the visitor locale', async () => {
            const email = `MiXeD_${Date.now()}@Tududi-Test.DEV`;
            const res = await request(app)
                .post('/waitlist')
                .set('Host', 'tududi.com')
                .type('form')
                .send({ email, source: 'waitlist', locale: 'fr' });
            expect(res.headers.location).toBe('/fr?joined=1#waitlist');
            expect(
                await WaitlistSubscriber.findOne({
                    where: { email: email.toLowerCase() },
                })
            ).not.toBeNull();
        });

        it('says the same thing for a malformed address and stores nothing', async () => {
            const before = await WaitlistSubscriber.count();
            const res = await request(app)
                .post('/waitlist')
                .set('Host', 'tududi.com')
                .type('form')
                .send({ email: 'not-an-email', source: 'hero' });
            expect(res.status).toBe(303);
            expect(res.headers.location).toBe('/?joined=1#waitlist');
            expect(await WaitlistSubscriber.count()).toBe(before);
        });

        it('shows the confirmation instead of the form after joining', async () => {
            const res = await request(app)
                .get('/?joined=1')
                .set('Host', 'tududi.com');
            expect(res.text).toContain('data-testid="waitlist-joined"');
            // The section's own form is replaced by the confirmation; the
            // footer signup stays, so look for that form specifically.
            expect(res.text).not.toContain('value="waitlist"');
        });

        it('is not reachable on the app host', async () => {
            const res = await request(app)
                .post('/waitlist')
                .set('Host', 'app.tududi.com')
                .type('form')
                .send({ email: 'x@tududi-test.dev' });
            expect(res.status).not.toBe(303);
        });

        it('trips the honeypot without showing it', async () => {
            const email = `hp_${Date.now()}@tududi-test.dev`;
            const res = await request(app)
                .post('/waitlist')
                .set('Host', 'tududi.com')
                .type('form')
                .send({
                    email,
                    source: 'hero',
                    locale: 'en',
                    company: 'Acme Bots',
                });
            // Looks exactly like a real signup from the outside.
            expect(res.status).toBe(303);
            expect(res.headers.location).toBe('/?joined=1#waitlist');
            expect(await WaitlistSubscriber.count({ where: { email } })).toBe(
                0
            );
        });

        describe('with the mail server check on', () => {
            const dns = require('dns');
            let mx;

            beforeEach(() => {
                config.waitlist.mxCheck = true;
                mx = jest.spyOn(dns.promises.Resolver.prototype, 'resolveMx');
            });

            afterEach(() => {
                config.waitlist.mxCheck = false;
                jest.restoreAllMocks();
            });

            it('stores an address whose domain takes mail', async () => {
                mx.mockResolvedValue([{ exchange: 'mx.tududi-test.dev' }]);
                const email = `mx_${Date.now()}@tududi-test.dev`;
                await request(app)
                    .post('/waitlist')
                    .set('Host', 'tududi.com')
                    .type('form')
                    .send({ email, source: 'footer' });
                expect(
                    await WaitlistSubscriber.count({ where: { email } })
                ).toBe(1);
            });

            it('says the same thing but stores nothing for a domain with no mail', async () => {
                mx.mockResolvedValue([{ exchange: '' }]);
                const email = `nomx_${Date.now()}@tududi-test.dev`;
                const res = await request(app)
                    .post('/waitlist')
                    .set('Host', 'tududi.com')
                    .type('form')
                    .send({ email, source: 'footer' });
                expect(res.status).toBe(303);
                expect(res.headers.location).toBe('/?joined=1#waitlist');
                expect(
                    await WaitlistSubscriber.count({ where: { email } })
                ).toBe(0);
            });
        });

        describe('rate limiting', () => {
            const originalEnabled = config.rateLimiting.enabled;
            beforeAll(() => {
                config.rateLimiting.enabled = true;
            });
            afterAll(() => {
                config.rateLimiting.enabled = originalEnabled;
            });

            it('stops taking new addresses past the per-IP limit, without saying so', async () => {
                const { max } = config.rateLimiting.waitlist;
                for (let i = 0; i < max; i++) {
                    const res = await request(app)
                        .post('/waitlist')
                        .set('Host', 'tududi.com')
                        .type('form')
                        .send({
                            email: `rl_${Date.now()}_${i}@tududi-test.dev`,
                            source: 'hero',
                        });
                    expect(res.status).toBe(303);
                }

                const overflowEmail = `rl_over_${Date.now()}@tududi-test.dev`;
                const res = await request(app)
                    .post('/waitlist')
                    .set('Host', 'tududi.com')
                    .type('form')
                    .send({ email: overflowEmail, source: 'hero' });
                // Same redirect a real signup gets: status alone can't tell
                // "throttled" apart from "accepted", by design.
                expect(res.status).toBe(303);
                expect(res.headers.location).toBe('/?joined=1#waitlist');
                expect(
                    await WaitlistSubscriber.count({
                        where: { email: overflowEmail },
                    })
                ).toBe(0);
            });
        });
    });

    describe('the contact form', () => {
        const emailService = require('../../services/emailService');
        let send;

        beforeEach(() => {
            send = jest
                .spyOn(emailService, 'sendEmail')
                .mockResolvedValue({ success: true });
        });

        afterEach(() => send.mockRestore());

        const post = (body) =>
            request(app)
                .post('/contact')
                .set('Host', 'tududi.com')
                .type('form')
                .send(body);

        it('serves the form on the landing host', async () => {
            const res = await request(app)
                .get('/contact')
                .set('Host', 'tududi.com');
            expect(res.status).toBe(200);
            expect(res.text).toContain('action="/contact"');
            expect(res.text).toContain('name="message"');
            expect(res.text).toContain('class="hp-field"');
        });

        it('mails the operator with the sender as reply-to', async () => {
            const res = await post({
                name: 'Ada\r\nBcc: x@evil.test',
                email: 'Ada@Gmail.com',
                message: 'Hello there',
            });
            expect(res.status).toBe(303);
            expect(res.headers.location).toBe('/contact?sent=1');
            expect(send).toHaveBeenCalledTimes(1);
            const mail = send.mock.calls[0][0];
            expect(mail.to).toBe('info@tududi.com');
            expect(mail.replyTo).toBe('"Ada Bcc: x@evil.test" <ada@gmail.com>');
            expect(mail.subject).not.toMatch(/[\r\n]/);
            expect(mail.text).toContain('Hello there');

            const page = await request(app)
                .get(res.headers.location)
                .set('Host', 'tududi.com');
            expect(page.text).toContain('data-testid="contact-sent"');
        });

        it('rejects a missing message or a bad address without sending', async () => {
            const noMessage = await post({
                name: 'Ada',
                email: 'ada@gmail.com',
                message: '  ',
            });
            const badEmail = await post({
                name: 'Ada',
                email: 'nope',
                message: 'Hi',
            });
            expect(noMessage.headers.location).toBe('/contact?error=invalid');
            expect(badEmail.headers.location).toBe('/contact?error=invalid');
            expect(send).not.toHaveBeenCalled();
        });

        it('says so when the mail cannot go out', async () => {
            send.mockResolvedValue({ success: false, reason: 'down' });
            const res = await post({
                name: 'Ada',
                email: 'ada@gmail.com',
                message: 'Hi',
            });
            expect(res.headers.location).toBe('/contact?error=failed');
            const page = await request(app)
                .get(res.headers.location)
                .set('Host', 'tududi.com');
            expect(page.text).toContain('mailto:info@tududi.com');
        });

        it('trips the honeypot without sending or saying so', async () => {
            const res = await post({
                company: 'Acme',
                name: 'Bot',
                email: 'bot@gmail.com',
                message: 'spam',
            });
            expect(res.headers.location).toBe('/contact?sent=1');
            expect(send).not.toHaveBeenCalled();
        });
    });

    describe('with Cloud open', () => {
        it('says what tududi is for, not that Cloud exists', async () => {
            const res = await request(app).get('/').set('Host', 'tududi.com');
            expect(res.text).toContain('Look at it by project, by week');
            expect(res.text).not.toContain('tududi Cloud is now open');
            expect(res.text).not.toContain('data-testid="cloud-open-badge"');
        });

        it('sends every Cloud call to action to registration', async () => {
            for (const path of ['/', '/cloud', '/de', '/de/cloud']) {
                const res = await request(app)
                    .get(path)
                    .set('Host', 'tududi.com');
                expect(res.text).toContain('https://app.tududi.com/register');
                expect(res.text).not.toContain('href="#waitlist"');
            }
        });

        it('has no waitlist or opening-soon copy left', async () => {
            const res = await request(app).get('/').set('Host', 'tududi.com');
            expect(res.text).not.toMatch(/opening soon|Opening in a few days/i);
            expect(res.text).not.toContain('Notify me');
            expect(res.text).not.toContain('Join the waitlist');
            expect(res.text).not.toContain('when Cloud opens');
            expect(res.text).not.toContain('value="pricing"');
        });

        it('hides the honeypot without pushing a right-to-left page wide', async () => {
            const res = await request(app).get('/ar').set('Host', 'tududi.com');
            expect(res.text).toContain('name="company"');
            expect(res.text).toContain('class="hp-field"');
            expect(res.text).not.toContain('left:-9999px');
        });

        it('offers news and updates by email in the footer', async () => {
            const res = await request(app).get('/').set('Host', 'tududi.com');
            const footer = res.text.slice(res.text.indexOf('<footer'));
            expect(footer).toContain('action="/waitlist"');
            expect(footer).toContain('No spam, unsubscribe any time.');
        });

        it('confirms a news signup, not a waitlist place', async () => {
            await request(app).get('/').set('Host', 'tududi.com');
            const res = await request(app)
                .get('/?joined=1')
                .set('Host', 'tududi.com');
            expect(res.text).toContain('data-testid="waitlist-joined"');
            expect(res.text).toContain(
                'You are subscribed. News and updates will arrive by email.'
            );
            expect(res.text).not.toContain('when tududi Cloud opens');
        });
    });

    it('serves the app on every other host', async () => {
        const res = await request(app).get('/').set('Host', 'app.tududi.com');
        expect(res.status).toBe(200);
        expect(res.text).not.toContain('landing-assets');
        expect(res.text).toContain('<div id="root"');
    });

    it('is a no-op when no landing host is configured', () => {
        const next = jest.fn();
        const middleware = hostSwitch({ hosts: [] });
        middleware({ hostname: 'tududi.com', path: '/' }, {}, next);
        expect(next).toHaveBeenCalled();
    });

    it('loads every catalog and carries the Cloud plan in each language', () => {
        expect(() => preloadCatalogs()).not.toThrow();
        LOCALE_CODES.forEach((code) => {
            const i18n = createI18n(code);
            const catalog = require(
                `../../modules/landing/locales/${code}/landing.json`
            );
            expect(catalog.pricing.plans.cloud).toBeDefined();
            expect(catalog.pricing.plans.managed).toBeUndefined();
            expect(
                i18n.tList('pricing.plans.cloud.features', {
                    proStorageGb: 5,
                })
            ).toHaveLength(6);
            expect(i18n.t('faq.items.freePlan.q')).not.toBe(
                'faq.items.freePlan.q'
            );
            ['capture', 'plan', 'today'].forEach((step) => {
                expect(catalog.plan.steps[step].title).toBeTruthy();
                expect(catalog.plan.steps[step].points).toHaveLength(3);
            });
            expect(catalog.home.sample.today).toBeTruthy();
            // The answers name tasks on the building, word for word.
            const { sample, ai } = catalog.home;
            expect(ai.answer1Html).toContain(sample.windows);
            expect(ai.answer1Html).toContain(sample.construction);
            expect(ai.answer1Html.toLowerCase()).toContain(
                sample.drawings.toLowerCase()
            );
            expect(catalog.features.cards.planMyDay.title).toBeTruthy();
            expect(catalog.features.cards.dueDates).toBeUndefined();
        });
    });
});

// The app host's robots answers only switch on with the marketing hosts, so
// a self-hosted instance is never told to hide from search.
describe('App host robots', () => {
    const config = getConfig();
    const original = { ...config.landing };

    beforeAll(() => {
        config.landing.hosts = ['tududi.com'];
        config.landing.siteUrl = 'https://tududi.com';
        config.landing.appUrl = 'https://app.tududi.com';
    });

    afterAll(() => {
        Object.assign(config.landing, original);
    });

    it('serves a plain robots.txt that lets crawlers in to see noindex', async () => {
        const res = await request(app)
            .get('/robots.txt')
            .set('Host', 'app.tududi.com');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/^text\/plain/);
        expect(res.text).toBe('User-agent: *\nAllow: /\n');
    });

    it('marks app pages, public notes and the API noindex', async () => {
        for (const path of [
            '/',
            '/today',
            '/task/abc123',
            '/public/notes/abc123',
            '/api/v1/health',
        ]) {
            const res = await request(app)
                .get(path)
                .set('Host', 'app.tududi.com');
            expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
        }
    });

    it('leaves sign-in and sign-up indexable', async () => {
        for (const path of ['/login', '/register', '/register/']) {
            const res = await request(app)
                .get(path)
                .set('Host', 'app.tududi.com');
            expect(res.headers['x-robots-tag']).toBeUndefined();
        }
    });

    it('leaves the marketing host alone', async () => {
        const res = await request(app).get('/').set('Host', 'tududi.com');
        expect(res.status).toBe(200);
        expect(res.headers['x-robots-tag']).toBeUndefined();
    });

    it('does nothing when no marketing host is configured', async () => {
        config.landing.hosts = [];
        try {
            const res = await request(app)
                .get('/today')
                .set('Host', 'app.tududi.com');
            expect(res.headers['x-robots-tag']).toBeUndefined();
        } finally {
            config.landing.hosts = ['tududi.com'];
        }
    });
});
