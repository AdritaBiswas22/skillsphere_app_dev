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
| Backend | Node.js 24 LTS, NestJS 12, TypeScript 6, Prisma 7, PostgreSQL 19, Swagger, Argon2id (`@node-rs/argon2`), JWT (Phase 3), Socket.IO (Phase 9) |
| Background jobs | Redis-compatible server + BullMQ (from Phase 10) |
| Admin | Next.js, TypeScript, Tailwind CSS, shadcn/ui |
| Notifications | Firebase Cloud Messaging (from Phase 10) |

## Getting started

1. Prepare your machine: see [docs/SETUP.md](docs/SETUP.md). Node.js 24.15 or newer is required.
2. Create the local database (you type the passwords; nothing is shown):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\setup-database.ps1
   ```
3. Install, create the tables and load demo data:
   ```powershell
   cd apps\backend
   npm install              # also generates the Prisma client
   npm run prisma:deploy    # applies migrations (never resets or deletes data)
   npm run db:seed          # fictional demo data; safe to re-run
   ```
4. Start the backend:
   ```powershell
   npm run start:dev        # http://localhost:3000/api/v1 (auto-restarts on save)
   ```
   - Health check: http://localhost:3000/api/v1/health
   - API docs (Swagger): http://localhost:3000/api/docs

### Demo data

`npm run db:seed` creates fictional data only. Every domain uses the reserved `.example` top-level domain, so it can never reach a real person or university.

| What | Count | Examples |
|---|---|---|
| Universities | 4 (1 inactive) | Northbridge University (NBU), Eastlake Institute of Technology (EIT), Riverside College of Arts (RCA) |
| Email domains | 5 (1 retired) | `northbridge.example` (accepts sub-domains), `students.eastlake-tech.example` |
| Skill categories / skills | 7 / 26 | Programming & Tech → Python, Flutter Development … |
| Accounts | 6 | `admin@skillsphere.example` (admin), `maya.fernandes@student.northbridge.example`, `sara.lindqvist@riverside-arts.example`, … (one is still pending verification) |

Demo accounts use the password in `SEED_USER_PASSWORD` in `apps/backend/.env`. It's never printed and is only stored as an Argon2id hash.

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
| `npm run prisma:validate` | Check `schema.prisma` for errors |
| `npm run prisma:migrate:create -- --name <change>` | Write a new migration SQL file for review (does **not** touch the database) |
| `npm run prisma:deploy` | Apply pending migrations (never resets or deletes data) |
| `npm run prisma:status` | Show the database migration status (read-only) |
| `npm run db:seed` | Add the demo data (only creates missing rows) |
| `npm run prisma:studio` | Browse the database in a web UI |

The mobile app (Phase 4) and the admin dashboard (Phase 12) get their own sections when they are built.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) – how the pieces fit together
- [docs/SETUP.md](docs/SETUP.md) – Windows development environment setup
- [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md) – roadmap and progress checklist

## Security

Secrets (database passwords, JWT secrets, API keys) live only in git-ignored `.env` files. Each app ships a `.env.example` with placeholder values. Never commit a real `.env`.
