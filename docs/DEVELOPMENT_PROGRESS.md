# SkillSphere – Development Progress

Legend: `[x]` done and verified · `[~]` in progress · `[ ]` not started

## Phase 0 – Environment setup ✅ (verified 2026-12-01)

- [x] 0.1 Inspect environment and produce a diagnostic report
- [x] 0.2 Android Studio & SDK
  - [x] SDK consolidated at `E:\dev\Android\Sdk` (copied, 28,412 files and hashes verified; Android Studio repointed)
  - [x] Command-line Tools 23.0 installed (SHA-1 verified)
  - [x] NDK 28.2.13676358 installed; Platform 36 auto-installed by Gradle
  - [x] `flutter doctor`: Android toolchain OK, all licenses accepted
  - [ ] Remove the old SDK copy at `%LOCALAPPDATA%\Android\Sdk` (**awaiting user approval**)
- [x] 0.3 Android emulator
  - [x] AVD `SkillSphere_Pixel_8` (Pixel 8, Android 17 / API 37, x86_64, Google Play)
  - [x] `ANDROID_AVD_HOME` configured; `flutter emulators` and `flutter devices` detect it
  - [x] Sample Flutter app built, installed and launched (screenshot verified)
- [x] 0.4 PostgreSQL
  - [x] PostgreSQL 19.0 already installed; service `postgresql-x64-19` running, automatic start
  - [x] PostgreSQL `bin` on user `Path`; `psql --version` → 19.0
  - [x] Role `skillsphere` (LOGIN, CREATEDB) + database `skillsphere_dev` (UTF-8) created
  - [x] Connection verified: `current_database = skillsphere_dev`, `current_user = skillsphere`
- [x] 0.5 Final verification (flutter doctor -v, devices, versions, pg_isready, DB login)
- [x] 0.6 Workspace initialised
  - [x] Monorepo folders, Git repository (`main`, no commits yet)
  - [x] `.gitignore` (verified `apps/backend/.env` is ignored), `.gitattributes`, `.editorconfig`, `.vscode/extensions.json`
  - [x] `README.md`, `docs/ARCHITECTURE.md`, `docs/SETUP.md`, this file

## Phase 1 – Backend foundation ✅ (verified 2026-12-01)

- [x] Prerequisite: Node.js upgraded 24.2.0 → 24.22.3 LTS (NestJS 12 needs ≥ 24.15; npm 11.3 install crash fixed)
- [x] 1.1 NestJS 12.6 app initialised (ES modules, TypeScript 6.0); bare server started and answered HTTP
- [x] 1.2 Dependencies installed and pinned; `npm audit` → 0 vulnerabilities
  - Runtime: `@nestjs/config`, `zod`, `class-validator`, `class-transformer`, `@nestjs/swagger`, `helmet`, `@nestjs/throttler`, `@prisma/client` + `@prisma/adapter-pg` (7.10.1)
  - Dev: `prisma` (7.10.1), `dotenv`, plus the NestJS 12 defaults (Vitest, oxlint, Prettier, Supertest)
- [x] 1.3 Modular architecture: `config/`, `common/{filters,middleware,guards,decorators,interceptors,pipes}`, `prisma/`, `health/`, `modules/*` placeholders
- [x] 1.4 Environment configuration: Zod-validated `.env` (port, DB URL, CORS, Swagger, throttling, health timeout); `.env.example` committed
- [x] 1.5 Prisma 7 configured (`prisma.config.ts`, `schema.prisma`, generated client); global `PrismaService` connects at startup
- [x] 1.6 `/api/v1` prefix, helmet security headers, CORS allow-list, global `ValidationPipe`, rate limiting
- [x] 1.7 `GET /api/v1/health` → 200 `{status, timestamp, uptimeSeconds, environment, database{status, latencyMs}}`; 503 when the DB is down
- [x] 1.8 Swagger UI at `http://localhost:3000/api/docs`, OpenAPI JSON at `/api/docs-json`
- [x] 1.9 Logging (NestJS logger, JSON in production, per-request log line) and global exception filter (consistent error JSON, no leaked internals)
- [x] 1.10 Verification
  - [x] TypeScript typecheck and `nest build` pass
  - [x] oxlint: 15 files, 111 rules, 0 problems; Prettier check passes
  - [x] Unit tests: 9/9 passed (env validation, health service up/down/timeout)
  - [x] E2E tests: 9/9 passed (real DB health 200, helmet headers, CORS allow/deny, prefix, 404 format, Swagger UI + spec, simulated DB outage → 503)
  - [x] Live server: health 200 with DB up (3 ms), Swagger 200, 404 error format, security headers checked with curl

## Housekeeping (2026-12-01)

- [x] Re-verified that Android Studio, Flutter, `ANDROID_HOME`, adb and the emulator all use `E:\dev\Android\Sdk`; a clean Flutter build ran on the emulator
- [x] Old SDK copy at `%LOCALAPPDATA%\Android\Sdk` deleted (approved by the user; 4.17 GB freed)
- [x] Git checked (secrets, generated files and build output ignored); first commit `b5a4493` created (approved by the user)

## Phase 2 – Database design ✅ (verified 2026-12-01)

- [x] 2.1 Inspected the NestJS 12 / Prisma 7.10.1 setup and Prisma 7 migration and seed conventions; confirmed `skillsphere_dev` was empty
- [x] 2.2 Schema: `University`, `UniversityDomain`, `User`, `RefreshToken`, `Profile`, `SkillCategory`, `Skill`, plus the `UserSkill` join table (needed for many teach/learn skills per student)
  - [x] UUID v7 primary keys, `snake_case` table and column mapping, `timestamptz` timestamps
  - [x] Enums: `UserRole`, `UserStatus`, `StudyLevel`, `UserSkillType`, `ProficiencyLevel`
  - [x] 7 foreign keys (Cascade where data belongs to its parent, Restrict to protect students' data), 10 unique and 8 regular indexes
  - [x] 6 hand-written CHECK constraints (lower-case email, Argon2id-only password hashes, SHA-256-only refresh-token hashes, domain format, ISO country code, year of study range)
- [x] 2.3 First migration `20261130205243_init_core_schema`: created with `--create-only`, reviewed (no DROP/TRUNCATE/DELETE), applied with `migrate deploy` (no reset possible)
  - [x] `migrate status`: up to date; `migrate diff`: no drift; `migrate dev --create-only` probe produced an empty migration (moved out of the project)
- [x] 2.4 Argon2id helper (`src/common/security/password-hash.ts`, OWASP parameters), shared with Phase 3
- [x] 2.5 University email-domain matching rules (`src/modules/universities/email-domain.ts`): exact and sub-domain matches, look-alike protection
- [x] 2.6 Seed (`prisma/seed.ts`): 4 universities, 5 domains, 7 categories, 26 skills, 6 accounts with profiles, 17 skill listings. All fictional, on `.example` domains. Create-only, transactional, refuses to run in production, self-checks domain resolution. A second run changed nothing.
- [x] 2.7 Verification
  - [x] `prisma validate`, `prisma generate`, migration status and drift check
  - [x] TypeScript typecheck, `nest build`, oxlint (21 files, 0 problems), Prettier
  - [x] Unit tests: 25/25 (adds Argon2id hashing ×4, email-domain rules ×12)
  - [x] E2E tests: 30/30 (adds 21 database tests: relationships, cascades, unique, CHECK and Restrict constraints, and a check that the database is left unchanged)
  - [x] Live server: health 200 with the new schema
- [x] Phase 2 committed as `86ac898` (approved by the user)

## Phase 3 – Authentication ✅ (verified 2026-12-01)

- [x] 3.1 Inspected existing code; reused Argon2id hashing, email-domain rules, PrismaService, global rate limiter and error filter
- [x] 3.2 Design approved by the user: one-time token table, `revoked_reason`, `full_name`, enumeration-safe duplicate registration, Mailpit
- [x] 3.3 Migration `20261201053918_add_auth_tokens_and_full_name`: created with `--create-only`, hand-edited (`full_name` added safely and filled for the 6 existing profiles), applied with `migrate deploy`; no drift; seed and Phase 2 tests updated
- [x] 3.4 Packages: `@nestjs/jwt` 12.0.5, `nodemailer` 10.6.1 (exact pins, 0 vulnerabilities, no install scripts)
- [x] 3.5 Mailpit v1.34.0 (SHA-256 verified, localhost only) + `scripts/start-mailpit.ps1`; `tools/` git-ignored
- [x] 3.6 Config: JWT secret (generated into `.env`, hidden), token lifetimes, rate limits, mail settings; non-local SMTP refused outside production
- [x] 3.7 Security helpers: secure random tokens + SHA-256 hashing; password policy (12–128 chars, letter + number/symbol, not common, not containing the email name)
- [x] 3.8 Mail module (SMTP / in-memory) with HTML-escaped templates and masked logging
- [x] 3.9 Auth module and 10 endpoints
  - [x] Registration with university-domain matching, enumeration-safe duplicate handling and pre-registration protection
  - [x] Email verification (24 h, single-use, newest link only) and resend with cooldown
  - [x] Login with identical errors for unknown email / wrong password, constant-time check, status checks after a correct password
  - [x] JWT access tokens (HS256, 15 min, pinned issuer/audience/algorithm, minimal claims) and a global secure-by-default guard (`@Public()` to opt out) with an instant session check
  - [x] Refresh-token rotation, reuse detection (whole session revoked), expiry, device info
  - [x] Logout (this device) and logout-all
  - [x] Forgot/reset password (30 min, single-use, all sessions revoked, "password changed" email)
  - [x] Rate limits: per IP per endpoint, per email; `429 RATE_LIMITED`
  - [x] Error responses carry a machine-readable `code`; no passwords or tokens in responses or logs
- [x] 3.10 Verification
  - [x] `prisma validate`, migration status, drift check, typecheck, `nest build`, oxlint (48 files, 0 problems), Prettier, `npm audit` (0)
  - [x] Unit tests: 43/43 (adds config ×4, tokens ×4, password policy ×8, emails ×3)
  - [x] E2E tests: 74/74 (adds 38 auth tests, 3 rate-limit tests, 3 new constraint tests). Isolated test data, cleaned up, row counts verified.
  - [x] Live check through Mailpit: register → email → verify → login → me → refresh → reuse detected → forgot-password email

- [x] Phase 3 committed as `cb37307` (approved by the user)

## Phase 4 – Flutter foundation ✅ (verified and committed 2026-12-01)

- [x] 4.1 Inspected the repo, docs, the backend auth contract (fields, error format, codes) and package compatibility. No backend changes needed.
- [x] 4.2 Flutter project in the empty `apps/mobile` (`com.adritabiswas.skillsphere`, Android + iOS); feature-first `lib/` structure
- [x] 4.3 Dependencies (exact pins): flutter_riverpod 3.5.0, go_router 18.1.4, dio 5.11.1, flutter_secure_storage 11.2.0, material_ui 1.11.1 (Flutter 3.47+ Material package). Code generation and a logging package deliberately not added.
- [x] 4.4 Riverpod providers for config, storage, network adapter, refresher, Dio, repository, auth state and router (all overridable in tests)
- [x] 4.5 GoRouter with splash / sign-in placeholder / home placeholder and a pure, tested `authRedirect` route guard
- [x] 4.6 `SecureTokenStorage` (save/read/clear; malformed or unreadable values handled safely); Android backups disabled
- [x] 4.7 Dio client: base URL from `API_BASE_URL`, JSON, timeouts, `ApiException` error mapping, redacting logs, tokens only on protected endpoints
- [x] 4.8 Single-flight refresh: concurrent 401s share one `POST /auth/refresh`; a stale 401 reuses the newer token; retry at most once; public endpoints never refreshed; a rejected refresh clears tokens and reports the expired session once; offline keeps tokens
- [x] 4.9 `AuthController`: loading / unauthenticated (signedOut, sessionExpired, offline) / authenticated; startup confirms the session with the server; login and logout methods (no UI yet)
- [x] 4.10 Tests: 47/47 (storage 7, errors 5, API client 8, refresh 8, auth state 11, router 7, app smoke 1). A mutation check proved the concurrency test fails when single-flight is removed.
- [x] 4.11 `dart format` clean, `flutter analyze` no issues, debug APK built, installed and launched on `SkillSphere_Pixel_8`; APK manifest checked (INTERNET, allowBackup=false, debug-only cleartext to 10.0.2.2/localhost)

- [x] Phase 4 committed as `1e02776` (approved by the user)

## Phase 5 – Mobile authentication ✅ (verified and committed 2026-12-01)

- [x] 5.1 Inspected the Phase 4 code and the real backend contract (DTOs, messages, error codes, email link format `{EMAIL_LINK_BASE_URL}/verify-email?token=` and `/reset-password?token=`). No backend changes needed.
- [x] 5.2 Login screen (show/hide password, forgot link, register link, loading, field validation, specific errors, "Verify email" next step for unverified accounts)
- [x] 5.3 Registration screen (name, university email, password + confirm; mirrors the backend rules; the server decides the domain; no auto sign-in; duplicate emails get the same result)
- [x] 5.4 Email verification (auto-verify from link, manual code or pasted link, expired/used handling, resend with 60 s cool-down)
- [x] 5.5 Forgot-password (generic response) and reset-password screens (code from link or email, new password + confirm; ends the local session if signed in)
- [x] 5.6 Router: public routes, signed-out-only routes, deep links remembered through the startup check (`/splash?from=`, in-app paths only)
- [x] 5.7 Design system: `AppSpacing`, `AppRadius`, themed inputs and buttons; `AuthScaffold`, `BrandHeader`, `AppTextField`, `EmailField`, `PasswordField`, `PrimaryButton`, `StatusBanner`, `ResultView`
- [x] 5.8 Android deep links for the backend's email links (intent filter for `https://app.skillsphere.example`, `autoVerify=false` in development)
- [x] 5.9 Tests: 93/93 unit + widget tests. A real end-to-end integration test (`integration_test/auth_flow_test.dart`) passes 10/10 on the emulator against the real backend and Mailpit.
- [x] 5.10 Deep links checked on the emulator via `adb` (cold start → verify screen; running app → reset screen)
- [x] 5.11 `dart format` clean, `flutter analyze` no issues, debug APK built and installed
- [x] Removed the unused Phase 4 file `lib/features/auth/presentation/sign_in_placeholder_screen.dart` (approved by the user; replaced by `LoginScreen`)
- Note: each integration-test run creates one fictional account `mobile.it.<random>@student.northbridge.example` (4 so far); seeded demo accounts are untouched.

## Phase 10 – Notifications and background jobs ✅ (verified 2026-12-03; push notifications switched off)

Design, API and setup: [NOTIFICATIONS.md](NOTIFICATIONS.md).

- [x] 10.1 Audit of the existing features and triggers.
- [x] 10.2 Backend `NotificationsModule` and an additive migration (`notifications`, `device_tokens`).
- [x] 10.3 Notifications for requests, bookings, cancellations, reminders and chat messages, without changing their rules.
- [x] 10.4 Redis and BullMQ: reminders (24 h and 1 h before), push delivery with retries, restored jobs, graceful shutdown.
- [~] 10.5 Firebase Cloud Messaging: implemented on both sides and tested with a fake. Switched off for now; **not yet tried with a real Firebase project.**
- [x] 10.6 Mobile: bell with unread count on Home, notification centre, live updates, navigation.
- [x] 10.7 Tests: 341 backend unit, 313 backend e2e and 375 Flutter tests pass.
- [x] 10.8 Live demo on `skillsphere_test` (Maya in the app, Sara in a test client): request, acceptance, booking, chat message and the real 1-hour reminder were delivered live and marked as read.
- [x] Migration applied to `skillsphere_dev` with approval; existing data identical before and after.
- [x] 10.9 Reliability fixes: accurate late reminders, reschedule notifications, live request and session screens, retried reminders. The additive migration was applied to `skillsphere_dev` and `skillsphere_test` with approval; existing data identical before and after.

## Phase 10.5 – Demo environment ✅ (verified 2026-12-04)

How to use it: [DEMO.md](DEMO.md).

- [x] Profile pictures in the whole app (the initial is shown when there is none).
- [x] Separate database `skillsphere_demo`, created from the existing migrations. No new migration.
- [x] 18 fictional Bangladeshi students with bookings, chats and notifications.
- [x] Start and reset scripts with safety checks.
- [x] Tests: 344 backend unit, 314 backend e2e and 379 Flutter tests pass.
- [x] 18 AI-generated portraits ([DEMO_PORTRAITS.md](DEMO_PORTRAITS.md)).

## Profile pictures (built 2026-12-04, tried on a real phone 2026-12-10)

Design: [ARCHITECTURE.md](ARCHITECTURE.md#profile-pictures). No database change.

- [x] Backend: upload, replace and remove your own picture. New package: `sharp`.
- [x] App: camera icon on My profile and Edit profile, gallery or camera, crop, preview, progress. New package: `image_picker`.
- [x] Tests for uploads, refused files, failures and cancelling, plus a check on a copy of the demo data.
- [x] Real phone, 2026-12-10 (Android 15, seen from a second phone with Android 16): taking a photo and choosing from the gallery both save and show to other students; a failed upload keeps the old picture. Denying the camera was tried later the same evening: Android asked again, and after refusing, the app explained where to allow it; the picture stayed. Details: test 17 in [VIDEO_DEVICE_TESTS.md](VIDEO_DEVICE_TESTS.md).

## Phase 9 – Real-time chat ✅ (backend and Flutter implemented and verified on the emulator 2026-12-02)

- [x] 9.1 Plan approved:
  - chat only between linked students (pending/accepted request or scheduled/completed session), history readable afterwards;
  - one conversation per pair;
  - per-conversation sequence numbers with forward-only read watermarks;
  - limits: 2,000 characters, 20 messages per 10 s, 30 per page, 5 connections per user.
- [x] 9.2 Migration `20261201172443_add_chat_conversations_and_messages`:
  - two reviews added append-only triggers (UPDATE/DELETE/TRUNCATE), `seq = last_seq` on insert, single-step counters and a deferred commit-time check;
  - rehearsed in a rolled-back transaction (45 checks);
  - applied with approval: additive, existing rows unchanged, no drift.
- [x] 9.3 Backend `chat` module:
  - REST under `/api/v1/conversations` (list, unread count, open, details, history with `beforeSeq`/`afterSeq`, send, mark read);
  - Socket.IO namespace `/chat` (handshake JWT auth, per-event session check, close on token expiry, 5 connections per user, `message:send`/`conversation:read` with acknowledgements, `message:new`/`conversation:read`/`chat:error` pushes);
  - Swagger + [docs/CHAT_API.md](CHAT_API.md).
- [x] 9.4 Sending: row-locked counter, then the insert, then COMMIT (deferred check). `clientMessageId` de-duplication, including simultaneous retries. A shared rate limit for HTTP and socket.
- [x] 9.5 Isolated test database `skillsphere_test`: created and migrated automatically by `test/support/test-database.ts`. The chat e2e suite runs there, because messages are append-only and their senders can't be deleted. `skillsphere_dev` is only read, and the suite checks it is unchanged.
- [x] 9.6 Tests:
  - unit: eligibility, mapping, validation, limiter, connection registry, socket errors, service and gateway;
  - e2e: 40 tests, including two sockets per user, real two-connection lock waiting, a real COMMIT of the deferred check, rollback, duplicates, read-only, reconnect + `afterSeq`;
  - all earlier suites still pass.
- [x] 9.7 Flutter chat:
  - data layer: models, repository and a Socket.IO client that refreshes the access token;
  - state: one app-wide connection, the conversation list and a thread controller (ordering by `seq`, `afterSeq` catch-up, pending messages by `clientMessageId`, socket first with HTTP fallback, debounced read receipts);
  - UI: Messages list, chat screen, unread badge on Home, connection banner, and "Message" buttons on profiles, requests and sessions;
  - verified on the emulator with two accounts: live delivery both ways, read receipts, unread counts, reconnection and catch-up.
  - Fixed after that test: Seen now updates live after a reply (the server sends `conversation:read` after each committed send), and the Home unread badge stays round.
- [x] 9.8 **Time-zone correction** (a pre-existing issue found while testing chat):
  - **Cause:** the PostgreSQL server runs sessions in `Asia/Dhaka`. Prisma 7's `@prisma/adapter-pg` writes a `Date` as its UTC clock time without an offset (PostgreSQL read it as Dhaka time) and, when reading, replaces the session offset with `+00:00`.
  - **Effect:** the app always showed correct times, but stored instants were 6 hours early, and SQL `now()` / column defaults were read 6 hours late.
  - **Code (done):**
    - every connection (API, seed, tests) is created by `createPgAdapter()` with `TimeZone=UTC`;
    - the API refuses to start if its session isn't UTC or the database hasn't been converted;
    - new tests: `test/timezone.e2e-spec.ts` and a Flutter display test.
  - **Data migration** `20261201190230_store_timestamps_in_utc`:
    - **Rehearsed** on `skillsphere_tzcheck`, a clone restored from the verified backup: 719/719 app-visible instants unchanged, guards tested, full e2e suite passed. The clone was then dropped.
    - **`skillsphere_test`** was recreated (its test data had mixed timestamp origins).
    - **✅ Applied to `skillsphere_dev` on 2026-12-01 (19:3x UTC) with approval**, after the pre-apply checks: content fingerprints and write counters unchanged since the backup, no connections, backend stopped.
      - **Final file:** SHA-256 `aef9a6e0…`. Its database allow-list is `skillsphere_dev` only (Option B).
      - **Results:** 719/719 app-visible instants unchanged, every stored value +6 h, new sessions UTC, triggers and constraints intact, migration checksums MATCH.
      - **Afterwards:** the API starts (guard passes), and all unit (306) and e2e (299) tests pass.
      - **Backup:** `…_pre-utc-correction.dump`, kept outside the repository.

## Phase 8 – Learning sessions and booking ✅ (verified and committed 2026-12-01 as `23880ed`)

- [x] 8.1 Inspected the repository at `ae71278`. The booking lifecycle and schema were proposed first; decisions approved by the user:
  - a request proposes the time, and accepting books the session;
  - per-student advisory locks prevent double-booking;
  - either participant can complete after the end time;
  - hidden students may send requests.
- [x] 8.2 Migration `20261201140239_add_learning_requests_and_sessions`. It was reviewed twice; the review added stronger CHECKs, a composite FK, a partial unique index and a database overlap trigger. It was applied with approval: additive, existing rows unchanged, no drift.
- [x] 8.3 Backend:
  - `learning-requests` module: send, received/sent lists, details, accept (books the session atomically), reject, cancel;
  - `sessions` module: list, details, reschedule propose / accept / decline / withdraw, cancel, complete;
  - Swagger docs; conditional-update state transitions; locked transactions; trigger errors mapped to `409`.
- [x] 8.4 Bug found and fixed: Node's ICU turns some valid IANA zones into legacy aliases (`Asia/Kolkata` → `Asia/Calcutta`). `canonicalTimeZone()` now keeps valid names as sent. This also affects Phase 6 profiles.
- [x] 8.5 Mobile:
  - Request to learn (from public profiles), Learning requests (received/sent, filters, accept/decline/cancel), Request details;
  - My sessions (upcoming/completed/cancelled), Session details, Propose a new time;
  - cancel and complete confirmations; Home summaries and links.
- [x] 8.6 Mobile bugs found by tests and fixed:
  - the request form sent "UTC" unless the profile had been opened before (it now loads the profile time zone on demand);
  - the reason dialog disposed its text field while still closing (a crash).
- [x] 8.7 Backend tests:
  - unit tests for the time rules, error mapping, permission flags, both services (every rule and refusal path), DTOs and controllers;
  - an e2e suite covering the full workflow, auth on every endpoint, privacy, duplicates (including simultaneous), conflicts (requester, recipient, simultaneous accepts and bookings, the trigger outside the API), expired requests, rescheduling, cancellation, completion and validation;
  - all earlier suites still pass.
- [x] 8.8 Mobile tests: models, repository, rules, providers/refresh, every screen (form validation, confirmations, accept/decline/cancel, filters, empty/error states, proposals, reschedule, cancel, complete, home summaries) and route protection. The two Phase 5 login tests now pick out the login request, because Home also loads its summary.
- [x] 8.9 Real integration test `integration_test/booking_flow_test.dart` with two fresh fictional accounts on the emulator.
- Note: each booking integration-test run creates two fictional accounts `mobile.it.book.*@student.northbridge.example`.

## Phase 7 – Skill discovery and student matching ✅ (verified and committed 2026-12-01 as `ae71278`)

- [x] 7.1 Inspected the repository (clean at `a7b4602`), schema, seed data, Phase 6 profiles/skills, visibility rules, API and Flutter conventions. **No schema change and no migration.**
- [x] 7.2 Decisions approved by the user before implementation:
  - the scoring and tie-breaking rules;
  - hidden students may still browse;
  - one student-only visibility rule, also applied to `GET /profiles/:userId`.
- [x] 7.3 Backend:
  - shared visibility rule (`profiles/visibility.ts`);
  - `GET /discovery/students` (public-field search, filters on the same listing, pagination, sorting);
  - `GET /discovery/matches` (SQL-ranked, parameterised, paged, with explained reasons and directions);
  - `GET /universities`;
  - Swagger docs. The public profile now uses the shared rule and hides listings in inactive categories.
- [x] 7.4 Mobile:
  - Discover home, Find students (debounce, filters sheet with catalogue skill picker, chips, sort, paging) and Suggested for you (3 tabs, reasons, exchange badge, disclaimer);
  - cards open the existing public profile;
  - Home "Discover students" card;
  - suggestions refresh when your own skills change.
- [x] 7.5 Bug found by the widget tests and fixed: in the search screen's horizontal filter row, the theme's full-width buttons got infinite width (a layout crash). Those buttons now size to their content.
- [x] 7.6 Backend tests:
  - unit tests for the matching rules, query building, service, controller and DTO validation;
  - an e2e suite covering ranking with exact expected scores and ties, SQL/TypeScript score agreement, directions, paging, every filter and combinations, and self-exclusion;
  - hidden, suspended, unverified and admin accounts excluded everywhere, no private fields or legal-name/email search, invalid input, cleanup;
  - all earlier suites still pass.
- [x] 7.7 Mobile tests:
  - models, filters, reason sentences, the repository;
  - providers: debounce, immediate filter reloads, single load-more, stale responses, retry, refresh after skill changes, signed-out;
  - widget tests for every screen: suggestions, empty/error states, search, filters, chips, sort, paging, navigation to profiles and back, tabs, sign-in required;
  - route protection.
- [x] 7.8 Real integration test `integration_test/discovery_flow_test.dart` on the emulator against the real backend, PostgreSQL and Mailpit.
- Note: each discovery integration-test run creates one fictional account `mobile.it.disc.<random>@student.northbridge.example`.

## Phase 6 – Student profiles and skills ✅ (verified and committed 2026-12-01 as `a7b4602`)

- [x] 6.1 Inspected the repository (clean at `49f54dd`), schema, migrations, seed data, modules, guards, DTO conventions and the Flutter architecture. The existing tables already support everything: **no schema change and no migration**. No data was reset or deleted.
- [x] 6.2 Backend `ProfilesModule`: `GET/PATCH /profiles/me`, `GET /profiles/:userId`. Strict allowlist (no mass assignment), length/format validation, IANA time-zone check, own-profile edits only, public view without private data, one 404 for hidden/inactive/unknown accounts, Swagger docs.
- [x] 6.3 Backend `SkillsModule`: `GET /skills/categories`, `GET /skills` (search, category filter, pagination), `GET/POST /skills/me`, `PATCH/DELETE /skills/me/:listingId`. Ownership checks, duplicate prevention (409), inactive skills excluded, catalogue never modified, Swagger docs.
- [x] 6.4 Shared backend pieces: `UuidParamPipe` (400 `INVALID_ID`), text clean-up transforms, `NAME_PATTERN` exported from the auth DTOs for reuse.
- [x] 6.5 Bug found by the e2e tests and fixed: Prisma does not escape `%` / `_` in `contains` searches, so searching "%" matched every skill. Wildcards are now escaped.
- [x] 6.6 Mobile: My profile, Edit profile, Public profile (and own preview), My skills, Add skill (search + category filter + paging), Edit skill, remove with confirmation; Home links; Riverpod providers + repositories on the existing API client.
- [x] 6.7 Mobile bugs found by tests and fixed:
  - Re-reading the user after a name change re-ran the router and undid the closed Edit screen. The router now ignores detail refreshes for the same user.
  - Pull-to-refresh let the provider's error escape. It is now swallowed, because the screen already shows it.
  - A form opened directly from a link crashed on save ("nothing to pop"). Saving now goes to the list screen instead.
- [x] 6.8 Backend tests: unit tests for both services, the DTO rules and the UUID pipe. A new e2e suite covers every endpoint: auth, ownership, invalid input, duplicates, pagination, filtering, missing records, no data leaks, row counts restored. All earlier suites still pass.
- [x] 6.9 Mobile tests: validators, models, repositories, providers (caching, invalidation, sign-out, debounced search, stale responses, paging, retry), and widget tests for every screen, navigation and session expiry. All 93 Phase 5 tests still pass.
- [x] 6.10 Real integration test `integration_test/profile_skills_flow_test.dart` on the emulator against the real backend, PostgreSQL and Mailpit.
- Note: each integration-test run creates one fictional account `mobile.it.ps.<random>@student.northbridge.example`. Seeded demo accounts are untouched.

## Roadmap

- [x] Phase 2 – Database design (see above)
- [x] Phase 3 – Authentication (see above)
- [x] Phase 4 – Flutter foundation (see above)
- [x] Phase 5 – Mobile authentication (see above)
- [x] Phase 6 – Student profiles and skills (see above)
- [x] Phase 7 – Skill discovery and student matching (see above)
- [x] Phase 8 – Learning sessions and booking (see above)
- [x] Phase 9 – Real-time chat (see above)
- [x] Phase 10 – Notifications, Redis, BullMQ (see above)
- [x] Phase 11 – Reviews and learning credits: launched on `skillsphere_demo` 2026-12-12 (see [phase-11/](phase-11/))
- [x] Phase 11.5 – Video classes (see [VIDEO_CLASSES.md](VIDEO_CLASSES.md)): **closed 2026-12-11.** Tests 8, 15, 19 and iOS are knowingly postponed to the pre-release check
  - [x] Backend: joining and tokens
  - [x] Backend: closing rooms, revoking tokens, 15-minute reminder
  - [x] App: join button, call screen, camera and microphone permissions (tested with a fake, and on two Android phones 2026-12-10)
  - [x] App: background, reconnecting, screen on, loudspeaker (tested with fakes, and on two Android phones 2026-12-10)
  - [x] App: audio routes shown, headset/loudspeaker switch, Bluetooth without any permission (tested with fakes; earpiece, loudspeaker and a wired headset also on a real phone; Bluetooth not on real hardware)
  - [x] Final code and security review (11.5.7): all backend and Flutter tests pass
  - [x] 11.5.8 Tests on real phones: first **deferred** to a pre-release verification phase (decided 2026-12-06 to move on to Phase 12). The 21 tests are in [VIDEO_DEVICE_TESTS.md](VIDEO_DEVICE_TESTS.md); disputes also need the Phase 11 launch. **Resumed 2026-12-10:** first real video calls between two phones (Android 15 and Android 16, real LiveKit Cloud). Status after the audit of 2026-12-10, updated after tests 1, 9, 12, 16, 17, 18 and 21 the same evening, 21 tests: **18 PASSED** (1–7, 9–14, 16–18, 20, 21: joining and waiting for the other student, seeing and hearing each other, mute, camera off/on, camera switching, earpiece/loudspeaker, wired headset, locking the phone, switching apps, reconnecting after Wi-Fi drops of 10 seconds and over 2 minutes, leaving and rejoining, cancelling during a call, screen kept on, profile picture by camera and gallery including a refused camera, the 15-minute reminder with Redis, the room closing by itself 15 minutes after the end, an outsider can't see or join the session), **2 BLOCKED** (8, no Bluetooth headset available; 15, needs the Phase 11 launch), **1 NOT TESTED** (19, postponed by the tester's decision on 2026-12-11), 0 failed. Still unverified: Bluetooth headsets, the two-person limit and iOS
  - [x] **Closed 2026-12-11** by the user's decision: 18 of 21 phone tests passed, none failed. **Postponed to the pre-release check:** test 8 (Bluetooth headset; none available), test 15 (disputes during a call; needs the Phase 11 launch), test 19 (two-person limit with a third device; postponed by the user) and the iOS app (needs a Mac). Until then, the two-person limit rests on the backend only giving tokens to the two booked students; `maxParticipants: 2` is unproven on real devices
- [x] Phase 12 – Admin dashboard: launched on `skillsphere_demo` 2026-12-12; committed as `298b281` (approved by the user, not pushed)
  - [x] 12.1 Audit (read-only)
  - [x] 12.2 Admin authorization: `@Roles()`, `RolesGuard`, `@AdminController()`, empty `AdminModule` (no admin endpoints yet). Before admin testing: change the old seeded admin password in `skillsphere_dev`
  - [x] 12.2.1 / 12.2.2 Database-backed admin authorization tests (`test/admin-authorization.e2e-spec.ts`), run with all API tests on temporary databases
  - [x] 12.3 Dispute resolution database design: [phase-12/DISPUTE_RESOLUTION_DESIGN.md](phase-12/DISPUTE_RESOLUTION_DESIGN.md). **Not applied**; validated on a temporary database (22/22). Business decisions approved 2026-12-11 (12.4A)
  - [x] 12.4 preparation: [phase-12/PHASE_12_4_IMPLEMENTATION_PLAN.md](phase-12/PHASE_12_4_IMPLEMENTATION_PLAN.md) (readiness review, endpoints, steps 12.4A–F). Nothing implemented
  - [x] 12.4A Decisions: [phase-12/PHASE_12_4_DECISIONS.md](phase-12/PHASE_12_4_DECISIONS.md) **approved 2026-12-11**: A–M and O as recommended, N with corrections N1–N5 ([phase-12/PHASE_12_4_FINAL_REVIEW.md](phase-12/PHASE_12_4_FINAL_REVIEW.md)), plus the review's additions for E, H, I, J, L, M, O. The SQL needed no rule change (comments only); `validate.mjs` re-run on a temporary database: 22 passed, 0 failed, database deleted. Still needing their own approval: dashboard packages, backend web session routes (12.4F-1), the launch
  - [x] 12.4B Admin dispute list and detail endpoints (2026-12-11, acknowledged): `GET /api/v1/admin/disputes` (open oldest first / resolved newest first, paged; never the reason, emails or notes) and `GET /api/v1/admin/disputes/:sessionId` (reason, both participants with email and balance, credits held, the session's credit rows, timeline, decision and private note). ADMIN only via `@AdminController()`; read-only (READ ONLY transaction); registered only when `RESOLUTION_LAUNCHED` (Phase 12 schema), so nothing changes before the launch. New: `src/modules/admin/disputes/*`, `admin.module.spec.ts`, `test/admin-disputes.e2e-spec.ts`; changed: `admin.module.ts`, `credits.service.ts` (`sessionHistory`). Tests on temporary databases: unit 437 × 3 schemas; API 340 + 50 skipped (today), 376 + 14 skipped (Phase 11), 389 + 1 skipped (Phase 11 + 12); 0 failed
  - [x] 12.4C Dispute resolution (2026-12-11, **accepted**): `POST /api/v1/admin/disputes/:sessionId/resolve` (admin only; outcome `LEARNER_REFUNDED` / `SPLIT` / `TEACHER_PAID`, required note 1–1000, optional private note ≤ 2000). One transaction under the usual per-student locks: decision, final status (refund → CANCELLED, otherwise COMPLETED), payout of exactly the held credits (keys `resolve:<id>:refund|settlement|transfer`) and the audit entry with the private note; the database re-checks everything at commit. 409 `DISPUTE_ALREADY_RESOLVED` for repeated or simultaneous requests; 400 `OUTCOME_NOT_ALLOWED` for half/half on a free session; 403 `OWN_SESSION`; 409 `RESOLUTION_REFUSED` if a database rule refuses. A refund closes the video room. The student view now shows the decision's payout and never the administrator. No notifications yet (12.4D). Tests on temporary databases: unit 470 passed on each schema; API today 340 passed / 62 skipped, Phase 11 376 / 26 skipped, Phase 11 + 12 401 passed / 1 skipped (the before-launch test); SQL validator 22/22
  - [x] 12.4D Dispute notifications and live updates (2026-12-11, **backend accepted**): when a problem is reported (after the Phase 12 launch) every active admin gets one in-app `SESSION_DISPUTE` notification ("New dispute", reporter's display name and skill only; never the reason or emails; no push; key `admin-dispute:<session>`), and the other participant's existing notification is unchanged. When an admin decides, both participants get one `SESSION_DISPUTE_RESOLVED` notification ("Problem reviewed": outcome in plain words, their own credits if any, the public note; "The SkillSphere team", never the admin or the private note; key `dispute-resolved:<session>`), plus live `bookings:changed` / `notification:new`; admins get live `disputes:changed`. Student session API: `dispute.decision` = outcome, time, public note. Tests (temporary databases and temporary Redis only): unit 479 passed / 1 skipped on each schema; API 340 + 69 skipped (today), 376 + 33 skipped (Phase 11), 408 + 1 skipped (Phase 11 + 12); `validate.mjs` 22/22; real databases unchanged. Decision H phone-app fix (approved and built 2026-12-11, **accepted**): for an ADMIN account a tap on a `SESSION_DISPUTE` notification opens nothing (in the list it is still marked read and stays there; a push tap goes Home); students' taps are unchanged; no backend or database change (`currentUserIsAdminProvider`, `notificationRoute(..., admin:)`). Still open: notifications are sent after the commit, so a crash in between loses them (as for all events)
  - [x] 12.4E Regression, security, financial-integrity and concurrency audit (2026-12-11, **accepted**, with the follow-up): [phase-12/PHASE_12_4E_AUDIT.md](phase-12/PHASE_12_4E_AUDIT.md). New read-only whole-database check `test/ledger-integrity.e2e-spec.ts` (ledger, decisions, audit entries, notification privacy). Final run on temporary databases and temporary Redis: unit 479 passed / 1 skipped on each schema; API 342 + 87 skipped (today), 387 + 42 skipped (Phase 11), 428 + 1 skipped (Phase 11 + 12), 0 failed; integrity 2 / 11 / 20 passed; `validate.mjs` 22/22; Flutter 472 passed, analyzer clean, Android debug build OK; real databases unchanged. No product defect found and no application code changed. Follow-up (approved and built 2026-12-11, **awaiting review**): the booking test fixed (one reference time; 3 extra runs 57/57), and option A built, a catch-up for lost dispute notifications ([phase-12/NOTIFICATION_CATCH_UP.md](phase-12/NOTIFICATION_CATCH_UP.md)): at startup (2-hour window, only if nobody received it) and every minute (in-memory retries of failed sends). No migration or new type. In-app recovered; push only when the recovering process has Redis; live updates only to apps connected at that moment. Final run: unit 484/484/492 passed, API 343/388/440 passed, 0 failed; integrity 2/11/20; validator 22/22; real databases unchanged
  - [x] 12.4F Admin dashboard (12.4F-1 backend web session routes, 12.4F-2 dashboard; each needs approval)
    - [x] 12.4F-1 Admin web sign-in (2026-12-11, **accepted 2026-12-11**): [phase-12/ADMIN_WEB_AUTH.md](phase-12/ADMIN_WEB_AUTH.md). `POST /api/v1/auth/web/login`, `refresh`, `logout`: admins only (a student is refused before any session exists); refresh token only in the `__Secure-skillsphere_admin_refresh` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth/web`, no `Domain`); exact `Origin` from `CORS_ORIGINS` and `X-SkillSphere-Web: 1` on all three routes; duplicate cookies refused; `Cache-Control: no-store`. **Every admin session** (web and phone routes) has 10-minute access tokens and ends 8 hours after it started, checked on every refresh; a web refresh by a former admin ends the session; strict re-use protection unchanged. Students unchanged. No package, schema, migration or `.env` change. Tests on throwaway databases, three schemas: unit 527/527/535 passed, API 391/436/488 passed (48 new), 0 failed; real databases 0 writes before and after
    - [x] 12.4F-2 Dashboard (package installation and screens; separate approvals)
      - [x] Stage B: packages installed and project prepared in `apps/admin` (2026-12-11, **accepted 2026-12-11**). Own `package.json` and `package-lock.json` (no npm workspace; backend and mobile package files unchanged, checked by checksum). Exact pins: next 16.5.1, react/react-dom 19.3.1, radix-ui 1.8.4, class-variance-authority 0.7.1, clsx 2.1.1, tailwind-merge 3.7.3, lucide-react 1.90.0; dev: typescript 6.0.3, tailwindcss and @tailwindcss/postcss 4.3.5, tw-animate-css 1.4.0, vitest 4.1.12, @vitejs/plugin-react 6.3.1, jsdom 31.2.0, @testing-library/react 16.3.3, @testing-library/dom 10.4.2, @testing-library/user-event 14.6.15, oxlint 1.96.0, oxlint-tsgolint 7.0.2009, prettier 3.10.1, @types/react 19.3.3, @types/react-dom 19.3.0, @types/node 24.19.4. Scaffolded with create-next-app 16.5.1 and shadcn CLI 4.24.1 in a scratch folder; 12 shadcn/ui components (style radix-nova) copied, importing `cn` from `@/lib/utils` (the CLI's `cn` and `shadcn` packages left out; the needed shadcn CSS kept in `src/app/shadcn-base.css`); system fonts instead of Google Fonts; placeholder page only (no sign-in or dispute screens). `npm audit`: 0 vulnerabilities before and after install (212 packages; only install script: optional macOS `fsevents`). Checks: `next build` OK, type check OK, Oxlint 0 warnings/0 errors on 17 files (rules checked with a deleted probe file), Prettier OK, Vitest 3/3. Next.js telemetry turned off on the development computer (a user setting, not part of the project). See `apps/admin/README.md`.
      - [x] Stage C1: admin sign-in and dashboard foundation (2026-12-11, **accepted 2026-12-11**): [phase-12/ADMIN_DASHBOARD.md](phase-12/ADMIN_DASHBOARD.md). Sign-in page (one message for every refused account), access token in memory only, refresh cookie only in the API's HttpOnly cookie, one refresh at a time (single-flight + `navigator.locks` + `BroadcastChannel`), network errors not treated as an ended session, protected pages behind an auth gate, sidebar with Overview and a Disputes placeholder, sign-out in every tab. CSP with a per-request nonce and security headers. 98 Vitest tests (fake API, no database), type check, Oxlint 0/0, Prettier, `next build`, `npm audit` 0; production server checked with `curl` and headless Edge. No backend, `.env`, package or database change.
      - [x] Stage C2: dispute list, detail and resolution screens (2026-12-11): **accepted 2026-12-11** (frontend, real-backend integration and the Decision F follow-ups below); details in [phase-12/ADMIN_DASHBOARD.md](phase-12/ADMIN_DASHBOARD.md#stage-c2-dispute-screens). 184 tests; TypeScript, Oxlint, Prettier, `next build`, `npm audit` (0) clean (rechecked 2026-12-11). After the 2026-12-11 fixes: 196 tests, all checks clean.
        - [x] Real-backend integration (approved and run 2026-12-11, **accepted**): **20/20 checks passed** on the throwaway database `skillsphere_c2_integration` (backend copy with the Phase 11 + 12 schema, test-only admins with random passwords held only in memory, synthetic disputes): sign-in and cookie attributes, refused sign-ins, reload, navigation and second tab, open and resolved lists, detail = database, resolve validation, all three outcomes in the dashboard, students' view, another admin first (409), double click, role removed, suspended, sign-out, 0 CSP violations / no secrets in logs. Database dropped; real databases' counters, the 706 backend files, `.env` and git status unchanged. [phase-12/C2_INTEGRATION_PLAN.md](phase-12/C2_INTEGRATION_PLAN.md), section 5. Dev admin password rotation still open (not needed for this test; procedure documented, needs separate approval)
        - [x] Decision F (exact credits before confirming): backend and dashboard parts implemented 2026-12-11, **accepted** (earlier the same day the dialog showed only the server's held total).
          - [x] Backend `settlementPreview` stage (approved and implemented 2026-12-11, **accepted**): [phase-12/SETTLEMENT_PREVIEW_PLAN.md](phase-12/SETTLEMENT_PREVIEW_PLAN.md), section 8. One calculation `splitHeld()` (`credits/settlement-split.ts`); `CreditsService.payout()` reads the held amount and splits it, `settle()` pays out exactly that, and the admin detail calls `payout()` for each outcome in its read-only snapshot. New field `settlementPreview` (`held`, `LEARNER_REFUNDED`, `SPLIT` or `null` for a free session, `TEACHER_PAID`; `null` once decided) on `GET /admin/disputes/:id` only; resolve request and student APIs unchanged. The students' session view uses `splitHeld()` too. Tests on throwaway databases, three schemas: unit 546/552/560 passed, API 391/436/495 passed, 0 failed; ledger integrity 2/11/20; SQL validator 22/22; real databases 0 writes; `.env` unchanged. No migration
          - [x] Real browser-to-backend test, Stage C2.2 (approved and run 2026-12-11, **accepted**): 15/17 checks passed as run on the throwaway database `skillsphere_c22_integration` (since dropped); the 2 failures (P4 arrow keys, P14 students' view) were faults in the test script and passed when re-checked. Preview = dialog = ledger rows for all three outcomes, including 0.125 amounts and the free session; the three real databases untouched. Details: [phase-12/C2_2_INTEGRATION_PLAN.md](phase-12/C2_2_INTEGRATION_PLAN.md), section 7.
          - [x] Dashboard part, Stage C2.1 (approved and implemented 2026-12-11, **accepted**): the form and confirmation dialog show the server's `settlementPreview` amounts exactly (held total, learner, teacher, each with the student's name); no half and half when the server sends `SPLIT: null`; without a preview, a message and Reload, and no decision can be confirmed; malformed previews refused; no amount arithmetic in the dashboard (source check). Vitest 229 passed; TypeScript, Oxlint, Prettier, `next build`, `npm audit` 0 clean; headless Edge with fake data at three sizes, 0 CSP violations. No backend, package, database or `.env` change. [phase-12/SETTLEMENT_PREVIEW_PLAN.md](phase-12/SETTLEMENT_PREVIEW_PLAN.md), section 9
        - [x] Browser/security issue fixed 2026-12-11: the confirmation dialog's scroll-lock `<style>` (Radix → `react-style-singleton`) was blocked by the CSP (2 violations per opening). `src/components/security/style-nonce.tsx` gives it the page's own nonce; CSP unchanged, no package change. 0 violations in 5 cold browser cycles (30 dialog openings) and in the integration run; scroll lock works
  - [x] 12.4G Students see the dispute decision in the app (2026-12-11, tried on two real phones 2026-12-12): the session screen reads `dispute.decision` (outcome, time, public note) and shows it signed "SkillSphere team" with the server's `settlement` amounts exactly as sent (no calculation in the app); free sessions say no credits moved; a missing or unreadable decision shows a notice instead of a guess; the "later version" wording is gone; the misleading "Cancelled by …" / "Automatically completed" rows are hidden for disputed sessions. Flutter only (`session_models.dart`, `session_details_screen.dart`, tests in `test/features/session_outcome_test.dart`); the dashboard overview text now says dispute management is available.
  - [x] 12.4H–K Launch preparation (2026-12-11/12): [phase-12/FINAL_LAUNCH_RUNBOOK.md](phase-12/FINAL_LAUNCH_RUNBOOK.md) and [phase-12/FINAL_RELEASE_BLOCKERS.md](phase-12/FINAL_RELEASE_BLOCKERS.md); verified backup of `skillsphere_demo` (one local copy, one off the computer), source snapshot, both SQL validations (36/36, 22/22), PostgreSQL limited to localhost, full rehearsal on `skillsphere_launch_rehearsal` (14/14 integrity, 32/32 business rules; kept), Windows line-ending fix in the launch helper (12.4K.1)
  - [x] 12.4L **Phase 11 + 12 launched on `skillsphere_demo` (2026-12-12)**: migrations `20261211120000_phase11_credits_and_reviews` and `20261211120100_phase12_dispute_resolution` applied; 14/14 integrity checks and 7/7 read-only data checks passed (23 verified students got 10 credits each; the 25 existing requests and 16 sessions stay free); Prisma client generated with both launch flags, backend built, unit tests 560 passed / 4 skipped (the pre-launch variants). `skillsphere_dev` and `skillsphere_test` are **not** launched: the launched backend code no longer runs against them. Runbook steps 8–11 were completed the same day (next entry)
  - [x] 12.4M–N and the end-to-end dispute on `skillsphere_demo` (2026-12-12, real phones and Chrome): services running, dashboard limited to this computer (`npm run dev -- --hostname 127.0.0.1`), demo admin password changed by the user. Student A (Device 1) booked Student B (Device 2) for 1 credit, both joined the video class, Student A reported a problem (Student B stayed in the call), the admin chose a full refund: session cancelled, exactly one refund, one audit entry, the call closed by itself, both students saw the decision and public note, nothing private shown. 14/14 integrity checks; `skillsphere_dev` and `skillsphere_test` untouched. **Found and fixed:** the app didn't know the `SESSION_DISPUTE_RESOLVED` notification, so tapping "Problem reviewed" opened nothing (`app_notification.dart`, `notifications_screen.dart`, new test; 493 app tests pass; confirmed by the user on both phones)
- [~] Phase 13 – Testing and security
  - [x] 13.1 Full check of the launched code (2026-12-12), on a copy with temporary databases and a temporary Redis: backend types and lint without errors (3 lint warnings in a test file), unit 560 passed / 4 skipped, API 495 passed / 2 skipped, ledger check 20/20; dashboard 229 passed, types and formatting clean, 1 lint warning; Flutter 493 passed, analyzer clean; `npm audit` 0 for the dashboard and the backend's runtime packages. Temporary databases deleted; write counters of `skillsphere_dev` and `skillsphere_test` stayed 0
  - [x] 13.2 The demo reset steps with learning credits, tried on a temporary database (2026-12-12): all students get 10 credits, the sample sessions settle correctly, a second run adds nothing. `skillsphere_demo` was not reset
  - [x] 13.3 README and [DEMO.md](DEMO.md) brought up to date (2026-12-12)
  - [ ] Still open: the postponed phone tests (8, 15, 19) and iOS, see Phase 11.5
- [~] Phase 14 – Deployment
  - [x] 14.1 Online since 2026-12-13: backend on Render, PostgreSQL on Neon, pictures on Cloudinary, video classes on LiveKit, with fictional students
  - [x] 14.2 Signed release APK, tried on two real phones with the online backend (2026-12-13)
  - [x] 14.3 App icon, Play Store pictures, README, and a GitHub Actions check for Android and iOS (2026-12-13)
  - [x] 14.4 Emails online (2026-12-13): registration, verification and password reset tried with a real university inbox
  - [x] 14.5 The app builds and starts in an iPhone simulator (GitHub Actions, 2026-12-13)
  - [ ] Still open: online reminders, push notifications and the dashboard
