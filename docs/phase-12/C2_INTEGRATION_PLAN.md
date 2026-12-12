# Stage C2: Decision F check and real-backend integration plan

Date: 2026-12-11. Status: **approved and run on 2026-12-11** (sections 1.3, 2 and 4 approved by the
user; results in section 5). The throwaway database was dropped afterwards.

| Item | Status |
| --- | --- |
| C2 frontend (list, detail, resolution) | **Accepted** (2026-12-11) |
| Real-backend integration | **Passed 20/20 checks** (A–O; I and J once per outcome), 2026-12-11, section 5 |
| Decision F: exact credits before confirming | **Backend capability missing**; plan: [SETTLEMENT_PREVIEW_PLAN.md](SETTLEMENT_PREVIEW_PLAN.md) (needs approval) |
| Confirmation dialog wording | **Fixed** (section 1.3): names no per-student amount, shows only the server's held total |
| CSP messages from the first browser run | **Fixed** (section 4): 0 violations in 5 cold cycles and in the integration run; CSP unchanged |

## 1. Decision F: exact credits before confirming

### 1.1 What was approved

Decision F (PHASE_12_4_DECISIONS.md), Risks: "A wrong decision stays until the correction process
exists; **the dashboard must show the exact credits before confirming**." Recommendation: "As
proposed, with a confirmation step in the dashboard." The implementation plan (12.4F) says the same:
"a confirmation showing the exact credits that will move."

### 1.2 What the backend returns today (checked in the source)

- `GET /admin/disputes/:sessionId` (`DisputeDetailDto`): `creditCost`, `heldNow` (the credits held
  for the session now), both balances, the session's ledger rows, and the decision once there is
  one. **There is no field with the amounts each outcome would move.**
- `POST /admin/disputes/:sessionId/resolve` (`ResolveDisputeDto` → `DisputeDetailDto`): the amounts
  exist only **after** the decision, as the new `REFUND` / `SETTLEMENT` / `TRANSFER` rows.
- The amounts are worked out only inside the resolution transaction:
  `CreditsService.settle()` takes the credits held (`heldFor`) and the teacher's share from
  `TEACHER_SHARE` (`LEARNER_REFUNDED` 0, `SPLIT` 0.5, `TEACHER_PAID` 1): to the teacher
  `held × share`, to the learner the rest.
- There is no preview or "dry run" route in `apps/backend/src/modules/admin/disputes`.

**Result: the exact per-student amounts before confirming can't be shown without either the
frontend calculating them (not allowed) or a new read-only backend capability.**

### 1.3 The dialog wording, and the frontend fix (approved and applied 2026-12-11, section 5.1)

Before the fix, the confirmation dialog said, from `heldNow`:

- refund: "2 credits held for this session go back to [learner]";
- teacher paid: "2 credits held for this session go to [teacher]";
- split: "Of the 2 credits held for this session, half goes back to [learner] and half goes to
  [teacher]" (no halves calculated).

The first two **infer the per-student amount from the held balance**, which the new instruction
forbids ("do not infer them from held balances"). The fix: until the backend capability exists, the
dialog shows

- the outcome's rule in words (as in the form),
- "Credits held for this session now: 2 (from the server)", and
- "The server works out the exact amounts when it saves the decision; they are shown right after.
  The server doesn't offer them in advance yet."

and names no amount per student. Once the backend capability exists, the dialog shows the server's
amounts instead. The after-decision view (the rows the server wrote) needs no change.

### 1.4 The missing backend capability (for a later, separately approved backend stage)

Detailed plan: [SETTLEMENT_PREVIEW_PLAN.md](SETTLEMENT_PREVIEW_PLAN.md) (2026-12-11).

Smallest option: a read-only field on the detail response, computed by the server with the same
`heldFor` and `TEACHER_SHARE` as `settle()`:

```ts
// DisputeDetailDto, only while the dispute is open (null once resolved)
settlementPreview: {
  LEARNER_REFUNDED: { toLearner: number; toTeacher: number };
  SPLIT: { toLearner: number; toTeacher: number } | null; // null for a free session (decision D)
  TEACHER_PAID: { toLearner: number; toTeacher: number };
} | null;
```

- No new route, no write, no change to the resolve request or to any business rule.
- To check in that stage: whether the held amount of a disputed session can still change between
  reading the preview and confirming (reschedule, cancel and complete already refuse a disputed
  session in `SessionsService`; a pending reschedule proposal is cleared by the resolution). If it can,
  the resolve request would also need the previewed held amount, refused with a 409 when it differs.
  That would be a contract change and needs its own approval.
- Alternative: a separate `GET /admin/disputes/:sessionId/settlement-preview?outcome=…`. More code
  for the same result; not recommended.

## 2. Real-backend integration test plan (throwaway database)

### 2.1 What it will verify

Successful web sign-in with an admin account, session restore after a reload, protected navigation,
sign-out and revocation, the real list and detail endpoints, and resolution: validation, the
response, and the error paths (409, free-session split, own session).

### 2.2 Approvals needed before anything runs

1. Create, migrate and later drop **one throwaway database**, `skillsphere_c2_integration`.
2. Make a **temporary copy of the backend** in a temporary folder outside the project, with the Phase 11 and Phase 12
   schema patches applied to the copy only (the project's backend, its migrations folder and `.env`
   stay unchanged).
3. Create a **test-only admin account and synthetic students, sessions and disputes in that
   throwaway database only**.
4. Run the backend copy and the dashboard locally, drive headless Edge with a temporary profile,
   and **resolve synthetic disputes** there.

### 2.3 Safety rules the scripts enforce

- The database name is hard-coded as `skillsphere_c2_integration`; the scripts refuse any other
  name, and refuse `skillsphere_dev`, `skillsphere_test` and `skillsphere_demo` explicitly.
- `CREATE DATABASE` / `DROP DATABASE` run on the `postgres` maintenance database, never on a project
  database. After connecting, every script checks `SELECT current_database()` and stops on a
  mismatch.
- The server address and credentials are read from `apps/backend/.env` at run time and never
  printed; all script output is scrubbed of connection strings and tokens.
- **No seed** (`prisma db seed` would create the dev admin account).
- Redis, Firebase, LiveKit and outgoing mail are off (`MAIL_TRANSPORT=memory`), so nothing leaves
  the computer.

### 2.4 Steps

**0. Before snapshot.** Read-only, through the `postgres` maintenance database:
`tup_inserted`, `tup_updated`, `tup_deleted` and `numbackends` of the three real databases from
`pg_stat_database`; the list of databases; a SHA-256 list of every file in `apps/backend` (without
`node_modules`, `dist`) and of `apps/backend/.env`; the `git status` count.

**1. Backend copy.** Same method as the 12.4E three-schema audit:
- `tar` copy of `apps/backend` without `node_modules`, `.env*`, `dist`, `demo`, uploads; a junction
  to the real `node_modules` (read-only use; removed with `rmdir`, never `rm -r`);
- apply `docs/phase-11/schema.patch` and `docs/phase-12/schema.patch` to the copy; copy
  `credits_and_reviews.sql` and `dispute_resolution.sql` into the copy's `prisma/migrations`;
- `prisma generate`; check that the generated client has `creditCost` and `disputeResolvedAt`
  (so `LAUNCHED` and `RESOLUTION_LAUNCHED` are on); `nest build`.

**2. Throwaway database.** `CREATE DATABASE skillsphere_c2_integration`; check
`current_database()`; `prisma migrate deploy` from the copy (all migrations including the Phase 11
and Phase 12 SQL); check that the `users` table is empty.

**3. Start the backend copy** on `127.0.0.1:3100` with `CORS_ORIGINS=http://localhost:3001`,
`MAIL_TRANSPORT=memory`, Redis, push and LiveKit off, `NOTIFICATION_CATCH_UP=false`, Swagger off;
and the dashboard production build (`NEXT_PUBLIC_API_BASE_URL=http://localhost:3100/api/v1`) with
`next start -p 3001`. Both addresses are `localhost`, so dashboard and API are the same site (N3).
Edge treats `http://localhost` as secure, so the `__Secure-` refresh cookie works there.

**4. Test admin, without exposing a credential.** One Node process does the fixtures and drives the
browser:
- it makes a random password in memory (`crypto.randomBytes(32)`), hashes it with the backend's own
  `hashPassword` (Argon2id), and stores **only the hash** for `c2-admin@integration.invalid`
  (role `ADMIN`, `ACTIVE`, email verified) in the throwaway database;
- it types the password into the sign-in page through the DevTools protocol; the password is never
  printed, written to a file, passed on a command line or logged, and it ends with the process;
- the same for a second test admin (for the "decided by another admin" case) and for every synthetic
  student.
- Optional, only if you want to sign in yourself: a small script that **you** run in your own
  terminal asks for a password of your choice (hidden typing) and stores its hash for the test admin
  in the throwaway database. It never passes through me.

**5. Synthetic disputes**, created the way `test/admin-disputes.e2e-spec.ts` does, through the real
API where possible:
- a university and a skill with obviously synthetic names; students with `@integration.invalid`
  emails (the Phase 11 database gives each verified student the 10 starting credits);
- each case: learning request → teacher accepts (credits reserved) → session moved to "started
  2 hours ago" (one direct update in the throwaway database, as the API tests do) → `PATCH
  /sessions/:id/dispute` with a synthetic reason;
- cases: three paid disputes (one for each outcome), one free dispute (marked free with the
  API tests' trigger method), one dispute where the test admin is a participant (own session), one
  already resolved (for the Resolved tab), and 21 more open disputes (to see page 2 with 20 per page).

**6. Checks**, in headless Edge with a fresh profile unless noted. Expected results in brackets:

| # | Check | Expected |
| --- | --- | --- |
| A | Sign-in with the test admin | Lands on the overview; header shows the test admin. `Set-Cookie` on the login answer (attributes only, value hidden): `__Secure-skillsphere_admin_refresh`, HttpOnly, Secure, SameSite=Strict, Path `/api/v1/auth/web`, no Domain. `document.cookie`, `localStorage`, `sessionStorage` empty |
| B | Wrong password, a student account, a suspended admin | The same generic message for all three; no session created (checked in the database) |
| C | Reload the page | Restored through `/auth/web/refresh` (cookie rotated: old token marked `ROTATED` in the database), identity from `/auth/me` |
| D | Navigate overview → disputes → a dispute → back; open a protected page in a second tab | No sign-in prompt; one refresh at a time across tabs |
| E | List, Open tab | Order and count equal a read-only query of the throwaway database (oldest report first); page 2 has the rest; no reason or emails in the list |
| F | List, Resolved tab | Newest decision first; outcome and deciding admin shown |
| G | Detail of each case | Every field equals the database: reason, emails, balances, `heldNow`, ledger rows, confirmations |
| H | Resolve validation (through the API with the test admin's token, held in memory) | Empty note, 1001 characters, a control character → 400; `SPLIT` on the free dispute → 400 `OUTCOME_NOT_ALLOWED`; own session → 403 `OWN_SESSION`; unknown id → 404 `DISPUTE_NOT_FOUND`; nothing changed in the database |
| I | Resolve each outcome in the UI | "Decision saved"; the rows shown equal the new `credit_transactions` rows; status `CANCELLED` (refund) or `COMPLETED`; `heldNow` 0; one audit entry with the internal note; the video room isn't involved (LiveKit off) |
| J | Student view of a resolved dispute (API as the learner) | The public note and "SkillSphere team"; never the internal note or the admin |
| K | Decided by another admin first | The second test admin resolves through the API while the dialog is open; Confirm shows "Already resolved", reloads, and shows that decision; one set of rows and one audit entry only |
| L | Double click on Confirm | One request, one set of rows |
| M | Role removed, then suspended (direct update in the throwaway database) | The next request signs the dashboard out ("session ended"); the web session revoked |
| N | Sign out | `/login?reason=signed-out`; refresh token revoked (`LOGOUT`) in the database; a reload stays signed out; the old access token is refused |
| O | Throughout | 0 CSP violations, 0 JS errors, nothing in browser storage |

**7. Cleanup.** Stop the backend copy, the dashboard and Edge by their recorded process ids (after
checking each command line); `DROP DATABASE skillsphere_c2_integration` (credit and audit rows are
append-only by design, so the whole database is dropped rather than cleaned row by row); remove the
junction with `rmdir`, then the copy and the browser profile; rebuild the dashboard with the default
API address; check that ports 3001, 3100 and 9333 are closed.

**8. Proof that the real databases were untouched.**
- The after snapshot of `pg_stat_database` for `skillsphere_dev`, `skillsphere_test` and
  `skillsphere_demo` equals the before snapshot (no rows inserted, updated or deleted; no
  connections). These counters are read through the `postgres` database, so reading them doesn't
  connect to the three databases.
- The database list shows the same databases as before (no leftover throwaway database).
- The SHA-256 list of `apps/backend` and the hash of `.env` are identical; the `git status` count is
  unchanged.
- If any counter differs, the run stops and the difference is reported.

## 3. Admin credential prerequisite

What exists (read from the source only; no database was opened):

- `skillsphere_dev` has `admin@skillsphere.example`, created by an earlier seed with an old shared
  password. It must not be used until that password is changed.
- The current seed (`prisma/seed.ts`) no longer has a built-in password: it uses
  `SEED_USER_PASSWORD` or a random one.
- The demo seed (`prisma/demo/seed.ts`, `students.ts`) creates **students only**, so
  `skillsphere_demo` has no admin from the seed scripts.
- `skillsphere_test` is rebuilt by the API tests.

**Safest way to test sign-in:** the test-only admin in the throwaway database (section 2.4,
step 4). **No password rotation is needed for the integration test.**

The rotation of the dev admin's password is still an open security item, needed before anyone uses
that account. Proposed procedure, **not to be run without separate approval**:

1. Back up `skillsphere_dev` first with the existing backup method, to a new timestamped file
   (no existing backup overwritten).
2. You run, in your own terminal, a small script that I prepare: it asks twice for a new password
   with hidden typing (at least 12 characters), hashes it with the backend's `hashPassword`
   (Argon2id), connects to `skillsphere_dev`, checks `current_database()`, and in one transaction:
   - `UPDATE users SET password_hash = <new hash> WHERE email = 'admin@skillsphere.example' AND
     role = 'ADMIN'`, refusing unless exactly one row changes;
   - ends all of that account's sessions the way a password reset does: `refresh_tokens` with
     `revoked_at IS NULL` get `revoked_at = now()`, `revoked_reason = 'PASSWORD_RESET'`.

   It prints only "1 account updated, N sessions ended". The password never reaches me, a file or a
   log.
3. You save the new password in a password manager.
4. Not recommended instead: the app's "forgot password" flow, because it needs mail delivery for
   that address, and a reset link must not be printed in a terminal.

## 4. CSP messages from the first browser run

**Reproduced and explained.** Five cold cycles (fresh fake API, fresh `next start`, fresh Edge
profile each time, fake data only), with full capture through the DevTools issues panel, the console
and the page's own `securitypolicyviolation` events, showed the same two violations every time:

| Field | Value |
| --- | --- |
| Directive | `style-src-elem` (falls back to `style-src 'self' 'nonce-…'`), enforced, not report-only |
| What | An **inline `<style>` element** inserted by a script (`blocked: inline`) |
| Where | `/disputes/<id>`, when the confirmation dialog opens (twice in the probe: open, Escape, open again) |
| Script | `react-style-singleton`, used by `react-remove-scroll` inside the Radix dialog (`AlertDialog`) |

The library creates `<style>` and gives it a nonce only if a global `__webpack_nonce__` is set. The
dashboard doesn't set one, so the browser correctly blocks the element. That style would hide the
page's scrollbar behind an open dialog and keep the layout from shifting.

- **Security:** none. The CSP did its job; nothing unsafe ran.
- **Effect:** small. Focus trapping, the overlay and the wheel/touch scroll blocking still work
  (they don't need that style); only the CSS scroll lock and scrollbar-gap compensation are missing
  while a dialog is open.
- **Why the earlier reruns reported 0:** the fake API kept its data between runs, so dispute #3 was
  already resolved after the first run and the later runs never opened the dialog. Those "0" results
  didn't test the dialog and are withdrawn. Confirmed: on one running server, the first browser run
  shows 2, later runs 0.

**Fix (approved and applied 2026-12-11, section 5.1), without weakening the CSP:** a tiny client
component in the root layout that, once, copies the nonce Next.js already puts on its own scripts
(`document.querySelector("script[nonce]").nonce`) into `globalThis.__webpack_nonce__`, which the
library reads. No server change, no inline script of ours, no `dangerouslySetInnerHTML`, no package
change; the nonce is the document's own, so it always matches its CSP. A page script can already read
that value, so this exposes nothing new. Tests: a unit test, and the cold-cycle browser probe expecting
0 violations and the scroll-lock style present while the dialog is open.

Not chosen: `'unsafe-inline'` for styles (weakens the CSP); a hash for the style (its content changes
with the scrollbar width).

## 5. Results (2026-12-11)

### 5.1 Frontend fixes (approved 2026-12-11)

- **Dialog wording (section 1.3):** `apps/admin/src/components/disputes/resolve-form.tsx`. The
  confirmation shows the outcome's rule in words, "Total credits held for this session now: N credits
  (current held balance reported by the server)" and "The server works out each student's exact
  amount when it saves the decision. Those amounts appear on this page right after it's saved." No
  student is named next to an amount; nothing is calculated. New tests in `disputes.test.tsx`
  (`expectHeldTotalOnly`) for every outcome, an odd held total (3) and a paid session with nothing
  held; with the old sentence put back, 7 tests fail.
- **CSP (section 4):** `apps/admin/src/components/security/style-nonce.tsx`, mounted once in
  `src/app/layout.tsx`. It copies the nonce Next.js already put on the page's scripts (base64 only,
  otherwise ignored) to `globalThis.__webpack_nonce__`, which `get-nonce` (inside
  `react-style-singleton`) reads each time the dialog adds its `<style>`. `src/lib/security/csp.ts`
  and `src/proxy.ts` are unchanged; no `'unsafe-inline'`, no hash, no package change. Tests in
  `style-nonce.test.tsx` (the nonce is copied; non-nonce values ignored; the dialog's `<style>` carries
  the nonce on 3 open/close cycles and is removed each time); with the copy disabled, 3 tests fail.
- **Browser check (fake API, fake data, 5 cold cycles, fresh Edge profile each):** each cycle opened
  the dialog 6 times (closed by Escape and "Go back" alternately) and then confirmed. Every time: one
  `<style>` with the page's nonce, `body[data-scroll-locked]`, `overflow: hidden`, and a real mouse
  wheel over the page moved it **0 px** (600 px with no dialog); after closing, the style removed and
  scrolling back. **0 CSP violations** (page events, console and DevTools issues), 0 JS errors,
  storage and cookie empty.

### 5.2 Real-backend integration run (section 2, approved 2026-12-11)

Backend: a temporary copy of `apps/backend` with the Phase 11 and Phase 12 schema patches (copy
only), built with `nest build`, on `127.0.0.1:3100`; Redis, push and LiveKit off, mail in memory,
a random signing secret for the run, request limits raised for the fixtures. Dashboard: production
build pointed at the copy, `next start` on `localhost:3001`. Browser: headless Edge, fresh profile
(deleted afterwards). Database: `skillsphere_c2_integration` only (the tool refuses any other name
and checks `current_database()` on every connection). Synthetic data: 3 test admins (one suspended),
1 student later made an admin (own-session case), 60 students, 30 disputes (28 open, 2 decided by
the second test admin), all with `@integration.invalid` addresses. Passwords were random, held only
in the test program's memory, typed into the page through the DevTools protocol, and never printed
or saved; every printed line was scrubbed of them and of all tokens.

The first run passed 18 of 20; E and F failed because the **checks** read the wrong part of the page
(E: the header, which shows the signed-in admin's own email; F: the first tab panel instead of the
list rows). The checks were narrowed to the list rows and the whole run was repeated on a freshly
created throwaway database:

| # | Result | Evidence |
| --- | --- | --- |
| A | PASS | Signed in; header "C2 Test Admin c2-admin@integration.invalid Admin". Cookie: `__Secure-skillsphere_admin_refresh=<hidden>; Max-Age=28799; Path=/api/v1/auth/web; Expires=…; HttpOnly; Secure; SameSite=Strict` (no Domain). Storage and `document.cookie` empty; 1 web session in the database |
| B | PASS | Wrong password (401), student (403), suspended admin (403), unknown email (401): the same message, "The email or password is incorrect, or this account can’t use the admin dashboard."; 0 sessions created |
| C | PASS | Reload: one refresh (200), `/auth/me` (200); the old refresh token `ROTATED`, one active |
| D | PASS | Overview → Disputes → a dispute → back → Overview without a sign-in prompt; a second tab signed in from the shared cookie; the first tab reloaded afterwards; 4 `ROTATED` + 1 active in one family, no `REUSE_DETECTED` |
| E | PASS | Open tab: 28 open disputes, page 1 = 20, page 2 = 8, same order as `ORDER BY disputed_at, id` in the database; one request for page 2; no reason or email in the rows |
| F | PASS | Resolved tab: 2, newest decision first, outcome and "by C2 Second Admin" shown |
| G | PASS | 10 cases (3 paid open, free, own session, 2 more open, 2 decided, a filler): reason, status, cost, both emails, both balances, `heldNow`, every ledger row (id, type, amounts) and the decision equal the database, through the API and on the page (reason, emails, number of ledger rows, internal note for admins) |
| H | PASS | Empty, blank, 1001-character and control-character notes, 2001-character internal note, unknown outcome, extra field → 400; `SPLIT` on the free dispute → 400 `OUTCOME_NOT_ALLOWED`; admin deciding own session → 403 `OWN_SESSION`; unknown → 404 `DISPUTE_NOT_FOUND`; not an id → 400 `INVALID_ID`; student → 403 `ROLE_NOT_ALLOWED`; signed out → 401; decided → 409 `DISPUTE_ALREADY_RESOLVED`. Sessions, credits and audit log unchanged (md5 before = after) |
| I | PASS ×3 | Each outcome decided in the dashboard: the dialog showed only the server's total ("1 credit (current held balance reported by the server)") and no student name; one request (200); "Decision saved"; status `CANCELLED` / `COMPLETED` / `COMPLETED`; new rows `REFUND 1/−1` · `REFUND 0.5/−0.5, SETTLEMENT 0/−0.5, TRANSFER 0.5/0` · `SETTLEMENT 0/−1, TRANSFER 1/0`, the same number shown on the page; held now 0; one audit entry by the test admin with the internal note |
| J | PASS ×3 | Learner and teacher (`GET /sessions/:id`, `GET /notifications`): the public note shown, a notification about the decision; never the internal note, the admin's id, email or name, or a `privateNote` field |
| K | PASS | Dialog open, the second admin decided through the API first: Confirm got 409, "Already resolved", the page showed their decision ("Full payment to the teacher"); one audit entry, one set of rows |
| L | PASS | Two real mouse clicks on Confirm: one request, one audit entry, one `REFUND` row |
| M | PASS ×2 | Role removed: the next request got 403 `ROLE_NOT_ALLOWED`; the dashboard signed out (it also called web logout: session `LOGOUT`) to `/login?next=/disputes&reason=expired`; a reload stayed signed out. Suspended: 401; same sign-out; a reload stayed signed out (the refresh is refused; the session row isn't marked revoked, but it can't be used while suspended) |
| N | PASS | Sign out → `/login?reason=signed-out`; refresh token `LOGOUT`, 0 active; reload and a protected page stay signed out; the access token the page was using: 200 before, **401 `SESSION_REVOKED`** after |
| O | PASS | 0 CSP violations, 0 JS errors, 0 console messages; storage and `document.cookie` empty at 8 points; none of the 85 secrets of the run (passwords, tokens, cookie values, signing secret) in the backend or dashboard logs; no JWT in any log |

### 5.3 Cleanup and proof (section 2.4, steps 7–8)

- Edge, `next start` and the backend copy stopped by the test program (process ids it started);
  ports 3001, 3100 and 9333 closed. Edge profile deleted.
- `DROP DATABASE skillsphere_c2_integration`; the database list afterwards: `skillsphere_demo`,
  `skillsphere_dev`, `skillsphere_test` (the same as before).
- Junction removed with `rmdir` (the real `node_modules` still there), then the copy deleted.
- Dashboard rebuilt with the default API address; no test address left in the build.
- `pg_stat_database` for the three real databases, read only through the `postgres` maintenance
  database: before and after identical (0 rows inserted, updated or deleted; 0 connections).
- 706 files of `apps/backend` (without `node_modules`): identical SHA-256 before and after; `.env`:
  identical hash; `git status`: 165 entries before and after.
- No real account, credential or dispute was used; the dev admin password was not touched.
