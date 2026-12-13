# Backend API

All endpoints of the SkillSphere backend, by feature. While the backend runs on your computer, http://localhost:3000/api/docs shows the same endpoints with examples.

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

Errors use one format: `{ statusCode, error, code, message, path, timestamp }`. The `code` field (e.g. `EMAIL_NOT_VERIFIED`, `ACCESS_TOKEN_EXPIRED`, `REFRESH_TOKEN_REUSED`, `RATE_LIMITED`) tells the app what to do next. See [docs/ARCHITECTURE.md](ARCHITECTURE.md#authentication-phase-3).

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
| `POST /api/v1/sessions/:id/video/join` | Enter the video class of a session (see [docs/VIDEO_CLASSES.md](VIDEO_CLASSES.md)) |

**Rules:**
- **Requests:** pending → accepted / rejected / cancelled, and nothing else.
- **Sessions:** scheduled → completed / cancelled. With a reported problem, only an administrator's decision completes or cancels it.
- **Limits:** one pending request per student, recipient and skill (database-enforced), and at most 20 pending sent requests.
- **No double-booking:** a student can never have two overlapping scheduled sessions, in any role. This is checked in a locked transaction *and* by a database trigger; a conflict answers `409 SESSION_CONFLICT`.
- **Visibility:** the recipient must be a visible, active, verified student. Hidden students may still send requests, and the recipient then sees their public card.
- **More detail:** see [docs/ARCHITECTURE.md](ARCHITECTURE.md#learning-requests-and-sessions-phase-8).

## Chat API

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

The full protocol is in [docs/CHAT_API.md](CHAT_API.md).

## Notifications API

Notifications for learning requests, sessions, reminders and chat messages. The endpoints, rules, background jobs and Firebase setup are in [docs/NOTIFICATIONS.md](NOTIFICATIONS.md).

## Credits and reviews API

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

Credits are never edited. Every movement is a new row, and the database itself refuses rows that don't match the session. Details: [docs/phase-11/CREDITS.md](phase-11/CREDITS.md), [SESSION_RULES.md](phase-11/SESSION_RULES.md) and [REVIEWS.md](phase-11/REVIEWS.md).

## Admin API

Administrators only; students get `403`. The dashboard uses these endpoints.

| Method & path | What it does |
|---|---|
| `POST /api/v1/auth/web/login` · `/refresh` · `/logout` | Dashboard sign-in with an HttpOnly cookie. A session ends after 8 hours. |
| `GET /api/v1/admin/disputes` | Reported problems, open or resolved |
| `GET /api/v1/admin/disputes/:sessionId` | One problem: the reason, both students, the credits and what each decision would pay |
| `POST /api/v1/admin/disputes/:sessionId/resolve` | Decide once: full refund, half and half, or pay the teacher. Both students see the decision and the public note. |

Every decision is stored with an audit entry. Details: [docs/phase-12/ADMIN_WEB_AUTH.md](phase-12/ADMIN_WEB_AUTH.md) and [ADMIN_DASHBOARD.md](phase-12/ADMIN_DASHBOARD.md).
