# Lost dispute notifications: the catch-up (Phase 12.4E follow-up, option A)

Approved 2026-12-11. Built 2026-12-11, **awaiting review**.

The catch-up sends dispute notifications that were lost. It uses no new table,
no migration and no new notification type. It is active only after the Phase 12
launch.

## What it does

Dispute notifications are sent right after the database transaction commits.
They can be lost in two ways, and each has its own fix.

| How it is lost | What recovers it |
|---|---|
| **The process stops** between the commit and the notification (a crash) | **At startup**, `DisputeNotificationCatchUp` looks at disputes reported or decided in the **2 hours before the start** of which **nobody** has the notification. It sends them through the same code as the original. If this check fails, for example because the database is down, it is repeated every minute until it succeeds once. |
| **Sending fails** while the process keeps running (e.g. the database is briefly unreachable) | `NotificationEvents` keeps the failed recipient and event in memory. The catch-up tries them again **every minute, up to 30 times**, then gives up with an error in the log. |

**What it covers:**
- "New dispute" to every active, verified administrator (decision H). Disputes
  already decided are not announced again.
- "Problem reviewed" to both participants (decisions E and L).

**The credit amounts** in "Problem reviewed" are read from the decision's own
ledger rows (`resolve:<session>:refund` / `:transfer`). Nothing is paid,
decided or audited again.

**The texts** are exactly the 12.4D texts, produced by the same code:
- never the private note, the reason, an email address, or who decided;
- each student sees only their own credits;
- suspended and unverified administrators are excluded.

**The setting:** `NOTIFICATION_CATCH_UP` is on by default, so it doesn't need to
be in `.env`, and `.env` was not changed. The API tests switch it off
(`vitest.config.e2e.ts`), so it can't add notifications during other files'
checks. Only `test/dispute-catch-up.e2e-spec.ts` turns it on.

## Why "nobody has it" and not "someone is missing it"

A deleted notification is removed from the database, so "missing" can't tell
"never sent" from "deleted by the student". The startup check therefore
re-sends an event only if **every** recipient's copy is missing. A notification
that one student deleted never comes back.

## Duplicates

The database allows only one notification per recipient and event (unique
`(user_id, dedupe_key)`, inserted with `skipDuplicates`). So these are all
harmless, and all are tested:
- repeated checks;
- checks in two processes at the same time;
- a check after the original already succeeded;
- a retry after a partial failure.

A push is queued only by the process whose insert created the row, with one job
per notification, so it is pushed once.

## Delivery channels (what is actually recovered)

| Channel | Recovered? | Evidence |
|---|---|---|
| **In-app notification** (stored) | **Yes** | API test: restart after a crash, two processes at once, repeated checks, failure without a crash; unit tests |
| **Phone push** | **Only if the process doing the catch-up has Redis** (and Firebase). It is then pushed once, even with two processes. With no Redis it is **not** pushed, and not later either, because the notification already exists | API test with a fake push sender: "pushed once to the phone"; "a process without Redis … no push" |
| **Socket.IO live update** | **Only to apps connected to the process at that moment** (`notification:new`, `bookings:changed`, `disputes:changed` for admins). After a crash, apps reconnect and load their lists, so they see the recovered notification then, but get no live event | API test: "a decision lost while running is sent live to the open apps" |

The "no Redis" process in the test has no Redis connection at all (REDIS_URL
empty). A configured Redis that is down behaves the same for in-app
notifications. Its push jobs are not stored and are not recovered.

## Limits

1. **Two-hour window:** disputes reported or decided more than 2 hours before a
   restart are not caught up. The dispute list and the session screens still
   show the correct state.
2. **A crash between the two participants' notifications:** the gap is
   milliseconds. If it happens, the second participant is not caught up at
   restart, because one of them has it.
3. **Deleted by everyone:** if every recipient deleted the notification within
   the 2 hours before a restart, that restart sends it once more.
4. **In-memory retries:** they are lost in a crash (then the startup check
   applies), and they stop after 30 minutes.
5. **Recipients at recovery time:** the administrators told are those active
   when the notification is recovered.
6. **Not index-backed:** the "New dispute" check searches notifications by
   event key across all users. That is fine at today's size.

## Files

**Backend** (`apps/backend/`):

| File | Change |
|---|---|
| `src/modules/notifications/dispute-notification-catch-up.ts` | New: the catch-up |
| `src/modules/notifications/dispute-notification-catch-up.spec.ts` | New: unit tests |
| `src/modules/notifications/notification-events.ts` | `disputeReported()` and the in-memory retries (`retryFailed()`); same texts as 12.4D |
| `src/modules/notifications/notification-events.spec.ts` | Fake updated, retry tests added |
| `src/modules/notifications/notifications.module.ts` | Registers the catch-up |
| `src/config/env.validation.ts` | `NOTIFICATION_CATCH_UP` (default on) |
| `vitest.config.e2e.ts` | Switches the catch-up off for the API tests |
| `test/dispute-catch-up.e2e-spec.ts` | New: API test with real restarts |
