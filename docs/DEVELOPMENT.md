# Development notes

Commands and background information for working on the code. To install everything first, see [SETUP.md](SETUP.md).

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
| `npm run demo:seed` / `demo:start` / `demo:reset` | Separate demo environment with active students (see [docs/DEMO.md](DEMO.md)) |
| `npm run prisma:studio` | Browse the database in a web UI |

## Mobile app commands (`apps/mobile`)

| Command | What it does |
|---|---|
| `flutter test` | Unit and widget tests (fake network and storage; no backend needed) |
| `flutter test integration_test/auth_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json` | Real end-to-end auth flow on the emulator. Needs the backend and Mailpit running. Creates one fictional test account per run. |
| `flutter test integration_test/profile_skills_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json` | Real end-to-end profile and skills flow on the emulator (same prerequisites). Creates one fictional test account per run and changes only that account. |
| `flutter test integration_test/discovery_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json` | Real end-to-end discovery and matching flow on the emulator (same prerequisites). Creates one fictional test account per run; other students are only read. |
| `flutter test integration_test/booking_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json` | Real end-to-end booking flow with two fresh fictional accounts: request, accept, overlap refusal, reschedule, cancel, complete. Takes about 20 minutes, because it waits for a short session to end before marking it completed. |
| `flutter analyze` | Static analysis |
| `dart format lib test` | Format code |
| `flutter build apk --debug --dart-define-from-file=env/dev.json` | Debug APK |

The emulator reaches the backend on your PC at `10.0.2.2`. See [docs/SETUP.md](SETUP.md#6-mobile-app-appsmobile) for real phones.

## Demo data

`npm run db:seed` creates fictional data only. Every domain uses the reserved `.example` top-level domain, so it can never reach a real person or university.

| What | Count | Examples |
|---|---|---|
| Universities | 4 (1 inactive) | Northbridge University (NBU), Eastlake Institute of Technology (EIT), Riverside College of Arts (RCA) |
| Email domains | 5 (1 retired) | `northbridge.example` (accepts sub-domains), `students.eastlake-tech.example` |
| Skill categories / skills | 7 / 26 | Programming & Tech → Python, Flutter Development … |
| Accounts | 6 | `admin@skillsphere.example` (admin), `maya.fernandes@student.northbridge.example`, `sara.lindqvist@riverside-arts.example`, … (one is still pending verification) |

Demo accounts use the password in `SEED_USER_PASSWORD` in `apps/backend/.env`. It's never printed and is only stored as an Argon2id hash.

## Time zones

- **Storage:** all timestamps are stored and exchanged as **UTC instants** (`…Z` in the API), and every database session runs in UTC, through `createPgAdapter()`.
- **Display:** the app shows times in the phone's time zone. A student in Bangladesh sees 10:00Z as 16:00.
- **Sessions:** a session also stores its agreed IANA time zone.
- **Details:** see [docs/ARCHITECTURE.md](ARCHITECTURE.md#time-zones).
