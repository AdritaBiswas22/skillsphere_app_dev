# Phase 11: cancelling, completing and disputes

How the backend handles a booked session and its credits after the Phase 11 launch.
Before the launch, sessions are free and work as before. The tables are explained in
[DATABASE_DESIGN.md](DATABASE_DESIGN.md), reviews in [REVIEWS.md](REVIEWS.md).

## Cancelling (`PATCH /sessions/:id/cancel`)

| Who cancels, and when | Learner gets back | Teacher gets |
| --- | --- | --- |
| Learner, more than 24 hours before the start | 100% | 0% |
| Learner, exactly 24 hours before the start or later | 50% | 50% |
| Teacher, any time before the start | 100% | 0% |
| Anyone, after the start | Refused (`SESSION_ALREADY_STARTED`) | |

The amount is what is really held for the session, and the time is the agreed start.
A new time that was only proposed changes neither. Halves are exact: 0.25 credits
become 0.125 each.

## Completing (`PATCH /sessions/:id/complete`)

1. After the planned end, each participant can confirm that the session took place.
2. After the first confirmation the session waits (`confirmedByMe`, `confirmedByOther`).
   Confirming again changes nothing.
3. The second confirmation completes the session, and the teacher gets the credits.

## Automatic completion

A session that isn't disputed completes by itself 24 hours after its planned end, also
when one or both participants never confirmed. `completedBy` is then empty.

- The backend looks for such sessions **when it starts and every 10 minutes**
  (`sessions/auto-completion.ts`). One small, indexed query finds them.
- It needs no Redis and remembers nothing. What is due is always read from the database.
- **If the backend is off** when a session becomes due, the session completes as soon
  as the backend runs again. No credits are lost, they are only paid out later.
- Several runs or several backends at once are safe: each session is locked and checked
  again before it is completed.
- If one session fails, the others still complete, and it is tried again next time.

## Disputes (`PATCH /sessions/:id/dispute`)

Either participant can report a problem from the start of the session until it is
completed, with an optional reason.

- The session stays `SCHEDULED` and its credits stay held. It can't be confirmed,
  cancelled or completed automatically.
- Both participants see `dispute`. Only the one who wrote the reason can read it.
- A dispute can't be withdrawn. Administrators resolve disputes in Phase 12.

## Credit transactions

| Event | Rows | Idempotency keys |
| --- | --- | --- |
| Full refund | `REFUND` | `cancel:<session>:refund` |
| Late cancellation | `REFUND`, `SETTLEMENT`, `TRANSFER` | `cancel:<session>:refund`, `:settlement`, `:transfer` |
| Completion, also automatic | `SETTLEMENT`, `TRANSFER` | `complete:<session>:settlement`, `:transfer` |

Four things prevent doubled or wrong payments:

1. Every action first locks both students, always in the same order, and then reads the
   session again. Two actions at the same moment happen one after the other.
2. Only credits that are still held can be paid out.
3. The database stores each idempotency key only once per student.
4. When saving, the database checks that the credits match the state of the session.

## What the app shows

The server sends all amounts, so the app never calculates a refund:

| Field of a session | Meaning |
| --- | --- |
| `ifCancelledNow` | Who would get the credits if you cancelled now |
| `settlement` | Who got the credits of a completed or cancelled session |

- **Cancelling:** the app loads the session again, then shows the price, the refund and the
  teacher's share, and asks to confirm. Afterwards it shows what really happened. After the
  start there is no cancel button; the app points to confirming or reporting a problem.
- **Completing:** both participants see who has confirmed and what happens next. After one
  confirmation the session shows "Waiting for confirmation".
- **Completed sessions** say "Automatically completed", "Completed · confirmed by both of
  you", or, from before the launch, "Marked completed by" and the name.
- **Reporting a problem:** optional reason, at most 500 characters, with an explanation
  first. Afterwards the session shows "Problem reported" to both. Only the student who
  wrote the reason can read it.
- Open screens update by themselves (`bookings:changed`).

Before the launch the server offers none of this, so the app works as before.

## Notifications

| Event | Who is notified |
| --- | --- |
| Cancelled | The other participant, with the credits they got |
| First and second confirmation | The other participant |
| Automatic completion | Both participants |
| Problem reported | The other participant, without the reason |

Each event notifies a student once, also when an action is repeated. The two new types,
`SESSION_COMPLETION` and `SESSION_DISPUTE`, are part of `credits_and_reviews.sql`.

## Tests (Phase 11, 4 December 2026, temporary databases only)

| Tests | Result |
| --- | --- |
| Flutter | 416 of 416 |
| Backend unit tests, with today's schema and with the Phase 11 schema | 344 of 344 each |
| Backend API tests with the Phase 11 schema | 349 of 349 |
| Backend API tests with today's schema | 314 of 314 (the 35 Phase 11 tests are skipped) |
| `credits_and_reviews.sql` (`validate.mjs`) | 36 of 36 |

Phase 11 tests: `apps/backend/test/credits.e2e-spec.ts`, and in `apps/mobile/test/features`
`credits_test.dart` and `session_outcome_test.dart`.

## Limitations

- At the first start after the launch, old sessions that ended more than 24 hours ago
  complete by themselves, and both students get a notification for each. They are free, so
  no credits move.
- Administrators can't resolve disputes yet (Phase 12). Until then the credits stay held.
- The app was tested with automated tests, not on a real phone.
