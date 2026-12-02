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
- [x] Git checked (secrets, generated files and build output ignored); first commit `3d0ee8a` created (approved by the user)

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
- [x] Phase 2 committed as `74e4442` (approved by the user)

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

- [x] Phase 3 committed as `59bfc97` (approved by the user)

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

- [x] Phase 4 committed as `65ee5a0` (approved by the user)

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
      - **Backup:** `C:\dev\skillsphere-backups\…_pre-utc-correction.dump`.

## Phase 8 – Learning sessions and booking ✅ (verified and committed 2026-12-01 as `b9bdd9d`)

- [x] 8.1 Inspected the repository at `c505b03`. The booking lifecycle and schema were proposed first; decisions approved by the user:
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

## Phase 7 – Skill discovery and student matching ✅ (verified and committed 2026-12-01 as `c505b03`)

- [x] 7.1 Inspected the repository (clean at `bb5ef9f`), schema, seed data, Phase 6 profiles/skills, visibility rules, API and Flutter conventions. **No schema change and no migration.**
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

## Phase 6 – Student profiles and skills ✅ (verified and committed 2026-12-01 as `bb5ef9f`)

- [x] 6.1 Inspected the repository (clean at `0a297d4`), schema, migrations, seed data, modules, guards, DTO conventions and the Flutter architecture. The existing tables already support everything: **no schema change and no migration**. No data was reset or deleted.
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
- [ ] Phase 10 – Notifications, Redis, BullMQ
- [ ] Phase 11 – Reviews and learning credits
- [ ] Phase 12 – Admin dashboard
- [ ] Phase 13 – Testing and security
- [ ] Phase 14 – Deployment
