# SkillSphere

**A multi-university skill exchange and peer mentorship app.** Learn from peers. Share what you know. Grow together.

![SkillSphere: the home, discover and chat screens](docs/screenshots/banner.png)

[![Mobile app](https://github.com/AdritaBiswas22/skillsphere_app_dev/actions/workflows/mobile.yml/badge.svg)](https://github.com/AdritaBiswas22/skillsphere_app_dev/actions/workflows/mobile.yml)

| | |
|---|---|
| **Download for Android** | [SkillSphere 1.0.1 (signed release APK)](https://github.com/AdritaBiswas22/skillsphere_app_dev/releases/download/v1.0.1/SkillSphere-1.0.1-release.apk) · [all releases](https://github.com/AdritaBiswas22/skillsphere_app_dev/releases) |
| **Design** | [Figma: SkillSphere UI Design](https://www.figma.com/design/fcL6zTRyeiiRW6BdP4qUAP/SkillSphere-UI-Design) |
| **Online backend** | [Health check](https://skillsphere-app-dev.onrender.com/api/v1/health). It sleeps when nobody uses it, so the first request can take about a minute. |
| **Course** | CSE 464 Mobile App Development, East Delta University, Fall 2026 |

Students list the skills they can teach and the skills they want to learn, discover matching students across universities, send learning requests that book sessions, chat in real time and meet in video classes inside the app. Learning pays with credits that students earn by teaching, finished sessions can be reviewed, and an administrator settles reported problems in a web dashboard.

## Features

- **Account:** registration with a university email, email verification, sign-in that survives closing the app, password reset by email.
- **Profile and skills:** skills to teach and to learn with levels, a picture from the camera or gallery.
- **Discovery:** search, filters, and suggested students with the reasons in plain language (rule-based points, see [below](#discovery-and-matching-api)).
- **Learning requests and sessions:** request, accept, decline, cancel, propose a new time, confirm. No double-booking.
- **Chat:** live messages, Sent / Seen ticks, unread badges.
- **Video classes:** one-to-one video and sound inside the app.
- **Credits and reviews:** credits are held at booking and paid after the class; finished sessions can be reviewed.
- **Notifications:** a notification centre with live updates.
- **Reported problems:** an administrator decides in a web dashboard.
- **Everywhere:** light and dark mode, phone and tablet, portrait and landscape, and loading, error and empty states.

### Screens

| Sign in | Register | Home | Discover |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/01-sign-in-light.png" width="200" alt="Sign in"> | <img src="docs/screenshots/09-register-light.png" width="200" alt="Register"> | <img src="docs/screenshots/02-home-light.png" width="200" alt="Home"> | <img src="docs/screenshots/03-discover-light.png" width="200" alt="Discover"> |

| Student profile | Request to learn | Session | Chat |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/04-student-profile-light.png" width="200" alt="Student profile"> | <img src="docs/screenshots/05-request-to-learn-light.png" width="200" alt="Request to learn"> | <img src="docs/screenshots/06-session-light.png" width="200" alt="Session"> | <img src="docs/screenshots/07-chat-light.png" width="200" alt="Chat"> |

| Credit history | My skills | Notifications | My profile |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/08-credits-light.png" width="200" alt="Credit history"> | <img src="docs/screenshots/11-my-skills-light.png" width="200" alt="My skills"> | <img src="docs/screenshots/10-notifications-light.png" width="200" alt="Notifications"> | <img src="docs/screenshots/13-my-profile-light.png" width="200" alt="My profile"> |

<details>
<summary><b>Dark mode</b></summary>

| Sign in | Home | Discover | Student profile |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/01-sign-in-dark.png" width="200" alt="Sign in"> | <img src="docs/screenshots/02-home-dark.png" width="200" alt="Home"> | <img src="docs/screenshots/03-discover-dark.png" width="200" alt="Discover"> | <img src="docs/screenshots/04-student-profile-dark.png" width="200" alt="Student profile"> |

| Request to learn | Session | Chat | Credit history |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/05-request-to-learn-dark.png" width="200" alt="Request to learn"> | <img src="docs/screenshots/06-session-dark.png" width="200" alt="Session"> | <img src="docs/screenshots/07-chat-dark.png" width="200" alt="Chat"> | <img src="docs/screenshots/08-credits-dark.png" width="200" alt="Credit history"> |

</details>

All people in the pictures are fictional; their portraits are AI-generated ([details](docs/DEMO_PORTRAITS.md)). How each feature was built, phase by phase: [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md).

### Device features

| Feature | Used for | Package |
|---|---|---|
| Camera and photo gallery | Profile picture | `image_picker` |
| Camera, microphone, loudspeaker | Video classes | `livekit_client` |
| Secure storage on the phone | Staying signed in | `flutter_secure_storage` |
| Deep links | Opening email links in the app | `go_router` |
| Push notifications | Built, but needs your own Firebase project | `firebase_messaging` |

## Repository layout

```
skillsphere/
├── apps/
│   ├── backend/   NestJS + Prisma + PostgreSQL REST and Socket.IO API
│   ├── mobile/    Flutter app for students (Riverpod, GoRouter, Dio, Socket.IO client)
│   └── admin/     Admin dashboard (Next.js)
├── docs/          Architecture, setup guide, screenshots, Play Store pictures, progress
└── scripts/       PowerShell helper scripts for local development
```

Each app is an independent project with its own dependencies.

## Architecture

```
Flutter app ─────REST (/api/v1)─────▶ NestJS API ──Prisma──▶ PostgreSQL (UTC)
     ├────────Socket.IO (/chat)─────▶     │
     │                                    ├──BullMQ──▶ Redis (reminders, push delivery)
Admin dashboard ─REST (/api/v1)─────▶     ├──SMTP────▶ Mailpit (local email, development only)
     │                                    └──tokens, closing rooms──┐
     └ (browser)                                                    ▼
Flutter app ─────────────video and sound─────────────────────▶ LiveKit
```

- **Backend:** feature modules (auth, profiles, skills, discovery, learning requests, sessions, credits, reviews, video, chat, notifications, admin). Global JWT guard, rate limiting, validation and one error format.
- **Mobile:** feature-first structure with Riverpod state, GoRouter navigation and a Dio client with automatic token refresh. State management is Riverpod everywhere: screens only read providers, controllers hold the state, repositories call the API.

  ```
  apps/mobile/lib/
  ├── core/       Settings, network client, secure storage, routes, theme, errors
  ├── features/   auth, chat, credits, discovery, home, learning_requests, notifications,
  │               profile, reviews, sessions, skills, video
  │               (data/ calls the API, application/ holds the state, presentation/ has the screens)
  └── shared/     Widgets used by several features
  ```
- **Admin dashboard:** runs in the browser and calls the same API. Only administrators can sign in. The refresh token stays in an HttpOnly cookie, the access token only in memory.
- **Online:** Render runs the backend, Neon holds the PostgreSQL database, Cloudinary stores profile pictures, LiveKit carries the video classes and Brevo sends the emails. The app only uses HTTPS.
- **Details:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tech stack

| Layer | Technologies |
|---|---|
| Mobile | Flutter 3.50.1, Dart 3.14, Riverpod 3.5, GoRouter 18.1, Dio 5.11, flutter_secure_storage 11.2, material_ui 1.11, socket_io_client 3.1, image_picker 1.2, livekit_client 2.14 |
| Backend | Node.js 24 LTS, NestJS 12, TypeScript 6, Prisma 7, PostgreSQL 19, Swagger, Argon2id (`@node-rs/argon2`), JWT (`@nestjs/jwt`), Nodemailer, Socket.IO |
| Local email testing | Mailpit (local inbox, development only) |
| Background jobs | Redis 8 + BullMQ (optional in development) |
| Video classes | LiveKit (needs your own LiveKit project; without it the rest of the app works) |
| Admin dashboard | Next.js 16, React 19, TypeScript 6, Tailwind CSS 4, shadcn/ui components |
| Push notifications | Firebase Cloud Messaging (needs your own free Firebase project) |

## Getting started

To only try the app, install the APK above. To run everything on your own computer, clone the repository and follow these steps:

```powershell
git clone https://github.com/AdritaBiswas22/skillsphere_app_dev.git skillsphere
cd skillsphere
```

To show the app with ready-made students, follow [docs/DEMO.md](docs/DEMO.md) instead.

1. Prepare your machine: see [docs/SETUP.md](docs/SETUP.md). Node.js 24.15 or newer is required.
2. Create the local database (you type the passwords; nothing is shown):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\setup-database.ps1
   ```
3. Install, create the tables and load demo data:
   ```powershell
   cd apps\backend
   npm install              # also generates the Prisma client
   npm run prisma:deploy    # applies migrations (never resets or deletes data)
   npm run db:seed          # fictional demo data; safe to re-run
   ```
4. Start the local email inbox (in a second terminal) so you can read verification and reset emails:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\start-mailpit.ps1   # inbox: http://localhost:8025
   ```
5. Start the backend:
   ```powershell
   npm run start:dev        # http://localhost:3000/api/v1 (auto-restarts on save)
   ```
   - Health check: http://localhost:3000/api/v1/health
   - API docs (Swagger): http://localhost:3000/api/docs. Click **Authorize** and paste an access token to try protected endpoints.

6. Start the app (in another terminal): see [Mobile app](#mobile-app-appsmobile).
7. Optional: add your own Firebase project for push notifications ([docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md)) and your own LiveKit project for video classes ([docs/VIDEO_CLASSES.md](docs/VIDEO_CLASSES.md)). Without them the rest of the app works.
8. Run the tests: `flutter test` in `apps/mobile`, `npm test` in `apps/backend` and `apps/admin`.

## Authentication API

All endpoints are under `/api/v1/auth`. Every other endpoint needs `Authorization: Bearer <access token>` unless it's marked public.

| Method & path | Auth | What it does |
|---|---|---|
| `POST /register` | public | Create a student account with a university email (domain must belong to a participating university). Always answers `202` with the same message. |
| `POST /verify-email` | public | Verify the email with the emailed token; activates the account |
| `POST /resend-verification` | public | Send a new verification email (same answer whether or not the account exists) |
| `POST /login` | public | Email + password → access token (15 min) + refresh token (30 days) |
| `POST /refresh` | public | Exchange a refresh token for new tokens (each refresh token works once) |
| `POST /logout` | public | End the session of the given refresh token (this device) |
| `POST /logout-all` | bearer | End every session of the current user |
| `POST /forgot-password` | public | Email a password-reset link (same answer whether or not the account exists) |
| `POST /reset-password` | public | Set a new password with the emailed token; logs out all devices |
| `GET /me` | bearer | The logged-in user |

Errors use one format: `{ statusCode, error, code, message, path, timestamp }`. The `code` field (e.g. `EMAIL_NOT_VERIFIED`, `ACCESS_TOKEN_EXPIRED`, `REFRESH_TOKEN_REUSED`, `RATE_LIMITED`) tells the app what to do next. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#authentication-phase-3).

## Profiles and skills API

All endpoints need `Authorization: Bearer <access token>`. Students can only change their own profile and listings: the user id always comes from the token, never from the request.

| Method & path | What it does |
|---|---|
| `GET /api/v1/profiles/me` | Your full profile (including email and legal name) with your skill listings |
| `PATCH /api/v1/profiles/me` | Update your profile. Send only the fields that change. Allowed: `fullName`, `displayName`, `firstName`, `lastName`, `headline`, `bio`, `fieldOfStudy`, `studyLevel`, `yearOfStudy`, `timezone`, `languages`, `isDiscoverable`. Anything else (email, avatar, university, role …) is rejected with `400`. |
| `PUT /api/v1/profiles/me/avatar` | Upload or replace your picture. The body is the file itself (JPEG, PNG or WebP, at most 5 MB). Errors: `400 INVALID_IMAGE`, `413 IMAGE_TOO_LARGE`. |
| `DELETE /api/v1/profiles/me/avatar` | Remove your picture |
| `GET /api/v1/profiles/:userId` | Another student's **public** profile: display name, headline, bio, studies, time zone, languages, university name and skill listings. Never email, legal names or account details. Hidden, unverified, suspended and unknown accounts all return the same `404 PROFILE_NOT_FOUND`. |
| `GET /api/v1/skills/categories` | Active skill categories in display order, with their number of active skills |
| `GET /api/v1/skills?search=&categoryId=&page=&pageSize=` | Search the skill catalogue (case-insensitive name match, optional category, `pageSize` 1–50, default 20) |
| `GET /api/v1/skills/me` | Your listings, split into `teaching` and `learning` |
| `POST /api/v1/skills/me` | Add a listing: `{ skillId, type: TEACH \| LEARN, level: BEGINNER \| INTERMEDIATE \| ADVANCED \| EXPERT, description? }`. Duplicates → `409 SKILL_ALREADY_LISTED`; missing or inactive skill → `404 SKILL_NOT_FOUND`; at most 50 listings. |
| `PATCH /api/v1/skills/me/:listingId` | Change a listing's `level` and/or `description` |
| `DELETE /api/v1/skills/me/:listingId` | Remove a listing. The skill stays in the catalogue. |

Someone else's listing id gets `404 LISTING_NOT_FOUND`, exactly like a missing one. Malformed ids get `400 INVALID_ID`. Students can't create, change or delete catalogue skills or categories.

## Discovery and matching API

All endpoints need `Authorization: Bearer <access token>`. Results never include you, and only show students who are **active, verified, students (not admins) and visible**. The same rule protects `GET /api/v1/profiles/:userId`, which is what the app opens for a full profile.

| Method & path | What it does |
|---|---|
| `GET /api/v1/discovery/students` | Browse and search. `q` matches display name, headline, field of study or a listed skill's name (never legal names or emails). Filters: `skillId`, `categoryId`, `type` (`TEACH`/`LEARN`), `minLevel`, `universityId`. `sort` is `name` or `newest`. `page` and `pageSize` (1–50). Skill, category, type and level all apply to the **same** listing. |
| `GET /api/v1/discovery/matches?direction=ALL\|CAN_TEACH_ME\|WANT_TO_LEARN_FROM_ME` | Suggested students, ranked by transparent relevance points, each with its reasons (see below). Paged, plus `basis` (how many skills you listed). |
| `GET /api/v1/universities` | Active universities (id, name, short name, country) for the filter |

**How matches are ranked:**

| Factor | Points |
|---|---|
| They teach a skill you want to learn | +10 each |
| They want to learn a skill you teach | +6 each |
| Both of the above (skill exchange) | +3 once |
| Level fit: teacher's level above learner's (Beginner 1 … Expert 4) | +0 to +3 per exact match |
| They teach another skill in a category you're learning in | +2 per category, max 2 |
| Same university | +1 |

- A student must share at least one skill or category with you to count as a match.
- **Ties:** more "teaches what you want" skills, then display name, then id.
- The app shows the reasons ("Teaches Python (Advanced), which you want to learn"), never the number.
- The score orders the list; it is not a probability or a promise of compatibility.

## Learning requests and sessions API

All endpoints need sign-in and act as the signed-in student; participant ids are never taken from the request body. Other students' requests and sessions answer `404`, the same as a missing id.

| Method & path | What it does |
|---|---|
| `POST /api/v1/learning-requests` | Ask a student to teach you one of **their** skills: `{ recipientId, skillId, startsAt (ISO 8601 with offset), durationMinutes (15–240, steps of 15), timezone (IANA), location?, message? }`. The time is stored in UTC. |
| `GET /api/v1/learning-requests/received` / `sent` | Your requests (newest first, `?status=` filter, pages) |
| `GET /api/v1/learning-requests/:id` | One request, with the actions you may take (`canAccept`, `canReject`, `canCancel`) |
| `PATCH /api/v1/learning-requests/:id/accept` | Recipient only. **Books the session** in the same transaction, after a conflict check for both students. |
| `PATCH /api/v1/learning-requests/:id/reject` | Recipient only, optional `reason` |
| `PATCH /api/v1/learning-requests/:id/cancel` | Requester only, while pending |
| `GET /api/v1/sessions?view=upcoming\|completed\|cancelled\|all` | Your sessions |
| `GET /api/v1/sessions/:id` | One session, with your role and allowed actions |
| `PATCH /api/v1/sessions/:id/reschedule` | Propose a new time. The booking keeps its time until the other person accepts. |
| `PATCH /api/v1/sessions/:id/reschedule/accept` · `/decline` · `/withdraw` | Answer the other person's proposal, or withdraw your own |
| `PATCH /api/v1/sessions/:id/cancel` | Either participant, optional `reason` (affects both) |
| `PATCH /api/v1/sessions/:id/complete` | Confirm that the session took place, after its end time. It completes when both have confirmed, or by itself 24 hours after the end. |
| `PATCH /api/v1/sessions/:id/dispute` | Report a problem, from the start until the session is completed. The credits stay held until an administrator decides. |
| `POST /api/v1/sessions/:id/video/join` | Enter the video class of a session (see [docs/VIDEO_CLASSES.md](docs/VIDEO_CLASSES.md)) |

**Rules:**
- **Requests:** pending → accepted / rejected / cancelled, and nothing else.
- **Sessions:** scheduled → completed / cancelled. With a reported problem, only an administrator's decision completes or cancels it.
- **Limits:** one pending request per student, recipient and skill (database-enforced), and at most 20 pending sent requests.
- **No double-booking:** a student can never have two overlapping scheduled sessions, in any role. This is checked in a locked transaction *and* by a database trigger; a conflict answers `409 SESSION_CONFLICT`.
- **Visibility:** the recipient must be a visible, active, verified student. Hidden students may still send requests, and the recipient then sees their public card.
- **More detail:** see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#learning-requests-and-sessions-phase-8).

## Chat API (Phase 9)

Students linked by a pending/accepted learning request or a scheduled/completed session can chat. When the link ends, the conversation stays readable but becomes read-only.

| Method & path / event | What it does |
|---|---|
| `GET /api/v1/conversations` | My conversations (other student's public card, last message, unread count, `canSend`) |
| `GET /api/v1/conversations/unread-count` | Unread totals for badges |
| `POST /api/v1/conversations` | Open (or get) the single conversation with a linked student |
| `GET /api/v1/conversations/:id/messages?beforeSeq=\|afterSeq=` | History, 30 per page, oldest first; `afterSeq` recovers messages after a reconnect |
| `POST /api/v1/conversations/:id/messages` · `/read` | Send (HTTP alternative) · mark read |
| Socket.IO `/chat` | Handshake `auth: { token }`. Client events `message:send` and `conversation:read` (with acknowledgements); server events `message:new`, `conversation:read` and `chat:error`. |

**Guarantees:**
- **Ordering:** gap-free per-conversation sequence numbers, allocated under a row lock and checked by the database at commit. Messages are append-only.
- **Retries:** reusing a `clientMessageId` returns the stored message.
- **Read receipts:** move forward only.
- **Limits:** 2,000 characters per message, 20 messages per 10 s, 5 connections per user.

The full protocol is in [docs/CHAT_API.md](docs/CHAT_API.md).

## Notifications API (Phase 10)

Notifications for learning requests, sessions, reminders and chat messages. The endpoints, rules, background jobs and Firebase setup are in [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md).

## Credits and reviews API (Phase 11)

An hour of learning costs 1 credit, and other lengths cost their share (30 minutes: 0.5). Every student starts with 10 credits after verifying their email.

| Method & path | What it does |
|---|---|
| `GET /api/v1/credits` | Your available and held credits, and the price per hour |
| `GET /api/v1/credits/transactions` | Your credit history, newest first, in pages |
| `POST /api/v1/sessions/:id/review` | Review the other student after a completed session, once |
| `GET /api/v1/profiles/:userId/reviews` | A student's reviews, with average and total |

**What happens to the credits:**

| When | Learner | Teacher |
|---|---|---|
| The teacher accepts the request | The price is held | – |
| The session completes | Pays the held price | Gets all of it |
| The teacher cancels, or the learner does more than 24 hours before the start | Gets everything back | Gets nothing |
| The learner cancels later than that | Gets half back | Gets half |
| Someone reports a problem | Stays held until the decision | – |

Credits are never edited. Every movement is a new row, and the database itself refuses rows that don't match the session. Details: [docs/phase-11/CREDITS.md](docs/phase-11/CREDITS.md), [SESSION_RULES.md](docs/phase-11/SESSION_RULES.md) and [REVIEWS.md](docs/phase-11/REVIEWS.md).

## Admin API (Phase 12)

Administrators only; students get `403`. The dashboard uses these endpoints.

| Method & path | What it does |
|---|---|
| `POST /api/v1/auth/web/login` · `/refresh` · `/logout` | Dashboard sign-in with an HttpOnly cookie. A session ends after 8 hours. |
| `GET /api/v1/admin/disputes` | Reported problems, open or resolved |
| `GET /api/v1/admin/disputes/:sessionId` | One problem: the reason, both students, the credits and what each decision would pay |
| `POST /api/v1/admin/disputes/:sessionId/resolve` | Decide once: full refund, half and half, or pay the teacher. Both students see the decision and the public note. |

Every decision is stored with an audit entry. Details: [docs/phase-12/ADMIN_WEB_AUTH.md](docs/phase-12/ADMIN_WEB_AUTH.md) and [ADMIN_DASHBOARD.md](docs/phase-12/ADMIN_DASHBOARD.md).

### Demo data

`npm run db:seed` creates fictional data only. Every domain uses the reserved `.example` top-level domain, so it can never reach a real person or university.

| What | Count | Examples |
|---|---|---|
| Universities | 4 (1 inactive) | Northbridge University (NBU), Eastlake Institute of Technology (EIT), Riverside College of Arts (RCA) |
| Email domains | 5 (1 retired) | `northbridge.example` (accepts sub-domains), `students.eastlake-tech.example` |
| Skill categories / skills | 7 / 26 | Programming & Tech → Python, Flutter Development … |
| Accounts | 6 | `admin@skillsphere.example` (admin), `maya.fernandes@student.northbridge.example`, `sara.lindqvist@riverside-arts.example`, … (one is still pending verification) |

Demo accounts use the password in `SEED_USER_PASSWORD` in `apps/backend/.env`. It's never printed and is only stored as an Argon2id hash. During Phase 3 testing an extra verified account, `demo.student@student.northbridge.example` (same password), was created through the real registration flow.

## Time zones

- **Storage:** all timestamps are stored and exchanged as **UTC instants** (`…Z` in the API), and every database session runs in UTC, through `createPgAdapter()`.
- **Display:** the app shows times in the phone's time zone. A student in Bangladesh sees 10:00Z as 16:00.
- **Sessions:** a session also stores its agreed IANA time zone.
- **Details:** see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#time-zones).

## Backend commands (`apps/backend`)

| Command | What it does |
|---|---|
| `npm run start:dev` | Run the API with auto-reload |
| `npm run build` / `npm run start:prod` | Compile to `dist/` / run the compiled build |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests against the real local database |
| `npm run test:cov` | Unit tests with a coverage report |
| `npm run typecheck` | TypeScript type check |
| `npm run lint` | Lint (oxlint, type-aware) |
| `npm run format` | Format code (Prettier) |
| `npm run prisma:generate` | Regenerate the Prisma client after editing `schema.prisma` |
| `npm run prisma:validate` | Check `schema.prisma` for errors |
| `npm run prisma:migrate:create -- --name <change>` | Write a new migration SQL file for review (does **not** touch the database) |
| `npm run prisma:deploy` | Apply pending migrations (never resets or deletes data) |
| `npm run prisma:status` | Show the database migration status (read-only) |
| `npm run db:seed` | Add the demo data (only creates missing rows) |
| `npm run demo:seed` / `demo:start` / `demo:reset` | Separate demo environment with active students (see [docs/DEMO.md](docs/DEMO.md)) |
| `npm run prisma:studio` | Browse the database in a web UI |

## Mobile app (`apps/mobile`)

Flutter 3.50 · Riverpod 3 · GoRouter 18 · Dio 5 · Flutter Secure Storage 11 · Material via `material_ui` (Flutter 3.47+).

- **Phase 4:** networking, secure token storage, safe token refresh, auth state and route protection.
- **Phase 5:** the complete sign-in experience. It covers login, registration, email verification (link or code), forgot and reset password, and sign-out, all against the real backend.
- **Phase 6:** student profiles and skills. Students can view and edit their profile and preview how others see it. They can manage the skills they teach and want to learn: search the catalogue, filter by category, set a level, add, edit or remove. Categories and skills always come from the backend.
- **Phase 7:** discovery. Students get suggestions with plain-language reasons (including two-way skill exchanges) and can search students by name or skill (debounced). They can filter by skill, teach/learn, category, minimum level and university, sort, load more, and open public profiles.
- **Phase 8:** learning requests and sessions:
  - "Request to learn" from a public profile: pick one of their skills, a date, time, duration, place and message, confirm, send;
  - received and sent request lists with accept, decline and cancel;
  - My sessions (upcoming, completed, cancelled) and session details;
  - rescheduling by proposal and confirmation;
  - cancellation and completion;
  - Home shows the next session and new requests.
- **Phase 9:** real-time chat:
  - Messages list (last message, time, unread count) and a chat screen with day separators and Sent / Seen ticks;
  - live delivery over Socket.IO, with an HTTP fallback and duplicate-safe retries;
  - read receipts that update live, an unread badge on Home and a connection banner;
  - missed messages recovered after reconnecting or resuming the app;
  - "Message" buttons on student profiles, learning requests and sessions.
- **Phase 10:** notifications: a bell with the unread count on Home, and a notification centre that updates live and opens the related request, session or chat.
- **Phase 11:** available and held credits, credit history, prices before booking, confirming a finished session, reporting a problem, and reviews.
- **Phase 11.5:** video classes: join from the session screen, microphone and camera controls, loudspeaker or headset, and reconnecting.
- **Phase 12:** the administrator's decision on a reported problem, with the exact credits, on the session screen.

```powershell
cd apps\mobile
flutter pub get
copy env\dev.example.json env\dev.json          # optional: your local API address (git-ignored)
flutter emulators --launch SkillSphere_Pixel_8
flutter run --dart-define-from-file=env/dev.json  # without it: http://10.0.2.2:3000/api/v1
```

| Command | What it does |
|---|---|
| `flutter test` | Unit and widget tests (fake network and storage; no backend needed) |
| `flutter test integration_test/auth_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json` | Real end-to-end auth flow on the emulator. Needs the backend and Mailpit running. Creates one fictional test account per run. |
| `flutter test integration_test/profile_skills_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json` | Real end-to-end profile and skills flow on the emulator (same prerequisites). Creates one fictional test account per run and changes only that account. |
| `flutter test integration_test/discovery_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json` | Real end-to-end discovery and matching flow on the emulator (same prerequisites). Creates one fictional test account per run; other students are only read. |
| `flutter test integration_test/booking_flow_test.dart -d emulator-5554 --dart-define-from-file=env/dev.example.json` | Real end-to-end booking flow with two fresh fictional accounts: request, accept, overlap refusal, reschedule, cancel, complete. Takes about 20 minutes, because it waits for a short session to end before marking it completed. |
| `flutter analyze` | Static analysis |
| `dart format lib test` | Format code |
| `flutter build apk --debug --dart-define-from-file=env/dev.json` | Debug APK |

The emulator reaches the backend on your PC at `10.0.2.2`. See [docs/SETUP.md](docs/SETUP.md#6-mobile-app-appsmobile) for real phones.

## Admin dashboard (`apps/admin`)

```powershell
cd apps\admin
npm ci
npm run dev -- --hostname 127.0.0.1   # http://localhost:3001, this computer only
```

Start the backend first and use Chrome or Edge. Commands and security rules: [apps/admin/README.md](apps/admin/README.md).

## Tests

| Part | Command | Last result |
|---|---|---|
| Mobile app | `flutter test` in `apps/mobile` | 496 passed (2026-12-13) |
| Backend, unit | `npm test` in `apps/backend` | 655 passed, 4 skipped (2026-12-13) |
| Backend, API with a real PostgreSQL and Redis | `npm run test:e2e` in `apps/backend` | 495 passed, 2 skipped (2026-12-12) |
| Admin dashboard | `npm test` in `apps/admin` | 304 passed (2026-12-13) |

- The skipped tests cover special cases, such as the app before credits existed.
- The API tests need databases with all migrations applied. The run above used temporary ones.
- [GitHub Actions](https://github.com/AdritaBiswas22/skillsphere_app_dev/actions) repeats the mobile tests for every change, and builds and starts the app in an iPhone simulator.
- The release APK was tried with the online backend on two real phones (vivo, Android 15, and Redmi Note 15, Android 16), including a video call between them. Registration, email verification and password reset were tried online with a real university inbox.

## Known issues

- The online backend runs on a free plan: after a quiet time, the first request can take about a minute.
- Online, these parts are still missing: session reminders, push notifications and the admin dashboard. Reminders and the dashboard work on a local installation; push also needs a Firebase project.
- The link in an email does not open the app yet. Use the code below the link instead.
- The iPhone version was built and started in a simulator only. It has not been tried on a real iPhone.
- Not tested yet: a Bluetooth headset in a video class, and a third device trying to enter a class ([docs/VIDEO_DEVICE_TESTS.md](docs/VIDEO_DEVICE_TESTS.md)).

## Future plans

- Put the missing parts above online.
- Show the last loaded lists when there is no internet.
- Publish the app in the Google Play Store. The icon, feature graphic and screenshots are ready in [docs/store](docs/store).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) – how the pieces fit together
- [docs/SETUP.md](docs/SETUP.md) – Windows development environment setup
- [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md) – roadmap and progress checklist
- [docs/CHAT_API.md](docs/CHAT_API.md) – chat REST endpoints and Socket.IO protocol
- [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md) – notifications, background jobs and push setup
- [docs/VIDEO_CLASSES.md](docs/VIDEO_CLASSES.md) – video classes: joining rules, security and settings
- [docs/phase-11/](docs/phase-11/) – credits, session rules and reviews
- [docs/phase-12/](docs/phase-12/) – admin dashboard, dispute decisions and the launch
- [docs/DEMO.md](docs/DEMO.md) – how to start and show the demo

## Security

Secrets (database passwords, JWT secrets, API keys) live only in git-ignored `.env` files. Each app ships a `.env.example` with placeholder values. Never commit a real `.env`.

## Team

| Member | Area, as divided by the team |
|---|---|
| [@arpita1-1](https://github.com/arpita1-1) | Mobile app: foundation, sign-in screens, navigation, profiles, skills, search and matching screens |
| [@AdritaBiswas22](https://github.com/AdritaBiswas22) | Mobile app: requests, booking, sessions, chat, notifications, credits, reviews, video. Admin dashboard |
| [@hrittikadutta85-gif](https://github.com/hrittikadutta85-gif) | Backend: foundation, authentication, email verification, user, university, profile and skill APIs, security |
| [@Atanu-dewanjee](https://github.com/Atanu-dewanjee) | Backend: matching, requests, sessions, real-time chat, notifications, credits, reviews, disputes, video |

This table describes areas of responsibility. Authorship of the code is recorded in the Git history.

## Open-source software

SkillSphere uses these packages, each under its own license. The complete lists are in `apps/mobile/pubspec.yaml`, `apps/backend/package.json` and `apps/admin/package.json`.

| License | Packages |
|---|---|
| MIT | flutter_riverpod, dio, socket_io_client, NestJS, @node-rs/argon2, BullMQ, ioredis, Socket.IO, Zod, Helmet, Next.js, React, Tailwind CSS |
| MIT-0 | Nodemailer |
| BSD-3-Clause | Flutter, material_ui, go_router, flutter_secure_storage, firebase_core, firebase_messaging |
| Apache-2.0 | image_picker, livekit_client, livekit-server-sdk, Prisma, sharp, RxJS, firebase-admin, Material Icons |
| ISC | Lucide icons |

AI tools helped with the development, which the course allows.
