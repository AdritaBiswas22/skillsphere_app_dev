/**
 * Phase 9 chat limits (approved values). Kept in one object so tests can
 * inject smaller numbers through the CHAT_LIMITS provider.
 */
export interface ChatLimits {
  /** Longest message body, in characters (Unicode code points, like PostgreSQL VARCHAR). */
  maxMessageLength: number;
  /** At most `messagesPerWindow` send attempts per user per `messageWindowMs` (REST + socket together). */
  messagesPerWindow: number;
  messageWindowMs: number;
  /** Other socket events (e.g. read receipts) per user per `messageWindowMs`. */
  otherEventsPerWindow: number;
  /** Messages per history page. */
  historyPageSize: number;
  /** Simultaneous socket connections per user (phones, tablets, browser tabs ...). */
  maxConnectionsPerUser: number;
}

export const DEFAULT_CHAT_LIMITS: ChatLimits = {
  maxMessageLength: 2_000,
  messagesPerWindow: 20,
  messageWindowMs: 10_000,
  otherEventsPerWindow: 60,
  historyPageSize: 30,
  maxConnectionsPerUser: 5,
};

/** Injection token for the limits (DEFAULT_CHAT_LIMITS in the app). */
export const CHAT_LIMITS = Symbol('CHAT_LIMITS');

/** Socket.IO namespace of the chat. Clients connect to <server>/chat. */
export const CHAT_NAMESPACE = '/chat';

/** Largest socket packet the server accepts (a 2,000-character message is at most ~8 KB). */
export const CHAT_MAX_PACKET_BYTES = 16 * 1024;

/** Each signed-in user's sockets join this room; the server never lets clients join rooms. */
export const userRoom = (userId: string): string => `user:${userId}`;

/** Socket.IO event names. */
export const ChatEvent = {
  /** Client -> server (with acknowledgement): send a message. */
  MESSAGE_SEND: 'message:send',
  /** Client -> server (with acknowledgement): mark messages as read up to a sequence number. */
  CONVERSATION_READ: 'conversation:read',
  /** Server -> client: a new message in one of my conversations (also my own, sent from another device). */
  MESSAGE_NEW: 'message:new',
  /** Server -> client: someone's read watermark moved forward (read receipts). Same name as the client event. */
  READ_UPDATED: 'conversation:read',
  /** Server -> client: the connection is being closed (session ended, token expired). */
  CHAT_ERROR: 'chat:error',
} as const;

/** Machine-readable error codes of the chat (REST `code` field and socket error `code`). */
export const ChatErrorCode = {
  CONVERSATION_NOT_FOUND: 'CONVERSATION_NOT_FOUND',
  /** Unknown, unrelated, hidden-and-unlinked or unavailable student (one code for all, no enumeration). */
  CHAT_NOT_ALLOWED: 'CHAT_NOT_ALLOWED',
  CANNOT_CHAT_WITH_SELF: 'CANNOT_CHAT_WITH_SELF',
  /** The two students are no longer linked by a request or session: history is read-only. */
  CONVERSATION_READ_ONLY: 'CONVERSATION_READ_ONLY',
  /** This clientMessageId was already used by you for a message in another conversation. */
  CLIENT_MESSAGE_ID_CONFLICT: 'CLIENT_MESSAGE_ID_CONFLICT',
  MESSAGE_BLANK: 'MESSAGE_BLANK',
  INVALID_HISTORY_QUERY: 'INVALID_HISTORY_QUERY',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  RATE_LIMITED: 'RATE_LIMITED',
  TOO_MANY_CONNECTIONS: 'TOO_MANY_CONNECTIONS',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
