# Phase 11: learning credits and reviews, database design

**Status: launched on `skillsphere_demo` on 2026-12-12** (migration
`20261211120000_phase11_credits_and_reviews`), not on `skillsphere_dev` or `skillsphere_test`.
The text below was written before the launch. The booking code
(`apps/backend/src/modules/credits`) is ready for it: before the launch every session
is free and works as before, afterwards new requests cost credits. What the backend
does with a session is described in [SESSION_RULES.md](SESSION_RULES.md), reviews in
[REVIEWS.md](REVIEWS.md), and what the app shows in [CREDITS.md](CREDITS.md).

| File | What it is |
| --- | --- |
| `credits_and_reviews.sql` | The proposed SQL |
| `schema.patch` | The matching Prisma models (applied to `schema.prisma` at the launch) |
| `validate.mjs` | Tests the SQL on a temporary database, then deletes that database |

## Approved decisions

1. **Starting credits:** 10 credits, once, when the university email is verified.
   Existing verified students get them when this SQL is applied. Unverified accounts get none.
2. **Rescheduling:** both participants must agree. The cost is recalculated when the
   new time is accepted. If the learner can't afford it, nothing changes. Refunds
   depend on the currently agreed time, not on the first or a proposed one.
3. **Launch boundary:** requests from before the launch stay free, also when they are
   accepted later. Requests from after the launch use credits.

## The launch boundary

**Applying the SQL is the launch.** Each request has a permanent mark, `uses_credits`:

| | `uses_credits` | Session cost when accepted |
| --- | --- | --- |
| Request exists when the SQL is applied (pending or already booked) | `false` | 0, free forever |
| Request is created afterwards | `true` | Credits for the agreed hours |

The database sets the mark itself, so no date has to be compared or guessed. Nobody
can change it, and a new request can't be marked free. A session must cost credits
exactly when its request does.

Apply the SQL **together with the new booking code**, while the backend is stopped.
Today's code accepts every request for free, and the database refuses that for new requests.

## The idea

There is no "balance" number that could become wrong. Every credit movement is
one permanent row in `credit_transactions`. A balance is the sum of a student's rows:

```
available = SUM(available_change)     credits the student can spend
held      = SUM(held_change)          credits reserved for booked sessions
```

1 credit = 1 hour. Sessions are always a multiple of 15 minutes, so costs are
0.25, 0.5 and so on. Amounts have 3 decimals because half of 0.25 is 0.125.

### Transaction types

| Type | When | Available | Held |
| --- | --- | --- | --- |
| `INITIAL_GRANT` | Starting credits, once | +10 | 0 |
| `RESERVATION` | Booked, or rescheduled to a longer time | −x | +x |
| `RELEASE` | Rescheduled to a shorter time | +x | −x |
| `REFUND` | Cancelled, learner gets credits back | +x | −x |
| `SETTLEMENT` | The learner's held credits are paid out | 0 | −x |
| `TRANSFER` | The teacher receives them | +x | 0 |

### Example: a 1-hour session (both students start with 10 credits)

| Event | Learner: available / held | Teacher: available |
| --- | --- | --- |
| Teacher accepts | 9 / 1 | 10 |
| Completed | 9 / 0 | 11 |
| Or: learner cancels more than 24 hours before | 10 / 0 | 10 |
| Or: learner cancels in the last 24 hours | 9.5 / 0 | 10.5 |
| Or: teacher cancels before the start | 10 / 0 | 10 |
| Or: cancel after the start | Refused, stays 9 / 1 | 10 |
| Or: disputed | Stays 9 / 1 until an admin decides | 10 |
| Or: rescheduled to 2 hours | 8 / 2 | 10 |
| Or: rescheduled to 30 minutes | 9.5 / 0.5 | 10 |

If the learner can't pay for a longer time, the reschedule is refused and the old
time stays. Exactly 24 hours before the start counts as "within 24 hours".

## Tables and columns

### `credit_transactions` (new)

| Column | Meaning |
| --- | --- |
| `id` | Primary key |
| `user_id` | Whose credits change |
| `session_id` | The session it belongs to. Empty only for the starting credits |
| `type` | One of the six types above |
| `available_change`, `held_change` | The amounts, + or − |
| `idempotency_key` | Name of the event, for example `book:<session id>`. The same event can't be stored twice |
| `created_at` | When |

### `reviews` (new)

| Column | Meaning |
| --- | --- |
| `id` | Primary key |
| `session_id` | The completed session |
| `reviewer_id`, `reviewee_id` | Who wrote it, and about whom |
| `rating` | 1 to 5 stars |
| `comment` | Optional, at most 1000 characters |
| `created_at` | When |

### `learning_requests` (new column)

| Column | Meaning |
| --- | --- |
| `uses_credits` | `false` = sent before the launch, free. `true` = sent after it |

### `notification_type` (new values)

`SESSION_COMPLETION` and `SESSION_DISPUTE`, for the notifications in
[SESSION_RULES.md](SESSION_RULES.md).

### `learning_sessions` (new columns)

| Column | Meaning |
| --- | --- |
| `credit_cost` | Credits for this session. **0 = free** (its request is from before the launch) |
| `learner_confirmed_at`, `teacher_confirmed_at` | When each participant confirmed completion |
| `disputed_at`, `disputed_by_id`, `dispute_reason` | Who reported a problem, when and why |

`completed_by_id` (existing) may now be empty: the session was completed automatically.
There is no new session status. A disputed session stays `SCHEDULED`, because the
current app can't read unknown statuses.

## Rules in the database

### Foreign keys

| Foreign key | If the target is deleted |
| --- | --- |
| `credit_transactions.user_id` → `users` | Deleted together with the account, but only if it just has its starting credits |
| `credit_transactions.session_id` → `learning_sessions` | Refused |
| `reviews.session_id` → `learning_sessions` | Refused |
| `reviews.reviewer_id`, `reviews.reviewee_id` → `users` | Refused |
| `learning_sessions.disputed_by_id` → `users` | Refused |

### Indexes

| Index | Purpose |
| --- | --- |
| `credit_transactions (user_id, idempotency_key)` unique | No duplicate grant, charge, refund or payout |
| `credit_transactions (user_id, created_at)` | Balance and history of one student |
| `credit_transactions (session_id)` | Credits of one session |
| `reviews (session_id, reviewer_id)` unique | One review per student per session |
| `reviews (reviewee_id, created_at)` | Reviews on a profile |

### Simple checks (one row)

| Constraint | Rule |
| --- | --- |
| `learning_sessions_credit_cost_matches_duration` | The cost is 0 or exactly the hours |
| `learning_sessions_completion_consistent` (replaced) | Completion by a participant or automatically |
| `learning_sessions_completion_allowed` | Both confirmed, or 24 hours after the planned end. A free session may still be completed by one participant, as today |
| `learning_sessions_confirmed_after_end` | Confirming is possible after the planned end |
| `learning_sessions_cancelled_before_start` | A paid session can't be cancelled after the start |
| `learning_sessions_dispute_consistent` | Dispute by a participant, after the start; a disputed session can't be completed or cancelled |
| `credit_transactions_type_consistent` | The amounts fit the type |
| `reviews_rating_range`, `reviews_comment_not_blank` | 1 to 5 stars; no empty comment |

### Triggers (compare several rows)

| Trigger | Rule |
| --- | --- |
| `credit_transactions_guard` | Available credits never go below 0, also with simultaneous requests |
| `credit_transactions_append_only`, `credit_transactions_no_truncate` | The history can't be changed or deleted |
| `learning_sessions_credits_match`, `credit_transactions_match_session` | When saving (COMMIT), a session's credits must match its state exactly. Nothing is missing, doubled or wrong. Free sessions have no credit rows |
| `learning_requests_launch_boundary` | A new request always uses credits, and the mark never changes |
| `learning_sessions_cost_matches_request` | A session costs credits exactly when its request does, also after rescheduling |
| `learning_sessions_dispute_is_final` | A dispute can't be removed, so a disputed session can't settle until Phase 12 |
| `users_grant_initial_credits` | 10 credits when a student's email is verified |
| `reviews_guard` | Only participants of a completed session, about each other; not editable |

## How one action is saved

Everything happens in one database transaction, so either all of it is saved or nothing:

1. Lock both students with the existing `learning_sessions_lock_participants()`.
   It always locks in the same order, which prevents deadlocks. **The API must do
   this before it changes the session row.**
2. Read the session again, then change it.
3. Add the credit rows.
4. COMMIT. The database checks that session and credits match.

Use the default READ COMMITTED isolation; the database refuses credit changes in others.

## Existing data

- Every verified student gets one `INITIAL_GRANT` row. Unverified students get
  theirs when they verify their email.
- Every existing request, also a pending one, gets `uses_credits = false`.
- Every existing session gets `credit_cost = 0` and stays free, also after rescheduling.

## How to launch (later, after a backup and approval)

With the backend stopped:

1. `git apply docs/phase-11/schema.patch`
2. Put `credits_and_reviews.sql` in a new migration folder as `migration.sql`.
3. `npx prisma migrate deploy`, then `npm run prisma:generate` and `npm run build`.

## Notes for the next steps

- If the learner can't afford a new time, the API refuses accepting it. The proposal
  stays open, so it can still be withdrawn or declined.
- Phase 12 (admins resolve disputes) needs a small change to
  `learning_sessions_dispute_consistent`, `learning_sessions_dispute_is_final` and
  `learning_sessions_credits_match`.
- The 24-hour and 50% rules are also in the database. Changing them needs a migration.
- The server needs PostgreSQL 18 or newer (`uuidv7()`).
- Tests that book paid sessions must use a throwaway database, because those
  sessions can't be deleted.
