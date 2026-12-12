import { Module } from '@nestjs/common';
import { CreditsService } from '../credits/credits.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { DisputesController } from './disputes/disputes.controller.js';
import { DisputesService } from './disputes/disputes.service.js';
import { RESOLUTION_LAUNCHED } from './disputes/resolution-launch.js';

/**
 * Administration (Phase 12).
 *
 * Rules for every controller added here:
 * - declare it with @AdminController('<path>'), never @Controller();
 * - list it in `controllers` below (admin.module.spec.ts checks that each one
 *   requires the ADMIN role);
 * - a forgotten decorator is still caught: RolesGuard requires ADMIN for every
 *   path under /api/v1/admin.
 *
 * The dispute endpoints exist only once the Phase 11 and 12 schema is launched
 * (RESOLUTION_LAUNCHED); before that, /admin/disputes is simply not found.
 * SessionsModule provides the one VideoRooms instance (rooms close after a
 * refund), NotificationsModule the notification events.
 */
@Module({
  imports: RESOLUTION_LAUNCHED ? [SessionsModule, NotificationsModule] : [],
  controllers: RESOLUTION_LAUNCHED ? [DisputesController] : [],
  providers: RESOLUTION_LAUNCHED ? [DisputesService, CreditsService] : [],
})
export class AdminModule {}
