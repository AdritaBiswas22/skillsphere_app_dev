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
- Mobile and admin share the **same API**; admin-only endpoints are protected by role guards.
- No secrets live in the mobile app. Anything shipped in an app binary can be extracted.

## Responsibilities

| Module | Responsibility |
|---|---|
| **apps/mobile** | Student UI: onboarding, auth, profiles, skills, discovery, sessions, chat, reviews, notifications. Displays data and sends requests; the server enforces all rules. |
| **apps/backend** | Authentication, authorization, validation, business rules, real-time chat, background jobs, API documentation. |
| **PostgreSQL** | Permanent storage. Schema defined in `apps/backend/prisma/schema.prisma`; changes applied through Prisma migrations. |
| **apps/admin** | Staff dashboard: universities and email domains, student management, skill moderation, reports, analytics. |
| **Redis + BullMQ** | Queue for slow or scheduled work (emails, reminders, push notifications) so API requests return quickly. |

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

### Backend folder structure (Phase 1)

```
apps/backend/
├── prisma/
│   └── schema.prisma          Database schema (models arrive in Phase 2)
├── prisma.config.ts           Prisma CLI config: schema path, migrations path, DATABASE_URL from .env
├── src/
│   ├── main.ts                Starts the server (logger, shutdown hooks, port)
│   ├── app.module.ts          Root module: config, rate limiting, Prisma, health, global filter, request logging
│   ├── app.setup.ts           Shared HTTP setup: /api/v1 prefix, helmet, CORS, ValidationPipe, Swagger
│   ├── config/
│   │   └── env.validation.ts  Zod schema; the app refuses to start on invalid config
│   ├── common/
│   │   ├── filters/all-exceptions.filter.ts        Consistent JSON error responses
│   │   ├── middleware/request-logger.middleware.ts One log line per request
│   │   └── decorators/ guards/ interceptors/ pipes/ (empty until needed)
│   ├── prisma/                PrismaModule (global) + PrismaService (single DB client)
│   ├── health/                GET /api/v1/health (API + DB status, 503 when DB down)
│   ├── common/security/password-hash.ts           Argon2id hashing (OWASP parameters)
│   ├── modules/               Feature modules - placeholders until their phase
│   │   ├── universities/email-domain.ts            University email-domain matching rules
│   │   └── auth/ users/ skills/ sessions/ chat/ reviews/ notifications/ admin/
│   └── generated/prisma/      Generated Prisma client (git-ignored)
├── prisma/migrations/         SQL migration history (committed, applied in order)
├── prisma/seed.ts             Fictional demo data (create-only, idempotent)
├── test/health.e2e-spec.ts    End-to-end API tests (real app + real DB)
├── test/database.e2e-spec.ts  Schema tests: relationships and constraints (always rolled back)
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

## Mobile ↔ backend communication

1. **REST via Dio** for normal requests, e.g. `POST /api/v1/auth/login`.
2. **JWT auth**: a short-lived *access token* (about 15 min) is sent as `Authorization: Bearer …`. A long-lived *refresh token* (stored hashed on the server) obtains new access tokens.
3. **Dio interceptors** attach the token automatically. On a `401` they refresh it once and retry.
4. **flutter_secure_storage** keeps the tokens in the Android Keystore or iOS Keychain.
5. **Socket.IO** carries real-time chat. The client authenticates during the handshake with its access token.
6. The Android emulator reaches the PC's `localhost` at **`10.0.2.2`**.

## Backend ↔ database (Prisma)

1. Models are declared in `prisma/schema.prisma`.
2. `npm run prisma:migrate:create -- --name <change>` writes a SQL migration file **without touching the database**.
3. Review the SQL (and add hand-written SQL such as CHECK constraints if needed).
4. `npm run prisma:deploy` applies pending migrations. It never resets or deletes data.
5. `npm run prisma:generate` rebuilds the type-safe client.
6. `PrismaService` (one shared connection pool) is injected into services, e.g. `this.prisma.user.findUnique(...)`.

Verify at any time (both read-only): `npm run prisma:status` and `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` (exit code 0 means the database matches the schema).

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
| `profiles` | The public face of a user: name, bio, field of study, time zone, languages | `user_id` is both the primary key and the link to `users` |
| `refresh_tokens` | One logged-in device/session | `token_hash` (SHA-256 only), `family_id`, `expires_at`, `revoked_at` |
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

CHECK constraints are hand-written in the first migration (`prisma/migrations/*_init_core_schema/migration.sql`), because Prisma's schema language can't express them. Prisma ignores them when comparing schemas, so they cause no drift.

### Conventions

- **IDs:** UUID v7 (time-ordered), generated by Prisma Client. They're safe to show in URLs and index efficiently.
- **Names:** `PascalCase`/`camelCase` in TypeScript, mapped to `snake_case` tables and columns in PostgreSQL.
- **Time:** `timestamptz(3)` (UTC with milliseconds). Every table has `created_at`; editable tables also have `updated_at`.
- **Soft states instead of deletes:** `users.status` (`PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, `DEACTIVATED`) and `is_active` on universities, domains, categories and skills keep history intact.
- **Enums** are real PostgreSQL enum types (`user_role`, `user_status`, `study_level`, `user_skill_type`, `proficiency_level`).

### University email verification (how it will work in Phase 3)

1. A student registers with `maya@student.northbridge.example`.
2. `extractEmailDomain()` gives `student.northbridge.example`. `domainCandidates()` gives `["student.northbridge.example", "northbridge.example"]`.
3. One query fetches active domains (of active universities) matching those candidates.
4. `findMatchingDomain()` picks the most specific match. A parent domain counts only when `allow_subdomains = true`. Look-alikes such as `northbridge.example.evil` never match.
5. The user is created with that `university_id` and `status = PENDING_VERIFICATION`. Clicking the emailed link sets `email_verified_at` and `status = ACTIVE`.

The matching rules live in `src/modules/universities/email-domain.ts` and have unit tests. The database test suite exercises the full query.

### Room to grow (planned, deliberately not created yet)

| Phase | Planned tables | How they attach |
|---|---|---|
| 3 – Auth | `email_verification_tokens`, `password_reset_tokens` | → `users` (hashed tokens, like refresh tokens) |
| 8 – Sessions | `learning_sessions` | → mentor's TEACH `user_skills` row (the offer being booked) and → learner `users`. Times in `timestamptz`; `profiles.timezone` for display. |
| 9 – Chat | `conversations`, `conversation_participants`, `messages` | → `users` |
| 11 – Reviews | `reviews` | → a completed `learning_sessions` row, reviewer and reviewee `users` |
| 11 – Credits | `credit_transactions` (append-only ledger) | → `users` and `learning_sessions`. Balance = sum of entries, so there's no balance column that could drift. |

Because accounts are deactivated rather than deleted, these future history tables can safely reference users.

## Local ports

| Service | Port |
|---|---|
| Backend API | 3000 (`/api/v1`, docs at `/api/docs`) |
| Admin dashboard | 3001 |
| PostgreSQL | 5432 |
| Redis-compatible server | 6379 (from Phase 10) |

## External services (later phases)

| Feature | Development | Production |
|---|---|---|
| Email | Local SMTP catcher (Mailpit) | Transactional email provider |
| Push notifications | In-app only | Firebase Cloud Messaging |
| File uploads | Local disk (`apps/backend/uploads`, git-ignored) | Object storage (S3/R2/Cloudinary) |
| Video sessions | Meeting link field | Optional embedded video provider |
