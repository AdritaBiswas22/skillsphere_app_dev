import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { PushJob } from './notification-queues.js';
import { PushSender } from './push-sender.js';

/** A push that waited longer than this (e.g. Redis was down) is no longer useful. */
const MAX_AGE_MS = 60 * 60_000;

/** Sends one notification to the recipient's phones. */
@Injectable()
export class PushDelivery {
  private readonly logger = new Logger(PushDelivery.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: PushSender,
  ) {}

  /** Returns the devices that failed and should be tried again (empty = finished). */
  async deliver(job: PushJob, now = new Date()): Promise<string[]> {
    const notification = await this.prisma.notification.findUnique({
      where: { id: job.notificationId },
    });
    if (
      !notification ||
      notification.readAt ||
      notification.createdAt.getTime() !== job.version ||
      now.getTime() - job.version > MAX_AGE_MS
    ) {
      return [];
    }

    const failed: string[] = [];
    for (const device of await this.activeDevices(notification.userId, now)) {
      if (job.retryDeviceIds && !job.retryDeviceIds.includes(device.id)) {
        continue;
      }
      try {
        if ((await this.sender.send(device.token, notification)) === 'dead') {
          await this.prisma.deviceToken.deleteMany({
            where: { id: device.id },
          });
        }
      } catch (error) {
        this.logger.warn(
          `Push to device ${device.id} failed: ${(error as Error).message}`,
        );
        failed.push(device.id);
      }
    }
    return failed;
  }

  /** Phones whose login session is still active (signed-out phones get nothing). */
  private async activeDevices(userId: string, now: Date) {
    const devices = await this.prisma.deviceToken.findMany({
      where: { userId },
      select: { id: true, token: true, sessionId: true },
    });
    const active = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        familyId: { in: devices.map((device) => device.sessionId) },
        revokedAt: null,
        expiresAt: { gt: now },
      },
      select: { familyId: true },
    });
    const sessions = new Set(active.map((token) => token.familyId));
    return devices.filter((device) => sessions.has(device.sessionId));
  }
}
