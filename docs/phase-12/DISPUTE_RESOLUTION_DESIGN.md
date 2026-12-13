# Phase 12: dispute resolution, database design

**Status: not applied to any project database.** Business decisions A–H (and I–O) were **approved
on 2026-12-11** as proposed ([PHASE_12_4_DECISIONS.md](PHASE_12_4_DECISIONS.md)); every SQL line that
implements one is marked `Decision <letter>`. Applying the SQL (the launch) needs its own approval.

| File | What it is |
| --- | --- |
| `dispute_resolution.sql` | The proposed SQL, applied after `docs/phase-11/credits_and_reviews.sql` |
| `schema.patch` | The matching Prisma changes, applied after `docs/phase-11/schema.patch` |
| `validate.mjs` | Tests the SQL on a temporary database, then deletes that database |

## What exists today (checked in the code)

- **Phase 11 is not launched** on any database. Its SQL adds `disputed_at`, `disputed_by_id` and
  `dispute_reason` to `learning_sessions`, the append-only `credit_transactions`, and the rules below.
- **Reporting a problem** (`SessionsService.reportProblem`): a participant, after the start, once.
  The session stays `SCHEDULED`, its credits stay held, the other participant is notified
  (`SESSION_DISPUTE`, without the reason). Automatic completion skips disputed sessions.
- **Locking:** every credit-changing action takes `learning_sessions_lock_participants()` for both
  students first (`lockSession` in `booking-db.ts`), and the credit trigger takes the same locks.
- **Paying out:** `CreditsService.settle()` writes `REFUND`, `SETTLEMENT` and `TRANSFER` rows with
  idempotency keys `<event>:<session>:refund|settlement|transfer`.
- **The database refuses every resolution today:**

| Phase 11 rule | Blocks |
| --- | --- |
| `learning_sessions_dispute_consistent` | A disputed session must stay `SCHEDULED` |
| `learning_sessions_dispute_is_final` | The dispute can't be removed |
| `learning_sessions_credits_match` | Credits only as booked, completed, or cancelled (½ only for a late learner cancellation) |
| `learning_sessions_cancelled_before_start` | A paid session can't be cancelled after its start |
| `learning_sessions_cancellation_consistent` (Phase 8) | "Cancelled by" must be a participant |
| `learning_sessions_completion_allowed` | Completion needs both confirmations or 24 hours after the end |

- **Admins:** the `ADMIN` role exists and is checked on every request (Phase 12.2). No admin
  endpoints exist yet.
- **The app** shows an unknown notification type as a plain notification, but **can't read an
  unknown session status**. So a resolved session must end as `COMPLETED` or `CANCELLED`.

## Proposed data model

**Recommendation: the decision on the session, plus an append-only audit log.**

1. **Four new columns on `learning_sessions`** (all set together, once):
   `dispute_resolved_at`, `dispute_resolved_by_id`, `dispute_outcome`, `dispute_resolution_note`.
   The final status (`COMPLETED`/`CANCELLED`) and `completed_at`/`cancelled_at` are set in the
   same update.
2. **New table `admin_audit_log`:** who did what, to which record, when, with a snapshot of the
   decision (`details`, JSON). Append-only, administrators only.

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| **On the session** (recommended) | The rules that already read the session row (credits match, dispute rules) stay single-row checks; the app's session view reads it without a join; one row = one decision | A later correction can't live here (see decision F) |
| Separate `dispute_resolutions` table | Room for several records per dispute (e.g. corrections) | Every rule needs cross-table checks at COMMIT; a second place that can disagree with the session |
| Audit log only | Simplest | Rules can't easily check a JSON value; the decision isn't a typed fact |

**Is the audit log needed?** For disputes alone, the write-once session columns are already a
permanent record. The log is still recommended now, because it is cheap, it records *who* acted
in a form every future admin action (suspensions, review moderation) will reuse, and the database
can require that a decision has its log entry.

## The proposed rules

**New:**

- `learning_sessions_dispute_resolution_consistent`: all four columns or none; only for a disputed
  session; after the dispute; a non-empty note; the decider is not a participant; and the outcome
  fixes the final state:

| Outcome | Status | Also | Credits (learner / teacher) |
| --- | --- | --- | --- |
| `LEARNER_REFUNDED` | `CANCELLED` | `cancelled_at` = decision time, no "cancelled by" | all back / nothing |
| `SPLIT` | `COMPLETED` | `completed_at` = decision time; paid sessions only | half / half |
| `TEACHER_PAID` | `COMPLETED` | `completed_at` = decision time | nothing / all |

- `learning_sessions_resolved_by_admin`: the decider has the `ADMIN` role at that moment.
- `learning_sessions_resolution_is_final`: the four columns can never change again.
- `learning_sessions_resolution_audited` (checked at COMMIT): the decision has its
  `DISPUTE_RESOLVED` log entry by the same administrator.
- `admin_audit_log_guard`: inserts only, by administrators only; no update, delete or truncate.
- `admin_audit_log_one_dispute_decision_key`: one decision entry per session.
- Index `learning_sessions_open_disputes_idx` for the open-disputes list.
- `notification_type` value `SESSION_DISPUTE_RESOLVED`; enums `dispute_outcome` and `admin_action`.

**Changed, for resolved disputes only** (unchanged for every other session):
`dispute_consistent` (a disputed session stays `SCHEDULED` **until resolved**),
`cancellation_consistent` (a resolved cancellation names no participant),
`cancelled_before_start` and `completion_allowed` (a decision may end a started session),
`credits_match` (a resolved dispute pays exactly its outcome's share; nothing stays held).

The existing triggers keep working: the dispute itself stays unchangeable, credit rows stay
append-only and idempotent, available credits can never go below 0.

## How a resolution is saved (Phase 12.4)

One transaction, `READ COMMITTED`, like booking:

1. `lockSession()`: the same per-student locks as booking, cancelling, completing and reporting a
   problem, so nothing else changes this session or these students' credits meanwhile.
2. Re-read the session. Update it **only if** it is still `SCHEDULED`, disputed and unresolved
   (`WHERE ... AND dispute_resolved_at IS NULL`). No row changed = already resolved: answer "already
   resolved", change nothing.
3. Insert the audit entry.
4. `CreditsService.settle()` with the outcome's share and keys `resolve:<session>:…`.
5. COMMIT. The database checks the credits, the decision and the audit entry. If anything is
   missing or wrong, **everything** is rolled back.
6. After the commit: notify both participants (and refresh their open screens).

| Danger | Protection |
| --- | --- |
| Two admins at once | Same locks; conditional update; one audit entry per session; write-once columns |
| Repeated request | Conditional update finds nothing; idempotency keys refuse a second payout |
| Partial payout, wrong amounts | `credits_match` at COMMIT |
| Negative balance | `credit_transactions_guard` (unchanged) |
| Changing a decision | `resolution_is_final`, `dispute_is_final`, append-only log and credits |
| A participant acting meanwhile | Same locks; the dispute rules refuse cancelling and completing |
| An untraceable decision | `resolution_audited` at COMMIT |

## Notifications (decision H)

| Event | Recipients | Type |
| --- | --- | --- |
| A dispute is resolved | Both participants | New `SESSION_DISPUTE_RESOLVED`, with the outcome in plain words and the public note |
| A dispute is opened | Every active administrator | Existing `SESSION_DISPUTE` (shown in the admin dashboard, never with the reason in the push text) |

The app needs no update to receive the new type (it shows it as a plain notification); showing the
decision on the session screen comes in a later step.

## Validation (on a temporary database)

`node ../../docs/phase-12/validate.mjs` (from `apps/backend`) creates `skillsphere_phase12_tmp`,
marked with a comment, refuses every other database name, and deletes it at the end. Order: the
committed migrations, free sessions from before the launch, the Phase 11 SQL, data from before
Phase 12 (open disputes, a cancellation, a booking), the Phase 12 SQL, then 22 tests:

existing data unchanged (fingerprint of sessions, credits and reviews); open disputes stay held;
each outcome's exact credits, status, decider and audit entry; a 2.5-credit split (1.25 each);
wrong or partial credits refused; no audit entry or another admin's refused; students and
participants can't decide; sessions without a dispute can't be resolved; incomplete decisions,
empty notes and wrong statuses refused; decisions and log entries can't be changed or deleted;
resolving twice refused without a second payout; two admins at once (20 rounds) give exactly one
decision; a participant acting during the decision gets nowhere; free sessions resolved without
credit rows (no split); Phase 11 rules unchanged (open disputes still block completion, also 24 h
after the end, and cancelling; no early completion or late paid cancellation; booking, cancelling,
no overdraft); reviews; an admin who decided can't be deleted; no credit created or lost.

Result on 2026-12-06: **22 passed, 0 failed**. Prisma's comparison of the patched schema with the
resulting database: **empty** (Prisma ignores the hand-written checks and triggers, as in Phase 11).

## Undoing it

| Situation | Can it be undone? |
| --- | --- |
| Applied, **no decision made yet** | Yes: restore the six replaced rules and the old `credits_match` from the Phase 11 SQL, drop the new triggers, functions, index, table, columns and the two new enums. The added notification value stays (PostgreSQL can't remove enum values), unused and harmless |
| **Decisions made** | No, not without losing history. Resolved sessions break the old rules, and their credit rows and audit entries are append-only on purpose. Restore the backup taken before the launch instead |

So: take a backup right before applying it, and apply it together with (or after) the Phase 11
launch, while the backend is stopped. No existing row is changed by the migration.

## Decisions (approved 2026-12-11, as proposed below)

**A. Outcomes.** Proposed: refund to the learner, half/half, all to the teacher. Technically no other
split is needed: these three need no new credit type and are exact for every cost (costs are
quarters, halves are eighths). Free amounts would need a new rule and make mistakes possible.

**B. Status.** Proposed: refund → `CANCELLED`, half/half and teacher paid → `COMPLETED`. A new
status would break today's app. The conflicts with existing rules are listed above; the proposal
relaxes them for resolved disputes only.

**C. Reviews.** Today's rule allows reviews for every `COMPLETED` session, so a session completed by
a decision (half/half or teacher paid) **would be reviewable**, a refunded one not. If you prefer no
reviews after a dispute, one condition in `reviews_guard` changes.

**D. Free disputed sessions.** Proposed: no credit rows; "teacher paid" means "it took place"
(`COMPLETED`), "refund" means "it didn't" (`CANCELLED`); half/half is refused, because there is
nothing to share.

**E. Notes.** Proposed minimum: one required note, **visible to both participants**, on the session.
An optional private note for administrators would go into the audit entry's `details`, never shown
to students. The dispute reason stays visible only to the student who wrote it and to administrators.

**F. Final decisions.** Proposed: a decision is final. A correction would be a new, separate
record pointing to the original, with compensating credit rows; that needs new credit types
(today a teacher's credits can't be taken back, and the teacher may have spent them), so it isn't
part of this proposal.

**G. Deadline.** Proposed: open until an administrator decides, no automatic deadline (credits
stay held). The admin list sorts the oldest first; a reminder for old disputes could come later.

**H. Admin notifications.** As in the table above: are admins told about new disputes, and by which
channel (in-app only, as proposed)?

Also approved: Phase 11 and 12 are launched together (I), and administrators see students' email
addresses on the dispute detail page only (J). See the decision register for K–O.

## Next steps (Phase 12.4)

1. Fix the SQL to the approved decisions; re-run `validate.mjs`. **Done in 12.4A (2026-12-11):** no rule changed, only comments.
2. Admin dispute endpoints with `@AdminController('disputes')`: list (open/resolved), detail
   (participants, times, the reason, held credits, the session's credit history), resolve.
3. The resolution transaction exactly as above, reusing `lockSession()` and `CreditsService.settle()`.
4. Notifications for both participants (and admins, if approved).
5. Tests: unit tests for every rule; API tests on temporary databases for each outcome, the
   ledger, write-once, duplicates, two admins at once, free sessions, the audit log, notifications,
   students refused, and the existing booking and credit flows unchanged.
6. The launch itself (applying the SQL to a real database) stays a separate, approved step.
