import {
  ForbiddenException,
  Inject,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { DefaultEventsMap, Namespace, Socket } from 'socket.io';
import { AccessTokenService } from '../auth/access-token.service.js';
import { AuthErrorCode, type AuthenticatedUser } from '../auth/auth.types.js';
import { SessionService } from '../auth/session.service.js';
import { ChatNotifier } from './chat-notifier.js';
import {
  CHAT_LIMITS,
  CHAT_MAX_PACKET_BYTES,
  CHAT_NAMESPACE,
  ChatErrorCode,
  ChatEvent,
  type ChatLimits,
  userRoom,
} from './chat.constants.js';
import { ChatRateLimitedException } from './chat.errors.js';
import { ChatService } from './chat.service.js';
import { ConnectionRegistry } from './connection-registry.js';
import { MarkReadEventDto, SendMessageEventDto } from './dto/chat.dto.js';
import { SlidingWindowLimiter } from './sliding-window-limiter.js';
import {
  type ChatSocketError,
  toSocketError,
  validatePayload,
} from './ws-errors.js';

/** What the server remembers about a connected socket (never client-supplied). */
export interface ChatSocketData {
  user: AuthenticatedUser;
  /** When the access token used to connect expires (ms since epoch). */
  tokenExpiresAt: number;
  expiryTimer?: NodeJS.Timeout;
}
export type ChatSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  ChatSocketData
>;

type Ack = (response: unknown) => void;

/**
 * Real-time chat over Socket.IO (namespace /chat). Full protocol: docs/CHAT_API.md.
 *
 * Authentication happens once, in the handshake (`auth: { token: <access token> }`),
 * with the same checks as the REST guard (signature, issuer, audience, expiry,
 * active session, active + verified account). The user id always comes from
 * the verified token. Every event then re-checks that the session is still
 * active, and the socket is closed when the access token expires.
 *
 * Event handlers are attached directly to each socket (not with
 * @SubscribeMessage), so the global HTTP guards and filters stay untouched
 * and every error is answered through the acknowledgement in one safe format.
 */
@WebSocketGateway({
  namespace: CHAT_NAMESPACE,
  maxHttpBufferSize: CHAT_MAX_PACKET_BYTES,
  serveClient: false,
})
export class ChatGateway
  implements
    OnGatewayInit<Namespace>,
    OnGatewayConnection<ChatSocket>,
    OnGatewayDisconnect<ChatSocket>
{
  private readonly logger = new Logger(ChatGateway.name);
  private readonly connections = new ConnectionRegistry();
  private readonly eventLimiter: SlidingWindowLimiter;

  constructor(
    private readonly accessTokens: AccessTokenService,
    private readonly sessions: SessionService,
    private readonly chat: ChatService,
    private readonly notifier: ChatNotifier,
    @Inject(CHAT_LIMITS) private readonly limits: ChatLimits,
  ) {
    this.eventLimiter = new SlidingWindowLimiter(
      limits.otherEventsPerWindow,
      limits.messageWindowMs,
    );
  }

  afterInit(server: Namespace): void {
    this.notifier.attach(server);
    // Runs before a connection is accepted. A failure reaches the client as
    // `connect_error` with err.message and err.data = { code, message }.
    server.use((socket, next) => {
      this.authenticate(socket as ChatSocket).then(
        () => next(),
        (error: unknown) => next(this.toConnectError(error)),
      );
    });
  }

  /** Handshake checks. On success the socket is registered for its user. */
  async authenticate(socket: ChatSocket): Promise<void> {
    const token = extractToken(socket.handshake.auth);
    if (!token) {
      throw new UnauthorizedException({
        message:
          'Authentication required. Connect with auth: { token: "<access token>" }.',
        code: AuthErrorCode.AUTH_REQUIRED,
      });
    }
    const payload = await this.accessTokens.verify(token);
    const user = await this.sessions.findActiveSessionUser(
      payload.sub,
      payload.sid,
    );
    if (!user) {
      throw new UnauthorizedException({
        message: 'This session has ended. Please log in again.',
        code: AuthErrorCode.SESSION_REVOKED,
      });
    }
    if (socket.conn.readyState !== 'open') {
      // The client went away during the checks: register nothing.
      throw new UnauthorizedException({ message: 'Connection closed.' });
    }
    if (
      !this.connections.tryAdd(
        user.id,
        socket.id,
        this.limits.maxConnectionsPerUser,
      )
    ) {
      throw new ForbiddenException({
        message: `You already have ${this.limits.maxConnectionsPerUser} chat connections open. Close one and try again.`,
        code: ChatErrorCode.TOO_MANY_CONNECTIONS,
      });
    }
    socket.data.user = { id: user.id, role: user.role, sessionId: payload.sid };
    socket.data.tokenExpiresAt = (payload.exp ?? 0) * 1000;
  }

  handleConnection(socket: ChatSocket): void {
    const user = socket.data.user;
    if (!user) {
      socket.disconnect(true);
      return;
    }
    // Only the server puts sockets into rooms; clients can't join any.
    void socket.join(userRoom(user.id));

    const timer = setTimeout(
      () =>
        this.closeSocket(socket, {
          code: AuthErrorCode.ACCESS_TOKEN_EXPIRED,
          message: 'Your access token expired. Refresh it and reconnect.',
        }),
      Math.max(0, socket.data.tokenExpiresAt - Date.now()),
    );
    timer.unref();
    socket.data.expiryTimer = timer;

    socket.on(ChatEvent.MESSAGE_SEND, (payload: unknown, ack?: unknown) => {
      void this.respond(socket, ack, async () => {
        const input = await validatePayload(SendMessageEventDto, payload);
        return this.chat.sendMessage(user.id, input, {
          exceptSocketId: socket.id,
        });
      });
    });

    socket.on(
      ChatEvent.CONVERSATION_READ,
      (payload: unknown, ack?: unknown) => {
        void this.respond(socket, ack, async () => {
          const allowed = this.eventLimiter.consume(user.id);
          if (!allowed.allowed)
            throw new ChatRateLimitedException(allowed.retryAfterMs);
          const input = await validatePayload(MarkReadEventDto, payload);
          const read = await this.chat.markRead(
            user.id,
            input.conversationId,
            input.seq,
            {
              exceptSocketId: socket.id,
            },
          );
          return { read };
        });
      },
    );
  }

  handleDisconnect(socket: ChatSocket): void {
    clearTimeout(socket.data.expiryTimer);
    if (socket.data.user)
      this.connections.remove(socket.data.user.id, socket.id);
  }

  /** Open sockets of a user (for tests and diagnostics). */
  connectionCount(userId: string): number {
    return this.connections.count(userId);
  }

  /**
   * Runs one event: re-checks the session, then answers through the
   * acknowledgement with { ok: true, ...result } or { ok: false, error }.
   */
  async respond(
    socket: ChatSocket,
    ack: unknown,
    handler: () => Promise<object>,
  ): Promise<void> {
    const reply: Ack =
      typeof ack === 'function' ? (ack as Ack) : () => undefined;
    const { user, tokenExpiresAt } = socket.data;
    try {
      const expired = Date.now() >= tokenExpiresAt;
      const active =
        !expired &&
        (await this.sessions.findActiveSessionUser(user.id, user.sessionId));
      if (!active) {
        const error: ChatSocketError = expired
          ? {
              statusCode: 401,
              code: AuthErrorCode.ACCESS_TOKEN_EXPIRED,
              message: 'Your access token expired. Refresh it and reconnect.',
            }
          : {
              statusCode: 401,
              code: AuthErrorCode.SESSION_REVOKED,
              message: 'This session has ended. Please log in again.',
            };
        reply({ ok: false, error });
        this.closeSocket(socket, {
          code: error.code,
          message: String(error.message),
        });
        return;
      }
      reply({ ok: true, ...(await handler()) });
    } catch (error) {
      reply({ ok: false, error: toSocketError(error, this.logger) });
    }
  }

  private closeSocket(
    socket: ChatSocket,
    reason: { code: string; message: string },
  ): void {
    socket.emit(ChatEvent.CHAT_ERROR, reason);
    socket.disconnect(true);
  }

  private toConnectError(error: unknown): Error {
    const safe = toSocketError(error, this.logger);
    const connectError = new Error(
      typeof safe.message === 'string' ? safe.message : safe.message.join(' '),
    ) as Error & { data?: unknown };
    connectError.data = { code: safe.code, message: connectError.message };
    return connectError;
  }
}

/** The access token from the handshake: auth.token, with or without "Bearer ". Never from the URL. */
export function extractToken(auth: unknown): string | null {
  const raw = (auth as { token?: unknown } | undefined)?.token;
  if (typeof raw !== 'string') return null;
  const token = raw.startsWith('Bearer ') ? raw.slice(7) : raw;
  return token.trim() || null;
}
