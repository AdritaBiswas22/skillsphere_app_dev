import { Injectable, Logger } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { userRoom } from './chat.constants.js';

/**
 * Pushes server -> client events to every socket of a user. The gateway
 * attaches the Socket.IO namespace at startup; until then (or in unit tests)
 * events are simply not sent. A failed push never fails the request that
 * caused it - clients catch up with GET .../messages?afterSeq=.
 */
@Injectable()
export class ChatNotifier {
  private readonly logger = new Logger(ChatNotifier.name);
  private server?: Namespace;

  attach(server: Namespace): void {
    this.server = server;
  }

  toUser(
    userId: string,
    event: string,
    payload: unknown,
    exceptSocketId?: string,
  ): void {
    if (!this.server) return;
    try {
      const target = this.server.to(userRoom(userId));
      (exceptSocketId ? target.except(exceptSocketId) : target).emit(
        event,
        payload,
      );
    } catch (error) {
      this.logger.warn(`Could not push ${event}: ${(error as Error).message}`);
    }
  }
}
