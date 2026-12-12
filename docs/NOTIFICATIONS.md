# Notifications and background jobs (Phase 10)

Students are notified about learning requests, sessions and chat messages. Three parts work together, and each later one is optional:

| Part | Needs | What it adds |
|---|---|---|
| In-app notifications | nothing extra | Notification centre, unread badge, live updates |
| Background jobs | Redis (`REDIS_URL`) | Session reminders, push delivery with retries |
| Push notifications | Redis and a Firebase project | Notifications on the phone while the app is closed |

## Who is notified

The student who acts is never notified about their own action.

| Type | Sent when | To | Opens |
|---|---|---|---|
| `LEARNING_REQUEST_RECEIVED` | A request is sent | Recipient | Request |
| `LEARNING_REQUEST_ACCEPTED` | It is accepted | Requester | Request |
| `SESSION_BOOKED` | It is accepted (this books the session) | Requester | Session |
| `LEARNING_REQUEST_DECLINED` | It is declined | Requester | Request |
| `SESSION_CANCELLED` | A participant cancels | The other participant | Session |
| `SESSION_RESCHEDULE` | A new time is proposed | The other participant | Session |
| `SESSION_RESCHEDULE` | It is accepted or declined | The student who proposed it | Session |
| `SESSION_COMPLETION` | A participant confirms that the session took place (after the Phase 11 launch) | The other participant | Session |
| `SESSION_COMPLETION` | It is completed automatically (after the launch) | Both participants | Session |
| `SESSION_DISPUTE` | A problem is reported (after the launch); never with the reason | The other participant | Session |
| `SESSION_REMINDER` | 24 hours, 1 hour and 15 minutes before the start | Both participants | Session |
| `CHAT_MESSAGE` | A message arrives | The other participant | Conversation |

- **No duplicates:** each event has a key that is unique per student in the database.
- **Chat:** a conversation has one notification, updated by newer messages. Reading or answering the chat marks it as read.
- **Accepting a request** creates two entries, but only `SESSION_BOOKED` is pushed to the phone.
- **Cancelling** a session that cost credits also tells the recipient how many credits they got.
- **New times** are written in the recipient's profile time zone. Withdrawing a proposal doesn't notify anyone. A session with a new agreed time gets new reminders.
- A notification that fails never makes the booking or message fail.

## API

All endpoints need sign-in and only ever touch your own notifications. Another student's id answers `404`, like a missing one.

| Method & path (`/api/v1`) | What it does |
|---|---|
| `GET /notifications?page=&pageSize=` | History, newest first: `{ items, page, pageSize, total, totalPages }` |
| `GET /notifications/unread-count` | `{ unread }` |
| `PATCH /notifications/:id/read` | Mark one as read (`204`) |
| `PATCH /notifications/read-all` | Mark all as read (`204`) |
| `DELETE /notifications/:id` | Delete one (`204`) |
| `POST /notifications/devices` | Receive push on this phone: `{ token, platform: ANDROID \| IOS }` (`204`). `token` is the app's Firebase installation ID. |

An item is `{ id, type, title, body, entityId, isRead, createdAt }`. `entityId` is the request, session or conversation to open.

The existing Socket.IO connection (`/chat`) also sends `notification:new` with the item, so the app updates without polling.

When another student changes one of your requests or sessions, the same connection sends `bookings:changed`, and every open screen with requests or sessions reloads (Home, lists and details). This also covers changes without a notification: a withdrawn request or proposal. The event carries no data: the app loads what it may see through the normal API.

## Background jobs

BullMQ runs inside the API process. Queue names start with `skillsphere-<database name>`, so databases never share jobs.

- **Reminders** are delayed jobs based on the session's UTC start time. When one is due, it checks the session again: cancelled, moved and started sessions get no reminder. Every 10 minutes, missing reminder jobs are restored (for example after Redis lost its data).
- **Late reminders** (the backend was off) tell the real time left. The 24-hour reminder is dropped when 2 hours or less are left, because the 1-hour one follows. In the same way, the 1-hour reminder is dropped when 15 minutes or less are left.
- **The 15-minute reminder** has the title "Upcoming video class" if LiveKit is set up.
- **Failed reminders** are tried up to 10 times over about 40 minutes. Data the database will never accept is not tried again. Each student gets a reminder once, however often its job runs.
- **Push** jobs retry only the phones that failed, and drop phones Firebase reports as gone.
- **Signing out** stops push to that phone at once.
- **Without Redis** the API works normally, without reminders and push.

Start Redis locally (127.0.0.1 only):

```powershell
powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\start-redis.ps1
```

Then set `REDIS_URL=redis://127.0.0.1:6379` in `apps/backend/.env` and restart the backend.

## Turning on push notifications

Firebase Cloud Messaging is free. Until these steps are done, push is off and everything else works.

1. At https://console.firebase.google.com create a project (the free Spark plan; Google Analytics isn't needed).
2. Add an **Android app** with the package name `com.adritabiswas.skillsphere`. Download `google-services.json` into `apps/mobile/android/app/`, then rebuild the app.
3. In **Project settings → Service accounts**, choose **Generate new private key**. Save the file **outside the project folder**.
4. In `apps/backend/.env`, set `FIREBASE_SERVICE_ACCOUNT_FILE` to the full path of that file, and restart the backend. The log then says `Push notifications are on`.

The service-account key is a secret: never commit it, send it or paste it into a chat. Git already ignores `google-services.json` and `service-account*.json`.

iPhones also need an Apple developer account (paid) and a Mac, so iOS push is not set up.

## Code

- **Backend:** `apps/backend/src/modules/notifications`. `notification-events.ts` holds every trigger and text.
- **App:** `apps/mobile/lib/features/notifications`.
- **Tests:** `notifications.spec.ts`, `test/notifications.e2e-spec.ts` (needs Redis running) and `apps/mobile/test/features/notifications`.
