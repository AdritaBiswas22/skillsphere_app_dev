import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { RESOLUTION_LAUNCHED } from '../admin/disputes/resolution-launch.js';
import {
  CATCH_UP_WINDOW_MS,
  DisputeNotificationCatchUp,
} from './dispute-notification-catch-up.js';
import type { NotificationEvents } from './notification-events.js';

const REPORTED = {
  sessionId: 's-1',
  skillName: 'Python',
  reporterName: 'Rafi K.',
  teacherId: 't-1',
  learnerId: 'l-1',
};
const RESOLVED = {
  sessionId: 's-2',
  skillName: 'Python',
  teacherId: 't-2',
  learnerId: 'l-2',
  outcome: 'SPLIT',
  note: 'Both joined late.',
  toLearner: 0.5,
  toTeacher: 0.5,
};

/** The catch-up with a fake database (two queries per check) and events. */
function fake({ enabled = true, failFirst = false } = {}) {
  let calls = 0;
  const queryRaw = vi.fn(
    (_sql: TemplateStringsArray, ..._values: unknown[]) => {
      calls++;
      if (failFirst && calls === 1) {
        return Promise.reject(new Error('database down'));
      }
      // Odd calls: "reported", even calls: "resolved".
      return Promise.resolve(calls % 2 === 1 ? [REPORTED] : [RESOLVED]);
    },
  );
  const events = {
    disputeReported: vi.fn(() => Promise.resolve()),
    disputeResolved: vi.fn(() => Promise.resolve()),
    retryFailed: vi.fn(() => Promise.resolve(0)),
  };
  const catchUp = new DisputeNotificationCatchUp(
    { $queryRaw: queryRaw } as unknown as PrismaService,
    events as unknown as NotificationEvents,
    {
      get: (key: string) =>
        key === 'NOTIFICATION_CATCH_UP' ? enabled : undefined,
    } as unknown as ConfigService<Env, true>,
  );
  const logger = (catchUp as unknown as { logger: Record<string, () => void> })
    .logger;
  const errors = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  return { catchUp, queryRaw, events, errors };
}

describe('DisputeNotificationCatchUp', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('looks only at the 2 hours before the given time', async () => {
    const f = fake();
    const before = new Date('2026-12-11T10:00:00Z');
    await f.catchUp.recover(before);
    expect(f.queryRaw).toHaveBeenCalledTimes(2);
    for (const [, from, until] of f.queryRaw.mock.calls) {
      expect(from).toEqual(new Date(before.getTime() - CATCH_UP_WINDOW_MS));
      expect(until).toEqual(before);
    }
    expect(CATCH_UP_WINDOW_MS).toBe(2 * 60 * 60_000);
  });

  it('sends what it finds through the normal event code, and nothing else', async () => {
    const f = fake();
    expect(await f.catchUp.recover(new Date())).toEqual({
      reported: 1,
      resolved: 1,
    });
    expect(f.events.disputeReported).toHaveBeenCalledWith(REPORTED);
    expect(f.events.disputeResolved).toHaveBeenCalledWith(RESOLVED);
  });

  it('asks the database for events that NOBODY received, without private data', async () => {
    const f = fake();
    await f.catchUp.recover(new Date());
    const [reported, resolved] = f.queryRaw.mock.calls.map(([sql]) =>
      sql.join('?'),
    );
    expect(reported).toContain("n.dedupe_key = 'admin-dispute:' || s.id::text");
    expect(reported).toContain('s.dispute_resolved_at IS NULL');
    expect(resolved).toContain('n.user_id IN (s.teacher_id, s.learner_id)');
    expect(resolved).toContain("'dispute-resolved:' || s.id::text");
    // Credits come from the decision's own ledger rows; nothing is written.
    expect(resolved).toContain("'resolve:' || s.id::text || ':refund'");
    expect(resolved).toContain("'resolve:' || s.id::text || ':transfer'");
    for (const sql of [reported, resolved]) {
      expect(sql).not.toMatch(
        /dispute_reason|admin_audit_log|privateNote|email|INSERT|UPDATE|DELETE/i,
      );
    }
  });

  describe.runIf(RESOLUTION_LAUNCHED)('after the Phase 12 launch', () => {
    it('checks once at startup, then every minute only retries what failed', async () => {
      vi.useFakeTimers();
      const f = fake();
      f.catchUp.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      expect(f.queryRaw).toHaveBeenCalledTimes(2);
      expect(f.events.retryFailed).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      expect(f.queryRaw).toHaveBeenCalledTimes(2);
      expect(f.events.retryFailed).toHaveBeenCalledTimes(4);
      await f.catchUp.onModuleDestroy();
    });

    it('repeats the startup check every minute until it succeeds', async () => {
      vi.useFakeTimers();
      const f = fake({ failFirst: true });
      f.catchUp.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      expect(f.events.disputeReported).not.toHaveBeenCalled();
      expect(f.errors).toHaveBeenCalledWith(
        expect.stringContaining(
          'Could not check for lost dispute notifications',
        ),
      );
      await vi.advanceTimersByTimeAsync(60_000);
      expect(f.events.disputeReported).toHaveBeenCalledTimes(1);
      expect(f.events.disputeResolved).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(f.events.disputeReported).toHaveBeenCalledTimes(1);
      await f.catchUp.onModuleDestroy();
    });

    it('never runs two checks at once in one process', async () => {
      const f = fake();
      let active = 0;
      let most = 0;
      f.events.retryFailed.mockImplementation(async () => {
        most = Math.max(most, ++active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active--;
        return 0;
      });
      await Promise.all([f.catchUp.tick(), f.catchUp.tick(), f.catchUp.tick()]);
      expect(most).toBe(1);
      expect(f.queryRaw).toHaveBeenCalledTimes(2); // the startup check once
    });

    it('does nothing when switched off (NOTIFICATION_CATCH_UP=false)', async () => {
      vi.useFakeTimers();
      const f = fake({ enabled: false });
      f.catchUp.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(f.queryRaw).not.toHaveBeenCalled();
      expect(f.events.retryFailed).not.toHaveBeenCalled();
    });
  });

  it.runIf(!RESOLUTION_LAUNCHED)(
    'before the Phase 12 launch it never starts',
    async () => {
      vi.useFakeTimers();
      const f = fake();
      f.catchUp.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(f.queryRaw).not.toHaveBeenCalled();
      expect(f.events.retryFailed).not.toHaveBeenCalled();
    },
  );
});
