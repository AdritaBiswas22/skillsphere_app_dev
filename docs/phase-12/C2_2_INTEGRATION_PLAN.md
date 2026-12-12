# Stage C2.2 — Real browser-to-backend test of `settlementPreview` (plan)

**Status (2026-12-11): approved, run and accepted.** Results in section 7. 15/17 result lines
passed as run; the 2 failures (P4, P14) were traced to faults in the test script, not the app, and
passed when re-checked (section 7.2). No backend, dashboard, package, Prisma or environment file
was changed.

This stage follows the C2 real-backend run ([C2_INTEGRATION_PLAN.md](C2_INTEGRATION_PLAN.md), section 5,
20/20 passed). It reuses that run's proven harness and safety guards and adds checks for the
server-provided credit preview from [SETTLEMENT_PREVIEW_PLAN.md](SETTLEMENT_PREVIEW_PLAN.md).

## 1. What was inspected (read-only)

| Part | Finding |
|---|---|
| Dashboard API address | `apps/admin/src/lib/config.ts` reads `NEXT_PUBLIC_API_BASE_URL` at build time (default `http://localhost:3000/api/v1`). A build pointed at a test backend must be rebuilt with the default afterwards. |
| Dashboard auth client | `lib/auth/auth-client.ts`: the three `/auth/web` routes send `credentials: "include"` and `X-SkillSphere-Web: 1`; other API calls use `credentials: "omit"` and the in-memory access token. |
| Dispute API client | `lib/disputes/api.ts`: error kinds include `already-resolved` (409) and `network` (no response). |
| Runtime parsing | `lib/disputes/types.ts` accepts `settlementPreview` only when the dispute is open, `held === heldNow === creditCost`, and `SPLIT` is `null` exactly when `creditCost` is 0. Otherwise the whole response is refused. A missing or `null` preview is accepted, and the form then shows "Exact credit amounts aren't available" with **Reload dispute**. |
| Backend endpoint | `GET /api/v1/admin/disputes/:sessionId` (`disputes.controller.ts`); `toSettlementPreview()` in `disputes.mapper.ts` returns `null` for resolved or non-`SCHEDULED` disputes or when the held amounts disagree. Otherwise it returns `{ held, LEARNER_REFUNDED, SPLIT, TEACHER_PAID }`, each with `toLearner`/`toTeacher` from the shared `splitHeld()`. |
| Previous harness | `db.mjs` (single throwaway database, name guard, `current_database()` check), `prep.sh` (evidence, backend copy, schema patches, builds), `run.mjs` (synthetic data through the real API, headless Edge over CDP, PASS/FAIL checks, cleanup). |
| Ports | 3001, 3100 and 9333 are free. |

## 2. A — Architecture and database isolation

```
headless Edge (temporary profile, CDP on 127.0.0.1:9333)
   │  http://localhost:3001                     (dashboard: `next start`, built for port 3100)
   ▼
dashboard ──fetch──► backend COPY on 127.0.0.1:3100 ──► PostgreSQL database skillsphere_c22_integration
                                                         (created for this run, dropped afterwards)
```

- **One new throwaway database:** `skillsphere_c22_integration`. A new name, so nothing left from C2 can be reused by accident.
- **Guards** (copied from `db.mjs`, with only the name changed):
  - `urlFor()` refuses every name except `skillsphere_c22_integration`, and refuses `skillsphere_dev`, `skillsphere_test`, `skillsphere_demo`, `postgres` and the templates by name.
  - `create` refuses if the database already exists.
  - Every script connection runs `SELECT current_database()` and stops unless it returns the throwaway name.
  - The server address and login come from the backend `.env` in memory only; they are never printed, and `.env` is never written.
  - Database creation, the list of databases and the statistics are read through the `postgres` maintenance database. It is never written to except for `CREATE DATABASE` and `DROP DATABASE` of the throwaway name.
- **Schema:**
  - A backend **copy** in a temporary folder gets the Phase 11 and Phase 12 `schema.patch` and SQL as migrations.
  - `prisma migrate deploy` runs only with `DATABASE_URL` set to the throwaway database.
  - No seed script runs. A check confirms 0 users, the Phase 11 and 12 columns, and `admin_audit_log`.
- **Backend copy:**
  - Built from the current backend source (which includes `settlementPreview`). The real `apps/backend` is only read.
  - Settings, all in-process: random `JWT_ACCESS_SECRET`, `MAIL_TRANSPORT=memory`, Redis, push and LiveKit off, `CORS_ORIGINS=http://localhost:3001`, `NODE_ENV=development`.
- **Dashboard:** the real `apps/admin` source, built with `NEXT_PUBLIC_API_BASE_URL=http://localhost:3100/api/v1`. This changes only the generated `.next` folder, which is rebuilt with the default address at the end.
- **Synthetic data only:**
  - university and skill marked `C2.2 synthetic`; every account on the reserved domain `integration.invalid`;
  - three test admins (one suspended), with random 32-byte passwords held only in memory and scrubbed from all output;
  - students and disputes created through the real API, exactly as the app does.

  Only two direct SQL changes are made, both on the throwaway database, as in the C2 run and the e2e tests:
  - session times are moved two hours into the past, so they can be disputed;
  - one request is made free (`uses_credits = false`) under a briefly disabled launch-boundary trigger.
- **Cases the real backend can't produce safely, simulated in the browser:**
  - "Preview unavailable" and "request failed" use the CDP `Fetch` domain inside the test browser. It rewrites or blocks one response or request.
  - Nothing in the database is made inconsistent to cause these cases. The held-credit rules and the `credits_match` trigger stay intact.
  - These checks are labelled **browser-simulated** in the results.

## 3. B — Commands and scripts

All of these live in a new temporary folder, `<temporary folder>/c22int`, outside the project:

| Script | Based on | Change |
|---|---|---|
| `db.mjs` | `c2int/db.mjs` | Database name → `skillsphere_c22_integration`. |
| `prep.sh` | `c2int/prep.sh` | Paths → `c22int`. |
| `run.mjs` | `c2int/run.mjs` | Keeps the sign-in, session and safety checks (A–D, N, O). Adds the preview checks P1–P12 below. |

Order of execution (from the project folder, Git Bash):

```bash
C="<temporary folder>/c22int"
node "$C/db.mjs" snapshot "$C/before.json"   # before-evidence (read-only)
bash "$C/prep.sh"                            # hashes, backend copy + patches, builds (no database)
node "$C/db.mjs" create                      # CREATE DATABASE skillsphere_c22_integration
node "$C/db.mjs" migrate "$C/backend-copy"   # migrate deploy, throwaway database only
(cd "$C/backend-copy" && node "$C/run.mjs")  # backend :3100, dashboard :3001, Edge :9333, checks
node "$C/db.mjs" drop                        # DROP DATABASE skillsphere_c22_integration
node "$C/db.mjs" snapshot "$C/after.json"    # after-evidence and comparison
cd apps/admin && rm -rf .next && npx next build   # rebuild with the default API address
```

`run.mjs` always stops the three processes it started (by process id) and deletes the Edge profile, even after an error. The drop step runs even if `run.mjs` fails.

## 4. C — Test cases and expected results

Synthetic disputes. Session length sets the cost (1 credit per hour):

| Case | Length | Credits held | Expected preview: refund / split / teacher paid (learner · teacher) |
|---|---|---|---|
| D60 | 60 min | 1 | 1·0 / 0.5·0.5 / 0·1 |
| D180 | 180 min | 3 | 3·0 / 1.5·1.5 / 0·3 |
| D15 | 15 min | 0.25 | 0.25·0 / 0.125·0.125 / 0·0.25 |
| D45 | 45 min | 0.75 | 0.75·0 / 0.375·0.375 / 0·0.75 |
| D90 | 90 min | 1.5 | 1.5·0 / 0.75·0.75 / 0·1.5 |
| FREE | 60 min, free | 0 | 0·0 / *(no split)* / 0·0 |
| CONC, FAIL, DBL | 60 min | 1 | used for the concurrency and failure checks |

| # | Check | Expected result |
|---|---|---|
| P1 | Admin signs in and opens the dispute list | Signed in; the header shows the test admin; every synthetic dispute is listed; browser storage is empty. |
| P2 | API and database agree for every case | `GET /admin/disputes/:id` returns exactly the preview in the table above. `held` equals the ledger's `SUM(held_change)` on the throwaway database. |
| P3 | Page shows the backend preview | For each case, the dashboard's `amount-held`, `amount-learner` and `amount-teacher` and the per-option lines show the API's numbers, character for character in the dashboard's credit format. |
| P4 | Switching outcomes | Clicking and pressing arrow keys through all three outcomes updates the amounts each time, to the API values for that outcome. |
| P5 | Final dialog | For each outcome, the confirm dialog shows the same held, learner and teacher amounts as the API. Focus stays in the dialog; Escape closes it without a request. |
| P6 | Resolve and compare ledger rows | D180 is resolved as SPLIT, D45 as LEARNER_REFUNDED and D90 as TEACHER_PAID. For each, the new ledger rows on the throwaway database are compared with the preview the page showed: refund to learner = `toLearner`; transfer to teacher = `toTeacher`; the session's held total ends at 0. The page then shows the server's rows, there is one audit entry, and the detail's `settlementPreview` is `null`. |
| P7 | Fractional amounts end to end | D15 is resolved as SPLIT: rows of 0.125 to each student, stored exactly (no 0.12 or 0.13). |
| P8 | Free session | FREE shows no split option, a 0 · 0 preview and "No credits move: the session was free." Resolving it as TEACHER_PAID writes no ledger rows and completes the session. |
| P9 | Unavailable preview *(browser-simulated)* | The real detail response is passed through with `settlementPreview` removed, then with it set to `null`. Expected: the page loads, shows "Exact credit amounts aren't available", Review is disabled and no resolve request is sent. **Reload dispute** then fetches the unmodified response and the amounts appear. |
| P10 | Inconsistent preview *(browser-simulated)* | One amount is changed so learner + teacher ≠ held, and the preview is given to a free session with a split. Expected: the dashboard refuses the response (error state), shows no amounts and sends no resolve request. |
| P11 | Concurrent resolution | The admin opens CONC's confirm dialog. The second test admin then resolves CONC through the API first. Confirm returns 409; the page shows the other admin's decision; the database has exactly one audit entry and one set of rows. |
| P12 | Failed request *(browser-simulated)* | FAIL's resolve POST is blocked before it leaves the browser. The page says it isn't known whether the decision was saved. The database is unchanged (no rows, no audit entry, still open), and after reload the same preview is shown again. A second variant returns a 500 from the interceptor, with the same expectation. |
| P13 | Double click on Confirm | DBL: one POST, one decision, one set of rows. |
| P14 | Students' view | For a resolved case, the learner's and teacher's own session API and notifications contain no `settlementPreview`, internal note or admin identity. |
| P15 | Throughout | 0 CSP violations, 0 JS errors, empty localStorage, sessionStorage and `document.cookie`, and no password or token in any log. |
| P16 | Sign out | Session revoked; reloading the page stays signed out. |

A failed check is reported as FAILED with its details. Failures are not fixed in this stage. If the preview and the actual rows ever differ, the run stops and reports the backend defect, as already instructed.

## 5. D — Proof that the real databases are untouched

1. **Database statistics:** for `skillsphere_dev`, `skillsphere_test` and `skillsphere_demo`, before and after, read only through `postgres`. Recorded per database:
   - `xact_commit`;
   - `tup_inserted`, `tup_updated`, `tup_deleted`;
   - `numbackends`.

   Expected: identical. **Note:** if the demo backend (`npm run demo:start`) is running, its own activity changes the `skillsphere_demo` counters. Please keep it stopped during the run (about 15 minutes) so the comparison is clean.
2. **Connections:** during the run, `pg_stat_activity` is sampled. No connection from the harness, the backend copy or Prisma may name any of the three databases.
3. **Database list** before and after: identical; `skillsphere_c22_integration` absent after the drop.
4. **Files:**
   - hashes of every `apps/backend` file;
   - hashes of `apps/admin/package.json` and `package-lock.json`;
   - hashes of `.env` and `.env.example`;
   - `git status --short` count (165): all identical before and after.
5. **Build restored:** after the rebuild, the `.next` output contains no `localhost:3100`.

## 6. E — Blockers and approvals needed

| # | Item | Needs |
|---|---|---|
| 1 | Create, migrate and later drop the new throwaway database `skillsphere_c22_integration` (and only it). | **Your approval** |
| 2 | Rebuild `apps/admin/.next` against port 3100 for the run, then rebuild it with the default address. | **Your approval** (generated output only; no source change) |
| 3 | Use CDP request/response interception in the test browser for P9, P10 and P12. | **Your approval**; reported as browser-simulated, not as backend behaviour |
| 4 | Keep the demo backend stopped during the run, for clean statistics. | Your action (or accept the note in section 5) |
| 5 | The real dev admin (`admin@skillsphere.example`) and any real accounts or disputes are **not** used, so rotating that password is still not needed. | — |
| 6 | Environment: the only value read from `.env` is the database server and login (in memory, never printed). Everything else is set in-process. No secret is requested from you. | — |

No blockers were found in the code. Running the test needs approvals 1–3.

## 7. Results (run 2026-12-11, 22:06–22:15)

The plan was run as approved, against the backend copy on the throwaway database
`skillsphere_c22_integration`. Demo backend stopped throughout (port 3000 free).

**Correction to the plan, P10.** The plan said a preview whose learner and teacher amounts don't add up
to `held` would be refused. That was wrong: the dashboard's parser checks `held === heldNow ===
creditCost`, that SPLIT is absent exactly for free sessions, and that amounts are numbers ≥ 0. It does
**not** add the two shares, because the approved "no credit arithmetic in the frontend" rule forbids
it. P10 was therefore run as two parts: P10a, previews the parser must refuse; P10b, amounts that
don't add up, which must be shown exactly as sent.

### 7.1 Checks as run

Real backend = the real API, the real dashboard and a real browser. Browser-simulated = the test
browser rewrote the server's reply or blocked the request (CDP `Fetch`); the database was never made
inconsistent.

| # | Check | Kind | Result |
|---|---|---|---|
| P1 | Sign-in, list shows all 9 synthetic disputes (9 open in the database), storage empty | Real backend | PASS |
| P2 | API `settlementPreview` = expected table = ledger held total, 9 disputes (1, 3, 0.25, 0.75, 1.5, free, 3 × 1) | Real backend | PASS |
| P3 | Page option lines show exactly the server preview; free session has no split option | Real backend | PASS |
| P4 | Switching outcomes: mouse ✓; arrow keys: first press lost on D180, D15, D45, D90 | Real backend | **FAIL as run**; script artifact (7.2) |
| P5 | Confirm dialog amounts for every outcome (D60, D15, FREE; 8 dialogs), focus inside, Escape closes, 0 requests | Real backend | PASS |
| P6 | Resolved D180 SPLIT (1.5/1.5), D45 refund (0.75/0), D90 teacher paid (0/1.5): ledger pays exactly what the dialog showed, held 0, 1 audit entry, preview `null` afterwards | Real backend | PASS |
| P7 | D15 split: rows 0.125 / 0.125 stored exactly (`0.125`, `-0.125`) | Real backend | PASS |
| P8 | Free session resolved "took place": 0/0 shown, "No credits move", no ledger rows, COMPLETED | Real backend | PASS |
| P9 | Preview missing, then `null`: alert, Review disabled, no amounts, no request; Reload with the real reply shows the amounts | Browser-simulated | PASS |
| P10a | Held ≠ heldNow, split on a free session, negative amount, amount as text: all refused ("Couldn't load this dispute", no form) | Browser-simulated | PASS |
| P10b | SPLIT 0.375/0.5 on 1 credit and teacher 7: shown exactly as sent in list, panel and dialog; nothing recalculated; no request | Browser-simulated | PASS |
| P11 | Second admin resolves first while the dialog is open: 409, their decision shown, 1 audit entry, rows pay their outcome's preview (teacher +1) | Real backend | PASS |
| P12 | Resolve request blocked (connection reset; HTTP 500): "isn't known whether the decision was saved", database unchanged, reload shows the same preview | Browser-simulated | PASS |
| P13 | Double click on Confirm: 1 request, 1 decision, 1 refund row of 1 credit | Real backend | PASS |
| P14 | Students' view: flagged the words `toLearner`/`toTeacher` on resolved D180 | Real backend | **FAIL as run**; wrong criterion (7.2) |
| P15 | 0 CSP violations, 0 JS errors, storage empty at 6 points, 0 of 60 secrets in logs, no JWT in logs | Real backend | PASS |
| P16 | Sign out: token LOGOUT, 0 active sessions, reload stays out, old access token 401 `SESSION_REVOKED` | Real backend | PASS |

### 7.2 The two failures, re-checked on the same throwaway database

- **P14: test criterion was wrong; corrected re-check PASS.** The student session view has a
  `settlement: { toLearner, toTeacher }` field. That is the approved post-decision payout display
  (Phase 11 `CreditSplitDto`; Phase 12 "Correct amounts for students"), not the admin preview, and the
  script's forbidden-word list wrongly included its field names. Re-check with new synthetic accounts:
  - P180 resolved as SPLIT: both students see `settlement` 1.5 / 1.5, equal to the ledger;
  - the open P60 has `settlement: null`;
  - no `settlementPreview` key anywhere in the session or notification responses;
  - no internal note or admin identity;
  - the admin detail endpoint returns 403 to students.
- **P4: script artifact, not a dashboard fault.** The script released each key about 1 ms after
  pressing it. Radix moves focus on a short timer after the key-down, so the first press after a click
  moved focus without selecting. Traced with real mouse clicks (8 attempts): focus moved every time;
  selection followed from the second press on, and the amounts panel always matched the server for the
  selected option. With keys held for 100 ms, like a real key press (4 attempts): every press moved
  **and** selected, and the amounts matched the server each time. A person pressing the arrow keys gets
  the expected behaviour.

### 7.3 Database and file evidence

| Evidence | Before | After |
|---|---|---|
| `skillsphere_demo` / `_dev` / `_test` (commits, inserted, updated, deleted, connections) | 0 / 0 / 0 / 0 / 0 each | identical |
| Connections to the three databases | none | none (also sampled after fixtures and after the checks) |
| Database list | demo, dev, test | demo, dev, test (`skillsphere_c22_integration` dropped) |
| `apps/backend` files (709 hashed) | recorded | identical |
| `.env`, `.env.example`, `apps/admin/package.json`, `package-lock.json` | recorded | unchanged |
| `git status --short` | 165 entries | 165 entries |

### 7.4 Cleanup and final state

- `skillsphere_c22_integration` dropped and confirmed absent.
- Backend copy removed. Its `node_modules` junction was removed first, and the real
  `apps/backend/node_modules` was confirmed intact.
- Every process the run started (backend copy, `next start`, Edge) was stopped by its process id;
  ports 3001, 3100 and 9333 were confirmed free.
- The temporary Edge profiles were deleted.
- **Dashboard rebuilt with the default API address** `http://localhost:3000/api/v1`. Build succeeded;
  0 references to `localhost:3100` remain in `.next`.
- Synthetic data used only the reserved domain `integration.invalid`. Passwords were random and held
  in memory only; no real account, real dispute or real admin credential was used.
