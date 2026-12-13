import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  Notification,
  NotificationType,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ChatNotifier } from '../chat/chat-notifier.js';
import { isUniqueViolation } from '../sessions/booking-db.js';
import type {
  NotificationDto,
  NotificationListQueryDto,
  NotificationPageDto,
  NotificationUnreadDto,
  RegisterDeviceDto,
} from './dto/notifications.dto.js';
import { NotificationQueues } from './notification-queues.js';
import { PushSender } from './push-sender.js';

/** Server -> client socket event (namespace /chat): a new entry in my notification centre. */
export const NOTIFICATION_NEW = 'notification:new';

/**
 * Chat pushes wait a moment: if the student is already reading the chat the
 * notification is read by then, and several quick messages become one push.
 */
const CHAT_PUSH_DELAY_MS = 3_000;

export interface NewNotification {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  entityId: string;
  /** Names the event; the same event never notifies a student twice. */
  dedupeKey: string;
  createdAt?: Date;
}

function toDto(row: Notification): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    entityId: row.entityId,
    isRead: row.readAt !== null,
    createdAt: row.createdAt,
  };
}

/** A student's notification centre. Every query is limited to the caller's own rows. */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sockets: ChatNotifier,
    private readonly queues: NotificationQueues,
    private readonly sender: PushSender,
  ) {}

  async list(
    userId: string,
    query: NotificationListQueryDto,
  ): Promise<NotificationPageDto> {
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.notification.count({ where: { userId } }),
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: rows.map(toDto),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  async unreadCount(userId: string): Promise<NotificationUnreadDto> {
    const unread = await this.prisma.notification.count({
      where: { userId, readAt: null },
    });
    return { unread };
  }

  async markRead(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (count > 0) return;
    // Already read is fine; someone else's id gets the same 404 as a missing one.
    const mine = await this.prisma.notification.count({
      where: { id, userId },
    });
    if (mine === 0) throw this.notFound();
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.notification.deleteMany({
      where: { id, userId },
    });
    if (count === 0) throw this.notFound();
  }

  /** One phone per login session; a token always belongs to whoever signed in last. */
  async registerDevice(
    userId: string,
    sessionId: string,
    { token, platform }: RegisterDeviceDto,
  ): Promise<void> {
    try {
      await this.prisma.$transaction([
        this.prisma.deviceToken.deleteMany({
          where: { OR: [{ token }, { sessionId }] },
        }),
        this.prisma.deviceToken.create({
          data: { userId, sessionId, token, platform },
        }),
      ]);
    } catch (error) {
      // Two identical registrations at once: the other one just stored it.
      if (!isUniqueViolation(error)) throw error;
    }
  }

  /**
   * Stores a notification and announces it (socket + push). Never throws: a
   * problem here must not fail the booking or message that caused it.
   */
  async notify(
    input: NewNotification,
    { push = true }: { push?: boolean } = {},
  ): Promise<void> {
    try {
      await this.notifyOrThrow(input, push);
    } catch (error) {
      this.logger.error(
        `Could not create a ${input.type} notification: ${(error as Error).message}`,
      );
    }
  }

  /**
   * The same for background jobs, which are retried when this fails. False =
   * this event was already announced, so a repeated job changes nothing.
   */
  async notifyOrThrow(input: NewNotification, push = true): Promise<boolean> {
    const row = await this.store(input);
    if (!row) return false;
    this.sockets.toUser(row.userId, NOTIFICATION_NEW, toDto(row));
    if (push && this.sender.enabled) {
      this.queues.addPush(
        { notificationId: row.id, version: row.createdAt.getTime() },
        row.type === 'CHAT_MESSAGE' ? CHAT_PUSH_DELAY_MS : 0,
      );
    }
    return true;
  }

  /** The student has read the chat, so its notification is read too. Never throws. */
  async markChatRead(userId: string, conversationId: string): Promise<void> {
    try {
      await this.prisma.notification.updateMany({
        where: {
          userId,
          type: 'CHAT_MESSAGE',
          entityId: conversationId,
          readAt: null,
        },
        data: { readAt: new Date() },
      });
    } catch (error) {
      this.logger.error(
        `Could not mark a chat notification as read: ${(error as Error).message}`,
      );
    }
  }

  private async store(input: NewNotification): Promise<Notification | null> {
    if (input.type === 'CHAT_MESSAGE') {
      // One entry per conversation: a newer message refreshes it instead of adding another.
      const [updated] = await this.prisma.notification.updateManyAndReturn({
        where: {
          userId: input.userId,
          dedupeKey: input.dedupeKey,
          createdAt: { lt: input.createdAt },
        },
        data: {
          title: input.title,
          body: input.body,
          createdAt: input.createdAt,
          readAt: null,
        },
      });
      if (updated) return updated;
    }
    const [created] = await this.prisma.notification.createManyAndReturn({
      data: [input],
      skipDuplicates: true,
    });
    return created ?? null;
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      message: 'Notification not found.',
      code: 'NOTIFICATION_NOT_FOUND',
    });
  }
}
