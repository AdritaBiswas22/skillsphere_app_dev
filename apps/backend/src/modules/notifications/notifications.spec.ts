import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import type { Notification } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { isPermanentFailure } from '../sessions/booking-db.js';
import type { ChatNotifier } from '../chat/chat-notifier.js';
import type { NotificationQueues } from './notification-queues.js';
import { NotificationsService } from './notifications.service.js';
import { PushSender } from './push-sender.js';
import { SessionReminders } from './session-reminders.js';

/** Database, Redis and socket behaviour is covered by test/notifications.e2e-spec.ts. */

const fcm = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('firebase-admin/app', () => ({
  cert: vi.fn(),
  initializeApp: vi.fn(),
}));
vi.mock('firebase-admin/messaging', () => ({ getMessaging: () => fcm }));

const NOW = new Date('2026-12-10T12:00:00Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

describe('SessionReminders.restore', () => {
  /** The reminders (lead minutes -> delay in minutes) planned for one session. */
  async function restored(startsIn: number, changed: number) {
    const addReminder = vi.fn();
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 's', startsAt: minutes(startsIn), updatedAt: minutes(changed) },
      ]);
    await new SessionReminders(
      { learningSession: { findMany } } as unknown as PrismaService,
      { addReminder } as unknown as NotificationQueues,
      {} as NotificationsService,
      {} as ConfigService<Env, true>,
    ).restore(NOW);
    return Object.fromEntries(
      addReminder.mock.calls.map(([job, delay]) => [
        job.leadMinutes,
        delay / 60_000,
      ]),
    );
  }

  it.each([
    [
      'all reminders are still to come',
      1450,
      -500,
      { 1440: 10, 60: 1390, 15: 1435 },
    ],
    ['the 24-hour reminder is over', 300, -3000, { 60: 240, 15: 285 }],
    ['just missed (Redis was down): sent now', 55, -3000, { 60: 0, 15: 40 }],
    ['missed long ago: not sent', 30, -3000, { 15: 15 }],
    ['only the last one was missed: sent now', 5, -3000, { 15: 0 }],
    ['booked in the last 15 minutes: no reminder', 10, -1, {}],
    ['booked after the reminder time: not sent', 55, -2, { 15: 40 }],
  ])('%s', async (_name, startsIn, changed, expected) => {
    expect(await restored(startsIn, changed)).toEqual(expected);
  });
});

describe('SessionReminders.send', () => {
  /** Runs one reminder job for a session that starts in `startsIn` minutes. */
  async function run(
    startsIn: number,
    leadMinutes: number,
    changes: Record<string, unknown> = {},
    notifyOrThrow = vi.fn().mockResolvedValue(true),
    liveKitUrl = '',
  ) {
    const student = (id: string) => ({
      id,
      university: null,
      profile: { displayName: id, avatarUrl: null, headline: null },
    });
    const row = {
      id: 's',
      status: 'SCHEDULED',
      startsAt: minutes(startsIn),
      endsAt: minutes(startsIn + 30),
      teacherId: 'Maya',
      teacher: student('Maya'),
      learner: student('Sara'),
      skill: { id: 'k', name: 'Git', category: { id: 'c', name: 'Tech' } },
      ...changes,
    };
    await new SessionReminders(
      {
        learningSession: { findUnique: vi.fn().mockResolvedValue(row) },
      } as unknown as PrismaService,
      {} as NotificationQueues,
      { notifyOrThrow } as unknown as NotificationsService,
      { get: () => liveKitUrl } as unknown as ConfigService<Env, true>,
    ).send({ sessionId: 's', startsAt: +minutes(startsIn), leadMinutes }, NOW);
    return notifyOrThrow.mock.calls.map(([n]) => `${n.userId}: ${n.body}`);
  }
  const both = (when: string) => [
    `Maya: You're teaching Git to Sara ${when}.`,
    `Sara: You're learning Git with Maya ${when}.`,
  ];

  it.each([
    ['24 h, on time', 1440 - 0.01, 1440, 'in 24 hours'],
    ['24 h, backend was off for 14 hours', 600, 1440, 'in 10 hours'],
    ['24 h, backend was off for 19.5 hours', 270, 1440, 'in about 5 hours'],
    ['1 h, on time', 60 - 0.01, 60, 'in 1 hour'],
    ['1 h, backend was off for 35 minutes', 25, 60, 'in 25 minutes'],
    ['15 min, on time', 15 - 0.01, 15, 'in 15 minutes'],
    ['15 min, session starts any moment', 0.2, 15, 'in 1 minute'],
  ])('%s: tells the real time left', async (_name, left, lead, when) => {
    expect(await run(left, lead)).toEqual(both(when));
  });

  it('session starts soon after a restart: one accurate reminder, not two', async () => {
    expect(await run(10, 1440)).toEqual([]);
    expect(await run(10, 60)).toEqual([]);
    expect(await run(10, 15)).toEqual(both('in 10 minutes'));
  });

  it('the last reminder announces the video class, not that it is open', async () => {
    const texts = async (left: number, lead: number, url: string) => {
      const notify = vi.fn().mockResolvedValue(true);
      const bodies = await run(left, lead, {}, notify, url);
      return [notify.mock.calls[0][0].title, ...bodies];
    };
    const url = 'wss://unit-test.livekit.example';
    const soon = both('in 15 minutes');
    expect(await texts(15, 15, url)).toEqual(['Upcoming video class', ...soon]);
    expect(await texts(15, 15, '')).toEqual(['Upcoming session', ...soon]);
    expect((await texts(60, 60, url))[0]).toBe('Upcoming session');
  });

  it.each([
    ['already started', -1, {}],
    ['already ended', -300, {}],
    ['cancelled', 30, { status: 'CANCELLED' }],
    ['completed', 30, { status: 'COMPLETED' }],
    ['moved to another time', 30, { startsAt: minutes(500) }],
  ])('sends nothing when the session is %s', async (_name, left, changes) => {
    expect(await run(left, 60, changes)).toEqual([]);
  });

  it('a failure for one student keeps the other one and fails the job', async () => {
    const notify = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValue(true);
    await expect(run(30, 60, {}, notify)).rejects.toThrow('connection lost');
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('retries an outage even if the other student failed for good', async () => {
    const notify = vi
      .fn()
      .mockRejectedValueOnce({ code: '23503' })
      .mockRejectedValueOnce(new Error('connection lost'));
    await expect(run(30, 60, {}, notify)).rejects.toThrow('connection lost');
  });
});

describe('isPermanentFailure', () => {
  // The shapes Prisma really reports (with its PostgreSQL driver adapter).
  const prisma = (originalCode: string) => ({
    code: 'P2000',
    meta: { driverAdapterError: { cause: { originalCode } } },
  });
  it.each([
    ['missing user (foreign key)', prisma('23503'), true],
    ['text too long', prisma('22001'), true],
    ['missing table', prisma('42P01'), true],
    ['invalid query', { name: 'PrismaClientValidationError' }, true],
    ['connection ended by the server', prisma('57P01'), false],
    ['database refuses connections', prisma('55000'), false],
    ['server unreachable', { code: 'ECONNREFUSED' }, false],
    ['anything unknown', new Error('?'), false],
  ])('%s', (_name, error, expected) => {
    expect(isPermanentFailure(error)).toBe(expected);
  });
});

describe('PushSender', () => {
  const config = (file?: string) =>
    ({ get: () => file }) as unknown as ConfigService<Env, true>;
  const entry = { id: 'n', type: 'SESSION_BOOKED' } as Notification;

  it('is off without a service account', () => {
    expect(new PushSender(config()).enabled).toBe(false);
    expect(new PushSender(config('key.json')).enabled).toBe(true);
  });

  it('reports dead tokens and lets every other error be retried', async () => {
    const sender = new PushSender(config('key.json'));
    fcm.send.mockRejectedValueOnce({
      code: 'messaging/installation-id-not-registered',
    });
    expect(await sender.send('t', entry)).toBe('dead');
    const busy = { code: 'messaging/server-unavailable' };
    fcm.send.mockRejectedValueOnce(busy);
    await expect(sender.send('t', entry)).rejects.toBe(busy);
  });
});

describe('NotificationsService.notify', () => {
  it('never fails the action that caused the notification', async () => {
    const down = vi.fn().mockRejectedValue(new Error('database down'));
    const service = new NotificationsService(
      {
        notification: { createManyAndReturn: down },
      } as unknown as PrismaService,
      {} as ChatNotifier,
      {} as NotificationQueues,
      {} as PushSender,
    );
    await expect(
      service.notify({
        userId: 'u',
        type: 'SESSION_BOOKED',
        title: '',
        body: '',
        entityId: 's',
        dedupeKey: 'k',
      }),
    ).resolves.toBeUndefined();
    expect(down).toHaveBeenCalled();
  });
});
