# Deployment readiness audit (budget ৳0)

Date: 2026-12-12. Code checked: commit `9302fdf`. This was a read-only audit: nothing was deployed, installed, configured or committed, no account was created and no database was opened.

Each finding is marked with its source:

| Mark | Meaning |
|---|---|
| **[R]** | Confirmed in this repository |
| **[D]** | Confirmed in the provider's official documentation, read on 2026-12-12 (links in [Sources](#sources)) |
| **[A]** | Assumption, estimate or third-party information. Must be checked before we rely on it |

Free plans can change at any time. Check them again on the day of the deployment.

## 1. Executive summary

**SkillSphere can be put online for ৳0, but not as it is today, and not with the reliability of a paid service.** It suits a demonstration with a few students.

- **The proposed providers fit, with three changes:**
  - The dashboard must reach the API through its own address (a same-origin proxy). Direct calls from Vercel to Render can't work with our admin sign-in, and should not be made to work by weakening it.
  - Render's free Key Value store fits our job queue better than Upstash.
  - Email can't use the normal SMTP ports on Render's free plan.
- **Six blockers (P0)** must be solved first: the shared rate limit behind Render's proxy, dashboard routing, picture storage, safe online accounts, APK signing, and publishing the code to the hosts.
- **Biggest demonstration risk:** Render's free backend sleeps after 15 minutes without traffic and needs about a minute to wake up. The app gives up after 10 to 20 seconds.
- **The local demo must stay ready** as the backup for the presentation.

## 2. Existing SkillSphere deployment architecture

Everything runs on one Windows laptop. Nothing is deployed, and the repository has no Dockerfile, `render.yaml`, `vercel.json` or CI. **[R]**

| Part | Today | Where |
|---|---|---|
| Backend | One NestJS process: REST, Socket.IO, background workers and timers together. Built with `nest build`, started with `node dist/main` | [package.json](../../apps/backend/package.json), [main.ts](../../apps/backend/src/main.ts) |
| Database | PostgreSQL 19 through Prisma 7 and `@prisma/adapter-pg`. 9 migrations | [pg-adapter.ts](../../apps/backend/src/prisma/pg-adapter.ts), [migrations](../../apps/backend/prisma/migrations) |
| Jobs | BullMQ 6.7.8 on local Redis, 2 queues, workers inside the API process | [notification-workers.ts](../../apps/backend/src/modules/notifications/notification-workers.ts) |
| Pictures | Files in `apps/backend/uploads/<database>/avatars` | [avatar-storage.ts](../../apps/backend/src/modules/profiles/avatar-storage.ts) |
| Email | SMTP to Mailpit on the laptop | [mail.service.ts](../../apps/backend/src/modules/mail/mail.service.ts) |
| Video | LiveKit Cloud (already online) | [video-rooms.ts](../../apps/backend/src/modules/video/video-rooms.ts) |
| Dashboard | Next.js 16 server on port 3001, calls the API directly | [config.ts](../../apps/admin/src/lib/config.ts), [proxy.ts](../../apps/admin/src/proxy.ts) |
| App | Debug APK that reaches the laptop over USB | [app_config.dart](../../apps/mobile/lib/core/config/app_config.dart) |

**Already prepared for hosting [R]:**

- The port comes from `PORT`, and the server listens on all addresses when `LISTEN_HOST` is empty.
- `GET /api/v1/health` answers 503 when the database is down.
- Shutdown hooks close the database, queues and workers cleanly.
- All settings are validated at startup, and error messages never contain the values ([env.validation.ts](../../apps/backend/src/config/env.validation.ts)).
- The lock file contains the Linux versions of the native packages (`sharp`, `argon2`).

**Launch flags need no setting [R].** They come from the Prisma schema ([launch.ts](../../apps/backend/src/modules/credits/launch.ts)), so the online database must have all 9 migrations before the backend starts. At startup the backend also refuses a database without the UTC migration ([prisma.service.ts](../../apps/backend/src/prisma/prisma.service.ts)).

**Environment variables (names only) [R]:**

| Group | Names |
|---|---|
| Required | `DATABASE_URL`, `JWT_ACCESS_SECRET` |
| Must be set online | `NODE_ENV`, `CORS_ORIGINS`, `SWAGGER_ENABLED`, `MAIL_TRANSPORT`, `MAIL_FROM`, `EMAIL_LINK_BASE_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` |
| Feature switches (empty = off) | `REDIS_URL`, `FIREBASE_SERVICE_ACCOUNT_FILE`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| Defaults are fine | Rate limits, token lifetimes, `HEALTH_DB_TIMEOUT_MS`, `NOTIFICATION_CATCH_UP`, `JWT_ISSUER`, `JWT_AUDIENCE` |
| Dashboard, when building | `NEXT_PUBLIC_API_BASE_URL` |
| App, when building | `API_BASE_URL` |

## 3. Free-tier provider feasibility table

| Provider | Free plan and limits | Payment card | Sleep, storage, backup | Verdict |
|---|---|---|---|---|
| **Vercel Hobby** (dashboard) | 100 GB transfer, 1 million requests, 1 million function calls; proxy requests end after 120 s; Node 24 available **[D]**. Non-commercial use only **[A]** (seen in search results of the official page) | Not stated **[A]** | No sleeping process. At a limit, the feature stops or the account is paused **[D]** | **Suitable**, only with the proxy in section 5 |
| **Render Free** (backend) | 750 hours a month, 0.1 CPU, 512 MB RAM, one instance; WebSockets work **[D]** | Not stated as required. Without a card, exceeding bandwidth suspends the service instead of billing **[D]** | Sleeps after 15 minutes, wakes in about a minute, may restart at any time, **loses local files**, no shell **[D]** | **Usable for a demo**, with preparation |
| **Neon Free** (PostgreSQL) | 1 GB per project, 100 CU-hours a month, 5 GB transfer; PostgreSQL 18 and 19 **[D]** | Not stated in the plan page; third parties say no **[A]** | Sleeps after 5 minutes (can't be changed). 6 hours of history, 1 manual snapshot, no scheduled backups **[D]** | **Suitable** |
| **Upstash Free** (Redis) | 500,000 commands a month, about 250 MB, 1 database **[D]** | Not stated. Entering a card switches to pay-as-you-go **[D]** | What happens at the limit is not stated **[A]** | **Poor fit** for BullMQ, see section 6 |
| **Render Key Value Free** (Redis alternative) | One per workspace, Valkey 8. Size not stated **[D]** | As for Render | In memory only: data is lost on restart **[D]** | **Better fit** |
| **Cloudinary Free** (pictures) | 25 credits a month (1 credit = 1 GB storage, 1 GB image traffic or 1,000 transformations) **[D]** | Not required **[D]** | Permanent. The account is disabled after repeated overuse **[D]** | **Suitable**, needs a code change |
| **LiveKit Build** (video) | 5,000 participant minutes, 100 connections, 50 GB a month **[D]** | Not stated. The project exists already **[R]** | Hard limit: new calls fail, no bill **[D]** | **Suitable** |
| **Brevo Free** (email) | 300 emails a day, no card, according to its website **[A]**; SMTP ports 465, 587 and **2525** **[D]** | No **[A]** | – | **Possible**, sender rules must be checked |
| **Resend Free** (email) | 100 emails a day, 3,000 a month. SMTP needs a **verified domain** **[D]** | Not stated | – | **Not possible** without a domain |
| **GitHub Releases** (APK) | Files up to 2 GiB, no bandwidth limit **[D]** | No | Permanent | **Suitable** |

**Can't run for ৳0:** a backend that never sleeps, a separate background worker (Render has no free one **[D]**), scheduled database backups, and the iOS app.

**Keep it at ৳0:** don't enter a card anywhere. Render then suspends instead of billing. **[D]**

## 4. Recommended ৳0 architecture

```
Android app (signed APK, GitHub Releases)
   ├── HTTPS + WebSocket ──▶ Render Free: NestJS API + workers ──▶ Neon Free (PostgreSQL 19, Singapore)
   │                              ├──▶ Render Key Value Free (jobs)
   │                              ├──▶ Cloudinary Free (uploaded pictures)
   │                              ├──▶ Email provider (section 8)
   │                              └──▶ LiveKit Cloud (rooms, tokens)
   └── video and sound ───────────────▶ LiveKit Cloud

Administrator's browser ──▶ Vercel: dashboard
                              └── /api/v1/* forwarded ──▶ Render API
```

Changes from the proposal:

1. **Dashboard:** the browser only talks to the Vercel address, which forwards API calls to Render (section 5).
2. **Redis:** Render Key Value instead of Upstash (section 6).
3. **Region:** Singapore for Neon **[D]**. Choose the same region on Render if it offers it **[A]**, because every request needs several database queries.

**A smaller first stage** is possible: backend, database and APK online, while the dashboard runs on your laptop with the same proxy code. This keeps the admin pages off the public internet, and only you need them during the demo.

## 5. Same-site admin authentication feasibility

### Direct calls from Vercel to Render: not possible

- `vercel.app` and `onrender.com` are both on the public suffix list. **[D]** Browsers therefore treat the two addresses as **different sites**.
- The refresh cookie is `SameSite=Strict`, so the browser won't send it to another site ([refresh-cookie.ts](../../apps/backend/src/modules/auth/web/refresh-cookie.ts)). **[R]**
- `WebRequestGuard` also refuses requests marked `Sec-Fetch-Site: cross-site`, so even signing in fails ([web-request.guard.ts](../../apps/backend/src/modules/auth/web/web-request.guard.ts)). **[R]**
- Putting both on Render doesn't help: two `onrender.com` addresses are also two sites.

This is the intended protection. Decision N4 already says the dashboard and the API must share one site ([ADMIN_WEB_AUTH.md](../phase-12/ADMIN_WEB_AUTH.md)). **Do not change it to `SameSite=None`.**

### Solution: same-origin proxy

The dashboard forwards `/api/v1/*` to Render. The browser sees one address.

| Protection | With the proxy |
|---|---|
| `SameSite=Strict`, `HttpOnly`, `Secure`, `__Secure-` | Unchanged. The cookie has no `Domain`, so it belongs to the dashboard's address |
| Cookie path `/api/v1/auth/web` | Works if the path is forwarded unchanged |
| Exact Origin | `CORS_ORIGINS` is the dashboard's exact address |
| `X-SkillSphere-Web: 1` | Unchanged |
| 10-minute access token, 8-hour session, reuse protection | Unchanged, they are in the backend |
| CSP | `connect-src` becomes the dashboard's own address ([csp.ts](../../apps/admin/src/lib/security/csp.ts)) |
| Reload and several tabs | Expected to work: the tab lock and messages are per address ([auth-client.ts](../../apps/admin/src/lib/auth/auth-client.ts)) |

Needed: a forwarding rule in [next.config.ts](../../apps/admin/next.config.ts), and `NEXT_PUBLIC_API_BASE_URL` set to the dashboard's own address. **No authentication code changes.**

**Two points to decide and check:**

1. **The trust boundary changes.** [ADMIN_DASHBOARD.md](../phase-12/ADMIN_DASHBOARD.md) deliberately has no proxy, so that the dashboard's server never sees the refresh token. With the proxy, the admin's password, tokens and dispute data pass through Vercel. Vercel already delivers the dashboard's code, so it must be trusted anyway, but this is still a change to an approved decision. **It needs your approval.** Protect the Vercel account with two-factor sign-in.
2. **Forwarding must be tested.** Next.js's own proxy code shows no removal of `Origin`, `Cookie` or `Sec-Fetch-Site` **[R]**, but Vercel's documentation doesn't say whether its network forwards them, or `Set-Cookie` **[A]**. Test sign-in, reload, two tabs, reuse and sign-out on a preview first. If a header is missing, **don't loosen the guard**: keep the dashboard on the laptop.

Vercel can also cache forwarded answers if the API's headers allow it **[D]**. Switch this caching off for `/api`, because dispute pages contain private data.

**Alternative:** with one free custom domain, `admin.<domain>` and `api.<domain>` would work without a proxy. Some student programmes offer one; this wasn't checked. **[A]**

## 6. PostgreSQL, Redis and background worker deployment plan

### PostgreSQL on Neon

- **Version:** 18 or newer is required, because the credits migration uses `uuidv7()` ([migration.sql](../../apps/backend/prisma/migrations/20261211120000_phase11_credits_and_reviews/migration.sql)) **[R]**. Choose **19** when creating the project, to match the laptop. Neon's default is 18 **[D]**.
- **Use the direct address, not the pooled one.**
  - Every connection sends the startup option `-c TimeZone=UTC`, and the backend stops if the session isn't UTC ([pg-adapter.ts](../../apps/backend/src/prisma/pg-adapter.ts)) **[R]**. Neon's pooler limits startup options and doesn't support `SET` **[D]**.
  - One backend needs few connections, and the smallest Neon database allows 105 **[D]**.
  - Prisma migrations need the direct address as well **[D]**.
- **Migrations:** run `npm run prisma:deploy` from the laptop. Render's free plan has no shell, and its pre-deploy command is listed for paid services only **[D]**.
- **Compute hours:** 100 CU-hours are about 400 hours of the smallest database **[D]**. The backend checks sessions every 10 minutes ([auto-completion.ts](../../apps/backend/src/modules/sessions/auto-completion.ts)) and restores reminders every 10 minutes, so the database stays awake for much of the time the backend is awake. Keeping everything awake all month could need about 90 to 180 CU-hours **[A]**. **Don't use a service that pings the backend day and night.** Set the maximum size to 0.25 CU.

### Redis

- **Upstash:** BullMQ asks Redis for work all the time, even when there is none. With our 2 workers and the default 5-second wait, that is roughly 3,000 commands an hour, so 500,000 would last about 150 to 170 hours **[A]** (estimated from the installed BullMQ code). Upstash itself recommends a paid fixed plan for BullMQ **[D]**.
- **Render Key Value** has no stated command limit. It loses its data on a restart, but our design allows for that: missing reminders are restored from the database every 10 minutes ([NOTIFICATIONS.md](../NOTIFICATIONS.md)) **[R]**. A waiting push or retry would be lost. Check that the free instance allows the `noeviction` policy, which BullMQ asks for **[A]**.
- **Without Redis** the API still works. Reminders and push are off; in-app notifications stay ([notification-queues.ts](../../apps/backend/src/modules/notifications/notification-queues.ts)) **[R]**.

### Workers and timers while the backend sleeps

Everything below runs inside the API process, so it stops while Render sleeps. **[R]**

| Task | After a sleep |
|---|---|
| Completing past sessions | Catches up at the next start. Credits are only paid later |
| Reminders 24 h, 1 h and 15 min before | **Late or dropped** if nobody uses the app at that time |
| Push notifications | Sent when the backend wakes. Dropped after an hour |
| Closing video rooms | Happens at the next start |
| Lost dispute notifications | Recovered at startup, up to 2 hours back |

**In practice:** an open app keeps a Socket.IO connection, and incoming WebSocket messages keep Render awake **[D]**. The backend should therefore stay awake while someone uses the app **[A]**.

### Socket.IO

- The app uses WebSocket only, reconnects after 1 to 10 seconds and reads a fresh token each time ([chat_socket.dart](../../apps/mobile/lib/features/chat/data/chat_socket.dart)). After reconnecting it loads missed messages. **[R]** A restart therefore causes a pause, not lost messages.
- Connections and rate limits are counted in memory, which is correct for the single free instance. **[R]**

## 7. Profile-picture storage migration requirements

**Problem:** uploaded pictures are files on the server ([avatar-storage.ts](../../apps/backend/src/modules/profiles/avatar-storage.ts)) **[R]**, and Render's free plan deletes local files at every sleep or restart **[D]**. Uploads would disappear while the database still points to them.

**The change is small [R]:**

- `AvatarStorage` is the only class that knows where pictures are, and was written to be replaced. `save()` and `remove()` need a Cloudinary version. The local version stays for development and the demo.
- The app already accepts complete web addresses ([student_avatar.dart](../../apps/mobile/lib/shared/widgets/student_avatar.dart)), and `avatar_url` holds up to 500 characters. **No migration and no app change.**
- Pictures are already cut to 512 × 512 JPEG and cleaned of hidden data before saving ([avatar-image.ts](../../apps/backend/src/modules/profiles/avatar-image.ts)). Free storage is far more than we need.
- Keep the random names, and let only the backend hold the Cloudinary secret.
- The 18 demo portraits are in Git and are served by the backend. They need no storage.

**Without this change:** switch picture upload off online. Camera use is one of our required device features, so this is only an emergency option.

## 8. LiveKit and email limitations

### LiveKit

- **Allowance:** a one-hour class for two students uses 120 participant minutes. 5,000 minutes are about **41 class hours a month**. After that, new calls fail and nothing is billed. **[D]**
- Practice calls count too. Check the usage in LiveKit before the presentation.
- The laptop and the online backend can share the project: each backend ignores rooms that aren't in its database ([video-rooms.ts](../../apps/backend/src/modules/video/video-rooms.ts)). **[R]**
- The setting "automatically create rooms" must stay off ([VIDEO_CLASSES.md](../VIDEO_CLASSES.md)). **[R]**

### Email

- **Blocked ports:** free Render services can't use ports 25, 465 and 587. **[D]** Our mail code only speaks SMTP ([mail.service.ts](../../apps/backend/src/modules/mail/mail.service.ts)). **[R]**
- **Option 1, no code change:** Brevo on port 2525. Render doesn't list this port as blocked, but doesn't promise it either. **[A]**
- **Option 2, small code change:** send through the provider's web API on port 443, which Render recommends. **[D]**
- **Sender address:** we have no domain. Whether Brevo lets us send from one verified personal address, and whether a university inbox accepts it or puts it in spam, must be tested. **[A]**
- **Who can receive email:** the demo data allows registration with `eastdelta.edu.bd` addresses ([students.ts](../../apps/backend/prisma/demo/students.ts)). **[R]** The fictional students use `.example` addresses, which can never receive email.
- **Links in emails** point to `app.skillsphere.example`, which doesn't exist. Pasting the code from the email into the app works. **[R]**

If email isn't ready in time, prepare verified accounts for the instructor and show password reset on the laptop with Mailpit.

## 9. Flutter release APK requirements

| Requirement | Status | Where |
|---|---|---|
| HTTPS address | A release build without `https://` stops at startup. The address is fixed when building, so the final Render address must be known first **[R]** | [app_config.dart](../../apps/mobile/lib/core/config/app_config.dart) |
| No localhost | Unencrypted access to localhost is allowed in debug builds only. The default address `10.0.2.2` stays in the code, but a release build refuses it **[R]** | [debug manifest](../../apps/mobile/android/app/src/debug/AndroidManifest.xml) |
| Signing | **Missing.** Release builds use the debug key **[R]** | [build.gradle.kts](../../apps/mobile/android/app/build.gradle.kts) |
| App icon | Still the Flutter logo **[R]** | `android/app/src/main/res/mipmap-*` |
| Tested release build | **Missing.** The last release APK (101 MB) is from 2026-12-04, before video classes **[R]** | – |
| Token storage | Encrypted storage, backups off **[R]** | [AndroidManifest.xml](../../apps/mobile/android/app/src/main/AndroidManifest.xml) |
| Push | Needs `google-services.json` and a Firebase project. Never tried with a real one **[R]** | [NOTIFICATIONS.md](../NOTIFICATIONS.md) |
| Waking backend | The app waits 10 s to connect and 20 s for an answer; Render needs about 60 s. The first attempt shows an error, the student stays signed in **[R]** **[D]** | [app_config.dart](../../apps/mobile/lib/core/config/app_config.dart) |

- **Signing key:** you create it and keep the file and password outside the project. Git already ignores `key.properties`, `.jks` and `.keystore` files. If it is lost, installed apps can't be updated.
- **Phones with the debug app** must uninstall it first, because the signature is different. The apps then ask to sign in again.
- **Test the release build on a real phone:** sign-in, camera, chat and a video call. Release builds remove unused code, which can break video or other native parts. **[A]**
- **Download:** the repository must be public for the instructor to download without a GitHub account.

## 10. Production security risks

| Risk | Detail | Action |
|---|---|---|
| **Shared rate limit** | The code never sets Express `trust proxy`. Behind Render, many or all users can appear as one address and share 100 requests a minute and 10 sign-ins a minute ([rate-limit.ts](../../apps/backend/src/modules/auth/rate-limit.ts), [app.setup.ts](../../apps/backend/src/app.setup.ts)) **[R]** | Set it for Render's real proxy chain. Render's documentation doesn't give the number of proxies **[A]**, so measure it. Trusting too much lets attackers fake addresses |
| **Known demo password** | Fictional students share `SEED_USER_PASSWORD`, and the account emails are in the README **[R]** | Never use it online. New strong passwords, given to the instructor privately |
| **Admin account** | The normal seed creates the admin with the same shared password ([seed.ts](../../apps/backend/prisma/seed.ts)) **[R]** | Its own strong password before the dashboard goes online |
| **API documentation** | Swagger is on by default **[R]** | `SWAGGER_ENABLED=false` |
| **Secrets** | Render and Vercel need real values | New `JWT_ACCESS_SECRET` for online. You type secrets into the provider pages; nobody sends them in chat |
| **Firebase key** | The backend reads it from a file ([push-sender.ts](../../apps/backend/src/modules/notifications/push-sender.ts)) **[R]** | Render secret file under `/etc/secrets/` **[D]**; check that the free plan has it **[A]** |
| **HTTPS header** | The dashboard leaves `Strict-Transport-Security` to the host ([next.config.ts](../../apps/admin/next.config.ts)) **[R]** | Check that Vercel sends it |
| **Personal data** | Real students' emails and pictures would be on foreign servers | Invite few testers, tell them, delete the data after the course |
| **Suspension** | Render may suspend a free service that sends unusually much traffic to outside databases or APIs **[D]** | Low risk at our size. Keep the local demo ready |

## 11. Data migration and backup strategy

**Recommended: a new, empty online database. Don't copy `skillsphere_demo`.** The copy would carry your own accounts, chats, sign-in records and the shared demo password onto the internet.

1. Create the Neon project with PostgreSQL 19.
2. Run the 9 migrations through the direct address.
3. Add the fictional students with **new** passwords. The demo scripts refuse any database that isn't on this computer ([demo-database.ts](../../apps/backend/prisma/demo/demo-database.ts)) **[R]**. Leave that protection as it is, and write a separate small script that reuses the same student and history code. These steps were tried with credits on a temporary local database on 2026-12-12 and worked.
4. Set a separate admin password.
5. Compare the number of students, sessions and credit entries.

**New students** get their 10 credits from a database trigger. **[R]**

**Backups:**

- Neon keeps 6 hours of history and one manual snapshot. **[D]** Make the snapshot right before the presentation.
- Also run `pg_dump` from the laptop through the direct address after the setup and before the demo. Use the version 19 tools. **[D]**
- Keep the dumps outside the project, like the existing backups.

**Rollback:** Render can return to the two most recent earlier deployments. **[D]** Database migrations have no automatic way back; restore a dump into a new Neon project. The local databases aren't part of any step.

## 12. Deployment blockers ranked P0, P1 and P2

### P0: must be solved before going online

| # | Blocker | Solution | Where |
|---|---|---|---|
| 1 | All users may share one rate limit | `trust proxy`, checked on Render | [app.setup.ts](../../apps/backend/src/app.setup.ts) |
| 2 | Dashboard sign-in can't work across `vercel.app` and `onrender.com` | Same-origin proxy, or the dashboard on the laptop | [next.config.ts](../../apps/admin/next.config.ts) |
| 3 | Uploaded pictures disappear | Cloudinary version of `AvatarStorage` | [avatar-storage.ts](../../apps/backend/src/modules/profiles/avatar-storage.ts) |
| 4 | Demo passwords aren't safe online, and the demo scripts only work locally | New database, separate script, new passwords | [demo-database.ts](../../apps/backend/prisma/demo/demo-database.ts) |
| 5 | No signed, tested release APK | Signing key, build with the Render address, phone test | [build.gradle.kts](../../apps/mobile/android/app/build.gradle.kts) |
| 6 | The hosts deploy from GitHub, but the newest work is only on the laptop | Check for secrets, then push with your approval | Git: `main` is 2 commits ahead of `origin/main` |

### P1: needed for a reliable demonstration

| # | Issue | Solution |
|---|---|---|
| 7 | Backend sleeps, first request takes about a minute | Open the health address 5 minutes before. Better: a friendly "server is starting" message or a longer first wait in the app |
| 8 | SMTP ports blocked, no sender domain | Port 2525 or the provider's web API; test with a university inbox |
| 9 | Redis command limit | Render Key Value |
| 10 | Pooled Neon address doesn't fit our UTC check | Direct address |
| 11 | Little power: 0.1 CPU, 512 MB | Test with 2 to 5 users. The local backend process held about 325 MB of private memory on Windows during this audit, so there is little room. Password checks will be slower |
| 12 | Reminders stop while asleep | Don't promise exact reminder times in the demo |

### P2: can wait

| # | Issue |
|---|---|
| 13 | Links in emails don't open the app (codes work) |
| 14 | Push with a real Firebase project |
| 15 | App icon, store graphics and screenshots (required by the course, not by the hosting) |
| 16 | Automatic tests on GitHub |
| 17 | Monitoring and scheduled backups |

## 13. Estimated implementation sequence

Times are estimates for the work alone, without waiting for approvals or account checks. **[A]**

| Step | Work | Time | Result |
|---|---|---|---|
| 1 | Code changes on the `dev` branch with tests: `trust proxy`, dashboard proxy, Cloudinary storage, script for online accounts, signing setup | 4–6 h | Works locally, the local demo is unchanged |
| 2 | Local check in production mode, including dashboard sign-in through the proxy | 1–2 h | Known to work before any account exists |
| 3 | Secret check, then push | 0.5 h | Code on GitHub |
| 4 | You create the accounts; migrations and fictional students on Neon | 1–2 h | Database online |
| 5 | Backend on Render: settings, health, rate limit, chat, two users | 1–2 h | API online |
| 6 | Signed APK with the Render address, test on both phones including a video call | 1–2 h | APK ready |
| 7 | Dashboard on Vercel, full sign-in test | 1–2 h | Admin online, or it stays on the laptop |
| 8 | Email, then Firebase push | 2–4 h | Optional for the first version |
| 9 | Practice run, snapshot and dump | 1 h | Ready |

Steps 1 to 6 are the smallest useful result: about 9 to 15 hours. With the deadline on 2026-12-14 this is tight. **Decide on 2026-12-13 in the evening** whether the presentation uses the online version or the laptop.

## 14. Items requiring my approval

1. The dashboard proxy, which changes the documented "no proxy" decision (section 5).
2. The code changes in step 1. They need no new package as planned here; if one turns out to be necessary, that is a separate question.
3. Render Key Value instead of Upstash.
4. A new online database with fictional students, instead of a copy of the demo.
5. Pushing the code to GitHub, where the repository is recorded as public.
6. Creating the accounts (Render, Neon, Vercel, Cloudinary, email, later Firebase). You create them yourself, without a payment card.
7. Creating the Android signing key, and where you keep it.
8. Running migrations on the new Neon database.
9. Publishing the APK on GitHub Releases.
10. Whether real students may register online.

## Final recommendation

**1. Can SkillSphere be deployed online for ৳0?**
Yes, for a small demonstration, after the P0 blockers are solved. Not as a service that is always fast and available.

**2. Which components can realistically remain free?**
All of them at our size: database, backend, dashboard, pictures, job queue, video (about 41 class hours a month) and APK download. Email is likely, but still has to be proven without a domain.

**3. Which components are the biggest risk to a reliable demonstration?**
First the sleeping, small Render backend, then email delivery, then the release APK, which has never been tested with video classes.

**4. Can we preserve the current admin authentication securely?**
Yes, without weakening any rule, through a same-origin proxy. Its price is that admin traffic passes through Vercel, which needs your approval. If forwarding fails the tests, the dashboard stays on the laptop.

**5. What is the simplest feasible architecture?**
Backend and Key Value on Render, database on Neon, pictures on Cloudinary, the existing LiveKit project, the APK on GitHub Releases, and the dashboard on your laptop with the proxy. Vercel and email come second.

**6. What must be implemented first?**
`trust proxy`, the dashboard proxy, Cloudinary storage, the safe online accounts and APK signing, all tested locally before any account is created.

**7. What must remain local if the free-tier limitations make online hosting unreliable?**
The complete local demo stays as it is today ([DEMO.md](../DEMO.md)), with the debug app over USB. First to stay local are the dashboard, password reset by email (Mailpit) and exact reminders.

## Sources

Read on 2026-12-12:

- Render: [free plan](https://render.com/docs/free), [WebSockets](https://render.com/docs/websocket), [Key Value](https://render.com/docs/key-value), [deploys](https://render.com/docs/deploys), [environment variables and secret files](https://render.com/docs/configure-environment-variables), [SMTP](https://render.com/articles/can-i-send-email-over-smtp-from-render)
- Neon: [plans](https://neon.com/docs/introduction/plans), [versions](https://neon.com/docs/postgresql/postgres-version-policy), [pooling](https://neon.com/docs/connect/connection-pooling), [connection errors](https://neon.com/docs/connect/connection-errors), [Prisma](https://neon.com/docs/guides/prisma), [migration](https://neon.com/docs/import/migrate-from-postgres), [regions](https://neon.com/docs/introduction/regions)
- Vercel: [Hobby plan](https://vercel.com/docs/plans/hobby), [limits](https://vercel.com/docs/limits), [rewrites](https://vercel.com/docs/rewrites), [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), [fair use](https://vercel.com/docs/limits/fair-use-guidelines)
- Upstash: [pricing](https://upstash.com/docs/redis/overall/pricing), [BullMQ](https://upstash.com/docs/redis/integrations/bullmq)
- Cloudinary: [plans](https://cloudinary.com/documentation/billing_and_plans), [free plan questions](https://cloudinary.com/documentation/developer_onboarding_faq_free_plan)
- LiveKit: [pricing](https://livekit.com/pricing), [quotas](https://docs.livekit.io/deploy/admin/quotas-and-limits/)
- Email: [Brevo SMTP](https://developers.brevo.com/docs/smtp-integration), [Brevo free SMTP](https://www.brevo.com/free-smtp-server), [Resend limits](https://resend.com/docs/knowledge-base/account-quotas-and-limits), [Resend SMTP](https://resend.com/docs/send-with-smtp)
- [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases), [public suffix list](https://publicsuffix.org/list/public_suffix_list.dat)

**Could not be confirmed:** Render's number of proxies and the free Key Value size, whether port 2525 is open on Render, Brevo's rules for a sender without a domain, whether Vercel forwards `Origin`, `Sec-Fetch-Site` and `Set-Cookie`, and the card requirements of Render, Neon and Vercel at sign-up.
