# SkillSphere – Chat API (Phase 9)

Real-time chat between two students. The HTTP endpoints are documented in Swagger (`/api/docs`, tag **Chat**). This page also covers the Socket.IO protocol, which Swagger can't describe.

## Who can chat

Two students may send **new** messages while they are linked by:
- a learning request that is **pending** or **accepted** (in either direction), or
- a learning session that is **scheduled** or **completed** (in either role).

Both accounts must also be able to take part (student role, active, verified email). Hiding your profile from discovery doesn't affect chat with students you're already linked to.

When the link ends, for example when a pending request is rejected or cancelled, the conversation becomes **read-only**:
- history stays visible;
- `canSend` is `false`;
- sending answers `403 CONVERSATION_READ_ONLY`.

Note: Phase 8 keeps a request `ACCEPTED` when its session is cancelled, so an accepted request keeps chat open.

The rule is checked by the backend on every send. It lives in one place: `apps/backend/src/modules/chat/chat-eligibility.ts`.

There is **one conversation per pair of students**. It is stored as an ordered pair `(user_low_id < user_high_id)` with a unique index, so two simultaneous "open" calls still create only one.

## HTTP endpoints (`/api/v1`, sign-in required)

| Method & path | What it does |
|---|---|
| `GET /conversations?page=&pageSize=` | My conversations that have messages, most recent first. Each has the other student's **public card**, `lastMessage`, `unreadCount`, both read watermarks and `canSend`. |
| `GET /conversations/unread-count` | `{ conversations, messages }`, for badges |
| `POST /conversations` `{ participantId }` | Open (or get) the conversation with a linked student. `403 CHAT_NOT_ALLOWED` for unknown, unrelated or unavailable students: one answer for all, so nobody can probe ids. `400 CANNOT_CHAT_WITH_SELF`. |
| `GET /conversations/:id` | One conversation |
| `GET /conversations/:id/messages` | History, max **30** per page, always **oldest first**: no cursor = latest page; `beforeSeq=N` = older page; `afterSeq=N` = newer messages (catch-up). `hasMore` tells whether to continue. |
| `POST /conversations/:id/messages` `{ body, clientMessageId }` | Send over HTTP (same rules as the socket event). `201 { message, duplicate }`. |
| `POST /conversations/:id/read` `{ seq }` | Mark read up to `seq` (capped at the latest message) |

Other students' conversations answer `404 CONVERSATION_NOT_FOUND`, the same as a missing id. Error bodies use the standard API shape `{ statusCode, error, code?, message, path, timestamp }`.

## Socket.IO

| | |
|---|---|
| URL | `http(s)://<server>/chat` (Socket.IO v4, default path `/socket.io`, namespace `/chat`) |
| Authentication | Handshake `auth: { token: '<access token>' }` (a `Bearer ` prefix is accepted). Tokens in the URL are **not** accepted. |
| Identity | Always the user of the verified token. Payloads can't name a sender (unknown fields are rejected). |
| Rooms | The server puts each socket in `user:<its user id>`. Clients can't join rooms. |
| Limits | Max **5** open connections per user. Max packet 16 KB. |

```js
const socket = io(`${server}/chat`, { auth: { token: accessToken }, transports: ['websocket'] });
socket.on('connect_error', (err) => console.log(err.data.code)); // e.g. ACCESS_TOKEN_EXPIRED
```

### Handshake errors (`connect_error`, `err.data = { code, message }`)

| Code | Meaning / what the app should do |
|---|---|
| `AUTH_REQUIRED` | No token sent |
| `INVALID_ACCESS_TOKEN` | Bad or forged token: sign in again |
| `ACCESS_TOKEN_EXPIRED` | Refresh the access token, then reconnect |
| `SESSION_REVOKED` | Logged out, password reset, or account no longer active: sign in again |
| `TOO_MANY_CONNECTIONS` | 5 sockets already open for this user |
| `INTERNAL_ERROR` | Server problem; retry later |

### Session checks while connected

- **Every event** re-checks that the login session is still active, the same check the REST guard runs.
- **When the access token expires**, or an event finds the session ended, the server:
  1. emits `chat:error { code, message }`;
  2. disconnects.
- Socket.IO doesn't reconnect automatically after a server-side disconnect. The app refreshes its token (or signs in again) and connects again.

### Events

| Direction | Event | Payload | Acknowledgement |
|---|---|---|---|
| client → server | `message:send` | `{ conversationId, body, clientMessageId }` | `{ ok: true, message, duplicate }` |
| client → server | `conversation:read` | `{ conversationId, seq }` | `{ ok: true, read: { conversationId, lastReadSeq, lastSeq, unreadCount } }` |
| server → client | `message:new` | `{ message, conversation: { id, lastSeq, lastMessageAt, unreadCount } }` | – |
| server → client | `conversation:read` | `{ conversationId, userId, lastReadSeq }` | – |
| server → client | `chat:error` | `{ code, message }`, sent just before the server closes the socket | – |
| server → client | `bookings:changed` | `{}`: another student changed one of your learning requests or sessions, so load them again | – |
| server → client | `notification:new` | A new notification (see [NOTIFICATIONS.md](NOTIFICATIONS.md)) | – |

**Who receives what:**
- **`message:new`** goes to every socket of both participants **except the socket that sent it**, which gets the acknowledgement instead. HTTP sends reach all sockets of both students. `unreadCount` is computed for each recipient.
- **`conversation:read`** goes to the other participant (their messages are now **seen**) and to the reader's other devices. It is only sent when the watermark actually moved. Sending a message moves the sender's watermark to that message, so every successful (non-duplicate) send is followed by `conversation:read` for the sender (after `message:new`, never for a failed send or a retry, and not to the sending socket).

**Failed acknowledgements:** `{ ok: false, error: { statusCode, code, message, retryAfterMs? } }`.
- `message` may be a list (validation).
- Unexpected server errors are always `500 INTERNAL_ERROR` with a generic message. Details and stack traces only go to the server log.

| Code | Status | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Payload not an object, unknown fields, bad UUIDs, blank / too long / control characters |
| `CONVERSATION_NOT_FOUND` | 404 | Not your conversation, or it doesn't exist |
| `CONVERSATION_READ_ONLY` | 403 | No active link any more |
| `CLIENT_MESSAGE_ID_CONFLICT` | 409 | You used this `clientMessageId` in another conversation |
| `RATE_LIMITED` | 429 | More than 20 messages per 10 s (or 60 read events per 10 s); see `retryAfterMs` |
| `SESSION_REVOKED` / `ACCESS_TOKEN_EXPIRED` | 401 | Followed by `chat:error` and a disconnect |
| `INTERNAL_ERROR` | 500 | Anything unexpected |

### The message object

```json
{
  "id": "0193…", "conversationId": "0193…", "seq": 42,
  "senderId": "0193…", "body": "See you Thursday!",
  "clientMessageId": "8f1c…",
  "createdAt": "2026-12-02T10:15:30.123Z",
  "status": "SENT"
}
```

- `clientMessageId` and `status` are only filled on **your own** messages (otherwise `null`).
- `createdAt` is the server's clock. Clients can't set it.

## Rules and guarantees

- **Body:**
  - plain text, line endings normalised and ends trimmed, inner line breaks kept;
  - **1–2,000 characters**, counted like PostgreSQL (an emoji counts as one);
  - control characters other than line breaks and tabs are rejected.
- **Rate limit:** 20 send attempts per 10 seconds per user, over HTTP and socket together. It is in-memory, so it moves to Redis when the API runs on several servers.
- **Ordering:** each message gets the next `seq` of its conversation (1, 2, 3 …, no gaps), in one transaction:
  1. `UPDATE conversations SET last_seq = last_seq + 1 …`: the row lock makes concurrent senders queue up;
  2. `INSERT` the message with exactly that number;
  3. `COMMIT`: a deferred database check confirms every allocated number has its message.

  Any failure rolls back both steps. Database triggers make messages **append-only**: no UPDATE, DELETE or TRUNCATE.
- **Retries / duplicates:** the app creates a UUID `clientMessageId` once per message and reuses it for every retry. The server returns the stored original (`duplicate: true`) instead of creating a second message, even if both attempts arrive at the same moment. The unique index is `(sender_id, client_message_id)`.
- **Read receipts:**
  - Each participant has a read watermark (`myLastReadSeq` / `otherLastReadSeq`). It only moves forward and never past the latest message; both rules are database-enforced.
  - Sending a message moves your own watermark to it.
  - Your message is **SEEN** when `seq <= otherLastReadSeq`, otherwise **SENT**.
  - Unread = `lastSeq − myLastReadSeq`.
- **Reconnect / recovery:**
  1. Remember the highest `seq` you have per conversation.
  2. After reconnecting, call `GET /conversations/:id/messages?afterSeq=<that seq>`; repeat while `hasMore` is true.
  3. Re-send unacknowledged messages with their **original** `clientMessageId`.
- **Timestamps:**
  - `createdAt` is the server's clock, stored as a UTC instant. The message and the conversation's `lastMessageAt` share one timestamp.
  - Clients display it in the phone's time zone.
  - Every database session runs in UTC (see "Time zones" in [ARCHITECTURE.md](ARCHITECTURE.md)).

## Out of scope for Phase 9

Typing indicators, attachments, editing, deleting, blocking and reporting. Notifications were added in Phase 10.
