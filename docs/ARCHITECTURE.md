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
│   ├── modules/               Feature modules - placeholders until their phase
│   │   └── auth/ users/ universities/ skills/ sessions/ chat/ reviews/ notifications/ admin/
│   └── generated/prisma/      Generated Prisma client (git-ignored)
├── test/health.e2e-spec.ts    End-to-end tests (real app + real DB)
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
2. `npx prisma migrate dev --name <change>` creates a SQL migration and applies it.
3. `npx prisma generate` builds the type-safe client.
4. `PrismaService` (one shared connection pool) is injected into services, e.g. `this.prisma.user.findUnique(...)`.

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
