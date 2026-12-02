import { UnauthorizedException } from '@nestjs/common';
import { DEFAULT_CHAT_LIMITS } from './chat.constants.js';
import { ChatGateway, type ChatSocket } from './chat.gateway.js';

const USER = '01900000-0000-7000-8000-000000000001';
const CONV = '01900000-0000-7000-8000-0000000000c1';
const CLIENT_ID = '01900000-0000-7000-8000-0000000000aa';

function fakeSocket(id: string, auth: unknown = { token: 'good' }) {
  return {
    id,
    handshake: { auth },
    conn: { readyState: 'open' },
    data: {} as Record<string, any>,
    join: vi.fn(),
    on: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
  };
}
const asSocket = (s: ReturnType<typeof fakeSocket>) =>
  s as unknown as ChatSocket;

describe('ChatGateway', () => {
  let accessTokens: { verify: ReturnType<typeof vi.fn> };
  let sessions: { findActiveSessionUser: ReturnType<typeof vi.fn> };
  let chat: {
    sendMessage: ReturnType<typeof vi.fn>;
    markRead: ReturnType<typeof vi.fn>;
  };
  let notifier: { attach: ReturnType<typeof vi.fn> };
  let gateway: ChatGateway;

  beforeEach(() => {
    accessTokens = {
      verify: vi.fn().mockResolvedValue({
        sub: USER,
        sid: 'session-1',
        typ: 'access',
        exp: Math.floor(Date.now() / 1000) + 900,
      }),
    };
    sessions = {
      findActiveSessionUser: vi
        .fn()
        .mockResolvedValue({ id: USER, role: 'STUDENT' }),
    };
    chat = {
      sendMessage: vi
        .fn()
        .mockResolvedValue({ message: { seq: 1 }, duplicate: false }),
      markRead: vi
        .fn()
        .mockResolvedValue({ conversationId: CONV, lastReadSeq: 1 }),
    };
    notifier = { attach: vi.fn() };
    gateway = new ChatGateway(
      accessTokens as never,
      sessions as never,
      chat as never,
      notifier as never,
      {
        ...DEFAULT_CHAT_LIMITS,
        maxConnectionsPerUser: 2,
        otherEventsPerWindow: 2,
      },
    );
  });

  afterEach(() => vi.useRealTimers());

  // ─────────────────────────────── handshake ───────────────────────────────

  describe('authenticate (handshake)', () => {
    it('requires a token in auth.token', async () => {
      await expect(
        gateway.authenticate(asSocket(fakeSocket('s', {}))),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_REQUIRED' },
      });
      expect(accessTokens.verify).not.toHaveBeenCalled();
    });

    it('passes on invalid or expired token errors from the shared token check', async () => {
      accessTokens.verify.mockRejectedValue(
        new UnauthorizedException({
          message: 'Invalid access token.',
          code: 'INVALID_ACCESS_TOKEN',
        }),
      );
      await expect(
        gateway.authenticate(asSocket(fakeSocket('s'))),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_ACCESS_TOKEN' },
      });
    });

    it('rejects ended sessions and inactive accounts', async () => {
      sessions.findActiveSessionUser.mockResolvedValue(null);
      await expect(
        gateway.authenticate(asSocket(fakeSocket('s'))),
      ).rejects.toMatchObject({
        response: { code: 'SESSION_REVOKED' },
      });
      expect(sessions.findActiveSessionUser).toHaveBeenCalledWith(
        USER,
        'session-1',
      );
    });

    it('takes the identity from the verified token only', async () => {
      const socket = fakeSocket('s', { token: 'good', userId: 'someone-else' });
      await gateway.authenticate(asSocket(socket));
      expect(socket.data.user).toEqual({
        id: USER,
        role: 'STUDENT',
        sessionId: 'session-1',
      });
      expect(socket.data.tokenExpiresAt).toBeGreaterThan(Date.now());
    });

    it('limits connections per user and frees a slot on disconnect', async () => {
      const [a, b, c] = ['a', 'b', 'c'].map((id) => fakeSocket(id));
      await gateway.authenticate(asSocket(a));
      await gateway.authenticate(asSocket(b));
      await expect(gateway.authenticate(asSocket(c))).rejects.toMatchObject({
        response: { code: 'TOO_MANY_CONNECTIONS' },
      });
      gateway.handleDisconnect(asSocket(a));
      await gateway.authenticate(asSocket(c));
      expect(gateway.connectionCount(USER)).toBe(2);
    });

    it('registers nothing when the client left during the checks', async () => {
      const socket = fakeSocket('s');
      socket.conn.readyState = 'closed';
      await expect(
        gateway.authenticate(asSocket(socket)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(gateway.connectionCount(USER)).toBe(0);
    });

    it('answers connect_error with { code, message } and no internals', async () => {
      let middleware!: (socket: unknown, next: (err?: Error) => void) => void;
      gateway.afterInit({
        use: (fn: typeof middleware) => (middleware = fn),
      } as never);
      expect(notifier.attach).toHaveBeenCalled();

      const failed = await new Promise<Error & { data?: any }>((resolve) =>
        middleware(fakeSocket('x', {}), (err) => resolve(err as Error)),
      );
      expect(failed.data).toMatchObject({ code: 'AUTH_REQUIRED' });

      sessions.findActiveSessionUser.mockRejectedValueOnce(
        new Error('db password=secret'),
      );
      const crashed = await new Promise<Error & { data?: any }>((resolve) =>
        middleware(fakeSocket('y'), (err) => resolve(err as Error)),
      );
      expect(crashed.data).toEqual({
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong. Please try again.',
      });

      const ok = await new Promise<unknown>((resolve) =>
        middleware(fakeSocket('z'), (err) => resolve(err)),
      );
      expect(ok).toBeUndefined();
    });
  });

  // ─────────────────────────────── connection & events ───────────────────────────────

  async function connected(id = 'socket-1') {
    const socket = fakeSocket(id);
    await gateway.authenticate(asSocket(socket));
    gateway.handleConnection(asSocket(socket));
    const handler = (event: string) =>
      socket.on.mock.calls.find((call) => call[0] === event)?.[1] as (
        p: unknown,
        ack: unknown,
      ) => void;
    return { socket, handler };
  }

  const ackOf = (
    handler: (p: unknown, ack: unknown) => void,
    payload: unknown,
  ) => new Promise<any>((resolve) => handler(payload, resolve));

  it('joins only the user’s own room and listens for the two client events', async () => {
    const { socket } = await connected();
    expect(socket.join).toHaveBeenCalledWith(`user:${USER}`);
    expect(socket.on.mock.calls.map((c) => c[0])).toEqual([
      'message:send',
      'conversation:read',
    ]);
    gateway.handleDisconnect(asSocket(socket));
  });

  it('disconnects a socket that somehow has no authenticated user', () => {
    const socket = fakeSocket('s');
    gateway.handleConnection(asSocket(socket));
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('sends as the connected user, never as a user named in the payload', async () => {
    const { socket, handler } = await connected();
    const ack = await ackOf(handler('message:send'), {
      conversationId: CONV,
      body: ' hi ',
      clientMessageId: CLIENT_ID,
    });
    expect(ack).toEqual({ ok: true, message: { seq: 1 }, duplicate: false });
    expect(chat.sendMessage).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        conversationId: CONV,
        body: 'hi',
        clientMessageId: CLIENT_ID,
      }),
      { exceptSocketId: socket.id },
    );
    gateway.handleDisconnect(asSocket(socket));
  });

  it('answers invalid payloads with VALIDATION_FAILED without calling the service', async () => {
    const { socket, handler } = await connected();
    const ack = await ackOf(handler('message:send'), {
      conversationId: CONV,
      body: '',
      clientMessageId: CLIENT_ID,
      senderId: USER,
    });
    expect(ack.ok).toBe(false);
    expect(ack.error.code).toBe('VALIDATION_FAILED');
    expect(chat.sendMessage).not.toHaveBeenCalled();
    gateway.handleDisconnect(asSocket(socket));
  });

  it('re-checks the session on every event and closes the socket when it ended', async () => {
    const { socket, handler } = await connected();
    sessions.findActiveSessionUser.mockResolvedValue(null);
    const ack = await ackOf(handler('conversation:read'), {
      conversationId: CONV,
      seq: 1,
    });
    expect(ack).toMatchObject({
      ok: false,
      error: { statusCode: 401, code: 'SESSION_REVOKED' },
    });
    expect(socket.emit).toHaveBeenCalledWith(
      'chat:error',
      expect.objectContaining({ code: 'SESSION_REVOKED' }),
    );
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(chat.markRead).not.toHaveBeenCalled();
    gateway.handleDisconnect(asSocket(socket));
  });

  it('turns unexpected service errors into a safe INTERNAL_ERROR', async () => {
    const { socket, handler } = await connected();
    chat.sendMessage.mockRejectedValue(
      new Error('relation "messages" does not exist'),
    );
    const ack = await ackOf(handler('message:send'), {
      conversationId: CONV,
      body: 'hi',
      clientMessageId: CLIENT_ID,
    });
    expect(ack).toEqual({
      ok: false,
      error: {
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong. Please try again.',
      },
    });
    gateway.handleDisconnect(asSocket(socket));
  });

  it('rate-limits read events per user', async () => {
    const { socket, handler } = await connected();
    const read = handler('conversation:read');
    expect((await ackOf(read, { conversationId: CONV, seq: 1 })).ok).toBe(true);
    expect((await ackOf(read, { conversationId: CONV, seq: 2 })).ok).toBe(true);
    expect(
      (await ackOf(read, { conversationId: CONV, seq: 3 })).error.code,
    ).toBe('RATE_LIMITED');
    expect(chat.markRead).toHaveBeenCalledWith(USER, CONV, 1, {
      exceptSocketId: socket.id,
    });
    gateway.handleDisconnect(asSocket(socket));
  });

  it('works without an acknowledgement callback', async () => {
    const { socket, handler } = await connected();
    expect(() =>
      handler('message:send')({ conversationId: CONV }, undefined),
    ).not.toThrow();
    gateway.handleDisconnect(asSocket(socket));
  });

  it('closes the socket when the access token expires', async () => {
    vi.useFakeTimers();
    accessTokens.verify.mockResolvedValue({
      sub: USER,
      sid: 'session-1',
      typ: 'access',
      exp: Math.floor(Date.now() / 1000) + 60,
    });
    const { socket, handler } = await connected();
    vi.advanceTimersByTime(61_000);
    expect(socket.emit).toHaveBeenCalledWith(
      'chat:error',
      expect.objectContaining({ code: 'ACCESS_TOKEN_EXPIRED' }),
    );
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    // An event racing the timer is refused too.
    const ack = await ackOf(handler('message:send'), {
      conversationId: CONV,
      body: 'hi',
      clientMessageId: CLIENT_ID,
    });
    expect(ack.error.code).toBe('ACCESS_TOKEN_EXPIRED');
    gateway.handleDisconnect(asSocket(socket));
    expect(gateway.connectionCount(USER)).toBe(0);
  });
});
