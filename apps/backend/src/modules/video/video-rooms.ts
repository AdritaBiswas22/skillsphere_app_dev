import { createHmac } from 'node:crypto';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type Room, RoomServiceClient } from 'livekit-server-sdk';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ifLaunched } from '../credits/launch.js';

/** The room is open this long before the start and after the end. */
const MARGIN_MS = 15 * 60_000;
/** LiveKit keeps an empty room this long: as long as its tokens are valid. */
const EMPTY_ROOM_SECONDS = 10 * 60;
/** How often all rooms are checked, and how soon again after a failure. */
const CHECK_MS = 60_000;
const RETRY_MS = 10_000;

interface SessionTimes {
  startsAt: Date;
  endsAt: Date;
}

/** Only the agreed times count, never a proposed new time. */
export const opensAt = (session: SessionTimes) =>
  session.startsAt.getTime() - MARGIN_MS;
export const closesAt = (session: SessionTimes) =>
  session.endsAt.getTime() + MARGIN_MS;

/** What the backend writes on a room, so it needs no table of its own. */
interface RoomNote {
  sessionId: string;
  /** Set after a reported problem: the students in the room at that moment. */
  present?: string[];
}

interface RoomSession extends SessionTimes {
  id: string;
  status: string;
  teacherId: string;
  learnerId: string;
  disputedAt?: Date | null; // Unknown before the Phase 11 launch.
}

/** Why LiveKit didn't work, without details of the LiveKit project. */
export function failure(error: unknown): string {
  const { status } = error as { status?: unknown };
  return typeof status === 'number' ? `HTTP ${status}` : 'no answer';
}

/**
 * Opens the video rooms and closes them again: after a cancellation, after a
 * move to another time, and 15 minutes after the agreed end. After a reported
 * problem, only students who were in the room at that moment keep their access.
 *
 * It only reads sessions, so it can't change a dispute or credits. Like
 * AutoCompletion it needs no Redis and remembers nothing: every check compares
 * the rooms in LiveKit with the database, so it can be repeated at any time.
 */
@Injectable()
export class VideoRooms implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(VideoRooms.name);
  private timer?: NodeJS.Timeout;
  private running: Promise<void> = Promise.resolve();
  private stopped = false;
  private failing = false;
  /** The same as `RoomNote.present`, until LiveKit has stored it. */
  private readonly present = new Map<string, string[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    this.check();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  /** The LiveKit project, or nothing if video classes are not set up. */
  settings() {
    const url = this.config.get('LIVEKIT_URL', { infer: true });
    const key = this.config.get('LIVEKIT_API_KEY', { infer: true });
    const secret = this.config.get('LIVEKIT_API_SECRET', { infer: true });
    return url && key && secret ? { url, key, secret } : undefined;
  }

  /** Creates the room of a session, or finds the existing one. Returns its name. */
  async open(sessionId: string): Promise<string> {
    const name = this.roomName(sessionId);
    const note: RoomNote = { sessionId };
    await this.liveKit().createRoom({
      name,
      maxParticipants: 2,
      emptyTimeout: EMPTY_ROOM_SECONDS,
      departureTimeout: EMPTY_ROOM_SECONDS,
      metadata: JSON.stringify(note),
    });
    // It must also close on time, or now if the session was just cancelled.
    this.check();
    return name;
  }

  /**
   * After a reported problem: the room, for a student who was in it at that
   * moment. Nothing if that isn't certain or the room is gone: it is never
   * created again.
   */
  async findAfterDispute(
    sessionId: string,
    userId: string,
  ): Promise<string | undefined> {
    const name = this.roomName(sessionId);
    const [room] = await this.liveKit().listRooms([name]);
    const present = room && this.noteOf(room)?.present;
    return present?.includes(userId) ? name : undefined;
  }

  /**
   * Checks all rooms now, in the background: the caller never waits for LiveKit
   * or fails because of it. One check after the other, never two at once.
   */
  check(): void {
    this.running = this.running.then(() => this.run());
  }

  private async run(): Promise<void> {
    if (this.stopped) return;
    let next = CHECK_MS;
    try {
      if (this.settings()) next = await this.syncAll();
      this.failing = false;
    } catch (error) {
      next = RETRY_MS;
      // Once per outage.
      if (!this.failing) {
        this.logger.warn(
          `Video rooms could not be checked (${failure(error)}), trying again`,
        );
      }
      this.failing = true;
    }
    clearTimeout(this.timer);
    if (!this.stopped) this.timer = setTimeout(() => this.check(), next);
  }

  /** Returns when to check again, in ms: at the latest when the next room closes. */
  private async syncAll(): Promise<number> {
    const rooms = (await this.liveKit().listRooms()).flatMap((room) => {
      const note = this.noteOf(room);
      return note ? [{ name: room.name, note }] : [];
    });
    if (rooms.length === 0) return CHECK_MS;

    const sessions: RoomSession[] = await this.prisma.learningSession.findMany({
      where: { id: { in: rooms.map(({ note }) => note.sessionId) } },
      select: {
        id: true,
        status: true,
        startsAt: true,
        endsAt: true,
        teacherId: true,
        learnerId: true,
        ...ifLaunched({ disputedAt: true }),
      },
    });
    const now = Date.now();
    // One room's failure doesn't stop the others.
    await allSteps(
      rooms.map(async ({ name, note }) => {
        const session = sessions.find(({ id }) => id === note.sessionId);
        // Another database that uses the same LiveKit project.
        if (session) await this.sync(name, note, session, now);
      }),
    );
    const closing = sessions.map((session) => closesAt(session) - now);
    return Math.min(CHECK_MS, ...closing.filter((ms) => ms > 0));
  }

  /** Takes the access from everyone who may not be in the room (any more). */
  private async sync(
    name: string,
    note: RoomNote,
    session: RoomSession,
    now: number,
  ): Promise<void> {
    const students = [session.teacherId, session.learnerId];
    const open =
      session.status !== 'CANCELLED' &&
      now >= opensAt(session) &&
      now < closesAt(session);
    const disputedAt = open && session.disputedAt;
    let allowed = open ? students : [];
    if (disputedAt) {
      allowed =
        note.present ??
        this.present.get(session.id) ??
        (await this.findPresent(name, students, disputedAt));
      this.present.set(session.id, allowed);
    }

    const steps: Promise<unknown>[] = students
      .filter((student) => !allowed.includes(student))
      .map((student) => this.revoke(name, student));
    if (disputedAt && !note.present) {
      const updated: RoomNote = { ...note, present: allowed };
      steps.push(
        ignoreMissing(
          this.liveKit().updateRoomMetadata(name, JSON.stringify(updated)),
        ),
      );
    }
    // Before deleting: a token that is not revoked could be used again.
    await allSteps(steps);
    if (allowed.length === 0) {
      await ignoreMissing(this.liveKit().deleteRoom(name));
      this.logger.log(`Video room of session ${session.id} closed`);
    }
  }

  /**
   * Who was in the room when the problem was reported. Someone who came in later
   * doesn't count, also when LiveKit could only be asked later.
   */
  private async findPresent(
    name: string,
    students: string[],
    disputedAt: Date,
  ): Promise<string[]> {
    const inside = await this.liveKit().listParticipants(name);
    return students.filter((student) =>
      inside.some(
        ({ identity, joinedAtMs }) =>
          identity === student && Number(joinedAtMs) <= disputedAt.getTime(),
      ),
    );
  }

  /** Makes every token from before now useless and disconnects the student. */
  private async revoke(name: string, student: string): Promise<void> {
    const revokeTokenTs = BigInt(Math.floor(Date.now() / 1000) + 1);
    await ignoreMissing(
      this.liveKit().removeParticipant(name, student, { revokeTokenTs }),
    );
  }

  /** The note on a room, unless the room isn't one of ours. */
  private noteOf({ name, metadata }: Room): RoomNote | undefined {
    try {
      const note = JSON.parse(metadata) as RoomNote;
      if (name !== this.roomName(note.sessionId)) return undefined;
      if (!Array.isArray(note.present)) delete note.present;
      return note;
    } catch {
      return undefined;
    }
  }

  /** The same for both students, and impossible to guess without the secret. */
  private roomName(sessionId: string): string {
    return createHmac('sha256', this.settings()?.secret ?? '')
      .update(`video-room:${sessionId}`)
      .digest('base64url');
  }

  private liveKit(): RoomServiceClient {
    const settings = this.settings();
    if (!settings) throw new Error('LiveKit is not set up');
    const { url, key, secret } = settings;
    // No failover: it would print the address of the LiveKit project.
    return new RoomServiceClient(url, key, secret, { failover: false });
  }
}

/** Every step is tried, also when another one fails. Then the failure counts. */
async function allSteps(steps: Promise<unknown>[]): Promise<void> {
  for (const result of await Promise.allSettled(steps)) {
    if (result.status === 'rejected') throw result.reason;
  }
}

/** The room or the student is already gone: nothing left to do. */
async function ignoreMissing(call: Promise<unknown>): Promise<void> {
  try {
    await call;
  } catch (error) {
    if ((error as { status?: unknown }).status !== 404) throw error;
  }
}
