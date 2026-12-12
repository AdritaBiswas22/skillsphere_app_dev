# Demo environment

A separate database, `skillsphere_demo`, with 18 fictional students in Bangladesh who book sessions, chat and get notifications. Use it to show the app without touching `skillsphere_dev` or `skillsphere_test`.

## Start

Stop any other SkillSphere backend first (both use port 3000), then run:

```powershell
powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\start-demo.ps1
```

The first run creates the database and the students. Redis starts in its own window if needed. The backend is reachable from this computer and its emulator only. Press Ctrl+C to stop it.

The app signs you out when the backend changes to another database. Sign in with a demo account:

| Student | Email |
|---|---|
| Maliha Rahman (most activity) | `maliha.rahman@shapla.example` |
| Sadia Afrin | `sadia.afrin@krishnachura-arts.example` |
| Tanvir Hasan | `tanvir.hasan@eastdelta-demo.example` |

All demo accounts use the password in `SEED_USER_PASSWORD` (`apps/backend/.env`).

## Reset

Dates are set when the data is created, so reset before a presentation. Stop the demo backend, then:

```powershell
cd C:\dev\skillsphere\apps\backend
npm run demo:reset
```

Type `skillsphere_demo` to confirm. Everything in the demo database is deleted and created again.

## What is real

- **East Delta University** is a real university. Its four demo students are made up and say so in their profile.
- The other universities are fictional and have "(fictional)" in their name.
- All portraits are AI-generated: see [DEMO_PORTRAITS.md](DEMO_PORTRAITS.md). The API serves them from `apps/backend/demo/portraits`.

## Safety

The scripts in `apps/backend/prisma/demo` always use the database name `skillsphere_demo`, whatever `.env` says. Before every change they check the connected database's name, a marker stored on it, and that it runs on this computer. Otherwise they stop. They never run in production.
