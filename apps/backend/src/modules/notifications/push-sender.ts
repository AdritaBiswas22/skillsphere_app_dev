import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cert, initializeApp } from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import type { Env } from '../../config/env.validation.js';
import type { Notification } from '../../generated/prisma/client.js';

/** FCM's answer for a phone it can never reach again (e.g. app uninstalled). */
const DEAD_TOKEN = 'messaging/installation-id-not-registered';

/**
 * Sends through Firebase Cloud Messaging. Switched off (enabled = false) until
 * FIREBASE_SERVICE_ACCOUNT_FILE points to a service-account key.
 */
@Injectable()
export class PushSender {
  private readonly messaging?: Messaging;

  constructor(config: ConfigService<Env, true>) {
    const logger = new Logger(PushSender.name);
    const file = config.get('FIREBASE_SERVICE_ACCOUNT_FILE', { infer: true });
    if (!file) {
      logger.log('Push notifications are off (no Firebase service account)');
      return;
    }
    // Throws at startup if the file is missing or not a service-account key.
    this.messaging = getMessaging(initializeApp({ credential: cert(file) }));
    logger.log('Push notifications are on (Firebase Cloud Messaging)');
  }

  get enabled(): boolean {
    return this.messaging !== undefined;
  }

  /** 'dead' = delete the token. Throws when trying again later may help. */
  async send(token: string, n: Notification): Promise<'sent' | 'dead'> {
    try {
      await this.messaging?.send({
        fid: token,
        notification: { title: n.title, body: n.body },
        data: { notificationId: n.id, type: n.type, entityId: n.entityId },
        // Same tag / collapse id: a repeated push replaces the first one on the phone.
        android: { priority: 'high', notification: { tag: n.id } },
        apns: { headers: { 'apns-collapse-id': n.id } },
      });
      return 'sent';
    } catch (error) {
      if ((error as { code?: string }).code === DEAD_TOKEN) return 'dead';
      throw error;
    }
  }
}
