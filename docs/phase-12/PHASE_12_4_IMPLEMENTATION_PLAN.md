# Phase 12.4: dispute resolution, implementation plan

**Status: plan. Business decisions A–O were approved on 2026-12-11** (A–M and O as recommended, N with
N1–N5; see [PHASE_12_4_DECISIONS.md](PHASE_12_4_DECISIONS.md)). Where an item below lists alternatives,
the approved choice is the proposal. 12.4A is done; nothing else here is implemented yet.
Read with [DISPUTE_RESOLUTION_DESIGN.md](DISPUTE_RESOLUTION_DESIGN.md).

## Readiness review (2026-12-06)

Checked against the current repository:

| Check | Result |
| --- | --- |
| `docs/phase-11/schema.patch` and `docs/phase-12/schema.patch` apply to today's `schema.prisma` | ✅ both apply cleanly; the result is valid and identical to the schema checked in 12.3 |
| Committed migrations changed since 12.3 | No |
| `docs/phase-12/validate.mjs` on a temporary database (`skillsphere_phase12_tmp`) | ✅ 22 passed, 0 failed; database deleted afterwards |
| Admin authorization (12.2) | ✅ `@AdminController()` + global `RolesGuard`; everything under `/api/v1/admin` needs `ADMIN`; tested with and without a database |
| Students can't reach admin dispute data | ✅ today: the session view shows the dispute reason only to the student who wrote it; admin data will only exist under `/admin` |
| Credit locking and ledger reusable | ✅ `lockSession()` and `CreditsService.settle()` fit; `settle()` needs a third event name (`resolve`) |
| Notifications reusable | ✅ `NotificationsService.notify()` works for any user, admins included; dedupe keys are per recipient |
| Existing dispute reporting and lifecycle unaffected | ✅ the SQL only relaxes rules for **resolved** disputes; validated |

### Problems found (to handle during 12.4, none in the 12.3 SQL itself)

1. **Wrong payout in the student view.** `toSessionDto()` reports every `COMPLETED` session as
   "everything to the teacher" (`split(1)`). After a half/half decision it would show the wrong
   amounts, and the cancellation notification text would be wrong too. It must read the outcome.
   (A refunded session happens to come out right: no "cancelled by" means a full refund.)
2. **Code must compile before and after the launch.** The backend is tested with today's schema
   and with the Phase 11 schema (`LAUNCHED` flag, `ifLaunched()`, raw SQL). The new columns
   only exist after the Phase 12 SQL, so the admin dispute code needs the same approach: a flag
   such as `RESOLUTION_LAUNCHED = 'disputeResolvedAt' in Prisma.LearningSessionScalarFieldEnum`,
   and raw SQL (or `ifLaunched`) for the new columns. The admin dispute controller is only
   registered when the flag is on, like `CreditsModule`.
3. **`updated_at` is set by Prisma, not the database.** A raw SQL update must set
   `updated_at = now()` itself; the reminder safety net (`SessionReminders.restore`) reads it.
4. **The API tests need the Phase 12 schema.** The temporary-copy runner adds the Phase 11 SQL as a
   migration; it must also add `dispute_resolution.sql` and both schema patches, so the API tests run
   with today's schema, with Phase 11, and with Phase 11 + 12.
5. **Admins in the mobile app.** If an admin signs into the mobile app, a "problem reported" notification
   would open a session they aren't part of (404). Admin notifications should only be shown in the admin
   dashboard, or the app should ignore them (see decision H).
6. **Video room after a decision.** A refund (`CANCELLED`) during the open video window closes the room
   (existing `VideoRooms` rule); the service should trigger `videoRooms.check()` after the commit, as
   cancelling does. A completed outcome keeps the room until 15 minutes after the end, as today.
7. **A per-session credit history** doesn't exist yet (`CreditsService.history()` is per student). The
   detail page needs `credit_transactions WHERE session_id = …`.

## The endpoints

All in `src/modules/admin/disputes/`, declared with `@AdminController('disputes')`
(→ `/api/v1/admin/disputes`, `ADMIN` only), and registered only when Phase 11 and 12 are launched.

### 1. List: `GET /admin/disputes?state=open|resolved&page=&pageSize=`

| | |
| --- | --- |
| Shows per row | session id, skill, starts/ends, cost, who reported it (teacher or learner), reported at, both display names and universities, state; for resolved ones: outcome, resolved at, by which admin |
| Not shown | the dispute reason, email addresses, notes (only on the detail page) |
| Order | open: oldest report first (decision G); resolved: newest decision first |
| Query | `learning_sessions WHERE disputed_at IS NOT NULL` (+ `dispute_resolved_at IS NULL` for open), using `learning_sessions_open_disputes_idx` |
| Depends on | G (order); the email decision (not in lists, as proposed) |

### 2. Detail: `GET /admin/disputes/:sessionId`

| | |
| --- | --- |
| Shows | everything from the list, plus: the dispute reason; both participants (id, names, university, **email only if approved**); booking history (created, rescheduled, confirmations); price; credits held now; the session's credit rows; both students' balances; the decision and public note if resolved; the private admin note from the audit entry if one exists (decision E) |
| 404 `DISPUTE_NOT_FOUND` | unknown id, or a session without a dispute (same answer for both) |
| Depends on | E (private note), the email decision |

### 3. Resolve: `POST /admin/disputes/:sessionId/resolve`

Body (whitelisted DTO, unknown fields refused by the global validation pipe):

| Field | Rule | Depends on |
| --- | --- | --- |
| `outcome` | one of the approved outcomes | A |
| `note` | required, 1–1000 characters, trimmed, shown to both students | E |
| `privateNote` | optional, max 2000, only in the audit entry | E |

Answers: `200` with the resolved dispute; `400 VALIDATION_ERROR`; `400 OUTCOME_NOT_ALLOWED` (e.g. half/half
for a free session, decision D); `401`/`403 ROLE_NOT_ALLOWED`; `404 DISPUTE_NOT_FOUND`;
`409 DISPUTE_ALREADY_RESOLVED` (also for a repeated or simultaneous request).

**Repeated request (alternatives, decision needed):** (a) always `409` for a second request, the admin
dashboard reloads; or (b) `200` with the existing decision when outcome and note are identical. Proposal: (a),
simpler and never hides a conflict between two admins.

## Request validation and authorization

- Class level: `@AdminController('disputes')` → `RolesGuard` (role read from the database on every request).
- `@CurrentUser()` gives the admin id; never taken from the body.
- `UuidParamPipe` for `:sessionId`.
- Database: `learning_sessions_resolved_by_admin` and `admin_audit_log_admins_only` refuse non-admins again
  (defence in depth).

## The resolution transaction

`DisputesService.resolve(adminId, sessionId, dto)`, in one `prisma.$transaction` (READ COMMITTED):

1. `lockSession(tx, sessionId)`: the per-student locks used by booking, cancelling, completing and
   reporting a problem.
2. Read the session (raw SQL for the new columns). Not disputed → 404. Already resolved → 409.
   Outcome not allowed for this session (decision D) → 400.
3. Conditional update (raw SQL): the four decision columns, the final status (decision B),
   `completed_at` or `cancelled_at` = the decision time, the open reschedule proposal cleared,
   `updated_at = now()`, **only** `WHERE status = 'SCHEDULED' AND disputed_at IS NOT NULL AND
   dispute_resolved_at IS NULL`. No row changed → 409 `DISPUTE_ALREADY_RESOLVED`.
4. Insert the `admin_audit_log` entry (`DISPUTE_RESOLVED`, the session id, details: outcome, credits
   moved, public note, private note). No secrets, no email addresses.
5. `credits.settle(tx, session, share, 'resolve')`: keys `resolve:<session>:refund|settlement|transfer`.
   The share comes from the outcome (decision A); nothing for a free session (decision D).
6. COMMIT. The database checks the credits, the decision, the audit entry and the balances; any
   problem rolls back **all** of it.
7. After the commit: notifications, `bookingsChanged` for both students, `videoRooms.check()`.

Errors from the database's rules (`check_violation`) are mapped to `409` with a safe message; anything
unexpected is a `500` without details.

## Concurrency and idempotency

| Case | What stops it |
| --- | --- |
| Two admins at once | Same locks; the second sees the dispute resolved (409). Database: write-once columns, one audit entry per session |
| Retried request | 409 (or option b above); idempotency keys make a second payout impossible |
| A participant acts meanwhile | Same locks; afterwards the session is no longer `SCHEDULED` |
| Partial or wrong payout | `learning_sessions_credits_match` at COMMIT |
| Negative balance | `credit_transactions_guard` (unchanged) |
| Changing a decision | `learning_sessions_resolution_is_final`; the audit log is append-only |

## Notifications (decision H)

| Event | Recipients | Type | Text (proposal) |
| --- | --- | --- | --- |
| Dispute resolved | both participants | `SESSION_DISPUTE_RESOLVED` (new) | "The problem with your <skill> session was reviewed: <outcome in plain words>. <public note>" plus the credits each one got |
| Dispute reported | active administrators (if H is approved) | `SESSION_DISPUTE` (existing) | "<name> reported a problem with a <skill> session." Never the reason |

- Through `NotificationsService.notify()`; dedupe keys `dispute-resolved:<session>` and
  `admin-dispute:<session>` (unique per recipient).
- Like the other Phase 11 types, the new type is written only when it exists in the database.
- Push: admins are web users; their notifications appear in the dashboard (the existing
  `GET /notifications` endpoint works for any signed-in user).
- Alternatives for H: no admin notifications (the list is enough), or in-app only (proposal), or
  also email.

## Admin dashboard requirements (12.4F)

- A web app in `apps/admin`: **needs approval** for Next.js, Tailwind and shadcn/ui (the planned stack).
- Sign-in with the existing `/auth/login`; only `ADMIN` accounts get in (the API checks it anyway).
  **Needs a decision:** where the browser keeps the session (proposal: access token in memory, refresh
  token in an HttpOnly cookie, which needs a small backend change), and adding the dashboard's address
  to `CORS_ORIGINS` in `.env` (a settings change you'd make).
- Screens: dispute list (open/resolved), dispute detail, a resolve dialog with outcome, note and
  private note, and a confirmation showing the exact credits that will move.
- After a 409: reload and show the existing decision.
- Alternative until the dashboard exists: use the endpoints through Swagger UI (development only).

## Tests

### New (API tests on temporary databases, Phase 11 + 12 schema)

| Area | Cases |
| --- | --- |
| Access | signed out 401; student 403; suspended admin 401; admin 200, on all three endpoints |
| List | open vs resolved; order; paging; no reason or email in the list; a session without a dispute never appears |
| Detail | reason visible; credits held; credit rows; 404 for a session without a dispute |
| Each approved outcome | exact credit rows, balances, status, `completed_at`/`cancelled_at`, decider, audit entry |
| Free session | no credit rows; split refused (if D is approved as proposed) |
| Validation | missing or blank note, too long, unknown outcome, extra fields |
| Duplicates | second request 409, nothing paid twice; two simultaneous requests: exactly one decision |
| Write-once | the decision and audit entry can't be changed (database) |
| Notifications | both participants once, with the right credits; never the reason; admins notified (if H) |
| Student view | after the decision: correct `settlement` (problem 1), status, `canReview` (decision C), no admin details |
| Video | a refund during the open window closes the room |

### Regression (existing suites must stay green)

Booking, rescheduling, cancelling (24-hour rule), completing (both confirm, 24 hours later), automatic
completion skipping open disputes, reporting a problem, reviews, credits (no overdraft, idempotency),
free pre-launch sessions and requests, video classes, notifications and reminders, admin authorization.
All with three schemas: today's, Phase 11, Phase 11 + 12. Plus `validate.mjs` for the SQL.

## Steps

| Step | Work | Files (expected) | Depends on | Tests | Done when |
| --- | --- | --- | --- | --- | --- |
| **12.4A** | Fix the business rules; adjust the SQL, patch, design and `validate.mjs` | `docs/phase-12/*` | Decisions A–H, launch order, emails | `validate.mjs` on a temporary database | All decisions recorded; SQL validated; no `PENDING DECISION` left |
| **12.4B** | List and detail endpoints, DTOs, the launch flag, a per-session credit query | `src/modules/admin/disputes/{disputes.controller,disputes.service,dto/*}.ts`, `admin.module.ts`, `credits.service.ts` (read method), runner update for the Phase 12 schema | 12.4A | Unit tests; API tests for access, list, detail | All three schemas green; students refused |
| **12.4C** | The resolve endpoint and transaction, including the private note in the audit entry (moved here from 12.4D, approved 2026-12-11); fix the student view's payout (problem 1) | `disputes.service.ts`, `credits.service.ts` (`'resolve'`), `session.mapper.ts`, `sessions/dto` | 12.4B, A, B, D, E, F | API tests for every outcome, free sessions, duplicates, concurrency, validation | Exact ledger in every case; refused cases change nothing |
| **12.4D** (built 2026-12-11, awaiting review) | Notifications (the private note is already written in 12.4C) | `notification-events.ts`, `disputes.service.ts`, `credits/launch.ts` (new type) | 12.4C, E, H | Notification tests; audit tests | Both participants told once; admins as decided; nothing private leaked |
| **12.4E** | Full regression, security and concurrency run; documentation | tests, `ARCHITECTURE.md`, `DEVELOPMENT_PROGRESS.md` | 12.4B–D | Everything, three schemas, plus `validate.mjs` | All green; documented |
| **12.4F** (12.4F-1 web sign-in built 2026-12-11, awaiting review: [ADMIN_WEB_AUTH.md](ADMIN_WEB_AUTH.md)) | Admin dashboard: sign-in, dispute list, detail, resolve | `apps/admin/*` | 12.4E; package approval; browser session decision; `CORS_ORIGINS` | Dashboard tests; manual check | An admin can resolve a dispute end to end on a temporary or demo setup |
| (later) | App: show the decision on the session screen, read the new notification type | `apps/mobile/...` | 12.4C/D | Flutter tests | Students see the outcome and the note |
| (separate) | Launch: apply Phase 11 + 12 to a real database | — | Everything above; backup; your approval | Launch checklist | — |

## Decisions (all approved 2026-12-11, as proposed)

A. Outcomes (refund / half-half / teacher paid).
B. Final status per outcome.
C. Reviews after a decision that completes the session.
D. Free disputed sessions (no credit rows; split allowed or not).
E. Public note required; optional private note.
F. Decisions final; corrections designed separately later.
G. No deadline; oldest first.
H. Admin notifications for new disputes (in-app, email, or none).

Also:
- **Launch order:** Phase 11 and 12 together after integration testing (proposed), or Phase 11 first.
- **Email addresses:** only on the detail page (proposed), or never.
- **Repeated resolve request:** always 409 (proposed), or 200 when identical.
- **Admin identity for students:** do students see which administrator decided? Proposal: no, only
  "SkillSphere team".
- **12.4F:** approval of the web packages, the browser session storage, and the `CORS_ORIGINS` change.
