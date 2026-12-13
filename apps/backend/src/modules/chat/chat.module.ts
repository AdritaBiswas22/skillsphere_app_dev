import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { CHAT_LIMITS, DEFAULT_CHAT_LIMITS } from './chat.constants.js';
import { ChatController } from './chat.controller.js';
import { ChatGateway } from './chat.gateway.js';
import { ChatService } from './chat.service.js';
import { RealtimeModule } from './realtime.module.js';

@Module({
  // AuthModule provides the access-token and session checks for socket handshakes.
  imports: [AuthModule, NotificationsModule, RealtimeModule],
  controllers: [ChatController],
  providers: [
    ChatService,
    ChatGateway,
    { provide: CHAT_LIMITS, useValue: DEFAULT_CHAT_LIMITS },
  ],
})
export class ChatModule {}
