import { Module } from '@nestjs/common';
import { CreditsService } from '../credits/credits.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { LearningRequestsController } from './learning-requests.controller.js';
import { LearningRequestsService } from './learning-requests.service.js';

@Module({
  imports: [NotificationsModule],
  controllers: [LearningRequestsController],
  providers: [LearningRequestsService, CreditsService],
})
export class LearningRequestsModule {}
