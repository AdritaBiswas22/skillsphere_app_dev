import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { CreditsService } from '../../credits/credits.service.js';
import type { NotificationEvents } from '../../notifications/notification-events.js';
import type { VideoRooms } from '../../video/video-rooms.js';
import { DisputesService } from './disputes.service.js';
import { ResolveDisputeDto } from './dto/disputes.dto.js';

const T = '00000000-0000-7000-8000-000000000001';
const L = '00000000-0000-7000-8000-000000000002';
const ADMIN = '00000000-0000-7000-8000-000000000003';
const S = '00000000-0000-7000-8000-000000000004';
const NOW = new Date('2026-12-11T10:00:00Z');
const PRIVATE = 'Private-note-for-admins-only';

interface Fake {
  service: DisputesService;
  sql: string[];
  values: unknown[][];
  settle: ReturnType<typeof vi.fn>;
  check: ReturnType<typeof vi.fn>;
  notify: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.spyOn>;
}

/**
 * A database that records the statements of the transaction. `row` is the
 * session as read under its locks; `failAt` makes one statement throw.
 */
function fake(
  options: {
    row?: Record<string, unknown> | null;
    updated?: number;
    failAt?: 'UPDATE' | 'INSERT INTO admin_audit_log' | 'settle';
    error?: unknown;
  } = {},
): Fake {
  const row =
    options.row === null
      ? undefined
      : {
          id: S,
          teacherId: T,
          learnerId: L,
          status: 'SCHEDULED',
          creditCost: 1,
          skillName: 'Python',
          resolvedAt: null,
          ...options.row,
        };
  const sql: string[] = [];
  const values: unknown[][] = [];
  const statement = (strings: TemplateStringsArray, ...args: unknown[]) => {
    const text = strings.join('?');
    sql.push(text);
    values.push(args);
    if (options.failAt && text.includes(options.failAt)) throw options.error;
    return text;
  };
  const tx = {
    $executeRaw: vi.fn((s: TemplateStringsArray, ...a: unknown[]) => {
      const text = statement(s, ...a);
      return Promise.resolve(
        text.includes('UPDATE learning_sessions') ? (options.updated ?? 1) : 1,
      );
    }),
    $queryRaw: vi.fn((s: TemplateStringsArray, ...a: unknown[]) => {
      statement(s, ...a);
      return Promise.resolve(row ? [row] : []);
    }),
  };
  const prisma = {
    $transaction: vi.fn((work: (t: typeof tx) => Promise<unknown>) => work(tx)),
  } as unknown as PrismaService;
  const settle = vi.fn(() => {
    if (options.failAt === 'settle') throw options.error;
    return Promise.resolve({ toLearner: 0.5, toTeacher: 0.5 });
  });
  const check = vi.fn();
  const notify = vi.fn(() => Promise.resolve());
  const service = new DisputesService(
    prisma,
    { settle } as unknown as CreditsService,
    { check } as unknown as VideoRooms,
    { disputeResolved: notify } as unknown as NotificationEvents,
  );
  vi.spyOn(service, 'detail').mockResolvedValue({ sessionId: S } as never);
  const warn = vi
    .spyOn(
      (service as unknown as { logger: { warn: () => void } }).logger,
      'warn',
    )
    .mockImplementation(() => undefined);
  return { service, sql, values, settle, check, notify, warn };
}

const decide = (
  f: Fake,
  outcome: ResolveDisputeDto['outcome'] = 'SPLIT',
  privateNote?: string,
) =>
  f.service.resolve(
    ADMIN,
    S,
    { outcome, note: 'Reviewed: both were partly right.', privateNote },
    NOW,
  );

const answer = (promise: Promise<unknown>) =>
  promise.then(
    () => ({ status: 200, code: undefined }),
    (error: { getStatus?: () => number; getResponse?: () => unknown }) => ({
      status: error.getStatus?.(),
      code: (error.getResponse?.() as { code?: string } | undefined)?.code,
    }),
  );

describe('DisputesService.resolve', () => {
  it('locks first, then decides, pays out and audits in one transaction', async () => {
    const f = fake();
    await decide(f, 'SPLIT', PRIVATE);

    expect(f.sql[0]).toContain('learning_sessions_lock_participants');
    expect(f.sql[1]).toContain('FROM learning_sessions');
    const update = f.sql.findIndex((s) => s.includes('UPDATE'));
    const audit = f.sql.findIndex((s) => s.includes('admin_audit_log'));
    expect(update).toBe(2);
    expect(audit).toBeGreaterThan(update);
    // Only while the dispute is still open.
    expect(f.sql[update]).toContain("status = 'SCHEDULED'");
    expect(f.sql[update]).toContain('dispute_resolved_at IS NULL');
    expect(f.values[update]).toEqual(
      expect.arrayContaining(['COMPLETED', 'SPLIT', ADMIN, NOW]),
    );
    expect(f.settle).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: S, teacherId: T, learnerId: L }),
      0.5,
      'resolve',
    );
    const details = JSON.parse(String(f.values[audit].at(-1))) as unknown;
    expect(details).toEqual({
      outcome: 'SPLIT',
      toLearner: 0.5,
      toTeacher: 0.5,
      note: 'Reviewed: both were partly right.',
      privateNote: PRIVATE,
    });
    expect(f.check).toHaveBeenCalledTimes(1);
    // Both students, after the commit: the public note, never the private one.
    expect(f.notify).toHaveBeenCalledTimes(1);
    expect(f.notify).toHaveBeenCalledWith({
      sessionId: S,
      skillName: 'Python',
      teacherId: T,
      learnerId: L,
      outcome: 'SPLIT',
      note: 'Reviewed: both were partly right.',
      toLearner: 0.5,
      toTeacher: 0.5,
    });
    expect(JSON.stringify(f.notify.mock.calls)).not.toContain(PRIVATE);
    expect(JSON.stringify(f.notify.mock.calls)).not.toContain(ADMIN);
  });

  it.each([
    ['LEARNER_REFUNDED', 'CANCELLED', 0],
    ['SPLIT', 'COMPLETED', 0.5],
    ['TEACHER_PAID', 'COMPLETED', 1],
  ] as const)(
    '%s: status %s, teacher share %s',
    async (outcome, status, share) => {
      const f = fake();
      await decide(f, outcome);
      const update = f.values[f.sql.findIndex((s) => s.includes('UPDATE'))];
      expect(update[0]).toBe(status);
      // cancelled_at for a refund, completed_at otherwise: the decision time.
      const refund = outcome === 'LEARNER_REFUNDED';
      expect(update.slice(5, 7)).toEqual(refund ? [NOW, null] : [null, NOW]);
      expect(f.settle.mock.calls[0][2]).toBe(share);
    },
  );

  it('leaves the private note out of the audit entry when there is none', async () => {
    const f = fake();
    await decide(f, 'TEACHER_PAID');
    const audit = f.sql.findIndex((s) => s.includes('admin_audit_log'));
    expect(JSON.parse(String(f.values[audit].at(-1)))).not.toHaveProperty(
      'privateNote',
    );
  });

  it.each([
    ['no session or no dispute', { row: null }, 404, 'DISPUTE_NOT_FOUND'],
    [
      'already decided',
      { row: { resolvedAt: NOW, status: 'COMPLETED' } },
      409,
      'DISPUTE_ALREADY_RESOLVED',
    ],
    [
      'decided meanwhile (no row changed)',
      { updated: 0 },
      409,
      'DISPUTE_ALREADY_RESOLVED',
    ],
    ['own session', { row: { teacherId: ADMIN } }, 403, 'OWN_SESSION'],
  ] as const)('%s → %s', async (_, options, status, code) => {
    const f = fake(options);
    expect(await answer(decide(f))).toEqual({ status, code });
    expect(f.check).not.toHaveBeenCalled();
    expect(f.notify).not.toHaveBeenCalled();
    if (status !== 409 || 'row' in options) {
      expect(f.sql.some((s) => s.includes('UPDATE'))).toBe(false);
    }
    expect(f.settle).not.toHaveBeenCalled();
  });

  it('refuses half/half for a free session before changing anything', async () => {
    const f = fake({ row: { creditCost: 0 } });
    expect(await answer(decide(f, 'SPLIT'))).toEqual({
      status: 400,
      code: 'OUTCOME_NOT_ALLOWED',
    });
    expect(f.sql.some((s) => s.includes('UPDATE'))).toBe(false);
  });

  it.each(['LEARNER_REFUNDED', 'TEACHER_PAID'] as const)(
    'allows %s for a free session',
    async (outcome) => {
      const f = fake({ row: { creditCost: 0 } });
      expect(await answer(decide(f, outcome))).toEqual({
        status: 200,
        code: undefined,
      });
    },
  );

  it('a second payout or audit entry (unique key) → 409 already resolved', async () => {
    const f = fake({
      failAt: 'INSERT INTO admin_audit_log',
      error: { code: '23505' },
    });
    expect(await answer(decide(f))).toEqual({
      status: 409,
      code: 'DISPUTE_ALREADY_RESOLVED',
    });
    expect(f.check).not.toHaveBeenCalled();
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('a database rule refusing it → safe 409, logged without notes or amounts', async () => {
    const f = fake({
      failAt: 'settle',
      error: {
        code: '23514',
        message:
          'violates learning_sessions_credits_match: Reviewed: both were partly right.',
      },
    });
    expect(await answer(decide(f, 'SPLIT', PRIVATE))).toEqual({
      status: 409,
      code: 'RESOLUTION_REFUSED',
    });
    expect(f.warn).toHaveBeenCalledTimes(1);
    const logged = String(f.warn.mock.calls[0][0]);
    expect(logged).toContain(S);
    expect(logged).toContain('learning_sessions_credits_match');
    expect(logged).not.toContain('Reviewed');
    expect(logged).not.toContain(PRIVATE);
    expect(f.check).not.toHaveBeenCalled();
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('anything unexpected is passed on unchanged (a 500 without details)', async () => {
    const failure = new Error('connection lost');
    const f = fake({ failAt: 'UPDATE', error: failure });
    await expect(decide(f)).rejects.toBe(failure);
    expect(f.check).not.toHaveBeenCalled();
    expect(f.notify).not.toHaveBeenCalled();
  });
});

describe('DisputesService.detail settlement preview', () => {
  /** A read-only snapshot that answers the detail query with `row`. */
  function detailFake(row: Record<string, unknown>, held = 1) {
    const sql: string[] = [];
    const tx = {
      $executeRaw: vi.fn((s: TemplateStringsArray) => {
        sql.push(s.join('?'));
        return Promise.resolve(0);
      }),
      $queryRaw: vi.fn((s: TemplateStringsArray) => {
        sql.push(s.join('?'));
        return Promise.resolve([
          {
            sessionId: S,
            status: 'SCHEDULED',
            creditCost: 1,
            teacherId: T,
            learnerId: L,
            disputedById: L,
            resolvedAt: null,
            ...row,
          },
        ]);
      }),
    };
    const prisma = {
      $transaction: vi.fn((work: (t: typeof tx) => Promise<unknown>) =>
        work(tx),
      ),
    } as unknown as PrismaService;
    const payout = vi.fn((_tx: unknown, _id: string, share: 0 | 0.5 | 1) =>
      Promise.resolve({
        held,
        toLearner: held - held * share,
        toTeacher: held * share,
      }),
    );
    const settle = vi.fn();
    const credits = {
      sessionHistory: vi.fn(() =>
        Promise.resolve(
          held === 0
            ? []
            : [
                {
                  id: 'c1',
                  type: 'RESERVATION',
                  userId: L,
                  availableChange: -held,
                  heldChange: held,
                  createdAt: NOW,
                },
              ],
        ),
      ),
      balance: vi.fn(() => Promise.resolve({ available: 9, held })),
      payout,
      settle,
    } as unknown as CreditsService;
    const service = new DisputesService(
      prisma,
      credits,
      { check: vi.fn() } as unknown as VideoRooms,
      { disputeResolved: vi.fn() } as unknown as NotificationEvents,
    );
    return { service, sql, tx, payout, settle };
  }

  it('reads the payout of every decision, in the read-only snapshot', async () => {
    const f = detailFake({});
    const detail = await f.service.detail(S);
    expect(f.sql[0]).toContain('READ ONLY');
    expect(f.sql.slice(1).every((s) => /^\s*SELECT/.test(s))).toBe(true);
    expect(
      f.payout.mock.calls.map(([tx, id, share]) => [tx, id, share]),
    ).toEqual([
      [f.tx, S, 0],
      [f.tx, S, 0.5],
      [f.tx, S, 1],
    ]);
    expect(f.settle).not.toHaveBeenCalled();
    expect(detail.settlementPreview).toEqual({
      held: 1,
      LEARNER_REFUNDED: { toLearner: 1, toTeacher: 0 },
      SPLIT: { toLearner: 0.5, toTeacher: 0.5 },
      TEACHER_PAID: { toLearner: 0, toTeacher: 1 },
    });
  });

  it('a decided dispute: no payouts read, no preview', async () => {
    const f = detailFake(
      { status: 'COMPLETED', resolvedAt: NOW, outcome: 'TEACHER_PAID' },
      0,
    );
    const detail = await f.service.detail(S);
    expect(f.payout).not.toHaveBeenCalled();
    expect(detail.settlementPreview).toBeNull();
  });

  it('a free session: zeros, and no half/half', async () => {
    const f = detailFake({ creditCost: 0 }, 0);
    expect((await f.service.detail(S)).settlementPreview).toEqual({
      held: 0,
      LEARNER_REFUNDED: { toLearner: 0, toTeacher: 0 },
      SPLIT: null,
      TEACHER_PAID: { toLearner: 0, toTeacher: 0 },
    });
  });
});

describe('ResolveDisputeDto', () => {
  const errors = async (plain: Record<string, unknown>) => {
    const found = await validate(plainToInstance(ResolveDisputeDto, plain), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    return found.map((e) => e.property);
  };
  const ok = { outcome: 'SPLIT', note: 'Decided.' };

  it('accepts the three approved outcomes with a note', async () => {
    for (const outcome of ['LEARNER_REFUNDED', 'SPLIT', 'TEACHER_PAID']) {
      expect(await errors({ ...ok, outcome })).toEqual([]);
    }
    expect(await errors({ ...ok, privateNote: 'x'.repeat(2000) })).toEqual([]);
    expect(await errors({ ...ok, note: 'x'.repeat(1000) })).toEqual([]);
  });

  it.each([
    ['an unknown outcome', { ...ok, outcome: 'HALF' }, 'outcome'],
    ['no outcome', { note: 'Decided.' }, 'outcome'],
    ['no note', { outcome: 'SPLIT' }, 'note'],
    ['a blank note', { ...ok, note: ' \n\t ' }, 'note'],
    ['a note over 1000', { ...ok, note: 'x'.repeat(1001) }, 'note'],
    // 1000 characters for PostgreSQL, but MaxLength alone would count 500.
    ['variation selectors', { ...ok, note: '✔️'.repeat(501) }, 'note'],
    ['control characters', { ...ok, note: 'bad\u0007' }, 'note'],
    [
      'a private note over 2000',
      { ...ok, privateNote: 'x'.repeat(2001) },
      'privateNote',
    ],
    ['an extra field', { ...ok, adminId: ADMIN }, 'adminId'],
    // The browser never sends amounts: the server works them out.
    ['an amount', { ...ok, toLearner: 1 }, 'toLearner'],
    ['a held amount', { ...ok, expectedHeld: 1 }, 'expectedHeld'],
  ])('refuses %s', async (_, plain, property) => {
    expect(await errors(plain)).toContain(property);
  });

  it('trims the notes and treats a blank private note as none', () => {
    const dto = plainToInstance(ResolveDisputeDto, {
      ...ok,
      note: '  Decided.  ',
      privateNote: '   ',
    });
    expect(dto.note).toBe('Decided.');
    expect(dto.privateNote).toBeNull();
  });
});
