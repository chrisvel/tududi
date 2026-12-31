const path = require('path');
const express = require('express');
const ejs = require('ejs');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const { getPlans, TEAM_SEATS } = require('../../config/plans');
const { getConfig } = require('../../config/config');
const { logError } = require('../../services/logService');
const {
    currentPricing,
    upcomingPrice,
} = require('../../services/pricingService');
const { getStats } = require('./stats');
const waitlist = require('../../services/waitlistService');
const emailService = require('../../services/emailService');
const { renderEmail } = require('../../emails');
const { createRateLimitStore } = require('../../middleware/rateLimitStore');

// Whether to offer the demo, refreshed in the background so a page render
// never waits on a query. Null until the first check, which reads as "no".
let demoAvailable = null;
let demoCheckedAt = 0;
function demoSnapshot() {
    const demo = require('../demo/service');
    if (!demo.isDemoEnabled()) return null;
    if (Date.now() - demoCheckedAt > 60_000) {
        demoCheckedAt = Date.now();
        demo.demoStatus()
            .then((s) => {
                demoAvailable = s.available;
            })
            .catch(() => {});
    }
    return demoAvailable ? { available: true } : null;
}
const {
    DEFAULT_LOCALE,
    LANG_COOKIE,
    LANG_COOKIE_MAX_AGE,
    LOCALES,
    LOCALE_CODES,
    isSupportedLocale,
    createI18n,
    parseCookies,
    localePath,
    makeLocaleUrl,
    jsonForScript,
} = require('./i18n');

const TEMPLATE = path.join(__dirname, 'views', 'landing.ejs');
const PUBLIC_DIR = path.join(__dirname, 'public');
const RENDER_TTL_MS = 6 * 60 * 60 * 1000;

// Quoted in the proof bar, the AI lede and the meta description. One
// constant so the three can never disagree.
const MCP_TOOL_COUNT = 59;

// Private reporting on GitHub, the same channel SECURITY.md names.
const SECURITY_CONTACT_URL =
    'https://github.com/chrisvel/tududi/security/advisories/new';
const SECURITY_POLICY_URL =
    'https://github.com/chrisvel/tududi/blob/main/SECURITY.md';
const SECURITY_TXT_TTL_MS = 180 * 24 * 60 * 60 * 1000;

// The facts the legal pages are written around. Kept here rather than in the
// templates so a change of host, provider or backup schedule is one edit, and
// LEGAL_UPDATED moves with it.
const LEGAL_UPDATED = '5 October 2026';
const LEGAL_OPERATOR = {
    name: 'Chris Veleris',
    location: 'an individual based in Greece',
    country: 'Greece',
    email: 'info@tududi.com',
    host: 'Vultr',
    hostRegion: '',
    aiProvider: 'Our AI model provider',
    backupDays: 30,
    dpaName: 'Hellenic Data Protection Authority',
    dpaUrl: 'https://www.dpa.gr/en',
};
const LEGAL_DOCS = [
    {
        slug: 'terms',
        title: 'Terms of Service',
        description: 'The terms for using tududi Cloud and tududi.com.',
    },
    {
        slug: 'privacy',
        title: 'Privacy Policy',
        description:
            'What personal data tududi Cloud collects, why, and your rights.',
    },
    {
        slug: 'refunds',
        title: 'Refund Policy',
        description: 'Money-back and refund terms for tududi Cloud.',
    },
];

// Google Analytics, loaded only after the visitor consents, and DYNETEQ
// stats need hosts the app's own policy has no reason to allow, so the
// marketing responses carry their own policy in place of helmet's. Every form on the page posts back
// here, hence the bare 'self' form-action.
function buildCsp() {
    return [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://dyneteq.com",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "img-src 'self' data: https:",
        "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://dyneteq.com",
        "form-action 'self'",
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'self'",
    ].join('; ');
}

// Per-IP limit on the waitlist post, backed by the same persistent store the
// rest of the app's rate limiters use so it survives restarts and holds
// across processes. Kept local to this file rather than in
// middleware/rateLimiter.js because its handler needs this route's own
// redirect, not a JSON error body: a request over the limit gets the exact
// same "you're on the list" redirect a real signup gets, just without a row
// to show for it, so a script hammering the form never learns it's being
// throttled (the same rule the capture handler below follows).
function buildWaitlistLimiter() {
    const { rateLimiting } = getConfig();
    return rateLimit({
        store: createRateLimitStore('waitlist'),
        windowMs: rateLimiting.waitlist.windowMs,
        max: rateLimiting.waitlist.max,
        standardHeaders: true,
        legacyHeaders: false,
        skip: () => !rateLimiting.enabled,
        keyGenerator: (req) => ipKeyGenerator(req.ip),
        handler: (req, res) => {
            const locale = isSupportedLocale(req.body?.locale)
                ? req.body.locale
                : DEFAULT_LOCALE;
            res.redirect(303, `${localePath(locale)}?joined=1#waitlist`);
        },
    });
}

// Same per-IP window as the waitlist, in its own bucket so a visitor who
// just subscribed can still write in. Over the limit, the sender sees the
// same "message sent" page and nothing goes out, the waitlist's rule again.
function buildContactLimiter() {
    const { rateLimiting } = getConfig();
    return rateLimit({
        store: createRateLimitStore('contact'),
        windowMs: rateLimiting.waitlist.windowMs,
        max: rateLimiting.waitlist.max,
        standardHeaders: true,
        legacyHeaders: false,
        skip: () => !rateLimiting.enabled,
        keyGenerator: (req) => ipKeyGenerator(req.ip),
        handler: (req, res) => res.redirect(303, '/contact?sent=1'),
    });
}

const CONTACT_LIMITS = { name: 100, message: 5000 };

function xmlEscape(value) {
    return String(value).replace(
        /[&<>"']/g,
        (c) =>
            ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&apos;',
            })[c]
    );
}

// The first path segment of every route in the frontend router
// (frontend/App.tsx), plus the folders the app's static files are served
// from. Only these are sent on to the app host, so old shared links such as
// /task/:uid keep working while a mistyped or invented URL on the marketing
// host gets a real 404 instead of a redirect to the app shell. Add a
// segment here when a new top-level route is added to the app.
const APP_SEGMENTS = new Set([
    'about',
    'admin',
    'area',
    'areas',
    'auth',
    'backup',
    'blog',
    'boards',
    'calendar',
    'demo',
    'eisenhower',
    'everyone',
    'forgot-password',
    'goal',
    'goals',
    'groups',
    'habit',
    'habits',
    'inbox',
    'insights',
    'kanban',
    'login',
    'note',
    'notes',
    'people',
    'person',
    'profile',
    'project',
    'projects',
    'public',
    'register',
    'reset-password',
    'sign-in-link',
    'subscription',
    'tag',
    'tags',
    'task',
    'tasks',
    'templates',
    'today',
    'today_legacy',
    'upcoming',
    'views',
    'welcome',
    // Static folders
    'backgrounds',
    'banners',
    'fonts',
    'locales',
]);

// Root-level files the app serves: bundles, icons, the manifest and sw.js.
const APP_FILE = /^\/[^/]+\.(js|css|map|json|ico|png|svg|jpe?g|gif|webp)$/;

function isAppPath(urlPath) {
    return APP_SEGMENTS.has(urlPath.split('/')[1]) || APP_FILE.test(urlPath);
}

// The chrome follows the remembered language without setting it, the same
// as the legal pages.
function rememberedLocale(req) {
    const remembered = parseCookies(req.headers.cookie)[LANG_COOKIE];
    return isSupportedLocale(remembered) ? remembered : DEFAULT_LOCALE;
}

function createLandingRouter(landing) {
    const router = express.Router();
    const siteOrigin = landing.siteUrl;
    const localeUrl = makeLocaleUrl(siteOrigin);
    const appUrl = landing.appUrl.replace(/\/$/, '');
    const csp = buildCsp();
    const waitlistLimiter = buildWaitlistLimiter();
    const contactLimiter = buildContactLimiter();
    const cacheRenders = process.env.NODE_ENV === 'production';
    const rendered = new Map();
    const secureCookie = /^https:/.test(siteOrigin);

    // Whole-unit price with the right symbol for the configured currency,
    // so changing TUDUDI_PRICING_JSON's currency changes every price on the
    // page rather than leaving a dollar sign in front of euros.
    // Days of free trial a new Cloud account gets, or 0. The pages only
    // mention a trial when this instance actually starts one, so the copy can
    // never run ahead of the TUDUDI_TRIAL_DAYS switch.
    const cloudTrialDays = () => {
        const hosted = getConfig().hosted || {};
        return hosted.enabled === true && hosted.trialDays > 0
            ? hosted.trialDays
            : 0;
    };

    const money = (amount) =>
        new Intl.NumberFormat('en', {
            style: 'currency',
            currency: landing.pricing.currency || 'USD',
            maximumFractionDigits: 0,
        }).format(amount);

    // A decided price rise (config pricing.next), announced under the
    // pricing cards until the day it starts. Null once it has started.
    const nextPriceFor = (locale) => {
        const next = upcomingPrice(landing.pricing);
        if (!next) return null;
        return {
            // Day before month in English too: the prices are in euros.
            date: new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
            }).format(next.from),
            monthly: money(next.monthly),
            annual: money(next.annual),
        };
    };

    // Absolute URL of one page in one locale: '/', '/fr', '/cloud',
    // '/fr/cloud'. localeUrl alone cannot build the sub-pages, since it
    // returns a bare origin for English and no trailing slash for the rest.
    const pageUrl = (locale, suffix = '') =>
        `${siteOrigin.replace(/\/$/, '')}${localePath(locale, suffix)}`;

    async function renderPage(req, res, locale, template, extra = {}) {
        res.cookie(LANG_COOKIE, locale, {
            maxAge: LANG_COOKIE_MAX_AGE,
            httpOnly: true,
            sameSite: 'lax',
            secure: secureCookie,
            path: '/',
        });
        res.setHeader('Content-Security-Policy', csp);
        res.setHeader('Cache-Control', 'public, max-age=300');

        const stats = getStats();
        const i18n = createI18n(locale);
        const plans = getPlans();
        const html = await ejs.renderFile(
            path.join(__dirname, 'views', template),
            {
                i18n,
                locales: LOCALES,
                pricing: currentPricing(landing.pricing),
                // Paid plan only. The free limits in config/plans.js are an
                // internal account state, not something Cloud is sold on, and
                // passing them here once led to a homepage advertising a free
                // tier that does not exist.
                plans: {
                    proStorageGb: Math.round(
                        plans.pro.limits.storage_mb / 1000
                    ),
                    teamSeats: TEAM_SEATS,
                },
                nextPrice: nextPriceFor(locale),
                trialDays: cloudTrialDays(),
                appUrl,
                siteOrigin: siteOrigin.replace(/\/$/, ''),
                blogUrl: landing.blogUrl,
                githubStars: stats.githubStars,
                dockerPulls: stats.dockerPulls,
                discordMembers: stats.discordMembers,
                demo: demoSnapshot(),
                mcpToolCount: MCP_TOOL_COUNT,
                localePath,
                localeUrl,
                pageUrl,
                money,
                jsonForScript,
                joined: req.query.joined === '1',
                ...extra,
            },
            { cache: cacheRenders, rmWhitespace: false }
        );
        res.type('html').send(html);
    }

    async function renderLanding(req, res, locale) {
        // Remember the choice so a later bare '/' lands where the visitor
        // left off. Set on English too, otherwise switching back never sticks.
        res.cookie(LANG_COOKIE, locale, {
            maxAge: LANG_COOKIE_MAX_AGE,
            httpOnly: true,
            sameSite: 'lax',
            secure: secureCookie,
            path: '/',
        });
        res.setHeader('Content-Security-Policy', csp);
        res.setHeader('Cache-Control', 'public, max-age=300');

        const stats = getStats();
        const pricing = currentPricing(landing.pricing);
        // The price is in the key so a render cached before a price rise is
        // not served after it.
        const cacheKey = `${locale}:${pricing.monthly}:${pricing.annual}:${stats.githubStars}:${stats.dockerPulls}:${stats.discordMembers}`;
        // A cached render is the page without the thank-you, so the visitor
        // who just left their address must not be served one.
        const cached = req.query.joined ? null : rendered.get(cacheKey);
        if (cached && Date.now() - cached.at < RENDER_TTL_MS) {
            return res.type('html').send(cached.html);
        }

        const i18n = createI18n(locale);
        const plans = getPlans();
        const html = await ejs.renderFile(
            TEMPLATE,
            {
                i18n,
                locales: LOCALES,
                pricing,
                // Paid plan only. The free limits in config/plans.js are an
                // internal account state, not something Cloud is sold on, and
                // passing them here once led to a homepage advertising a free
                // tier that does not exist.
                plans: {
                    proStorageGb: Math.round(
                        plans.pro.limits.storage_mb / 1000
                    ),
                    teamSeats: TEAM_SEATS,
                },
                nextPrice: nextPriceFor(locale),
                trialDays: cloudTrialDays(),
                appUrl,
                siteOrigin: siteOrigin.replace(/\/$/, ''),
                blogUrl: landing.blogUrl,
                githubStars: stats.githubStars,
                dockerPulls: stats.dockerPulls,
                discordMembers: stats.discordMembers,
                demo: demoSnapshot(),
                mcpToolCount: MCP_TOOL_COUNT,
                canonicalUrl: localeUrl(locale),
                localePath,
                localeUrl,
                pageUrl,
                money,
                jsonForScript,
                joined: req.query.joined === '1',
            },
            { cache: cacheRenders, rmWhitespace: false }
        );
        if (cacheRenders && !req.query.joined)
            rendered.set(cacheKey, { html, at: Date.now() });
        res.type('html').send(html);
    }

    // Answered here rather than falling through to the app-host redirect:
    // that sent crawlers to app.tududi.com/robots.txt, which is the SPA's
    // HTML. X's crawler reads robots.txt before fetching a card's image, and
    // without a usable one shared links got no card.
    router.get('/robots.txt', (req, res) => {
        res.type('text/plain').send(
            `User-agent: *\nAllow: /\n\nSitemap: ${siteOrigin.replace(/\/$/, '')}/sitemap.xml\n`
        );
    });

    // Where to report a vulnerability (RFC 9116). Expires is required there
    // and should be under a year away, so it moves with the clock instead of
    // going stale in a static file.
    router.get('/.well-known/security.txt', (req, res) => {
        const expires = new Date(Date.now() + SECURITY_TXT_TTL_MS);
        res.type('text/plain').send(
            [
                `Contact: ${SECURITY_CONTACT_URL}`,
                `Expires: ${expires.toISOString()}`,
                'Preferred-Languages: en, el',
                `Canonical: ${siteOrigin.replace(/\/$/, '')}/.well-known/security.txt`,
                `Policy: ${SECURITY_POLICY_URL}`,
                '',
            ].join('\n')
        );
    });

    // Literal paths rather than '/:lang', so nothing outside this list is
    // ever answered with the marketing page.
    const landingPaths = [
        '/',
        ...LOCALE_CODES.filter((c) => c !== DEFAULT_LOCALE).map((c) => `/${c}`),
    ];

    router.get(landingPaths, (req, res, next) => {
        const pathLocale = req.path.replace(/^\/|\/$/g, '');

        if (pathLocale === '') {
            // '?hl=' is the escape hatch the switcher's English entry uses:
            // without it a visitor holding a 'de' cookie could never get
            // back to English.
            const override =
                typeof req.query.hl === 'string' ? req.query.hl : null;
            if (override !== null) {
                const forced = isSupportedLocale(override)
                    ? override
                    : DEFAULT_LOCALE;
                if (forced !== DEFAULT_LOCALE)
                    return res.redirect(302, `/${forced}`);
                return renderLanding(req, res, DEFAULT_LOCALE).catch(next);
            }
            // Cookie only, never Accept-Language: '/' is the canonical
            // English URL and shared links must not change language based on
            // who opens them.
            const remembered = parseCookies(req.headers.cookie)[LANG_COOKIE];
            if (
                isSupportedLocale(remembered) &&
                remembered !== DEFAULT_LOCALE
            ) {
                res.set('Vary', 'Cookie');
                return res.redirect(302, `/${remembered}`);
            }
            return renderLanding(req, res, DEFAULT_LOCALE).catch(next);
        }

        if (req.path.endsWith('/')) return res.redirect(301, `/${pathLocale}`);
        return renderLanding(req, res, pathLocale).catch(next);
    });

    // Waitlist capture. A plain form post on the marketing host itself, so
    // it needs no JavaScript, no CORS and no CSRF token: there is no session
    // here to ride on. The answer is always the same page with ?joined=1,
    // whether the address was new, already on the list or refused, so the
    // form cannot be used to find out who has signed up.
    const waitlistBody = express.urlencoded({ extended: false, limit: '4kb' });
    const WAITLIST_SOURCES = new Set([
        'hero',
        'waitlist',
        'footer',
        'cloud',
        'pricing',
    ]);

    router.post(
        '/waitlist',
        waitlistBody,
        waitlistLimiter,
        async (req, res) => {
            const locale = isSupportedLocale(req.body?.locale)
                ? req.body.locale
                : DEFAULT_LOCALE;
            const back = `${localePath(locale)}?joined=1#waitlist`;
            const source = WAITLIST_SOURCES.has(req.body?.source)
                ? req.body.source
                : 'unknown';

            // A bait field no real visitor sees or fills; a script that fills
            // every input in the form trips it. Same "always looks like
            // success" rule as the limiter above: skip the capture, not the
            // redirect.
            const honeypot =
                typeof req.body?.company === 'string'
                    ? req.body.company.trim()
                    : '';

            if (!honeypot) {
                await waitlist.capture({
                    email: req.body?.email,
                    source,
                    locale,
                    referrer: req.get('referer'),
                    ip: req.ip,
                });
            }
            return res.redirect(303, back);
        }
    );

    // The base language lives at the root, so /en is not a real URL.
    router.get('/en', (req, res) => res.redirect(301, '/'));

    // Why the hosted option exists, and what it costs. Literal paths for
    // the same reason the landing ones are literal.
    const cloudPaths = [
        '/cloud',
        ...LOCALE_CODES.filter((c) => c !== DEFAULT_LOCALE).map(
            (c) => `/${c}/cloud`
        ),
    ];
    router.get(cloudPaths, (req, res, next) => {
        const segments = req.path.split('/').filter(Boolean);
        const locale = segments.length > 1 ? segments[0] : DEFAULT_LOCALE;
        renderPage(req, res, locale, 'cloud.ejs', {
            canonicalUrl: pageUrl(locale, '/cloud'),
        }).catch(next);
    });
    router.get('/en/cloud', (req, res) => res.redirect(301, '/cloud'));

    // Terms, privacy and refunds. English only and one URL each, so there is
    // never a question of which language version is binding. The chrome
    // follows the visitor's remembered language, but the cookie is only
    // read here, never set: opening the terms must not switch the site to
    // English.
    LEGAL_DOCS.forEach((doc) => {
        router.get(`/${doc.slug}`, (req, res, next) => {
            const remembered = parseCookies(req.headers.cookie)[LANG_COOKIE];
            const locale = isSupportedLocale(remembered)
                ? remembered
                : DEFAULT_LOCALE;
            res.setHeader('Content-Security-Policy', csp);
            res.setHeader('Cache-Control', 'public, max-age=300');
            res.set('Vary', 'Cookie');
            ejs.renderFile(
                path.join(__dirname, 'views', 'legal.ejs'),
                {
                    i18n: createI18n(locale),
                    locales: LOCALES,
                    appUrl,
                    blogUrl: landing.blogUrl,
                    demo: demoSnapshot(),
                    localePath,
                    doc,
                    legalDocs: LEGAL_DOCS,
                    legalUpdated: LEGAL_UPDATED,
                    operator: LEGAL_OPERATOR,
                    trialDays: cloudTrialDays(),
                    canonicalUrl: `${siteOrigin.replace(/\/$/, '')}/${doc.slug}`,
                },
                { cache: cacheRenders, rmWhitespace: false }
            )
                .then((html) => res.type('html').send(html))
                .catch(next);
        });
    });

    // Contact form. A plain post like the waitlist, mailed to the operator
    // with the sender as Reply-To so answering is one click. Nothing is
    // stored: if the mail cannot go out, the sender is told so and given the
    // address to write to instead, rather than a success that went nowhere.
    router.get('/contact', (req, res, next) => {
        const locale = rememberedLocale(req);
        res.setHeader('Content-Security-Policy', csp);
        res.setHeader('Cache-Control', 'no-store');
        res.set('Vary', 'Cookie');
        const status = req.query.sent === '1' ? 'sent' : req.query.error;
        ejs.renderFile(
            path.join(__dirname, 'views', 'contact.ejs'),
            {
                i18n: createI18n(locale),
                locales: LOCALES,
                appUrl,
                blogUrl: landing.blogUrl,
                demo: demoSnapshot(),
                localePath,
                operator: LEGAL_OPERATOR,
                limits: CONTACT_LIMITS,
                status: ['sent', 'invalid', 'failed'].includes(status)
                    ? status
                    : null,
                canonicalUrl: `${siteOrigin.replace(/\/$/, '')}/contact`,
            },
            { cache: cacheRenders, rmWhitespace: false }
        )
            .then((html) => res.type('html').send(html))
            .catch(next);
    });

    router.post(
        '/contact',
        express.urlencoded({ extended: false, limit: '16kb' }),
        contactLimiter,
        async (req, res) => {
            const field = (key) =>
                typeof req.body?.[key] === 'string' ? req.body[key].trim() : '';
            if (field('company')) return res.redirect(303, '/contact?sent=1');

            const name = field('name');
            const email = waitlist.normalizeEmail(field('email'));
            const message = field('message');
            if (
                !name ||
                name.length > CONTACT_LIMITS.name ||
                !waitlist.isValidEmail(email) ||
                !message ||
                message.length > CONTACT_LIMITS.message
            ) {
                return res.redirect(303, '/contact?error=invalid');
            }

            // The name goes into a header, so no line breaks survive.
            const safeName = name.replace(/[\r\n]+/g, ' ');
            const result = await emailService.sendEmail({
                to: LEGAL_OPERATOR.email,
                replyTo: `"${safeName.replace(/"/g, "'")}" <${email}>`,
                ...renderEmail('contactMessage', {
                    name: safeName,
                    email,
                    ip: req.ip,
                    message,
                }),
            });
            if (!result.success) {
                logError(
                    new Error(result.reason || 'send failed'),
                    'Contact form message was not sent'
                );
                return res.redirect(303, '/contact?error=failed');
            }
            return res.redirect(303, '/contact?sent=1');
        }
    );

    // Built from the same lists the routes above are registered from, so a
    // new page or locale lands in the sitemap without a second edit. The
    // translated pages carry the same hreflang alternates their <head> does;
    // contact and the legal pages are English only, one URL each.
    const translatedPages = [
        { paths: landingPaths, url: (locale) => localeUrl(locale) },
        { paths: cloudPaths, url: (locale) => pageUrl(locale, '/cloud') },
    ];
    const singlePages = ['/contact', ...LEGAL_DOCS.map((d) => `/${d.slug}`)];
    let sitemapXml = null;

    router.get('/sitemap.xml', (req, res) => {
        if (!sitemapXml) sitemapXml = buildSitemap();
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.type('application/xml').send(sitemapXml);
    });

    function buildSitemap() {
        const origin = siteOrigin.replace(/\/$/, '');
        const entries = [];
        translatedPages.forEach((page) => {
            const alternates = [
                ...LOCALES.map(
                    (l) =>
                        `    <xhtml:link rel="alternate" hreflang="${xmlEscape(l.htmlLang)}" href="${xmlEscape(page.url(l.code))}"/>`
                ),
                `    <xhtml:link rel="alternate" hreflang="x-default" href="${xmlEscape(page.url(DEFAULT_LOCALE))}"/>`,
            ].join('\n');
            LOCALE_CODES.forEach((code) => {
                entries.push(
                    `  <url>\n    <loc>${xmlEscape(page.url(code))}</loc>\n${alternates}\n  </url>`
                );
            });
        });
        singlePages.forEach((p) => {
            entries.push(
                `  <url>\n    <loc>${xmlEscape(`${origin}${p}`)}</loc>\n  </url>`
            );
        });
        return [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
            ...entries,
            '</urlset>',
            '',
        ].join('\n');
    }

    router.use(
        '/landing-assets',
        express.static(PUBLIC_DIR, { maxAge: '1d', index: false })
    );

    // Paths people guess or older links used. /blog goes to the blog host
    // with the post slug kept; without one, the app's own /blog answers.
    router.get('/pricing', (req, res) => res.redirect(301, '/#pricing'));
    router.get('/features', (req, res) => res.redirect(301, '/#features'));
    router.get(['/blog', '/blog/*'], (req, res, next) => {
        if (!landing.blogUrl) return next();
        const blogOrigin = landing.blogUrl.replace(/\/$/, '');
        const rest = req.originalUrl.slice('/blog'.length);
        res.redirect(
            301,
            `${blogOrigin}${rest.startsWith('/') ? '' : '/'}${rest}`
        );
    });

    // Anything left that is not an app route is a real 404, so crawlers and
    // visitors are not bounced to the app shell for a page that never was.
    router.get('*', (req, res, next) => {
        if (isAppPath(req.path)) return next();
        res.status(404);
        res.setHeader('Content-Security-Policy', csp);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Robots-Tag', 'noindex');
        res.set('Vary', 'Cookie');
        ejs.renderFile(
            path.join(__dirname, 'views', 'not-found.ejs'),
            {
                i18n: createI18n(rememberedLocale(req)),
                locales: LOCALES,
                appUrl,
                blogUrl: landing.blogUrl,
                demo: demoSnapshot(),
                localePath,
            },
            { cache: cacheRenders, rmWhitespace: false }
        )
            .then((html) => res.type('html').send(html))
            .catch(next);
    });
    return router;
}

// Splits traffic by hostname. On a marketing host the landing router
// answers, with a 404 for anything that is not an app route; app routes are
// sent to the same path on the app host, so product pages exist on exactly
// one hostname. API paths pass
// through untouched so health checks work on either name. On every other
// host, or when no marketing host is configured, this is a no-op.
//
// The host list is read on every request rather than at boot so the live
// config object can be changed under test, the way hosted mode is.
function hostSwitch(landing) {
    let router = null;

    return (req, res, next) => {
        const hosts = (landing && landing.hosts) || [];
        if (hosts.length === 0 || !hosts.includes(req.hostname)) return next();
        if (req.path.startsWith('/api/')) return next();

        if (!router) router = createLandingRouter(landing);
        router(req, res, (err) => {
            if (err) return next(err);
            if (req.method !== 'GET' && req.method !== 'HEAD') {
                return res.status(404).end();
            }
            // Same path on the app host. Resolved against the app origin and
            // checked, so a request line like "GET //evil.example" can never
            // turn this into a redirect off-site.
            const appOrigin = new URL(landing.appUrl).origin;
            let target;
            try {
                target = new URL(req.originalUrl, appOrigin);
            } catch {
                return res.status(404).end();
            }
            if (target.origin !== appOrigin) return res.status(404).end();
            res.redirect(301, target.toString());
        });
    };
}

module.exports = { createLandingRouter, hostSwitch, MCP_TOOL_COUNT };
