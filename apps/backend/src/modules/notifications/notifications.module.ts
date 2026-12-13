import { Module } from '@nestjs/common';
import { RealtimeModule } from '../chat/realtime.module.js';
import { DisputeNotificationCatchUp } from './dispute-notification-catch-up.js';
import { NotificationEvents } from './notification-events.js';
import { NotificationQueues } from './notification-queues.js';
import { NotificationWorkers } from './notification-workers.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { PushDelivery } from './push-delivery.js';
import { PushSender } from './push-sender.js';
import { SessionReminders } from './session-reminders.js';

@Module({
  imports: [RealtimeModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationEvents,
    NotificationQueues,
    NotificationWorkers,
    PushDelivery,
    PushSender,
    SessionReminders,
    DisputeNotificationCatchUp,
  ],
  exports: [NotificationEvents],
})
export class NotificationsModule {}
