# Phase 12.4A.1: final review of decisions A–O

**Result:** A–M and O can be approved as written. **N needs five corrections** (below) before it is
approved; with them it is safe. Checked against the current code on 2026-12-06.

**Approved on 2026-12-11:** A–M and O as written, N with N1–N5, including the additions in the table
below. Nothing is implemented yet beyond 12.4A (recording the decisions).

## Summary

| | Decision | Verdict | Note |
| --- | --- | --- | --- |
| A | Outcomes | ✅ approve as written | Validated SQL; existing credit types; exact amounts |
| B | Final status | ✅ | Required by the app (unknown statuses crash it) |
| C | Reviews | ✅ | Existing rule; no change |
| D | Free sessions | ✅ | The database already refuses credit rows on free sessions |
| E | Notes | ✅, plus a length limit and "no personal data" guidance for the private note | The private note is in JSON (no database limit): the request DTO must limit it |
| F | Final decisions | ✅ | Enforced by the SQL |
| G | Deadline | ✅ | Index exists in the SQL |
| H | Admin notifications | ✅, with one addition | Admins who sign into the phone app would get a notification that opens a session they can't see; the app should not open sessions from admin notifications (or admins should use the dashboard only) |
| I | Launch order | ✅ | Tests must run with three schemas (today, Phase 11, Phase 11 + 12) |
| J | Student emails | ✅ | Detail page only; never in lists, logs, audit entries or notifications |
| K | Repeated request | ✅ | The database prevents double payouts either way |
| L | Admin identity | ✅ | The student session view must never include `dispute_resolved_by_id` |
| M | Packages | ✅ | Scaffold in a scratch folder (generators add extra packages and files) |
| N | Browser session | ⚠️ approve **with the corrections below** | |
| O | CORS | ✅, plus a deployment condition from N | The dashboard and the API must be on the same site (see N4) |

## N: browser session, checked against the code

### What the backend already does (verified)

- **Refresh tokens:** random, stored only as SHA-256 hashes (`refresh_tokens`), one *family* per login.
  Every refresh rotates the token in one transaction; a rotated token used again **revokes the whole
  family** (`REFRESH_TOKEN_REUSED`). Parallel refreshes: the second one is treated as re-use.
- **Revocation on every request:** `JwtAuthGuard` → `findActiveSessionUser()` checks that the family is
  not revoked or expired and the account is `ACTIVE` and verified, and reads the **role from the
  database**. Logout, "log out everywhere", password reset, suspension and a role change take effect on
  the next request, even with an unexpired access token.
- **Refresh also checks the account:** `rotate()` refuses suspended or unverified accounts.
- **Logout:** `POST /auth/logout` revokes the family of the refresh token in the body (public, so it works
  with an expired access token); `POST /auth/logout-all` revokes every session.
- **Lifetimes are global:** access token `JWT_ACCESS_TTL_SECONDS` (default 900 s) via the JWT module's
  sign options; refresh `REFRESH_TOKEN_TTL_DAYS` (default 30), **set again on every refresh**, so a
  session that keeps refreshing never ends (no absolute limit).
- **Tokens travel in the JSON body**; no cookies are read or set anywhere today.
- **CORS:** `enableCors({ origin: CORS_ORIGINS, credentials: true })`; default `http://localhost:3001`.
- **Rate limits:** login and registration have strict limits; `/auth/refresh` only the general limit.

### Assessment of the ten questions

| # | Question | Finding |
| --- | --- | --- |
| 1 | Refresh tokens and server-side revocation | ✅ Supported (families, rotation, re-use detection, per-request session check) |
| 2 | Cookie scope and path | ⚠️ `Path=/api/v1/auth` would send the cookie to **every** auth route (login, register, forgot-password, …). **Correction N1** |
| 3 | CSRF on refresh and logout | ✅ with `SameSite=Strict` + Origin check + custom header; **login needs the same** (login CSRF). Part of N1 |
| 4 | Origin validation | ✅ Compare the `Origin` header **exactly** with `CORS_ORIGINS`; refuse a missing Origin on the web routes |
| 5 | XSS and memory | ⚠️ Memory keeps the token out of storage, but a script injected into the dashboard can still call the API and the refresh route while the page is open. Student-written text (dispute reasons, names, notes) shown to admins is the main risk. **Correction N5** |
| 6 | `Secure` on local HTTP vs. production | ✅ Chrome, Edge and Firefox accept `Secure` cookies on `http://localhost`; production must be HTTPS. Keep `Secure` always on; develop with one of those browsers |
| 7 | Rotation, re-use, expiry, parallel refresh | ⚠️ Two dashboard **tabs** refreshing at the same time would look like re-use and end the session. **Correction N3**. Sliding expiry has no end. **Correction N2** |
| 8 | Revocation after role change, suspension, logout | ✅ Every request checks session, status and role. The web refresh must also refuse non-admins (N1) |
| 9 | Shorter admin sessions only | ✅ Possible without touching students: sign admin access tokens with their own `expiresIn`, and cap admin refresh expiry (N2) |
| 10 | New endpoints or database changes | New endpoints: yes (web variants). Database: **none needed** (N2 uses existing columns and the `family_id` index) |

### Corrections

**N1. Separate, admin-only web routes and a narrow cookie path.**
- New routes under `/api/v1/auth/web/`: `login`, `refresh`, `logout`. They answer with the access
  token only, and set or clear the refresh cookie. The phone app's routes stay unchanged.
- `web/login` and `web/refresh` **refuse accounts that aren't ADMIN** (and a refresh revokes the
  family if the role was removed), so students never get a cookie session.
- Cookie: `__Secure-skillsphere_admin_refresh`, `HttpOnly; Secure; SameSite=Strict;
  Path=/api/v1/auth/web`, no `Domain` attribute (host-only).
- All three web routes: `Origin` must exactly match an entry in `CORS_ORIGINS`, and the custom header
  `X-SkillSphere-Web: 1` must be present (it forces a CORS preflight, which other sites fail). Also on
  `web/login`, against login CSRF.
- Rate limits: `web/login` like `login`; `web/refresh` with a per-client limit.

**N2. Admin lifetimes, including a fixed end.**
- Access token for admins: 10 minutes (`expiresIn` per call; students keep 15).
- Refresh for admins: expiry = the earlier of *now + 8 hours* and *the session's start + 8 hours*.
  The session start is the first token of the family (`MIN(created_at) WHERE family_id = …`, indexed),
  so **no new column**. After 8 hours the admin signs in again.
- Optional later: an idle limit (e.g. 30 minutes without activity) in the dashboard.
- **Scope (approved 2026-12-11, built in 12.4F-1):** every admin session, including sessions started or
  refreshed through the phone app's `/auth/login` and `/auth/refresh`, so a refresh token can't escape
  the 8 hours through another route. Students unchanged. See [ADMIN_WEB_AUTH.md](ADMIN_WEB_AUTH.md).

**N3. One refresh at a time across tabs.**
- In the dashboard, refresh inside a browser-wide lock (`navigator.locks.request('skillsphere-refresh', …)`)
  and share the new access token between tabs (`BroadcastChannel`). Refresh only when needed (on load,
  about a minute before expiry, or after a `401 ACCESS_TOKEN_EXPIRED`).
- On `REFRESH_TOKEN_REUSED` or `INVALID_REFRESH_TOKEN`: sign out locally and show the login page.
- The server stays strict (no grace period): re-use still ends the session.

**N4. Same site in production.** `SameSite=Strict` cookies are only sent between addresses of the
**same site**: `localhost:3001` → `localhost:3000` works (ports don't matter), as would
`admin.example.org` → `api.example.org`. If the dashboard and the API were on different domains (e.g. two
hosting providers' default domains), the cookie wouldn't be sent. Deployment (Phase 14) must put both
under one domain, or serve the API through the dashboard's address. Never relax to `SameSite=None`.

**N5. XSS hardening in the dashboard.**
- React's default escaping only; no `dangerouslySetInnerHTML`; student text always as plain text.
- A strict Content-Security-Policy with nonces (no inline scripts), `frame-ancestors 'none'`.
- No tokens in `localStorage`, `sessionStorage`, URLs or logs; the access token only in a module variable.
- Few dependencies, locked versions, `npm audit` before releases.

### Required work for N (with 12.4F)

| Where | Work |
| --- | --- |
| Backend (before the dashboard) | `auth/web` controller (3 routes), Origin + header check, cookie set/clear (Express `res.cookie`, built in), a small cookie reader for one cookie (no package needed), admin-only checks, admin lifetimes (N2), rate limits, Swagger notes |
| Dashboard | Token in memory, refresh lock across tabs (N3), `credentials: 'include'` only for `/auth/web/*`, CSP (N5), login and logout pages |
| Settings | `CORS_ORIGINS` already `http://localhost:3001`; production values later (you edit `.env`) |
| Database | None |

### Tests for N

- Web routes: non-admin refused; missing or wrong `Origin` refused; missing custom header refused;
  cookie attributes exact (`HttpOnly`, `Secure`, `SameSite=Strict`, path, no domain).
- Refresh: rotation through the cookie; re-use ends the family; role removed → refused and revoked;
  suspended → refused; 8-hour cap reached → refused; admin access token lasts 10 minutes, students' 15.
- Logout: family revoked, cookie cleared, the old access token refused on the next request.
- The phone app's routes unchanged (existing auth tests stay green).
- Dashboard: refresh lock with two tabs; sign-out on re-use; no token in storage.

## Remaining decisions (A–M, O): technical review

- **Database:** A–F match `dispute_resolution.sql`, validated on a temporary database (22/22). No conflict
  with the Phase 11 rules for non-disputed sessions.
- **Phase 11 behavior:** unchanged for every non-disputed session; the student view must compute the
  payout from the outcome (known problem, fixed in 12.4C).
- **Phone app:** new notification type shown as a plain notification; statuses unchanged; new session fields
  are ignored by today's app. Showing the decision needs a later app update. H: admin notifications must
  not lead admins into session screens in the app.
- **Privacy:** reasons and emails only on the admin detail page; no admin identity for students (L); the
  audit log stores no emails and no secrets; the private note should not contain personal data beyond
  what the decision needs.
- **Authorization:** all admin routes under `@AdminController()`; the database refuses non-admin deciders
  and audit entries.

## Required work after approval

| Step | Work |
| --- | --- |
| 12.4A | Record the approved decisions; turn the `PENDING DECISION` markers into final comments; re-run `validate.mjs` |
| 12.4B | Admin list and detail endpoints; launch flag; per-session credit history; test runner with the Phase 12 schema |
| 12.4C | Resolve transaction; payout shown correctly to students; `videoRooms.check()` after a refund |
| 12.4D | Notifications (participants, admins) and the private note in the audit entry |
| 12.4E | Regression, security, concurrency, three schemas |
| 12.4F-1 | Backend web session routes (N1–N2), with their tests |
| 12.4F-2 | Dashboard (after package approval), with N3–N5 |

## Risks before implementation

- Phase 11 and 12 aren't launched anywhere; all tests run on temporary databases until the launch.
- ~~Video classes are still untested on real phones (Phase 11.5.8, deferred).~~ Updated 2026-12-11:
  Phase 11.5 is closed (18 of 21 phone tests passed; tests 8, 15, 19 and iOS postponed to the
  pre-release check).
- The old seeded admin password in `skillsphere_dev` must be changed before any admin testing there.
- Corrections of decisions (F) aren't possible until a correction process exists.
- Deployment must keep the dashboard and the API on one site (N4).

## Final recommendation

**Approve A–M and O as written. Approve N with corrections N1–N5.** Then 12.4A can record the decisions
and 12.4B–E can start. 12.4F follows after the package approval (M).
