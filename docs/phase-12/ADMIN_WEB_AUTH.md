# Phase 12.4F-1: admin web sign-in and admin session lifetimes

Date: 2026-12-11. Status: **built; accepted 2026-12-11.** Follows decision N with corrections N1–N2
([PHASE_12_4_FINAL_REVIEW.md](PHASE_12_4_FINAL_REVIEW.md)). N3–N5 belong to the dashboard (12.4F-2,
not started). No package, database, migration or `.env` change.

## What it is for

The admin dashboard runs in a browser. A browser can't keep tokens as safely as the phone app's secure
storage, so the dashboard gets its own sign-in:

- **Access token** (10 minutes): returned in the response body. The dashboard keeps it in memory only
  and sends it as `Authorization: Bearer …`, like the phone app.
- **Refresh token**: never in a body. It lives in an `HttpOnly` cookie that page scripts can't read and
  that the browser sends only to the three sign-in routes below.

The phone app's routes (`/auth/login`, `/auth/refresh`, `/auth/logout`) are unchanged for students.

## Routes

All under `/api/v1/auth/web/`, all `@Public()` (the password or the cookie is the credential), all
answered with `Cache-Control: no-store`, refusals and rate-limit answers included.

| Route | Does | Success |
| --- | --- | --- |
| `POST login` | Body `{ email, password }`. Same checks and messages as `/auth/login`; then **only `ADMIN` accounts** get a session. Anyone else: `403 ROLE_NOT_ALLOWED`, **before a session exists** (no refresh token row, no cookie) | `200` `{ tokenType, accessToken, accessTokenExpiresIn, sessionExpiresAt, user }` + cookie |
| `POST refresh` | Rotates the cookie (no body) | `200` `{ tokenType, accessToken, accessTokenExpiresIn, sessionExpiresAt }` + new cookie |
| `POST logout` | Ends the cookie's session on the server, clears the cookie. `204` also without a cookie | `204` |

Rate limits: `login` like `/auth/login` (per IP and per email); `refresh` and `logout` per IP.

## Only from the dashboard (N1)

Checked by `WebRequestGuard` on all three routes, **login included** (against login CSRF), before the
body is read, so a refused login never checks a password:

1. `Origin` must **exactly** equal an entry of `CORS_ORIGINS`. Missing, `null`, another site, another
   port or scheme, a trailing slash, or a lookalike such as `http://localhost:3001.evil.test` →
   `403 ORIGIN_NOT_ALLOWED`.
2. `Sec-Fetch-Site`, when the browser sends it, must be `same-origin` or `same-site` (otherwise also
   `403 ORIGIN_NOT_ALLOWED`).
3. `X-SkillSphere-Web: 1` must be present → otherwise `403 WEB_HEADER_REQUIRED`. A custom header forces
   a CORS preflight, which only `CORS_ORIGINS` pass. The existing CORS setup already allows it; no
   setting changes.

## The cookie

`__Secure-skillsphere_admin_refresh=<token>; Max-Age=…; Path=/api/v1/auth/web; Expires=…; HttpOnly; Secure; SameSite=Strict`

| Attribute | Why |
| --- | --- |
| `__Secure-` + `Secure` | Only over HTTPS (or `http://localhost` in development) |
| `HttpOnly` | Page scripts, including injected ones, can't read it |
| `SameSite=Strict` | Never sent with requests started by another site |
| `Path=/api/v1/auth/web` | Sent only to these three routes, not to the rest of the API |
| no `Domain` | Only the API's own host receives it |
| `Max-Age` | Exactly until the session's end, so the browser drops it then |

**Two cookies with that name** (one planted, for example from a subdomain): `refresh` refuses
(`401 INVALID_REFRESH_TOKEN`, cookie cleared) without touching any session; `logout` ends every session
presented. A malformed value is refused without a database lookup.

## Session lifetimes (N2), for every administrator

Decided 2026-12-11: **every `ADMIN` session**, whether started on the web or through the phone app's
`/auth/login`, follows these rules. Otherwise a web refresh token could be taken to `/auth/refresh`
and come back with a fresh 30 days.

| | Students (unchanged) | Administrators |
| --- | --- | --- |
| Access token | `JWT_ACCESS_TTL_SECONDS` (15 minutes) | **10 minutes**, shorter for the last one before the end |
| Refresh token | `REFRESH_TOKEN_TTL_DAYS` (30 days), renewed with every refresh | **Fixed end 8 hours after the session started**, however often it's refreshed |
| Where | `src/modules/auth/session-policy.ts` | same |

- **"Started"** = the `created_at` of the session's first refresh token (`MIN(created_at)` over the
  `family_id`, indexed). **No new column.**
- **Checked on every refresh, on both routes:** at or past the end → refused
  (`401 INVALID_REFRESH_TOKEN`), and every token of the session expires at once, so its access tokens
  stop working too (the guard needs an unexpired refresh token).
- **Sessions from before this change**, or that began while the account was a student, are counted
  the same way: under 8 hours old they continue with the admin limits, older ones end at their next
  refresh.
- Constants in the code, not `.env` settings. A stricter configured value is kept for admins too.

## What a refresh does in each case

| Situation | Web refresh | Phone refresh (`/auth/refresh`) |
| --- | --- | --- |
| Normal | New cookie and access token; the end doesn't move | Students: as before. Admins: new tokens, end doesn't move |
| Cookie used before (re-use), also **two refreshes at once** | `401 REFRESH_TOKEN_REUSED`, whole session ended, cookie cleared. **Strict, no grace period** | Unchanged |
| Past the 8-hour end (admin) | `401 INVALID_REFRESH_TOKEN`, session expired, cookie cleared | Same |
| Account no longer `ADMIN` | `403 ROLE_NOT_ALLOWED`, **session revoked** (reason `LOGOUT`), cookie cleared | Renewed as a student (it is a student account now) |
| Suspended, deactivated or unverified | `401 INVALID_REFRESH_TOKEN`, cookie cleared; its access tokens already refused by the guard | Unchanged |
| A student's phone refresh token sent as the cookie | `403 ROLE_NOT_ALLOWED`, that session revoked | — |

## What the dashboard must do (12.4F-2, N3–N5)

Implemented in Stage C1: see [ADMIN_DASHBOARD.md](ADMIN_DASHBOARD.md).

- Send `credentials: 'include'`, `X-SkillSphere-Web: 1` and JSON only to `/api/v1/auth/web/*`. Every
  other call uses the Bearer header, never cookies.
- Keep the access token in a module variable only; never in `localStorage`, `sessionStorage`, URLs or
  logs.
- Refresh one tab at a time (`navigator.locks`), share the new token between tabs (`BroadcastChannel`),
  and refresh only when needed (page load, about a minute before expiry, after
  `401 ACCESS_TOKEN_EXPIRED`). On `REFRESH_TOKEN_REUSED`, `INVALID_REFRESH_TOKEN` or the end
  (`sessionExpiresAt`): sign out in every tab and show the login page.
- Production: the dashboard and the API on the **same site** (N4), for example `admin.<domain>` and
  `api.<domain>`; never `SameSite=None`.

## Files

| File | Change |
| --- | --- |
| `src/modules/auth/session-policy.ts` (new) | The lifetime rules, a pure function |
| `src/modules/auth/session.service.ts` | Lifetimes by role; 8-hour end checked during every refresh; `adminOnly` option for web refresh |
| `src/modules/auth/access-token.service.ts` | Optional per-token lifetime (students keep the configured one) |
| `src/modules/auth/auth.service.ts` | Shared credential checks; `webLogin` (admins only, before a session exists); `webRefresh` |
| `src/modules/auth/auth.controller.ts` | `clientInfo()` exported for reuse; routes unchanged |
| `src/modules/auth/auth.types.ts` | Codes `ORIGIN_NOT_ALLOWED`, `WEB_HEADER_REQUIRED` |
| `src/modules/auth/auth.module.ts` | Registers the web controller and guard; `no-store` middleware |
| `src/modules/auth/web/web-auth.controller.ts` (new) | The three routes |
| `src/modules/auth/web/web-request.guard.ts` (new) | Origin, `Sec-Fetch-Site` and header check |
| `src/modules/auth/web/refresh-cookie.ts` (new) | Cookie name, attributes, set/clear, a small reader (no new package) |
| `src/modules/auth/web/web-auth.dto.ts` (new) | Responses without a refresh token |
| Tests (new) | `session-policy.spec.ts`, `web/refresh-cookie.spec.ts`, `web/web-request.guard.spec.ts`, `web/web-auth.controller.spec.ts`, `test/web-auth.e2e-spec.ts` |

## Tests

Unit (no database): lifetimes for students and admins, the cookie's exact attributes and reader, every
Origin/header case, the controller's markers (public, rate limits, guard) and its cookie handling.

API (`test/web-auth.e2e-spec.ts`, 48 tests, real app on the throwaway test database, all three schemas):
admin login and exact cookie attributes; student refused **with no session row**; wrong password,
suspended, deactivated, unverified; 7 Origin/header refusals on each of the three routes, with no cookie
and no session change; CORS preflight allowed for the dashboard only; rotation; re-use; two refreshes at
once; missing, unknown and duplicate cookies; role removed; a student's token as the cookie;
suspended/deactivated/unverified during a session; the end kept at 7 hours, the shortened last access
token, sign-out after 8 hours; the same limits through the phone routes; the phone route can't extend
past 8 hours; an older 30-day admin session ended at 8 hours; logout; students' 15 minutes, sliding 30
days and phone logout unchanged; no token or cookie value in the logs.

### Test results

Run on 2026-12-11 with three temporary copies of the backend (today's schema, Phase 11, Phase 11 + 12),
throwaway databases (`skillsphere_e2e_base`, `skillsphere_e2e`) and a temporary Redis on port 6390:

| Check | Today's schema | Phase 11 | Phase 11 + 12 |
| --- | --- | --- | --- |
| Type check | passed | passed | passed |
| Lint | 6 old warnings (`test/credits.e2e-spec.ts`), nothing new | same | same |
| Unit tests | 527 passed, 11 skipped | 527 passed, 11 skipped | 535 passed, 3 skipped |
| API tests | 391 passed, 99 skipped | 436 passed, 54 skipped | 488 passed, 2 skipped |
| Sign-in files in detail (web sign-in 48, sign-in 39, admin authorization, rate limits) | 100 / 100 | 100 / 100 | 100 / 100 |
| Whole-database check after all API tests | 2 passed, 18 skipped | 11 passed, 9 skipped | 20 passed |
| **Failed** | **0** | **0** | **0** |

Compared with the previous run, every schema has exactly 43 more unit tests and 48 more API tests (the
new ones); the skipped tests are the same (they belong to the other schema stages). The Phase 12 SQL
validator: 22 of 22. The real databases `skillsphere_dev`, `skillsphere_test` and `skillsphere_demo`
had 0 inserts, updates and deletes and no connections before and after; afterwards only those three
exist, and the temporary Redis is stopped.

## Limits

- **Not yet tried in a real browser.** The tests check the exact headers; whether a browser accepts the
  `__Secure-` cookie on `http://localhost` is checked in the first dashboard browser test. Chrome and Edge
  should; **Safari refuses `Secure` cookies on plain HTTP**, so develop with Chrome or Edge.
- **Strict re-use:** a refresh whose answer is lost (connection drops) leaves the browser with the old
  cookie; the next refresh counts as re-use and the admin signs in again. Deliberate (no grace period).
- **Administrators on the phone app** now sign in again after 8 hours, and their app refreshes every 10
  minutes. Admins are meant to use the dashboard (decision H).
- **Role removal:** admin endpoints refuse at once (as before). The web session itself ends at its next
  refresh, at the latest 10 minutes later; until then that access token works only where a student's
  would.
- **No idle limit** yet (optional in N2; could be added in the dashboard).
- **Rate limits count per IP.** Behind a production proxy, Express needs `trust proxy` set, or every
  admin shares one counter (a deployment task, Phase 14).
- A planted cookie with another path or domain can't be cleared by the API; it is refused, never used.
