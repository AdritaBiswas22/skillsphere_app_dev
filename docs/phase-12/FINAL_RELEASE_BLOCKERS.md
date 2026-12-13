# Final release blockers: university demonstration and production

**Status:** prepared 2026-12-11 (Stage 12.4H, read-only). Based on the current files, not earlier reports.
The procedure for the demonstration launch is in [FINAL_LAUNCH_RUNBOOK.md](FINAL_LAUNCH_RUNBOOK.md).

**Mandatory** means: don't go ahead without it. **Optional** means: it improves quality or confidence but
doesn't block.

---

## 1. University demonstration (local laptop + two Android phones)

### Mandatory

**Update 2026-12-12: D1–D6 are done** (launch, backup, demo admin password, real admin sign-in, new app on both phones, one
end-to-end dispute). D7 stays a rule: use Chrome or Edge for the dashboard.

| # | Blocker | Why | How it is cleared |
|---|---|---|---|
| D1 | **Phase 11 + 12 are not launched on any database** | Without the launch SQL there are no credits, no dispute resolution and no decision display; the code flags (`LAUNCHED`, `RESOLUTION_LAUNCHED`) are off | Runbook steps 1–7, on `skillsphere_demo` only |
| D2 | **Backup of `skillsphere_demo` before the launch**, with a second copy off the main disk | Applying the SQL is the launch; after decisions there is no in-place undo | Runbook step 3 (a USB drive or a synced cloud folder) |
| D3 | **Demo admin password** | The demo admin was created with `SEED_USER_PASSWORD`, which every fictional demo account shares; an admin needs a password of its own | Runbook step 8: password reset through the app and Mailpit, new unique password from a password manager, all old sessions signed out |
| D4 | **Real admin sign-in on the real backend and data** | Only test admins on throwaway databases have signed in so far (C2, C2.2) | Runbook step 8 checks |
| D5 | **Phones run a build without the 12.4G decision display** | Students would not see the decision | Runbook step 9: `adb install -r` of the 2026-12-11 22:38 APK on both phones |
| D6 | **One end-to-end dispute on the launched demo database** | Every part has been tested separately or on throwaway databases, but never the whole chain on the demo setup | Runbook steps 10–11 |
| D7 | **Use Chrome or Edge for the dashboard** | The `__Secure-` refresh cookie works on `http://localhost` in Chromium (tested); other browsers are untested on plain http | Presenter uses Chrome or Edge |

### Optional for the demonstration
- **Source snapshot or Git commit before the launch.** 165 entries are uncommitted; the last source backup is
  from the start of 12.4. Strongly recommended (runbook step 3). A commit needs its own approval.
- **Dashboard notifications screen and stand-alone audit-log screen.** Not built (not approved). Admins learn
  about new disputes by refreshing the dispute list.
- **Remaining physical video tests:** 8 (Bluetooth headset, none available), 15 (third phone), 19 (postponed
  by the user), and iOS.
- **Push notifications** are off in the demo (`demo:start` disables Firebase); in-app and live updates work.
- **Rotating the `skillsphere_dev` admin password** (still an old seed password). The dev database is not used
  for the demonstration. Easiest **before** the launch's code changes (runbook step 0).
- **Launching `skillsphere_dev`.** After the launch the working tree no longer runs against the unlaunched
  development database. This is needed only for development work after the demonstration.

---

## 2. Production deployment

### Mandatory

| # | Blocker | Current state (verified) | Needed |
|---|---|---|---|
| P1 | **Same-site HTTPS hosting of dashboard and API** (Decision N4) | Local only. The refresh cookie is `SameSite=Strict`, `Secure`, `Path=/api/v1/auth/web`, with no Domain attribute | Dashboard and API on the same site (for example `admin.example.edu` and `api.example.edu`), both HTTPS, behind a reverse proxy |
| P2 | **`CORS_ORIGINS`** | Default `http://localhost:3001`; web auth requires an exact `Origin` match | Exactly the production dashboard origin (`https://…`), nothing else |
| P3 | **HSTS** | `helmet()` in `app.setup.ts` sends it from the API; `next.config.ts` leaves it to the front server | The HTTPS front server sends `Strict-Transport-Security` for the dashboard; check that the API's header reaches clients through the proxy |
| P4 | **Dashboard API address** | Built in at build time; default `http://localhost:3000/api/v1` | Build with `NEXT_PUBLIC_API_BASE_URL=https://<api>/api/v1`; keep the CSP `connect-src` matching it |
| P5 | **Secrets** | `.env` on the laptop holds local values | New production values held in the host's secret store, never in Git: `JWT_ACCESS_SECRET` (32+ random characters), `DATABASE_URL` (its own database user), the LiveKit key and secret of a production project, SMTP credentials, the Firebase service-account file |
| P6 | **`NODE_ENV=production`** and production settings | `env.validation.ts` already refuses `MAIL_TRANSPORT=memory` in production; `SWAGGER_ENABLED` defaults to `true` | `NODE_ENV=production`, `SWAGGER_ENABLED=false`, real SMTP, `EMAIL_LINK_BASE_URL` set to the real domain (now the placeholder `https://app.skillsphere.example`) |
| P7 | **Reverse-proxy client address** | No `trust proxy` setting found; rate limits count per client address | Configure proxy trust for the actual proxy only, or every user shares the proxy's rate limit |
| P8 | **Database: version, backups, recovery** | Local PostgreSQL 19; manual `pg_dump` only | Managed or hosted PostgreSQL **18 or newer** (`uuidv7()`), automated daily backups kept off the server, a **tested restore** procedure, preferably point-in-time recovery |
| P9 | **Redis** | Local Windows build in `tools/redis` | A production Redis for job queues and reminders, not reachable from the internet |
| P10 | **Production launch of Phase 11 + 12** | Runbook is for the demo database | The same runbook steps against the production database, with its own backup, rehearsal on a restored copy and approval |
| P11 | **Android release signing** | `build.gradle.kts`: release builds are signed with the **debug key** (`TODO`); no `key.properties` | An upload keystore kept outside Git, `key.properties` (ignored by Git), release `signingConfig`, Play App Signing |
| P12 | **Android release configuration** | `applicationId com.adritabiswas.skillsphere`; cleartext HTTP allowed only in the **debug** manifest (`network_security_config`) | Release build with the HTTPS API address (`--dart-define=API_BASE_URL=https://…`), version code and name, a decision on code shrinking, store listing, privacy policy and data-safety form |
| P13 | **Production admin accounts** | The only admin is the seeded `admin@skillsphere.example` | Create real named admin accounts through a reviewed one-off procedure; the seed admin must not exist in production |
| P14 | **Source control** | 165 uncommitted entries on `main` (HEAD `206cb73`) | Commit and tag the release (each needs approval); deploy only from a tagged commit |
| P15 | **Firebase push** | Not configured in the demo | Production Firebase project and service account, so push notifications work for the phone apps |

### Optional for production (recommended)
- Physical tests still open: Bluetooth (8), a third phone for the two-person limit (15), test 19, and all of iOS.
- Cross-browser dashboard testing (only Chromium was tested); Playwright and axe tooling (package approval).
- Dashboard notifications screen, stand-alone audit-log screen, live dashboard updates (`socket.io-client`,
  package approval), idle sign-out, open-dispute count on the overview.
- A process for correcting decisions (Decision F: decisions are final until one is designed).
- Admin two-factor sign-in.
- Monitoring and alerts (errors, backup failures, queue backlog), and log retention without personal data.
- An outbox for notifications (the startup and recurring catch-up from 12.4E covers in-app records today).
