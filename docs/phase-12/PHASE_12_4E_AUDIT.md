# Phase 12.4E: regression, security, financial integrity and concurrency audit

Date: 2026-12-11. Status: **accepted 2026-12-11**, including the follow-up below. 12.4F-1 (admin web
sign-in) built afterwards: [ADMIN_WEB_AUTH.md](ADMIN_WEB_AUTH.md).

> **Follow-up (approved and built 2026-12-11, awaiting review):**
> - the time-dependent booking test is fixed (problem 1 below);
> - notification option A, the catch-up, is built; see
>   [NOTIFICATION_CATCH_UP.md](NOTIFICATION_CATCH_UP.md).
>
> Results are in section 12.

All database tests ran on **throwaway databases** (`skillsphere_e2e_base`,
`skillsphere_e2e`, `skillsphere_phase12_tmp`) and a **temporary Redis on port
6390**, in temporary copies of the backend. Every copy had one schema applied:
today's, Phase 11, or Phase 11 + 12. The real databases `skillsphere_dev`,
`skillsphere_test` and `skillsphere_demo` were neither connected to nor changed
(evidence in section 9). The Phase 12 SQL was not applied to any real database.

## 1. Summary

| Check | Today's schema | Phase 11 | Phase 11 + 12 |
|---|---|---|---|
| Type check | ✅ exit 0 | ✅ exit 0 | ✅ exit 0 |
| Lint | 6 old warnings | 6 old warnings | 6 old warnings |
| Backend unit tests | 479 passed, 1 skipped | 479 passed, 1 skipped | 479 passed, 1 skipped |
| Backend API tests | 342 passed, 87 skipped | 387 passed, 42 skipped | **428 passed, 1 skipped** |
| Whole-database integrity check (new, after all API tests) | 2 passed, 18 skipped | 11 passed, 9 skipped | **20 passed** |
| Failed | 0 | 0 | 0 |

| Check | Result |
|---|---|
| Phase 12 SQL validation (`validate.mjs`) | 22 passed, 0 failed |
| Flutter tests | 472 passed, 0 failed |
| Flutter analyzer | No issues found |
| Android debug build | Built `app-debug.apk` |

These are the results of the final run (backend: rerun 12:30–12:42; Flutter:
first run, 12:26; no Flutter code changed in between). The first run's two
problems are described in section 2.

**Result:** no product defect found. No application code was changed in 12.4E.

## 2. Problems found in the first run

1. **A time-dependent existing test (`test/bookings.e2e-spec.ts`), not a product
   defect.** On the Phase 11 + 12 copy, three booking tests failed at 12:19–12:20.
   - "creates a pending request…" computes *48 hours from now, rounded to the
     minute* once when it sends the request and again when it checks the answer.
     The clock passed a full minute in between, so the two values differed by one
     minute (06:19 vs 06:20).
   - That test stopped before saving the request id that later tests reuse. So:
     - the "scheduling conflicts" setup got 404;
     - the clash test got 200 instead of 409 (no booking to clash with);
     - "accepting a proposal" got 409 (a leftover proposal).
   - The same tests passed in every earlier run and in the rerun (428 passed).
   - **Fixed in the follow-up (approved):**
     - the first request's start is computed once (`firstStartsAt`), and every
       related time is counted from it (`afterFirst(15)`, `afterFirst(30)`);
     - only the test changed, not the booking logic;
     - three extra runs in a row: 57/57 passed each time.
2. **A false alarm in the new integrity check, corrected.**
   - The new check "no notification contains an email address" matched 220
     notifications on the Phase 11 copy.
   - Cause: `test/credits.e2e-spec.ts` writes its students straight into the
     database with **their email as display name**, and notifications show display
     names.
   - A real student can't do this: the API refuses `@` in names
     (`DISPLAY_NAME_PATTERN`, `NAME_PATTERN`).
   - The check now ignores only a user whose name *is* their email. The rest of
     the rule is unchanged, and it passes on all three schemas.

## 3. Backend regression: where each point is tested

| Point | Tests (Phase 11 + 12 copy unless noted) |
|---|---|
| Admin authentication and authorization | `admin-authorization.e2e-spec.ts` (401, 403 `ROLE_NOT_ALLOWED`, 200, role read from the database per request, suspended/deactivated, logout everywhere, registration can't create an admin); all three schemas |
| Dispute list and detail | `admin-disputes.e2e-spec.ts` › list (oldest first, resolved newest first, participants, paging, invalid queries, no reason/email/note) and detail (reason, emails, balances, credit rows, decision with private note, free session, 404 for unknown) |
| Resolution endpoint, all three outcomes | › resolve (12.4C): access refusals, `it.each` over `LEARNER_REFUNDED` / `SPLIT` / `TEACHER_PAID` with exact ledger rows, balances, status, student view, reviews |
| Refunds, splits, teacher payouts | same `it.each` (exact credit rows per outcome) + integrity check section 4 |
| Free sessions | › "a free session: half/half refused, the other decisions move no credits"; notifications "plain words" |
| Booking, cancellation, rescheduling, completion | `bookings.e2e-spec.ts`, `credits.e2e-spec.ts` (Phase 11 pricing, 24-hour rules, reschedule repricing, insufficient balance, completion, disputes held), all three schemas where they apply |
| Reviews and session status | `credits.e2e-spec.ts` (eligibility, one per participant, ratings); resolve `it.each` (decision C: review after COMPLETED 201, after CANCELLED 409); integrity "reviews exist only for completed sessions"; validator |
| Admin and student notifications | `admin-disputes.e2e-spec.ts` › notifications and live updates (12.4D), `notifications.e2e-spec.ts`, `notification-events.spec.ts` |
| Socket.IO live updates | 12.4D tests with real Socket.IO clients (`notification:new`, `bookings:changed`, `disputes:changed`); `chat.e2e-spec.ts` |
| Video-room closure after a refund | `video.e2e-spec.ts` › after a dispute decision (refund closes the room; a completed decision gives no new tokens and closes at the usual time) |

## 4. Financial integrity

**Enforced by the database itself** (Phase 11/12 SQL, checked by `validate.mjs`
22/22):
- an overdraft trigger: no negative available balance, under the same
  per-student locks as booking;
- an append-only ledger (no UPDATE, DELETE or TRUNCATE);
- unique `(user_id, idempotency_key)`;
- at COMMIT, a session's credits must match its state exactly;
- a decision can be written only once, and only with exactly one audit entry;
- the audit log is append-only.

**Tested through the API:**
- duplicate request → 409 and nothing paid twice (decision K);
- two administrators at the same moment → exactly one decision is saved;
- a failure injected mid-transaction → decision, payout, audit entry and
  session all unchanged;
- the database refuses editing a saved decision or its audit entry;
- the student-visible amounts equal the ledger rows (`settlement` in the
  outcome test).

**New in 12.4E: `test/ledger-integrity.e2e-spec.ts`.** This is a whole-database
check, read-only. Every query runs in a `READ ONLY` transaction, and a test
proves that writing is refused. It runs after all other API tests, over
everything they created.

| Check | Result |
|---|---|
| No student with a negative available or held balance | ✅ |
| Credits only move: every session's rows add up to zero | ✅ |
| A session holds exactly its cost while scheduled, nothing afterwards | ✅ |
| Every session paid out at most once; teacher receives what the learner paid | ✅ |
| No transaction recorded twice | ✅ |
| Free sessions have no credit rows | ✅ |
| Reviews only for completed sessions | ✅ |
| An undecided dispute keeps its session scheduled | ✅ |
| No notification contains a dispute reason | ✅ |
| Every decision has exactly one audit entry; no audit entry without a decision | ✅ |
| The audit entry names the deciding admin, the outcome and the public note | ✅ |
| Outcome → status (decision B) | ✅ |
| Ledger pays exactly the approved share, equal to the audit entry's amounts | ✅ |
| No decision payout for an undecided session | ✅ |
| Decision notifications only to the two participants, at most once each | ✅ |
| Admin dispute notifications only to admins outside the session, at most once | ✅ |
| No notification contains a private note or the deciding admin's name | ✅ |
| Audit entries contain no email address | ✅ |
| No notification contains an email address | ✅ |

## 5. Security and privacy

| Point | Where tested | Result |
|---|---|---|
| Unauthenticated requests | admin-authorization, admin-disputes (list, detail, resolve) | 401 ✅ |
| Students on admin endpoints | same | 403 `ROLE_NOT_ALLOWED` ✅ |
| Suspended / deactivated admins | same (resolve included) | refused ✅ |
| Role removed while signed in (same token) | admin-authorization; admin-disputes access + resolve | refused on the next request ✅ |
| A participant who is admin deciding their own session | resolve access | 403 `OWN_SESSION` ✅ |
| Private note confidentiality | resolve + 12.4D tests (student API, notifications, socket events, server log); integrity check | never outside the admin detail ✅ |
| Dispute reason confidentiality | list test; 12.4D (admin notification, log); integrity check | only on the admin detail ✅ |
| Admin identity hidden from students | outcome test, 12.4D, integrity check | "SkillSphere team" only ✅ |
| No emails or sensitive data in notifications or logs | 12.4D log capture; integrity checks | ✅ |
| Invalid outcomes, malformed fields | › "refuses invalid requests and changes nothing" (unknown outcome, note empty / too long / control characters, private note too long, extra fields, bad UUID) | 400, nothing changed ✅ |

## 6. Decision H Flutter regression

`apps/mobile/test/features/notifications/notifications_test.dart`, in the
472-test run. All of these tests are **simulated** (fake server, fake push); none
ran on a phone.

| Point | Test | Result |
|---|---|---|
| Admin's "New dispute" tap opens nothing | admin account › tapping "New dispute" opens nothing… | ✅ |
| Stays visible, becomes read | same test (tile still listed, unread 0) | ✅ |
| Student dispute notification opens the session | "tapping SESSION_DISPUTE opens it and marks it as read" | ✅ |
| Admin's other notifications keep their navigation | admin account › other notifications still open their screen | ✅ |
| Push routing | push › admin's dispute tap goes Home; student's dispute tap opens the session; the existing push tests | ✅ |
| Nothing else changed | "only an admin's SESSION_DISPUTE opens nothing" (every type compared); all other notification tests unchanged | ✅ |

## 7. Notification reliability investigation (no change made)

**How it works today:**
- Event notifications (bookings, cancellations, disputes, decisions) are created
  by `NotificationEvents` **after** the database transaction commits.
- They go through `NotificationsService.notify()`. That stores the notification
  in PostgreSQL, sends the Socket.IO event, and queues a phone push in BullMQ
  (Redis).
- `notify()` never throws. A failure is logged, and there is **no retry** for
  event notifications.

**Retries that do exist:**
- **Push jobs:** 5 attempts with exponential backoff (5 s, 10 s, 20 s…). The job
  id per notification prevents a second push.
- **Reminders:** 10 attempts. A safety net re-adds missing reminder jobs from the
  database.
- **Event notifications:** nothing equivalent.

**What a crash between commit and notification loses:**
- The decision itself is safe: it's committed.
- Lost: the in-app notification, the live event and the push.
- Students still see the result the next time they open the session (status and
  `dispute.decision`). Admins still see the dispute in the list, which comes from
  the database.
- The gap is the few milliseconds between COMMIT and INSERT.

**If Redis or the workers are unavailable:**
- In-app notifications and Socket.IO events still work, because they don't need
  Redis.
- Pushes that can't be queued are lost. Only a warning is logged, with no
  catch-up.
- Reminders are re-added by the safety net once Redis is back.
- Without `REDIS_URL` there are no pushes or reminders at all.

**Duplicates:**
- The unique `(user_id, dedupe_key)` with `skipDuplicates`, and push job ids, make
  repeated processing safe (tested in 12.4D and by the integrity check).
- One exception: a notification the student has **deleted** would be created
  again by a later re-send.

**Options:**

| Option | Schema change | Effort | Covers |
|---|---|---|---|
| **A. Catch-up check** (recommended): at startup and every minute, find disputes reported or decided in the last ~15 minutes whose notifications are missing, and send them through the same event methods (dedupe keys make it safe) | **No** | Small | Dispute events after a crash or database hiccup. The short window keeps deleted notifications from coming back |
| B. Transactional outbox: an outbox row written inside the same transaction, delivered by a worker | **Yes** (new table, migration) | Larger | Every event type, fully reliable |
| C. Accept and document | No | None | Nothing new; the screens stay correct |

**Recommendation:** A for the dispute events before launch, or C if the small
gap is acceptable. Choose B only if guaranteed delivery is later needed for all
notifications.

**Decision:** option A was approved and built (2026-12-11); see
[NOTIFICATION_CATCH_UP.md](NOTIFICATION_CATCH_UP.md). Other notification types
still have the gap described above.

## 8. Skipped tests and warnings

**Skipped tests** (each belongs to a schema stage the copy doesn't have):
- **Unit, 1 per schema:** the `NotificationEvents` case for the opposite launch
  state.
- **API, today's schema, 87:**
  - `credits.e2e-spec.ts` is skipped whole (Phase 11 only);
  - the after-launch dispute and video-dispute tests;
  - 18 Phase 11/12 integrity checks.
- **API, Phase 11, 42:** the Phase 12-only tests (dispute endpoints after launch,
  decision notifications, video decision tests, 9 integrity checks) and the
  today-only variants.
- **API, Phase 11 + 12, 1:** "before the Phase 12 launch: no dispute endpoints".

**Warnings:**
- **Lint:** 6 `require-array-sort-compare` in `test/credits.e2e-spec.ts`. They are
  old; that file was not changed.
- **Unit test logs:** "db password=secret" and "relation messages does not exist"
  are intentional simulated errors in `src/modules/chat/chat.gateway.spec.ts`. They
  appeared the same way in every earlier run.
- **Android build:** Flutter's note asking plugin authors to migrate to built-in
  Kotlin. It comes from third-party plugins and isn't a build error.

## 9. Database safety evidence

| | Before | After |
|---|---|---|
| `skillsphere_demo` inserted / updated / deleted, connections | 0 / 0 / 0, 0 | 0 / 0 / 0, 0 |
| `skillsphere_dev` | 0 / 0 / 0, 0 | 0 / 0 / 0, 0 |
| `skillsphere_test` | 0 / 0 / 0, 0 | 0 / 0 / 0, 0 |
| Databases afterwards | | only `skillsphere_demo`, `skillsphere_dev`, `skillsphere_test` |

- **How the counters were read:** from `pg_stat_database`, connected only to the
  `postgres` maintenance database, in both runs.
- **Test databases:** each API test file and the integrity check confirm they
  are on the test database (`TEST_DATABASE_NAME`, `current_database()`).
- **Cleanup:** the temporary Redis was stopped after each run, and every
  temporary database was dropped.
- **Mid-run look:** one extra read-only query (`BEGIN READ ONLY`) went to the
  throwaway `skillsphere_e2e` while investigating problem 2. It checked
  `current_database()` first.

## 10. Known limitations and outstanding risks

1. **Notifications after commit:**
   - dispute notifications are now caught up (option A; its limits are in
     NOTIFICATION_CATCH_UP.md);
   - the other notification types still lose a notification in a crash.
2. **Booking test timing:** fixed (see problem 1).
3. **Pushes while Redis is down:** they are lost (in-app notifications are not).
4. **Not done on real systems:**
   - none of this ran on a phone, against a real admin account, or against the
     demo database;
   - the Phase 12 SQL is still unapplied to the real databases (planned for the
     launch);
   - the admin dashboard (12.4F) doesn't exist yet.
5. **Admins in their own sessions:** an admin who is also a student in a disputed
   session would not be taken to that session by the phone app's "Problem
   reported" notification (Decision H fix). No such accounts exist today.
6. **Phase 11.5 items still postponed:** physical tests 8, 15, 19 and iOS
   (see `docs/VIDEO_DEVICE_TESTS.md`).

## 11. Files changed in 12.4E

- **New:** `apps/backend/test/ledger-integrity.e2e-spec.ts`, the read-only
  whole-database check.
- **New:** this report.
- **Updated:** `docs/DEVELOPMENT_PROGRESS.md`.

No application code, schema, migration, package, `.env` or LiveKit setting was
changed. Nothing was committed or pushed.

## 12. Follow-up results (2026-12-11, booking test fix and catch-up)

Same method as above: temporary copies, throwaway databases, temporary Redis on
port 6390.

| Check | Today's schema | Phase 11 | Phase 11 + 12 |
|---|---|---|---|
| Type check | ✅ | ✅ | ✅ |
| Backend unit tests | 484 passed, 11 skipped | 484 passed, 11 skipped | **492 passed, 3 skipped** |
| Backend API tests | 343 passed, 99 skipped | 388 passed, 54 skipped | **440 passed, 2 skipped** |
| Catch-up + booking files again (verbose) | 58 passed, 12 skipped | 58 passed, 12 skipped | **69 passed, 1 skipped** |
| Booking file, 3 extra runs | | | 57/57, 57/57, 57/57 |
| Whole-database integrity check | 2 passed, 18 skipped | 11 passed, 9 skipped | **20 passed** |
| Failed | 0 | 0 | 0 |

**Other results:**
- **SQL validation:** 22 passed, 0 failed.
- **Lint** (run directly on the project): only the 6 old warnings in
  `test/credits.e2e-spec.ts`.
- **Flutter:** not run again. No phone-app file changed since section 1, where it
  was 472 passed, analyzer clean, build OK.

**Skipped tests:**
- **Unit:** the Phase 12-only catch-up and retry cases, on the schemas without
  Phase 12.
- **API:** the 12 catch-up API tests are Phase 12-only, and the before-launch
  placeholders are skipped after the launch.

**Database safety:**
- The trial run just before recorded the counters of `skillsphere_dev`,
  `skillsphere_test` and `skillsphere_demo` as 0 / 0 / 0 before and after.
- After the full run they were still 0 / 0 / 0, with no connections. The counters
  only go up, so nothing was written to them during the run.
- The full run's own "before" file was not written: the script wrote it before
  creating its folder.
- Afterwards only the three real databases exist, and the temporary Redis is
  stopped.

