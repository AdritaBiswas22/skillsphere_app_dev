import { LAUNCHED } from '../credits/launch.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateLearningRequestDto } from '../learning-requests/dto/learning-requests.dto.js';
import { toRequestDto } from '../learning-requests/learning-request.mapper.js';
import {
  isCheckViolation,
  isOverlapViolation,
  isUniqueViolation,
} from './booking-db.js';
import {
  BOOKING_RULES,
  durationMinutes,
  sessionWindow,
} from './booking-time.js';
import { CancelSessionDto, SessionListQueryDto } from './dto/sessions.dto.js';
import { toSessionDto } from './session.mapper.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const ME = 'me';
const OTHER = 'other';

describe('sessionWindow', () => {
  it('turns an ISO start with any offset into a UTC window', () => {
    const w = sessionWindow('2026-12-02T15:30:00+05:30', 90, NOW);
    expect(w.startsAt.toISOString()).toBe('2026-12-02T10:00:00.000Z');
    expect(w.endsAt.toISOString()).toBe('2026-12-02T11:30:00.000Z');
  });

  it.each([
    ['in the past', '2026-12-01T11:00:00Z', 'start in the future'],
    [
      'right now (needs a lead time)',
      '2026-12-01T12:00:00Z',
      'start in the future',
    ],
    ['more than a year ahead', '2028-01-01T12:00:00Z', 'at most 365 days'],
    ['with seconds', '2026-12-02T10:00:30Z', 'whole minute'],
    ['not a date', 'nope', 'not a valid date-time'],
  ])('refuses a start %s', (_label, iso, message) => {
    expect(() => sessionWindow(iso, 60, NOW)).toThrow(message);
  });

  it('accepts the first allowed minute', () => {
    const start = new Date(
      NOW.getTime() + BOOKING_RULES.minLeadMinutes * 60_000,
    ).toISOString();
    expect(() => sessionWindow(start, 15, NOW)).not.toThrow();
  });

  it('durationMinutes rounds the difference', () => {
    expect(durationMinutes(new Date(0), new Date(45 * 60_000))).toBe(45);
  });
});

describe('database error mapping', () => {
  it('recognises the overlap trigger in the shapes Prisma/pg report it', () => {
    expect(isOverlapViolation({ code: '23P01' })).toBe(true);
    expect(
      isOverlapViolation({
        meta: { driverAdapterError: { cause: { originalCode: '23P01' } } },
      }),
    ).toBe(true);
    expect(isOverlapViolation({ cause: { originalCode: '23P01' } })).toBe(true);
    expect(
      isOverlapViolation({ message: 'violates learning_sessions_no_overlap' }),
    ).toBe(true);
    expect(isOverlapViolation({ code: '23505' })).toBe(false);
    expect(isOverlapViolation(new Error('something else'))).toBe(false);
  });

  it('recognises unique violations', () => {
    expect(isUniqueViolation({ code: 'P2002' })).toBe(true);
    expect(
      isUniqueViolation({
        meta: { driverAdapterError: { cause: { originalCode: '23505' } } },
      }),
    ).toBe(true);
    expect(isUniqueViolation({ code: '23P01' })).toBe(false);
  });

  it('recognises check violations (the database refused the data)', () => {
    expect(isCheckViolation({ code: '23514' })).toBe(true);
    expect(
      isCheckViolation({
        meta: { driverAdapterError: { cause: { originalCode: '23514' } } },
      }),
    ).toBe(true);
    expect(isCheckViolation({ code: '23505' })).toBe(false);
    expect(isCheckViolation(new Error('something else'))).toBe(false);
  });
});

function participant(id: string) {
  return {
    id,
    university: { name: 'Uni', shortName: 'U' },
    profile: { displayName: `${id} name`, avatarUrl: null, headline: null },
  };
}
const skill = {
  id: 's1',
  name: 'Python',
  category: { id: 'c1', name: 'Tech' },
};

function sessionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sess',
    requestId: 'req',
    teacherId: ME,
    learnerId: OTHER,
    status: 'SCHEDULED',
    startsAt: new Date('2026-12-05T10:00:00Z'),
    endsAt: new Date('2026-12-05T11:00:00Z'),
    timezone: 'Europe/London',
    location: null,
    proposedStartsAt: null,
    proposedEndsAt: null,
    proposedTimezone: null,
    proposedById: null,
    proposedAt: null,
    cancelledById: null,
    cancelledAt: null,
    cancellationReason: null,
    completedById: null,
    completedAt: null,
    createdAt: NOW,
    skill,
    teacher: participant(ME),
    learner: participant(OTHER),
    ...overrides,
  } as Parameters<typeof toSessionDto>[0];
}

describe('toSessionDto permissions', () => {
  it('upcoming session without proposal', () => {
    const dto = toSessionDto(sessionRow(), ME, NOW);
    expect(dto).toMatchObject({
      myRole: 'TEACHER',
      durationMinutes: 60,
      hasStarted: false,
      canCancel: true,
      canComplete: false,
      canProposeReschedule: true,
      canRespondToProposal: false,
      canWithdrawProposal: false,
      proposal: null,
    });
    expect(toSessionDto(sessionRow(), OTHER, NOW).myRole).toBe('LEARNER');
  });

  it("the other participant's proposal: I respond, I can't propose", () => {
    const row = sessionRow({
      proposedStartsAt: new Date('2026-12-06T10:00:00Z'),
      proposedEndsAt: new Date('2026-12-06T10:30:00Z'),
      proposedTimezone: 'UTC',
      proposedById: OTHER,
      proposedAt: NOW,
    });
    expect(toSessionDto(row, ME, NOW)).toMatchObject({
      canRespondToProposal: true,
      canProposeReschedule: false,
      canWithdrawProposal: false,
      proposal: { proposedByMe: false, durationMinutes: 30 },
    });
    expect(toSessionDto(row, OTHER, NOW)).toMatchObject({
      canRespondToProposal: false,
      canProposeReschedule: true,
      canWithdrawProposal: true,
    });
  });

  it('ended session can be completed but not rescheduled', () => {
    const later = new Date('2026-12-05T12:00:00Z');
    expect(toSessionDto(sessionRow(), ME, later)).toMatchObject({
      hasEnded: true,
      canComplete: true,
      canProposeReschedule: false,
      canCancel: !LAUNCHED,
    });
  });

  it.each(['COMPLETED', 'CANCELLED'])(
    '%s sessions allow no actions',
    (status) => {
      expect(
        toSessionDto(
          sessionRow({ status }),
          ME,
          new Date('2026-12-06T00:00:00Z'),
        ),
      ).toMatchObject({
        canCancel: false,
        canComplete: false,
        canProposeReschedule: false,
        canRespondToProposal: false,
        canWithdrawProposal: false,
      });
    },
  );
});

describe('toRequestDto permissions', () => {
  const row = (overrides: Record<string, unknown> = {}) =>
    ({
      id: 'r',
      requesterId: OTHER,
      recipientId: ME,
      status: 'PENDING',
      message: null,
      proposedStartsAt: new Date('2026-12-05T10:00:00Z'),
      proposedEndsAt: new Date('2026-12-05T11:00:00Z'),
      timezone: 'UTC',
      location: null,
      responseMessage: null,
      respondedAt: null,
      cancelledAt: null,
      createdAt: NOW,
      skill,
      requester: participant(OTHER),
      recipient: participant(ME),
      session: null,
      ...overrides,
    }) as Parameters<typeof toRequestDto>[0];

  it('recipient may accept/reject; requester may cancel', () => {
    expect(toRequestDto(row(), ME, NOW)).toMatchObject({
      myRole: 'RECIPIENT',
      canAccept: true,
      canReject: true,
      canCancel: false,
    });
    expect(toRequestDto(row(), OTHER, NOW)).toMatchObject({
      myRole: 'REQUESTER',
      canAccept: false,
      canReject: false,
      canCancel: true,
    });
  });

  it('expired pending requests can only be rejected/cancelled', () => {
    const late = new Date('2026-12-05T10:00:00Z');
    expect(toRequestDto(row(), ME, late)).toMatchObject({
      isExpired: true,
      canAccept: false,
      canReject: true,
    });
  });

  it('answered requests allow nothing and link the session', () => {
    expect(
      toRequestDto(
        row({ status: 'ACCEPTED', session: { id: 'sess' } }),
        ME,
        NOW,
      ),
    ).toMatchObject({
      sessionId: 'sess',
      canAccept: false,
      canReject: false,
      canCancel: false,
    });
  });
});

async function check<T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
) {
  const instance = plainToInstance(cls, plain);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instance, failed: errors.map((e) => e.property) };
}

describe('booking DTOs', () => {
  const valid = {
    recipientId: '01900000-0000-7000-8000-000000000002',
    skillId: '01900000-0000-7000-8000-0000000000bb',
    startsAt: '2026-12-15T14:30:00+00:00',
    durationMinutes: 60,
    timezone: 'europe/london',
  };

  it('accepts a valid request and cleans text', async () => {
    const { failed, instance } = await check(CreateLearningRequestDto, {
      ...valid,
      location: '  Library   room 2 ',
      message: '  Hi!\r\n\r\n\r\nThanks ',
    });
    expect(failed).toEqual([]);
    expect(instance).toMatchObject({
      timezone: 'Europe/London',
      location: 'Library room 2',
      message: 'Hi!\n\nThanks',
    });
  });

  it.each([
    ['startsAt', '2026-12-15T14:30:00'],
    ['startsAt', '2026-12-15'],
    ['startsAt', 'tomorrow 3pm'],
    ['durationMinutes', 10],
    ['durationMinutes', 25],
    ['durationMinutes', 255],
    ['durationMinutes', '60'],
    ['timezone', 'Mars/Base'],
    ['recipientId', 'abc'],
    ['skillId', "1' OR '1'='1"],
    ['location', 'x'.repeat(201)],
    ['message', 'x'.repeat(501)],
    ['status', 'ACCEPTED'],
    ['requesterId', 'me'],
  ])('rejects %s = %j', async (field, value) => {
    expect(
      (await check(CreateLearningRequestDto, { ...valid, [field]: value }))
        .failed,
    ).toEqual([field]);
  });

  it('validates session list queries and cancellation reasons', async () => {
    expect((await check(SessionListQueryDto, {})).instance).toMatchObject({
      view: 'upcoming',
      page: 1,
      pageSize: 20,
    });
    expect((await check(SessionListQueryDto, { view: 'past' })).failed).toEqual(
      ['view'],
    );
    expect(
      (await check(CancelSessionDto, { reason: '' })).instance.reason,
    ).toBeNull();
    expect(
      (await check(CancelSessionDto, { reason: 'x'.repeat(301) })).failed,
    ).toEqual(['reason']);
  });
});

describe('toSessionDto settlement (who got the credits)', () => {
  const after = new Date('2026-12-07T00:00:00Z');
  const done = (overrides: Record<string, unknown>) =>
    toSessionDto(sessionRow({ creditCost: 2, ...overrides }), ME, after);

  it('a completed session without a dispute: everything to the teacher', () => {
    expect(done({ status: 'COMPLETED' }).settlement).toEqual({
      toLearner: 0,
      toTeacher: 2,
    });
  });

  it.each([
    ['LEARNER_REFUNDED', 'CANCELLED', 2, 0],
    ['SPLIT', 'COMPLETED', 1, 1],
    ['TEACHER_PAID', 'COMPLETED', 0, 2],
  ])(
    'a dispute decided as %s: the share of that decision',
    (disputeOutcome, status, toLearner, toTeacher) => {
      const dto = done({
        status,
        disputeOutcome,
        disputedAt: new Date('2026-12-05T11:30:00Z'),
        disputedById: OTHER,
        ...(status === 'CANCELLED'
          ? { cancelledAt: new Date('2026-12-06T09:00:00Z') }
          : { completedAt: new Date('2026-12-06T09:00:00Z') }),
      });
      expect(dto.settlement).toEqual({ toLearner, toTeacher });
      expect(dto.canReview).toBe(LAUNCHED && status === 'COMPLETED');
    },
  );

  it('a decided free session moves no credits', () => {
    expect(
      done({
        creditCost: 0,
        status: 'COMPLETED',
        disputeOutcome: 'TEACHER_PAID',
      }).settlement,
    ).toBeNull();
  });

  it('never shows who decided', () => {
    const dto = done({
      status: 'COMPLETED',
      disputeOutcome: 'SPLIT',
      disputeResolvedById: 'admin-1',
      disputeResolutionNote: 'note',
    });
    expect(JSON.stringify(dto)).not.toContain('admin-1');
  });
});
