import { RESOLUTION_LAUNCHED } from '../admin/disputes/resolution-launch.js';
import type { ChatNotifier } from '../chat/chat-notifier.js';
import type { SessionDto } from '../sessions/dto/sessions.dto.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  DISPUTES_CHANGED,
  NotificationEvents,
  type ResolvedDispute,
} from './notification-events.js';
import type { NotificationsService } from './notifications.service.js';
import type { SessionReminders } from './session-reminders.js';

const T = 'teacher-1';
const L = 'learner-1';
const S = 'session-1';
const ADMINS = ['admin-1', 'admin-2'];

type Sent = Record<string, unknown>;

/**
 * NotificationEvents with fake services. `notify` never throws (as the real
 * one); `notifyOrThrow` (dispute notifications) fails for the recipients in
 * `failing` until they are removed from it.
 */
function fake(admins: string[] | Error = ADMINS) {
  const delivered: Sent[] = [];
  const failing = new Set<string>();
  const notify = vi.fn((input: Sent, options?: { push?: boolean }) => {
    delivered.push({ ...input, options });
    return Promise.resolve();
  });
  const notifyOrThrow = vi.fn((input: Sent, push = true) => {
    if (failing.has(input.userId as string)) {
      return Promise.reject(new Error('database down'));
    }
    delivered.push({ ...input, options: push ? undefined : { push } });
    return Promise.resolve(true);
  });
  const toUser = vi.fn();
  const findMany = vi.fn(() =>
    admins instanceof Error
      ? Promise.reject(admins)
      : Promise.resolve(admins.map((id) => ({ id }))),
  );
  const events = new NotificationEvents(
    { user: { findMany } } as unknown as PrismaService,
    { notify, notifyOrThrow } as unknown as NotificationsService,
    {} as SessionReminders,
    { toUser } as unknown as ChatNotifier,
  );
  const logger = (events as unknown as { logger: Record<string, () => void> })
    .logger;
  const errors = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  const sent = () => [...delivered];
  return {
    events,
    notify,
    notifyOrThrow,
    toUser,
    findMany,
    sent,
    failing,
    errors,
  };
}

const decision = (
  overrides: Partial<ResolvedDispute> = {},
): ResolvedDispute => ({
  sessionId: S,
  skillName: 'Python',
  teacherId: T,
  learnerId: L,
  outcome: 'SPLIT',
  note: 'Both joined late.',
  toLearner: 0.5,
  toTeacher: 0.5,
  ...overrides,
});

describe('NotificationEvents.disputeResolved', () => {
  it.each([
    [
      'LEARNER_REFUNDED',
      1,
      0,
      'the session is cancelled. Note:',
      'the session is cancelled. You got 1 credit back. Note:',
    ],
    [
      'SPLIT',
      0.5,
      0.5,
      'the credits are split between you. You received 0.5 credits. Note:',
      'the credits are split between you. You got 0.5 credits back. Note:',
    ],
    [
      'TEACHER_PAID',
      0,
      2,
      'the session counts as completed. You received 2 credits. Note:',
      'the session counts as completed. Note:',
    ],
  ] as const)(
    '%s: each participant once, with their own credits and the public note',
    async (outcome, toLearner, toTeacher, teacherText, learnerText) => {
      const f = fake();
      await f.events.disputeResolved(
        decision({ outcome, toLearner, toTeacher }),
      );
      const [teacher, learner] = f.sent();
      for (const [n, userId, text] of [
        [teacher, T, teacherText],
        [learner, L, learnerText],
      ] as const) {
        expect(n).toMatchObject({
          userId,
          type: 'SESSION_DISPUTE_RESOLVED',
          title: 'Problem reviewed',
          entityId: S,
          dedupeKey: `dispute-resolved:${S}`,
        });
        expect(n.body).toBe(
          `The SkillSphere team reviewed the problem with your Python session: ${text} Both joined late.`,
        );
      }
      expect(f.sent()).toHaveLength(2);
    },
  );

  it('a free session: plain words, no credits mentioned', async () => {
    const f = fake();
    await f.events.disputeResolved(
      decision({ outcome: 'TEACHER_PAID', toLearner: 0, toTeacher: 0 }),
    );
    for (const n of f.sent()) {
      expect(n.body).toContain('the session counts as completed. Note:');
      expect(n.body).not.toContain('credit');
    }
  });

  it('fits a long note into 300 characters, on one line', async () => {
    const f = fake();
    await f.events.disputeResolved(
      decision({ note: `First line\n\n${'é'.repeat(400)}` }),
    );
    for (const n of f.sent()) {
      const body = String(n.body);
      expect(Array.from(body)).toHaveLength(300);
      expect(body.endsWith('…')).toBe(true);
      expect(body).toContain('Note: First line éé');
      expect(body).not.toContain('\n');
    }
  });

  it('refreshes both students and the open admin views (session id only)', async () => {
    const f = fake();
    await f.events.disputeResolved(decision());
    expect(f.toUser).toHaveBeenCalledWith(T, 'bookings:changed', {});
    expect(f.toUser).toHaveBeenCalledWith(L, 'bookings:changed', {});
    for (const admin of ADMINS) {
      expect(f.toUser).toHaveBeenCalledWith(admin, DISPUTES_CHANGED, {
        sessionId: S,
      });
    }
    // Active administrators only, and never one of the two students.
    expect(f.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          role: 'ADMIN',
          status: 'ACTIVE',
          emailVerifiedAt: { not: null },
          id: { notIn: [T, L] },
        },
      }),
    );
  });

  it('still tells the students when the administrators cannot be found', async () => {
    const f = fake(new Error('database down'));
    await expect(f.events.disputeResolved(decision())).resolves.toBeUndefined();
    expect(f.sent()).toHaveLength(2);
  });
});

describe('NotificationEvents.sessionDisputed', () => {
  const session = {
    id: S,
    myRole: 'LEARNER',
    skill: { name: 'Python' },
    teacher: { userId: T, displayName: 'Maya F.' },
    learner: { userId: L, displayName: 'Rafi K.' },
    dispute: { reason: 'A private reason' },
  } as unknown as SessionDto;

  it('tells the other participant as before', async () => {
    const f = fake();
    await f.events.sessionDisputed(session);
    expect(f.sent()[0]).toMatchObject({
      userId: T,
      type: 'SESSION_DISPUTE',
      title: 'Problem reported',
      body: 'Rafi K. reported a problem with your Python session.',
      dedupeKey: `session-disputed:${S}`,
    });
    expect(f.toUser).toHaveBeenCalledWith(T, 'bookings:changed', {});
  });

  it.runIf(RESOLUTION_LAUNCHED)(
    'after the Phase 12 launch: every active admin, in-app only, never the reason',
    async () => {
      const f = fake();
      await f.events.sessionDisputed(session);
      const admins = f.sent().slice(1);
      expect(admins.map((n) => n.userId)).toEqual(ADMINS);
      for (const n of admins) {
        expect(n).toMatchObject({
          type: 'SESSION_DISPUTE',
          title: 'New dispute',
          body: 'Rafi K. reported a problem with a Python session.',
          entityId: S,
          dedupeKey: `admin-dispute:${S}`,
          options: { push: false },
        });
      }
      expect(JSON.stringify(f.sent())).not.toContain('private reason');
      for (const admin of ADMINS) {
        expect(f.toUser).toHaveBeenCalledWith(admin, DISPUTES_CHANGED, {
          sessionId: S,
        });
      }
    },
  );

  it.runIf(!RESOLUTION_LAUNCHED)(
    'before the Phase 12 launch: no administrator is told',
    async () => {
      const f = fake();
      await f.events.sessionDisputed(session);
      expect(f.sent()).toHaveLength(1);
      expect(f.findMany).not.toHaveBeenCalled();
    },
  );
});

describe.runIf(RESOLUTION_LAUNCHED)(
  'NotificationEvents: a failed dispute notification is tried again (12.4E)',
  () => {
    const reported = {
      sessionId: S,
      skillName: 'Python',
      reporterName: 'Rafi K.',
      teacherId: T,
      learnerId: L,
    };

    it('disputeReported (also used by the catch-up) tells only the administrators', async () => {
      const f = fake();
      await f.events.disputeReported(reported);
      expect(f.sent().map((n) => n.userId)).toEqual(ADMINS);
      for (const n of f.sent()) {
        expect(n).toMatchObject({
          title: 'New dispute',
          body: 'Rafi K. reported a problem with a Python session.',
          dedupeKey: `admin-dispute:${S}`,
          options: { push: false },
        });
      }
    });

    it('a decision notification that failed is sent by the next retry, once', async () => {
      const f = fake();
      f.failing.add(L);
      await f.events.disputeResolved(decision());
      expect(f.sent().map((n) => n.userId)).toEqual([T]);
      expect(await f.events.retryFailed()).toBe(1); // still failing
      f.failing.clear();
      expect(await f.events.retryFailed()).toBe(0);
      expect(await f.events.retryFailed()).toBe(0);
      expect(f.sent().map((n) => n.userId)).toEqual([T, L]);
      expect(f.sent()[1]).toMatchObject({
        dedupeKey: `dispute-resolved:${S}`,
        body: expect.stringContaining('You got 0.5 credits back.') as string,
      });
    });

    it('administrators who could not be looked up are told by the next retry', async () => {
      const f = fake();
      f.findMany.mockRejectedValueOnce(new Error('database down'));
      await f.events.disputeReported(reported);
      expect(f.sent()).toHaveLength(0);
      expect(await f.events.retryFailed()).toBe(0);
      expect(f.sent().map((n) => n.userId)).toEqual(ADMINS);
    });

    it('only the failed recipient is tried again, never the others', async () => {
      const f = fake();
      f.failing.add('admin-2');
      await f.events.disputeReported(reported);
      f.failing.clear();
      await f.events.retryFailed();
      expect(f.sent().map((n) => n.userId)).toEqual(['admin-1', 'admin-2']);
    });

    it('gives up after 30 attempts and says so in the log', async () => {
      const f = fake();
      f.failing.add(L);
      await f.events.disputeResolved(decision());
      let waiting = 1;
      for (let run = 0; run < 40 && waiting > 0; run++) {
        waiting = await f.events.retryFailed();
      }
      expect(waiting).toBe(0);
      expect(
        f.notifyOrThrow.mock.calls.filter(([n]) => n.userId === L),
      ).toHaveLength(30);
      expect(f.errors).toHaveBeenCalledWith(
        expect.stringContaining(
          'Gave up a dispute notification after 30 attempts',
        ),
      );
    });

    it('never logs the note, a reason or anything but ids', async () => {
      const f = fake();
      const warn = vi.spyOn(
        (f.events as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      );
      f.failing.add(T);
      await f.events.disputeResolved(
        decision({ note: 'Secret-ish public note' }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain('Secret-ish');
      expect(JSON.stringify(warn.mock.calls)).toContain(
        `${T}:dispute-resolved:${S}`,
      );
    });
  },
);

describe.runIf(!RESOLUTION_LAUNCHED)(
  'NotificationEvents before the Phase 12 launch',
  () => {
    it('disputeReported does nothing', async () => {
      const f = fake();
      await f.events.disputeReported({
        sessionId: S,
        skillName: 'Python',
        reporterName: 'Rafi K.',
        teacherId: T,
        learnerId: L,
      });
      expect(f.sent()).toHaveLength(0);
      expect(f.findMany).not.toHaveBeenCalled();
    });
  },
);
