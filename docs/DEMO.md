# Demo environment

A separate database, `skillsphere_demo`, with 18 fictional students in Bangladesh who book sessions, chat and get notifications. Use it to show the app without touching `skillsphere_dev` or `skillsphere_test`. Since 2026-12-12 it also has learning credits, reviews and the admin's dispute decisions.

## Start

Open four PowerShell windows and leave them open. Press Ctrl+C in a window to stop that part.

| Window | Commands | Ready when |
|---|---|---|
| 1. Redis | `powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\start-redis.ps1` | It waits for connections on port 6379 |
| 2. Mailpit | `powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\start-mailpit.ps1` | http://localhost:8025 opens |
| 3. Backend | `cd C:\dev\skillsphere\apps\backend`, then `npm.cmd run demo:start` | It prints `API ready at http://localhost:3000/api/v1` |
| 4. Dashboard | `cd C:\dev\skillsphere\apps\admin`, then `npm.cmd run dev -- --hostname 127.0.0.1` | http://localhost:3001 opens in Chrome or Edge |

- Don't use `npm run start:dev` for the demo. It uses the database in `.env`, not the demo database.
- Keep `--hostname 127.0.0.1`. Without it, other devices on the Wi-Fi can reach the dashboard.
- Video classes need internet access and the LiveKit settings in `apps/backend/.env`.
- On a new computer, run `npm run demo:seed` in `apps/backend` once before window 3. It creates the database and the students.

## Connect the phones

Connect each phone with a USB cable (USB debugging on). Then, for each phone:

```powershell
adb devices                                      # shows the phone ids
adb -s <phone id> reverse tcp:3000 tcp:3000      # the app reaches the backend
```

Repeat the second command after unplugging a phone or restarting it or the computer. The app must be built with the matching address:

```powershell
cd C:\dev\skillsphere\apps\mobile
flutter build apk --debug --dart-define=API_BASE_URL=http://localhost:3000/api/v1
adb -s <phone id> install -r build\app\outputs\flutter-apk\app-debug.apk
```

Without `--dart-define` the app only works in the emulator.

## Accounts

| Student | Email |
|---|---|
| Maliha Rahman (most activity) | `maliha.rahman@shapla.example` |
| Sadia Afrin | `sadia.afrin@krishnachura-arts.example` |
| Tanvir Hasan | `tanvir.hasan@eastdelta-demo.example` |

The demo students use the password in `SEED_USER_PASSWORD` (`apps/backend/.env`). The administrator, `admin@skillsphere.example`, has its own password, which is not stored in the project.

## What to show

1. The learner finds a student, sees the price and sends a request.
2. The teacher accepts. The price moves from the learner's available credits to held.
3. Both open the session and join the video class.
4. The learner leaves the call and reports a problem. The credits stay held.
5. The administrator opens the problem in the dashboard, sees what each decision would pay, and decides.
6. Both students get a notification. Tapping it opens the session with the decision and the credits.

Book a session that starts soon: the class opens 15 minutes before the start, and a problem can only be reported after it.

## Reset

**Don't reset shortly before a presentation.** A reset deletes everything in the demo database, including the accounts and sessions you added, and the administrator gets the password from `SEED_USER_PASSWORD` again. Change that password before you show the dashboard.

Stop the backend, then:

```powershell
cd C:\dev\skillsphere\apps\backend
npm run demo:reset
```

Type `skillsphere_demo` to confirm.

## What is real

- **East Delta University** is a real university. Its four demo students are made up and say so in their profile.
- The other universities are fictional and have "(fictional)" in their name.
- All portraits are AI-generated: see [DEMO_PORTRAITS.md](DEMO_PORTRAITS.md). The API serves them from `apps/backend/demo/portraits`.

## Safety

The scripts in `apps/backend/prisma/demo` always use the database name `skillsphere_demo`, whatever `.env` says. Before every change they check the connected database's name, a marker stored on it, and that it runs on this computer. Otherwise they stop. They never run in production.
