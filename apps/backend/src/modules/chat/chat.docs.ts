/**
 * Swagger has no notation for WebSockets, so the Socket.IO protocol is
 * described in the "Chat" tag (Markdown). Full version: docs/CHAT_API.md.
 */
export const CHAT_SWAGGER_DESCRIPTION = `
Chat between students who share a **pending or accepted learning request** or a
**scheduled or completed session**. When that link ends, the conversation stays
readable but new messages are refused (\`CONVERSATION_READ_ONLY\`).

### Real-time: Socket.IO namespace \`/chat\`
Connect to \`<server>/chat\` (Socket.IO v4, path \`/socket.io\`) with the access token in the handshake:
\`io(url + '/chat', { auth: { token: '<access token>' } })\`. Tokens in the URL are not accepted.
Handshake failures arrive as \`connect_error\` with \`err.data = { code, message }\`:
\`AUTH_REQUIRED\`, \`INVALID_ACCESS_TOKEN\`, \`ACCESS_TOKEN_EXPIRED\`, \`SESSION_REVOKED\`, \`TOO_MANY_CONNECTIONS\` (max 5 per user).
The server closes the socket when the access token expires or the session ends (event \`chat:error\` first): refresh the token and reconnect.

| Direction | Event | Payload | Acknowledgement |
|---|---|---|---|
| client → server | \`message:send\` | \`{ conversationId, body, clientMessageId }\` | \`{ ok: true, message, duplicate }\` |
| client → server | \`conversation:read\` | \`{ conversationId, seq }\` | \`{ ok: true, read: { conversationId, lastReadSeq, lastSeq, unreadCount } }\` |
| server → client | \`message:new\` | \`{ message, conversation: { id, lastSeq, lastMessageAt, unreadCount } }\` | — |
| server → client | \`conversation:read\` | \`{ conversationId, userId, lastReadSeq }\` | — |
| server → client | \`chat:error\` | \`{ code, message }\` (sent just before the server closes the socket) | — |

Failed acknowledgements: \`{ ok: false, error: { statusCode, code, message, retryAfterMs? } }\` with the same codes as the HTTP endpoints
(\`VALIDATION_FAILED\`, \`CONVERSATION_NOT_FOUND\`, \`CONVERSATION_READ_ONLY\`, \`CLIENT_MESSAGE_ID_CONFLICT\`, \`RATE_LIMITED\`, \`SESSION_REVOKED\`, \`INTERNAL_ERROR\` ...).

### Rules
- Messages: plain text, 1–2000 characters, max **20 per 10 seconds** per user (HTTP and socket together).
- Every message has a gap-free \`seq\` (1, 2, 3 …) and a server timestamp. Retrying with the same \`clientMessageId\` returns the stored message (\`duplicate: true\`).
- Read receipts: each participant has a read watermark that only moves forward. Your message is **SEEN** when \`seq <= otherLastReadSeq\`, otherwise **SENT**. Unread = \`lastSeq − myLastReadSeq\`.
  Sending a message moves your watermark to it, so the other student also receives \`conversation:read\` after each new (non-duplicate) message.
- After a reconnect, load missed messages with \`GET /conversations/{id}/messages?afterSeq=<last seq you have>\`.
`.trim();
