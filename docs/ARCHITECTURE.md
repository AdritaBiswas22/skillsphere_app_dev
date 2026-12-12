# SkillSphere – Architecture

## Big picture

```
 ┌──────────────┐        HTTPS / JSON (REST)        ┌──────────────────────┐      Prisma      ┌────────────┐
 │ Flutter app  │ ────────────────────────────────► │                      │ ───────────────► │ PostgreSQL │
 │ (students)   │ ◄═══════ Socket.IO (chat) ══════► │   NestJS backend     │                  └────────────┘
 └──────────────┘                                    │   /api/v1/...        │
 ┌──────────────┐        HTTPS / JSON (REST)        │                      │ ───────────────► ┌────────────┐
 │ Next.js admin│ ────────────────────────────────► │                      │   BullMQ jobs    │   Redis    │
 └──────────────┘                                    └──────────────────────┘                  └────────────┘
```

- The **backend is the only component that talks to the database.** Mobile and admin clients only call the API.
- Mobile and admin share the **same API**; admin-only endpoints are protected by a role guard (see [Roles and admin endpoints](#roles-and-admin-endpoints-phase-122)).
- No secrets live in the mobile app. Anything shipped in an app binary can be extracted.

## Responsibilities

| Module | Responsibility |
|---|---|
| **apps/mobile** | Student UI: onboarding, auth, profiles, skills, discovery, sessions, chat, reviews, notifications. Displays data and sends requests; the server enforces all rules. |
| **apps/backend** | Authentication, authorization, validation, business rules, real-time chat, background jobs, API documentation. |
| **PostgreSQL** | Permanent storage. Schema defined in `apps/backend/prisma/schema.prisma`; changes applied through Prisma migrations. |
| **apps/admin** | Staff dashboard: universities and email domains, student management, skill moderation, reports, analytics. |
| **Redis + BullMQ** | Queue for scheduled and slow work (session reminders, push notifications) so API requests return quickly. Optional in development. |

## Backend request flow

```
HTTP request
  → Global middleware (helmet, CORS)
  → Guard (is the JWT valid? does the role allow this?)
  → ValidationPipe (does the body match the DTO?)
  → Controller (maps the route to a method)
  → Service (business logic)
  → PrismaService (type-safe database query)
  → PostgreSQL
  ← Response (or a consistent JSON error from the exception filter)
```

Backend code is organised as **NestJS modules** (`src/modules/<feature>`), each with a controller, a service, and DTOs. Cross-cutting code lives in `src/common` (guards, decorators, filters, interceptors, middleware, pipes).

### Backend folder structure (through Phase 6)

```
apps/backend/
├── prisma/
│   ├── schema.prisma          Database schema
│   ├── migrations/            SQL migration history (committed, applied in order)
│   └── seed.ts                Fictional demo data (create-only, idempotent)
├── prisma.config.ts           Prisma CLI config: schema, migrations, seed command, DATABASE_URL from .env
├── src/
│   ├── main.ts                Starts the server (logger, shutdown hooks, port)
│   ├── app.module.ts          Root module: config, rate limiters, global guards (throttle → JWT), filter, logging
│   ├── app.setup.ts           Shared HTTP setup: /api/v1 prefix, helmet, CORS, ValidationPipe, Swagger
│   ├── config/env.validation.ts  Zod schema; the app refuses to start on invalid config
│   ├── common/
│   │   ├── decorators/        @Public(), @CurrentUser(), @Roles()
│   │   ├── dto/               ErrorResponseDto (Swagger), text clean-up transforms
│   │   ├── filters/           Consistent JSON errors with optional `code`
│   │   ├── middleware/        One log line per request
│   │   ├── pipes/             UuidParamPipe (400 INVALID_ID for malformed ids)
│   │   └── security/          Argon2id password hashing, secure random tokens + SHA-256
│   ├── prisma/                PrismaModule (global) + PrismaService (single DB client)
│   ├── health/                GET /api/v1/health (public; API + DB status, 503 when DB down)
│   ├── modules/
│   │   ├── auth/              Phase 3: authentication (see "Authentication" below)
│   │   ├── mail/              MailService: SMTP (Mailpit locally) or in-memory (tests)
│   │   ├── universities/      Email-domain rules + UniversitiesService
│   │   ├── profiles/          Phase 6: own profile (view/edit) + public profiles
│   │   ├── skills/            Phase 6: skill catalogue (read-only) + own TEACH/LEARN listings
│   │   ├── discovery/         Phase 7: student search + ranked matching (matching.ts explains the scoring)
│   │   ├── learning-requests/ Phase 8: send / list / accept (books the session) / reject / cancel
│   │   ├── sessions/          Phase 8: sessions, reschedule proposals, cancel, complete; shared booking rules
│   │   ├── notifications/     Phase 10: notifications, reminders, background jobs, push (see NOTIFICATIONS.md)
│   │   ├── credits/           Phase 11: learning credits, active after the launch (see phase-11/CREDITS.md)
│   │   ├── reviews/           Phase 11: reviews, active after the launch (see phase-11/REVIEWS.md)
│   │   └── users/ admin/      placeholders
│   └── generated/prisma/      Generated Prisma client (git-ignored)
├── test/
│   ├── health.e2e-spec.ts     API foundation tests
│   ├── database.e2e-spec.ts   Schema relationships and constraints (always rolled back)
│   ├── auth.e2e-spec.ts       Authentication flows (isolated test university, cleaned up)
│   ├── auth-rate-limit.e2e-spec.ts  Rate limiting
│   ├── profiles-skills.e2e-spec.ts  Profiles + skills (isolated university, students, category, skills; cleaned up)
│   ├── discovery.e2e-spec.ts  Discovery + matching (isolated universities, category, skills, 15 students; cleaned up)
│   └── bookings.e2e-spec.ts   Requests + sessions incl. concurrency and the overlap trigger (isolated data; cleaned up)
├── .env / .env.example        Secrets (ignored) / safe template (committed)
└── package.json
```

### Backend technology choices

| Concern | Choice | Why |
|---|---|---|
| Framework | NestJS 12 (ES modules) | Modular structure, dependency injection, first-class TypeScript |
| Database access | Prisma 7.10.1 + `@prisma/adapter-pg` | Type-safe queries and migrations; Prisma 7 requires a driver adapter |
| Config validation | `@nestjs/config` + Zod | Fails fast with readable errors; one schema gives runtime checks and types |
| Request validation | `class-validator` + global `ValidationPipe` | NestJS standard; unknown fields are rejected |
| Security | `helmet`, CORS allow-list, `@nestjs/throttler` | Safe headers, browser origin control, basic rate limiting |
| API docs | `@nestjs/swagger` | Interactive docs at `/api/docs`, spec at `/api/docs-json` |
| Logging | NestJS `ConsoleLogger` (JSON in production) + request middleware | No extra dependency needed yet |
| Tests / lint / format | Vitest, oxlint (type-aware), Prettier | NestJS 12 defaults |
| Password hashing | `@node-rs/argon2` (Argon2id, m=19 MiB, t=2, p=1) | Prebuilt Windows binaries, no install scripts or C++ compiler needed; OWASP-recommended algorithm |
| Seed runner | `tsx` | Prisma's documented way to run a TypeScript seed |
| Access tokens | `@nestjs/jwt` 12.0.5 (HS256) | NestJS's official JWT library; no Passport needed for a single strategy |
| Email | `nodemailer` 10.6.1 + Mailpit (development) | Standard Node.js mailer; Mailpit catches all mail locally |

### Health endpoint contract

`GET /api/v1/health` → `200` when healthy, `503` when the database is unreachable:

```json
{
  "status": "ok",
  "timestamp": "2026-12-01T08:42:08.424Z",
  "uptimeSeconds": 7,
  "environment": "development",
  "database": { "status": "up", "latencyMs": 3 }
}
```

### Error response contract

Every error uses the same shape. Unexpected errors return a generic message; details are only logged on the server.

```json
{ "statusCode": 404, "error": "Not Found", "message": "Cannot GET /api/v1/nope", "path": "/api/v1/nope", "timestamp": "2026-12-01T08:42:27.248Z" }
```

Since Phase 3, errors may also carry a machine-readable `code`, e.g. `"code": "EMAIL_NOT_VERIFIED"` (see [Error codes](#error-codes)). The `path` never includes the query string.

## Mobile ↔ backend communication

1. **REST via Dio** for normal requests, e.g. `POST /api/v1/auth/login`.
2. **JWT auth**: a short-lived *access token* (about 15 min) is sent as `Authorization: Bearer …`. A long-lived *refresh token* (stored hashed on the server) obtains new access tokens.
3. **Dio interceptors** attach the token automatically. On a `401` they refresh it (one shared refresh at a time) and retry once. See [Mobile app foundation](#mobile-app-foundation-phase-4).
4. **flutter_secure_storage** keeps the tokens in the Android Keystore or iOS Keychain.
5. **Socket.IO** carries real-time chat (Phase 9). The client authenticates during the handshake with its access token.
6. The Android emulator reaches the PC's `localhost` at **`10.0.2.2`**.

## Backend ↔ database (Prisma)

1. Models are declared in `prisma/schema.prisma`.
2. `npm run prisma:migrate:create -- --name <change>` writes a SQL migration file **without touching the database**.
3. Review the SQL (and add hand-written SQL such as CHECK constraints if needed).
4. `npm run prisma:deploy` applies pending migrations. It never resets or deletes data.
5. `npm run prisma:generate` rebuilds the type-safe client.
6. `PrismaService` (one shared connection pool) is injected into services, e.g. `this.prisma.user.findUnique(...)`.

Verify at any time (both read-only): `npm run prisma:status` and `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` (exit code 0 means the database matches the schema).

## Time zones

**Rule: the database stores instants in UTC, and people see local time.**

| Layer | How |
|---|---|
| PostgreSQL columns | Every moment is `TIMESTAMPTZ(3)`, an absolute instant. Never use `TIMESTAMP` without a time zone for real moments. |
| Database sessions | Always **UTC**. `createPgAdapter()` (`src/prisma/pg-adapter.ts`) passes `options: '-c TimeZone=UTC'`, which `pg` sends with **every** new pooled connection. Migration `20261201190230_store_timestamps_in_utc` also sets the database default to UTC, so psql, Prisma Studio and the Prisma CLI agree. |
| Startup guard | `PrismaService` checks `current_setting('TimeZone') = 'UTC'` and that the UTC migration is applied. Otherwise the API refuses to start, with an explanation; credentials are never logged. |
| API input | ISO 8601 **with an offset** (`Z` or `+06:00`), required by the DTOs and turned into an instant |
| API output | ISO 8601 in UTC (`…Z`) |
| Sessions' agreed zone | Stored separately as an IANA name (`timezone`, e.g. `Asia/Dhaka`), which knows daylight-saving rules |
| Server-generated times | `new Date()` in the API or SQL `now()`; both are correct with UTC sessions |
| Flutter | Parses `…Z` and displays with `.toLocal()`. A phone set to Asia/Dhaka shows 10:00Z as 16:00. |

**Why the session must be UTC:** `@prisma/adapter-pg` sends a `Date` as its UTC clock time **without an offset**, and PostgreSQL interprets that text in the session time zone. When reading, the adapter **replaces the session offset with `+00:00`**. Both steps are only correct in a UTC session.

Until Phase 9 the server default `Asia/Dhaka` applied. The app round-tripped correctly, because the two 6-hour errors cancelled out, but:
- stored instants were 6 hours early;
- values from SQL `now()` / column defaults were read 6 hours late.

The UTC migration corrects the stored data. It only runs after positively identifying that shifted state, and refuses anything else.

**Avoiding a repeat:**
- Never call `new PrismaPg(...)` directly (a unit test fails if you do), and don't put an `options=` parameter in `DATABASE_URL`.
- Compare times as instants, never as wall-clock text.
- To check a session yourself: `SHOW TimeZone;` in psql (should print `UTC`).

## Database schema (Phase 2)

### The big picture

```
                    ┌──────────────────┐
                    │    University    │
                    └──────────────────┘
                 1 │                  │ 1
                   │                  │
                 * ▼                  ▼ *
  ┌──────────────────┐            ┌──────────────────┐   1        1   ┌───────────┐
  │ UniversityDomain │            │       User       │───────────────│  Profile  │
  └──────────────────┘            └──────────────────┘               └───────────┘
                                   1 │          │ 1
                                     │          │
                                   * ▼          ▼ *
                       ┌──────────────┐     ┌───────────┐  *     1  ┌───────┐  *     1  ┌───────────────┐
                       │ RefreshToken │     │ UserSkill │──────────│ Skill │──────────│ SkillCategory │
                       └──────────────┘     └───────────┘          └───────┘          └───────────────┘
                                          (TEACH / LEARN + level)

  1 ── * means "one ... has many ..."      1 ── 1 means "exactly one each"
```

### The tables, in plain language

| Table | What one row means | Key columns |
|---|---|---|
| `universities` | A participating university | `slug` (unique, for URLs), `country` (2-letter code), `is_active` |
| `university_domains` | An email domain owned by a university, e.g. `northbridge.example` | `domain` (globally unique), `allow_subdomains`, `is_active` |
| `users` | A login account | `email` (unique, lower-case), `password_hash` (Argon2id only), `role`, `status`, `email_verified_at` |
| `profiles` | The public face of a user: name, bio, field of study, time zone, languages | `user_id` is both the primary key and the link to `users`; `full_name` (as typed at registration), optional `first_name`/`last_name` |
| `refresh_tokens` | One refresh token of a login session (device) | `token_hash` (SHA-256 only), `family_id` (= session id), `expires_at`, `revoked_at` + `revoked_reason` |
| `one_time_tokens` | A single-use emailed token (Phase 3) | `purpose` (EMAIL_VERIFICATION / PASSWORD_RESET), `token_hash` (SHA-256 only), `expires_at`, `used_at` |
| `skill_categories` | A group of skills, e.g. "Programming & Tech" | `slug`, `sort_order`, `icon` |
| `skills` | A skill such as "Python" | `name` and `slug` (unique), `category_id`, `is_active` |
| `user_skills` | "This user TEACHES / LEARNS this skill at this level" | `type` (TEACH/LEARN), `level` (BEGINNER → EXPERT) |

`user_skills` is the one table beyond the original list. A student can have **many** skills and a skill can belong to **many** students, which is a *many-to-many* relationship. Relational databases model that with a "join table" in the middle.

### Every relationship explained

| Relationship | Type | What happens on delete | Why |
|---|---|---|---|
| University → UniversityDomain | one-to-many | Deleting a university deletes its domains (**Cascade**) | A domain has no meaning without its university |
| University → User | one-to-many (optional for admins) | A university with students **cannot** be deleted (**Restrict**) | Protects students' accounts. Set `is_active = false` instead. |
| User → Profile | one-to-one (shared primary key) | Deleting a user deletes the profile (**Cascade**) | The profile is part of the user. Using the same id makes a second profile impossible. |
| User → RefreshToken | one-to-many | Deleting a user deletes their tokens (**Cascade**) | Sessions die with the account |
| User → OneTimeToken | one-to-many | Deleting a user deletes their emailed tokens (**Cascade**) | Links die with the account |
| User → UserSkill | one-to-many | Deleting a user deletes their skill listings (**Cascade**) | Listings belong to the user |
| Skill → UserSkill | one-to-many | A skill students use **cannot** be deleted (**Restrict**) | Protects students' listings. Set `is_active = false` instead. |
| SkillCategory → Skill | one-to-many | A category with skills **cannot** be deleted (**Restrict**) | Prevents orphaned skills |

### Rules the database enforces

| Rule | How |
|---|---|
| No duplicate accounts, domains, slugs or skill names | Unique indexes |
| A student lists a skill at most once per type | Unique `(user_id, skill_id, type)` |
| Emails are lower-case | CHECK `users_email_lowercase` |
| **Plain-text passwords are impossible** | CHECK `users_password_hash_argon2id`: the value must start with `$argon2id$` |
| **Raw refresh tokens are impossible** | CHECK `refresh_tokens_token_hash_sha256`: exactly 64 hex characters |
| Domains are lower-case, contain a dot and no `@` | CHECK `university_domains_domain_format` |
| Country is a 2-letter upper-case code | CHECK `universities_country_iso2` |
| Year of study is 1–10 | CHECK `profiles_year_of_study_range` |
| **Raw emailed tokens are impossible** | CHECK `one_time_tokens_token_hash_sha256` |
| A revoked refresh token always records why | CHECK `refresh_tokens_revoked_reason_consistent` |
| A full name can't be blank | CHECK `profiles_full_name_not_blank` |

CHECK constraints are hand-written in the migration SQL files, because Prisma's schema language can't express them. Prisma ignores them when comparing schemas, so they cause no drift.

### Migrations so far

| Migration | What it does |
|---|---|
| `20261130205243_init_core_schema` | Phase 2: the 8 core tables, enums, keys, indexes and 6 CHECK constraints |
| `20261201053918_add_auth_tokens_and_full_name` | Phase 3: `one_time_tokens`, `refresh_tokens.revoked_reason`, `profiles.full_name` (filled from first + last name for existing rows; first/last became optional) and 3 CHECK constraints. Nothing deleted. |
| `20261201140239_add_learning_requests_and_sessions` | Phase 8 (reviewed and approved before applying): `learning_requests`, `learning_sessions` and their two status enums. Also a composite FK tying each session to its request's people and skill, a partial unique index (one pending request per requester/recipient/skill), 8 CHECK constraints, and the overlap guard: the `learning_sessions_lock_participants()` function plus the `learning_sessions_no_overlap` trigger. Purely additive; existing rows untouched. |

### Conventions

- **IDs:** UUID v7 (time-ordered), generated by Prisma Client. They're safe to show in URLs and index efficiently.
- **Names:** `PascalCase`/`camelCase` in TypeScript, mapped to `snake_case` tables and columns in PostgreSQL.
- **Time:** `timestamptz(3)` (UTC with milliseconds). Every table has `created_at`; editable tables also have `updated_at`.
- **Soft states instead of deletes:** `users.status` (`PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, `DEACTIVATED`) and `is_active` on universities, domains, categories and skills keep history intact.
- **Enums** are real PostgreSQL enum types (`user_role`, `user_status`, `study_level`, `user_skill_type`, `proficiency_level`).

### University email-domain matching (used by registration)

1. A student registers with `maya@student.northbridge.example`.
2. `extractEmailDomain()` gives `student.northbridge.example`. `domainCandidates()` gives `["student.northbridge.example", "northbridge.example"]`.
3. One query fetches active domains (of active universities) matching those candidates.
4. `findMatchingDomain()` picks the most specific match. A parent domain counts only when `allow_subdomains = true`. Look-alikes such as `northbridge.example.evil` never match.
5. The user is created with that `university_id` and `status = PENDING_VERIFICATION`. Clicking the emailed link sets `email_verified_at` and `status = ACTIVE`.

The matching rules live in `src/modules/universities/email-domain.ts` and have unit tests. `UniversitiesService.findUniversityForEmail()` runs the query, and registration uses it.

### Room to grow (planned, deliberately not created yet)

| Phase | Planned tables | How they attach |
|---|---|---|
| 8 – Sessions | ✅ created: `learning_requests`, `learning_sessions` | See "Learning requests and sessions (Phase 8)". They reference the **skill** rather than the listing row, so history survives when a listing is removed. |
| 9 – Chat | ✅ created: `conversations` (ordered pair `user_low_id < user_high_id`, no participants table needed for 1-to-1), `messages` | See "Real-time chat (Phase 9)". |
| 11 – Reviews | `reviews` | → a completed `learning_sessions` row, reviewer and reviewee `users` |
| 11 – Credits | `credit_transactions` (append-only ledger) | → `users` and `learning_sessions`. Balance = sum of entries, so there's no balance column that could drift. |

Because accounts are deactivated rather than deleted, these future history tables can safely reference users.

## Authentication (Phase 3)

### The pieces

| File (`src/modules/auth/`) | Job |
|---|---|
| `auth.controller.ts` + `dto/` | The 10 HTTP endpoints, input validation, Swagger docs |
| `auth.service.ts` | The flows: register, verify email, resend, login, refresh, logout, forgot/reset password, me |
| `access-token.service.ts` | Signs and verifies JWT access tokens |
| `session.service.ts` | Refresh tokens: create, rotate, detect reuse, revoke; checks a session is still active; enforces the admins' 8-hour end |
| `session-policy.ts` | Session lifetimes by role (students as configured; admins 10 minutes and a fixed 8-hour end) |
| `web/` | Admin dashboard sign-in: `web-auth.controller.ts` (`/auth/web/login`, `refresh`, `logout`), `web-request.guard.ts` (Origin and header check), `refresh-cookie.ts` (the HttpOnly cookie) |
| `one-time-token.service.ts` | Single-use emailed tokens (verification, reset) |
| `jwt-auth.guard.ts` | Global guard: every endpoint needs a valid access token unless marked `@Public()` |
| `rate-limit.ts` | Per-IP and per-email rate limits for chosen endpoints |
| `password-policy.ts` | Password rules shared by registration and reset |
| `auth-emails.ts` | Email texts (HTML-escaped) |

Shared helpers: `common/security/password-hash.ts` (Argon2id), `common/security/tokens.ts` (random tokens + SHA-256), `modules/mail/mail.service.ts` (SMTP or in-memory), `modules/universities/universities.service.ts` (email domain → university).

### Two kinds of tokens

| | Access token | Refresh token |
|---|---|---|
| What it is | A signed JWT (HS256) | 32 random bytes (43 URL-safe characters) |
| Lifetime | 15 minutes (`JWT_ACCESS_TTL_SECONDS`); **admins 10 minutes** | 30 days, renewed on each refresh (`REFRESH_TOKEN_TTL_DAYS`); **admins: fixed end 8 hours after sign-in** |
| Sent as | `Authorization: Bearer <token>` on every request | Phone app: only to `POST /auth/refresh` and `/auth/logout`. Admin dashboard: only in an HttpOnly cookie to `/auth/web/*` |
| Stored on the server | Not at all (verified by signature) | Only its SHA-256 hash, in `refresh_tokens` |
| Contains | `sub` (user id), `sid` (session id), `typ: "access"`, `iss`, `aud`, `iat`, `exp`. **No email, name or password**, because anyone can read a JWT's contents. | Nothing readable |

Verification pins the algorithm (`HS256`), issuer and audience, which blocks forged tokens, `alg: none` tricks and tokens meant for other systems.

### Token lifecycle

```
 login ─────────► session S created:  RT1 (active)          + access token (sid = S)
 refresh RT1 ───► RT1 → ROTATED,       RT2 (active)          + new access token
 refresh RT2 ───► RT2 → ROTATED,       RT3 (active)          + new access token
 refresh RT1 again (stolen copy!) ───► reuse detected → every token of S → REUSE_DETECTED
                                       → RT3 and all access tokens of S stop working
 logout RT3 ────► every token of S → LOGOUT
 logout-all ────► every token of every session of the user → LOGOUT_ALL
 password reset ► every session of the user → PASSWORD_RESET
```

- **Rotation:** every refresh token works exactly once. The "mark as used" update only succeeds if the token is still unused, so two parallel requests can't both use it. The loser is treated as reuse. **The mobile app must therefore never refresh in parallel.** Phase 4 will make refreshes "single-flight".
- **Instant logout:** besides checking the JWT, the guard checks that session `sid` still has an active refresh token and that the account is active and verified. Logout, logout-all, password reset and suspension take effect on the very next request, without waiting for the access token to expire.

### Administrators: shorter sessions and web sign-in (Phase 12.4F-1)

Details: [phase-12/ADMIN_WEB_AUTH.md](phase-12/ADMIN_WEB_AUTH.md).

- **Every admin session**, on the web or through the phone app's routes, has 10-minute access tokens and
  ends 8 hours after it started (the `created_at` of its first refresh token), however often it's
  refreshed. Checked on every refresh, on every route. Students are unchanged.
- **Admin dashboard sign-in:** `POST /api/v1/auth/web/login`, `/refresh`, `/logout`.
  - **Admins only:** a student is refused before any session exists.
  - **Tokens:** the access token is in the body; the refresh token is only in the
    `__Secure-skillsphere_admin_refresh` cookie (`HttpOnly; Secure; SameSite=Strict;
    Path=/api/v1/auth/web`, no `Domain`).
  - **Only from the dashboard:** all three routes require an `Origin` exactly in `CORS_ORIGINS` and
    `X-SkillSphere-Web: 1`.
  - **No caching:** every answer has `Cache-Control: no-store`.
  - **Former admins:** a web refresh by an account that is no longer an admin ends that session.

### Registration and email verification

```
POST /register ─► email domain → participating university?  no → 400 UNIVERSITY_DOMAIN_NOT_ALLOWED
                ─► hash password (Argon2id, always, so timing is identical)
                ─► new email?          → create user (PENDING_VERIFICATION) + profile → email a verification link
                ─► never verified?     → replace password/name with the newest registration → email a new link
                ─► already registered? → email "you already have an account" (no change)
                ─► always: 202 "Registration received…"
POST /verify-email {token} ─► unused + unexpired? → mark used → email_verified_at = now, status ACTIVE
```

- Verification links last **24 hours**, reset links **30 minutes**. Both are single-use. Requesting a new one invalidates the old link, and only the SHA-256 hash is stored.
- **Pre-registration protection:** if someone registers *your* email first, they can't verify it (they don't have your inbox). When you then register, your password replaces theirs, and only the newest link works.
- Links use `EMAIL_LINK_BASE_URL` (default `https://app.skillsphere.example`, a reserved domain that can't receive tokens). The mobile app will open these links in Phase 5. Until then, each email also shows the code to paste into Swagger.

### Password security

- **Storage:** Argon2id with m = 19 MiB, t = 2, p = 1 (OWASP minimum), via `@node-rs/argon2`. The database rejects any `password_hash` that isn't Argon2id.
- **Policy** (`password-policy.ts`, NIST SP 800-63B style):
  - 12–128 characters, with a letter and a number or symbol.
  - Not a common password, and not containing the email name.
  - No forced upper/lower-case mix.
- **Login without leaks:** a wrong password and an unknown email return the identical `401 INVALID_CREDENTIALS`. Unknown emails are checked against a dummy Argon2id hash, so response timing reveals nothing. Account state (`EMAIL_NOT_VERIFIED`, `ACCOUNT_SUSPENDED`) is revealed only after a correct password.
- **Reset:** a successful reset revokes every session and emails a "your password was changed" notice.

### Account enumeration protection

These endpoints answer identically whether or not an account exists, so nobody can find out which students use SkillSphere:
- `register` (duplicates)
- `resend-verification`
- `forgot-password`
- `login` (unknown email vs wrong password)

Emails on these paths are sent without waiting, so delivery time doesn't give the answer away either.

### Rate limits

| Limiter | Default | Applies to |
|---|---|---|
| General (per IP) | 100 requests/min | every route except health |
| `auth` (per IP, per endpoint) | 10 requests/min | register, verify-email, resend-verification, login, forgot-password, reset-password |
| `account` (per email, per endpoint) | 5 requests/15 min | register, resend-verification, login, forgot-password |
| Email cooldown | 1 email/60 s per account | resend-verification, forgot-password |

A blocked request gets `429` with `code: RATE_LIMITED`. Unknown emails are limited exactly like real ones, so a 429 reveals nothing. The counters live in memory, so they reset on restart and aren't shared between multiple servers. Phase 10 can move them to Redis. Campus networks share one public IP, so production may need higher per-IP limits (configurable in `.env`).

### Error codes

| HTTP | `code` | Meaning for the app |
|---|---|---|
| 400 | `UNIVERSITY_DOMAIN_NOT_ALLOWED` | Use a university email |
| 400 | `INVALID_OR_EXPIRED_TOKEN` | Link invalid/expired/used: offer "send a new link" |
| 400 | `WEAK_PASSWORD` | Show the listed password problems |
| 401 | `AUTH_REQUIRED` / `INVALID_ACCESS_TOKEN` | Log in |
| 401 | `ACCESS_TOKEN_EXPIRED` | Call `/auth/refresh`, then retry once |
| 401 | `SESSION_REVOKED` | Session ended elsewhere: log in again |
| 401 | `INVALID_CREDENTIALS` | Wrong email or password |
| 401 | `INVALID_REFRESH_TOKEN` / `REFRESH_TOKEN_REUSED` | Log in again |
| 403 | `EMAIL_NOT_VERIFIED` | Offer "resend verification email" |
| 403 | `ACCOUNT_SUSPENDED` / `ACCOUNT_DEACTIVATED` | Explain and stop |
| 403 | `ROLE_NOT_ALLOWED` | Signed in, but the endpoint needs another role (admin endpoints); also admin web sign-in by a non-admin |
| 403 | `ORIGIN_NOT_ALLOWED` / `WEB_HEADER_REQUIRED` | Admin web sign-in called from somewhere other than the admin dashboard |
| 429 | `RATE_LIMITED` | Wait and retry |

### Email delivery

`MailService` uses `MAIL_TRANSPORT`:
- **`smtp`:** in development, this delivers to **Mailpit** on `127.0.0.1:1025`. Read the mail at http://localhost:8025.
- **`memory`:** for automated tests. Nothing is sent; tests read the in-memory outbox.

**Outside production, config validation refuses any `SMTP_HOST` other than localhost, so development can never email real people.** Logs show only the subject and a masked address (`d***@student.northbridge.example`), never email bodies, because those contain tokens.

### Roles and admin endpoints (Phase 12.2)

Every account has a role in the database: `STUDENT` or `ADMIN`. Registration always creates
students (unknown fields such as `role` are refused), and no endpoint changes a role.

Three global guards run on every HTTP request, in this order:

| Guard | Checks |
| --- | --- |
| `ThrottlerGuard` | Rate limits |
| `JwtAuthGuard` | Valid access token, session not ended, account `ACTIVE` and verified. Sets `request.user` with the role **read from the database**, not from the token |
| `RolesGuard` (`src/common/guards/roles.guard.ts`) | `@Roles()` on the endpoint or controller, and `ADMIN` for every path under `/api/v1/admin` |

- **`@Roles('ADMIN')`** (`src/common/decorators/roles.decorator.ts`) limits an endpoint or a whole
  controller to these roles. A signed-in caller with another role gets `403 ROLE_NOT_ALLOWED`; a
  signed-out one still gets the normal `401`.
- **Endpoints without `@Roles()`** behave as before.
- **Because the role is read on every request,** a changed role, a suspension or a logout counts
  on the next request, also with an access token that was issued earlier.
- **`@Public()` together with `@Roles()`** is refused with `500`, so a misconfigured endpoint
  is never open.

**Rules for admin endpoints** (`src/modules/admin`):

1. Declare every admin controller with `@AdminController('<path>')` instead of `@Controller()`.
   It puts the controller under `/api/v1/admin/<path>` and requires `ADMIN` for all its endpoints.
2. List it in `AdminModule`. A test checks that every controller there requires `ADMIN`.
3. Never use `@Public()` on an admin endpoint, and don't override the role on single endpoints.
4. A forgotten decorator is still caught: everything under `/api/v1/admin` requires `ADMIN`.
5. Check permissions for the action itself in the service too (for example "this dispute is still
   open"), and test every admin endpoint with a student, a signed-out caller and an admin.

Tests: `src/modules/admin/admin-authorization.spec.ts` (guards and HTTP, no database) and
`test/admin-authorization.e2e-spec.ts` (the whole app on the test database: roles and statuses
changed in PostgreSQL between requests, logout, registration). Both use test-only admin routes
that exist only in the test files.

**Before testing with admin accounts:** the admin account in `skillsphere_dev` still has an old
shared seed password. Change it first (through the password-reset flow), and
never reuse it. In `skillsphere_test` it was already changed.

### Known limitations (planned)

- Emails are sent inside the request (not awaited), without retries. They could later use the BullMQ queue.
- Rate-limit counters are per server process (see above).
- Expired and used tokens are kept; there is no clean-up job yet.
- No "list my sessions/devices" endpoint yet. The data (`user_agent`, `ip_address`, `family_id`) is already stored.

## Mobile app foundation (Phase 4)

### Folder structure (feature-first)

```
apps/mobile/lib/
├── main.dart                     ProviderScope + app
├── app.dart                      MaterialApp.router (theme + GoRouter)
├── core/
│   ├── config/app_config.dart    API base URL (--dart-define API_BASE_URL), timeouts; HTTPS required in release
│   ├── constants/api_paths.dart  Backend paths and which are public
│   ├── errors/api_exception.dart One error type (network, timeout, validation, unauthorized, ...) with the backend `code`
│   ├── network/
│   │   ├── dio_client.dart        Dio factories + Riverpod providers
│   │   ├── auth_interceptor.dart  Attaches the access token; on 401: shared refresh, retry once
│   │   ├── token_refresher.dart   Single-flight refresh (only one refresh request at a time)
│   │   └── safe_log_interceptor.dart  Logs method/path/status only
│   ├── router/app_router.dart    Routes + authRedirect (route protection)
│   ├── storage/token_storage.dart  TokenStorage interface + SecureTokenStorage
│   └── theme/app_theme.dart      Material 3 theme
├── features/
│   ├── auth/
│   │   ├── application/auth_controller.dart  AuthState (loading / unauthenticated(reason) / authenticated) + AuthController
│   │   ├── data/auth_models.dart, auth_repository.dart  Tokens & user models; login / me / logout calls
│   │   ├── domain/auth_validators.dart  Form rules mirroring the backend (Phase 5)
│   │   └── presentation/          Login, register, verify-email, forgot/reset-password screens (Phase 5)
│   ├── home/presentation/home_screen.dart  Home: greeting + links to profile and skills
│   ├── learning_requests/         Phase 8: booking providers + BookingActions, models, repository (requests AND
│   │                              sessions API), request-to-learn / requests list / request details screens
│   ├── sessions/                  Phase 8: session models, my sessions / details / reschedule screens, booking widgets
│   ├── discovery/                 Phase 7: application (paged search + matches controllers), data (models,
│   │                              repository), presentation (discover home, search, matches, cards, filters)
│   ├── profile/                   Phase 6: application (providers, ProfileActions), data (models, repository),
│   │                              domain (form rules), presentation (my / edit / public profile)
│   └── skills/                    Phase 6: application (providers, SkillActions, search controller), data,
│                                  presentation (my skills, add skill, edit skill, shared widgets)
└── shared/widgets/                splash, auth scaffold, form fields, feedback, async views (loading / error + retry)
```

Phase 6 also added `core/network/api_guard.dart` (turns any failure into `ApiException`; no-retry policy), `core/utils/json.dart` (strict JSON readers) and `core/errors/friendly_error.dart` (user-safe messages with field labels).

Deliberately **not** used yet:
- **Code generation** (`riverpod_annotation`, `json_serializable`, `freezed`): two small models don't justify a `build_runner` step.
- **A logging package:** `dart:developer` plus our own redacting logger is enough.

### Riverpod providers (dependency injection)

| Provider | Gives | Tests override it with |
|---|---|---|
| `appConfigProvider` | `AppConfig` | a test URL |
| `secureStorageProvider` → `tokenStorageProvider` | `TokenStorage` | `InMemoryTokenStorage` |
| `httpClientAdapterProvider` | `null` = real network | `FakeHttpAdapter` |
| `tokenRefresherProvider`, `dioProvider` | refresher and the authenticated Dio | built from the fakes above |
| `authRepositoryProvider` | `AuthRepository` | — |
| `authControllerProvider` | `AuthState` | — |
| `routerProvider` | `GoRouter` | — |

There's no global mutable state. Everything is created by providers, so tests swap the network and storage without touching app code.

### Token storage

- `SecureTokenStorage` stores **only** the access and refresh tokens.
  - **Android:** `AndroidOptions()`, which uses Keystore-protected RSA-OAEP plus AES-GCM and resets itself on keystore errors.
  - **iOS:** `first_unlock_this_device`, so tokens are never synced to iCloud or other devices.
- **Missing, blank or malformed values** are treated as "no token" and deleted. **An unreadable keystore** clears the tokens instead of crashing.
- **Tokens are never kept elsewhere:** not in SharedPreferences, plain files or long-lived app state. `AuthState` holds the user, not tokens.
- **Android backups are off:** `allowBackup="false"`, plus `data_extraction_rules.xml` for Android 12+. Tokens never leave the device, and a restore can't bring back data whose keys are gone.

### How a request is handled

```
request ──► AuthInterceptor
             ├─ public path (login, register, refresh, logout, verify, reset, forgot)? → no token, never refreshed/retried
             └─ protected path → "Authorization: Bearer <access token>"
response 401 on a protected request (not yet retried)
             └─► TokenRefresher.refresh(failedAccessToken)
                  ├─ another refresh is running?        → wait for it (shared Future)
                  ├─ stored token already newer?        → use it, no new refresh
                  ├─ no refresh token stored            → clear tokens, session expired
                  └─ POST /auth/refresh {refreshToken}  (separate Dio without the auth interceptor)
                        ├─ 200 → save both new tokens   → retry the request ONCE with the new token
                        ├─ 400/401/403 (expired, revoked, REFRESH_TOKEN_REUSED) → clear tokens, session expired (reported once)
                        └─ offline / timeout / 5xx      → keep tokens, fail this request
```

**Why the refresh is single-flight:**
- The backend lets each refresh token work **once**, and re-using one **ends the whole session**.
- If five requests hit an expired token together, they must not each send the same refresh token. They wait for **one** shared refresh, then retry with the new access token.
- A test proves it: five concurrent 401s produce exactly one refresh request. With the protection removed, the test fails, because three refresh requests get sent.

**No infinite loops:**
- A request is retried at most once (`skillsphere.retried`).
- 401s from public endpoints (e.g. a wrong password at login) are never refreshed.
- The refresh call itself bypasses the interceptor.

### Authentication state and startup

| State | Meaning | Screen (router) |
|---|---|---|
| `AuthLoading` | Checking the stored session | splash |
| `Unauthenticated(signedOut)` | Never signed in / signed out | sign-in |
| `Unauthenticated(sessionExpired)` | Server ended the session (refresh rejected, revoked, reused, password reset) | sign-in with "Your session has ended" |
| `Unauthenticated(offline)` | Session stored but the server couldn't be reached; **tokens kept**, "Try again" re-checks | sign-in with retry |
| `Authenticated(user)` | Session confirmed by the server | home |

**At startup:**
- **No refresh token** means signed out. Any leftover access token is cleared, since an access token alone is never trusted.
- **Otherwise** `GET /auth/me` decides. An expired access token gets refreshed transparently along the way.

### Route protection

`authRedirect(authState, location)` is a pure function that GoRouter calls on every navigation and whenever the auth state changes. `location` is the full URI, path plus query.
- **Loading** → `/splash?from=<requested location>`, so a link opened at app start isn't lost.
- **Signed out** → public routes only: `/sign-in`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`. Anything else goes to `/sign-in`. A remembered `from` is used if it's public.
- **Signed in** → `/sign-in`, `/register` and `/forgot-password` go to `/home`. `/verify-email` and `/reset-password` stay reachable, so email links work while signed in. A remembered `from` is used unless it's one of those signed-out-only screens.
- **`from` safety:** it's accepted only if it's an in-app path (no scheme, no host), so a crafted link can't redirect elsewhere.

## Mobile authentication screens (Phase 5)

### Screens and routes

| Route | Screen | Backend endpoint |
|---|---|---|
| `/sign-in?email=` | `LoginScreen`: email, password (show/hide), forgot-password link, register link, session-expired / offline banners | `POST /auth/login` (through `AuthController.login`) |
| `/register` | `RegisterScreen`: full name, university email, password, confirm | `POST /auth/register` |
| `/verify-email?token=&email=` | `VerifyEmailScreen`: auto-verifies a link token, manual code entry (also accepts the whole pasted link), resend with a 60 s cool-down | `POST /auth/verify-email`, `POST /auth/resend-verification` |
| `/forgot-password?email=` | `ForgotPasswordScreen`: email → generic "check your email" | `POST /auth/forgot-password` |
| `/reset-password?token=&email=` | `ResetPasswordScreen`: code (pre-filled from the link), new password and confirm | `POST /auth/reset-password` |
| `/home` | `HomeScreen`: greeting, sign out (with confirmation) | `POST /auth/logout` (through `AuthController.logout`) |

How the screens are wired:
- **Session state:** only login and logout change it, through the existing `AuthController`. There's no second auth provider.
- **Other calls:** registration, verification and password reset go through `AuthRepository`, and only return the server's message.
- **After sign-in:** the router moves the user to home from the auth state. The login screen itself never navigates after a sign-in, which avoids navigation loops.

### Behaviour that mirrors the backend

| Backend behaviour | App behaviour |
|---|---|
| The university domain is decided by the server | Nothing is hard-coded. `UNIVERSITY_DOMAIN_NOT_ALLOWED` is shown on the email field. |
| Duplicate registration answers like a new one | The same "Check your inbox" screen; the app never says "already registered" |
| Register never signs in | No tokens are stored after registering; the next step is verification |
| `EMAIL_NOT_VERIFIED` (only after a correct password) | An explanation plus a **Verify email** button, the clear next step |
| `INVALID_OR_EXPIRED_TOKEN` (expired, used or replaced link) | An explanation plus **Send a new link** / **Request a new link** |
| Resend / forgot-password are generic, with a 60 s cooldown per account | The server's message is shown as-is; the resend button pauses 60 s |
| `ACCOUNT_SUSPENDED`, `RATE_LIMITED`, network errors | Specific, friendly messages (`auth_error_text.dart`) |
| A password reset ends every session | If signed in on this device, the local session is cleared too |

### Form validation

`features/auth/domain/auth_validators.dart` mirrors the backend DTOs and `password-policy.ts`:
- **Email:** trimmed, lower-cased, at most 254 characters.
- **Name:** 2–100 characters, letters (any script), spaces, `'`, `.`, `-`.
- **Password:** 12–128 characters, with a letter and a number or symbol, not a single repeated character, and not containing the email name.
- **Confirmation:** must match.
- **Code:** a 20–200 character token, or a whole pasted link.

The common-password list is deliberately **not** copied into the app, because two lists would drift. The server rejects such passwords and its message is shown.

### Email links and deep links

The backend's links are `{EMAIL_LINK_BASE_URL}/verify-email?token=…` and `/reset-password?token=…`, with base `https://app.skillsphere.example`. Every email also contains the token as a code.

- **Routing:** GoRouter routes `/verify-email` and `/reset-password` match those paths and read `token` from the query.
- **Android:** an intent filter (https, host `app.skillsphere.example`, paths `/verify-email` and `/reset-password`) plus `flutter_deeplinking_enabled` hand opened links to the router.
- **`autoVerify` is `false`.** Android 12+ only opens https links in an app *automatically* after the domain proves ownership through `/.well-known/assetlinks.json`, and a reserved `.example` domain can't host it. In development:
  - **Paste the code** from the email into the app. This always works.
  - **Or open the link through `adb`**, or after enabling the link under the app's "Open by default" settings (see `docs/SETUP.md`).
- **For production (Phase 14):**
  1. Set `EMAIL_LINK_BASE_URL` to a real domain and change the manifest `android:host` to match.
  2. Host `assetlinks.json` with the release signing certificate fingerprint.
  3. Set `autoVerify="true"`.
  4. For iOS, add Associated Domains (universal links). That needs a Mac.

### Design system

- **Theme:** `core/theme/app_theme.dart` defines `AppSpacing`, `AppRadius` and the Material 3 theme:
  - colours from the brand indigo, with contrast handled by `ColorScheme.fromSeed`;
  - rounded filled inputs, 52 px buttons and 48 px minimum tap targets.
- **Shared widgets:** `shared/widgets/` holds:
  - `AuthScaffold` (scrolls, keyboard-safe, max width 440 for tablets) and `BrandHeader`;
  - `AppTextField`, `EmailField` and `PasswordField` (show/hide toggle with screen-reader tooltips, autofill hints, password-manager friendly);
  - `PrimaryButton` (spinner, blocks double submissions), `StatusBanner` (error/info/success, announced to screen readers) and `ResultView`.

No animation or UI packages were added.

### Logging and errors

- **Logging:** debug builds log one line per request (`→ GET /auth/me`, `← 200 GET /auth/me (42 ms)`, `✕ 401 POST /auth/login code=INVALID_CREDENTIALS`).
  - **Never logged:** headers, bodies, query strings or emails.
  - **Not at all** in release builds or tests.
- **Errors:** every failure reaches the app as an `ApiException` with a `type`, a user-safe `message`, every validation message in `details`, and the backend `code`.

### Platform settings

| Setting | Where | Why |
|---|---|---|
| App id `com.adritabiswas.skillsphere`, label "SkillSphere" | Android `build.gradle.kts` / manifest, iOS `Info.plist` | |
| `INTERNET` permission | `android/app/src/main/AndroidManifest.xml` | Flutter's template only grants it to debug builds |
| Cleartext HTTP only to `10.0.2.2`, `localhost`, `127.0.0.1` | `android/app/src/debug/res/xml/network_security_config.xml` | Debug builds talk to the local backend. Release builds are HTTPS-only, and `AppConfig` rejects non-HTTPS URLs in release. |
| Backups disabled | main manifest + `res/xml/data_extraction_rules.xml` | Token safety (see above) |
| minSdk 24 (Android 7.0), targetSdk 36 | Flutter defaults | Required by flutter_secure_storage 11 |

## Student profiles and skills (Phase 6)

No database change was needed: the Phase 2 tables `profiles`, `skill_categories`, `skills` and `user_skills` already had every field.

### Backend: who can see and change what

| Endpoint | Rule |
|---|---|
| `GET /profiles/me` | Your full profile: everything below plus email, legal names (`fullName`, `firstName`, `lastName`), `isDiscoverable`, `updatedAt`, and your university id. |
| `PATCH /profiles/me` | Writes go to the profile of the user id **in the access token**. The DTO is a strict allowlist (unknown fields → 400) and the service copies only allow-listed fields into the database update, so mass assignment is impossible even if validation were bypassed. `avatarUrl` can't be set here. |
| `PUT /profiles/me/avatar`, `DELETE /profiles/me/avatar` | Only the caller's own picture. See [Profile pictures](#profile-pictures). |
| `GET /profiles/:userId` | Public fields only: `userId`, `displayName`, `headline`, `bio`, `avatarUrl`, `fieldOfStudy`, `studyLevel`, `yearOfStudy`, `timezone`, `languages`, `memberSince`, university name/short name, listings of active skills. The response is built field by field, so a new private column can't leak by accident. Hidden (`isDiscoverable = false`), unverified, suspended, deactivated and unknown accounts return the **same** `404 PROFILE_NOT_FOUND`, so the endpoint can't be used to probe which accounts exist. You can always preview your own profile. |
| `GET /skills/categories`, `GET /skills` | Read-only catalogue. Only active skills in active categories. Search is a case-insensitive "contains" on the name; `%`, `_` and `\` are escaped so they match literally. Pages of 1–50 (default 20), sorted by name. |
| `GET/POST/PATCH/DELETE /skills/me…` | Only the caller's own listings. Someone else's listing id → `404 LISTING_NOT_FOUND` (same as missing; ids of other people's data are never confirmed). `PATCH` changes only `level` and `description`. `DELETE` removes only the listing, never the catalogue skill. |

### Profile pictures

- The request body of `PUT` is the picture itself: JPEG, PNG or WebP, at most 5 MB. The server decodes it (`sharp`), so the file's content counts, not its name. It is saved as a new 512 × 512 JPEG without hidden data such as the place the photo was taken.
- Files are in `apps/backend/uploads/<database name>/avatars` (not in Git). PostgreSQL only stores the address, `profiles.avatar_url`. **Back up this folder together with the database.**
- Order: save the new file, update the profile, delete the old file. If a step fails, the previous picture stays. Demo portraits (`/media/portraits/`) are never deleted.
- Pictures are public under `/media/avatars/`, with names that can't be guessed.
- `AvatarStorage` is the only class that knows where the files are. Replace it to use online storage.

**Validation highlights**
- Names use the registration rules.
- `displayName` allows letters, digits, spaces and `' . _ -`.
- Text fields are trimmed, and an empty string clears an optional field. The bio keeps line breaks (at most one blank line in a row) and is limited to 1000 characters.
- `timezone` must be a real IANA zone; the server checks it and stores the canonical spelling (e.g. `asia/dhaka` → `Asia/Dhaka`).
- `languages` takes up to 10 ISO 639 codes, lower-cased and de-duplicated.
- `yearOfStudy` is 1–10, which the database also enforces.

**Duplicates and limits**
- The unique index `(user_id, skill_id, type)` is the real guard against duplicates: a race between two requests still ends in `409 SKILL_ALREADY_LISTED`.
- A student may teach and learn the same skill, as two listings.
- At most 50 listings per student (`409 LISTING_LIMIT_REACHED`).

**New error codes:** `PROFILE_NOT_FOUND`, `SKILL_NOT_FOUND`, `SKILL_ALREADY_LISTED`, `LISTING_NOT_FOUND`, `LISTING_LIMIT_REACHED`, `INVALID_ID`.

### Mobile: screens and routes

| Route | Screen |
|---|---|
| `/profile` | **My profile**: header, visibility, about, private email (marked "only you"), teaching/learning listings, buttons to edit, preview and manage skills. Pull to refresh. |
| `/profile/edit` | **Edit profile**: names, headline, bio, studies, languages, time zone, visibility switch. Validates like the backend and sends **only the changed fields**. |
| `/students/:userId` | **Public profile** (read-only). From My profile it's a preview with an explanation banner. `404` shows "Profile not available". |
| `/skills` | **My skills**: two sections with counts, tap to edit, bin icon to remove (confirmation dialog). |
| `/skills/add?type=TEACH\|LEARN` | **Add skill**: choose teach/learn, search (debounced), filter by category chips, page through results. Skills already listed for that type are greyed out ("Added"). Then pick a level, add an optional note and save. |
| `/skills/:listingId/edit` | **Edit skill**: level and note; "Remove from my skills" (confirmation). |

Home has cards for **My profile** and **My skills**. All of these routes need sign-in; a link opened at startup is remembered through the splash check, as in Phase 5. If a form was opened directly (from a link) with nothing underneath, saving goes to the matching list screen instead of trying to go back (`popOrGo`).

### Mobile: state and data flow

```
Screen ──watch──▶ FutureProvider (myProfileProvider, mySkillsProvider, skillCategoriesProvider,
                  publicProfileProvider(userId))  ──▶ Repository ──▶ shared Dio client (token + refresh)
Screen ──call───▶ ProfileActions / SkillActions ──▶ Repository, then ref.invalidate(...) the providers above
Add skill ──────▶ SkillSearchController (debounce 350 ms, ignores out-of-date responses, "Show more")
```

- Repositories (`ProfileRepository`, `SkillsRepository`) use the existing API client, so access tokens, refresh and the session-expired flow work unchanged. Every failure becomes an `ApiException` (`guardApi`); malformed JSON becomes "Unexpected response from the server".
- Data providers watch `currentUserIdProvider`. Their cache is dropped on sign-out or account change, and they never call the API while signed out.
- Automatic retries are off (`retry: noAutomaticRetry`). Screens show the error with **Try again**.
- After a change, `ProfileActions` and `SkillActions` invalidate every provider that shows the data, so My profile, My skills and previews refresh. Changing the display or full name also re-reads `/auth/me` (`AuthController.refreshUser`), so the home greeting updates.
- The router re-runs its redirect only when the **kind** of auth state changes, not when the same user's details are refreshed. Re-running it on a details refresh would undo a screen that had just closed.
- Ended sessions: if a token refresh is rejected while a profile or skills screen is open, the API client reports it and the router returns to sign-in with "Your session has ended".

## Skill discovery and student matching (Phase 7)

No database change: the queries use the existing tables and indexes (`user_skills (skill_id, type)`, `users (university_id)`, `users (status)`).

### One visibility rule, everywhere

`modules/profiles/visibility.ts` defines who other students may see: **role STUDENT, status ACTIVE, email verified, profile not hidden**. It exists in three forms that must agree:
- a Prisma `where` (discovery search);
- a SQL fragment (matching);
- a function for an already-loaded row (public profiles).

**Who it excludes:**
- Admins, unverified, suspended, deactivated and hidden accounts never appear in results.
- Opening such an account's profile directly gives the same `404 PROFILE_NOT_FOUND` as an unknown id, so nobody can probe which accounts exist.
- The viewer is always excluded from their own results.

**Hidden students** (an approved decision) can still use discovery for themselves. They stay invisible to others.

### Search (`GET /discovery/students`)

- **Query:** one Prisma query with `count` + `findMany` in a transaction, paginated in the database.
- **Text search:** case-insensitive `contains`, with `%` and `_` escaped. It matches display name, headline, field of study, or the name of an offered skill the student lists. Legal names and emails are never searched.
- **Filters:** skill, category, type and minimum level go into **one** `skills: { some: … }` condition, so they describe the same listing. University is a separate condition.
- **Cards:** only public columns are selected (`student-card.mapper.ts`), so private columns can't leak. Listings of inactive skills or categories are hidden.

### Matching (`GET /discovery/matches`)

Approved scoring (`modules/discovery/matching.ts`):

| Factor | Points |
|---|---|
| Candidate teaches a skill the viewer wants to learn | +10 each |
| Candidate wants to learn a skill the viewer teaches (reciprocal) | +6 each |
| Both directions present (skill exchange) | +3 once |
| Level fit per exact match: teacher's level − learner's level (Beginner 1 … Expert 4), clamped to 0–3 | +0 to +3 |
| Candidate teaches a *different* skill in a category where the viewer wants to learn | +2 per category, max 2 |
| Same university | +1 |

- **Who counts:** a candidate is a match only with at least one exact skill or related category; the university alone never counts.
- **Tie-breaking:** score, then exact "teaches what you want" count, then `lower(display_name)`, then id. The order is fully deterministic.
- **How it runs:**
  1. One parameterised SQL statement with CTEs computes every candidate's score, orders it and applies `LIMIT`/`OFFSET`. A second statement counts the total. The viewer id and paging are bound parameters; the only inlined pieces are the scoring constants.
  2. The page's students are then loaded with the public card select. Visibility is checked again, in case someone hid their profile in between.
  3. `explainMatch()` recomputes the points in TypeScript to build the reasons. The e2e tests check that its score equals the SQL score for every result.
- **Directions:** `ALL`; `CAN_TEACH_ME` (exact teach matches or related categories); `WANT_TO_LEARN_FROM_ME` (reciprocal only).
- **Presentation:** reasons are structured (`CAN_TEACH_YOU`, `WANTS_TO_LEARN_FROM_YOU`, `RELATED_CATEGORY`, `SAME_UNIVERSITY`) and the app turns them into sentences. The score is returned for transparency but never shown. Every suggestion screen says suggestions are a starting point, not a guarantee.

### Mobile: discovery feature

| Route | Screen |
|---|---|
| `/discover` | **Discover home**: search box, top 3 suggestions (compact, 2 reasons each), "Browse all students", category chips from the backend, disclaimer. Empty state explains how to get suggestions and links to My skills. |
| `/discover/search?q=&categoryId=&categoryName=` | **Find students**: debounced search (400 ms), filters sheet (skill picker reusing the catalogue search, teach/learn, category, minimum level, university), removable filter chips, "Clear filters", sort menu, cards with distinct **Teaches** / **Wants to learn** rows, "Show more" and load-on-scroll, empty/error states. |
| `/discover/matches` | **Suggested for you**: tabs All / Can teach you / Want to learn from you, full reasons, "Skill exchange possible" badge, paging, per-tab empty explanations. |

Cards open the existing **public profile** (`/students/:userId`), and Back returns to the list.

**State:**
- **Paging:** `PagedListController` is shared by search and matches. It allows one first-page load at a time (responses from older searches are ignored) and at most one "load more" in flight.
- **Search:** `studentSearchProvider` (keyed by the starting filters) holds the current `DiscoveryFilters`. Text changes are debounced; other filter changes reload at once.
- **Matches:** `matchesProvider` (keyed by direction). `SkillActions` invalidates it whenever the student's own listings change, so suggestions refresh.
- **Universities:** `universitiesProvider` feeds the filter.

All of it goes through the shared API client (token refresh and session expiry work as before), with no automatic retries.

## Learning requests and sessions (Phase 8)

### The workflow (approved)

1. A student opens another student's public profile and sends a **learning request**. It names one skill the other student teaches, a proposed start, duration and time zone, and an optional place and message.
2. The recipient sees it under **Received** and **accepts** or **declines** it. The requester can **cancel** it while it is pending.
3. **Accepting books the session**: the request becomes ACCEPTED and the session is created in one database transaction. There is no separate "schedule" step and no `POST /sessions`.
4. Both participants see the same session.
5. Either participant can:
   - **propose a new time**: the booking keeps its current time until the other person accepts; they can also decline, or the proposer can withdraw;
   - **cancel** it (affects both);
   - **mark it completed** after its end time.

```
Request:  PENDING ──accept (recipient, books session)──▶ ACCEPTED
                  ──reject (recipient)─────────────────▶ REJECTED
                  ──cancel (requester)─────────────────▶ CANCELLED      (all final)
Session:  SCHEDULED ──complete (either, after end)──▶ COMPLETED
                    ──cancel (either)──────────────▶ CANCELLED          (both final)
          SCHEDULED + proposal ──accept (other)──▶ SCHEDULED at the new time
                               ──decline (other) / withdraw (proposer)──▶ proposal removed
```

Every transition is a **conditional update** (`… WHERE id = ? AND status = 'PENDING' AND recipient_id = me`). The client can never set a status, and two concurrent actions can't both win: the second matches 0 rows. The API then re-reads the row and explains why:
- `404` if it isn't yours;
- `403` if you're the wrong participant;
- `409` if it's no longer in the right state.

### Database (migration `20261201140239`)

- **`learning_requests`:** requester, recipient, skill, message, proposed start/end (UTC), time zone, location, status, rejection note, and responded/cancelled timestamps.
- **`learning_sessions`:** request, teacher, learner, skill, start/end (UTC), time zone, location and status, plus an optional reschedule proposal (time, zone, by whom, when) and cancelled / completed metadata.
- **Integrity enforced by PostgreSQL:**
  - one session per request (unique `request_id`);
  - a composite FK that makes the session's (learner, teacher, skill) equal to its request's (requester, recipient, skill);
  - a partial unique index: one PENDING request per requester, recipient and skill;
  - CHECKs: not yourself; 15 min – 4 h; status ⇔ timestamps; proposal all-or-nothing; cancellation and completion metadata all-or-none (`num_nonnulls`) and made by a participant.
- **Deletes:** all foreign keys are `ON DELETE RESTRICT`, because booking history must never disappear silently.

### Scheduling, conflicts and time zones

- **Time input:** the client sends `startsAt` as ISO 8601 **with an offset** plus `durationMinutes` (15–240 in steps of 15). The server stores the instant in UTC (`timestamptz`).
- **Time rules:** the start must be a whole minute, at least 1 minute in the future, and at most 365 days ahead.
- **Time zone:** the IANA name the time was planned in is stored for display. Valid names are kept as sent; Node would otherwise rewrite `Asia/Kolkata` to `Asia/Calcutta`.
- **No double-booking**, in any role and even when two people click at the same moment:
  1. Accepting a request or a reschedule takes per-student advisory locks through the SQL function `learning_sessions_lock_participants(a, b)` (both students, lowest UUID first), checks for overlapping SCHEDULED sessions, then writes, all inside one transaction.
  2. A second transaction touching the same student waits for the lock, then sees the first one's committed session and is refused with `409 SESSION_CONFLICT`.
  3. The trigger `learning_sessions_no_overlap` repeats the check inside PostgreSQL on every insert or time/status change, so even writes outside the API can't double-book. Its `23P01` error is also mapped to `409`.
  4. The e2e suite runs genuinely simultaneous accepts and bookings to prove exactly one wins.
- **Calendar privacy:** a new request checks only the **requester's** calendar. The recipient's busy times are checked when they accept, so they are never revealed to strangers.
- **On the phone:** times are picked and shown in the phone's local time (with a note saying so). The request carries the student's profile time zone as the "planned in" zone.

### Privacy and authorization

- **Identity:** the user id always comes from the access token; bodies never carry participant ids or statuses (unknown fields → 400).
- **Recipients:** must pass the shared visibility rule (student, active, verified, not hidden). Unknown, hidden and ineligible recipients get the same `404 RECIPIENT_NOT_AVAILABLE`.
- **Hidden requesters:** they may still send requests (an approved decision), and the recipient then sees their public card. They stay excluded from discovery and matching.
- **Public cards only:** responses show the other participant's display name, headline, avatar and university, never email, legal names or account fields.

### Mobile

| Route | Screen |
|---|---|
| `/students/:userId/request` | **Request to learn** (from the public profile's button): skill chips from the student's teaching listings, date and time pickers, duration, place, message, a confirmation summary, then send. |
| `/requests?box=received\|sent` | **Learning requests**: two tabs, status filters, paging, inline Accept / Decline (received) and Cancel (sent), with confirmations. |
| `/requests/:id` | **Request details**: only the actions you may take; "View the session" once accepted; an expired-request explanation. |
| `/sessions?view=upcoming\|completed\|cancelled` | **My sessions**: three tabs, role-aware tiles, "Ended – mark completed" and "New time proposed" badges. |
| `/sessions/:id` | **Session details**: participant (opens their profile), time, duration, agreed zone, place, the proposal banner with Accept / Keep current time / Withdraw, Propose new time, Cancel (reason; explains it affects both), Mark completed. |
| `/sessions/:id/reschedule` | **Propose a new time**: current booking, pickers, confirmation ("stays at its current time until they accept"). |

- **Home:** shows the next session and the number of new received requests, plus links to My sessions and Learning requests.
- **State:** `BookingActions` performs each action and then invalidates every request and session list, detail and home summary provider. Paged lists reuse Phase 7's `PagedListController`.
- **Session expiry:** handled by the existing API client.
- **Other participant's view:** they get a notification (see [NOTIFICATIONS.md](NOTIFICATIONS.md)); the Home cards update live, and lists show changes when they load or are pulled to refresh.

## Real-time chat (Phase 9)

The protocol, endpoints, events and error codes are in [CHAT_API.md](CHAT_API.md). This section explains how the backend is built.

### Backend pieces (`src/modules/chat`)

| File | Role |
|---|---|
| `chat.service.ts` | All rules: eligibility, conversations, history, sending, read receipts. Used by both the REST controller and the gateway, so the two paths can never disagree. |
| `chat.controller.ts` | REST under `/api/v1/conversations`, protected by the global JWT guard like every other route |
| `chat.gateway.ts` | Socket.IO namespace `/chat`: handshake authentication, connection limit, token-expiry timer, event handlers with acknowledgements |
| `chat-notifier.ts` | Pushes server events to the `user:<id>` room of each participant |
| `chat-eligibility.ts` | The single "who may chat" rule (three indexed queries for any number of students) |
| `chat.mapper.ts` | Rows → DTOs: public participant card only, SENT/SEEN status, unread counts |
| `sliding-window-limiter.ts`, `connection-registry.ts` | In-memory rate limit (20 per 10 s) and 5-sockets-per-user limit. Single process; Redis later. |
| `ws-errors.ts` | One safe error format for socket acknowledgements; payload validation with the same DTO rules as the REST `ValidationPipe` |

### Authentication on sockets

The handshake calls the same `AccessTokenService.verify()` (signature, issuer, audience, expiry, `typ`) and `SessionService.findActiveSessionUser()` (session not revoked, account active and verified) as `JwtAuthGuard`. Both are now exported by `AuthModule`. Only then is the socket accepted and put into its user's room.

Event handlers are attached directly to each socket rather than with `@SubscribeMessage`. Nest's global HTTP guards, throttler and exception filter therefore never run in a WebSocket context, and HTTP authentication is unchanged. Every event re-checks the session, and a timer closes the socket when the access token expires.

### Sending a message

```
rate limit (per user) → clientMessageId seen before? → return stored (duplicate)
→ conversation is mine? (404) → still linked? (403 READ_ONLY)
→ BEGIN
     UPDATE conversations SET last_seq = last_seq + 1, last_message_at = <server time>   -- row lock: senders queue here
     UPDATE conversations SET <my side>_last_read_seq = <new seq>
     INSERT messages (seq = <new seq>, created_at = <same server time>)
  COMMIT  -- deferred trigger: every allocated seq has its message
→ push message:new to both users' rooms (not the sending socket)
```

- **If anything fails, both steps roll back.** A unique violation on `(sender_id, client_message_id)` means a simultaneous retry won: the stored winner is returned.
- **The database backs these rules up independently:**
  - triggers enforce `seq = last_seq` on insert, single-step counters, forward-only watermarks and append-only messages;
  - CHECKs keep watermarks between 0 and `last_seq`;
  - the deferred constraint trigger runs at commit.

### Testing

- **Unit tests** cover each piece with mocks.
- **`test/chat.e2e-spec.ts`** runs the real app, HTTP and Socket.IO clients against the isolated `skillsphere_test` database (see SETUP). Besides the API behaviour it uses three independent connection pools to prove:
  - a second transaction waits for the first one's row lock (seen in `pg_stat_activity`) and gets the next number;
  - a counter increase without a message fails at a **real COMMIT**;
  - a failed insert rolls back its number.

## Local ports

| Service | Port |
|---|---|
| Backend API | 3000 (`/api/v1`, docs at `/api/docs`) |
| Admin dashboard | 3001 |
| PostgreSQL | 5432 |
| Redis | 6379 |

## External services (later phases)

| Feature | Development | Production |
|---|---|---|
| Email | Local SMTP catcher (Mailpit) | Transactional email provider |
| Push notifications | In-app only, or your own Firebase project | Firebase Cloud Messaging |
| File uploads | Local disk (`apps/backend/uploads`, git-ignored) | Object storage (S3/R2/Cloudinary) |
| Video sessions | Meeting link field | Optional embedded video provider |
