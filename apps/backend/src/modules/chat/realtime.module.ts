import { Module } from '@nestjs/common';
import { ChatNotifier } from './chat-notifier.js';

/** Pushes events to a student's open sockets. Shared by chat and notifications. */
@Module({ providers: [ChatNotifier], exports: [ChatNotifier] })
export class RealtimeModule {}
