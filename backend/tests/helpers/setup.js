// Runs once per test file (Jest resets the module registry between files),
// so pointing the models at a database here gives every file its own
// isolated database.
//
// One PostgreSQL database per Jest worker, created by globalSetup.js, with
// tables recreated per file. DATABASE_URL defaults to the dev compose db.

const { applyDefaultTestDatabase, testDatabaseName } = require('./test-db');

// Telegram is off by default; the suite covers it switched on.
if (process.env.TELEGRAM_ENABLED === undefined) {
    process.env.TELEGRAM_ENABLED = 'true';
}

function pointAtWorkerDatabase() {
    const workerDb = testDatabaseName(process.env.JEST_WORKER_ID || '1');
    if (process.env.DATABASE_URL) {
        const url = new URL(process.env.DATABASE_URL);
        url.pathname = `/${workerDb}`;
        process.env.DATABASE_URL = url.toString();
    } else {
        process.env.DB_NAME = workerDb;
    }
}

applyDefaultTestDatabase();
pointAtWorkerDatabase();

const { sequelize } = require('../../models');
const { truncateTables } = require('../../utils/db-dialect');

// Children before parents: deleted with constraints on.
const CLEANUP_TABLES = [
    'tasks_tags',
    'notes_tags',
    'projects_tags',
    'task_events',
    'task_relations',
    'user_task_orders',
    'task_attachments',
    'inbox_item_attachments',
    'project_attachments',
    'note_attachments',
    'daily_plan_items',
    'daily_plans',
    'calendar_feeds',
    'comments',
    'recurring_completions',
    'caldav_occurrence_overrides',
    'caldav_sync_state',
    'caldav_remote_calendars',
    'caldav_calendars',
    'calendar_tokens',
    'rate_limits',
    'usage_counters',
    'site_visits',
    'churn_counters',
    'email_deliveries',
    'user_recovery_codes',
    'user_mfa',
    'waitlist_subscribers',
    'feedback',
    'push_subscriptions',
    'import_jobs',
    'webhook_deliveries',
    'webhooks',
    'billing_events',
    'billing_accounts',
    'accounts',
    'notifications',
    'member_sign_in_links',
    'group_permissions',
    'group_shares',
    'user_group_members',
    'user_groups',
    'permissions',
    // actions and the audit/identity tables reference users; on PostgreSQL
    // the FK blocks DELETE FROM users when they are left out, and the
    // cleanup loop stops at the first failure.
    'actions',
    'auth_audit_log',
    'oidc_identities',
    'views',
    'api_tokens',
    'oauth_grants',
    'oauth_authorization_codes',
    'oauth_clients',
    'backups',
    'inbox_items',
    'tasks',
    'notes',
    'tags',
    'user_project_areas',
    'user_project_orders',
    'projects',
    'goals',
    'areas',
    'people',
    'roles',
    'users',
];

beforeAll(async () => {
    // Ensure test database is clean and created with proper schema
    await sequelize.sync({ force: true });
}, 60000);

beforeEach(async () => {
    // Clean all tables except Sessions to avoid conflicts
    try {
        await truncateTables(sequelize, CLEANUP_TABLES);
    } catch (error) {
        // Ignore errors during cleanup
    }
});

afterEach(async () => {
    // Clean up sessions after each test
    try {
        const Session = sequelize.models.Session;
        if (Session) {
            await Session.destroy({ where: {} });
        }
    } catch (error) {
        // Ignore errors during session cleanup
    }
});

afterAll(async () => {
    try {
        await sequelize.close();
    } catch (error) {
        // Database may already be closed
    }
}, 30000);
