# Testing audit: Phase 11 and Phase 12

Run on 2026-12-10 against the current repository (HEAD `509ba2e`, with all uncommitted Phase 10–12 work).
Every result marked *this run* was executed today; older results are listed separately in section 5.

**Statuses:** PASSED (executed successfully) · FAILED (executed and failed) · PARTIALLY TESTED (some
scenarios passed, others remain) · BLOCKED (can't be tested because of a dependency) · NOT TESTED (no
evidence of execution) · NOT IMPLEMENTED (doesn't exist yet).

## 1. Executive summary

- **This run: 2,900 automated tests passed, 0 failed, 36 skipped; nothing failed or was hidden.**
  Backend type checks, unit and API tests ran with three database schemas (today's, Phase 11, and
  Phase 11 + the proposed Phase 12 SQL); both SQL validation scripts and the Flutter suite, analyzer
  and Android debug build ran too.
- **Phase 11 is well covered by automated tests**, but only on temporary databases: it is **not launched**
  on any real database, and its credit, completion, dispute, review and reminder flows were **never tried
  on a phone**.
- **Video classes (11.5)** are tested with fakes, plus one earlier check against the real LiveKit Cloud;
  **no real video call** has happened (21 phone tests pending).
- **Phase 12:** admin authorization (12.2) and the database design (12.3) are tested; dispute management
  (12.4) and the admin dashboard are **not implemented**.
- **No phone was connected** (`adb devices` empty), so no device test ran.

## 2. Phase 11 by feature

"Automated" = backend unit and API tests, the Phase 11 SQL validation, and Flutter widget tests (all
with fakes for the network; API tests on temporary PostgreSQL databases). "Phone" = a real device.

### A. Credit system

| Feature | Automated (this run) | Phone | Evidence |
| --- | --- | --- | --- |
| 10 credits after university email verification | PASSED | NOT TESTED | API: "gives 10 credits once, when the university email is verified"; SQL: "Starting credits arrive when the email is verified" |
| Exactly-once grant | PASSED | NOT TESTED | SQL: "cannot happen twice", "Verifying twice, again later or at the same time never grants more" |
| Reservation on teacher acceptance | PASSED | NOT TESTED | API: "holds the credits when a request is accepted, not when it is sent" |
| Pro-rated pricing | PASSED | NOT TESTED | API: 15-minute cancellation case (0.25 credits); SQL: cost matches duration; app: "shows the price for the chosen duration" |
| Atomic transactions | PASSED | n/a | SQL: "A charge, refund or payout cannot be forgotten"; "Credits can only change in READ COMMITTED transactions" |
| No negative balance | PASSED | n/a | SQL: "available balance cannot become negative", "Two simultaneous reservations cannot overspend (30 rounds)", "Several rows in one INSERT cannot overspend"; API: "refuses a session the learner cannot pay" |
| Credit history | PASSED | NOT TESTED | API: "shows prices, the balance and the credit history"; app: history screen tests |
| Free sessions from before the launch | PASSED | PASSED (as today's free app, see §5) | API: "keeps requests and sessions from before the launch free"; SQL: launch-boundary tests; app: "sessions from before the launch stay free" |

### B. Booking and cancellation

| Feature | Automated | Phone | Evidence |
| --- | --- | --- | --- |
| Acceptance and reservation | PASSED | PARTIALLY TESTED (accepting tested before launch, without credits) | API + SQL as above |
| Learner > 24 h before | PASSED | NOT TESTED (with credits) | API table: "learner, just over 24 hours before" → full refund |
| Learner within / exactly 24 h | PASSED | NOT TESTED | API table: "exactly 24 hours before" (half each), "1 minute before" |
| Teacher cancellation | PASSED | NOT TESTED (with credits) | API table: "teacher, 1 minute before" → full refund |
| Rescheduling and new price | PASSED | PARTIALLY TESTED (rescheduling before launch) | API: "adjusts the held credits only when a new time is accepted"; SQL: "longer takes more, shorter gives back" |
| Not enough credits for the new time | PASSED | NOT TESTED | API: "keeps the booking when the learner cannot pay for the new time" |
| Duplicates and simultaneous actions | PASSED | n/a | API: "never spends the same credits twice when two teachers accept at once", "cancels and refunds once, also when both cancel at the same moment"; SQL: 300 random bookings without deadlock |

### C. Completion and disputes

| Feature | Automated | Phone | Evidence |
| --- | --- | --- | --- |
| Both confirm | PASSED | NOT TESTED | API: "pays the teacher when both participants confirmed", "settles once when both confirm at the same moment" |
| Automatic completion after 24 h | PASSED | NOT TESTED | API: "completes by itself 24 hours after the planned end, once", "catches up when the backend starts again" |
| Reporting a problem | PASSED | NOT TESTED | API: "holds the credits after either participant reported a problem"; app: "explains it, sends the reason and shows the status" |
| Credits held during a dispute | PASSED | NOT TESTED | API + SQL: "A disputed session cannot settle automatically" |
| No completion while disputed | PASSED | NOT TESTED | API: "either disputes or completes, never both"; SQL: dispute vs. automatic completion (20 rounds) |
| No unauthorized cancellation or settlement | PASSED | n/a | API: "cannot be cancelled after the start", "refuses reports by outsiders…"; SQL: wrong refunds refused |

### D. Reviews

| Feature | Automated | Phone | Evidence |
| --- | --- | --- | --- |
| Only eligible participants | PASSED | NOT TESTED | API: "only accepts reviews of completed and paid sessions", "refuses outsiders, self-reviews and second reviews" |
| One per participant per session | PASSED | NOT TESTED | API + SQL: "cannot review the same session twice" |
| Rating validation | PASSED | NOT TESTED | API: "accepts 1 to 5 whole stars and at most 1000 characters" |
| Hidden-profile anonymity | PASSED | NOT TESTED | API: "respects hidden profiles"; app: "hides a writer who hid their profile" |
| Average rating | PASSED | NOT TESTED | API: "calculates the average and lists the newest reviews first, in pages" |

### E. Notifications

| Feature | Automated | Phone | Evidence |
| --- | --- | --- | --- |
| Correct recipient | PASSED | PARTIALLY TESTED (requests, before launch) | API: "a new request notifies the recipient only"; live events "reach the other student, and nobody else" |
| No duplicates | PASSED | NOT TESTED | API: "reminds both students once…", "retried until the database is back, without duplicates" |
| After cancel, reschedule, completion, dispute | PASSED | NOT TESTED (completion, dispute) | API notifications + credits suites ("notifies the other participant about a problem, without the reason") |
| Live updates | PASSED | PASSED earlier on the emulator (Phase 10) | API socket tests; app: "a new notification appears without refreshing" |
| Redis and background jobs | PASSED (temporary Redis) | NOT TESTED | API: "survive a backend that stops in the middle", "restores reminder jobs that Redis lost" |
| Reminders and retries | PASSED | NOT TESTED | API + unit: reminder timing, 15-minute reminder, retries |
| Push notifications | PARTIALLY TESTED (fake Firebase only) | BLOCKED (no Firebase project configured) | API: "reaches every signed-in phone, repeats only failures, drops dead tokens" with a fake |

### F. Profile pictures

| Feature | Automated | Phone | Evidence |
| --- | --- | --- | --- |
| Gallery selection | PASSED (fake picker) | NOT TESTED | app avatar tests |
| Camera capture | PASSED (fake picker) | NOT TESTED; **retest needed**: since 11.5.5 the app declares the camera permission, so "Take a photo" asks for it | app: "a refused camera explains where to allow it" |
| Validation and resizing | PASSED | n/a | unit: "refuses other formats, damaged and enormous pictures"; API: upload test |
| Upload failure | PASSED | NOT TESTED | app: "a failed upload keeps the picture and can be tried again"; unit: database failure cases |
| Removal | PASSED | NOT TESTED | app + unit + API |
| Visible to other students | PASSED | NOT TESTED | API: "is uploaded, shown everywhere, replaced and removed" |

Overall: **PARTIALLY TESTED** (automated complete; phone test pending).

### G. Scheduled video classes

| Feature | Automated | Real LiveKit | Phone |
| --- | --- | --- | --- |
| Participant authorization | PASSED (unit, API) | — | NOT TESTED |
| Join window (15 min before / after) | PASSED (exact boundaries) | — | NOT TESTED |
| Token generation and permissions | PASSED | PASSED earlier (11.5.3–11.5.4, see §5) | NOT TESTED |
| Token expiry and LiveKit's renewal | PASSED (fake) | PASSED earlier (10-minute renewed tokens observed) | NOT TESTED |
| Cancellation and rescheduling | PASSED (fake LiveKit) | PASSED earlier (revocation, room closure) | NOT TESTED |
| Disputes (present / absent) | PASSED (fake; API with Phase 11 schema) | PASSED earlier (presence list, revocation) | BLOCKED (needs the Phase 11 launch on the demo database) |
| Room closure at end + 15 min | PASSED (fake, exact boundary) | — | NOT TESTED |
| Token revocation | PASSED (fake) | PASSED earlier | NOT TESTED |
| Reconnection (bounded retries) | PASSED (fake engine) | — | NOT TESTED |
| Audio routing (speaker, earpiece, wired, Bluetooth) | PASSED (fake routes, mocked channel) | — | NOT TESTED |
| Camera and microphone lifecycle | PASSED (fake engine) | — | NOT TESTED |
| Background and foreground | PASSED (simulated lifecycle) | — | NOT TESTED |

Overall: **PARTIALLY TESTED**: logic tested with fakes; no real call, no real device, iOS never built.

## 3. Phase 12 by feature

| Feature | Status | Evidence (this run) |
| --- | --- | --- |
| **12.2** Admin-only route protection | PASSED | unit (17) + API (11) tests, all three schemas |
| Student gets 403 `ROLE_NOT_ALLOWED` | PASSED | unit + API |
| Signed out gets 401 | PASSED | unit + API |
| Suspended / deactivated / unverified rejected | PASSED | unit (all three) + API (suspended, deactivated) |
| Role change counts on the next request | PASSED | API: role changed in PostgreSQL between requests, same token |
| Logout and session revocation | PASSED | API: "log out everywhere" invalidates the admin token; unit: ended session |
| Registration can't assign ADMIN | PASSED | unit + API: extra `role`/`status`/`emailVerifiedAt` refused, no account created |
| Every `/api/v1/admin` route protected | PASSED for the mechanism | test-only routes, including one **without** the decorator; **no real admin routes exist yet** |
| **12.3** SQL validation (22 checks) | PASSED | `docs/phase-12/validate.mjs`: 22/22 on `skillsphere_phase12_tmp` |
| Temporary-database safeguards | PASSED | script refuses other names, checks `current_database()`, drops only its marked database |
| Prisma compatibility | PASSED | backend generated, type-checked and fully tested with the patched schema (Phase 11 + 12) |
| Phase 11 and 12 patches apply | PASSED | the third test schema was built from both patches |
| Today's code on a Phase 12 database | PASSED | 375 API + 429 unit tests with the Phase 12 SQL applied (new evidence) |
| **12.4** Dispute list, detail, resolution | NOT IMPLEMENTED | decisions A–O await approval |
| Admin dashboard and browser login | NOT IMPLEMENTED | |

## 4. Automated tests executed in this run

| Suite | Today's schema | Phase 11 | Phase 11 + 12 | Result |
| --- | --- | --- | --- | --- |
| Backend type check | ✅ | ✅ | ✅ | PASSED |
| Backend lint (oxlint) | 2 warnings | 2 warnings | 2 warnings | PASSED (warnings only, see §6) |
| Backend unit (Vitest) | 429 | 429 | 429 | 1,287 PASSED |
| Backend API (Vitest + PostgreSQL + Redis) | 339 + 36 skipped | 375 | 375 | 1,089 PASSED, 36 skipped |
| Phase 11 SQL validation | | | | 36 PASSED |
| Phase 12 SQL validation | | | | 22 PASSED |
| Flutter unit and widget tests | | | | 466 PASSED |
| Flutter analyzer | | | | PASSED (no issues) |
| Android debug build | | | | PASSED |

**Total: 2,900 passed, 0 failed, 36 skipped.**

**Database safety:** API tests used only the temporary databases `skillsphere_e2e_base` and
`skillsphere_e2e`; the SQL scripts used `skillsphere_phase11_tmp` and `skillsphere_phase12_tmp`. Every
suite checks `current_database()` before running; the temporary copy has no `.env` (the runner only reads
the server address and login from it). All temporary databases were deleted afterwards. PostgreSQL's write
counters for `skillsphere_dev`, `skillsphere_test` and `skillsphere_demo` read 0 inserts, updates and
deletes, with no connections, before and after the run. A temporary Redis on port 6390 was stopped
afterwards.

## 5. Previously reported results (not repeated today)

| When | What | Result |
| --- | --- | --- |
| 2026-12-04 | Phone test round 1 on a phone with Android 15, "Device 1" below (before the launch): requests, accepting, rescheduling, chat, cancelling | Reported as passed **by the tester**; not confirmed on the phone: completing a session, being the teacher, reminders |
| 2026-12-05 | Live checks against LiveKit Cloud (throwaway rooms): rooms not created automatically, revocation, closure, 10-minute renewed tokens, presence list after a dispute | Passed (11.5.4) |
| 2026-12-06 | Prisma comparison of the Phase 12 schema with the SQL | Empty (no difference) |
| Phase 5–9 | Flutter integration tests (auth, profiles/skills, discovery, booking) on the emulator | Passed then; **not run since**, and none covers Phase 11 or video |
| Phase 9–10 | Chat and notifications on the emulator with two accounts | Passed then |

## 6. Failed tests

**None in this run.** Lint reported two warnings (not errors) in `test/credits.e2e-spec.ts` (lines 459
and 909, `require-array-sort-compare`: `.sort()` without a compare function). They don't affect results;
not changed in this audit.

## 7. Skipped tests

| Count | Where | Why |
| --- | --- | --- |
| 35 | `test/credits.e2e-spec.ts` (credits, completion, disputes, reviews) | Need the Phase 11 database columns; skipped only with today's schema. **All passed** with the Phase 11 and Phase 11 + 12 schemas |
| 1 | `test/video.e2e-spec.ts` ("after a reported problem") | Same reason; passed with the other two schemas |

## 8. Physical-device tests pending

No phone was connected during this audit. Checklist: [VIDEO_DEVICE_TESTS.md](VIDEO_DEVICE_TESTS.md) (21 tests).

| Area | Device needs | Status |
| --- | --- | --- |
| Video tests 1–14, 16, 20, 21 | Device 1 + a second Android phone | NOT TESTED |
| Video test 8 | + a Bluetooth headset with call support | NOT TESTED |
| Video test 9 | + a wired headset (optional) | NOT TESTED |
| Video tests 18–19 | + a third phone | NOT TESTED |
| Video test 15 (disputes) | two phones, **after the Phase 11 launch on the demo database** | BLOCKED |
| Video test 17 / profile pictures (camera, gallery, refused camera) | Device 1 | NOT TESTED |
| Credit flows on the phone (price, held credits, refunds, completion, reviews) | two phones, after the launch | BLOCKED |
| Reminders and live notifications on the phone | Device 1 (+ Redis running) | NOT TESTED |
| Push notifications | Firebase project | BLOCKED |
| iOS | a Mac and an iPhone | BLOCKED |

## 9. Security tests pending

- **Real devices:** no stranger can join a class (video test 18); the same account on two phones (test 19);
  LiveKit room limit of 2.
- **Admin:** access tests for every **future** admin endpoint (list, detail, resolve), web session routes
  (Origin and header checks, cookie attributes, admin-only, 8-hour limit, re-use detection, logout), dashboard
  XSS protection (Content-Security-Policy), CSRF on the web login.
- **Before admin testing:** change the old seeded admin password in `skillsphere_dev`.
- **Launch:** HTTPS, CORS for the real dashboard address, dashboard and API on the same site.
- **Ongoing:** dependency audits (`npm audit`, Flutter packages) before release.

## 10. Integration tests pending

- Flutter integration tests (`integration_test/`) weren't run: they need the emulator, a running backend and
  a database with test accounts (previously `skillsphere_test`, with approval). **BLOCKED** without your
  approval of a database. None of them covers Phase 11, video or admin features yet.
- End-to-end on the demo setup: a full credit lifecycle (book → hold → complete/cancel → payout → review) on
  two phones, after the launch.
- Video class with a real backend and LiveKit on two phones.
- Phase 11 + 12 launch rehearsal on a restored backup copy.

## 11. Can't be tested yet (not implemented)

Phase 12.4: admin dispute list and detail; resolution (full refund, half/half, full payout to the teacher);
free disputed sessions; atomic settlement; audit log entries; duplicate and simultaneous admin decisions;
notifications to participants and admins; student-visible payout after a decision; closing the video room after
a refund decision; the admin dashboard; the browser session (decision N). The test list for each is in
[phase-12/PHASE_12_4_IMPLEMENTATION_PLAN.md](phase-12/PHASE_12_4_IMPLEMENTATION_PLAN.md) and
[phase-12/PHASE_12_4_FINAL_REVIEW.md](phase-12/PHASE_12_4_FINAL_REVIEW.md).

## 12. Prioritized testing roadmap

1. **Profile pictures on Device 1** (one phone, demo backend, no launch needed): camera, gallery, refused camera.
2. **Video classes on two phones** (tests 1–14, 16, 20, 21), then the headset tests (8, 9) and the third-phone tests (18, 19).
3. **Approve decisions A–O**, then implement and test 12.4A–E on temporary databases with three schemas.
4. **Launch rehearsal** of Phase 11 + 12 on a restored backup copy (never the real databases), with the full test suites.
5. **After an approved launch on the demo database:** credit flows and disputes on two phones (including video test 15).
6. **Admin dashboard (12.4F)** with its security tests.
7. **Before release:** push notifications with a real Firebase project, iOS, Flutter integration tests extended to Phase 11, deployment security.

## 13. Production-readiness blockers

- Phase 11 and 12 are **not launched** on any real database; dispute resolution is **not implemented**, so
  disputed credits would stay held.
- **No real video call** has taken place; Bluetooth, reconnecting and background behavior are unverified on devices.
- No phone test of credits, completion, disputes, reviews or reminders.
- No admin dashboard; the old dev admin password must be changed before that account is used.
- Push notifications have no real Firebase project; iOS has never been built.
- Open Phase 11 audit items: no startup check that code and database match; demo/e2e scripts apply new
  migrations automatically; old sessions all complete automatically (with notifications) at launch; sessions
  complete after backend downtime before anyone can dispute.
- All Phase 10–12 work is **uncommitted** and exists only locally (plus the backups).
- Deployment work (HTTPS, CORS, same-site hosting) hasn't started.
