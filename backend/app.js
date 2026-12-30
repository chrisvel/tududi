require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const pinoHttp = require('pino-http');
const session = require('express-session');
const SequelizeStore = require('connect-session-sequelize')(session.Store);
const { sequelize } = require('./models');
const {
    initializeTelegramPolling,
} = require('./modules/telegram/telegramInitializer');
const taskScheduler = require('./modules/tasks/taskScheduler');
const { initializeEmailService } = require('./services/emailService');
const { getConfig } = require('./config/config');
const config = getConfig();
const distIndexPath = path.join(__dirname, 'dist', 'index.html');
const serveFromDist = config.production || fs.existsSync(distIndexPath);
const API_VERSION = process.env.API_VERSION || 'v1';
const API_BASE_PATH = `/api/${API_VERSION}`;

const app = express();

if (config.trustProxy !== false) {
    app.set('trust proxy', config.trustProxy);
    console.log(`[Trust Proxy] Enabled with value:`, config.trustProxy);
} else {
    console.log(`[Trust Proxy] Disabled (value: false)`);
}

console.log(`[Trust Proxy] Express setting confirmed:`, app.get('trust proxy'));

// Session store
const sessionStore = new SequelizeStore({
    db: sequelize,
});

// Browsers read a backslash in an http(s) URL as a slash, so a path like
// /\evil.example can come back in a redirect as a link to another host
// (GHSA-m2j3-rgfr-57pq). No route uses one, so refuse them outright.
app.use((req, res, next) => {
    const pathname = req.originalUrl.split('?')[0];
    if (/\\|%5c/i.test(pathname)) {
        return res.status(400).send('Bad Request');
    }
    return next();
});

// Middlewares
app.use(
    helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                // challenges.cloudflare.com is Turnstile, the captcha on the
                // public forms; harmless to allow when it is not configured
                scriptSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    "'unsafe-eval'",
                    'https://challenges.cloudflare.com',
                    // Paddle.js, the checkout overlay of hosted billing
                    'https://cdn.paddle.com',
                ],
                styleSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    'https://cdn.paddle.com',
                ],
                imgSrc: ["'self'", 'data:', 'https:'],
                connectSrc: [
                    "'self'",
                    'https://checkout-service.paddle.com',
                    'https://sandbox-checkout-service.paddle.com',
                ],
                fontSrc: ["'self'"],
                objectSrc: ["'none'"],
                mediaSrc: ["'self'"],
                // youtube-nocookie.com plays the welcome video on the
                // starter picker
                frameSrc: [
                    "'self'",
                    'https://challenges.cloudflare.com',
                    'https://www.youtube-nocookie.com',
                    'https://buy.paddle.com',
                    'https://sandbox-buy.paddle.com',
                ],
                upgradeInsecureRequests:
                    process.env.UPGRADE_INSECURE_REQUESTS === 'true'
                        ? []
                        : null,
            },
        },
        hsts:
            config.production && process.env.DISABLE_HSTS !== 'true'
                ? {
                      maxAge: 31536000,
                      includeSubDomains: true,
                      preload: true,
                  }
                : false,
    })
);
app.use(
    compression({
        filter: (req, res) => {
            if (
                req.path.startsWith('/caldav/') ||
                req.path.startsWith('/.well-known/caldav') ||
                (req.method === 'PROPFIND' &&
                    (req.path === '/' || req.path === '/principals/'))
            ) {
                return false;
            }
            return compression.filter(req, res);
        },
    })
);
// Structured request log. Health probes are skipped so a 60-second
// container healthcheck does not write a line forever.
const { logger, stripQuery } = require('./services/logService');
app.use(
    pinoHttp({
        logger,
        autoLogging: {
            ignore: (req) => /\/api(\/v\d+)?\/health(\/|$)/.test(req.url),
        },
        customLogLevel: (req, res, err) => {
            if (err || res.statusCode >= 500) return 'error';
            if (res.statusCode >= 400) return 'warn';
            return 'info';
        },
        serializers: {
            req: (req) => ({
                id: req.id,
                method: req.method,
                url: stripQuery(req.url),
                remoteAddress: req.remoteAddress,
            }),
            res: (res) => ({ statusCode: res.statusCode }),
        },
    })
);

// CORS configuration
app.use(
    cors({
        origin: config.allowedOrigins,
        credentials: true,
        methods: [
            'GET',
            'POST',
            'PUT',
            'PATCH',
            'DELETE',
            'OPTIONS',
            'PROPFIND',
            'REPORT',
        ],
        allowedHeaders: [
            'Authorization',
            'Content-Type',
            'Accept',
            'X-Requested-With',
            'x-csrf-token',
            'Depth',
            'If-Match',
            'If-None-Match',
        ],
        exposedHeaders: ['Content-Type', 'ETag', 'DAV', 'Allow'],
        maxAge: 1728000,
        preflightContinue: true,
    })
);

// Stripe webhook: raw body, before JSON parsing, sessions, CSRF and rate
// limiting. The signature is the authentication.
const billingModule = require('./modules/billing');
['/api', API_BASE_PATH].forEach((base) => {
    app.post(`${base}/billing/webhook`, billingModule.webhookHandler());
});
// Paddle's default payment link (pay an invoice, replace a failed card).
app.get('/billing/pay', billingModule.payPage);

// Body parsing (skip for CalDAV routes which need raw body access)
app.use((req, res, next) => {
    const isCalDAVPath =
        req.path.startsWith('/caldav/') ||
        req.path.startsWith('/.well-known/caldav');

    if (isCalDAVPath) {
        return next();
    }

    express.json({ limit: `${config.fileUploadLimitMB}mb` })(req, res, next);
});

app.use((req, res, next) => {
    const isCalDAVPath =
        req.path.startsWith('/caldav/') ||
        req.path.startsWith('/.well-known/caldav');

    if (isCalDAVPath) {
        return next();
    }

    express.urlencoded({
        extended: true,
        limit: `${config.fileUploadLimitMB}mb`,
    })(req, res, next);
});

// Past this point a request can be refused before its body has been read (the
// auth guard, a rate limiter, a feature gate). Ending the response then tears
// the socket down under a client that is still uploading, which reaches it as
// ECONNRESET rather than the refusal we sent - see drainRequestBody.js. It sits
// after the parsers, so a JSON or urlencoded body has already been consumed and
// the response is untouched.
const drainRequestBody = require('./middleware/drainRequestBody');
app.use(drainRequestBody({ maxBytes: config.fileUploadLimitMB * 1024 * 1024 }));

// OAuth for MCP clients: tududi's own authorization server (/oauth/*) and the
// RFC 9728 / RFC 8414 metadata documents. No session needed: the consent
// page itself is in the web app.
// Mounted on their own paths so other requests skip them without counting
// toward Express's synchronous-step limit.
const oauthRoutes = require('./modules/oauth/routes');
const { oauthLimiter } = require('./middleware/rateLimiter');
app.use('/oauth', oauthLimiter, oauthRoutes.endpoints);
app.use('/.well-known', oauthLimiter, oauthRoutes.metadata);

// Resolves the session cookie's `secure` flag. Defaults to 'auto' (express-session
// sets it based on the request's protocol, respecting `trust proxy`), so cookies are
// sent over HTTPS-only whenever the connection actually is HTTPS. COOKIE_SECURE=false
// is an explicit, documented opt-out (see backend/.env.example) for self-hosted
// deployments that run over plain HTTP with no reverse-proxy TLS termination; it is
// never the default.
// lgtm[js/clear-text-cookie] - secure defaults to 'auto'/true; COOKIE_SECURE=false
// requires explicit deployer opt-in and is logged loudly in production.
function resolveCookieSecure() {
    if (process.env.COOKIE_SECURE === 'false') {
        if (config.production) {
            console.warn(
                '[Security] COOKIE_SECURE=false in production — session cookies will be ' +
                    'sent over plain HTTP. Only use this for deployments with no TLS ' +
                    '(e.g. local networks). See backend/.env.example.'
            );
        }
        return false;
    }
    if (process.env.COOKIE_SECURE === 'true') {
        return true;
    }
    return 'auto';
}

// Session configuration
const sessionMiddleware = session({
    secret: config.secret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: resolveCookieSecure(),
        maxAge: 2592000000, // 30 days
        sameSite: 'lax',
    },
});
app.use(sessionMiddleware);

// CalDAV routes (registered after session middleware to support session-based auth for API routes)
const caldavRoutes = require('./modules/caldav/routes');
app.use(caldavRoutes);

// CSRF protection using lusca (CodeQL recommended library).
// Only applies to session-authenticated state-changing requests (POST/PUT/PATCH/DELETE).
// CSRF protects against cross-site requests that hijack an existing browser session;
// unauthenticated requests and Bearer-token requests have no session to hijack.
const lusca = require('lusca');
const { csrfMiddleware } = require('./middleware/csrf');

app.use((req, res, next) => {
    const statefulMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
    const hasSession = !!(req.session && req.session.userId);
    const isTest = process.env.NODE_ENV === 'test';

    if (!isTest && hasSession && statefulMethods.includes(req.method)) {
        return csrfMiddleware(req, res, next);
    }
    return next();
});

// Counts page views for the admin dashboard. Before the host switches so the
// marketing and blog hosts are seen too; it only looks at the finished
// response, so it cannot change what is served.
app.use(require('./services/visitService').track());

// Marketing page for the hostnames in TUDUDI_LANDING_HOSTS. A no-op unless
// that variable is set, so a self-hosted instance never sees it. It sits
// before the static handlers because the landing hosts must not serve the
// app shell at '/'.
const landingModule = require('./modules/landing');
app.use(landingModule.hostSwitch(config.landing));

// On the app host itself, once those marketing hosts are set: a plain
// robots.txt and a noindex header on everything but sign-in and sign-up.
app.use(landingModule.appHostRobots(config.landing));

// The blog at the root of the hostnames in TUDUDI_BLOG_HOSTS. Also a no-op
// unless set; it serves the app shell marked as the blog, so it sits before
// the static handlers for the same reason.
const blogModule = require('./modules/blog');
app.use(
    blogModule.hostSwitch({
        shellPath: () =>
            serveFromDist
                ? distIndexPath
                : path.join(__dirname, '../public', 'index.html'),
        cacheShell: config.production,
    })
);

// Static files. Webpack output is content-hashed, so the bundles can be
// cached for a year; the shell (index.html) and the service worker must
// always be revalidated or a deploy would never reach returning visitors.
// Translation files keep their names across releases, so they are
// revalidated too; otherwise the browser cache hides new keys.
const NEVER_CACHE = new Set(['/index.html', '/sw.js', '/manifest.json']);
if (serveFromDist) {
    app.use(
        express.static(path.join(__dirname, 'dist'), {
            index: false,
            redirect: false,
            maxAge: '1y',
            immutable: true,
            setHeaders: (res, filePath) => {
                const rel = filePath
                    .slice(path.join(__dirname, 'dist').length)
                    .replace(/\\/g, '/');
                if (NEVER_CACHE.has(rel) || rel.startsWith('/locales/')) {
                    res.setHeader('Cache-Control', 'no-cache');
                }
            },
        })
    );
} else {
    app.use(express.static('public', { redirect: false }));
}

// Serve locales
if (serveFromDist) {
    app.use(
        '/locales',
        express.static(path.join(__dirname, 'dist/locales'), {
            redirect: false,
        })
    );
} else {
    app.use(
        '/locales',
        express.static(path.join(__dirname, '../public/locales'), {
            redirect: false,
        })
    );
}

// Authentication middleware
const { requireAuth } = require('./middleware/auth');
const { requireSubscription } = require('./middleware/entitlements');
const { uploadsAccessControl } = require('./middleware/uploadsAccess');
const { INLINE_SAFE_EXTENSIONS } = require('./utils/attachment-utils');

// Serve uploaded files - requires authentication so attachments (which may
// include private task/project data) aren't readable by anyone who guesses
// or obtains a URL (GHSA-x24w-9w59-wqhq), and requires the requesting user
// to have read access to the specific task/project the file belongs to, so
// one authenticated user can't read another user's files by guessing a
// filename (GHSA-49fc-pf7x-cj8x). nosniff stops the browser from ignoring
// the declared Content-Type and guessing a different one to render.
// Files whose extension isn't in the inline-safe allowlist are forced to
// download rather than render, so a browser navigating directly to a file
// can't execute it as a top-level document - this covers any file whose
// extension predates a MIME allow-list change, regardless of what the DB
// thinks its type is (GHSA-43p8-ch4p-gqg4).
const { uploadsLimiter } = require('./middleware/rateLimiter');
const registerUploadsStatic = (basePath) => {
    app.use(
        `${basePath}/uploads`,
        uploadsLimiter,
        requireAuth,
        uploadsAccessControl,
        express.static(config.uploadPath, {
            redirect: false,
            setHeaders: (res, filePath) => {
                res.setHeader('X-Content-Type-Options', 'nosniff');
                const ext = path.extname(filePath).toLowerCase();
                if (!INLINE_SAFE_EXTENSIONS.has(ext)) {
                    res.setHeader('Content-Disposition', 'attachment');
                }
            },
        })
    );
};

registerUploadsStatic('/api');
if (API_VERSION && API_BASE_PATH !== '/api') {
    registerUploadsStatic(API_BASE_PATH);
}
const { logError } = require('./services/logService');

// Rate limiting middleware
const {
    apiLimiter,
    signInPageLimiter,
    authenticatedApiLimiter,
    bearerFailureLimiter,
} = require('./middleware/rateLimiter');

// Error handler for modular architecture
const errorHandler = require('./shared/middleware/errorHandler');

// Modular routes
const adminModule = require('./modules/admin');
const areasModule = require('./modules/areas');
const goalsModule = require('./modules/goals');
const dailyPlanModule = require('./modules/daily-plan');
const onboardingModule = require('./modules/onboarding');
const calendarFeedsModule = require('./modules/calendar-feeds');
const churnReportModule = require('./modules/churn-report');
const authModule = require('./modules/auth');
const backupModule = require('./modules/backup');
const featureFlagsModule = require('./modules/feature-flags');
const demoModule = require('./modules/demo');
const habitsModule = require('./modules/habits');
const inboxModule = require('./modules/inbox');
const notesModule = require('./modules/notes');
const notificationsModule = require('./modules/notifications');
const projectsModule = require('./modules/projects');
const quotesModule = require('./modules/quotes');
const searchModule = require('./modules/search');
const sharesModule = require('./modules/shares');
const tagsModule = require('./modules/tags');
const tasksModule = require('./modules/tasks');
const commentsModule = require('./modules/comments');
const telegramModule = require('./modules/telegram');
const urlModule = require('./modules/url');
const usersModule = require('./modules/users');
const viewsModule = require('./modules/views');
const mcpModule = require('./modules/mcp');
const oauthApiRoutes = require('./modules/oauth/apiRoutes');
const oidcModule = require('./modules/oidc');
const aiAssistantModule = require('./modules/ai-assistant');
const adminAiUsageModule = require('./modules/admin-ai-usage');
const peopleModule = require('./modules/people');
const membersModule = require('./modules/members');
const templatesModule = require('./modules/templates');
const reportsModule = require('./modules/reports');
const everyoneModule = require('./modules/everyone');
const roadmapModule = require('./modules/roadmap');
const groupsModule = require('./modules/groups');
const feedbackModule = require('./modules/feedback');
const pushModule = require('./modules/push');
const appriseModule = require('./modules/apprise');
const webhooksModule = require('./modules/webhooks');
const spreadsheetsModule = require('./modules/spreadsheets');
const mfaModule = require('./modules/mfa');

// Swagger documentation - enabled by default, protected by authentication
// Mounted on /api-docs to avoid conflicts with API routes
if (config.swagger.enabled) {
    const swaggerUi = require('swagger-ui-express');
    const swaggerSpec = require('./config/swagger');

    const swaggerUiOptions = {
        customSiteTitle: 'Tududi API Documentation',
        customfavIcon: '/favicon.ico',
        customCss: '.swagger-ui .topbar { display: none }',
        swaggerOptions: {
            url: '/api-docs/swagger.json',
        },
    };
    // Expose on /api-docs, protected by authentication
    const { authFailureLimiter } = require('./middleware/rateLimiter');
    app.use('/api-docs', authFailureLimiter, requireAuth, swaggerUi.serve);
    app.get(
        '/api-docs/swagger.json',
        authFailureLimiter,
        requireAuth,
        (req, res) => res.json(swaggerSpec)
    );
    app.get(
        '/api-docs',
        authFailureLimiter,
        requireAuth,
        swaggerUi.serveFiles(swaggerSpec, swaggerUiOptions),
        swaggerUi.setup(swaggerSpec, swaggerUiOptions)
    );
}

// Health checks come before auth and before the rate limiters, so an uptime
// monitor never eats into the unauthenticated request budget.
// /health is liveness (process is up); /health/ready also checks the
// database and the migration state and is what a load balancer should use.
const { readiness } = require('./services/healthService');
const registerHealthCheck = (basePath) => {
    app.get(`${basePath}/health`, (req, res) => {
        const body = {
            status: 'ok',
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
        };
        // Deployment details stay internal on a public instance
        if (!config.hosted?.enabled) {
            body.environment = config.environment;
            body.trustProxy = config.trustProxy;
        }
        res.status(200).json(body);
    });

    // Anyone can call this, so the body carries only the outcome. The
    // database error text and the names of pending migrations go to the log.
    app.get(`${basePath}/health/ready`, async (req, res) => {
        const report = await readiness();
        if (report.status === 'error') {
            logger.error({ err: report.error }, 'Readiness check failed');
        } else if (report.pendingMigrations.length > 0) {
            logger.warn(
                { pendingMigrations: report.pendingMigrations },
                'Readiness check found pending migrations'
            );
        }
        const body = {
            status: report.status,
            database: report.database,
            timestamp: new Date().toISOString(),
        };
        if (report.status !== 'error') {
            body.databaseLatencyMs = report.databaseLatencyMs;
            body.pendingMigrationCount = report.pendingMigrations.length;
        }
        res.status(report.status === 'error' ? 503 : 200).json(body);
    });
};

const healthPaths = new Set(['/api']);
if (API_VERSION && API_BASE_PATH !== '/api') {
    healthPaths.add(API_BASE_PATH);
}
healthPaths.forEach(registerHealthCheck);

// Apply rate limiting to API routes
// Use both limiters: apiLimiter for unauthenticated, authenticatedApiLimiter for authenticated
// Each has skip logic to handle their specific use case
const registerRateLimiting = (basePath) => {
    app.use(basePath, bearerFailureLimiter);
    app.use(basePath, apiLimiter);
    app.use(basePath, signInPageLimiter);
    app.use(basePath, authenticatedApiLimiter);
};

// The web app calls /api while versioned clients call /api/v1, and routes are
// served under both, so both need the limiters.
registerRateLimiting('/api');
if (API_VERSION && API_BASE_PATH !== '/api') {
    registerRateLimiting(API_BASE_PATH);
}

const registerApiRoutes = (basePath) => {
    app.use(basePath, authModule.routes);
    app.use(basePath, mfaModule.publicRoutes);
    app.use(basePath, featureFlagsModule.routes);
    app.use(basePath, demoModule.routes);
    app.use(`${basePath}/oidc`, oidcModule.routes);
    // Public note links: reachable without signing in
    app.use(basePath, notesModule.publicRoutes);
    app.use(basePath, blogModule.routes);
    // Totals for a daily check, opened by its own token
    app.use(basePath, churnReportModule.routes);

    app.use(basePath, requireAuth);
    // Instances that sell access close everything past this point until the
    // account has a subscription; billing, the profile and data export stay
    // open. A no-op unless TUDUDI_REQUIRE_SUBSCRIPTION is set.
    app.use(basePath, requireSubscription);
    app.use(basePath, tasksModule.routes);
    app.use(basePath, commentsModule.routes);
    app.use(basePath, habitsModule.routes);
    app.use(basePath, projectsModule.routes);
    app.use(basePath, adminModule.routes);
    app.use(basePath, sharesModule.routes);
    app.use(basePath, areasModule.routes);
    app.use(basePath, goalsModule.routes);
    app.use(basePath, dailyPlanModule.routes);
    app.use(basePath, onboardingModule.routes);
    app.use(basePath, calendarFeedsModule.routes);
    app.use(basePath, notesModule.routes);
    app.use(basePath, tagsModule.routes);
    app.use(basePath, usersModule.routes);
    app.use(basePath, inboxModule.routes);
    app.use(basePath, urlModule.routes);
    app.use(basePath, telegramModule.routes);
    app.use(basePath, quotesModule.routes);
    app.use(basePath, backupModule.routes);
    app.use(basePath, billingModule.routes);
    app.use(basePath, searchModule.routes);
    app.use(basePath, viewsModule.routes);
    app.use(basePath, notificationsModule.routes);
    app.use(basePath, mcpModule.routes);
    // Mounted on its own prefix: Express then skips it for every other path
    // without counting a step toward its synchronous-step limit.
    app.use(`${basePath}/oauth`, oauthApiRoutes);
    app.use(basePath, aiAssistantModule.routes);
    app.use(basePath, adminAiUsageModule.routes);
    app.use(basePath, peopleModule.routes);
    app.use(basePath, membersModule.routes);
    app.use(basePath, templatesModule.routes);
    app.use(basePath, reportsModule.routes);
    app.use(basePath, everyoneModule.routes);
    app.use(basePath, roadmapModule.routes);
    app.use(basePath, groupsModule.routes);
    app.use(basePath, feedbackModule.routes);
    app.use(basePath, pushModule.routes);
    app.use(basePath, appriseModule.routes);
    app.use(basePath, webhooksModule.routes);
    app.use(basePath, spreadsheetsModule.routes);
    app.use(basePath, mfaModule.routes);
};

// Register routes at both /api and /api/v1 (if versioned) to maintain backwards compatibility
// The requireAuth middleware is applied once per base path, preventing the auth loop
const routeBases = new Set(['/api']);
if (API_VERSION && API_BASE_PATH !== '/api') {
    routeBases.add(API_BASE_PATH);
}
routeBases.forEach(registerApiRoutes);

// SPA fallback
app.get('*', (req, res) => {
    if (
        !req.path.startsWith('/api/') &&
        !req.path.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg)$/)
    ) {
        if (serveFromDist) {
            res.setHeader('Cache-Control', 'no-cache');
            res.sendFile(path.join(__dirname, 'dist', 'index.html'));
        } else {
            res.sendFile(path.join(__dirname, '../public', 'index.html'));
        }
    } else {
        res.status(404).json({
            error: 'Not Found',
            message: 'The requested resource could not be found.',
        });
    }
});

// Error handling middleware (handles AppError and Sequelize errors)
app.use(errorHandler);

async function checkEncryptionKeyOnStart() {
    const { Setting } = require('./models');
    const {
        checkEncryptionKey,
        EncryptionKeyMismatchError,
    } = require('./shared/crypto/keyCanary');

    let result;
    try {
        result = await checkEncryptionKey(Setting);
    } catch (error) {
        if (error instanceof EncryptionKeyMismatchError) {
            console.error(error.message);
            process.exit(1);
        }
        throw error;
    }

    if (result.status === 'old-key') {
        console.log(
            `Encryption: stored secrets were written with the key from ${result.source}; keep it set next to the new key.`
        );
    }
}

// Initialize database and start server
async function startServer() {
    try {
        // Create session store table
        await sessionStore.sync();

        // Stop here if the encryption key can't read the secrets stored
        // under the previous one (see shared/crypto/keyCanary.js).
        await checkEncryptionKeyOnStart();

        // Initialize email service
        initializeEmailService();

        // Initialize Telegram polling after database is ready
        await initializeTelegramPolling();

        // Initialize task scheduler
        await taskScheduler.initialize();

        // Initialize CalDAV sync scheduler
        const caldavSyncScheduler = require('./modules/caldav/services/sync-scheduler');
        await caldavSyncScheduler.initialize();

        // Public demo sandbox: make sure it exists, then wipe it on a timer.
        // withJobLock inside resetDemo keeps one worker doing it.
        if (demoModule.service.isDemoEnabled()) {
            await demoModule.service.ensureDemoUser();
            if (!config.disableScheduler) {
                const everyMs =
                    Math.max(5, config.demo.resetMinutes) * 60 * 1000;
                setInterval(() => {
                    demoModule.service
                        .resetDemo()
                        .catch((error) =>
                            console.error('Demo reset failed:', error)
                        );
                }, everyMs).unref();
            }
        }

        // Validate authentication configuration
        const { validateAuthConfiguration } = require('./config/authConfig');
        await validateAuthConfiguration();

        // A hosted instance must not come up half-configured
        const { assertHostedConfig } = require('./config/hostedConfig');
        assertHostedConfig();
        billingModule.billingService.validateConfig();

        // A hosted instance puts every customer and its members into an
        // account (a no-op once done, and on a self-hosted instance).
        try {
            const placed =
                await require('./services/accountsService').backfill();
            if (placed.users || placed.groups) {
                console.log(
                    `Accounts: placed ${placed.users} users and ${placed.groups} groups`
                );
            }
        } catch (error) {
            console.error('Could not place users into accounts:', error);
        }

        const server = app.listen(config.port, config.host, () => {
            console.log(`Server running on port ${config.port}`);
            console.log(`Server listening on http://localhost:${config.port}`);
        });

        // Configure keep-alive timeouts for persistent connections (e.g., MCP clients)
        server.keepAliveTimeout = 120_000; // 120 seconds
        server.headersTimeout = 125_000; // must be > keepAliveTimeout

        server.on('error', (err) => {
            console.error('Server error:', err);
        });

        // Close the database on docker stop / Ctrl-C so in-flight queries
        // finish and connections are returned cleanly.
        let shuttingDown = false;
        const shutdown = (signal) => {
            if (shuttingDown) return;
            shuttingDown = true;
            console.log(`${signal} received, shutting down`);
            let closing = false;
            const exit = () => {
                if (closing) return;
                closing = true;
                sequelize
                    .close()
                    .catch((error) =>
                        console.error('Error closing the database:', error)
                    )
                    .finally(() => process.exit(0));
            };
            // Open keep-alive connections (MCP clients) would hold
            // server.close for minutes; stop waiting well before Docker
            // kills the process.
            setTimeout(exit, 5000).unref();
            server.close(exit);
            server.closeIdleConnections();
        };
        process.once('SIGTERM', () => shutdown('SIGTERM'));
        process.once('SIGINT', () => shutdown('SIGINT'));
    } catch (error) {
        console.error('Failed to start server:', error);
        process.exit(1);
    }
}

if (require.main === module) {
    startServer();
}

module.exports = app;
