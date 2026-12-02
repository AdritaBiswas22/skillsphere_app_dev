import { BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { chatPartners, linkedStudentIds } from './chat-eligibility.js';
import { ChatRateLimitedException } from './chat.errors.js';
import { extractToken } from './chat.gateway.js';
import {
  orderedPair,
  otherParticipantId,
  sideOf,
  toConversation,
  toMessage,
  unreadCount,
  watermarksFor,
} from './chat.mapper.js';
import { ConnectionRegistry } from './connection-registry.js';
import {
  codePointLength,
  MarkReadDto,
  MessageHistoryQueryDto,
  MessageInputDto,
  normalizeMessageBody,
  OpenConversationDto,
  SendMessageEventDto,
} from './dto/chat.dto.js';
import { SlidingWindowLimiter } from './sliding-window-limiter.js';
import { toSocketError, validatePayload } from './ws-errors.js';

const ME = '01900000-0000-7000-8000-000000000001';
const A = '01900000-0000-7000-8000-000000000002';
const B = '01900000-0000-7000-8000-000000000003';
const C = '01900000-0000-7000-8000-000000000004';

async function problems(
  dto: new () => object,
  plain: object,
): Promise<string[]> {
  const errors = await validate(plainToInstance(dto, plain), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

// ─────────────────────────────── eligibility ───────────────────────────────

describe('chat eligibility', () => {
  it('links students through requests in either direction and sessions in either role', () => {
    const linked = linkedStudentIds(
      ME,
      [
        { requesterId: ME, recipientId: A },
        { requesterId: B, recipientId: ME },
      ],
      [{ teacherId: C, learnerId: ME }],
    );
    expect([...linked].sort()).toEqual([A, B, C].sort());
  });

  it('never links a student to themself', () => {
    expect(
      linkedStudentIds(ME, [{ requesterId: ME, recipientId: ME }], []).size,
    ).toBe(0);
  });

  function db(rows: {
    requests?: object[];
    sessions?: object[];
    capable?: string[];
  }) {
    return {
      learningRequest: {
        findMany: vi.fn().mockResolvedValue(rows.requests ?? []),
      },
      learningSession: {
        findMany: vi.fn().mockResolvedValue(rows.sessions ?? []),
      },
      user: {
        findMany: vi
          .fn()
          .mockResolvedValue((rows.capable ?? []).map((id) => ({ id }))),
      },
    };
  }

  it('asks only for PENDING/ACCEPTED requests and SCHEDULED/COMPLETED sessions, and capable accounts', async () => {
    const fake = db({
      requests: [{ requesterId: ME, recipientId: A }],
      capable: [ME, A],
    });
    expect([...(await chatPartners(fake as never, ME, [A, B]))]).toEqual([A]);
    const requestWhere = fake.learningRequest.findMany.mock.calls[0][0].where;
    expect(requestWhere.status).toEqual({ in: ['PENDING', 'ACCEPTED'] });
    expect(fake.learningSession.findMany.mock.calls[0][0].where.status).toEqual(
      {
        in: ['SCHEDULED', 'COMPLETED'],
      },
    );
    expect(fake.user.findMany.mock.calls[0][0].where).toMatchObject({
      role: 'STUDENT',
      status: 'ACTIVE',
      emailVerifiedAt: { not: null },
    });
  });

  it('drops linked students whose account can no longer chat (suspended, deactivated ...)', async () => {
    const fake = db({
      requests: [{ requesterId: ME, recipientId: A }],
      capable: [ME],
    });
    expect((await chatPartners(fake as never, ME, [A])).size).toBe(0);
  });

  it('allows nobody when the caller cannot chat (e.g. an admin)', async () => {
    const fake = db({
      sessions: [{ teacherId: ME, learnerId: A }],
      capable: [A],
    });
    expect((await chatPartners(fake as never, ME, [A])).size).toBe(0);
  });

  it('skips the database for an empty list or only yourself', async () => {
    const fake = db({});
    expect((await chatPartners(fake as never, ME, [ME])).size).toBe(0);
    expect(fake.user.findMany).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────── mapping ───────────────────────────────

describe('chat mapping', () => {
  const pair = {
    userLowId: A,
    userHighId: B,
    lowLastReadSeq: 4,
    highLastReadSeq: 7,
  };
  const message = (senderId: string, seq: number) => ({
    id: `m${seq}`,
    conversationId: 'c',
    senderId,
    seq,
    body: 'hi',
    clientMessageId: 'client-id',
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
  });

  it('stores pairs in one fixed order', () => {
    expect(orderedPair(B, A)).toEqual([A, B]);
    expect(orderedPair(A, B)).toEqual([A, B]);
    expect(sideOf(pair, A)).toBe('low');
    expect(sideOf(pair, B)).toBe('high');
    expect(sideOf(pair, C)).toBeNull();
    expect(otherParticipantId(pair, A)).toBe(B);
  });

  it('reads my and the other watermark from the right columns', () => {
    expect(watermarksFor(pair, A)).toEqual({ mine: 4, other: 7 });
    expect(watermarksFor(pair, B)).toEqual({ mine: 7, other: 4 });
  });

  it('computes unread as lastSeq - my watermark, never negative', () => {
    expect(unreadCount(10, 4)).toBe(6);
    expect(unreadCount(4, 4)).toBe(0);
    expect(unreadCount(3, 4)).toBe(0);
  });

  it('marks my messages SEEN up to the other watermark, SENT after it', () => {
    expect(toMessage(message(A, 7), A, 7).status).toBe('SEEN');
    expect(toMessage(message(A, 8), A, 7).status).toBe('SENT');
  });

  it('shows no status or clientMessageId on messages from the other student', () => {
    const dto = toMessage(message(B, 3), A, 7);
    expect(dto).toMatchObject({ status: null, clientMessageId: null });
    expect(toMessage(message(A, 3), A, 7).clientMessageId).toBe('client-id');
    expect(dto.createdAt).toBe('2026-12-01T10:00:00.000Z');
  });

  it('builds a conversation card from the other participant’s public fields', () => {
    const card = (id: string, name: string) => ({
      id,
      university: { name: 'Northbridge', shortName: 'NBU' },
      profile: { displayName: name, avatarUrl: null, headline: 'Hi' },
    });
    const dto = toConversation(
      {
        id: 'c',
        ...pair,
        lastSeq: 9,
        lastMessageAt: new Date('2026-12-01T10:00:00.000Z'),
        createdAt: new Date('2026-12-01T09:00:00.000Z'),
        updatedAt: new Date(),
        userLow: card(A, 'Ann'),
        userHigh: card(B, 'Ben'),
        messages: [message(B, 9)],
      } as never,
      A,
      true,
    );
    expect(dto).toMatchObject({
      participant: { userId: B, displayName: 'Ben' },
      unreadCount: 5,
      myLastReadSeq: 4,
      otherLastReadSeq: 7,
      canSend: true,
      lastMessage: { seq: 9, status: null },
    });
    expect(JSON.stringify(dto)).not.toMatch(/email|fullName|status":"ACTIVE/);
  });
});

// ─────────────────────────────── validation ───────────────────────────────

describe('chat input validation', () => {
  const id = '0193A2B4-1111-7000-8000-00000000ABCD';

  it('normalises line endings and trims, keeping inner line breaks', () => {
    expect(normalizeMessageBody('  a\r\nb\rc  ')).toBe('a\nb\nc');
    expect(normalizeMessageBody(5)).toBe(5);
  });

  it('counts characters like PostgreSQL (code points)', () => {
    expect(codePointLength('😀😀')).toBe(2);
    expect('😀😀'.length).toBe(4);
  });

  it('accepts a normal message and lower-cases the client id', async () => {
    const dto = plainToInstance(MessageInputDto, {
      body: ' Hello\n there ',
      clientMessageId: id,
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.body).toBe('Hello\n there');
    expect(dto.clientMessageId).toBe(id.toLowerCase());
  });

  it.each([
    ['   \n\t ', 'body must not be blank'],
    ['x'.repeat(2001), 'body must be at most 2000 characters'],
    ['ding \u0007', 'body must not contain control characters'],
    ['nul \u0000', 'body must not contain control characters'],
    [123, 'body must be text'],
  ])('rejects body %#', async (body, problem) => {
    expect(
      await problems(MessageInputDto, { body, clientMessageId: id }),
    ).toContain(problem);
  });

  it('accepts exactly 2000 characters, emoji included, and tabs', async () => {
    expect(
      await problems(MessageInputDto, {
        body: '😀'.repeat(2000),
        clientMessageId: id,
      }),
    ).toEqual([]);
    expect(
      await problems(MessageInputDto, { body: 'a\tb', clientMessageId: id }),
    ).toEqual([]);
  });

  it('requires UUIDs and rejects unknown fields such as a sender id', async () => {
    expect(
      await problems(SendMessageEventDto, {
        conversationId: 'nope',
        body: 'hi',
        clientMessageId: 'x',
        senderId: A,
      }),
    ).toEqual(
      expect.arrayContaining([
        'conversationId must be a UUID',
        'clientMessageId must be a UUID',
        'property senderId should not exist',
      ]),
    );
    expect(
      await problems(OpenConversationDto, { participantId: 'x' }),
    ).toContain('participantId must be a UUID');
  });

  it('limits history pages to 30 and keeps cursors positive', async () => {
    expect(plainToInstance(MessageHistoryQueryDto, {}).limit).toBe(30);
    expect(await problems(MessageHistoryQueryDto, { limit: '31' })).not.toEqual(
      [],
    );
    expect(
      await problems(MessageHistoryQueryDto, { beforeSeq: '0' }),
    ).not.toEqual([]);
    expect(
      await problems(MessageHistoryQueryDto, { afterSeq: '-1' }),
    ).not.toEqual([]);
    expect(
      await problems(MessageHistoryQueryDto, { afterSeq: '0', limit: '30' }),
    ).toEqual([]);
  });

  it('requires a whole, non-negative read position', async () => {
    expect(await problems(MarkReadDto, { seq: 3 })).toEqual([]);
    expect(await problems(MarkReadDto, { seq: -1 })).not.toEqual([]);
    expect(await problems(MarkReadDto, { seq: 1.5 })).toContain(
      'seq must be a whole number',
    );
  });
});

// ─────────────────────────────── limits ───────────────────────────────

describe('SlidingWindowLimiter', () => {
  it('allows `limit` hits per window per key, then says when to retry', () => {
    let now = 1_000;
    const limiter = new SlidingWindowLimiter(3, 10_000, () => now);
    expect(limiter.consume('u').allowed).toBe(true);
    now += 1_000;
    expect(limiter.consume('u').allowed).toBe(true);
    expect(limiter.consume('u').allowed).toBe(true);
    expect(limiter.consume('u')).toEqual({
      allowed: false,
      retryAfterMs: 9_000,
    });
    expect(limiter.consume('other').allowed).toBe(true); // per key
    now = 11_001; // the first hit left the window
    expect(limiter.consume('u').allowed).toBe(true);
    expect(limiter.consume('u').allowed).toBe(false);
  });

  it('does not count refused attempts', () => {
    let now = 0;
    const limiter = new SlidingWindowLimiter(1, 1_000, () => now);
    limiter.consume('u');
    for (let i = 0; i < 5; i += 1) limiter.consume('u');
    now = 1_001;
    expect(limiter.consume('u').allowed).toBe(true);
  });
});

describe('ConnectionRegistry', () => {
  it('enforces the per-user maximum and frees slots on disconnect', () => {
    const registry = new ConnectionRegistry();
    for (let i = 0; i < 5; i += 1)
      expect(registry.tryAdd('u', `s${i}`, 5)).toBe(true);
    expect(registry.tryAdd('u', 's5', 5)).toBe(false);
    expect(registry.tryAdd('other', 'x', 5)).toBe(true);
    expect(registry.tryAdd('u', 's0', 5)).toBe(true); // same socket again is fine
    registry.remove('u', 's0');
    expect(registry.count('u')).toBe(4);
    expect(registry.tryAdd('u', 's5', 5)).toBe(true);
    registry.remove('nobody', 'x');
    for (let i = 1; i <= 5; i += 1) registry.remove('u', `s${i}`);
    expect(registry.count('u')).toBe(0);
  });
});

// ─────────────────────────────── socket errors ───────────────────────────────

describe('socket error format', () => {
  const logError = vi.fn();
  const logger = { error: logError } as unknown as Logger;

  it('keeps the code and message of expected errors', () => {
    expect(
      toSocketError(
        new NotFoundException({
          message: 'Conversation not found.',
          code: 'CONVERSATION_NOT_FOUND',
        }),
        logger,
      ),
    ).toEqual({
      statusCode: 404,
      code: 'CONVERSATION_NOT_FOUND',
      message: 'Conversation not found.',
    });
  });

  it('adds retryAfterMs to rate-limit errors', () => {
    expect(
      toSocketError(new ChatRateLimitedException(4_200), logger),
    ).toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      retryAfterMs: 4_200,
    });
  });

  it('gives a default code when none was set', () => {
    expect(toSocketError(new BadRequestException('bad'), logger).code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('never exposes unexpected errors or stack traces', () => {
    const result = toSocketError(
      new Error('password=hunter2 at db.ts:12'),
      logger,
    );
    expect(result).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
    });
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(logError).toHaveBeenCalled();
  });

  it('validates socket payloads like the REST pipe', async () => {
    for (const payload of [null, 'text', 3, [1]]) {
      await expect(validatePayload(MarkReadDto, payload)).rejects.toThrow(
        BadRequestException,
      );
    }
    await expect(
      validatePayload(MarkReadDto, { seq: 1, extra: true }),
    ).rejects.toMatchObject({
      response: {
        code: 'VALIDATION_FAILED',
        message: ['property extra should not exist'],
      },
    });
    expect(await validatePayload(MarkReadDto, { seq: 2 })).toMatchObject({
      seq: 2,
    });
  });
});

describe('handshake token extraction', () => {
  it('reads auth.token, with or without "Bearer ", and nothing else', () => {
    expect(extractToken({ token: 'abc' })).toBe('abc');
    expect(extractToken({ token: 'Bearer abc' })).toBe('abc');
    expect(extractToken({ token: '  ' })).toBeNull();
    expect(extractToken({ token: 42 })).toBeNull();
    expect(extractToken({})).toBeNull();
    expect(extractToken(undefined)).toBeNull();
  });
});
