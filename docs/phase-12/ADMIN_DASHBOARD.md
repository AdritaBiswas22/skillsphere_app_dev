# Phase 12.4F-2: admin dashboard (Next.js)

Date: 2026-12-11. Status: **Stage C2 accepted** (dispute list, detail and resolution), including its
**real-backend integration** (20/20 checks on a throwaway database;
[C2_INTEGRATION_PLAN.md](C2_INTEGRATION_PLAN.md), section 5). Decision F's exact credits before
confirming: **accepted** (2026-12-11): the backend `settlementPreview` stage and the dashboard part
(Stage C2.1); the form and the confirmation show the server's `settlementPreview` amounts exactly as
sent, and nothing can be confirmed without them ([SETTLEMENT_PREVIEW_PLAN.md](SETTLEMENT_PREVIEW_PLAN.md),
sections 8 and 9). The real browser-to-backend test of the preview, **Stage C2.2, accepted**
([C2_2_INTEGRATION_PLAN.md](C2_2_INTEGRATION_PLAN.md), section 7).
The dialog's CSP issue is **fixed** without changing the CSP. Stage C1 and
Stage B accepted 2026-12-11.
Code: `apps/admin`. Backend sign-in routes: [ADMIN_WEB_AUTH.md](ADMIN_WEB_AUTH.md) (unchanged).

## Architecture

```text
 Browser (admin.<domain>, dev: localhost:3001)              API (api.<domain>, dev: localhost:3000)
 ┌────────────────────────────────────────┐   POST /auth/web/login|refresh|logout
 │ Next.js pages (no data in the HTML)    │   credentials: include, X-SkillSphere-Web: 1
 │ auth-client: access token in memory ───┼──► cookie __Secure-skillsphere_admin_refresh
 │                                        │      (HttpOnly, Path=/api/v1/auth/web)
 │ apiFetch: Authorization: Bearer … ─────┼──► every other API route, never with cookies
 └────────────────────────────────────────┘
```

- **The browser calls the API directly** (CORS, already allowed for `CORS_ORIGINS`). There is no
  Next.js server proxy for the API: the refresh cookie belongs to the API's host and is limited to
  `/api/v1/auth/web`, which is exactly what decision N wants. A proxy would put the refresh token on the
  dashboard server.
- **The Next.js server holds no session and no data.** It only serves the page shell and sets the
  security headers (`src/proxy.ts`, `next.config.ts`). Everything an administrator sees comes from the
  API, fetched in the browser with the in-memory access token.
- **Rule (kept in C2):** dispute data is loaded in client components through `apiFetch`, never in
  server components or route handlers. The dispute pages' server parts read only the tab name and
  the session id from the address. A server component's output is sent inside the HTML to anyone who
  opens the page, signed in or not.

## Sign-in flow

| Step | What happens |
| --- | --- |
| Sign in | `POST /auth/web/login` with email and password. The API sets the cookie; the body's access token and `user` stay in memory |
| Page load or reload | Memory is empty, so `POST /auth/web/refresh` (the browser sends the cookie), then `GET /auth/me` with the new token for the name and email (refresh returns no user) |
| During use | Refresh about 1 minute before the 10-minute token expires; after `401 ACCESS_TOKEN_EXPIRED`, refresh once and repeat the call |
| 8-hour end (`sessionExpiresAt`) | The tab signs out by itself; the API refuses further refreshes anyway |
| Sign out | `POST /auth/web/logout` (ends the session on the server, clears the cookie), then every tab signs out |

All three `/auth/web` requests send `credentials: "include"`, `X-SkillSphere-Web: 1` and
`cache: "no-store"`. The browser sets `Origin` itself; the dashboard never sets it. All other API calls
send `Authorization: Bearer …`, `credentials: "omit"` and `cache: "no-store"`, and only to the API's own
origin (`apiFetch` refuses other hosts and `//` paths).

## Where the tokens live

| Token | Where | Never in |
| --- | --- | --- |
| Refresh token | Only the API's `HttpOnly` cookie. Page scripts can't read it, and no response body contains it | Anywhere the dashboard's code can reach |
| Access token | A variable inside the auth client (`src/lib/auth/auth-client.ts`); lost on reload, then renewed from the cookie | `localStorage`, `sessionStorage`, cookies, IndexedDB, URLs, logs, error messages |

Tabs share a new access token and sign-outs over a `BroadcastChannel` (approved in N3). It only
reaches tabs of the same dashboard origin, and nothing is stored.

## One refresh at a time

The API treats a refresh cookie used twice as theft and ends the session at once (strict, no grace
period). So the dashboard must never send two refreshes with the same cookie:

1. **Within a tab:** all callers share one pending refresh (single-flight).
2. **Across tabs:** the refresh runs inside `navigator.locks.request("skillsphere-admin-refresh")`.
3. **After waiting for the lock:** if another tab already replaced the token (shared over the
   `BroadcastChannel`), no request is sent. If the message comes late, the tab refreshes with the new
   cookie, which is valid, so there is no re-use either.

Sign-out takes the same lock, so it never overlaps a refresh.

## How failures are treated

| Answer | Meaning | Dashboard |
| --- | --- | --- |
| Refresh `401` (`INVALID_REFRESH_TOKEN`, `REFRESH_TOKEN_REUSED`), `403 ROLE_NOT_ALLOWED` | Session over | Memory cleared, all tabs signed out, sign-in page |
| API `401 SESSION_REVOKED` | Session ended on the server | Same, without a refresh attempt |
| API `403 ROLE_NOT_ALLOWED` | No longer an administrator | Server sign-out, then the same |
| Network error, `5xx`, `429` | Temporary | **Not** signed out: "Can’t check your session" with *Try again* (on load), or a retry 30 s later (background refresh) |
| `403 ORIGIN_NOT_ALLOWED` / `WEB_HEADER_REQUIRED` | Configuration (`CORS_ORIGINS`) | A message to contact the SkillSphere team |

Sign-in errors: a wrong password, an unknown email, a student, and a suspended, deactivated or
unverified account all show **one** message: "The email or password is incorrect, or this account
can’t use the admin dashboard." The API's own message is never shown.

## Protected pages

- `src/app/(dashboard)/layout.tsx` wraps every dashboard page in `AuthGate`: "Checking your session…"
  until the auth client knows; then the page, the sign-in page, or the retry card.
- The gate is about the screen. **The API protects the data** (role and session checked on every
  request); the page shell contains no data.
- Redirect after sign-in: only the exact paths `/` and `/disputes`, and `/disputes/<session id>`
  where the id is a UUID, are accepted (`src/lib/auth/redirect.ts`), so `?next=https://…` or `//…`
  can't redirect elsewhere.

## Browser security (N4, N5)

| Header | Value |
| --- | --- |
| `Content-Security-Policy` (per request, `src/proxy.ts`) | `default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'nonce-…'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' <API origin>; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'none'; worker-src 'self'; manifest-src 'self'` |
| `Cache-Control` | `no-store` on every page |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Cross-Origin-Opener-Policy` / `-Resource-Policy` | `same-origin` |
| `Permissions-Policy` | camera, microphone, geolocation, payment, USB off |
| `X-Powered-By` | removed |

- A fresh 128-bit nonce per request; every page is rendered per request (`await connection()` in the
  root layout) so Next.js can put the nonce on its scripts.
- Development only: `'unsafe-eval'` (React's debugging) and inline styles (the dev server). Production
  has neither.
- React escapes all text; `dangerouslySetInnerHTML` is forbidden by the lint rule `react/no-danger`
  (error).
- No Google Fonts or other third-party resources: system fonts.

## Configuration and deployment

| Setting | Where | Value |
| --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Dashboard, **when building** (Next.js inlines it) | Default `http://localhost:3000/api/v1`; production e.g. `https://api.<domain>/api/v1` |
| `CORS_ORIGINS` | Backend `.env` | Must contain the dashboard's exact origin. Development: `http://localhost:3001` (the backend's default) |

Production requirements (Phase 14):

1. **HTTPS** for both, and the dashboard and the API on the **same site** (e.g. `admin.<domain>` and
   `api.<domain>`). Otherwise the `SameSite=Strict` cookie isn't sent. Never weaken it to `None`.
2. `CORS_ORIGINS=https://admin.<domain>` exactly (no trailing slash).
3. `Strict-Transport-Security` on the HTTPS front server.
4. Express `trust proxy` behind a proxy (rate limits per real IP; see ADMIN_WEB_AUTH.md).
5. Build the dashboard with the production `NEXT_PUBLIC_API_BASE_URL`; the CSP's `connect-src` uses it.

## Browser support and limits

- **Use Chrome or Edge for local development.** The cookie has the `Secure` flag; Chrome and Edge
  accept it on `http://localhost`, **Safari doesn't** (sign-in works, but every reload signs you out).
  Production uses HTTPS, where Safari is fine.
- **Web Locks** (`navigator.locks`) are in all current browsers (Safari since 15.4). Without them, tabs
  aren't coordinated: two tabs refreshing at the same moment would end the session (re-use), and the
  administrator signs in again. Nothing leaks.
- **A refresh whose answer is lost** (connection drops mid-request) leaves the old cookie; the next
  refresh counts as re-use and ends the session. Deliberate (strict re-use protection).
- **A server error during refresh** (`5xx`) clears the cookie on the API side, so after the problem
  the administrator signs in again.
- **Sign-out without a connection:** this tab is signed out, but the server session may still be
  active. The sign-in page says so and offers *Try signing out again*.
- **The computer's clock** decides when the tab shows the 8-hour end; a wrong clock shows it early or
  late. The API enforces the real end.
- **No idle timeout** yet (optional in N2).
- **Sign-in with a real admin account not tested against the real backend yet** (needs an admin with
  a new, private password: see "Real-backend check" below). Tested: the account-free parts against a
  throwaway backend, unit tests against a fake of the documented API, and the production build in
  headless Edge.

## Files (Stage C1)

| File | What |
| --- | --- |
| `src/lib/config.ts` | API address (`NEXT_PUBLIC_API_BASE_URL`), checked |
| `src/lib/auth/auth-client.ts` | The sign-in state: memory-only token, refresh coordination, `apiFetch`, sign-out |
| `src/lib/auth/browser-auth.ts` | Real `fetch`, `navigator.locks`, `BroadcastChannel`; `useAuthState()` hook |
| `src/lib/auth/messages.ts` | All texts the administrator reads |
| `src/lib/auth/redirect.ts` | Allowed redirect paths, login reasons |
| `src/lib/security/csp.ts`, `src/proxy.ts` | CSP and nonce per request |
| `next.config.ts` | Other security headers |
| `src/app/login/page.tsx`, `src/components/auth/login-form.tsx` | Sign-in page |
| `src/components/auth/auth-gate.tsx` | Protection of the dashboard pages |
| `src/app/(dashboard)/layout.tsx`, `src/components/dashboard/dashboard-shell.tsx` | Sidebar, header, phone menu, sign-out |
| `src/app/(dashboard)/page.tsx`, `src/components/dashboard/overview-content.tsx` | Overview (no figures) |
| `src/app/(dashboard)/disputes/page.tsx` | Dispute list page (Stage C2) |
| `src/app/layout.tsx` | Per-request rendering for the nonce |
| `src/test/fake-backend.ts` | Test fake of the documented API, cookie jar, locks, channel |
| Tests | `auth-client.test.ts`, `redirect.test.ts`, `config.test.ts`, `csp.test.ts`, `login-form.test.tsx`, `dashboard.test.tsx` |


## Stage C2: dispute screens

### Real-backend check (Part 1), without any account

A copy of today's backend ran on `127.0.0.1:3100` against a throwaway database
`skillsphere_c2_smoke` (migrations only, **no seed, no accounts**; the name was checked with
`current_database()`). The production dashboard ran on `localhost:3001`, in headless Edge with a
temporary profile:

| Check | Result |
| --- | --- |
| `/disputes` without a session | Sent to `/login?next=%2Fdisputes` |
| Refresh request from the browser | `Origin: http://localhost:3001`, `X-SkillSphere-Web: 1`, no cookie, no token; CORS preflight 204; answer 401 with `Access-Control-Allow-Origin` = the dashboard, credentials allowed, `no-store`, no `Set-Cookie` |
| Sign-in with an email that can't exist | 401 `INVALID_CREDENTIALS`; the one generic message shown; stayed on `/login` |
| Browser storage | `localStorage` and `sessionStorage` empty, `document.cookie` empty; 0 CSP violations, 0 JS errors |
| `curl` | wrong Origin → 403 `ORIGIN_NOT_ALLOWED`; no web header → 403 `WEB_HEADER_REQUIRED`; logout without a cookie → 204; `/auth/me` without a token → 401 `AUTH_REQUIRED`; `/admin/disputes` → plain 404 (not launched) |

Afterwards the throwaway database was dropped, both processes stopped, and the activity counters
of `skillsphere_dev`, `skillsphere_test` and `skillsphere_demo` were identical before and after.

**Not tested against the real backend:** a successful sign-in, reload/restore, navigation and
sign-out with a real admin, and the dispute endpoints. The first needs an admin account with
a new, private password (the dev admin's old seed password must be rotated first, which needs
approval); the second also needs the Phase 12 schema, which exists only after the launch or in a
throwaway copy with test data (needs approval).

### What the screens do

| Screen | Endpoint | Shows |
| --- | --- | --- |
| Disputes (`/disputes`) | `GET /admin/disputes?state=open\|resolved&page=&pageSize=20` | Open and Resolved tabs; per dispute: skill, time, price or "Free session", teacher and learner with university, who reported and when, state; for resolved ones the outcome, when and by whom. In the server's order (open: oldest report first; resolved: newest decision first). Pages with Previous/Next; Refresh; loading, empty, error and retry states. Never the reason, emails or notes |
| Dispute (`/disputes/<id>`) | `GET /admin/disputes/:sessionId` | Session (time in the session's time zone, price, held now, booked, confirmations), report with the reason (marked "administrators only"), both students with university, email (this page only) and balances, the session's credit history, and the decision once there is one |
| Decision form (open disputes) | `POST /admin/disputes/:sessionId/resolve` | The three outcomes with what each does; for a free session only "took place" / "didn't take place" (decision D); the note to both students (required) and the internal note (optional), visibly separated; a confirmation dialog; then the server's result |

- **Every response is checked** against the contract (`src/lib/disputes/types.ts`) before it's
  shown; a changed or broken answer shows an error, not wrong data.
- **Errors never show the server's own message.** Each answer is turned into a kind
  (`src/lib/disputes/api.ts`) and a fixed text (`src/components/disputes/messages.ts`). A 404
  without a code means the dispute endpoints aren't switched on: "isn't switched on for this server
  yet; available when Phase 12 is launched".
- **Only a valid session id (UUID) is ever put in a request path.**
- **One request per tab, page or refresh;** an answer that arrives after the administrator moved on
  is ignored.

### Resolution rules in the dashboard

- **The frontend works out no credit amount and changes no ledger.** It sends only
  `{ outcome, note, privateNote }`; the server moves the credits in its own transaction and returns
  the dispute as it is afterwards, which the page then shows: outcome, new session status, the
  `REFUND` / `SETTLEMENT` / `TRANSFER` rows it wrote, held now, balances.
- **Exact credits before confirming (decision F, 2026-12-11):** the amounts come only from the
  server's `settlementPreview` ([SETTLEMENT_PREVIEW_PLAN.md](SETTLEMENT_PREVIEW_PLAN.md), section 9):
  - the form says "Credits held for this session now: N credits", shows under each outcome "Learner
    gets back X · Teacher receives Y", and for the chosen outcome a panel (`aria-live`) with the held
    total, "Back to the learner, [name]: X" and "To the teacher, [name]: Y";
  - the confirmation dialog shows the outcome, its rule in words, the same three amounts, the public
    note and whether there is an internal note, and keeps the "This is final" warning;
  - outcomes offered are exactly those the server gives amounts for (`SPLIT: null` → no half and
    half; a free session keeps "No credits move: the session was free.");
  - **no preview** (`null`, or no field from an older server): "Exact credit amounts aren't
    available", a Reload button, and "Review decision…" disabled; `confirm()` also refuses without the
    chosen outcome's amounts;
  - a **malformed preview** (negative or non-numeric amount, missing outcome, held total other than
    `heldNow` or the cost, half and half missing for a paid session or present for a free one, or a
    preview on a decided dispute) makes the whole response invalid: "Couldn't load this dispute";
  - the dashboard adds, subtracts, multiplies or divides no amount; a source check in
    `disputes-lib.test.ts` keeps it that way.
  (Before this, from the first C2 fix: the dialog named no per-student amount, only the server's held
  total; the first C2 version had inferred an amount from the held balance.)
- **Notes are checked the way the server checks them:** the same clean-up (`MultiLineOrNull`),
  characters counted as code points (an emoji is one), note 1–1000, internal note up to 2000, no
  control characters except line breaks. The server checks again anyway.
- **No optimistic update:** "Decision saved" and the decision appear only after the server's 200.
  While saving, both dialog buttons are disabled, and a ref blocks a second request even for two
  clicks in the same moment.
- **409 `DISPUTE_ALREADY_RESOLVED` (decision K):** the page explains that another administrator (or an
  earlier attempt whose answer was lost) decided first and this request changed nothing, then reloads
  and shows the recorded decision.
- **No answer (network error or 5xx):** "it isn't known whether the decision was saved; reload to
  check". What was typed is kept; a second attempt is safe (the server answers 409 if it was saved).
- **Other refusals** (`RESOLUTION_REFUSED`, `OUTCOME_NOT_ALLOWED`, `OWN_SESSION`, validation) keep
  the dispute open on screen with a plain explanation.
- **Who decided** is shown to administrators, with "Students see 'SkillSphere team'" (decision L).
  The internal note is shown only here, in an amber "administrators only" box, apart from the note to
  both students.
- **After a decision** the detail shows the server's answer at once; the list has no cache, so it
  loads fresh the next time it's opened.

### Files (Stage C2)

| File | What |
| --- | --- |
| `src/lib/disputes/types.ts` | Contract types and response checks |
| `src/lib/disputes/api.ts` | The three calls through `apiFetch`, error kinds |
| `src/lib/disputes/format.ts` | Outcome wording, credits, dates, note checks |
| `src/components/disputes/dispute-list.tsx` | List with tabs and pages |
| `src/components/disputes/dispute-detail.tsx` | Detail and decision view |
| `src/components/disputes/resolve-form.tsx` | Decision form and confirmation |
| `src/components/disputes/messages.ts` | Error texts |
| `src/app/(dashboard)/disputes/page.tsx`, `src/app/(dashboard)/disputes/[sessionId]/page.tsx` | Pages (read only the tab and the id) |
| Changed | `src/lib/auth/redirect.ts` (dispute pages allowed after sign-in), `dashboard-shell.tsx` (Disputes stays marked on a dispute's page), `src/test/fake-backend.ts` (extra routes, delayed answers); 2026-12-11: `resolve-form.tsx` (dialog wording), new `src/components/security/style-nonce.tsx` + test (dialog style nonce), `src/app/layout.tsx` (mounts it); settlement preview (2026-12-11): `src/lib/disputes/types.ts` (types and checks), `resolve-form.tsx` (amounts, no-preview state), `src/test/fake-disputes.ts` (the fake server sends a preview and pays exactly it) |
| Tests | `src/test/fake-disputes.ts` (fake dispute API following the backend contract), `disputes.test.tsx`, `disputes-lib.test.ts`, updated `dashboard.test.tsx` and `redirect.test.ts` |

### Stage C2 test results (2026-12-11)

| Check | Result |
| --- | --- |
| Vitest | **184 passed**, 0 failed, 0 skipped (9 files); after the 2026-12-11 fixes **196 passed** (10 files) |
| Mutation checks | Removing any of these makes a test fail: the double-submit ref, ignoring late answers, the session-id check, the "not launched" mapping, hiding half-and-half for free sessions, sending the cleaned note, the 409 explanation and reload, the strict return path after sign-in, the state/decision consistency check |
| TypeScript, Oxlint, Prettier | passed; 0 warnings, 0 errors; all formatted |
| `next build` | passed (`/disputes` and `/disputes/[sessionId]` rendered per request) |
| `npm audit` | 0 vulnerabilities |
| Headless Edge against a fake API (fake data only, no backend, no database) | List, open, free and resolved detail at 390×844 (phone), 820×1180 (tablet) and 1440×900 (desktop): no sideways scrolling of the page (the credit table scrolls inside its card on a phone); outcome chosen with the keyboard (Space); focus moves into the confirmation dialog and Escape closes it; a decision saved and the server's rows shown; storage and cookie empty; 0 JS errors, 0 console messages. CSP: **2 violations whenever the confirmation dialog opens** (the dialog's scroll-lock `<style>`, blocked by the CSP; reproduced 5/5 on 2026-12-11). The earlier "0 in three runs" result didn't open the dialog and is withdrawn. Details: [C2_INTEGRATION_PLAN.md](C2_INTEGRATION_PLAN.md), section 4 |
| Fixes (2026-12-11) | Dialog wording: guard tests for every outcome, an odd held total and nothing held (7 fail with the old sentence). CSP: `src/components/security/style-nonce.tsx` copies the page's script nonce for the dialog's scroll-lock style; CSP unchanged; 8 tests (3 fail with the copy disabled). Headless Edge, 5 cold cycles × 6 dialog openings: style carries the nonce, page locked (wheel scroll 0 px vs 600 px without a dialog), **0 CSP violations**, 0 JS errors |
| Settlement preview (2026-12-11) | Vitest **229 passed** (10 files; 33 new or rewritten). Breakages caught: computing the learner's amount from the held total (screen test and source check), allowing a decision without a preview (3 tests), dropping the preview checks in the parser (5 tests). TypeScript, Oxlint (0 warnings), Prettier, `next build`, `npm audit` (0) clean. Headless Edge against a fake API (fake data only): phone, tablet, desktop without sideways scrolling; 3 credits → 1.5 / 1.5, 0.25 → 0.125 / 0.125, free → no half and half and 0 / 0; no preview → message and "Review decision…" disabled; arrow keys change the chosen outcome's amounts; dialog shows the matching amounts, focus inside, Escape closes; saved decision shows the server's rows; storage and cookie empty; **0 CSP violations**, 0 JS errors, 0 console messages. Build restored to the default API address afterwards (no fake address left) |
| Settlement preview, real backend (Stage C2.2, 2026-12-11) | Throwaway database `skillsphere_c22_integration` (dropped afterwards): 15/17 checks passed as run; P4 and P14 failed because of test-script faults and passed when re-checked. Server preview = page = dialog = ledger rows for refund, split and teacher-paid, 0.125 amounts and the free session; browser-simulated missing, inconsistent and failed-request cases handled safely. [C2_2_INTEGRATION_PLAN.md](C2_2_INTEGRATION_PLAN.md), section 7. |
| Real backend (2026-12-11) | Backend copy with the Phase 11 + 12 schema on the throwaway database `skillsphere_c2_integration`, test-only admins and synthetic disputes: **20/20 checks passed** (sign-in, refused sign-ins, reload, navigation and second tab, list, resolved list, detail = database, resolve validation, each outcome, students' view, another admin first, double click, role removed, suspended, sign-out, CSP/storage/logs). Database dropped; real databases' counters, backend files and `.env` unchanged. [C2_INTEGRATION_PLAN.md](C2_INTEGRATION_PLAN.md), section 5 |

No real dispute was created or resolved, and no real student account was used.

## Stage C1 test results (2026-12-11)

| Check | Result |
| --- | --- |
| Vitest | **98 passed**, 0 failed, 0 skipped (7 files) |
| Mutation checks | Removing single-flight, the cross-tab lock, the freshness check or the double-submit guard each makes a test fail |
| TypeScript | passed |
| Oxlint (type-aware) | 0 warnings, 0 errors (37 files) |
| Prettier | all files formatted |
| `next build` | passed; all pages rendered per request |
| `npm audit` | 0 vulnerabilities |
| Production server, `curl` | CSP with a new nonce per request on `/`, `/login`, `/disputes`; all headers above; `no-store`; no `X-Powered-By`; 12/12 scripts carry the nonce; no inline styles, no external URLs; no user data in the HTML |
| Headless Edge (temporary profile) | Scripts run under the CSP; 0 CSP violations, 0 JS errors; with no API running, `/` and `/disputes` show "Can’t check your session" (not signed out); the refresh request sends a CORS preflight; `localStorage`, `sessionStorage`, `document.cookie` empty; `?next=https://evil.test` ignored |

Tests use a fake API; no database, no backend and no real account were used.
