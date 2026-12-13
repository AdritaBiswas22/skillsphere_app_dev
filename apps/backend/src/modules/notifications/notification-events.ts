import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { DisputeOutcome } from '../admin/disputes/dto/disputes.dto.js';
import {
  RESOLUTION_LAUNCHED,
  RESOLUTION_NOTIFICATION,
} from '../admin/disputes/resolution-launch.js';
import { ChatNotifier } from '../chat/chat-notifier.js';
import { LAUNCHED, LAUNCHED_NOTIFICATIONS } from '../credits/launch.js';
import type { LearningRequestDto } from '../learning-requests/dto/learning-requests.dto.js';
import type { SessionDto } from '../sessions/dto/sessions.dto.js';
import { NotificationsService } from './notifications.service.js';
import { SessionReminders } from './session-reminders.js';

/** Socket event: another student changed one of my requests or sessions. */
const BOOKINGS_CHANGED = 'bookings:changed';

/** Socket event, administrators only: a dispute was reported or decided. */
export const DISPUTES_CHANGED = 'disputes:changed';

/** The longest notification text the database stores (characters). */
const BODY_LENGTH = 300;

/** A decided dispute, as both participants may know it (decisions E and L). */
export interface ResolvedDispute {
  sessionId: string;
  skillName: string;
  teacherId: string;
  learnerId: string;
  outcome: DisputeOutcome;
  /** The public note; the private note is never passed here. */
  note: string;
  toLearner: number;
  toTeacher: number;
}

/** A reported dispute, as the administrators may know it (decision H). */
export interface ReportedDispute {
  sessionId: string;
  skillName: string;
  /** The display name of the student who reported it (never the reason). */
  reporterName: string;
  teacherId: string;
  learnerId: string;
}

/** A dispute notification that failed is tried again this often (every minute). */
const RETRY_LIMIT = 30;

/** What the decision means, in plain words (decision D: also for free sessions). */
const DECIDED: Record<DisputeOutcome, string> = {
  LEARNER_REFUNDED: 'the session is cancelled',
  SPLIT: 'the credits are split between you',
  TEACHER_PAID: 'the session counts as completed',
};

/** Characters of a chat message shown in its notification. */
const PREVIEW_LENGTH = 120;

interface TimeRange {
  startsAt: Date;
  endsAt: Date;
}

/**
 * Turns business events into notifications. Call these AFTER the change is
 * stored; they never throw. The student who acted is never the recipient.
 */
@Injectable()
export class NotificationEvents {
  private readonly logger = new Logger(NotificationEvents.name);
  /**
   * Dispute notifications that failed (e.g. the database was briefly
   * unreachable), by recipient and event. DisputeNotificationCatchUp tries them
   * again every minute; the dedupe keys make a repeat harmless.
   */
  private readonly retries = new Map<
    string,
    { attempts: number; send: () => Promise<unknown> }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly reminders: SessionReminders,
    private readonly sockets: ChatNotifier,
  ) {}

  requestReceived(request: LearningRequestDto): Promise<void> {
    this.bookingsChanged(request.recipient.userId);
    return this.notifications.notify({
      userId: request.recipient.userId,
      type: 'LEARNING_REQUEST_RECEIVED',
      title: 'New learning request',
      body: `${request.requester.displayName} wants to learn ${request.skill.name} from you.`,
      entityId: request.id,
      dedupeKey: `request-received:${request.id}`,
    });
  }

  /** The requester withdrew it: no notification, only the open app updates. */
  requestWithdrawn(request: LearningRequestDto): void {
    this.bookingsChanged(request.recipient.userId);
  }

  requestDeclined(request: LearningRequestDto): Promise<void> {
    this.bookingsChanged(request.requester.userId);
    return this.notifications.notify({
      userId: request.requester.userId,
      type: 'LEARNING_REQUEST_DECLINED',
      title: 'Learning request declined',
      body: `${request.recipient.displayName} can't teach you ${request.skill.name} this time.`,
      entityId: request.id,
      dedupeKey: `request-declined:${request.id}`,
    });
  }

  /** Accepting books the session, so both entries appear; only the booking is pushed. */
  async requestAccepted(
    request: LearningRequestDto,
    session: SessionDto,
  ): Promise<void> {
    this.bookingsChanged(request.requester.userId);
    await this.notifications.notify(
      {
        userId: request.requester.userId,
        type: 'LEARNING_REQUEST_ACCEPTED',
        title: 'Learning request accepted',
        body: `${request.recipient.displayName} will teach you ${request.skill.name}.`,
        entityId: request.id,
        dedupeKey: `request-accepted:${request.id}`,
      },
      { push: false },
    );
    await this.notifications.notify({
      userId: request.requester.userId,
      type: 'SESSION_BOOKED',
      title: 'Session booked',
      body: `Your ${request.skill.name} session with ${request.recipient.displayName} is booked.`,
      entityId: session.id,
      dedupeKey: `session-booked:${session.id}`,
    });
    this.reminders.schedule(session);
  }

  // From here on, `session` is as seen by the student who acted.

  async rescheduleProposed(session: SessionDto): Promise<void> {
    const { me, other } = participants(session);
    this.bookingsChanged(other.userId);
    const { proposal } = session;
    if (!proposal) return; // Answered already.
    await this.rescheduled(session, 'proposed', proposal.proposedAt, {
      title: 'New time proposed',
      body: `${me.displayName} proposes ${await this.timeFor(other.userId, proposal)} for your ${session.skill.name} session.`,
    });
  }

  /** Both agreed on the new time. Reminders for the old time skip themselves. */
  async rescheduleAccepted(
    session: SessionDto,
    proposedAt: Date,
  ): Promise<void> {
    const { me, other } = participants(session);
    this.bookingsChanged(other.userId);
    this.reminders.schedule(session);
    await this.rescheduled(session, 'accepted', proposedAt, {
      title: 'New time accepted',
      body: `${me.displayName} accepted. Your ${session.skill.name} session is now ${await this.timeFor(other.userId, session)}.`,
    });
  }

  async rescheduleDeclined(
    session: SessionDto,
    proposal: TimeRange & { proposedAt: Date },
  ): Promise<void> {
    const { me, other } = participants(session);
    this.bookingsChanged(other.userId);
    await this.rescheduled(session, 'declined', proposal.proposedAt, {
      title: 'New time declined',
      body: `${me.displayName} declined ${await this.timeFor(other.userId, proposal)}. Your ${session.skill.name} session keeps its current time.`,
    });
  }

  /** No notification, only the open app updates. */
  rescheduleWithdrawn(session: SessionDto): void {
    this.bookingsChanged(participants(session).other.userId);
  }

  /** The first confirmation asks for the second one, which completes the session. */
  async sessionConfirmed(session: SessionDto): Promise<void> {
    const { me, other } = participants(session);
    this.bookingsChanged(other.userId);
    if (!LAUNCHED) return; // The database doesn't know this type yet.
    const completed = session.status === 'COMPLETED';
    await this.notifications.notify({
      userId: other.userId,
      type: LAUNCHED_NOTIFICATIONS.completion,
      title: completed ? 'Session completed' : 'Please confirm your session',
      body: completed
        ? `${me.displayName} also confirmed your ${session.skill.name} session.`
        : `${me.displayName} confirmed that your ${session.skill.name} session took place.`,
      entityId: session.id,
      dedupeKey: `session-confirmed:${session.id}`,
    });
  }

  /** Nobody acted, so both participants are told. */
  async sessionAutoCompleted(session: {
    id: string;
    teacherId: string;
    learnerId: string;
    skill: { name: string };
  }): Promise<void> {
    for (const userId of [session.teacherId, session.learnerId]) {
      this.bookingsChanged(userId);
      await this.notifications.notify({
        userId,
        type: LAUNCHED_NOTIFICATIONS.completion,
        title: 'Session completed',
        body: `Your ${session.skill.name} session was completed automatically.`,
        entityId: session.id,
        dedupeKey: `session-auto-completed:${session.id}`,
      });
    }
  }

  /**
   * The reason is private: it's only for the administrators, and even they
   * read it on the dispute page, never in a notification. After the Phase 12
   * launch every active administrator is told too (decision H): in-app only,
   * never pushed, so no phone opens a session screen from it.
   */
  async sessionDisputed(session: SessionDto): Promise<void> {
    const { me, other } = participants(session);
    this.bookingsChanged(other.userId);
    await this.notifications.notify({
      userId: other.userId,
      type: LAUNCHED_NOTIFICATIONS.dispute,
      title: 'Problem reported',
      body: `${me.displayName} reported a problem with your ${session.skill.name} session.`,
      entityId: session.id,
      dedupeKey: `session-disputed:${session.id}`,
    });
    await this.disputeReported({
      sessionId: session.id,
      skillName: session.skill.name,
      reporterName: me.displayName,
      teacherId: session.teacher.userId,
      learnerId: session.learner.userId,
    });
  }

  /**
   * Every active administrator is told about a new dispute (decision H, after
   * the Phase 12 launch): in-app only, never pushed, without the reason. Safe
   * to repeat (one notification per admin and dispute). Also used by
   * DisputeNotificationCatchUp after a crash.
   */
  async disputeReported(dispute: ReportedDispute): Promise<void> {
    if (!RESOLUTION_LAUNCHED) return;
    const { sessionId, skillName, reporterName } = dispute;
    await this.attempt(`admins:${sessionId}`, async () => {
      const admins = await this.activeAdminsOrThrow([
        dispute.teacherId,
        dispute.learnerId,
      ]);
      for (const userId of admins) {
        await this.attempt(`${userId}:admin-dispute:${sessionId}`, () =>
          this.notifications.notifyOrThrow(
            {
              userId,
              type: LAUNCHED_NOTIFICATIONS.dispute,
              title: 'New dispute',
              body: fit(
                `${reporterName} reported a problem with a ${skillName} session.`,
              ),
              entityId: sessionId,
              dedupeKey: `admin-dispute:${sessionId}`,
            },
            false,
          ),
        );
      }
      this.disputesChanged(admins, sessionId);
    });
  }

  /**
   * Both participants learn the decision of the SkillSphere team: the outcome
   * in plain words, their own credits and the public note. Never who decided
   * (decision L) or the private note (decision E).
   */
  async disputeResolved(decision: ResolvedDispute): Promise<void> {
    const { sessionId, skillName, outcome, toLearner, toTeacher } = decision;
    const note = decision.note.replace(/\s+/gu, ' ').trim();
    const recipients = [
      {
        userId: decision.teacherId,
        credits:
          toTeacher > 0 ? ` You received ${formatCredits(toTeacher)}.` : '',
      },
      {
        userId: decision.learnerId,
        credits:
          toLearner > 0 ? ` You got ${formatCredits(toLearner)} back.` : '',
      },
    ];
    for (const { userId, credits } of recipients) {
      this.bookingsChanged(userId);
      await this.attempt(`${userId}:dispute-resolved:${sessionId}`, () =>
        this.notifications.notifyOrThrow({
          userId,
          type: RESOLUTION_NOTIFICATION,
          title: 'Problem reviewed',
          body: fit(
            `The SkillSphere team reviewed the problem with your ${skillName} session: ${DECIDED[outcome]}.${credits} Note: ${note}`,
          ),
          entityId: sessionId,
          dedupeKey: `dispute-resolved:${sessionId}`,
        }),
      );
    }
    this.disputesChanged(
      await this.activeAdmins([decision.teacherId, decision.learnerId]),
      sessionId,
    );
  }

  sessionCancelled(session: SessionDto): Promise<void> {
    const { me, other } = participants(session);
    this.bookingsChanged(other.userId);
    const { toLearner = 0, toTeacher = 0 } = session.settlement ?? {};
    const credits = other === session.teacher ? toTeacher : toLearner;
    const result =
      credits === 0
        ? ''
        : other === session.teacher
          ? ` You received ${formatCredits(credits)}.`
          : ` You got ${formatCredits(credits)} back.`;
    return this.notifications.notify({
      userId: other.userId,
      type: 'SESSION_CANCELLED',
      title: 'Session cancelled',
      body: `${me.displayName} cancelled your ${session.skill.name} session.${result}`,
      entityId: session.id,
      dedupeKey: `session-cancelled:${session.id}`,
    });
  }

  async chatMessage(message: {
    conversationId: string;
    senderId: string;
    recipientId: string;
    body: string;
    createdAt: Date;
  }): Promise<void> {
    const sender = await this.prisma.profile
      .findUnique({
        where: { userId: message.senderId },
        select: { displayName: true },
      })
      .catch(() => null);
    const text = Array.from(message.body.replace(/\s+/gu, ' '));
    await this.notifications.notify({
      userId: message.recipientId,
      type: 'CHAT_MESSAGE',
      title: sender?.displayName ?? 'New message',
      body:
        text.length > PREVIEW_LENGTH
          ? `${text.slice(0, PREVIEW_LENGTH).join('')}…`
          : text.join(''),
      entityId: message.conversationId,
      dedupeKey: `chat:${message.conversationId}`,
      createdAt: message.createdAt,
    });
  }

  chatRead(userId: string, conversationId: string): Promise<void> {
    return this.notifications.markChatRead(userId, conversationId);
  }

  /** One notification per proposal and answer, for the other participant. */
  private rescheduled(
    session: SessionDto,
    what: 'proposed' | 'accepted' | 'declined',
    proposedAt: Date,
    text: { title: string; body: string },
  ): Promise<void> {
    return this.notifications.notify({
      ...text,
      userId: participants(session).other.userId,
      type: 'SESSION_RESCHEDULE',
      entityId: session.id,
      dedupeKey: `reschedule-${what}:${session.id}:${proposedAt.getTime()}`,
    });
  }

  /** E.g. "Fri, Dec 4, 7:00 - 8:00 AM GMT+6", in the student's own time zone. */
  private async timeFor(userId: string, time: TimeRange): Promise<string> {
    const profile = await this.prisma.profile
      .findUnique({ where: { userId }, select: { timezone: true } })
      .catch(() => null);
    const format = (timeZone: string) =>
      new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone,
        timeZoneName: 'short',
      })
        .formatRange(time.startsAt, time.endsAt)
        .replace(/[\u2009\u202f]/gu, ' '); // Its special spaces.
    try {
      return format(profile?.timezone ?? 'UTC');
    } catch {
      return format('UTC'); // An unknown time zone must not fail the booking.
    }
  }

  /**
   * Tries the dispute notifications that failed again. Returns how many are
   * still waiting. Never throws.
   */
  async retryFailed(): Promise<number> {
    // A copy: a retry can add entries, which wait for the next run.
    for (const [key, { send }] of Array.from(this.retries.entries())) {
      await this.attempt(key, send);
    }
    return this.retries.size;
  }

  /** Sends now; if that fails, keeps it for retryFailed(). Never throws. */
  private async attempt(
    key: string,
    send: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await send();
      this.retries.delete(key);
    } catch (error) {
      const attempts = (this.retries.get(key)?.attempts ?? 0) + 1;
      const message = (error as Error).message;
      if (attempts >= RETRY_LIMIT) {
        this.retries.delete(key);
        this.logger.error(
          `Gave up a dispute notification after ${attempts} attempts (${key}): ${message}`,
        );
        return;
      }
      this.retries.set(key, { attempts, send });
      this.logger.warn(
        `Could not send a dispute notification, trying again in a minute (${key}): ${message}`,
      );
    }
  }

  /** The same, for callers that try again when it fails. */
  private async activeAdminsOrThrow(except: string[]): Promise<string[]> {
    const admins = await this.prisma.user.findMany({
      where: {
        role: 'ADMIN',
        status: 'ACTIVE',
        emailVerifiedAt: { not: null },
        id: { notIn: except },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    return admins.map(({ id }) => id);
  }

  /** The student's open apps load their current requests and sessions again. */
  private bookingsChanged(userId: string): void {
    this.sockets.toUser(userId, BOOKINGS_CHANGED, {});
  }

  /** The administrators' open dispute views load again: only the session id. */
  private disputesChanged(admins: string[], sessionId: string): void {
    for (const userId of admins) {
      this.sockets.toUser(userId, DISPUTES_CHANGED, { sessionId });
    }
  }

  /**
   * Administrators who can sign in now (the same rule as every request),
   * except the given students. Never throws: no admin is told then.
   */
  private async activeAdmins(except: string[]): Promise<string[]> {
    try {
      return await this.activeAdminsOrThrow(except);
    } catch (error) {
      this.logger.error(
        `Could not find the administrators to notify: ${(error as Error).message}`,
      );
      return [];
    }
  }
}

/** Cuts a text to what the database stores, counting characters as it does. */
function fit(text: string): string {
  const characters = Array.from(text);
  return characters.length > BODY_LENGTH
    ? `${characters.slice(0, BODY_LENGTH - 1).join('')}…`
    : text;
}

const formatCredits = (credits: number) =>
  `${credits} ${credits === 1 ? 'credit' : 'credits'}`;

function participants(session: SessionDto) {
  return session.myRole === 'TEACHER'
    ? { me: session.teacher, other: session.learner }
    : { me: session.learner, other: session.teacher };
}
