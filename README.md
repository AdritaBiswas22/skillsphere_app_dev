# SkillSphere

**A multi-university skill exchange and peer mentorship app.** Learn from peers. Share what you know. Grow together.

![SkillSphere: the home, discover and chat screens](docs/screenshots/banner.png)

[![Mobile app](https://github.com/AdritaBiswas22/skillsphere_app_dev/actions/workflows/mobile.yml/badge.svg)](https://github.com/AdritaBiswas22/skillsphere_app_dev/actions/workflows/mobile.yml)

| | |
|---|---|
| **Download for Android** | [SkillSphere 1.0.2 (signed release APK)](https://github.com/AdritaBiswas22/skillsphere_app_dev/releases/download/v1.0.2/SkillSphere-1.0.2-release.apk) · [all releases](https://github.com/AdritaBiswas22/skillsphere_app_dev/releases) |
| **Design** | [Figma: SkillSphere UI Design](https://www.figma.com/design/fcL6zTRyeiiRW6BdP4qUAP/SkillSphere-UI-Design) |
| **Online backend** | [Health check](https://skillsphere-app-dev.onrender.com/api/v1/health) |
| **Course** | CSE 464 Mobile App Development, East Delta University, Fall 2026 |

Students list the skills they can teach and the skills they want to learn, discover matching students across universities, send learning requests that book sessions, chat in real time and meet in video classes inside the app. Learning pays with credits that students earn by teaching, finished sessions can be reviewed, and an administrator settles reported problems in a web dashboard.

## Features

- **Account:** registration with a university email, email verification, sign-in that survives closing the app, password reset by email
- **Profile and skills:** a picture from the camera or gallery, skills to teach and to learn
- **Discovery:** search, filters, and suggested students with the reason in plain words (rule-based, no AI)
- **Requests and sessions:** request, accept, decline, reschedule, cancel; no double-booking
- **Chat:** live messages with Sent / Seen ticks
- **Video classes:** one-to-one video and sound inside the app
- **Credits and reviews:** earn credits by teaching, spend them on learning, review finished sessions
- **Notifications:** a notification centre with live updates
- **Admin dashboard:** an administrator decides reported problems in the browser

The app supports light and dark mode, phones and tablets, portrait and landscape.

### Screens

| Sign in | Home | Discover | Student profile |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/01-sign-in-light.png" width="200" alt="Sign in"> | <img src="docs/screenshots/02-home-light.png" width="200" alt="Home"> | <img src="docs/screenshots/03-discover-light.png" width="200" alt="Discover"> | <img src="docs/screenshots/04-student-profile-light.png" width="200" alt="Student profile"> |

| Request to learn | Session | Chat | Credit history |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/05-request-to-learn-light.png" width="200" alt="Request to learn"> | <img src="docs/screenshots/06-session-light.png" width="200" alt="Session"> | <img src="docs/screenshots/07-chat-light.png" width="200" alt="Chat"> | <img src="docs/screenshots/08-credits-light.png" width="200" alt="Credit history"> |

<details>
<summary><b>More screens and dark mode</b></summary>

| Register | My skills | Notifications | My profile |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/09-register-light.png" width="200" alt="Register"> | <img src="docs/screenshots/11-my-skills-light.png" width="200" alt="My skills"> | <img src="docs/screenshots/10-notifications-light.png" width="200" alt="Notifications"> | <img src="docs/screenshots/13-my-profile-light.png" width="200" alt="My profile"> |

| Sign in | Home | Discover | Chat |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/01-sign-in-dark.png" width="200" alt="Sign in"> | <img src="docs/screenshots/02-home-dark.png" width="200" alt="Home"> | <img src="docs/screenshots/03-discover-dark.png" width="200" alt="Discover"> | <img src="docs/screenshots/07-chat-dark.png" width="200" alt="Chat"> |

</details>

All people in the pictures are fictional.

## Tech stack

| Part | Technologies |
|---|---|
| Mobile app | Flutter 3.50.1, Dart 3.14 |
| State management | Riverpod 3.5 |
| Key packages | GoRouter 18.1, Dio 5.11, flutter_secure_storage 11.2, socket_io_client 3.1, image_picker 1.2, livekit_client 2.14 |
| Backend | Node.js 24, NestJS 12, TypeScript 6, Prisma 7, Socket.IO |
| Database | PostgreSQL 19 |
| Admin dashboard | Next.js 16, React 19, Tailwind CSS 4 |
| Online services | Render (backend), Neon (database), Cloudinary (pictures), LiveKit (video), Brevo (email) |

## Architecture

```
Flutter app ─────────┐
                     ├── HTTPS / Socket.IO ──▶ NestJS backend ──▶ PostgreSQL
Admin dashboard ─────┘                              │
                                                    └──▶ Cloudinary, LiveKit, Brevo
```

```
skillsphere/
├── apps/
│   ├── mobile/lib/
│   │   ├── core/       Network, secure storage, routes, theme, errors
│   │   ├── features/   One folder per feature: data/, application/, presentation/
│   │   └── shared/     Widgets used by several features
│   ├── backend/        REST and Socket.IO API
│   └── admin/          Admin dashboard
├── docs/               Documentation, screenshots, Play Store pictures
└── scripts/            Helper scripts for local development
```

**State management:** the app uses Riverpod everywhere. Screens (`presentation/`) show the state, controllers (`application/`) hold it, and repositories (`data/`) call the API.

More: [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [development notes](docs/DEVELOPMENT.md)

## Getting started

To only try the app, install the APK from the top of this page. To run the project on a Windows computer, you need Flutter 3.50.1, Node.js 24.15 or newer and PostgreSQL 19 ([setup guide](docs/SETUP.md)).

**1. Get the code and create the local database**

```powershell
git clone https://github.com/AdritaBiswas22/skillsphere_app_dev.git skillsphere
cd skillsphere
powershell -ExecutionPolicy Bypass -File .\scripts\setup-database.ps1
```

**2. Start the backend**

```powershell
cd apps\backend
npm install
npm run prisma:deploy    # creates the tables
npm run db:seed          # adds fictional demo data
npm run start:dev        # http://localhost:3000/api/v1
```

**3. Start the app** in a second terminal, with an Android emulator running

```powershell
cd apps\mobile
flutter pub get
flutter run
```

**4. Start the dashboard** (optional)

```powershell
cd apps\admin
npm ci
npm run dev -- --hostname 127.0.0.1    # http://localhost:3001
```

**Firebase** is only needed for push notifications: see [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md). Passwords and keys belong in `.env` files, which Git ignores.

## Tests

| Part | Command | Result |
|---|---|---|
| Mobile app | `flutter test` in `apps/mobile` | 498 passed |
| Backend, unit | `npm test` in `apps/backend` | 655 passed, 4 skipped |
| Backend, API | `npm run test:e2e` in `apps/backend` | 495 passed, 2 skipped |
| Admin dashboard | `npm test` in `apps/admin` | 304 passed |

Last run: 12 and 13 December 2026. The app was also tried on two real Android phones with the online backend. [GitHub Actions](https://github.com/AdritaBiswas22/skillsphere_app_dev/actions) repeats the app tests for every change and starts the app in an iPhone simulator.

## Known issues

- The online backend sleeps when nobody uses it. The first request can then take about a minute.
- Session reminders, push notifications and the admin dashboard are not online yet.
- The link in an email does not open the app yet. Use the code below the link instead.
- The iPhone version was started in a simulator only, not on a real iPhone.

## Future plans

- Put the missing parts online
- Show saved data when there is no internet
- Add a Bangla interface
- Publish the app in the Google Play Store ([pictures are ready](docs/store))

## Team

| Member | Role | Responsibilities |
|---|---|---|
| Adrita Biswas<br>[@AdritaBiswas22](https://github.com/AdritaBiswas22) | Team Lead / Project Manager + Frontend Developer | Task planning, team and GitHub coordination. App screens for requests, booking, sessions, chat, notifications, reminders, credits, reviews, disputes and video. Admin dashboard (Next.js) |
| Arpita Majumder<br>[@arpita1-1](https://github.com/arpita1-1) | UI/UX Designer + Frontend Developer | UI/UX design and Figma prototype. App foundation, sign-in screens, navigation, profiles, skills, search, filters and matching screens. Contributes to state management and a consistent design |
| Hrittika Dutta<br>[@hrittikadutta85-gif](https://github.com/hrittikadutta85-gif) | Backend Developer | NestJS foundation, sign-in with JWT, university email verification. User, university, profile and skill APIs. Validation, database, security and API integration |
| Atanu Dewanjee<br>[@Atanu-dewanjee](https://github.com/Atanu-dewanjee) | Backend Developer + QA Engineer | Matching, request, booking and session APIs. Socket.IO chat, notifications, background jobs, credits, reviews, disputes, admin APIs and LiveKit. Contributes to API tests, integration tests and debugging |

## Open-source software

| License | Packages |
|---|---|
| MIT | flutter_riverpod, dio, socket_io_client, NestJS, @node-rs/argon2, BullMQ, ioredis, Socket.IO, Zod, Helmet, Next.js, React, Tailwind CSS |
| MIT-0 | Nodemailer |
| BSD-3-Clause | Flutter, material_ui, go_router, flutter_secure_storage, firebase_core, firebase_messaging |
| Apache-2.0 | image_picker, livekit_client, livekit-server-sdk, Prisma, sharp, RxJS, firebase-admin, Material Icons |
| ISC | Lucide icons |

AI tools helped with the development, which the course allows.
