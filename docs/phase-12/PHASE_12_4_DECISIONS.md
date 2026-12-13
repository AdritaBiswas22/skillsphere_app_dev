# Phase 12.4A: decision register

**Status: approved on 2026-12-11.** A–M and O as recommended; N with all five corrections N1–N5
from [PHASE_12_4_FINAL_REVIEW.md](PHASE_12_4_FINAL_REVIEW.md), together with that review's additions
for E, H, I, J, L, M and O (listed under "Approval" below). Still needing their own approval: installing
the dashboard packages (M) and the launch. The backend web session routes (N, step 12.4F-1) were
approved and built on 2026-12-11 (awaiting review), with N2 applied to **every** admin session,
including the phone app's routes: [ADMIN_WEB_AUTH.md](ADMIN_WEB_AUTH.md).

Related: [DISPUTE_RESOLUTION_DESIGN.md](DISPUTE_RESOLUTION_DESIGN.md),
[PHASE_12_4_IMPLEMENTATION_PLAN.md](PHASE_12_4_IMPLEMENTATION_PLAN.md), `dispute_resolution.sql`.

Steps: **12.4A** rules and SQL · **12.4B** list/detail endpoints and launch compatibility ·
**12.4C** resolution transaction and payout display · **12.4D** notifications and notes ·
**12.4E** regression, security and concurrency tests · **12.4F** admin dashboard.

| | Decision | Recommendation | Blocks | Approved |
| --- | --- | --- | --- | --- |
| A | Outcomes | Refund, half/half, teacher paid | A, C, E, F | ☑ 2026-12-11 |
| B | Final status | Refund → `CANCELLED`, others → `COMPLETED` | A, C, E | ☑ 2026-12-11 |
| C | Reviews after a decision | Allowed when `COMPLETED`, not when `CANCELLED` | A, C, E | ☑ 2026-12-11 |
| D | Free disputed sessions | No credit rows; took place / didn't; no half/half | A, C, E | ☑ 2026-12-11 |
| E | Notes | Required public note; optional private note in the audit log | A, C, D, E, F | ☑ 2026-12-11 |
| F | Final decisions | Immutable; corrections designed separately later | A, C, E | ☑ 2026-12-11 |
| G | Deadline | None; oldest first | B, E, F | ☑ 2026-12-11 |
| H | Admin notifications | In-app, when a dispute is reported | D, E, F | ☑ 2026-12-11 |
| I | Launch order | Phase 11 and 12 together after integration testing | A, E (and the launch) | ☑ 2026-12-11 |
| J | Student emails for admins | Detail page only | B, E, F | ☑ 2026-12-11 |
| K | Repeated resolve request | Always "already resolved" (409) | C, E, F | ☑ 2026-12-11 |
| L | Admin identity for students | "SkillSphere team" | C, D, E | ☑ 2026-12-11 |
| M | Dashboard packages | Next.js, TypeScript, Tailwind CSS, shadcn/ui (install later) | F | ☑ 2026-12-11 |
| N | Browser session | Access token in memory, refresh token in an HttpOnly cookie, **with N1–N5** | F (and a small backend change before it) | ☑ 2026-12-11 |
| O | CORS | Check/extend `CORS_ORIGINS` yourself; no change needed for `localhost:3001` | F | ☑ 2026-12-11 |

### Approval

Approved by the project owner on 2026-12-11: **A–M and O as recommended, N with N1–N5.** The additions
from the final review are part of the approval:

| | Addition |
| --- | --- |
| E | The API limits the private note to 2000 characters (the database stores it in JSON without a limit); the dashboard says it must hold no personal data beyond what the decision needs |
| H | Admin notifications never contain the reason; the phone app must not open a session from an admin notification |
| I | Tests run with three schemas: today's, Phase 11, Phase 11 + 12 |
| J | Email addresses never in lists, logs, audit entries or notifications |
| L | The student session view never includes `dispute_resolved_by_id` |
| M | The dashboard is scaffolded in a scratch folder; only the app files are copied |
| O | The dashboard and the API are on the same site in production (N4) |

The SQL needed no change of rules: the approved decisions are exactly the validated proposal; only its
comments were updated (12.4A).

---

## Dispute resolution

### A. Outcomes

| | |
| --- | --- |
| Proposal | `LEARNER_REFUNDED` (all back to the learner), `SPLIT` (half each), `TEACHER_PAID` (all to the teacher) |
| Alternatives | Only two (refund / paid); more fixed shares (e.g. 25 / 75); a free amount chosen by the admin |
| Consequences | The three fit the existing credit types (refund, settlement, transfer) and are always exact: costs are quarters of a credit, halves are eighths. More shares mean more enum values and SQL cases; a free amount needs a new rule, a new column, and rounding rules |
| Risks | A free amount makes typing mistakes possible and is harder to explain to students |
| Recommendation | **The three proposed outcomes**: they cover "it didn't happen", "both share the blame" and "it happened", without new ledger types |

### B. Final status

| | |
| --- | --- |
| Proposal | Refund → `CANCELLED`; half/half and teacher paid → `COMPLETED` |
| Alternatives | A new status `RESOLVED`; always `COMPLETED` |
| Consequences | Existing statuses keep the app working (it can't read an unknown status) and keep the "My sessions" tabs right. The proposal relaxes four existing rules for resolved disputes only (already in the SQL) |
| Risks | A new status breaks today's app; "always completed" would make refunded sessions look like they took place |
| Recommendation | **As proposed** |

### C. Reviews

| | |
| --- | --- |
| Proposal | Reviews allowed for a resolved session that ends `COMPLETED`; not for `CANCELLED` |
| Alternatives | No reviews for any disputed session |
| Consequences | The proposal needs no change: the existing review rule allows reviews for every `COMPLETED` session. The alternative adds one condition to `reviews_guard` and to `canReview` in the session view |
| Risks | After a conflict, reviews may be emotional; but blocking them hides real feedback |
| Recommendation | **As proposed**: the same rule as for every completed session |

### D. Free disputed sessions

| | |
| --- | --- |
| Proposal | No credit rows; "took place" → `COMPLETED` (outcome `TEACHER_PAID`), "didn't take place" → `CANCELLED` (`LEARNER_REFUNDED`); half/half refused |
| Alternatives | Allow half/half meaning "partly"; separate outcome names for free sessions |
| Consequences | No artificial credit rows (the database refuses credit rows for free sessions anyway). The admin dashboard should show the two choices in plain words for free sessions |
| Risks | The names "refunded"/"paid" read oddly for a free session; the dashboard and notifications must use plain wording |
| Recommendation | **As proposed**, with plain wording in the dashboard and the notification |

### E. Notes

| | |
| --- | --- |
| Proposal | One required note (1–1000 characters) shown to both participants; an optional private note (up to 2000) stored only in the audit entry |
| Alternatives | Public note optional; separate private notes table; separate notes per participant |
| Consequences | Two fields in the resolve request; the private note never appears in student endpoints, notifications or logs |
| Risks | An admin could write private details into the public note: the dashboard should say clearly who sees what |
| Recommendation | **As proposed**: every student gets an explanation; one place for internal notes |

### F. Final decisions

| | |
| --- | --- |
| Proposal | A decision can never change. A correction would be a new record with compensating credit rows, designed and approved later |
| Alternatives | Allow editing within a short time; allow a reversal by a second admin |
| Consequences | Already enforced by the SQL (write-once columns, append-only audit log and credits). A correction needs new credit types, because a teacher's credits can't be taken back today, and the teacher may already have spent them |
| Risks | A wrong decision stays until the correction process exists; the dashboard must show the exact credits before confirming |
| Recommendation | **As proposed**, with a confirmation step in the dashboard |

### G. Deadline

| | |
| --- | --- |
| Proposal | No automatic deadline; open disputes listed oldest first |
| Alternatives | Automatic outcome after N days; a reminder to admins after N days |
| Consequences | Credits stay held until an admin decides. An automatic outcome would be a business rule decided by a clock |
| Risks | Disputes can wait a long time if nobody looks; a later reminder is easy to add |
| Recommendation | **As proposed** |

### H. Admin notifications

| | |
| --- | --- |
| Proposal | In-app notification (`SESSION_DISPUTE`) to every active admin when a dispute is reported; never the reason |
| Alternatives | None (the list is enough); also email |
| Consequences | One notification per admin, deduplicated. Shown in the admin dashboard. The mobile app should not offer admins a link into a session they can't open |
| Risks | With many admins, many notifications; email would need a sending setup for real addresses |
| Recommendation | **In-app only** |

## Further decisions

### I. Launch order

| | |
| --- | --- |
| Proposal | Phase 11 and Phase 12 together, after the integration tests, with a backup, while the backend is stopped |
| Alternative | Phase 11 first, Phase 12 later |
| Consequences | Together: disputes can be resolved from day one. Phase 11 first: disputes would wait (credits held) until Phase 12 is launched |
| Risks | Together: a larger launch to test. Phase 11 first: students wait with held credits |
| Recommendation | **Together** |

### J. Student emails for admins

| | |
| --- | --- |
| Proposal | Email addresses only on the dispute detail page, never in lists |
| Alternative | Never shown to admins |
| Consequences | Lets an admin contact a student about a dispute. Never in the audit log or notifications |
| Risks | Personal data on screen; keep it to the detail page |
| Recommendation | **Detail page only** |

### K. Repeated resolve request

| | |
| --- | --- |
| Proposal | A second request always gets `409 DISPUTE_ALREADY_RESOLVED`; the dashboard reloads and shows the decision |
| Alternative | `200` with the existing decision when outcome and note are identical |
| Consequences | Either way nothing is paid twice (database). The alternative needs a comparison and can hide that two admins decided the same at once |
| Risks | With the proposal, a retry after a lost connection shows "already resolved"; the dashboard must explain it |
| Recommendation | **Always 409** |

### L. Admin identity for students

| | |
| --- | --- |
| Proposal | Students see "SkillSphere team"; the admin's id stays in the decision and the audit log |
| Alternative | Show the admin's name |
| Consequences | No admin data in student endpoints or notifications |
| Risks | None for traceability (it's recorded); less pressure on individual admins |
| Recommendation | **"SkillSphere team"** |

## Admin dashboard

### M. Packages

| | |
| --- | --- |
| Proposal | Next.js, TypeScript, Tailwind CSS, shadcn/ui in `apps/admin` (the stack in `ARCHITECTURE.md`); nothing installed before approval |
| Alternatives | A plain React + Vite app; server-rendered pages from NestJS |
| Consequences | New packages and a second web app to maintain; port 3001 is already reserved |
| Risks | Scaffolding tools add extra packages or AI files (seen with NestJS 12): scaffold in a scratch folder, copy only the app files |
| Recommendation | **As proposed**, installed in 12.4F after a separate approval |

### N. Browser session

How the dashboard keeps an admin signed in. Today the API returns an access token (15 minutes by
default) and a refresh token (30 days, rotated, re-use ends the whole session) in the response body,
which suits the phone app's secure storage, not a browser.

| Option | Where the tokens live | Assessment |
| --- | --- | --- |
| 1. `localStorage` | Both in the browser's storage | **Not acceptable**: any script injected into the page (XSS) can read them |
| **2. Memory + HttpOnly cookie** | Access token in memory only; refresh token in a cookie the page's scripts can't read | **Recommended**: small backend change, no new server |
| 3. Server-side session (Next.js as a go-between) | Tokens on the Next.js server; the browser only has a session cookie | Also safe, but needs session storage on the Next.js server and proxying every API call |

**Recommended design (option 2):**

- **Cookie:** `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` (sent only to refresh and
  logout), set by new web variants of login/refresh. The phone app keeps the current body-based flow.
- **Access token:** kept in memory (lost on reload), sent as `Authorization: Bearer` like today. API
  calls don't use cookies, so they can't be triggered by another site (no CSRF on them).
- **CSRF on refresh/logout:** `SameSite=Strict`, the cookie limited to `/api/v1/auth`, the backend
  checks the `Origin` header against `CORS_ORIGINS`, and requires a custom header (e.g.
  `X-SkillSphere-Web: 1`), which another site can't add without passing CORS.
- **Refresh:** on page load and shortly before the access token expires; one refresh at a time
  (rotation already refuses parallel use).
- **Expiry:** shorter for admins than for students, e.g. access token 10 minutes, refresh session 8
  hours (to be decided with the backend change). Suspension, role change and logout already take
  effect on the next request (12.2).
- **Logout:** revokes the session on the server and clears the cookie; "log out everywhere" exists.
- **Development:** browsers accept `Secure` cookies on `http://localhost`.
- **Backend change needed before 12.4F:** web login/refresh/logout variants that set the cookie,
  plus the Origin and header check. It needs its own approval and tests.

### O. CORS

- The API only answers browser requests from the addresses in `CORS_ORIGINS` (`apps/backend/.env`).
- The default and `.env.example` value is already `http://localhost:3001`, the dashboard's port, so
  local development may need **no change**.
- **When a change is needed** (another port, or the real address at deployment): open
  `apps/backend/.env` yourself, find the line `CORS_ORIGINS=`, and add the address, separated by a
  comma, e.g. `CORS_ORIGINS=http://localhost:3001,https://admin.example.org`. Then restart the backend.
- `CORS_ORIGINS` is not a secret, but don't paste or share the rest of the `.env` file. If you want me
  to check it, tell me only that line's value.
- I won't edit `.env`.

---

## Safeguards that stay in force, whatever is decided

- **Authorization:** students' endpoints unchanged; admin endpoints only via `@AdminController()`, with
  the role read from the database on every request; the database refuses non-admin deciders and audit
  entries.
- **Atomic:** decision, credits, final status and audit entry in one transaction; the database refuses
  a decision without its audit entry or with wrong credits.
- **Lock order:** `lockSession()` (`learning_sessions_lock_participants`, lowest id first), the same as
  booking, cancelling and completing.
- **Duplicates:** conditional update; one audit entry per session; idempotency keys `resolve:<session>:…`.
- **Append-only:** credit history and audit log can't be changed or deleted.
- **No negative balances:** the existing credit guard.
- **Non-disputed sessions:** every rule unchanged (only resolved disputes are treated differently).
- **Video:** a refund (`CANCELLED`) closes the open video room (`videoRooms.check()` after the commit).
- **Correct amounts for students:** the session view and notifications compute the payout from the
  outcome (fixing today's "completed = all to the teacher").
- **Launch boundary:** the code works before and after the launch (a flag like `LAUNCHED`; raw SQL for
  new columns; `updated_at` set in raw updates); tests with three schemas.
- **Per-session credit history** on the admin detail page.

## What can proceed after approval

Once A–L are approved, 12.4A–12.4E can proceed safely: the database already enforces every safeguard
above, validated on a temporary database. 12.4F additionally needs M, N (with its backend change) and O.
If any decision changes from the recommendation, 12.4A adjusts the SQL and `validate.mjs` first.
