import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { isUniqueViolation } from '../sessions/booking-db.js';
import { chatPartners } from './chat-eligibility.js';
import { ChatNotifier } from './chat-notifier.js';
import { CHAT_LIMITS, type ChatLimits, ChatEvent } from './chat.constants.js';
import {
  ChatErrors,
  ChatRateLimitedException,
  violatesConstraint,
} from './chat.errors.js';
import {
  CONVERSATION_INCLUDE,
  MESSAGE_SELECT,
  type MessageRow,
  type Side,
  orderedPair,
  otherParticipantId,
  sideOf,
  toConversation,
  toMessage,
  unreadCount,
  watermarksFor,
} from './chat.mapper.js';
import type {
  ConversationDto,
  ConversationListQueryDto,
  ConversationPageDto,
  MessageHistoryQueryDto,
  MessagePageDto,
  ReadStateDto,
  SendMessageResultDto,
  UnreadSummaryDto,
} from './dto/chat.dto.js';
import { SlidingWindowLimiter } from './sliding-window-limiter.js';

export interface SendMessageInput {
  conversationId: string;
  body: string;
  clientMessageId: string;
}

/** Lets the gateway skip the socket that triggered an event (it gets an acknowledgement instead). */
export interface ChatOrigin {
  exceptSocketId?: string;
}

/** Server -> client payload of message:new (per recipient: status/unread differ). */
export interface MessageNewEvent {
  message: ReturnType<typeof toMessage>;
  conversation: {
    id: string;
    lastSeq: number;
    lastMessageAt: string;
    unreadCount: number;
  };
}

/** Server -> client payload of conversation:read. */
export interface ReadUpdatedEvent {
  conversationId: string;
  /** Whose watermark moved. */
  userId: string;
  lastReadSeq: number;
}

interface ParticipantConversation {
  id: string;
  userLowId: string;
  userHighId: string;
  lastSeq: number;
  lowLastReadSeq: number;
  highLastReadSeq: number;
}

const PARTICIPANT_CONVERSATION_SELECT = {
  id: true,
  userLowId: true,
  userHighId: true,
  lastSeq: true,
  lowLastReadSeq: true,
  highLastReadSeq: true,
} as const satisfies Prisma.ConversationSelect;

/** Column names are chosen from this fixed list only, never from input. */
const READ_COLUMN: Record<Side, Prisma.Sql> = {
  low: Prisma.raw('low_last_read_seq'),
  high: Prisma.raw('high_last_read_seq'),
};

/**
 * Conversations, messages and read receipts. Used by the REST controller and
 * the Socket.IO gateway, so both paths enforce exactly the same rules.
 *
 * Sending a message (one transaction, READ COMMITTED):
 *   1. UPDATE conversations SET last_seq = last_seq + 1, ... RETURNING last_seq
 *      - the row lock queues concurrent senders of the same conversation;
 *   2. INSERT the message with exactly that number;
 *   3. COMMIT - the deferred database check confirms the number has its message.
 * Any failure rolls back both steps, so numbers stay gap-free and ordered.
 * Socket events (message:new, then conversation:read for the sender's moved
 * watermark) are pushed only after the commit succeeded.
 */
@Injectable()
export class ChatService {
  private readonly sendLimiter: SlidingWindowLimiter;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: ChatNotifier,
    private readonly events: NotificationEvents,
    @Inject(CHAT_LIMITS) private readonly limits: ChatLimits,
  ) {
    this.sendLimiter = new SlidingWindowLimiter(
      limits.messagesPerWindow,
      limits.messageWindowMs,
    );
  }

  // ─────────────────────────────── conversations ───────────────────────────────

  /** My conversations that have messages, most recent first. */
  async listConversations(
    me: string,
    query: ConversationListQueryDto,
  ): Promise<ConversationPageDto> {
    const where = {
      OR: [{ userLowId: me }, { userHighId: me }],
      lastSeq: { gt: 0 },
    } satisfies Prisma.ConversationWhereInput;
    const [total, rows] = await Promise.all([
      this.prisma.conversation.count({ where }),
      this.prisma.conversation.findMany({
        where,
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: CONVERSATION_INCLUDE,
      }),
    ]);
    const partners = await chatPartners(
      this.prisma,
      me,
      rows.map((row) => otherParticipantId(row, me)),
    );
    return {
      items: rows.map((row) =>
        toConversation(row, me, partners.has(otherParticipantId(row, me))),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  async unreadSummary(me: string): Promise<UnreadSummaryDto> {
    const [row] = await this.prisma.$queryRaw<
      { conversations: number; messages: number }[]
    >`
      SELECT count(*) FILTER (WHERE unread > 0)::int AS conversations,
             coalesce(sum(unread), 0)::int AS messages
        FROM (
          SELECT CASE WHEN user_low_id = ${me}::uuid
                      THEN last_seq - low_last_read_seq
                      ELSE last_seq - high_last_read_seq END AS unread
            FROM conversations
           WHERE user_low_id = ${me}::uuid OR user_high_id = ${me}::uuid
        ) mine`;
    return {
      conversations: row?.conversations ?? 0,
      messages: row?.messages ?? 0,
    };
  }

  /**
   * Returns THE conversation of the pair, creating it on first use. Creating
   * needs an eligible link; an existing conversation is always returned
   * (read-only when the link has ended).
   */
  async openConversation(
    me: string,
    participantId: string,
  ): Promise<ConversationDto> {
    if (participantId === me) throw ChatErrors.self();
    const [userLowId, userHighId] = orderedPair(me, participantId);
    const pair = { userLowId_userHighId: { userLowId, userHighId } };
    const canSend = (await chatPartners(this.prisma, me, [participantId])).has(
      participantId,
    );

    let row = await this.prisma.conversation.findUnique({
      where: pair,
      include: CONVERSATION_INCLUDE,
    });
    if (!row) {
      if (!canSend) throw ChatErrors.notAllowed();
      try {
        row = await this.prisma.conversation.create({
          data: { userLowId, userHighId },
          include: CONVERSATION_INCLUDE,
        });
      } catch (error) {
        // Both students opened it at the same moment: the unique pair index kept one.
        if (!isUniqueViolation(error)) throw error;
        row = await this.prisma.conversation.findUniqueOrThrow({
          where: pair,
          include: CONVERSATION_INCLUDE,
        });
      }
    }
    return toConversation(row, me, canSend);
  }

  async getConversation(
    me: string,
    conversationId: string,
  ): Promise<ConversationDto> {
    const row = await this.prisma.conversation.findFirst({
      where: {
        id: conversationId,
        OR: [{ userLowId: me }, { userHighId: me }],
      },
      include: CONVERSATION_INCLUDE,
    });
    if (!row) throw ChatErrors.conversationNotFound();
    const other = otherParticipantId(row, me);
    const canSend = (await chatPartners(this.prisma, me, [other])).has(other);
    return toConversation(row, me, canSend);
  }

  // ─────────────────────────────── messages ───────────────────────────────

  /**
   * One page of history, always returned oldest first:
   *   - no cursor: the latest messages;
   *   - beforeSeq: older messages (scrolling up);
   *   - afterSeq: newer messages (catching up after a reconnect).
   */
  async listMessages(
    me: string,
    conversationId: string,
    query: MessageHistoryQueryDto,
  ): Promise<MessagePageDto> {
    if (query.beforeSeq !== undefined && query.afterSeq !== undefined) {
      throw ChatErrors.historyQuery();
    }
    const conv = await this.findParticipantConversation(me, conversationId);
    const limit = Math.min(query.limit, this.limits.historyPageSize);
    const forward = query.afterSeq !== undefined;

    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        ...(forward
          ? { seq: { gt: query.afterSeq } }
          : query.beforeSeq !== undefined
            ? { seq: { lt: query.beforeSeq } }
            : {}),
      },
      orderBy: { seq: forward ? 'asc' : 'desc' },
      take: limit + 1,
      select: MESSAGE_SELECT,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    if (!forward) page.reverse();

    const marks = watermarksFor(conv, me);
    const other = otherParticipantId(conv, me);
    const canSend = (await chatPartners(this.prisma, me, [other])).has(other);
    return {
      items: page.map((row) => toMessage(row, me, marks.other)),
      hasMore,
      lastSeq: Math.max(conv.lastSeq, page.at(-1)?.seq ?? 0),
      myLastReadSeq: marks.mine,
      otherLastReadSeq: marks.other,
      canSend,
    };
  }

  /**
   * Stores a message and pushes it to both participants. Re-sending a
   * clientMessageId returns the stored message (duplicate: true) and creates nothing.
   */
  async sendMessage(
    me: string,
    input: SendMessageInput,
    origin: ChatOrigin = {},
  ): Promise<SendMessageResultDto> {
    const limit = this.sendLimiter.consume(me);
    if (!limit.allowed) throw new ChatRateLimitedException(limit.retryAfterMs);

    const earlier = await this.findByClientMessageId(me, input.clientMessageId);
    if (earlier) return this.replay(me, earlier, input.conversationId);

    const conv = await this.findParticipantConversation(
      me,
      input.conversationId,
    );
    const side = sideOf(conv, me) as Side;
    const other = otherParticipantId(conv, me);
    if (!(await chatPartners(this.prisma, me, [other])).has(other)) {
      throw ChatErrors.readOnly();
    }

    let stored: { message: MessageRow; conversation: StoredState };
    try {
      stored = await this.prisma.$transaction((tx) =>
        this.appendMessage(tx, conv.id, me, side, input),
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        // The same clientMessageId was sent twice at the same moment: the
        // other attempt won and this one was rolled back (number included).
        const winner = await this.findByClientMessageId(
          me,
          input.clientMessageId,
        );
        if (winner) return this.replay(me, winner, input.conversationId);
      }
      if (violatesConstraint(error, 'messages_body_not_blank'))
        throw ChatErrors.blank();
      throw error;
    }

    // Only reached after COMMIT: a failed or rolled-back send (and a duplicate,
    // which returned above) pushes nothing. The notification comes first, so a
    // student who reads the message at once also marks it as read.
    await Promise.all([
      this.events.chatMessage({
        conversationId: conv.id,
        senderId: me,
        recipientId: other,
        body: stored.message.body,
        createdAt: stored.message.createdAt,
      }),
      this.events.chatRead(me, conv.id), // Answering means I have read the chat.
    ]);
    this.pushNewMessage(conv, me, other, stored, origin);
    const marks = watermarksFor({ ...conv, ...stored.conversation }, me);
    // The send moved my watermark to my new message (always forward: its
    // number is new). Tell both students, so the other student's earlier
    // messages turn SEEN at once, exactly as after conversation:read.
    this.pushReadUpdated(conv, me, marks.mine, origin);
    return {
      message: toMessage(stored.message, me, marks.other),
      duplicate: false,
    };
  }

  /**
   * Moves my read watermark forward to `seq` (capped at the latest message).
   * Never moves it back; tells both participants when it actually moved.
   */
  async markRead(
    me: string,
    conversationId: string,
    seq: number,
    origin: ChatOrigin = {},
  ): Promise<ReadStateDto> {
    const conv = await this.findParticipantConversation(me, conversationId);
    const column = READ_COLUMN[sideOf(conv, me) as Side];
    const moved = await this.prisma.$queryRaw<
      { lastSeq: number; lastReadSeq: number }[]
    >`
      UPDATE conversations
         SET ${column} = LEAST(${seq}::int, last_seq)
       WHERE id = ${conversationId}::uuid
         AND ${column} < LEAST(${seq}::int, last_seq)
      RETURNING last_seq AS "lastSeq", ${column} AS "lastReadSeq"`;

    let state: { lastSeq: number; lastReadSeq: number };
    if (moved.length > 0) {
      state = moved[0];
      if (state.lastReadSeq === state.lastSeq) {
        await this.events.chatRead(me, conversationId);
      }
      this.pushReadUpdated(conv, me, state.lastReadSeq, origin);
    } else {
      const fresh = await this.findParticipantConversation(me, conversationId);
      state = {
        lastSeq: fresh.lastSeq,
        lastReadSeq: watermarksFor(fresh, me).mine,
      };
    }
    return {
      conversationId,
      lastReadSeq: state.lastReadSeq,
      lastSeq: state.lastSeq,
      unreadCount: unreadCount(state.lastSeq, state.lastReadSeq),
    };
  }

  // ─────────────────────────────── internals ───────────────────────────────

  private async findParticipantConversation(
    me: string,
    conversationId: string,
  ): Promise<ParticipantConversation> {
    const conv = await this.prisma.conversation.findFirst({
      where: {
        id: conversationId,
        OR: [{ userLowId: me }, { userHighId: me }],
      },
      select: PARTICIPANT_CONVERSATION_SELECT,
    });
    if (!conv) throw ChatErrors.conversationNotFound();
    return conv;
  }

  private findByClientMessageId(
    me: string,
    clientMessageId: string,
  ): Promise<MessageRow | null> {
    return this.prisma.message.findUnique({
      where: { senderId_clientMessageId: { senderId: me, clientMessageId } },
      select: MESSAGE_SELECT,
    });
  }

  /** The stored original of a retried message. */
  private async replay(
    me: string,
    message: MessageRow,
    conversationId: string,
  ): Promise<SendMessageResultDto> {
    if (message.conversationId !== conversationId)
      throw ChatErrors.clientIdConflict();
    const conv = await this.findParticipantConversation(me, conversationId);
    return {
      message: toMessage(message, me, watermarksFor(conv, me).other),
      duplicate: true,
    };
  }

  /** Steps 1 + 2 of a send, inside the caller's transaction. */
  private async appendMessage(
    tx: Prisma.TransactionClient,
    conversationId: string,
    me: string,
    side: Side,
    input: SendMessageInput,
  ): Promise<{ message: MessageRow; conversation: StoredState }> {
    // One server timestamp for both the message and the conversation, so
    // created_at and last_message_at are always the same instant.
    const now = new Date();

    // 1. Allocate the next number: an atomic UPDATE ... SET last_seq = last_seq + 1.
    //    Its row lock is held until COMMIT/ROLLBACK, so concurrent senders of
    //    this conversation wait here and each gets the next number.
    const { lastSeq } = await tx.conversation.update({
      where: { id: conversationId },
      data: { lastSeq: { increment: 1 }, lastMessageAt: now },
      select: { lastSeq: true },
    });
    // The sender has read their own message (and everything before it).
    const conversation = await tx.conversation.update({
      where: { id: conversationId },
      data:
        side === 'low'
          ? { lowLastReadSeq: lastSeq }
          : { highLastReadSeq: lastSeq },
      select: { lastSeq: true, lowLastReadSeq: true, highLastReadSeq: true },
    });

    // 2. Store the message with exactly that number and the same timestamp.
    const message = await tx.message.create({
      data: {
        conversationId,
        senderId: me,
        seq: lastSeq,
        body: input.body,
        clientMessageId: input.clientMessageId,
        createdAt: now,
      },
      select: MESSAGE_SELECT,
    });
    return { message, conversation: { ...conversation, lastMessageAt: now } };
  }

  private pushNewMessage(
    conv: ParticipantConversation,
    me: string,
    other: string,
    stored: { message: MessageRow; conversation: StoredState },
    origin: ChatOrigin,
  ): void {
    const state = { ...conv, ...stored.conversation };
    const lastMessageAt = stored.conversation.lastMessageAt.toISOString();
    for (const userId of [me, other]) {
      const marks = watermarksFor(state, userId);
      const event: MessageNewEvent = {
        message: toMessage(stored.message, userId, marks.other),
        conversation: {
          id: conv.id,
          lastSeq: state.lastSeq,
          lastMessageAt,
          unreadCount: unreadCount(state.lastSeq, marks.mine),
        },
      };
      this.notifier.toUser(
        userId,
        ChatEvent.MESSAGE_NEW,
        event,
        userId === me ? origin.exceptSocketId : undefined,
      );
    }
  }

  /**
   * conversation:read for a watermark that has just moved (and is stored):
   * to the reader's other sockets and to the other student.
   */
  private pushReadUpdated(
    conv: ParticipantConversation,
    me: string,
    lastReadSeq: number,
    origin: ChatOrigin,
  ): void {
    const event: ReadUpdatedEvent = {
      conversationId: conv.id,
      userId: me,
      lastReadSeq,
    };
    this.notifier.toUser(
      me,
      ChatEvent.READ_UPDATED,
      event,
      origin.exceptSocketId,
    );
    this.notifier.toUser(
      otherParticipantId(conv, me),
      ChatEvent.READ_UPDATED,
      event,
    );
  }
}

interface StoredState {
  lastSeq: number;
  lowLastReadSeq: number;
  highLastReadSeq: number;
  lastMessageAt: Date;
}
