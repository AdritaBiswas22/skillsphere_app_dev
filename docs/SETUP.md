# SkillSphere – Windows Development Setup

Native Windows setup. **Docker and WSL are not required.**

## 1. Required software

| Tool | Version verified | Location / notes |
|---|---|---|
| Git | 2.50.0 | `C:\Program Files\Git` |
| Node.js / npm | 24.22.3 LTS / 11.19.1 | `C:\Program Files\nodejs` (winget id `OpenJS.NodeJS.24`). **Minimum 24.15** for NestJS 12 tooling. npm 11.3 crashed with `Cannot read properties of null (reading 'edgesOut')` and must not be used. |
| Flutter / Dart | 3.50.1 / 3.14.0 | `E:\dev\flutter` |
| Java JDK | 21.0.3 | `JAVA_HOME = C:\Program Files\Java\jdk-21`. Flutter builds Android with Android Studio's bundled JBR, which is expected. |
| Android Studio | 2026.2.2 | `C:\Program Files\Android\Android Studio` |
| Android SDK | Platforms 35 + 36 + 37, Build-Tools 36.0.0, NDK 28.2.13676358 (r28c), CMake 3.22.1, Emulator 37.3, Platform-Tools 37.0.3, Command-line Tools 23.0 | `E:\dev\Android\Sdk` |
| PostgreSQL | 19.0 | `C:\Program Files\PostgreSQL\19`, Windows service `postgresql-x64-19`, port 5432 |
| pgAdmin 4 | 9.19 | Optional GUI for the database |
| Mailpit | 1.34.0 | `C:\dev\skillsphere\tools\mailpit\mailpit.exe` (portable, git-ignored). Local email inbox for development. See section 5. |
| VS Code | 1.148 | Recommended extensions are listed in `.vscode/extensions.json` |

Visual Studio (C++) is **not** needed. `flutter doctor` flags it only for Windows *desktop* apps, which this project does not build.

## 2. Environment variables (user scope)

| Variable | Value |
|---|---|
| `ANDROID_HOME` | `E:\dev\Android\Sdk` |
| `ANDROID_USER_HOME` | `E:\dev\.android` |
| `ANDROID_AVD_HOME` | `E:\dev\.android\avd` – required: emulator 37.x does not derive the AVD folder from `ANDROID_USER_HOME` |
| `JAVA_HOME` | `C:\Program Files\Java\jdk-21` |
| `Path` additions | `E:\dev\flutter\bin`, `E:\dev\Android\Sdk\platform-tools`, `E:\dev\Android\Sdk\cmdline-tools\latest\bin`, `E:\dev\Android\Sdk\emulator`, `C:\Program Files\PostgreSQL\19\bin` |

After changing environment variables, **close and reopen** VS Code and any terminals so they pick up the new values.

## 3. Android emulator

- AVD: **`SkillSphere_Pixel_8`** (Pixel 8, Android 17 / API 37, Google Play, x86_64, hardware acceleration via WHPX/Hyper-V).
- Start it with:
  ```powershell
  flutter emulators --launch SkillSphere_Pixel_8
  flutter devices          # should list emulator-5554
  ```
- From the emulator, your PC's `localhost` is **`10.0.2.2`**.

## 4. PostgreSQL development database

| Item | Value |
|---|---|
| Database | `skillsphere_dev` |
| Login role | `skillsphere` (LOGIN, CREATEDB – Prisma needs CREATEDB for its shadow database) |
| Password | Chosen by you. Stored only in `apps/backend/.env`. |

Create them with the non-destructive helper script (it reuses anything that already exists):

```powershell
powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\setup-database.ps1
```

Check the server without a password:

```powershell
pg_isready -h localhost -p 5432
Get-Service postgresql-x64-19
```

## 5. Backend (apps/backend)

### First-time setup

```powershell
cd C:\dev\skillsphere\apps\backend
npm install            # installs packages and runs `prisma generate`
npm run prisma:deploy  # creates/updates the tables (applies migrations; never resets)
npm run db:seed        # fictional demo data (only creates missing rows)
```

`apps/backend/.env` must contain `DATABASE_URL` (written by `scripts/setup-database.ps1`). Every other setting has a safe default; see `.env.example`. `SEED_USER_PASSWORD` (optional, at least 12 characters) sets the password of the demo accounts. Without it, demo accounts get random, unusable passwords.

### Changing the database schema safely

1. Edit `prisma/schema.prisma`.
2. `npm run prisma:migrate:create -- --name describe_the_change`. This writes `prisma/migrations/<timestamp>_describe_the_change/migration.sql` and does **not** touch the database.
3. Open the SQL and review it. Stop and ask if it contains `DROP`, `TRUNCATE` or `ALTER ... TYPE` on columns with data.
4. `npm run prisma:deploy` applies it. It never resets, prompts or deletes data.
5. `npm run prisma:generate` regenerates the client.
6. Check with `npm run prisma:status` (should say "up to date").

Avoid `prisma migrate reset` and `prisma db push` on a database whose data you want to keep. Both can delete data.

### Database time zone (UTC)

Every connection the project opens (the API, `npm run db:seed`, unit and e2e tests) runs its PostgreSQL session in **UTC**. How it's set up:
- **One helper:** connections are created only through `createPgAdapter()` in `src/prisma/pg-adapter.ts`, which adds `-c TimeZone=UTC` to every pooled connection. A unit test fails if any file creates a database connection another way.
- **Database default:** migration `20261201190230_store_timestamps_in_utc` sets the database's default time zone to UTC, so psql and Prisma Studio show UTC too.
- **Startup check:** the API refuses to start if its session isn't UTC, or if that migration isn't applied yet. The error message explains what to do.

**Check it yourself (read-only):**
```powershell
psql -h localhost -U skillsphere -d skillsphere_dev -c "SHOW TimeZone;"   # expect: UTC (after the migration)
npm run prisma:status
```

**Applying the UTC migration to a database that already has data:**
1. Stop the API.
2. Back up the database with `pg_dump --format=custom`, into a folder outside the repository.
3. Run `npm run prisma:deploy`.
4. Start the API.

On an empty database the migration only sets the UTC default. It refuses to correct data it doesn't recognise (for example a database that was already converted, or one with mixed data).

Don't add an `options=` parameter to `DATABASE_URL`: it would replace the UTC setting, and the startup check would stop the API.

### Run

```powershell
npm run start:dev      # development, auto-reload
```

Expected log lines:

```
LOG [PrismaService] Connected to PostgreSQL
LOG [Bootstrap] API ready at http://localhost:3000/api/v1
LOG [Bootstrap] Swagger docs at http://localhost:3000/api/docs
```

Check it yourself:

- Browser: http://localhost:3000/api/v1/health → `"status": "ok"`, `"database": { "status": "up" }`
- Browser: http://localhost:3000/api/docs → Swagger UI
- PowerShell: `Invoke-RestMethod http://localhost:3000/api/v1/health`

### Local email with Mailpit

The backend sends verification and password-reset emails. In development they go to **Mailpit**, a local inbox, and never to real addresses. Outside production the backend refuses to start if `SMTP_HOST` isn't localhost.

```powershell
# terminal 1: start the inbox (Ctrl+C to stop)
powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\start-mailpit.ps1
# then open http://localhost:8025
```

- Mailpit listens on `127.0.0.1` only (SMTP 1025, web 8025), so other computers can't reach it.
- If Mailpit isn't running, registration still answers normally and the backend logs `Could not send …`. Use `POST /auth/resend-verification` after starting Mailpit.
- `tools/mailpit/mailpit.exe` isn't in Git. To reinstall, download `mailpit-windows-amd64.zip` v1.34.0 from https://github.com/axllent/mailpit/releases, check SHA-256 `8f080d41374bf22686606374a0a483c8563c1bf29ae078179792392ff8c911d7`, and extract it to `C:\dev\skillsphere\tools\mailpit\`.

### Background jobs with Redis (optional)

Session reminders and push notifications need Redis. The portable version is in `tools\redis` (git-ignored). Start it with `scripts\start-redis.ps1`, set `REDIS_URL=redis://127.0.0.1:6379` in `apps\backend\.env`, and restart the backend. Without it, everything else works. Push setup: [NOTIFICATIONS.md](NOTIFICATIONS.md).

### Try the authentication flow yourself

1. Start Mailpit and the backend, and open Swagger at http://localhost:3000/api/docs.
2. `POST /api/v1/auth/register` with `{ "fullName": "Your Name", "email": "you@student.northbridge.example", "password": "…", "confirmPassword": "…" }`. The domain must belong to a seeded university (e.g. `northbridge.example`, which accepts sub-domains).
3. Open http://localhost:8025, open the "Verify your SkillSphere email" message and copy the code.
4. `POST /api/v1/auth/verify-email` with `{ "token": "<code>" }`.
5. `POST /api/v1/auth/login`. Copy `accessToken`, click **Authorize** in Swagger and paste it.
6. `GET /api/v1/auth/me` shows your account. Try `POST /api/v1/auth/refresh`, `logout` and `forgot-password` too.

### Test and quality checks

```powershell
npm test               # unit tests
npm run test:e2e       # end-to-end tests (needs PostgreSQL and Redis running)
npm run typecheck
npm run lint
npx prettier --check "src/**/*.ts" "test/**/*.ts" "prisma/**/*.ts" prisma.config.ts
```

The e2e tests are safe to run against your development database:
- `test/database.e2e-spec.ts` runs every test inside a transaction that is always rolled back.
- `test/auth.e2e-spec.ts` creates its own temporary university with random `.example` domains, deletes only that afterwards, and checks that row counts match the start.
- `test/auth-rate-limit.e2e-spec.ts` uses only unknown emails, so it writes nothing.
- All e2e tests capture emails in memory (`MAIL_TRANSPORT=memory`), so Mailpit isn't needed, and they run one file at a time.
- `test/chat.e2e-spec.ts` (Phase 9) runs against a **separate local database, `skillsphere_test`**, never against `skillsphere_dev`.
  - **Why:** chat messages are append-only and their senders can't be deleted, and the suite needs real COMMITs from several connections.
  - **Setup:** on first run, `test/support/test-database.ts` creates the database (same server and user as `DATABASE_URL`) and runs `prisma migrate deploy` on it. Later runs only apply new migrations.
  - **Contents:** each run adds its own fictional `.example` students and messages there.
  - **Safety:** the suite checks that `skillsphere_dev` row counts are unchanged.
  - **Clean-up:** you can drop `skillsphere_test` at any time; it is recreated automatically.
- `test/timezone.e2e-spec.ts` also runs against `skillsphere_test`. It checks that every instant the API writes is stored as that exact instant: requests, sessions, rescheduling, tokens, chat, `now()`, defaults and pooled connections. It also runs `npm run db:seed` there (fictional `.example` demo data) to check the seed connection.

### npm security notes

- npm 11.19 blocks package install scripts unless approved. `package.json` → `allowScripts` approves `prisma` and `@prisma/engines` (Prisma's own setup and migration engine). It denies `@scarf/scarf` (install analytics pulled in by Swagger UI) and `esbuild` (its postinstall only re-checks a binary that is already installed; `tsx` works without it).
- `package.json` → `overrides` forces `effect@3.22.5` inside `@prisma/config` to fix advisory GHSA-7589-6fvf-x4pw (ReDoS in `effect` ≤ 3.22.0). Remove the override once Prisma ships a patched `effect`.
- Prisma packages are pinned to exactly `7.10.1`; the CLI and client must always match. npm's `latest` tag for `prisma` points to an 8.0 release candidate, which we deliberately avoid.

### What we removed from the NestJS 12 starter, and why

The NestJS 12 CLI adds `@nestjs/observe` (a hosted telemetry service), `@nestjs/mau` plus a `deploy` script (paid cloud hosting) and AI-agent instruction files. None are part of the SkillSphere stack, the first two send data to or deploy to third-party services, so they were not included. `prisma init` likewise installs AI-agent skill folders; it was run in a scratch folder and only its config template was used.

## 6. Mobile app (apps/mobile)

### Run it on the emulator

```powershell
cd C:\dev\skillsphere\apps\mobile
flutter pub get
flutter emulators --launch SkillSphere_Pixel_8
flutter run --dart-define-from-file=env/dev.example.json
```

Start the backend (`npm run start:dev` in `apps/backend`) if you want the app to reach the API. With no stored session, the app shows the sign-in placeholder without contacting the server.

### Configure the backend address

The app reads `API_BASE_URL` at build time:

| Where the app runs | `API_BASE_URL` |
|---|---|
| Android emulator (default) | `http://10.0.2.2:3000/api/v1`. `10.0.2.2` is the emulator's name for your PC. |
| Real Android phone over USB | Run `adb reverse tcp:3000 tcp:3000`, then use `http://localhost:3000/api/v1` |
| Production | An `https://` address. Release builds refuse plain HTTP. |

To use your own value, copy `env/dev.example.json` to `env/dev.json` (git-ignored), edit it, and run `flutter run --dart-define-from-file=env/dev.json`. Debug builds only allow plain HTTP to `10.0.2.2`, `localhost` and `127.0.0.1` (`android/app/src/debug/res/xml/network_security_config.xml`). To use your PC's Wi-Fi IP instead, add it there.

### Try the authentication flow by hand

1. Start Mailpit (`scripts\start-mailpit.ps1`) and the backend (`npm run start:dev` in `apps\backend`).
2. Start the emulator and run the app: `flutter run --dart-define-from-file=env/dev.example.json`.
3. Tap **Create an account**. Use an email on a participating university's domain, e.g. `you@student.northbridge.example`. A domain like `gmail.com` is rejected by the server.
4. Open http://localhost:8025, open "Verify your SkillSphere email", copy the code, and paste it into the app (or paste the whole link).
5. Sign in. Close and reopen the app: you stay signed in.
6. Sign out via the icon at the top right. Try **Forgot password?**, then read the reset email in Mailpit the same way.

### Open an email link in the app (Android, development)

The links in emails point to `https://app.skillsphere.example/...`. That domain can't be verified, so Android doesn't open them in the app automatically. You have two options:

```powershell
# Option 1: open a link directly in the app with adb (copy the link from Mailpit)
adb shell am start -W -a android.intent.action.VIEW -d "https://app.skillsphere.example/verify-email?token=PASTE_TOKEN" com.adritabiswas.skillsphere

# Option 2: allow the app to open these links, then tap links normally on the emulator
adb shell pm set-app-links --package com.adritabiswas.skillsphere 0 all   # reset
adb shell pm set-app-links-user-selection --user cur --package com.adritabiswas.skillsphere true app.skillsphere.example
```

Pasting the code from the email into the app always works too.

### Tests and checks

```powershell
flutter test            # unit + widget tests; fake network and storage, no backend or emulator needed
flutter analyze         # expect: No issues found!
dart format lib test integration_test

# Real end-to-end auth flow on the emulator (backend + Mailpit must be running).
# Creates one fictional account per run (mobile.it.<random>@student.northbridge.example).
flutter test integration_test/auth_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json
```

The integration test checks domain rejection, registration, login before and after verification, verification through the real Mailpit email, token persistence, session restore after a restart, token refresh with rotation, logout, and forgot/reset password.

Notes for Flutter 3.47+:
- **Material moved** into the official `material_ui` package. Import `package:material_ui/material_ui.dart`; `package:flutter/material.dart` is deprecated.
- **Riverpod 3** exports rarely used types such as `Override` from `package:flutter_riverpod/misc.dart`.

## 7. Verification checklist

```powershell
git --version
node --version; npm --version
flutter doctor -v          # Flutter, Android toolchain, licenses: all OK
flutter emulators          # lists SkillSphere_Pixel_8
psql --version             # psql (PostgreSQL) 19.0
pg_isready -h localhost -p 5432
```

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| `flutter emulators` shows none | Check that `ANDROID_AVD_HOME` is set, then reopen the terminal. |
| `psql` not recognised | Reopen the terminal. Check that `C:\Program Files\PostgreSQL\19\bin` is in the user `Path`. |
| `npm` "running scripts is disabled" | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (already set on this machine). |
| First Android build is slow | Normal. Gradle downloads its dependencies once. |
| Gradle: `sdkmanager did not install NDK …` / `Package ndk not found` | Command-line Tools 23 forward `sdkmanager` to the new `android` CLI, which mis-reads the old `ndk;<version>` syntax. Install the NDK with the new syntax: `E:\dev\Android\Sdk\cmdline-tools\latest\bin\android.exe sdk install ndk/<version>`. |
| `adb: device 'emulator-5554' not found` mid-build | The emulator closed under memory pressure (this PC has 16 GB RAM). Restart it with `flutter emulators --launch SkillSphere_Pixel_8` and run again. Close unused apps during the first big build. |
| Backend won't start: `Invalid environment configuration` | The message lists which variable is wrong. Compare `.env` with `.env.example`. |
| Health shows `"database": { "status": "down" }` (HTTP 503) | Check that the `postgresql-x64-19` service is running (`Get-Service postgresql-x64-19`) and `DATABASE_URL` is correct. |
| `Cannot find module '../generated/prisma/client.js'` | Run `npm run prisma:generate` (the generated client is not committed). |
| `EADDRINUSE: port 3000` | Another process uses port 3000. Stop it or set `PORT=3001` in `.env`. |
| `JWT_ACCESS_SECRET is required` / `at least 32 characters` | Add a random secret to `.env`: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Changing it logs everyone out. |
| `SMTP_HOST must be localhost` | Outside production only a local mail server (Mailpit) is allowed. Set `SMTP_HOST=localhost`. |
| No email arrives in Mailpit | Start Mailpit (`scripts/start-mailpit.ps1`), then request a new email (`resend-verification` / `forgot-password`). The backend log shows `Could not send …` while Mailpit is down. |
| Login says `EMAIL_NOT_VERIFIED` | Verify first (link/code in Mailpit), or call `POST /auth/resend-verification`. |
| `429 RATE_LIMITED` while testing by hand | Wait for the window to pass (per email: 15 min) or raise `ACCOUNT_THROTTLE_LIMIT` / `AUTH_THROTTLE_LIMIT` in `.env` and restart. Counters also reset on restart. |
| `REFRESH_TOKEN_REUSED` | An old refresh token was used again, so the session was ended for safety. Log in again. Clients must only use the newest refresh token and never refresh in parallel. |
| Sending SDK-manager commands from scripts | `sdkmanager` still works but prints a deprecation warning. The modern equivalent is `android sdk list` / `android sdk install <pkg>/<version>`. |
| Phone or emulator can't reach the backend | Use `10.0.2.2` on the emulator. On a real phone use `adb reverse tcp:3000 tcp:3000` with `localhost`, or the PC's LAN IP (add it to the debug `network_security_config.xml`). Allow Node.js through Windows Firewall on private networks. |
| App: `Cleartext HTTP traffic … not permitted` | The host isn't in `android/app/src/debug/res/xml/network_security_config.xml`. Release builds must use HTTPS. |
| App shows "Couldn't reach SkillSphere to restore your session" | The backend isn't running or the address is wrong. Start it and tap **Try again**. The stored session is kept. |
| App says "Your session has ended" | The server rejected the refresh token (expired, logged out elsewhere, password reset or reuse detected). Sign in again. |
| `'package:flutter/material.dart' is deprecated` | Flutter 3.47+: import `package:material_ui/material_ui.dart` instead. |
| Tapping an email link opens the browser instead of the app | Expected for the unverifiable development domain. Paste the code, or use the `adb` commands in section 6. |
| Registration says the email domain isn't part of SkillSphere | Use a domain of a seeded, active university (e.g. `student.northbridge.example`). The list lives in the database, not the app. |
| "Too many attempts" while testing sign-in | The backend allows 5 attempts per email per 15 minutes. Wait, or restart the backend to reset its in-memory counters. |

## 9. Change log of machine configuration (2026-12-01)

- Upgraded Node.js 24.2.0 → 24.22.3 LTS (npm 11.3.0 → 11.19.1) with `winget upgrade --id OpenJS.NodeJS.24`, approved by the user.

- Copied the Android SDK from `%LOCALAPPDATA%\Android\Sdk` to `E:\dev\Android\Sdk` to match the existing `ANDROID_HOME`. Verified: 28,412 files, identical size and hashes.
- Pointed Android Studio at the new SDK (`%APPDATA%\Google\AndroidStudio2026.2.2\options\android.sdk.path.xml` and `jdk.table.xml`). Backups were saved alongside with the suffix `.bak-2026-12-01`.
- Installed Android SDK Command-line Tools 23.0 (official zip, SHA-1 verified) into `E:\dev\Android\Sdk\cmdline-tools\latest`.
- Added the user variable `ANDROID_AVD_HOME` and appended the PostgreSQL `bin` folder to the user `Path`. The previous values were backed up first.
- Created the AVD `SkillSphere_Pixel_8`.
- Installed NDK 28.2.13676358 (required by Flutter's Android build). Gradle auto-installed Android SDK Platform 36.
- Verified a sample Flutter app builds, installs and runs on `SkillSphere_Pixel_8`.
- Created the role `skillsphere` (LOGIN, CREATEDB) and the database `skillsphere_dev` (UTF-8, owned by `skillsphere`) with `scripts/setup-database.ps1`. `DATABASE_URL` is stored in the git-ignored `apps/backend/.env`.
- Deleted the old Android SDK copy at `%LOCALAPPDATA%\Android\Sdk` after verification (approved by the user).
- Phase 3: downloaded Mailpit v1.34.0 (portable, SHA-256 verified) into `C:\dev\skillsphere\tools\mailpit` (approved by the user). No installer, no admin rights, localhost only. A random `JWT_ACCESS_SECRET` was generated into `apps/backend/.env` (never displayed).
- Phase 4: the first build of the SkillSphere app made Gradle auto-install Android SDK Platform 35 and CMake 3.22.1 into `E:\dev\Android\Sdk`, because plugins require them.
