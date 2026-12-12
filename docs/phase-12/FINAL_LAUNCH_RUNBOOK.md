# Final launch runbook: Phase 11 + Phase 12 on `skillsphere_demo`

**Status:** prepared 2026-12-11 (Stage 12.4H, read-only); corrected after the 12.4I preflight
(Stage 12.4I.1, see "Changes after the preflight" at the end).
**Executed so far:** steps 0b, 2, 3 and 3b (Stage 12.4J); a full rehearsal on `skillsphere_launch_rehearsal`
(Stage 12.4K, which replaced step 5; that database is kept); and on **2026-12-12 (Stage 12.4L) steps 1, 2, 4, 6, 7
and the file part of step 8** (generate, build, unit tests): **`skillsphere_demo` is launched.** On the same day
(Stages 12.4M–N and the walkthrough) the rest of step 8 and steps 9, 10 and 11 were run: **all steps are complete.**
Every step that changes a file, a database, an account or a phone needs the user's explicit approval
first. The approvals are listed in section 9.

Paths are written as placeholders, so the runbook works on any computer: `$P` is the project folder, `$B` the
backup folder (section 4 shows how to set them).

This runbook launches **credits, settlement, reviews and disputes (Phase 11)** and **admin dispute
resolution (Phase 12)** for the university demonstration, on the demo database only.

---

## 1. What was verified for this runbook (2026-12-11, read-only)

| Item | Verified state | How |
|---|---|---|
| Committed migrations | 5 folders, up to `20261201190230_store_timestamps_in_utc` | `apps/backend/prisma/migrations`, `git status` |
| Uncommitted migrations (Phase 10) | `20261203150000_add_notifications`, `20261204090000_add_reschedule_notifications` | same |
| Phase 11 launch SQL | `docs/phase-11/credits_and_reviews.sql`, **not** a migration yet | file header "PROPOSAL, NOT APPLIED" |
| Phase 12 launch SQL | `docs/phase-12/dispute_resolution.sql`, **not** a migration yet; needs Phase 11 first | file header "NOT APPLIED" |
| Schema patches | `docs/phase-11/schema.patch`, then `docs/phase-12/schema.patch` | `git apply --check` on the real tree (Phase 11), then both **in order** on an isolated scratch copy of `schema.prisma`: both apply cleanly. The Phase 12 patch only applies **after** the Phase 11 patch |
| Validation scripts | `docs/phase-11/validate.mjs`, `docs/phase-12/validate.mjs` (temporary databases only; the Phase 12 one refuses project databases) | file headers |
| Launch flags | `LAUNCHED` = `creditCost` in the generated Prisma client (`src/modules/credits/launch.ts`); `RESOLUTION_LAUNCHED` = `disputeResolvedAt` (`src/modules/admin/disputes/resolution-launch.ts`) | source |
| Consequence | The code switches to launched behaviour when the **patched schema is generated**, not when SQL runs. Patching the working tree launches the code for **every** database it is pointed at | source |
| Demo database guard | `prisma/demo/demo-database.ts`: only `skillsphere_demo`, only on this computer, only with the marker comment `SkillSphere demo environment (npm run demo:seed)`, refuses `NODE_ENV=production` | source |
| `npm run demo:start` | `nest build`, then `dist/main.js` with `DATABASE_URL` = demo, `LISTEN_HOST=127.0.0.1`, Redis `127.0.0.1:6379`, **push off** (`FIREBASE_SERVICE_ACCOUNT_FILE=''`). It does **not** migrate | `prisma/demo/start.ts` |
| `npm run demo:seed` | runs **`prisma migrate deploy` on the demo database**, then seeds | `prisma/demo/seed.ts`. **Never run it during the launch:** once the launch migrations are in the folder it would apply them unchecked |
| Demo admin | `admin@skillsphere.example` is created by `prisma/seed.ts` during `demo:seed` with **`SEED_USER_PASSWORD`**, the password shared by all fictional demo accounts, so the admin needs a password of its own (step 8) | `prisma/seed.ts` lines 280, 453–478 |
| Password reset | `POST /auth/forgot-password`, `POST /auth/reset-password`; a reset **signs the account out everywhere** (`revokeAllForUser(…, 'PASSWORD_RESET')`). Mail goes to Mailpit (`http://localhost:8025`); the backend log shows only the subject and a masked address | `auth.service.ts:451`, `mail.service.ts:60–68` |
| Phone reset screen | accepts the emailed link or the pasted code (`reset_password_screen.dart`) | source |
| `.env` (names only, no values read out) | `CORS_ORIGINS` includes `http://localhost:3001`; `NODE_ENV=development`; mail via SMTP (Mailpit); `SEED_USER_PASSWORD`, `LIVEKIT_URL` present; no `REDIS_URL` (the default is used) | `grep -c`, yes/no only |
| Dashboard | `apps/admin`, `npm run start` on port 3001; API address built in, default `http://localhost:3000/api/v1` | `package.json`, C2.2 |
| Admin cookie | `__Secure-skillsphere_admin_refresh`, `secure: true`; works on `http://localhost` in Chromium only (localhost counts as secure there) | `refresh-cookie.ts`, C2/C2.2 runs |
| Phone build with the 12.4G decision display | `apps/mobile/build/app/outputs/flutter-apk/app-debug.apk`, built 2026-12-11 22:38, **not installed on the phones yet** | file time |
| Tools | `pg_dump`, `pg_restore`, `psql` 19.0, on the `Path` | `which`, `--version` |
| Existing backups | Outside the project: 2 `skillsphere_dev` dumps, and source snapshots up to 2026-12-11 | directory listing only |
| Off-disk storage (12.4I) | Two drive letters can be **partitions of the same physical disk**, so a copy on another drive letter doesn't protect against a disk failure. The second copy must leave the computer: a synced cloud folder or a USB drive, with enough free space | `Get-Volume`, `Get-Disk`, `Get-Partition` |
| Profile pictures (12.4I) | Not in the database: files in `apps/backend/uploads/skillsphere_demo` (1 file, 56 KB at 12.4I) | `avatar-storage.ts`, folder listing |
| Prisma and `.env` (12.4I) | `prisma.config.ts` loads `.env` with dotenv 18.0.10, whose `override` default is `false`: an explicitly set `DATABASE_URL` wins | `node_modules/dotenv/dist/index.d.ts` |
| Validation scripts (12.4I) | They build their temporary database with `prisma migrate deploy` from `prisma/migrations`, then apply the launch SQL themselves, so they **only work before step 4** adds the launch migrations | `validate.mjs` lines 241/242, 261, 252/268 |
| Services (12.4I) | Required: PostgreSQL accepts connections **from this computer only** (checked in step 0b). Backend, dashboard, Redis and Mailpit were not running | `Get-NetTCPConnection` |

**Not verified (no database connection was allowed in 12.4H):** the actual contents and migration
state of the three databases. Step 2 checks them read-only before anything changes.

---

## 2. The three databases

| | `skillsphere_demo` | `skillsphere_dev` | `skillsphere_test` |
|---|---|---|---|
| What it is | The marked phone-demo database: fictional students, the two phone demo accounts, chats, notifications and the history of the physical video tests (2026-12-10/11) | Development database: dev seed accounts, the **admin with an old seed password that must be changed before use**, UTC correction applied 2026-12-01 | Old manual test database; the automated tests now use their own temporary databases |
| Schema now (from history, checked in step 2) | Phase 10 (created by `demo:seed` with `migrate deploy`) | Probably Phase 10; the reschedule-notifications migration state is unknown | Unknown |
| Needs | Both launch migrations | Both, **later**, with its own approval | Nothing for the demonstration |
| Data to preserve | Yes, but it is fictional and could be rebuilt with `demo:reset` + `demo:seed` (the test history would be lost) | Yes | Leave as is |
| Safe for the demonstration | **Yes, after this launch** | **No** (old admin password, mixed development data) | **No** |

**Recommended first target: `skillsphere_demo` only.** It is the only database with a built-in identity
guard (name, marker comment, this computer), its data is fictional, and it is what the phones already use.

**Side effect to accept:** after step 4 the working tree is launched. Running the backend against
`skillsphere_dev` (`npm run start:dev`) will then fail until `skillsphere_dev` is launched too (a separate,
later approval) or the patches are reversed. The automated tests are unaffected: they create temporary
databases from `prisma/migrations`, so they will run in launched mode.

---

## 3. Launch boundary: what changes for students

- **Requests that exist at the moment the SQL runs stay free for ever** (`uses_credits = false`); every
  later request uses credits. Sessions already booked are unaffected.
- **Every existing verified student gets 10 starting credits** (`INITIAL_GRANT`, once); students who
  verify later get theirs automatically (trigger `users_grant_initial_credits`).
- **The synthetic dispute in step 9 must use a request made after the launch**, or it will be free.
- **There is no in-place undo once a dispute has been decided.** Rolling back means restoring the backup
  (section 8), which loses everything done in the demo database since the launch.

---

## 4. The launch helper (created at execution time, outside the project)

All database work goes through one small script, `launch-helper.mjs`, kept in a temporary folder outside
the project (never in the project or Git). Its full text is in Appendix A so it can be reviewed before it exists.

- It reads only `DATABASE_URL` and `NODE_ENV` from `apps/backend/.env`, and **never prints a password,
  connection string or token**. Errors are scrubbed of connection strings.
- It refuses anything except `skillsphere_demo` (the marker comment must match) and the throwaway
  `skillsphere_launch_rehearsal` (with its own marker). `skillsphere_dev` and `skillsphere_test` are
  never connected to; their activity counters are read from the server's statistics.
- Every query runs **read-only** (`SET default_transaction_read_only = on`) unless it is one of the
  named write steps: create or drop the rehearsal database, the restore, `migrate deploy`.
- It refuses to overwrite any file, and it only **copies** from `apps/backend/uploads/skillsphere_demo`,
  never changes it.
- **Before any rehearsal or rollback it verifies the backup's identity** (`verifyDump`), and stops at the
  first check that fails:
  1. the file name matches `skillsphere_demo_<time>_pre-phase11-12-launch.dump`;
  2. its SHA-256 matches the companion `.sha256` file (which must name the same file);
  3. `pg_restore --list` reads it, with at least one entry;
  4. the dump's own header says `dbname: skillsphere_demo`.
- On any failure it prints `STOP: …` or `Refused: …` and exits with a non-zero code. After every helper
  command, check that `$LASTEXITCODE` is `0` before going on.

The commands below use these names. Replace the `<…>` parts with your own absolute paths and set them **in every
PowerShell window you use**:
```powershell
$P = "<project folder>"                       # the folder that contains apps and docs
$B = "<backup folder>"                        # outside the project
$O = "<off-device backup folder>"             # in a synced cloud folder or on a USB drive
$H = "<temporary folder>\launch-helper.mjs"   # the approved copy of the helper (Appendix A)
```
Put the same project and backup folders in the two constants at the top of the helper. Every helper command is run
**from `$P\apps\backend`**.

---

## 5. Launch sequence (PowerShell)

Estimated total: **about 2½–3 hours**, including the firewall check, the off-device copy, the validation scripts,
a 15-minute rehearsal and a live dispute walkthrough.
A stop condition means: stop, change nothing more, report, and follow section 8 if the demo database
was already changed.

### Step 0: before the day (optional, separate approval)
Change the old admin password in `skillsphere_dev` **before step 4**: after step 4 the backend can no
longer run against the unlaunched development database. Same procedure as step 8, with the backend started
normally (`npm run start:dev`, which uses `.env` → `skillsphere_dev`). Not needed for the demonstration.

### Step 0b: PostgreSQL firewall check (read-only; before the launch **and again on the demonstration network**)
**Requirement:** only this computer may reach PostgreSQL, also on a shared network such as university Wi-Fi.
The server should listen on `127.0.0.1` and `::1` only, and Windows Firewall should block port 5432 as a second
barrier. **Nothing here changes a setting or a firewall rule:** if a change is needed, the user decides and makes
it (or approves it) separately.
```powershell
Get-NetTCPConnection -LocalPort 5432 -State Listen | Select-Object LocalAddress, OwningProcess
Get-NetConnectionProfile | Select-Object Name, InterfaceAlias, NetworkCategory
Get-NetFirewallProfile | Select-Object Name, Enabled, DefaultInboundAction
Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow |
  Where-Object { ($_ | Get-NetFirewallPortFilter).LocalPort -contains '5432' -or
                 ($_ | Get-NetFirewallApplicationFilter).Program -like '*PostgreSQL*' } |
  Select-Object DisplayName, Profile
```
**Expected:**
- PostgreSQL listens on `127.0.0.1` and `::1` only.
- The firewall profile of the active network (on university Wi-Fi this should be **Public**) is `Enabled: True`
  with `DefaultInboundAction` `Block` or `NotConfigured` (which blocks).
- **No** enabled inbound Allow rule for port 5432 or the PostgreSQL program covers that profile.

**Stop and ask the user if** PostgreSQL listens on any other address, the firewall is off for the active profile, or
an Allow rule covers it. Options for the user to decide on (not done automatically): set `listen_addresses =
'localhost'` in `postgresql.conf` (needs a PostgreSQL restart), or disable or narrow that rule. Reading `pg_hba.conf` and `postgresql.conf`
is allowed as a file read; changing them is not part of this runbook.

### Step 1: stop the demo backend and dashboard (about 5 min)
1. The user stops the demo backend window (`npm run demo:start`) with **Ctrl+C**, and the dashboard window
   (`npm run start` in `apps/admin`) if it is running. Redis and Mailpit keep running.
2. Check that nothing listens on the API and dashboard ports:
   ```powershell
   Get-NetTCPConnection -LocalPort 3000,3001 -State Listen -ErrorAction SilentlyContinue
   ```
   **Expected:** no output. **Stop if** either port is still in use: find out what it is; never stop a
   process that the user didn't start for this launch.

### Step 2: verify the target database's identity (about 5 min, read-only)
```powershell
cd $P\apps\backend
node $H stats    | Out-File -Encoding utf8 $B\launch-evidence-before.txt
node $H identity | Out-File -Encoding utf8 -Append $B\launch-evidence-before.txt
Get-Content -Encoding utf8 $B\launch-evidence-before.txt
```
(Windows PowerShell 5.1 writes UTF-16 with a plain `>`; `Out-File -Encoding utf8` writes UTF-8, with a byte-order
mark. Never use `>` or `>>` for evidence files.)
**Expected:**
- `Target verified: skillsphere_demo (marked, …)`.
- Server version 18 or newer.
- All applied migrations `ok`, ending with `20261204090000_add_reschedule_notifications`.
- `launched (Phase 11): false, launched (Phase 12): false`.
- The admin account `ADMIN, ACTIVE, verified true`.
- `skillsphere_demo` has **0 connections** (`numbackends` 0 apart from the helper's own row).

**Stop if:**
- the marker check fails;
- a migration is unfinished;
- the database is already (partly) launched;
- the admin is missing or not active;
- anything is still connected to `skillsphere_demo`.

### Step 3: back up and prove the backup restores (about 10 min)
```powershell
node $H backup
node $H verify-dump "<dump path printed above>"
```
**Expected:** four new items in the backup folder (`$B`), all named after the same time:
- `skillsphere_demo_<time>_pre-phase11-12-launch.dump`;
- its `.sha256` file;
- the folder `skillsphere_demo_<time>_pre-phase11-12-launch_uploads` (a copy of
  `apps/backend/uploads/skillsphere_demo`);
- that folder's `.sha256` manifest (one line per file).

The helper prints the number of archive entries, the SHA-256 and the number of picture files, each checked
after copying. `verify-dump` prints `Backup verified: … (from skillsphere_demo, … entries, checksum ok)`.

**Stop if:**
- the dump fails or has 0 entries;
- any picture file differs after copying;
- `verify-dump` fails.

The original `uploads` folder is only read, never changed. Existing backups are never touched; the helper
refuses to overwrite.

**Second copy off this computer.** A copy on another partition of the same physical disk doesn't count, so the
second copy goes to a synced cloud folder or a USB drive (`$O`). It holds fictional demo data, Argon2id password
**hashes** (no plain passwords) and one demo profile picture. Use private storage that only you can open.
```powershell
node $H copy-backup "<dump path>" $O
```
**Expected:** `Second copy verified`: the dump, `.sha256`, the uploads folder and its manifest were copied, and
every file's hash matches. **Stop if** any hash differs.

**With a cloud folder, wait until the sync has finished before going on.** The user checks:
1. The sync program says that all files are **up to date** (not "Syncing" or "Paused").
2. In File Explorer, every item in the folder shows the **synced** status, not the syncing arrows.
3. On the storage provider's **website**, the folder shows the dump with the **same size in bytes** as printed by
   `backup`, its `.sha256` file and the uploads folder.

Then re-check that the copies are readable (reading an online-only file makes the sync program download it):
```powershell
node $H check-copy "<dump path>" $O
```
**Expected:** `Second copy readable and identical`. **Stop if** the sync shows an error or is still running, the
website is missing a file, or `check-copy` fails.

**Source snapshot (recommended).** Copy the working tree (excluding `node_modules`, build output and `.env`)
to a new folder outside the project, named `skillsphere-pre-launch-<date>`, the same way as the 2026-12-11 backup.
165 Git entries are still uncommitted, so this is the only copy of most of Phase 10–12.

### Step 3b: run both SQL validation scripts (about 5 min; temporary databases only)
The scripts must run **before step 4**. They build their own temporary database with `prisma migrate deploy`
from `prisma/migrations` and then apply the launch SQL themselves; once step 4 has added the launch migrations
to that folder, the SQL would be applied twice and they would fail. Each script only ever opens its own
temporary database (`skillsphere_phase11_tmp`, `skillsphere_phase12_tmp`, checked with `current_database()`;
the Phase 12 script also refuses the three project databases), creates it, and deletes it at the end.
```powershell
cd $P\apps\backend
Get-ChildItem prisma\migrations -Directory | Where-Object Name -like '20261211*'   # must print nothing
node ..\..\docs\phase-11\validate.mjs
node ..\..\docs\phase-12\validate.mjs
node $H stats | Out-File -Encoding utf8 -Append $B\launch-evidence-before.txt
```
**Expected:**
- no launch migration folder exists yet;
- each script reports all its checks passed and that its temporary database was deleted;
- `stats` lists neither `skillsphere_phase11_tmp` nor `skillsphere_phase12_tmp`;
- the `skillsphere_dev`, `skillsphere_test` and `skillsphere_demo` counters are unchanged from step 2
  (`skillsphere_demo` may differ only by the helper's own read-only connections from steps 2 and 3).

**Stop if** a launch migration folder already exists, a check fails, or a temporary database is left behind.
Nothing has been launched yet, so stopping here needs no rollback.

### Step 4: prepare the code (about 10 min; files only, no database)
```powershell
cd $P
Copy-Item apps\backend\prisma\schema.prisma "$B\schema.prisma.pre-launch-<time>"   # new name, never overwrite
git apply --check docs/phase-11/schema.patch
git apply docs/phase-11/schema.patch
git apply --check docs/phase-12/schema.patch
git apply docs/phase-12/schema.patch
New-Item -ItemType Directory apps\backend\prisma\migrations\20261211120000_phase11_credits_and_reviews
New-Item -ItemType Directory apps\backend\prisma\migrations\20261211120100_phase12_dispute_resolution
Copy-Item docs\phase-11\credits_and_reviews.sql apps\backend\prisma\migrations\20261211120000_phase11_credits_and_reviews\migration.sql
Copy-Item docs\phase-12\dispute_resolution.sql  apps\backend\prisma\migrations\20261211120100_phase12_dispute_resolution\migration.sql
cd apps\backend
npm run prisma:validate
node $H check-migrations
```
**Expected:** each `git apply --check` prints nothing; `The schema … is valid`; `Both launch migrations are
exact copies of the reviewed SQL.` **Stop if** a patch does not apply (reverse with `git apply -R` in the
opposite order) or validation fails.

The folder names sort after the last existing migration, so Prisma applies Phase 11 before Phase 12. The SQL
header comments ("NOT APPLIED") stay in the copies on purpose: the files must be byte-for-byte identical to
the reviewed SQL.

### Step 5: rehearse on a restored copy of the demo database (about 15 min)
```powershell
node $H rehearse-create "<dump path from step 3>"   # runs verify-dump first; stops on any failed check
node $H pending  skillsphere_launch_rehearsal
node $H migrate  skillsphere_launch_rehearsal
node $H verify   skillsphere_launch_rehearsal
node $H rehearse-drop
```
**Expected:**
- `pending` lists exactly the two launch migrations.
- Prisma's output names the database `skillsphere_launch_rehearsal` and ends with "All migrations have been
  successfully applied".
- Every `verify` check is `ok`. Starting grants equal the verified students, requests using credits are 0,
  and audit entries are 0.
- The rehearsal database is dropped and no longer listed.

**Stop if** Prisma names any other database, any check fails, or the drop fails. The demo database has still
not been changed, so undo step 4: `git apply -R docs/phase-12/schema.patch`, then
`git apply -R docs/phase-11/schema.patch`, and remove the two new migration folders.

### Step 6: apply the launch SQL to the demo database (about 5 min)
```powershell
node $H pending skillsphere_demo
node $H migrate skillsphere_demo
```
**Expected:** the same two pending migrations, then Prisma naming `skillsphere_demo` and "All migrations have
been successfully applied"; afterwards nothing is pending. **Stop if** it fails: **do not** retry, and **do
not** use `prisma migrate resolve`. Go to section 8, rollback B.

### Step 7: validate (about 10 min, read-only)
```powershell
node $H verify   skillsphere_demo
node $H identity
```
**Expected:**
- every integrity check is `ok`;
- `launched (Phase 11): true, launched (Phase 12): true`;
- starting grants = verified students;
- requests using credits = 0.

The two `validate.mjs` scripts are **not** run here. They ran in step 3b, and after step 4 they would fail (see
step 3b).

**Stop if** any check fails. Rollback B.

### Step 8: generate, build, start, and rotate the demo admin password (about 25 min)
**First start Redis and Mailpit**, each in its own PowerShell window, with the project's scripts. The user does
this; leave both windows open, and Ctrl+C stops them.
```powershell
powershell -ExecutionPolicy Bypass -File $P\scripts\start-redis.ps1     # window 1: Redis on 127.0.0.1:6379
powershell -ExecutionPolicy Bypass -File $P\scripts\start-mailpit.ps1   # window 2: Mailpit, SMTP 127.0.0.1:1025, inbox http://localhost:8025
```
Check both before starting the backend:
```powershell
& "$P\tools\redis\redis-cli.exe" -p 6379 ping                                 # expected: PONG
Get-NetTCPConnection -LocalPort 6379,1025,8025 -State Listen | Select-Object LocalAddress, LocalPort
```
**Expected:** `PONG`; ports 6379, 1025 and 8025 listen on `127.0.0.1` only. **Stop if** either service doesn't
start. Without Redis the API still runs, but session reminders and job retries wait. Without Mailpit the
password reset below can't work.

Then generate, build and start:
```powershell
cd $P\apps\backend
npm run prisma:generate
npm run build
npm run test            # unit tests, no database
npm run demo:start      # window 3; leave it running
```
Then in a second window:
```powershell
cd $P\apps\admin
npm run start           # dashboard on http://localhost:3001, built for http://localhost:3000/api/v1
```
**Expected:**
- the unit tests pass;
- the backend prints `API ready at http://localhost:3000/api/v1`;
- `GET http://localhost:3000/api/v1/health` returns `ok`.

**Stop if** the build or tests fail, or the backend does not start. Stop the backend, then rollback B.

**Rotate the demo admin password** (the user does this; no password, code or link ever goes into a terminal,
log, report or Git):
1. With the phone connected, the user runs `adb -s <phone id> reverse tcp:3000 tcp:3000` and
   `adb -s <phone id> reverse tcp:8025 tcp:8025`. Port numbers only, no secrets.
2. In the SkillSphere app, signed out: **Forgot password** → `admin@skillsphere.example`.
3. In the phone's Chrome, open `http://localhost:8025` (Mailpit), open the reset email and copy the link.
4. In the app's **Reset password** screen, paste the link and enter a **new password generated in
   a password manager**: unique, 20+ characters (the app requires 12+), never used for any other account, and
   saved only there.
5. **Expected:** "password changed". All earlier admin sessions are signed out by the backend.
6. Delete the reset email in Mailpit.

**Verify sign-in:**
- **Admin:** in Chrome or Edge, `http://localhost:3001` → sign in as the admin with the new password. The
  dispute list opens. Reload the page: still signed in. Sign out: back to the login page.
- **Student:** each phone signs in as its demo account (Device 1: learner, Device 2: teacher). The home screen loads.

**Stop if** either sign-in fails.

### Step 9: install the 12.4G app build on both phones (about 10 min)
```powershell
cd $P\apps\mobile
adb devices                                                                      # shows the id of each phone
adb -s <id of Device 1> install -r build\app\outputs\flutter-apk\app-debug.apk   # Android 15, learner
adb -s <id of Device 2> install -r build\app\outputs\flutter-apk\app-debug.apk   # Android 16, teacher
```
The APK must be built with `flutter build apk --debug --dart-define=API_BASE_URL=http://localhost:3000/api/v1`. Without it
the app uses the emulator's address (`10.0.2.2`) and a real phone can't reach the backend. (Found and corrected on
2026-12-12, when both phones were updated.)
Install over the existing app only: never uninstall it or clear its data. **Stop if** Android asks to
uninstall (signature mismatch), and ask the user.

### Step 10: one synthetic dispute, end to end (about 30–40 min)
This uses the two fictional demo accounts on the phones.
1. **Learner (Device 1):** request a session from the teacher starting in about 5 minutes, 30–60 minutes long.
   It must be a **new request made after the launch**.
2. **Teacher (Device 2):** accept it. **Expected:** the learner's credits show the amount held.
3. At the start time, both join the video class (this creates the room).
4. **Learner:** **Report a problem** with a short reason. **Expected:**
   - the session stays scheduled, with "An administrator from the SkillSphere team will review it and decide";
   - the call is **not** cut off for people already in it.
5. **Admin (dashboard):** Refresh. **Expected:**
   - the dispute appears without the reason in the list;
   - the detail page shows the reason, both students and the held credits;
   - the preview shows the server's amounts for each outcome.
6. **Admin:** choose **Full refund to the learner**, write a short public note and a private note, and
   confirm. **Expected:**
   - the dashboard shows the decision and the ledger rows;
   - **both phones leave the call** (the room is closed after a refund);
   - both phones get a "decision" notification (in-app; push is off in the demo).
7. **Both phones:** open the session. **Expected:**
   - status Cancelled;
   - "Decision on the reported problem" with "Full refund to the learner", "Decided by the SkillSphere team",
     the date, the **public note only** and the server's amounts;
   - no private note, no admin name or email.

**Stop if** any expectation fails. Record what was seen; do not try to "fix" data by hand.

### Step 11: verify the ledger, notifications and room closure, and that the other databases are untouched (about 10 min, read-only)
```powershell
cd $P\apps\backend
node $H verify skillsphere_demo
node $H stats | Out-File -Encoding utf8 $B\launch-evidence-after.txt
Get-Content -Encoding utf8 $B\launch-evidence-after.txt
```
**Expected:**
- every integrity check is `ok`;
- audit entries = 1;
- the decided session has exactly one `REFUND` row (`resolve:…`) for its full cost;
- `skillsphere_dev` and `skillsphere_test`: **the same** `xact_commit`, `tup_inserted`, `tup_updated` and
  `tup_deleted` as in `launch-evidence-before.txt`, and 0 connections;
- the database list is the same, with no `skillsphere_launch_rehearsal`.

Also check the backend window: the room-closure line for that session, and no stack traces. Notification
delivery is checked in step 10 (phones); the dashboard has no notifications screen yet. **Stop if**
`skillsphere_dev` or `skillsphere_test` counters changed: report immediately.

---

## 6. Stop conditions in one place
- The firewall check (step 0b) shows that another device could reach PostgreSQL: ask the user.
- The identity or marker check fails, or anything is connected to the demo database before step 6.
- The backup identity check fails (file name, `.sha256` checksum, readability, or source database not `skillsphere_demo`).
- A copied picture file differs, or the cloud sync has not finished, or the second copy is unreadable.
- A launch migration folder exists before step 4, or a validation script fails or leaves its temporary database.
- Redis or Mailpit doesn't start before step 8.
- A patch does not apply, or schema validation fails.
- Prisma names any database other than the intended one.
- Pending migrations are not exactly the two launch migrations.
- `migrate deploy` fails: never retry it, never `migrate resolve`.
- Any integrity or validation check fails.
- The build, unit tests or backend start fail.
- Any sign-in fails.
- The phone install asks to uninstall.
- Any expectation in the dispute walkthrough fails.
- The `skillsphere_dev` or `skillsphere_test` counters change.

---

## 7. Evidence kept
- `launch-evidence-before.txt` and `launch-evidence-after.txt` in the backup folder.
- The dump, its `.sha256` file, the `…_uploads` folder and its `.sha256` manifest, and the off-device copies of all four.
- The firewall check output (step 0b), and the validation scripts' output (step 3b).
- The pre-launch `schema.prisma` copy.
- The helper's console output, pasted into the launch report.

None of these contain passwords, tokens or connection strings.

---

## 8. Rollback

| Situation | What to do |
|---|---|
| **A. Failed before step 6** (the demo database is unchanged) | Reverse the code: `git apply -R docs/phase-12/schema.patch`, then `git apply -R docs/phase-11/schema.patch`; delete the two `2026121112…` migration folders; `npm run prisma:generate`; `npm run build`. Drop the rehearsal database if it exists (`node $H rehearse-drop`). |
| **B. Failed at or after step 6, before real use** | Stop the backend. `node $H rollback "<dump>"` first runs the backup identity check (file name, `.sha256`, readability, `dbname: skillsphere_demo`) and stops **before renaming anything** if a check fails. Then it renames the changed database to `skillsphere_demo_failed_launch_<time>` (**kept, not deleted**), restores the dump as a new `skillsphere_demo`, restores the marker and runs `identity` (expected: not launched, the same counts as `launch-evidence-before.txt`). Then reverse the code as in A, and start the old build with `npm run demo:start`. |
| **C. After disputes were decided** | Same as B. Everything done in the demo database since the launch is lost. There is no in-place undo after decisions (DISPUTE_RESOLUTION_DESIGN.md), and the added notification types can't be removed from a database in place, which is why B restores the dump instead. |
| **Profile pictures** | The launch doesn't touch `apps/backend/uploads/skillsphere_demo`. If pictures were changed after the launch and must go back, copy them from the backup's `…_uploads` folder (check it against its `.sha256` manifest first). That is a separate approval; the current folder is never deleted. |

The renamed failed database is deleted only later, with separate approval.

---

## 9. Approvals needed before execution

| # | Action | Target |
|---|---|---|
| 1 | Run the read-only firewall check (step 0b); create `launch-helper.mjs` (Appendix A) in a temporary folder outside the project and run its read-only `stats` and `identity` commands | this computer's firewall settings (read only), `skillsphere_demo` (read-only) |
| 2 | Create the backup dump, its hash and the copy of the uploads folder; copy all of it off this computer and wait for the sync; make a source snapshot | the backup folder (`$B`), the off-device folder (`$O`), a new snapshot folder |
| 2b | Run both validation scripts (step 3b) | the temporary databases `skillsphere_phase11_tmp`, `skillsphere_phase12_tmp` |
| 3 | Apply both schema patches and add the two migration folders | the working tree |
| 4 | Create, migrate, check and drop the rehearsal database | `skillsphere_launch_rehearsal` |
| 5 | Apply the launch migrations to the demo database | **`skillsphere_demo`** (this is the launch) |
| 6 | The user starts Redis and Mailpit with the project scripts; then `prisma:generate`, `build`, start the demo backend and dashboard | the working tree, local processes |
| 7 | The user resets the demo admin password (reverse ports 3000 and 8025 on the phone) | `admin@skillsphere.example` in `skillsphere_demo` |
| 8 | Install the 12.4G APK over the existing app | Device 1 and Device 2 (the two test phones) |
| 9 | The synthetic dispute walkthrough | fictional demo accounts in `skillsphere_demo` |
| (0) | Optional: rotate the dev admin password before step 4 | `admin@skillsphere.example` in `skillsphere_dev` |

Rollback B (if ever needed) is its own approval.

---

## Appendix A: `launch-helper.mjs` (to be created only after approval 1)

```js
// launch-helper.mjs: FINAL_LAUNCH_RUNBOOK.md, Appendix A. Lives in a temporary
// folder, never in the project. Run from apps\backend in the project folder:
//   node <path>\launch-helper.mjs <command> [arguments]
// Never prints a password, a connection string or a token.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseEnv } from 'node:util';

// Fill in both before use: absolute paths with forward slashes.
const PROJECT = '<project folder>';
const BACKUPS = '<backup folder>'; // outside the project
const BACKEND = `${PROJECT}/apps/backend`;
const DOCS = `${PROJECT}/docs`;
const DEMO = 'skillsphere_demo';
const REHEARSAL = 'skillsphere_launch_rehearsal';
const UPLOADS = `${BACKEND}/uploads/${DEMO}`; // only ever read
// The only backup files rehearse-create and rollback accept (as written by `backup`).
const DUMP_NAME = /^skillsphere_demo_[0-9T-]+Z_pre-phase11-12-launch\.dump$/;
const MARKERS = {
  [DEMO]: 'SkillSphere demo environment (npm run demo:seed)',
  [REHEARSAL]: 'SkillSphere launch rehearsal (throwaway, FINAL_LAUNCH_RUNBOOK.md)',
};
const LAUNCH_MIGRATIONS = {
  '20261211120000_phase11_credits_and_reviews': `${DOCS}/phase-11/credits_and_reviews.sql`,
  '20261211120100_phase12_dispute_resolution': `${DOCS}/phase-12/dispute_resolution.sql`,
};

// Only these two values are read from .env.
const env = parseEnv(readFileSync(`${BACKEND}/.env`, 'utf8'));
if (env.NODE_ENV === 'production') throw new Error('Refused: NODE_ENV is production.');
const server = new URL(env.DATABASE_URL ?? 'invalid:');
if (!['localhost', '127.0.0.1', '[::1]'].includes(server.hostname))
  throw new Error('Refused: the database server is not on this computer.');

const urlFor = (db) => {
  const u = new URL(server);
  u.search = '';
  u.hash = '';
  u.pathname = `/${db}`;
  return u.toString();
};
const pgEnv = (db) => ({
  ...process.env,
  PGHOST: server.hostname.replace(/^\[|\]$/g, ''),
  PGPORT: server.port || '5432',
  PGUSER: decodeURIComponent(server.username),
  PGPASSWORD: decodeURIComponent(server.password),
  PGDATABASE: db,
  PGCONNECT_TIMEOUT: '10',
  PGAPPNAME: 'skillsphere-launch-helper',
});
const clean = (s) => String(s ?? '').replace(/postgres(ql)?:\/\/\S+/g, '<connection>');
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

function run(cmd, args, db, extraEnv = {}) {
  const r = spawnSync(cmd, args, { cwd: BACKEND, env: { ...pgEnv(db), ...extraEnv }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${clean(r.stderr || r.stdout || r.error)}`);
  return clean(r.stdout).replace(/\r\n/g, '\n').trim(); // psql on Windows ends lines with CRLF
}
// Read-only unless `write` is true: PostgreSQL itself then refuses any write.
const sql = (db, text, write = false) =>
  run('psql', ['-X', '-q', '-A', '-t', '-F', ' | ', '-v', 'ON_ERROR_STOP=1',
    ...(write ? [] : ['-c', 'SET default_transaction_read_only = on']), '-c', text], db);

const exists = (db) => sql('postgres', `SELECT count(*) FROM pg_database WHERE datname = '${db}'`) === '1';
const marker = (db) =>
  sql('postgres', `SELECT COALESCE(shobj_description(oid, 'pg_database'), '') FROM pg_database WHERE datname = '${db}'`);

function assertTarget(db) {
  if (!(db in MARKERS)) throw new Error(`Refused: ${db} is not a launch target.`);
  if (marker(db) !== MARKERS[db]) throw new Error(`Refused: ${db} is missing or not marked. Nothing was changed.`);
  const [name, address] = sql(db, `SELECT current_database(), COALESCE(host(inet_server_addr()), 'local socket')`).split(' | ');
  if (name !== db) throw new Error(`Refused: connected to ${name}, expected ${db}.`);
  console.log(`Target verified: ${name} (marked, server ${address}).`);
}

// Backup identity: stops at the first failed check, before anything is changed.
function verifyDump(dump) {
  if (!DUMP_NAME.test(basename(dump)))
    throw new Error('STOP: the file name is not skillsphere_demo_<time>_pre-phase11-12-launch.dump.');
  const side = `${dump}.sha256`;
  if (!existsSync(dump) || !existsSync(side)) throw new Error('STOP: the backup or its .sha256 file is missing.');
  const [expected, named] = readFileSync(side, 'utf8').trim().split(/\s+/);
  if (named !== basename(dump)) throw new Error('STOP: the .sha256 file names a different file.');
  if (sha256(dump) !== expected) throw new Error('STOP: the checksum does not match the .sha256 file.');
  const list = run('pg_restore', ['--list', dump], 'postgres'); // reads the file only
  const entries = list.split('\n').filter((l) => l.trim() && !l.startsWith(';')).length;
  if (!entries) throw new Error('STOP: the dump is not readable or has no entries.');
  const source = /^;\s+dbname:\s+(\S+)\s*$/m.exec(list)?.[1];
  if (source !== DEMO) throw new Error(`STOP: the dump comes from ${source ?? 'an unknown database'}, not ${DEMO}.`);
  console.log(`Backup verified: ${basename(dump)} (from ${source}, ${entries} entries, checksum ok).`);
}

// Files in a folder, as relative paths.
const filesIn = (dir) =>
  readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()).sort();

// Copies a folder (never over an existing one) and checks every file; returns manifest lines.
function copyTree(from, to) {
  if (existsSync(to)) throw new Error(`Refused: ${to} already exists.`);
  cpSync(from, to, { recursive: true, force: false, errorOnExist: true });
  const files = filesIn(from);
  if (filesIn(to).join('\n') !== files.join('\n')) throw new Error(`STOP: ${to} does not have the same files.`);
  return files.map((f) => {
    const hash = sha256(join(from, f));
    if (sha256(join(to, f)) !== hash) throw new Error(`STOP: ${f} differs after copying.`);
    return `${hash}  ${f}`;
  });
}

// Checks every file of a copied backup set against the originals.
function compareSet(dump, folder) {
  const uploads = dump.replace(/\.dump$/, '_uploads');
  const pairs = [[dump, join(folder, basename(dump))], [`${dump}.sha256`, join(folder, `${basename(dump)}.sha256`)]];
  if (existsSync(uploads)) {
    pairs.push([`${uploads}.sha256`, join(folder, `${basename(uploads)}.sha256`)]);
    for (const f of filesIn(uploads)) pairs.push([join(uploads, f), join(folder, basename(uploads), f)]);
  }
  for (const [original, copy] of pairs) {
    if (!existsSync(copy)) throw new Error(`STOP: ${copy} is missing.`);
    if (sha256(copy) !== sha256(original)) throw new Error(`STOP: ${copy} differs from the original.`);
  }
  return pairs.length;
}

// Rows that break a rule; an empty result means "ok". From test/ledger-integrity.e2e-spec.ts.
const CHECKS = {
  'no negative available or held balance': `SELECT user_id::text, SUM(available_change), SUM(held_change) FROM credit_transactions GROUP BY user_id HAVING SUM(available_change) < 0 OR SUM(held_change) < 0`,
  'sessions only move credits': `SELECT session_id::text FROM credit_transactions WHERE session_id IS NOT NULL GROUP BY session_id HAVING SUM(available_change + held_change) <> 0`,
  'held = cost while scheduled, 0 after': `SELECT s.id::text FROM learning_sessions s JOIN credit_transactions t ON t.session_id = s.id GROUP BY s.id HAVING SUM(t.held_change) <> CASE WHEN s.status = 'SCHEDULED' THEN s.credit_cost ELSE 0 END`,
  'paid out at most once': `SELECT session_id::text, type FROM credit_transactions WHERE type IN ('REFUND', 'SETTLEMENT', 'TRANSFER') GROUP BY session_id, type HAVING COUNT(*) > 1`,
  'teacher gets what the learner paid': `SELECT session_id::text FROM credit_transactions WHERE session_id IS NOT NULL GROUP BY session_id HAVING COALESCE(SUM(held_change) FILTER (WHERE type = 'SETTLEMENT'), 0) + COALESCE(SUM(available_change) FILTER (WHERE type = 'TRANSFER'), 0) <> 0`,
  'no transaction recorded twice': `SELECT user_id::text, idempotency_key FROM credit_transactions GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1`,
  'free sessions have no credit rows': `SELECT DISTINCT s.id::text FROM learning_sessions s JOIN credit_transactions t ON t.session_id = s.id WHERE s.credit_cost = 0`,
  'one starting grant per verified student': `SELECT u.id::text FROM users u LEFT JOIN credit_transactions t ON t.user_id = u.id AND t.type = 'INITIAL_GRANT' WHERE u.role = 'STUDENT' AND u.email_verified_at IS NOT NULL GROUP BY u.id HAVING COUNT(t.id) <> 1`,
  'reviews only for completed sessions': `SELECT r.id::text FROM reviews r JOIN learning_sessions s ON s.id = r.session_id WHERE s.status <> 'COMPLETED'`,
  'undecided dispute stays scheduled': `SELECT id::text FROM learning_sessions WHERE disputed_at IS NOT NULL AND dispute_resolved_at IS NULL AND status <> 'SCHEDULED'`,
  'no notification contains a dispute reason': `SELECT n.id::text FROM notifications n JOIN learning_sessions s ON s.id = n.entity_id WHERE length(s.dispute_reason) >= 8 AND (strpos(n.body, s.dispute_reason) > 0 OR strpos(n.title, s.dispute_reason) > 0)`,
  'one audit entry per decision': `SELECT s.id::text FROM learning_sessions s LEFT JOIN admin_audit_log a ON a.target_id = s.id AND a.action = 'DISPUTE_RESOLVED' WHERE s.dispute_resolved_at IS NOT NULL GROUP BY s.id HAVING COUNT(a.id) <> 1`,
  'no audit entry without a decision': `SELECT a.id::text FROM admin_audit_log a LEFT JOIN learning_sessions s ON s.id = a.target_id WHERE a.action = 'DISPUTE_RESOLVED' AND (s.id IS NULL OR s.dispute_resolved_at IS NULL)`,
  'outcome sets the status': `SELECT id::text FROM learning_sessions WHERE dispute_resolved_at IS NOT NULL AND status::text <> CASE dispute_outcome WHEN 'LEARNER_REFUNDED' THEN 'CANCELLED' ELSE 'COMPLETED' END`,
};

function pending(db, expectNone = false) {
  assertTarget(db);
  const applied = sql(db, `SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`).split('\n').filter(Boolean);
  const unfinished = sql(db, `SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL`);
  const folders = readdirSync(`${BACKEND}/prisma/migrations`, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const todo = folders.filter((f) => !applied.includes(f));
  const unknown = applied.filter((a) => !folders.includes(a));
  console.log(`Pending: ${todo.join(', ') || 'none'}. Unfinished: ${unfinished}. Applied but not in the folder: ${unknown.join(', ') || 'none'}.`);
  const expected = expectNone ? '' : Object.keys(LAUNCH_MIGRATIONS).join();
  if (unfinished !== '0' || unknown.length || todo.join() !== expected)
    throw new Error('STOP: the migration state is not what the runbook expects.');
}

const commands = {
  stats() {
    console.log(`Taken ${new Date().toISOString()}. Databases on the server:`);
    console.log(sql('postgres', `SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1`));
    console.log('Project database activity (name | connections | commits | inserted | updated | deleted):');
    console.log(sql('postgres', `SELECT datname, numbackends, xact_commit, tup_inserted, tup_updated, tup_deleted FROM pg_stat_database WHERE datname IN ('skillsphere_dev', 'skillsphere_test', 'skillsphere_demo') ORDER BY 1`));
  },
  identity() {
    assertTarget(DEMO);
    console.log(sql(DEMO, `SELECT 'PostgreSQL ' || current_setting('server_version')`));
    console.log('Applied migrations:');
    console.log(sql(DEMO, `SELECT migration_name, CASE WHEN finished_at IS NULL OR rolled_back_at IS NOT NULL THEN 'NOT FINISHED' ELSE 'ok' END FROM _prisma_migrations ORDER BY started_at`));
    console.log(sql(DEMO, `SELECT 'launched (Phase 11): ' || (to_regclass('credit_transactions') IS NOT NULL) || ', launched (Phase 12): ' || (to_regclass('admin_audit_log') IS NOT NULL)`));
    console.log('Users (role | status | verified | count):');
    console.log(sql(DEMO, `SELECT role, status, (email_verified_at IS NOT NULL), count(*) FROM users GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`));
    console.log('Requests (status | count):');
    console.log(sql(DEMO, `SELECT status, count(*) FROM learning_requests GROUP BY 1 ORDER BY 1`));
    console.log('Sessions (status | count):');
    console.log(sql(DEMO, `SELECT status, count(*) FROM learning_sessions GROUP BY 1 ORDER BY 1`));
    console.log(sql(DEMO, `SELECT 'Admin account: ' || COALESCE((SELECT role || ', ' || status || ', verified ' || (email_verified_at IS NOT NULL) FROM users WHERE email = 'admin@skillsphere.example'), 'missing')`));
  },
  backup() {
    assertTarget(DEMO);
    mkdirSync(BACKUPS, { recursive: true });
    const out = `${BACKUPS}/${DEMO}_${stamp()}_pre-phase11-12-launch.dump`;
    if (existsSync(out)) throw new Error('Refused: that backup file already exists.');
    run('pg_dump', ['-Fc', '--no-password', '-f', out], DEMO);
    const entries = run('pg_restore', ['--list', out], DEMO).split('\n').filter((l) => l && !l.startsWith(';')).length;
    if (!entries) throw new Error('STOP: the dump has no entries.');
    const hash = sha256(out);
    writeFileSync(`${out}.sha256`, `${hash}  ${basename(out)}\n`, { flag: 'wx' });
    console.log(`Backup: ${out}\nSize: ${statSync(out).size} bytes. Entries: ${entries}. SHA-256: ${hash}`);
    // Profile pictures live in files, not in the database: copy them too (the original is only read).
    const uploadsOut = out.replace(/\.dump$/, '_uploads');
    if (!existsSync(UPLOADS)) {
      console.log(`Note: ${UPLOADS} does not exist, so there are no profile pictures to copy.`);
      return;
    }
    const manifest = copyTree(UPLOADS, uploadsOut);
    writeFileSync(`${uploadsOut}.sha256`, manifest.join('\n') + '\n', { flag: 'wx' });
    console.log(`Profile pictures: ${manifest.length} file(s) copied to ${uploadsOut}, each checked.`);
  },
  'verify-dump': (dump) => verifyDump(dump),
  'copy-backup'(dump, folder) {
    verifyDump(dump);
    mkdirSync(folder, { recursive: true });
    for (const f of [dump, `${dump}.sha256`]) {
      const to = join(folder, basename(f));
      if (existsSync(to)) throw new Error(`Refused: ${to} already exists.`);
      copyFileSync(f, to);
    }
    const uploads = dump.replace(/\.dump$/, '_uploads');
    if (existsSync(uploads)) {
      copyTree(uploads, join(folder, basename(uploads)));
      const to = join(folder, `${basename(uploads)}.sha256`);
      if (existsSync(to)) throw new Error(`Refused: ${to} already exists.`);
      copyFileSync(`${uploads}.sha256`, to);
    }
    console.log(`Second copy verified: ${compareSet(dump, folder)} files in ${folder} match the originals.`);
  },
  // After the cloud sync has finished: reading each copy proves it is still there and readable.
  'check-copy'(dump, folder) {
    console.log(`Second copy readable and identical: ${compareSet(dump, folder)} files checked.`);
  },
  'check-migrations'() {
    for (const [name, source] of Object.entries(LAUNCH_MIGRATIONS)) {
      const target = `${BACKEND}/prisma/migrations/${name}/migration.sql`;
      if (!existsSync(target)) throw new Error(`STOP: missing ${target}`);
      if (sha256(target) !== sha256(source)) throw new Error(`STOP: ${name} is not an exact copy of ${source}.`);
    }
    console.log('Both launch migrations are exact copies of the reviewed SQL.');
  },
  'rehearse-create'(dump) {
    verifyDump(dump);
    if (exists(REHEARSAL)) throw new Error('Refused: the rehearsal database already exists.');
    sql('postgres', `CREATE DATABASE ${REHEARSAL}`, true);
    sql('postgres', `COMMENT ON DATABASE ${REHEARSAL} IS '${MARKERS[REHEARSAL]}'`, true);
    assertTarget(REHEARSAL);
    run('pg_restore', ['--no-owner', '--exit-on-error', '-d', REHEARSAL, dump], REHEARSAL);
    console.log('Rehearsal copy restored from the backup.');
  },
  pending: (db) => pending(db),
  migrate(db) {
    commands['check-migrations']();
    pending(db);
    const r = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
      cwd: BACKEND, env: { ...process.env, DATABASE_URL: urlFor(db) }, encoding: 'utf8',
    });
    console.log(clean(r.stdout));
    if (r.status !== 0) throw new Error(`STOP: migrate deploy failed on ${db}: ${clean(r.stderr)}`);
    pending(db, true);
  },
  verify(db) {
    assertTarget(db);
    let failed = 0;
    for (const [name, query] of Object.entries(CHECKS)) {
      const rows = sql(db, query);
      console.log(`${rows ? 'FAIL' : 'ok  '} ${name}${rows ? `\n${rows}` : ''}`);
      if (rows) failed++;
    }
    console.log(sql(db, `SELECT 'verified students: ' || (SELECT count(*) FROM users WHERE role = 'STUDENT' AND email_verified_at IS NOT NULL) || ', starting grants: ' || (SELECT count(*) FROM credit_transactions WHERE type = 'INITIAL_GRANT') || ', requests using credits: ' || (SELECT count(*) FROM learning_requests WHERE uses_credits) || ', audit entries: ' || (SELECT count(*) FROM admin_audit_log)`));
    if (failed) throw new Error(`STOP: ${failed} integrity check(s) failed.`);
  },
  'rehearse-drop'() {
    assertTarget(REHEARSAL);
    sql('postgres', `DROP DATABASE ${REHEARSAL}`, true);
    if (exists(REHEARSAL)) throw new Error('STOP: the rehearsal database is still there.');
    console.log('Rehearsal database dropped.');
  },
  // Rollback B (separate approval): keeps the changed database under a new name.
  rollback(dump) {
    verifyDump(dump); // before anything is renamed
    assertTarget(DEMO);
    const kept = `skillsphere_demo_failed_launch_${stamp().slice(0, 19).replace(/-/g, '').toLowerCase()}`;
    sql('postgres', `ALTER DATABASE ${DEMO} RENAME TO ${kept}`, true);
    run('pg_restore', ['--create', '--no-owner', '--exit-on-error', '-d', 'postgres', dump], 'postgres');
    if (marker(DEMO) !== MARKERS[DEMO]) sql('postgres', `COMMENT ON DATABASE ${DEMO} IS '${MARKERS[DEMO]}'`, true);
    console.log(`Changed database kept as ${kept}. Restored ${DEMO} from the backup.`);
    commands.identity();
  },
};

const [command, ...args] = process.argv.slice(2);
if (!commands[command]) {
  console.error(`Commands: ${Object.keys(commands).join(', ')}`);
  process.exit(2);
}
try {
  commands[command](...args);
} catch (error) {
  console.error(clean(error instanceof Error ? error.message : error));
  process.exit(1);
}
```

**Notes on the helper:**
- Database names inside SQL are fixed constants, never user input.
- `migrate` relies on Prisma's config (`import 'dotenv/config'`) **not** overriding a `DATABASE_URL` that is
  already set. `demo:seed` relies on the same thing. Step 5 proves it: Prisma's output must name the
  rehearsal database, or the runbook stops.
- `ALTER DATABASE … RENAME` fails while anything is connected; that is the intended safety net for rollback B.

---

## Changes after the preflight (Stage 12.4I.1, 2026-12-11)

Approved corrections from the 12.4I read-only preflight. Nothing was run.

1. **Backup identity check** (`verifyDump`) before rehearsal and rollback, and before the off-device copy:
   - the file name pattern;
   - the SHA-256 against the companion `.sha256` file;
   - readability with `pg_restore --list`;
   - `dbname: skillsphere_demo` in the dump header.

   It stops at the first failure; in a rollback that is before anything is renamed. There is also a new
   `verify-dump` command.
2. **Validation scripts moved** from step 7 to a new step 3b, before the code changes in step 4. After step 4
   they would fail.
3. **Profile pictures included in the backup:** `apps/backend/uploads/skillsphere_demo` is copied (never
   changed), every file is hash-checked, and the copy has a `.sha256` manifest. It goes into the off-device
   copy with the dump; a rollback note was added.
4. **Redis and Mailpit** are started by the user with `scripts/start-redis.ps1` and `scripts/start-mailpit.ps1`
   before the backend (step 8), with `PONG` and port checks.
5. **UTF-8 evidence files:** `Out-File -Encoding utf8` instead of `>` and `>>` (steps 2, 3b and 11).
6. **Off-device copy:** a second drive letter on the same physical disk isn't enough, so the second copy goes to a
   synced cloud folder or a USB drive. Before going on, a cloud sync must be confirmed three ways: the sync program
   says "up to date", File Explorer shows every item synced, and the provider's website shows the dump with the same
   byte size. Then a new `check-copy` command re-reads and compares every file.
7. **PostgreSQL firewall check** (new step 0b, read-only), before the launch and again on the demonstration
   network. Firewall rules are never changed automatically.

## Change after the rehearsal (Stage 12.4K.1, 2026-12-12)

**Windows line endings in `run()` (Appendix A).** On Windows, `psql` ends each output line with `\r\n`. The helper split
its output on `\n` only, so every migration name except the last kept a trailing `\r`. In the 12.4K rehearsal,
`pending` therefore reported 6 already-applied migrations as "applied but not in the folder", and the safety stop
halted before any migration ran. One line changed:

```js
// before
return clean(r.stdout).trim();
// after
return clean(r.stdout).replace(/\r\n/g, '\n').trim(); // psql on Windows ends lines with CRLF
```

This is the same line the 12.4K rehearsal ran with, which passed `pending`, `migrate` and `verify`. Nothing else
changed: database identity and marker checks, read-only mode and every stop condition are as before.
