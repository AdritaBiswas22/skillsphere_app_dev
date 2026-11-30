# SkillSphere

A student-to-student **skill exchange and peer mentorship** platform. Students across universities offer skills they know, learn new ones from peers, chat, schedule learning sessions, exchange learning credits, and review one another.

## Repository layout

```
skillsphere/
├── apps/
│   ├── backend/   NestJS + Prisma + PostgreSQL REST/WebSocket API
│   ├── mobile/    Flutter app for students (Riverpod, GoRouter, Dio)
│   └── admin/     Next.js admin dashboard (Tailwind, shadcn/ui)
├── docs/          Architecture, setup guide, progress checklist
└── scripts/       PowerShell helper scripts for local development
```

Each app is an independent project with its own dependencies.

## Tech stack

| Layer | Technologies |
|---|---|
| Mobile | Flutter, Dart, Riverpod, GoRouter, Dio, flutter_secure_storage, socket_io_client |
| Backend | Node.js 24 LTS, NestJS 12, TypeScript 6, Prisma 7, PostgreSQL 19, Swagger, JWT + Argon2 (Phase 3), Socket.IO (Phase 9) |
| Background jobs | Redis-compatible server + BullMQ (from Phase 10) |
| Admin | Next.js, TypeScript, Tailwind CSS, shadcn/ui |
| Notifications | Firebase Cloud Messaging (from Phase 10) |

## Getting started

1. Prepare your machine: see [docs/SETUP.md](docs/SETUP.md). Node.js 24.15 or newer is required.
2. Create the local database (you type the passwords; nothing is shown):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\setup-database.ps1
   ```
3. Start the backend:
   ```powershell
   cd apps\backend
   npm install          # also generates the Prisma client
   npm run start:dev    # http://localhost:3000/api/v1 (auto-restarts on save)
   ```
   - Health check: http://localhost:3000/api/v1/health
   - API docs (Swagger): http://localhost:3000/api/docs

## Backend commands (`apps/backend`)

| Command | What it does |
|---|---|
| `npm run start:dev` | Run the API with auto-reload |
| `npm run build` / `npm run start:prod` | Compile to `dist/` / run the compiled build |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests against the real local database |
| `npm run test:cov` | Unit tests with a coverage report |
| `npm run typecheck` | TypeScript type check |
| `npm run lint` | Lint (oxlint, type-aware) |
| `npm run format` | Format code (Prettier) |
| `npm run prisma:generate` | Regenerate the Prisma client after editing `schema.prisma` |
| `npm run prisma:status` | Show the database migration status (read-only) |
| `npm run prisma:studio` | Browse the database in a web UI |

The mobile app (Phase 4) and the admin dashboard (Phase 12) get their own sections when they are built.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) – how the pieces fit together
- [docs/SETUP.md](docs/SETUP.md) – Windows development environment setup
- [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md) – roadmap and progress checklist

## Security

Secrets (database passwords, JWT secrets, API keys) live only in git-ignored `.env` files. Each app ships a `.env.example` with placeholder values. Never commit a real `.env`.
