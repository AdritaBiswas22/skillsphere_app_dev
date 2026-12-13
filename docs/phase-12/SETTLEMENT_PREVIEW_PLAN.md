# Backend stage plan: `settlementPreview` on the admin dispute detail

Date: 2026-12-11. Status: **backend stage implemented and accepted 2026-12-11**; **dashboard part
(Stage C2.1) implemented and accepted 2026-12-11**; real browser-to-backend test (Stage C2.2) accepted.
Section 8: the backend and the exact response; section 9: the dashboard. No migration, no
`.env` change, no business-rule change.

## 1. Why

Decision F (`PHASE_12_4_DECISIONS.md`): "the dashboard must show the exact credits before
confirming." Today the backend works out each student's amount only inside the resolution
transaction (`CreditsService.settle()`), so the dashboard can show only the server's held total
before a decision (the Stage C2 wording fix, 2026-12-11). This stage adds the exact amounts for each
allowed outcome to the detail response, computed by the server with the same code that settles.

## 2. What the backend does today (checked in the source)

| Piece | Where | What it does |
| --- | --- | --- |
| Outcome shares | `admin/disputes/resolution-launch.ts`: `TEACHER_SHARE` | `LEARNER_REFUNDED` 0, `SPLIT` 0.5, `TEACHER_PAID` 1 (decision A) |
| Held amount | `CreditsService.heldFor()` | `SUM(held_change)` of the session's ledger rows (SQL, `float8`) |
| Split | `CreditsService.settle()` | `earned = held × share`, `refund = held − earned`; writes `REFUND` (learner), `SETTLEMENT` (learner) + `TRANSFER` (teacher); returns `{ toLearner, toTeacher }` |
| Free-session rule | `DisputesService.resolve()` | `SPLIT` with `creditCost === 0` → 400 `OUTCOME_NOT_ALLOWED` (decision D) |
| Detail `heldNow` | `disputes.mapper.ts`: `toDisputeDetail()` | sum of `heldChange` over the session's rows already loaded for the ledger table |
| Database check at COMMIT | `learning_sessions_credits_match` (Phase 12 SQL) | an open (`SCHEDULED`) session holds exactly `credit_cost`; a decided one pays the teacher exactly `credit_cost × share` and holds nothing |

**Can the held amount change while a dispute is open?** No, by the current rules:
- a dispute can only be filed after the start (`disputed_at >= starts_at`, database constraint);
- once started, propose/accept a new time and cancel are refused (`assertChangeable`,
  `SESSION_ALREADY_STARTED`), confirming completion and reporting again are refused
  (`if (session.disputedAt) throw this.disputed()`), and automatic completion skips disputed sessions;
- the only change is the resolution itself. A second, concurrent resolution gets 409
  `DISPUTE_ALREADY_RESOLVED` (row-level `UPDATE … WHERE dispute_resolved_at IS NULL`).

So the preview read on the detail page stays valid until the dispute is decided.

## 3. Proposed change

### 3.1 One calculation, used twice

New pure function in the credits module, e.g. `src/modules/credits/settlement-split.ts`:

```ts
/** How held credits are paid out for a teacher share. Exact: amounts are multiples of 1/8. */
export function splitHeld(held: number, teacherShare: 0 | 0.5 | 1): { toLearner: number; toTeacher: number } {
  const toTeacher = held * teacherShare;
  return { toLearner: held - toTeacher, toTeacher };
}
```

- `CreditsService.settle()` replaces its two inline lines (`earned`, `refund`) with
  `splitHeld(held, teacherShare)`; behaviour is identical (same arithmetic, same order).
- The preview calls the same `splitHeld()` with the same `TEACHER_SHARE`.
- The free-session rule moves into one predicate, e.g. `outcomeAllowed(outcome, creditCost)`, used by
  `DisputesService.resolve()` (still throwing `OUTCOME_NOT_ALLOWED`) and by the preview (`null` for a
  disallowed outcome). No rule changes; only where it is written.

### 3.2 The held amount the preview uses

The preview uses the **same value the settlement would use**: the sum of `held_change` over the
session's ledger rows. Two equivalent options; the stage picks (a):

- (a) the mapper's existing sum over the rows it already loaded (no new query). Equal to
  `heldFor()` because both sum the same rows (`session_id = :id`); amounts are multiples of 1/8, so
  the `float8` values and their sums are exact in both places;
- (b) call a shared `heldForSession(db, id)` extracted from `heldFor()` (one more read query).

A unit test pins (a) = `heldFor()` for every row set the tests create (section 5).

### 3.3 Response contract (detail only; list, resolve request unchanged)

```ts
// DisputeDetailDto, new field
settlementPreview: DisputeSettlementPreviewDto | null; // null once the dispute is decided

class DisputeSettlementPreviewDto {
  /** The held amount the preview was computed from (equals heldNow). */
  held: number;
  LEARNER_REFUNDED: DisputeSettlementAmountsDto;
  /** null where the outcome is not allowed: a free session (decision D). */
  SPLIT: DisputeSettlementAmountsDto | null;
  TEACHER_PAID: DisputeSettlementAmountsDto;
}

class DisputeSettlementAmountsDto {
  toLearner: number; // back to the learner's available credits
  toTeacher: number; // to the teacher's available credits
}
```

| Session | `LEARNER_REFUNDED` | `SPLIT` | `TEACHER_PAID` |
| --- | --- | --- | --- |
| Paid, 1 credit held | 1 / 0 | 0.5 / 0.5 | 0 / 1 |
| Paid, 0.25 held | 0.25 / 0 | 0.125 / 0.125 | 0 / 0.25 |
| Free (`creditCost` 0, nothing held) | 0 / 0 | `null` | 0 / 0 |
| Decided (`state` RESOLVED) | whole preview `null`; the decision's real rows are in `credits` | | |

- Additive field: the existing dashboard ignores unknown fields only if its parser allows it. The
  current parser (`parseDisputeDetail`) reads known fields and ignores extras, so the backend can ship
  first. Swagger documents the new classes.
- The resolve request body is **unchanged** (no amounts are ever sent by the browser).

### 3.4 Optional extra guard (needs its own decision; not recommended now)

Because the held amount can't change while a dispute is open (section 2), a "previewed amount" field
in the resolve request isn't needed. If a later feature makes held credits changeable during a
dispute, add an optional `expectedHeld` to `ResolveDisputeDto` and refuse with 409 when it differs.
That is an API contract change and would need approval then. Instead, this stage adds a regression
test that every session-changing endpoint still refuses an open disputed session (section 5).

### 3.5 Read-only by construction

- Computed in `toDisputeDetail()` (a pure mapper) from rows the GET already reads; no new endpoint,
  no transaction, no lock, no write, no audit entry, no notification.
- `GET /admin/disputes/:id` keeps its guards: admin role checked against the database on every
  request (`RolesGuard`); students get 403.
- The existing API test "changes nothing: sessions, credits, audit log and notifications" (md5
  fingerprint before/after) is extended to read the detail with the preview.

## 4. Dashboard display (after the backend stage; separate frontend change)

- **Parser:** `parseDisputeDetail` accepts `settlementPreview` as optional: absent or `null` → `null`;
  present → each outcome object must have two finite numbers ≥ 0, `SPLIT` may be `null`. A malformed
  preview makes the whole response invalid (as today for any malformed field). No arithmetic.
- **Form:** under each outcome, "Learner gets back X · Teacher gets Y" from `settlementPreview[outcome]`;
  `SPLIT` is still hidden when the server says `null` (and the existing `creditCost === 0` rule keeps
  hiding it if an old server sends no preview).
- **Confirmation dialog:** a "Credits" item listing exactly the two numbers from the server for the
  chosen outcome, with the students' names: "To Lina L. (learner): 1 credit back · To Tanvir H.
  (teacher): 0 credits". Formatting only (`credits()`), no calculation.
- **Fallback:** if the preview is missing (older server), the dialog keeps today's wording (server's
  held total, "exact amounts after saving").
- **After saving:** unchanged; the rows the server wrote are shown as the record.
- Frontend tests: the dialog shows exactly the server's numbers for each outcome (including 0.125);
  no amount appears when the preview is missing; a malformed preview shows the error state; the guard
  test from 2026-12-11 is adapted so amounts may appear **only** from `settlementPreview`.

## 5. Tests

**Unit (backend)**
- `splitHeld()`: every held amount from 0 to 10 in steps of 0.25, every share → `toLearner + toTeacher
  === held`, both ≥ 0, exact equality with `held * share` / `held - held * share` (no rounding).
- `CreditsService.settle()` still writes the same rows (existing tests unchanged and passing).
- `outcomeAllowed()`: `SPLIT` with `creditCost` 0 → false; everything else true.
- Mapper: open paid, open free, resolved → expected preview, `null` for resolved; `preview.held ===
  heldNow`.

**API (Phase 11 + 12 schema copy, throwaway databases only)**
- For each outcome on a fresh paid dispute: read the preview, resolve, then compare
  `preview[outcome]` with the rows written (`REFUND.available_change` = `toLearner`,
  `TRANSFER.available_change` = `toTeacher`) and with the audit entry's `toLearner` / `toTeacher`.
- A free dispute: preview `{0,0} / null / {0,0}`; `SPLIT` still 400 `OUTCOME_NOT_ALLOWED`.
- A decided dispute: preview `null`.
- Read-only: the fingerprint test (sessions, credits, audit log, notifications) unchanged after reading
  every detail.
- Authorization: student 403, signed out 401, suspended admin 401 (unchanged paths, re-run).
- Invariant: on an open disputed session, propose/accept/decline/withdraw reschedule, cancel and
  complete are all refused, and automatic completion skips it (so the preview can't go stale).

**Regression**
- Full backend unit and API suites on the three schema stages (today, Phase 11, Phase 11 + 12) as in
  12.4E; `ledger-integrity` after the API suite.
- Dashboard: Vitest, TypeScript, Oxlint, Prettier, production build, `npm audit`; the C2 integration
  run (checks I, K, L) repeated with the dialog showing the server's amounts.

## 6. Files the stage would touch (expected)

| File | Change |
| --- | --- |
| `apps/backend/src/modules/credits/settlement-split.ts` (new) + spec | `splitHeld()` |
| `apps/backend/src/modules/credits/credits.service.ts` | `settle()` uses `splitHeld()` |
| `apps/backend/src/modules/admin/disputes/resolution-launch.ts` | `outcomeAllowed()` next to `TEACHER_SHARE` |
| `apps/backend/src/modules/admin/disputes/disputes.service.ts` | `resolve()` uses `outcomeAllowed()` |
| `apps/backend/src/modules/admin/disputes/disputes.mapper.ts` + spec | builds `settlementPreview` |
| `apps/backend/src/modules/admin/disputes/dto/disputes.dto.ts` | two new DTO classes, one new field |
| `apps/backend/test/admin-disputes.e2e-spec.ts` | preview = settlement, free, decided, read-only |
| `apps/admin/src/lib/disputes/types.ts`, `resolve-form.tsx` + tests | parser and display (frontend step) |

No migration, no Prisma schema change, no new endpoint, no change to the resolve request, the
settlement, the ledger or any notification.

## 7. Approvals this stage needs

1. Implement the backend part (sections 3, 5, 6) with tests on throwaway databases.
2. Then the dashboard part (section 4).
3. Not proposed now: the optional `expectedHeld` guard (section 3.4).

## 8. Implemented (backend stage, 2026-12-11)

### 8.1 One calculation, one held amount

| Piece | File | What it does |
| --- | --- | --- |
| `splitHeld(held, teacherShare)` | `src/modules/credits/settlement-split.ts` (new) | `toTeacher = held × share`, `toLearner = held − toTeacher`. The **only** place a split is computed. |
| `CreditsService.payout(tx, sessionId, share)` | `src/modules/credits/credits.service.ts` | Reads the held amount (`heldFor()`: `SUM(held_change)`) and returns `{ held, ...splitHeld(held, share) }`. Reads only. |
| `CreditsService.settle()` | same file | Now calls `payout()` and writes exactly the amounts it returns (same rows, keys and order as before). |
| `outcomeAllowed(outcome, creditCost)` | `src/modules/admin/disputes/resolution-launch.ts` | `SPLIT` with `creditCost` 0 → false. Used by `resolve()` (400 `OUTCOME_NOT_ALLOWED`, unchanged) and by the preview. |
| `DisputesService.detail()` | `src/modules/admin/disputes/disputes.service.ts` | For an open dispute, calls `payout()` for the three shares **inside the detail's read-only snapshot** (`REPEATABLE READ, READ ONLY`); none for a decided one. |
| `toSettlementPreview()` | `src/modules/admin/disputes/disputes.mapper.ts` | Copies the two amounts of each payout as they are (no arithmetic). |
| Student session view | `src/modules/sessions/session.mapper.ts` | Its `settlement` / `ifCancelledNow` amounts now also call `splitHeld()` (same results as before). |

**Change from the plan (section 3.2):** the preview takes the held amount from `payout()`, i.e. the
same `heldFor()` query `settle()` uses, instead of the mapper's sum (option a). This adds three small
read queries to the detail request and removes the need to prove two sums equal: preview and
settlement now share both the held amount **and** the split. The mapper still checks the payouts'
`held` against `heldNow` (the sum of the rows shown) and against `creditCost`.

**Why exact (no rounding):** a duration is a multiple of 15 minutes (15–240) at 1 credit per hour, and
the database checks `credit_cost × 3600 = duration in seconds`, so every cost and held amount is a
multiple of 1/4 credit and every half a multiple of 1/8. Those values are exact in a JavaScript number
and in `DECIMAL(10,3)`; the unit tests check every quarter from 0 to 10 for all three shares.

**Why the preview can't go stale before the decision:** see section 2. A test now also checks it
through the API: on an open dispute, propose/accept/decline/withdraw a new time, cancel, complete and
report again are all refused (4xx) for both students, automatic completion skips it, and the session,
its credit rows, the audit log, the notifications and the preview are unchanged afterwards.

**When the held credits don't match** (held ≠ `creditCost`, ≠ `heldNow`, or different between the
three reads): `settlementPreview` is `null` rather than showing amounts the database would refuse to
settle (`learning_sessions_credits_match`). The dashboard then keeps today's wording (held total only).
Under the current rules this can't happen for an open dispute; it is a defensive case.

### 8.2 Exact response for the dashboard

`GET /api/v1/admin/disputes/:sessionId` (admins only, unchanged guards) has one new field. The list,
the resolve request and every student endpoint are unchanged.

```ts
settlementPreview: {
  held: number;                                        // = heldNow; the amount the split starts from
  LEARNER_REFUNDED: { toLearner: number; toTeacher: number };
  SPLIT: { toLearner: number; toTeacher: number } | null; // null: free session (decision D)
  TEACHER_PAID: { toLearner: number; toTeacher: number };
} | null;
```

- Keys are exactly the outcome values of `POST …/resolve` (`DISPUTE_OUTCOMES`).
- `toLearner`: credits back to the learner's available balance (the `REFUND` row).
  `toTeacher`: credits to the teacher's available balance (the `TRANSFER` row).
- `null` for the whole field when the dispute is decided (`state` `RESOLVED`; the real rows are in
  `credits` and `resolution`), when the session is not `SCHEDULED`, or when the held credits don't
  match (8.1).
- Free session (`creditCost` 0): `held` 0, `LEARNER_REFUNDED` and `TEACHER_PAID` both
  `{ toLearner: 0, toTeacher: 0 }`, `SPLIT` `null`.
- Numbers are plain JSON numbers, multiples of 0.125 (e.g. 3 credits held → `SPLIT`
  `{ 1.5, 1.5 }`; 0.25 held → `SPLIT` `{ 0.125, 0.125 }`).
- The dashboard must show these numbers as they are and never compute an amount itself
  (section 4). Swagger: `DisputeSettlementPreviewDto`, `DisputeSettlementAmountsDto`.

### 8.3 Tests added

- `src/modules/credits/settlement-split.spec.ts` (new): every quarter 0–10 × three shares exact;
  the approved table, 3 → 1.5/1.5, 0.25 → 0.125/0.125, 0.75, 0.
- `src/modules/credits/credits.service.spec.ts` (new): `payout()` reads one query and writes nothing;
  `settle()` writes exactly what `payout()` returned (held 0, 0.25, 0.75, 1, 3, 4 × three shares),
  keys unchanged, nothing left held; before the launch nothing at all.
- `disputes.mapper.spec.ts`: preview for open paid, 3 / 0.25 / 0.75 / 4 held, free, decided, not
  scheduled, no payouts, mismatching held amounts (0, 0.5, 2, rows ≠ payouts, payouts ≠ each other),
  only the two amounts copied.
- `disputes.service.spec.ts`: `detail()` reads the three payouts inside the read-only snapshot with
  shares 0, 0.5, 1 and never calls `settle()`; none for a decided dispute; free session; the resolve
  body refuses `toLearner` and `expectedHeld`.
- `test/admin-disputes.e2e-spec.ts` (throwaway databases, Phase 11 + 12 schema): preview for open,
  free and decided disputes; preview absent from the students' session and list views; reading
  details twice changes nothing (md5 fingerprint); for each outcome, preview before = ledger rows =
  audit entry = students' view after; 180, 15 and 45-minute sessions (3, 0.25, 0.75 credits) for each
  outcome; simultaneous decisions pay exactly the saved decision's preview once; the "nothing else can
  change it" check above.

### 8.4 Results (2026-12-11)

Established three-schema runner: temporary backend copies, throwaway databases
`skillsphere_e2e_base` / `skillsphere_e2e`, temporary Redis on port 6390.

| Check | Today's schema | Phase 11 | Phase 11 + 12 |
| --- | --- | --- | --- |
| Type check | OK | OK | OK |
| Oxlint (type-aware) | exit 0; 6 old warnings in `test/credits.e2e-spec.ts` (not changed here) | same | same |
| Unit tests | 546 passed, 18 skipped | 552 passed, 12 skipped | 560 passed, 4 skipped |
| API tests | 391 passed, 106 skipped | 436 passed, 61 skipped | **495 passed, 2 skipped, 0 failed** |
| Sign-in API files (verbose) | 100/100 | 100/100 | 100/100 |
| Ledger integrity (after all API tests) | 2 passed | 11 passed | 20/20 passed |

Phase 12 SQL validator: 22 passed, 0 failed. Prettier and Oxlint on the changed files: clean.
Skipped tests are the ones that need a later schema stage (they run in the later columns).

**A first run had one failing file, caused by my test runner, not the code:** it was copied from the
12.4E runner, which sends only `notifications.e2e-spec.ts` to the temporary Redis.
`dispute-catch-up.e2e-spec.ts` therefore tried port 6379 (nothing listening), and its setup timed out
(13 tests skipped, nothing changed anywhere). The rerun used the later runner, which sends both files
to port 6390; that is the table above.

**Safety evidence:** the real databases' insert/update/delete counters were 0 before and after both
runs, with no connections; only `skillsphere_demo`, `skillsphere_dev` and `skillsphere_test` exist
afterwards (throwaway databases dropped). The `.env` and `.env.example` hashes and the backend file
count (239) were identical before and after. No migration, no Prisma schema change, no package
change; the dashboard (`apps/admin`) was not touched.

## 9. Dashboard part (implemented 2026-12-11)

| File | Change |
| --- | --- |
| `apps/admin/src/lib/disputes/types.ts` | `DisputeSettlementPreview` / `DisputeSettlementAmounts` types; `settlementPreview` parsed exactly as sent (amounts finite and ≥ 0; `SPLIT` may be `null`); missing field (older server) → `null`; checks by comparison only: no preview once decided, `held` = `heldNow` = `creditCost`, `SPLIT` is `null` exactly for a free session. Anything else → "unexpected response". |
| `apps/admin/src/components/disputes/resolve-form.tsx` | Held total, "Learner gets back X · Teacher receives Y" under each outcome, a panel for the chosen outcome, and the same three amounts in the confirmation dialog, all read from `settlementPreview[outcome]`. Outcomes offered = those with amounts. No preview → message, Reload, "Review decision…" disabled, and `confirm()` refuses. |
| `apps/admin/src/test/fake-disputes.ts` | The fake server sends a preview for an open dispute holding its cost and pays out exactly that preview. |
| Tests | `disputes.test.tsx` and `disputes-lib.test.ts`: see `ADMIN_DASHBOARD.md` (Stage C2 test results). |

Differences from section 4: the fallback for a missing preview does **not** keep the older "held total
only" wording with a working Confirm button. As approved, no decision can be confirmed until the
dispute is reloaded with exact amounts. The resolve request body is unchanged, and the page still
shows only the server's answer after saving. Nothing in the backend changed in this part.
