import { Module } from '@nestjs/common';
import { CreditsService } from '../credits/credits.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { VideoRooms } from '../video/video-rooms.js';
import { AutoCompletion } from './auto-completion.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

@Module({
  imports: [NotificationsModule],
  controllers: [SessionsController],
  providers: [SessionsService, CreditsService, AutoCompletion, VideoRooms],
  exports: [SessionsService, VideoRooms],
})
export class SessionsModule {}
