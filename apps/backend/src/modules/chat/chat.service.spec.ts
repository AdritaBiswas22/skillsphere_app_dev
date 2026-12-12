import type { PrismaService } from '../../prisma/prisma.service.js';
import type { NotificationEvents } from '../notifications/notification-events.js';
import type { ChatNotifier } from './chat-notifier.js';
import { DEFAULT_CHAT_LIMITS } from './chat.constants.js';
import { ChatRateLimitedException } from './chat.errors.js';
import { ChatService } from './chat.service.js';

const ME = '01900000-0000-7000-8000-000000000001'; // lower id -> "low" side
const OTHER = '01900000-0000-7000-8000-000000000002';
const OUTSIDER = '01900000-0000-7000-8000-000000000003';
const CONV = '01900000-0000-7000-8000-0000000000c1';
const CONV_2 = '01900000-0000-7000-8000-0000000000c2';
const CLIENT_ID = '01900000-0000-7000-8000-0000000000aa';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const card = (id: string) => ({
  id,
  university: null,
  profile: {
    displayName: `name-${id.slice(-1)}`,
    avatarUrl: null,
    headline: null,
  },
});

function conversationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CONV,
    userLowId: ME,
    userHighId: OTHER,
    lastSeq: 4,
    lowLastReadSeq: 2,
    highLastReadSeq: 3,
    lastMessageAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    userLow: card(ME),
    userHigh: card(OTHER),
    messages: [],
    ...overrides,
  };
}

function messageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    conversationId: CONV,
    senderId: ME,
    seq: 1,
    body: 'hello',
    clientMessageId: CLIENT_ID,
    createdAt: NOW,
    ...overrides,
  };
}

function createPrismaMock() {
  const mock = {
    conversation: {
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    message: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    learningRequest: { findMany: vi.fn().mockResolvedValue([]) },
    learningSession: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  mock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(mock),
  );
  return mock;
}

describe('ChatService', () => {
  let prisma: ReturnType<typeof createPrismaMock>;
  let notifier: { toUser: ReturnType<typeof vi.fn> };
  let events: Record<'chatMessage' | 'chatRead', ReturnType<typeof vi.fn>>;
  let service: ChatService;

  /** ME and OTHER share a pending request (or not). */
  function linked(yes: boolean) {
    prisma.learningRequest.findMany.mockResolvedValue(
      yes ? [{ requesterId: ME, recipientId: OTHER }] : [],
    );
    prisma.user.findMany.mockResolvedValue([{ id: ME }, { id: OTHER }]);
  }

  function build(limits = DEFAULT_CHAT_LIMITS) {
    prisma = createPrismaMock();
    notifier = { toUser: vi.fn() };
    events = { chatMessage: vi.fn(), chatRead: vi.fn() };
    service = new ChatService(
      prisma as unknown as PrismaService,
      notifier as unknown as ChatNotifier,
      events as unknown as NotificationEvents,
      limits,
    );
  }

  beforeEach(() => build());

  // ─────────────────────────────── conversations ───────────────────────────────

  describe('openConversation', () => {
    it('refuses yourself', async () => {
      await expect(service.openConversation(ME, ME)).rejects.toMatchObject({
        response: { code: 'CANNOT_CHAT_WITH_SELF' },
      });
    });

    it('refuses creating a conversation without a link (same answer for unknown students)', async () => {
      linked(false);
      prisma.conversation.findUnique.mockResolvedValue(null);
      await expect(
        service.openConversation(ME, OUTSIDER),
      ).rejects.toMatchObject({
        status: 403,
        response: { code: 'CHAT_NOT_ALLOWED' },
      });
      expect(prisma.conversation.create).not.toHaveBeenCalled();
    });

    it('creates the conversation with the pair in stored order', async () => {
      linked(true);
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.conversation.create.mockResolvedValue(
        conversationRow({ lastSeq: 0, lastMessageAt: null }),
      );
      const dto = await service.openConversation(OTHER, ME);
      expect(prisma.conversation.create.mock.calls[0][0].data).toEqual({
        userLowId: ME,
        userHighId: OTHER,
      });
      expect(dto.participant.userId).toBe(ME);
    });

    it('returns an existing conversation even after the link ended (read-only)', async () => {
      linked(false);
      prisma.conversation.findUnique.mockResolvedValue(conversationRow());
      const dto = await service.openConversation(ME, OTHER);
      expect(dto).toMatchObject({ id: CONV, canSend: false, unreadCount: 2 });
    });

    it('returns the winner when both students create it at the same moment', async () => {
      linked(true);
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.conversation.create.mockRejectedValue({ code: 'P2002' });
      prisma.conversation.findUniqueOrThrow.mockResolvedValue(
        conversationRow(),
      );
      expect((await service.openConversation(ME, OTHER)).id).toBe(CONV);
    });
  });

  it('hides conversations of other students', async () => {
    prisma.conversation.findFirst.mockResolvedValue(null);
    await expect(service.getConversation(OUTSIDER, CONV)).rejects.toMatchObject(
      {
        status: 404,
        response: { code: 'CONVERSATION_NOT_FOUND' },
      },
    );
    expect(prisma.conversation.findFirst.mock.calls[0][0].where).toEqual({
      id: CONV,
      OR: [{ userLowId: OUTSIDER }, { userHighId: OUTSIDER }],
    });
  });

  it('lists only conversations with messages, with paging and canSend per item', async () => {
    linked(true);
    prisma.conversation.count.mockResolvedValue(21);
    prisma.conversation.findMany.mockResolvedValue([conversationRow()]);
    const page = await service.listConversations(ME, { page: 2, pageSize: 20 });
    expect(page).toMatchObject({ total: 21, totalPages: 2, page: 2 });
    expect(page.items[0].canSend).toBe(true);
    const args = prisma.conversation.findMany.mock.calls[0][0];
    expect(args.where.lastSeq).toEqual({ gt: 0 });
    expect(args).toMatchObject({ skip: 20, take: 20 });
  });

  it('sums unread messages over my conversations', async () => {
    prisma.$queryRaw.mockResolvedValue([{ conversations: 2, messages: 5 }]);
    expect(await service.unreadSummary(ME)).toEqual({
      conversations: 2,
      messages: 5,
    });
  });

  // ─────────────────────────────── history ───────────────────────────────

  describe('listMessages', () => {
    beforeEach(() => {
      linked(true);
      prisma.conversation.findFirst.mockResolvedValue(conversationRow());
    });

    it('refuses beforeSeq and afterSeq together', async () => {
      await expect(
        service.listMessages(ME, CONV, {
          beforeSeq: 5,
          afterSeq: 1,
          limit: 30,
        }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_HISTORY_QUERY' } });
    });

    it('returns the latest page oldest-first and says whether older messages exist', async () => {
      prisma.message.findMany.mockResolvedValue(
        [4, 3, 2].map((seq) => messageRow({ id: `m${seq}`, seq })),
      );
      const page = await service.listMessages(ME, CONV, { limit: 2 });
      expect(prisma.message.findMany.mock.calls[0][0]).toMatchObject({
        where: { conversationId: CONV },
        orderBy: { seq: 'desc' },
        take: 3,
      });
      expect(page.items.map((m) => m.seq)).toEqual([3, 4]);
      expect(page).toMatchObject({
        hasMore: true,
        myLastReadSeq: 2,
        otherLastReadSeq: 3,
        canSend: true,
      });
      expect(page.items.map((m) => m.status)).toEqual(['SEEN', 'SENT']);
    });

    it('pages older messages with beforeSeq', async () => {
      prisma.message.findMany.mockResolvedValue([]);
      await service.listMessages(ME, CONV, { beforeSeq: 10, limit: 30 });
      expect(prisma.message.findMany.mock.calls[0][0].where).toEqual({
        conversationId: CONV,
        seq: { lt: 10 },
      });
    });

    it('catches up after a reconnect with afterSeq (ascending)', async () => {
      prisma.message.findMany.mockResolvedValue([messageRow({ seq: 5 })]);
      const page = await service.listMessages(ME, CONV, {
        afterSeq: 4,
        limit: 30,
      });
      expect(prisma.message.findMany.mock.calls[0][0]).toMatchObject({
        where: { conversationId: CONV, seq: { gt: 4 } },
        orderBy: { seq: 'asc' },
        take: 31,
      });
      expect(page).toMatchObject({ hasMore: false, lastSeq: 5 });
    });

    it('never returns more than the configured page size', async () => {
      build({ ...DEFAULT_CHAT_LIMITS, historyPageSize: 10 });
      linked(true);
      prisma.conversation.findFirst.mockResolvedValue(conversationRow());
      prisma.message.findMany.mockResolvedValue([]);
      await service.listMessages(ME, CONV, { limit: 30 });
      expect(prisma.message.findMany.mock.calls[0][0].take).toBe(11);
    });
  });

  // ─────────────────────────────── sending ───────────────────────────────

  describe('sendMessage', () => {
    const input = {
      conversationId: CONV,
      body: 'hello',
      clientMessageId: CLIENT_ID,
    };

    beforeEach(() => {
      linked(true);
      prisma.message.findUnique.mockResolvedValue(null);
      prisma.conversation.findFirst.mockResolvedValue(conversationRow());
      prisma.conversation.update
        .mockResolvedValueOnce({ lastSeq: 5 })
        .mockResolvedValueOnce({
          lastSeq: 5,
          lowLastReadSeq: 5,
          highLastReadSeq: 3,
        });
      prisma.message.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve(
            messageRow({ id: 'm5', seq: data.seq, createdAt: data.createdAt }),
          ),
      );
    });

    it('allocates the next number, stores the message and moves my watermark, in one transaction', async () => {
      const result = await service.sendMessage(ME, input, {
        exceptSocketId: 'socket-1',
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const [allocate, watermark] = prisma.conversation.update.mock.calls.map(
        (c) => c[0],
      );
      expect(allocate.data.lastSeq).toEqual({ increment: 1 });
      expect(watermark.data).toEqual({ lowLastReadSeq: 5 });
      const created = prisma.message.create.mock.calls[0][0].data;
      expect(created).toMatchObject({
        conversationId: CONV,
        senderId: ME,
        seq: 5,
        body: 'hello',
        clientMessageId: CLIENT_ID,
      });
      expect(created.createdAt).toBe(allocate.data.lastMessageAt); // one server timestamp
      expect(result).toMatchObject({
        duplicate: false,
        message: { seq: 5, status: 'SENT', senderId: ME },
      });
    });

    const pushed = (event: string) =>
      notifier.toUser.mock.calls.filter((call) => call[1] === event);

    it('pushes message:new to both students (not to the sending socket)', async () => {
      await service.sendMessage(ME, input, { exceptSocketId: 'socket-1' });
      expect(pushed('message:new')).toHaveLength(2);
      const [mine, theirs] = pushed('message:new');
      expect(mine.slice(0, 2)).toEqual([ME, 'message:new']);
      expect(mine[3]).toBe('socket-1');
      expect(mine[2].conversation.unreadCount).toBe(0);
      expect(theirs[0]).toBe(OTHER);
      expect(theirs[3]).toBeUndefined();
      expect(theirs[2].message).toMatchObject({
        status: null,
        clientMessageId: null,
      });
      expect(theirs[2].conversation).toMatchObject({
        lastSeq: 5,
        unreadCount: 2,
      });
    });

    it('tells both students that the sender’s watermark moved, after message:new', async () => {
      await service.sendMessage(ME, input, { exceptSocketId: 'socket-1' });
      const event = { conversationId: CONV, userId: ME, lastReadSeq: 5 };
      expect(pushed('conversation:read')).toEqual([
        [ME, 'conversation:read', event, 'socket-1'], // my other devices only
        [OTHER, 'conversation:read', event],
      ]);
      // message:new first, so a client already has #5 when it learns of the read.
      expect(notifier.toUser.mock.calls.map((c) => [c[0], c[1]])).toEqual([
        [ME, 'message:new'],
        [OTHER, 'message:new'],
        [ME, 'conversation:read'],
        [OTHER, 'conversation:read'],
      ]);
    });

    it('works the same in the other direction (high side sends)', async () => {
      prisma.conversation.update.mockReset();
      prisma.conversation.update
        .mockResolvedValueOnce({ lastSeq: 5 })
        .mockResolvedValueOnce({
          lastSeq: 5,
          lowLastReadSeq: 2,
          highLastReadSeq: 5,
        });
      await service.sendMessage(OTHER, input, { exceptSocketId: 'socket-9' });
      const watermark = prisma.conversation.update.mock.calls[1][0];
      expect(watermark.data).toEqual({ highLastReadSeq: 5 });
      const event = { conversationId: CONV, userId: OTHER, lastReadSeq: 5 };
      expect(pushed('conversation:read')).toEqual([
        [OTHER, 'conversation:read', event, 'socket-9'],
        [ME, 'conversation:read', event],
      ]);
    });

    it('over HTTP (no origin socket) tells all of the sender’s devices', async () => {
      await service.sendMessage(ME, input);
      const event = { conversationId: CONV, userId: ME, lastReadSeq: 5 };
      expect(pushed('conversation:read')).toEqual([
        [ME, 'conversation:read', event, undefined],
        [OTHER, 'conversation:read', event],
      ]);
    });

    it('pushes nothing until the transaction has committed', async () => {
      let commit!: () => void;
      const committed = new Promise<void>((resolve) => (commit = resolve));
      prisma.$transaction.mockImplementation(
        async (fn: (tx: unknown) => unknown) => {
          const result = await fn(prisma);
          await committed; // COMMIT still running
          return result;
        },
      );
      const sending = service.sendMessage(ME, input);
      await vi.waitFor(() =>
        expect(prisma.message.create).toHaveBeenCalledTimes(1),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(notifier.toUser).not.toHaveBeenCalled();
      commit();
      await sending;
      expect(pushed('message:new')).toHaveLength(2);
      expect(pushed('conversation:read')).toHaveLength(2);
    });

    it('pushes no read receipt when the transaction rolls back (e.g. the commit-time check fails)', async () => {
      prisma.$transaction.mockImplementation(
        async (fn: (tx: unknown) => unknown) => {
          await fn(prisma); // the watermark UPDATE ran inside the transaction...
          throw new Error('deferred constraint check failed'); // ...and was rolled back
        },
      );
      await expect(service.sendMessage(ME, input)).rejects.toThrow(
        'deferred constraint check failed',
      );
      expect(notifier.toUser).not.toHaveBeenCalled();
    });

    it('returns the stored message for a retried clientMessageId without writing', async () => {
      prisma.message.findUnique.mockResolvedValue(messageRow({ seq: 3 }));
      const result = await service.sendMessage(ME, input);
      expect(result).toMatchObject({
        duplicate: true,
        message: { seq: 3, status: 'SEEN' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(notifier.toUser).not.toHaveBeenCalled();
    });

    it('refuses a clientMessageId already used in another conversation', async () => {
      prisma.message.findUnique.mockResolvedValue(
        messageRow({ conversationId: CONV_2 }),
      );
      await expect(service.sendMessage(ME, input)).rejects.toMatchObject({
        status: 409,
        response: { code: 'CLIENT_MESSAGE_ID_CONFLICT' },
      });
    });

    it('refuses sending when the students are no longer linked (read-only)', async () => {
      linked(false);
      await expect(service.sendMessage(ME, input)).rejects.toMatchObject({
        status: 403,
        response: { code: 'CONVERSATION_READ_ONLY' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses conversations of other students', async () => {
      prisma.conversation.findFirst.mockResolvedValue(null);
      await expect(service.sendMessage(OUTSIDER, input)).rejects.toMatchObject({
        status: 404,
      });
    });

    it('answers a simultaneous duplicate with the winner (the loser was rolled back)', async () => {
      prisma.$transaction.mockRejectedValue({ code: 'P2002' });
      prisma.message.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(messageRow({ seq: 5 }));
      const result = await service.sendMessage(ME, input);
      expect(result).toMatchObject({ duplicate: true, message: { seq: 5 } });
      expect(notifier.toUser).not.toHaveBeenCalled();
    });

    it('maps the blank-body database check to MESSAGE_BLANK and rethrows anything else', async () => {
      prisma.$transaction.mockRejectedValueOnce(
        new Error('violates check constraint "messages_body_not_blank"'),
      );
      await expect(service.sendMessage(ME, input)).rejects.toMatchObject({
        response: { code: 'MESSAGE_BLANK' },
      });
      const boom = new Error('connection lost');
      prisma.$transaction.mockRejectedValueOnce(boom);
      await expect(service.sendMessage(ME, input)).rejects.toBe(boom);
    });

    it('allows 20 messages per window per user, then refuses before touching the database', async () => {
      build({ ...DEFAULT_CHAT_LIMITS, messagesPerWindow: 2 });
      linked(false); // fails after the limiter, cheaply
      prisma.message.findUnique.mockResolvedValue(null);
      prisma.conversation.findFirst.mockResolvedValue(conversationRow());
      await expect(service.sendMessage(ME, input)).rejects.toMatchObject({
        status: 403,
      });
      await expect(service.sendMessage(ME, input)).rejects.toMatchObject({
        status: 403,
      });
      const calls = prisma.message.findUnique.mock.calls.length;
      await expect(service.sendMessage(ME, input)).rejects.toBeInstanceOf(
        ChatRateLimitedException,
      );
      expect(prisma.message.findUnique.mock.calls.length).toBe(calls);
      // Another user has their own budget.
      await expect(service.sendMessage(OTHER, input)).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  // ─────────────────────────────── read receipts ───────────────────────────────

  describe('markRead', () => {
    beforeEach(() =>
      prisma.conversation.findFirst.mockResolvedValue(conversationRow()),
    );

    it('moves my watermark forward (capped in SQL) and tells both students', async () => {
      prisma.$queryRaw.mockResolvedValue([{ lastSeq: 4, lastReadSeq: 4 }]);
      const state = await service.markRead(OTHER, CONV, 99, {
        exceptSocketId: 's',
      });
      expect(state).toEqual({
        conversationId: CONV,
        lastReadSeq: 4,
        lastSeq: 4,
        unreadCount: 0,
      });
      const sql = JSON.stringify(prisma.$queryRaw.mock.calls[0]);
      expect(sql).toContain('high_last_read_seq'); // OTHER is the high side
      expect(sql).toContain('LEAST(');
      const event = { conversationId: CONV, userId: OTHER, lastReadSeq: 4 };
      expect(notifier.toUser.mock.calls).toEqual([
        [OTHER, 'conversation:read', event, 's'],
        [ME, 'conversation:read', event],
      ]);
    });

    it('does nothing (and tells no one) when the watermark would not move forward', async () => {
      prisma.$queryRaw.mockResolvedValue([]);
      const state = await service.markRead(ME, CONV, 1);
      expect(state).toMatchObject({
        lastReadSeq: 2,
        lastSeq: 4,
        unreadCount: 2,
      });
      expect(notifier.toUser).not.toHaveBeenCalled();
    });

    it('refuses conversations of other students', async () => {
      prisma.conversation.findFirst.mockResolvedValue(null);
      await expect(service.markRead(OUTSIDER, CONV, 1)).rejects.toMatchObject({
        status: 404,
      });
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });
});
