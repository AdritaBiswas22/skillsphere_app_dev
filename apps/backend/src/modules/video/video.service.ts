import {
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { BookingErrorCode } from '../sessions/booking.errors.js';
import { SessionsService } from '../sessions/sessions.service.js';
import type { VideoJoinDto } from './dto/video.dto.js';
import { closesAt, failure, opensAt, VideoRooms } from './video-rooms.js';
import { VideoErrorCode } from './video.errors.js';

/**
 * A token must be used within this time. It doesn't limit a running call: LiveKit
 * gives connected students new tokens, which are valid for 10 minutes.
 */
const TOKEN_SECONDS = 5 * 60;

/** Lets the two participants of a booked session into its video room. */
@Injectable()
export class VideoService {
  private readonly logger = new Logger(VideoService.name);

  constructor(
    private readonly sessions: SessionsService,
    private readonly rooms: VideoRooms,
  ) {}

  async join(userId: string, sessionId: string): Promise<VideoJoinDto> {
    const session = await this.checkMayJoin(userId, sessionId);

    const settings = this.rooms.settings();
    if (!settings) throw this.unavailable();
    let room: string | undefined;
    try {
      room = session.dispute
        ? await this.rooms.findAfterDispute(sessionId, userId)
        : await this.rooms.open(sessionId);
    } catch (error) {
      this.logger.warn(`LiveKit is not available (${failure(error)})`);
      throw this.unavailable();
    }
    // The session could have been cancelled or disputed in the meantime.
    const current = await this.checkMayJoin(userId, sessionId);
    if (!room || (current.dispute && !session.dispute)) {
      throw new ConflictException({
        message:
          'A problem was reported for this session. Only students who were in the video class at that moment can return to it.',
        code: BookingErrorCode.SESSION_DISPUTED,
      });
    }

    const token = new AccessToken(settings.key, settings.secret, {
      identity: userId,
      ttl: TOKEN_SECONDS,
    });
    token.addGrant({
      room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE],
      canPublishData: false,
    });
    const expiresAt = new Date(Date.now() + TOKEN_SECONDS * 1000);
    return { url: settings.url, token: await token.toJwt(), expiresAt };
  }

  private async checkMayJoin(userId: string, sessionId: string) {
    // "Not found" for everyone except the two participants.
    const session = await this.sessions.get(userId, sessionId);
    if (session.status !== 'SCHEDULED') {
      throw new ConflictException({
        message: 'This session was cancelled or is already completed.',
        code: BookingErrorCode.SESSION_NOT_SCHEDULED,
      });
    }
    // The agreed times. A proposed new time counts only once it is accepted.
    const now = Date.now();
    if (now < opensAt(session)) {
      throw new ConflictException({
        message: 'The video class opens 15 minutes before the session starts.',
        code: VideoErrorCode.VIDEO_NOT_OPEN,
      });
    }
    if (now >= closesAt(session)) {
      throw new ConflictException({
        message: 'The video class has closed.',
        code: VideoErrorCode.VIDEO_CLOSED,
      });
    }
    return session;
  }

  private unavailable() {
    return new ServiceUnavailableException({
      message: 'Video classes are not available right now.',
      code: VideoErrorCode.VIDEO_UNAVAILABLE,
    });
  }
}
