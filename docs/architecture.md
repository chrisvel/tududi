# Architecture Overview

[← Back to Index](../CLAUDE.md)

---

## Technology Stack

### Frontend Stack

- **Framework:** React 18.3.1
- **Language:** TypeScript 5.6.2
- **Build Tool:** Webpack 5 with hot module replacement
- **Styling:** Tailwind CSS 3.4.13 + Heroicons
- **State Management:** Zustand 5.0.3 (global state), SWR 2.2.5 (server state)
- **Routing:** React Router DOM 6.26.2
- **Internationalization:** i18next + react-i18next (26 languages)
- **Charts/Analytics:** Recharts 2.15.4
- **Drag & Drop:** @dnd-kit (sortable tasks)
- **Development:** webpack-dev-server with proxy configuration

### Backend Stack

- **Framework:** Express.js 4.21.2
- **ORM:** Sequelize 6.37.7
- **Database:** PostgreSQL 14+ via `DATABASE_URL` (required, see [database.md](database.md))
- **Authentication:** bcrypt + express-session + connect-session-sequelize
- **Security:** Helmet, CORS, express-rate-limit
- **API Documentation:** Swagger (swagger-jsdoc + swagger-ui-express)
- **File Upload:** Multer
- **Email:** Nodemailer 7.0.10
- **Scheduling:** node-cron 4.1.0 (for recurring tasks)
- **Date/Time:** date-fns 4.1.0 + date-fns-tz

### Testing Stack

- **Backend:** Jest + Supertest + supertest-session
- **Frontend:** Jest + React Testing Library
- **E2E:** Playwright
- **Linting:** ESLint 8 + Prettier 3.6.2

---

## Request Flow

### Development Mode

```mermaid
graph TD
    Browser["Browser<br>http://localhost:8080"] --> WebpackDev["Webpack Dev Server<br>Port: 8080<br>- Hot reload<br>- Proxy /api/*<br>- Proxy /locales/*"]
    WebpackDev -->|Proxies requests| Express["Express Server<br>Port: 3002<br>- API endpoints<br>- Session auth<br>- Rate limiting"]
    Express --> Sequelize["Sequelize ORM<br>- Model layer<br>- Relationships<br>- Migrations"]
    Sequelize --> Database["PostgreSQL<br>via DATABASE_URL"]

    style Browser fill:#1e3a5f,stroke:#4a9eff,color:#fff
    style WebpackDev fill:#5f4a1e,stroke:#ffa94a,color:#fff
    style Express fill:#5f1e4a,stroke:#ff4a9e,color:#fff
    style Sequelize fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Database fill:#4a1e5f,stroke:#9e4aff,color:#fff
```

### Production Mode

```mermaid
graph LR
    Browser["Browser"] --> Express["Express Server<br>Port 3002"]
    Express -->|Static files| Dist["/dist<br>compiled React app"]
    Express -->|/api routes| API["API Layer"]
    API --> Sequelize["Sequelize"]
    Sequelize --> Database["PostgreSQL"]

    style Browser fill:#1e3a5f,stroke:#4a9eff,color:#fff
    style Express fill:#5f1e4a,stroke:#ff4a9e,color:#fff
    style Dist fill:#5f4a1e,stroke:#ffa94a,color:#fff
    style API fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Sequelize fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Database fill:#4a1e5f,stroke:#9e4aff,color:#fff
```

The connection comes from `DATABASE_URL` (or the discrete `DB_*` variables) and tududi refuses to start without one; see [Database (PostgreSQL)](16-postgresql.md) and [database.md](database.md).

---

## Data Model Hierarchy

```mermaid
graph TD
    User["User<br>Authentication, Settings, Timezone"]
    Area["Area<br>Work, Personal, Health"]
    Project["Project<br>Website Redesign, Marketing Campaign"]
    Task["Task<br>Design Homepage, Write Blog Post"]
    Subtask["Subtask<br>Create mockup, Get feedback"]
    Tag["Tag<br>urgent, design, bug"]
    Note["Note"]
    RecurringCompletion["RecurringCompletion<br>Completion history"]
    TaskEvent["TaskEvent<br>Audit log"]
    TaskAttachment["TaskAttachment<br>File attachments"]

    User -->|1:N| Area
    Area -->|1:N| Project
    Project -->|1:N| Task
    Task -->|1:N| Subtask

    Project -.->|N:M| Tag
    Task -.->|N:M| Tag
    Note -.->|N:M| Tag

    Project -->|1:N| Note

    Task -->|1:N| RecurringCompletion
    Task -->|1:N| TaskEvent
    Task -->|1:N| TaskAttachment

    Task -.->|"parent_task_id<br>self-referential"| Task
    Task -.->|"recurring_parent_id<br>self-referential"| Task

    style User fill:#1e3a5f,stroke:#4a9eff,color:#fff
    style Area fill:#5f4a1e,stroke:#ffa94a,color:#fff
    style Project fill:#5f1e4a,stroke:#ff4a9e,color:#fff
    style Task fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Subtask fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Tag fill:#4a1e5f,stroke:#9e4aff,color:#fff
    style Note fill:#5f4a1e,stroke:#ffa94a,color:#fff
    style RecurringCompletion fill:#2a2a2a,stroke:#666,color:#ccc
    style TaskEvent fill:#2a2a2a,stroke:#666,color:#ccc
    style TaskAttachment fill:#2a2a2a,stroke:#666,color:#ccc
```

**Relationship Key:**
- Solid lines (→) represent one-to-many (1:N) relationships
- Dotted lines (-.→) represent many-to-many (N:M) or special relationships

**Special Task Relationships:**
- `parent_task_id`: Links subtasks to parent task (self-referential)
- `recurring_parent_id`: Links recurring instances to original pattern (self-referential)

---

## Authentication & Authorization

### Dual Authentication Methods

**1. Session-Based (Primary - Web Interface)**

- Express session with Sequelize store
- HttpOnly cookies (30-day expiration)
- Session data stored in database table
- SameSite: 'lax' for CSRF protection
- Implementation: `/backend/middleware/auth.js`

**Flow:**
```
1. User logs in with email/password
2. bcrypt verifies password hash
3. Session created and stored in database
4. Session cookie sent to browser
5. Subsequent requests include cookie
6. Middleware validates session and attaches user
```

**2. Bearer Token (API Access)**

- Personal API tokens for automation/integrations
- Format: `Authorization: Bearer YOUR_TOKEN`
- Token prefix: `tt_` + 64 hex characters
- Stored as bcrypt hash in database
- Optional expiration and abilities (JSON)
- Generated via web UI: Profile > API Tokens

**Flow:**
```
1. User generates token in web interface
2. Token hash stored with prefix (first 12 chars)
3. API requests include: Authorization: Bearer tt_xxx...
4. Middleware validates token hash
5. Updates last_used_at timestamp
6. Attaches user to request
```

**3. OAuth2 JWT Bearer (Resource Server)**

- Accepts JWT access tokens issued by a configured OIDC provider
- Enabled when `OIDC_ENABLED=true` and `OIDC_ISSUER_URL` is set
- Token validated against provider's JWKS endpoint
- Subject (`sub`) claim mapped to a linked `OIDCIdentity` record
- RFC 9728 discovery document served at `/.well-known/oauth-protected-resource` when the built-in OAuth server below is off

**4. OAuth access tokens for MCP (built-in authorization server)**

- tududi's own OAuth 2.1 server for MCP clients (claude.ai connectors, ChatGPT, Claude apps): `/oauth/register`, `/oauth/authorize`, `/oauth/token`, `/oauth/revoke`, built on the MCP SDK's handlers (`backend/modules/oauth/`)
- On when the public URL is https or localhost and an encryption key is set; `TUDUDI_MCP_OAUTH=false` turns it off
- Access tokens (`tto_`, 1 hour) and refresh tokens (`ttr_`, 90 days, rotated) stored as SHA-256 hashes in `oauth_grants`
- Only valid on `/api/mcp`; any other path answers 403
- `WWW-Authenticate` on 401 points at `/.well-known/oauth-protected-resource/api/mcp`
- See [MCP Integration](14-mcp-integration.md#connect-with-oauth-claudeai-chatgpt-claude-apps)

### Permission System

**Permission Levels:**
- `NONE` (0) - No access
- `RO` (1) - Read-only access
- `RW` (2) - Read-write access
- `ADMIN` (3) - Full administrative access

**Access Rules:**

1. **Ownership** → Automatic RW access
   - User has RW for resources they created

2. **Sharing** → Granted via the Permission model (direct shares) and `group_permissions` (group shares)
   - Shares grant RO or RW; `ADMIN` exists in the access enum but the share API does not hand it out
   - A share is a pending invitation until the recipient accepts
   - resource_type: 'project', 'task', 'note', 'area', 'goal'
   - resource_uid: unique identifier
   - Read shared access through `permissionSources`, never `Permission` alone (see [User Groups](18-user-groups.md))

3. **Inheritance**
   - Tasks inherit access from parent Project
   - Notes inherit access from parent Project
   - Subtasks inherit access from parent Task

**Authorization Middleware:**
```javascript
// Location: /backend/middleware/authorize.js

hasAccess(requiredAccess, resourceType, getResourceUid, options)

// Usage in routes:
router.get('/task/:id',
  hasAccess('ro', 'task', (req) => req.params.id),
  async (req, res) => { ... }
);
```

---

## Core Modules Overview

### Backend Modules (36 total)

Located in `/backend/modules/`, each follows consistent architecture:

| Module | Purpose | Complexity |
|--------|---------|------------|
| **tasks** | Task management, subtasks, recurring, Today/Upcoming lists | High - most complex module |
| **projects** | Project CRUD and organization | Medium |
| **areas** | Area categorization | Low |
| **goals** | Outcome-level goals between areas and projects | Medium |
| **notes** | Note-taking system, public note links | Medium |
| **tags** | Tagging system, `today`/`someday` system tags | Low |
| **comments** | Task comments, replies, @mentions, reactions | Medium |
| **templates** | Project templates and the optional marketplace | Medium |
| **habits** | Habit tracking | Medium |
| **inbox** | Quick capture inbox | Low |
| **views** | Saved custom views | Low |
| **search** | Universal search | Medium |
| **reports** | GTD report (`/api/reports/gtd`) | Low |
| **everyone** | The Everyone board across members | Medium |
| **people** | Contacts and assignable people | Medium |
| **members** | Workspace members, sign-in links for members without an email | Medium |
| **groups** | Admin-managed user groups | Medium |
| **shares** | Sharing, invitations and permissions | High |
| **users** | User profile and settings | Medium |
| **auth** | Authentication (login/register/password reset) | Medium |
| **oidc** | OIDC/SSO login, providers configurable in the database | High |
| **oauth** | OAuth2 protected-resource metadata for JWT bearer tokens | Low |
| **admin** | Admin operations (users, roles, dashboard) | Medium |
| **admin-ai-usage** | Admin view of AI token usage (hosted mode) | Low |
| **ai-assistant** | Daily Brief, task and project insights | Medium |
| **mcp** | Model Context Protocol server (62 tools) | High |
| **caldav** | CalDAV server and remote calendar sync | High |
| **telegram** | Telegram bot integration | Medium |
| **notifications** | In-app notifications | Medium |
| **backup** | Backup/restore functionality | High |
| **billing** | Subscriptions and plan limits (hosted mode) | Medium |
| **landing** | Marketing pages served for `TUDUDI_LANDING_HOSTS` | Low |
| **demo** | Public demo sandbox | Low |
| **feature-flags** | Feature flag management | Low |
| **quotes** | Daily quotes | Low |
| **url** | URL title extraction (with SSRF guard) | Low |

---

## Database Schema Highlights

**20+ Sequelize Models** in `/backend/models/`

**Core Tables:**
- **Users** - Authentication, settings, preferences
- **Areas** - Organizational categories
- **Projects** - Project grouping
- **Tasks** - Main task entity (11 indexes for performance)
- **Notes** - Project notes
- **Tags** - Flexible tagging
- **Permissions** - Sharing and access control
- **ApiTokens** - API authentication
- **RecurringCompletions** - Recurring task history
- **TaskEvents** - Audit log
- **TaskAttachments** - File uploads
- **InboxItems** - Quick capture
- **Notifications** - User notifications
- **Roles** - User role system
- **Views** - Saved custom views
- **Backups** - Backup records
- **Settings** - Application config
- **Actions** - Audit trail

**Junction Tables (Many-to-Many):**
- tasks_tags
- notes_tags
- projects_tags

**Special Fields in Tasks:**
- `recurrence_type`: daily, weekly, monthly, monthly_weekday, monthly_last_day
- `recurrence_interval`: Custom intervals (every 2 weeks, etc.)
- `parent_task_id`: Links subtasks to parent (self-referential)
- `recurring_parent_id`: Links recurring instances to original pattern

**Performance:**
- Indexes on the Tasks table for the common filters (user, status, due date, project)
- Connection pooling through Sequelize (see [16-postgresql.md](16-postgresql.md) for pool sizing and tuning)

---

## Frontend Architecture

**Component Organization:**
- Feature-based structure in `/frontend/components/`
- Shared components in `/frontend/components/Shared/`
- Each feature has dedicated directory (Task/, Project/, Area/, etc.)

**State Management:**
- **Global State:** Zustand store (`/frontend/store/useStore.ts`)
  - Task cache
  - Project cache
  - UI state (modals, filters, selections)
- **Server State:** SWR for data fetching
  - Automatic revalidation
  - Optimistic updates
  - Cache management
- **Local State:** React useState for component-specific data

**Key Frontend Patterns:**
- Functional components with hooks (no class components)
- TypeScript interfaces in `/frontend/entities/`
- API services in `/frontend/utils/[resource]Service.ts`
- Custom hooks in `/frontend/hooks/`
- Context providers in `/frontend/contexts/`

---

## PWA / Offline Architecture

Tududi ships as an installable Progressive Web App. See [docs/15-pwa.md](15-pwa.md) for the full specification; the key points for architecture purposes:

- **`public/sw.js`** is the service worker. It is copied to `dist/` by `CopyWebpackPlugin` unchanged and served from the root scope.
- **`public/manifest.json`** declares the app shell (name, icons, display mode). The `<link rel="manifest">` tag is in `public/index.html`.
- The SW is registered in **production only** (`NODE_ENV === 'production'`) from `frontend/index.tsx`. Dev builds actively unregister any lingering SWs to prevent cache confusion.
- `frontend/utils/swUtils.ts` provides `notifySwSession(userId)` and `notifySwClearCache()` — called at login and logout respectively to maintain session-scoped caches.

**Cache strategy by request type:**

| Request | Strategy |
|---------|----------|
| Static assets (JS, CSS, fonts, images) | Cache-first, populate on first network hit |
| API `GET` requests | Network-first, stale cache fallback when offline |
| API `POST / PUT / DELETE` | Network; if offline, queue to IndexedDB and replay via Background Sync |
| Navigation (`mode: navigate`) | Network-first, fall back to cached `/` shell |

**Session security:** API cache entries are cleared on 401/403, explicit logout, or `CLEAR_CACHE` postMessage. Queued mutations are tagged with the user's numeric ID; on replay a session-ID mismatch causes the entry to be dropped rather than executed under a different principal.

---

[← Back to Index](../CLAUDE.md)
