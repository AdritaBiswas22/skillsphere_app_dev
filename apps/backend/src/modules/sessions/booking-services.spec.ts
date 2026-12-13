import type { PrismaService } from '../../prisma/prisma.service.js';
import { CreditsService } from '../credits/credits.service.js';
import { ifLaunched } from '../credits/launch.js';
import { LearningRequestsController } from '../learning-requests/learning-requests.controller.js';
import { LearningRequestsService } from '../learning-requests/learning-requests.service.js';
import type { NotificationEvents } from '../notifications/notification-events.js';
import type { VideoRooms } from '../video/video-rooms.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

const events = {
  requestReceived: vi.fn(),
  requestAccepted: vi.fn(),
  requestDeclined: vi.fn(),
  requestWithdrawn: vi.fn(),
  rescheduleProposed: vi.fn(),
  rescheduleAccepted: vi.fn(),
  rescheduleDeclined: vi.fn(),
  rescheduleWithdrawn: vi.fn(),
  sessionCancelled: vi.fn(),
  sessionConfirmed: vi.fn(),
};
const checkVideoRooms = vi.fn();
const notificationEvents = events as unknown as NotificationEvents;
beforeEach(() => vi.clearAllMocks());

const NOW = new Date('2026-12-01T12:00:00.000Z');
const LEARNER = '01900000-0000-7000-8000-000000000001';
const TEACHER = '01900000-0000-7000-8000-000000000002';
const OUTSIDER = '01900000-0000-7000-8000-000000000003';
const SKILL = '01900000-0000-7000-8000-0000000000bb';
const REQ = '01900000-0000-7000-8000-0000000000aa';
const SESS = '01900000-0000-7000-8000-0000000000cc';

const participant = (id: string) => ({
  id,
  university: null,
  profile: { displayName: id, avatarUrl: null, headline: null },
});
const skill = {
  id: SKILL,
  name: 'Python',
  category: { id: 'c', name: 'Tech' },
};

function requestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: REQ,
    requesterId: LEARNER,
    recipientId: TEACHER,
    skillId: SKILL,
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
    requester: participant(LEARNER),
    recipient: participant(TEACHER),
    session: null,
    ...overrides,
  };
}

function sessionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SESS,
    requestId: REQ,
    teacherId: TEACHER,
    learnerId: LEARNER,
    status: 'SCHEDULED',
    startsAt: new Date('2026-12-05T10:00:00Z'),
    endsAt: new Date('2026-12-05T11:00:00Z'),
    timezone: 'UTC',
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
    teacher: participant(TEACHER),
    learner: participant(LEARNER),
    ...overrides,
  };
}

function createPrismaMock() {
  const mock = {
    user: { findFirst: vi.fn() },
    userSkill: { findFirst: vi.fn() },
    learningRequest: {
      count: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    learningSession: {
      count: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    // Credits: a free session (e2e tests cover paid ones).
    $queryRaw: vi.fn().mockResolvedValue([{ paid: false, held: 0 }]),
    $transaction: vi.fn(),
  };
  // Interactive transactions run the callback with the same mock; batches resolve all.
  mock.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: unknown) => unknown)(mock)
      : Promise.all(arg as Promise<unknown>[]),
  );
  return mock;
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => {
      throw new Error('expected a failure');
    },
    (e: unknown) =>
      e as { getResponse?: () => { code: string }; getStatus?: () => number },
  );
  return `${error.getStatus?.()} ${error.getResponse?.().code}`;
}

describe('LearningRequestsService', () => {
  let prisma: ReturnType<typeof createPrismaMock>;
  let service: LearningRequestsService;
  const dto = {
    recipientId: TEACHER,
    skillId: SKILL,
    startsAt: '2026-12-05T10:00:00Z',
    durationMinutes: 60,
    timezone: 'UTC',
  };

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new LearningRequestsService(
      prisma as unknown as PrismaService,
      notificationEvents,
      new CreditsService(),
    );
    // Happy-path defaults.
    prisma.user.findFirst.mockResolvedValue({ id: 'x' });
    prisma.userSkill.findFirst.mockResolvedValue({ id: 'listing' });
    prisma.learningRequest.count.mockResolvedValue(0);
    prisma.learningRequest.findFirst.mockResolvedValue(null);
    prisma.learningSession.findFirst.mockResolvedValue(null);
    prisma.learningRequest.create.mockResolvedValue(requestRow());
  });

  describe('create', () => {
    it('creates a pending request from validated input, never from client ids', async () => {
      const result = await service.create(
        LEARNER,
        { ...dto, message: 'hi' },
        NOW,
      );
      expect(result).toMatchObject({ status: 'PENDING', myRole: 'REQUESTER' });
      expect(prisma.learningRequest.create.mock.calls[0][0].data).toEqual({
        requesterId: LEARNER,
        recipientId: TEACHER,
        skillId: SKILL,
        proposedStartsAt: new Date('2026-12-05T10:00:00Z'),
        proposedEndsAt: new Date('2026-12-05T11:00:00Z'),
        timezone: 'UTC',
        location: null,
        message: 'hi',
      });
      // The recipient must pass the shared visibility rule.
      expect(prisma.user.findFirst.mock.calls[1][0].where.AND[0]).toMatchObject(
        { role: 'STUDENT', profile: { is: { isDiscoverable: true } } },
      );
      // The skill must be one they TEACH and still offered.
      expect(prisma.userSkill.findFirst.mock.calls[0][0].where).toEqual({
        userId: TEACHER,
        skillId: SKILL,
        type: 'TEACH',
        skill: { isActive: true, category: { isActive: true } },
      });
    });

    it.each([
      [
        'yourself',
        () => service.create(TEACHER, dto, NOW),
        '400 CANNOT_REQUEST_SELF',
      ],
      [
        'a past time',
        () =>
          service.create(
            LEARNER,
            { ...dto, startsAt: '2026-11-01T10:00:00Z' },
            NOW,
          ),
        '400 INVALID_SESSION_TIME',
      ],
    ])('refuses %s', async (_label, call, expected) => {
      expect(await codeOf(call())).toBe(expected);
      expect(prisma.learningRequest.create).not.toHaveBeenCalled();
    });

    it('refuses ineligible requesters, unavailable recipients and untaught skills', async () => {
      prisma.user.findFirst.mockResolvedValueOnce(null);
      expect(await codeOf(service.create(LEARNER, dto, NOW))).toBe(
        '403 STUDENT_NOT_ELIGIBLE',
      );
      prisma.user.findFirst
        .mockResolvedValueOnce({ id: 'x' })
        .mockResolvedValueOnce(null);
      expect(await codeOf(service.create(LEARNER, dto, NOW))).toBe(
        '404 RECIPIENT_NOT_AVAILABLE',
      );
      prisma.userSkill.findFirst.mockResolvedValueOnce(null);
      expect(await codeOf(service.create(LEARNER, dto, NOW))).toBe(
        '400 SKILL_NOT_TAUGHT',
      );
    });

    it('refuses duplicates (pre-check and database race) and the pending limit', async () => {
      prisma.learningRequest.findFirst.mockResolvedValueOnce({ id: 'dup' });
      expect(await codeOf(service.create(LEARNER, dto, NOW))).toBe(
        '409 REQUEST_ALREADY_PENDING',
      );
      prisma.learningRequest.create.mockRejectedValueOnce({ code: 'P2002' });
      expect(await codeOf(service.create(LEARNER, dto, NOW))).toBe(
        '409 REQUEST_ALREADY_PENDING',
      );
      prisma.learningRequest.count.mockResolvedValueOnce(20);
      expect(await codeOf(service.create(LEARNER, dto, NOW))).toBe(
        '409 PENDING_REQUEST_LIMIT',
      );
    });

    it("refuses a time that clashes with the requester's own sessions", async () => {
      prisma.learningSession.findFirst.mockResolvedValueOnce({ id: 'busy' });
      expect(await codeOf(service.create(LEARNER, dto, NOW))).toBe(
        '409 SESSION_CONFLICT',
      );
    });
  });

  describe('accept', () => {
    beforeEach(() => {
      prisma.learningRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.learningRequest.findUniqueOrThrow
        .mockResolvedValueOnce(requestRow())
        .mockResolvedValueOnce(
          requestRow({
            status: 'ACCEPTED',
            respondedAt: NOW,
            session: { id: SESS },
          }),
        );
      prisma.learningSession.create.mockResolvedValue(sessionRow());
    });

    it('accepts conditionally, locks both students, checks overlaps, then books', async () => {
      const result = await service.accept(TEACHER, REQ, NOW);

      expect(prisma.learningRequest.updateMany.mock.calls[0][0]).toEqual({
        where: { id: REQ, recipientId: TEACHER, status: 'PENDING' },
        data: { status: 'ACCEPTED', respondedAt: NOW },
      });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1); // learning_sessions_lock_participants
      const overlap = prisma.learningSession.findFirst.mock.calls[0][0].where;
      expect(overlap).toMatchObject({
        status: 'SCHEDULED',
        OR: [
          { teacherId: { in: [LEARNER, TEACHER] } },
          { learnerId: { in: [LEARNER, TEACHER] } },
        ],
      });
      expect(prisma.learningSession.create.mock.calls[0][0].data).toMatchObject(
        {
          requestId: REQ,
          teacherId: TEACHER,
          learnerId: LEARNER,
          skillId: SKILL,
        },
      );
      expect(result.session.status).toBe('SCHEDULED');
      expect(result.request.sessionId).toBe(SESS);
    });

    it('a clash rolls back (no session) with 409 SESSION_CONFLICT', async () => {
      prisma.learningSession.findFirst.mockResolvedValueOnce({ id: 'other' });
      expect(await codeOf(service.accept(TEACHER, REQ, NOW))).toBe(
        '409 SESSION_CONFLICT',
      );
      expect(prisma.learningSession.create).not.toHaveBeenCalled();
    });

    it('maps the database overlap trigger and a duplicate session to 409', async () => {
      prisma.learningSession.create.mockRejectedValueOnce({ code: '23P01' });
      expect(await codeOf(service.accept(TEACHER, REQ, NOW))).toBe(
        '409 SESSION_CONFLICT',
      );
    });

    it('refuses a request whose time has passed, or whose learner is gone', async () => {
      const late = new Date('2026-12-05T10:00:00Z');
      expect(await codeOf(service.accept(TEACHER, REQ, late))).toBe(
        '409 REQUEST_TIME_PASSED',
      );

      prisma.learningRequest.findUniqueOrThrow
        .mockReset()
        .mockResolvedValueOnce(requestRow());
      prisma.user.findFirst.mockResolvedValueOnce(null);
      expect(await codeOf(service.accept(TEACHER, REQ, NOW))).toBe(
        '409 PARTICIPANT_UNAVAILABLE',
      );
    });

    it('explains why nothing was updated: outsider 404, requester 403, answered 409', async () => {
      prisma.learningRequest.updateMany.mockResolvedValue({ count: 0 });
      prisma.learningRequest.findFirst.mockResolvedValueOnce(null);
      expect(await codeOf(service.accept(OUTSIDER, REQ, NOW))).toBe(
        '404 LEARNING_REQUEST_NOT_FOUND',
      );
      prisma.learningRequest.findFirst.mockResolvedValueOnce(requestRow());
      expect(await codeOf(service.accept(LEARNER, REQ, NOW))).toBe(
        '403 NOT_REQUEST_RECIPIENT',
      );
      prisma.learningRequest.findFirst.mockResolvedValueOnce(
        requestRow({ status: 'CANCELLED' }),
      );
      expect(await codeOf(service.accept(TEACHER, REQ, NOW))).toBe(
        '409 REQUEST_NOT_PENDING',
      );
    });
  });

  it('reject and cancel are conditional updates for the right participant', async () => {
    prisma.learningRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.learningRequest.findFirst.mockResolvedValue(
      requestRow({ status: 'REJECTED' }),
    );
    await service.reject(TEACHER, REQ, { reason: 'busy' }, NOW);
    expect(prisma.learningRequest.updateMany.mock.calls[0][0]).toEqual({
      where: { id: REQ, recipientId: TEACHER, status: 'PENDING' },
      data: { status: 'REJECTED', respondedAt: NOW, responseMessage: 'busy' },
    });
    await service.cancel(LEARNER, REQ, NOW);
    expect(prisma.learningRequest.updateMany.mock.calls[1][0]).toEqual({
      where: { id: REQ, requesterId: LEARNER, status: 'PENDING' },
      data: { status: 'CANCELLED', cancelledAt: NOW },
    });

    prisma.learningRequest.updateMany.mockResolvedValue({ count: 0 });
    prisma.learningRequest.findFirst.mockResolvedValue(requestRow());
    expect(await codeOf(service.cancel(TEACHER, REQ, NOW))).toBe(
      '403 NOT_REQUEST_REQUESTER',
    );
    expect(await codeOf(service.reject(LEARNER, REQ, {}, NOW))).toBe(
      '403 NOT_REQUEST_RECIPIENT',
    );
  });

  it("lists only the caller's side, newest first", async () => {
    prisma.learningRequest.count.mockResolvedValue(1);
    prisma.learningRequest.findMany.mockResolvedValue([requestRow()]);
    const page = await service.listReceived(
      TEACHER,
      { status: 'PENDING', page: 1, pageSize: 20 },
      NOW,
    );
    expect(prisma.learningRequest.findMany.mock.calls[0][0]).toMatchObject({
      where: { recipientId: TEACHER, status: 'PENDING' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    expect(page).toMatchObject({ total: 1, totalPages: 1 });
    await service.listSent(LEARNER, { page: 2, pageSize: 5 }, NOW);
    expect(prisma.learningRequest.findMany.mock.calls[1][0]).toMatchObject({
      where: { requesterId: LEARNER },
      skip: 5,
      take: 5,
    });
  });
});

describe('SessionsService', () => {
  let prisma: ReturnType<typeof createPrismaMock>;
  let service: SessionsService;
  const proposal = (by: string) => ({
    proposedStartsAt: new Date('2026-12-06T10:00:00Z'),
    proposedEndsAt: new Date('2026-12-06T11:00:00Z'),
    proposedTimezone: 'Asia/Dhaka',
    proposedById: by,
    proposedAt: NOW,
  });

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new SessionsService(
      prisma as unknown as PrismaService,
      notificationEvents,
      new CreditsService(),
      { check: checkVideoRooms } as unknown as VideoRooms,
    );
    prisma.learningSession.updateMany.mockResolvedValue({ count: 1 });
  });

  it('only participants can see a session (404 otherwise)', async () => {
    prisma.learningSession.findFirst.mockResolvedValueOnce(null);
    expect(await codeOf(service.get(OUTSIDER, SESS, NOW))).toBe(
      '404 SESSION_NOT_FOUND',
    );
    expect(prisma.learningSession.findFirst.mock.calls[0][0].where).toEqual({
      id: SESS,
      OR: [{ teacherId: OUTSIDER }, { learnerId: OUTSIDER }],
    });
  });

  it('lists by view in the right order', async () => {
    prisma.learningSession.count.mockResolvedValue(0);
    prisma.learningSession.findMany.mockResolvedValue([]);
    await service.list(
      LEARNER,
      { view: 'upcoming', page: 1, pageSize: 20 },
      NOW,
    );
    await service.list(
      LEARNER,
      { view: 'completed', page: 1, pageSize: 20 },
      NOW,
    );
    expect(prisma.learningSession.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        AND: [
          { OR: [{ teacherId: LEARNER }, { learnerId: LEARNER }] },
          { status: 'SCHEDULED' },
        ],
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
    expect(prisma.learningSession.findMany.mock.calls[1][0].orderBy).toEqual([
      { startsAt: 'desc' },
      { id: 'desc' },
    ]);
  });

  describe('reschedule proposals', () => {
    const newTime = {
      startsAt: '2026-12-06T10:00:00Z',
      durationMinutes: 60,
      timezone: 'Asia/Dhaka',
    };

    it('stores a proposal without moving the booking', async () => {
      prisma.learningSession.findFirst
        .mockResolvedValueOnce(sessionRow()) // participant check
        .mockResolvedValueOnce(null) // own overlap check
        .mockResolvedValueOnce(sessionRow(proposal(LEARNER))); // re-read
      const dto = await service.proposeReschedule(LEARNER, SESS, newTime, NOW);
      const update = prisma.learningSession.updateMany.mock.calls[0][0];
      expect(update.data).toEqual({ ...proposal(LEARNER) });
      expect(update.data).not.toHaveProperty('startsAt');
      expect(update.where).toMatchObject({
        id: SESS,
        status: 'SCHEDULED',
        OR: [{ proposedById: null }, { proposedById: LEARNER }],
      });
      expect(dto.proposal).toMatchObject({ proposedByMe: true });
    });

    it.each([
      [
        'a session that started',
        sessionRow({ startsAt: new Date('2026-12-01T11:00:00Z') }),
        '409 SESSION_ALREADY_STARTED',
      ],
      [
        'a cancelled session',
        sessionRow({
          status: 'CANCELLED',
          cancelledById: TEACHER,
          cancelledAt: NOW,
        }),
        '409 SESSION_NOT_SCHEDULED',
      ],
      [
        "while the other's proposal waits",
        sessionRow(proposal(TEACHER)),
        '409 RESCHEDULE_PENDING_FROM_OTHER',
      ],
    ])('refuses to propose on %s', async (_label, row, expected) => {
      prisma.learningSession.findFirst.mockResolvedValueOnce(row);
      expect(
        await codeOf(service.proposeReschedule(LEARNER, SESS, newTime, NOW)),
      ).toBe(expected);
    });

    it('refuses the current time and own clashes', async () => {
      prisma.learningSession.findFirst.mockResolvedValueOnce(sessionRow());
      expect(
        await codeOf(
          service.proposeReschedule(
            LEARNER,
            SESS,
            {
              startsAt: '2026-12-05T10:00:00Z',
              durationMinutes: 60,
              timezone: 'UTC',
            },
            NOW,
          ),
        ),
      ).toBe('400 SAME_TIME');
      prisma.learningSession.findFirst
        .mockResolvedValueOnce(sessionRow())
        .mockResolvedValueOnce({ id: 'busy' });
      expect(
        await codeOf(service.proposeReschedule(LEARNER, SESS, newTime, NOW)),
      ).toBe('409 SESSION_CONFLICT');
    });

    it('the other participant accepts: lock, overlap check, move, clear', async () => {
      prisma.learningSession.findFirst
        .mockResolvedValueOnce(sessionRow(proposal(LEARNER)))
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          sessionRow({
            startsAt: new Date('2026-12-06T10:00:00Z'),
            endsAt: new Date('2026-12-06T11:00:00Z'),
          }),
        );
      await service.acceptReschedule(TEACHER, SESS, NOW);
      expect(checkVideoRooms).toHaveBeenCalledOnce();
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(
        prisma.learningSession.findFirst.mock.calls[1][0].where.id,
      ).toEqual({ not: SESS });
      expect(prisma.learningSession.updateMany.mock.calls[0][0]).toEqual({
        where: {
          id: SESS,
          status: 'SCHEDULED',
          proposedById: LEARNER,
          proposedAt: NOW,
        },
        data: {
          startsAt: new Date('2026-12-06T10:00:00Z'),
          endsAt: new Date('2026-12-06T11:00:00Z'),
          timezone: 'Asia/Dhaka',
          ...ifLaunched({ creditCost: 0 }),
          proposedStartsAt: null,
          proposedEndsAt: null,
          proposedTimezone: null,
          proposedById: null,
          proposedAt: null,
        },
      });
    });

    it('the proposer cannot accept their own proposal; clashes and races are refused', async () => {
      prisma.learningSession.findFirst.mockResolvedValueOnce(
        sessionRow(proposal(LEARNER)),
      );
      expect(await codeOf(service.acceptReschedule(LEARNER, SESS, NOW))).toBe(
        '403 NOT_PROPOSAL_RECIPIENT',
      );
      prisma.learningSession.findFirst
        .mockResolvedValueOnce(sessionRow(proposal(LEARNER)))
        .mockResolvedValueOnce({ id: 'busy' });
      expect(await codeOf(service.acceptReschedule(TEACHER, SESS, NOW))).toBe(
        '409 SESSION_CONFLICT',
      );
      prisma.learningSession.findFirst
        .mockResolvedValueOnce(sessionRow(proposal(LEARNER)))
        .mockResolvedValueOnce(null);
      prisma.learningSession.updateMany.mockResolvedValueOnce({ count: 0 });
      expect(await codeOf(service.acceptReschedule(TEACHER, SESS, NOW))).toBe(
        '409 NO_RESCHEDULE_PROPOSAL',
      );
      prisma.learningSession.findFirst.mockResolvedValueOnce(sessionRow());
      expect(await codeOf(service.acceptReschedule(TEACHER, SESS, NOW))).toBe(
        '409 NO_RESCHEDULE_PROPOSAL',
      );
    });

    it('decline is for the other participant, withdraw for the proposer', async () => {
      prisma.learningSession.findFirst.mockResolvedValueOnce(
        sessionRow(proposal(LEARNER)),
      );
      expect(await codeOf(service.declineReschedule(LEARNER, SESS, NOW))).toBe(
        '403 NOT_PROPOSAL_RECIPIENT',
      );
      prisma.learningSession.findFirst.mockResolvedValueOnce(
        sessionRow(proposal(LEARNER)),
      );
      expect(await codeOf(service.withdrawReschedule(TEACHER, SESS, NOW))).toBe(
        '403 NOT_PROPOSER',
      );
      prisma.learningSession.findFirst
        .mockResolvedValueOnce(sessionRow(proposal(LEARNER)))
        .mockResolvedValueOnce(sessionRow());
      const declined = await service.declineReschedule(TEACHER, SESS, NOW);
      expect(declined.proposal).toBeNull();
      expect(prisma.learningSession.updateMany.mock.calls[0][0].data).toEqual({
        proposedStartsAt: null,
        proposedEndsAt: null,
        proposedTimezone: null,
        proposedById: null,
        proposedAt: null,
      });
    });
  });

  it('cancel records who/when, clears any proposal, and only works while scheduled', async () => {
    prisma.learningSession.findFirst
      .mockResolvedValueOnce(sessionRow())
      .mockResolvedValueOnce(
        sessionRow({
          status: 'CANCELLED',
          cancelledById: LEARNER,
          cancelledAt: NOW,
        }),
      );
    await service.cancel(LEARNER, SESS, { reason: 'sick' }, NOW);
    expect(checkVideoRooms).toHaveBeenCalledOnce();
    expect(prisma.learningSession.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: SESS, status: 'SCHEDULED' },
      data: {
        status: 'CANCELLED',
        cancelledById: LEARNER,
        cancelledAt: NOW,
        cancellationReason: 'sick',
        proposedById: null,
      },
    });

    prisma.learningSession.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.learningSession.findFirst
      .mockResolvedValueOnce(
        sessionRow({
          status: 'COMPLETED',
          completedById: TEACHER,
          completedAt: NOW,
        }),
      )
      .mockResolvedValueOnce(
        sessionRow({
          status: 'COMPLETED',
          completedById: TEACHER,
          completedAt: NOW,
        }),
      );
    expect(await codeOf(service.cancel(LEARNER, SESS, {}, NOW))).toBe(
      '409 SESSION_NOT_SCHEDULED',
    );
  });

  it('complete: only after the end, records who/when', async () => {
    prisma.learningSession.findFirst.mockResolvedValueOnce(sessionRow());
    expect(await codeOf(service.complete(LEARNER, SESS, NOW))).toBe(
      '409 SESSION_NOT_ENDED',
    );

    const later = new Date('2026-12-05T11:00:00Z');
    prisma.learningSession.findFirst
      .mockResolvedValueOnce(sessionRow({ teacherConfirmedAt: later }))
      .mockResolvedValueOnce(
        sessionRow({
          status: 'COMPLETED',
          completedById: LEARNER,
          completedAt: later,
        }),
      );
    const done = await service.complete(LEARNER, SESS, later);
    expect(prisma.learningSession.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: SESS, status: 'SCHEDULED', endsAt: { lte: later } },
      data: { status: 'COMPLETED', completedById: LEARNER, completedAt: later },
    });
    expect(done).toMatchObject({ status: 'COMPLETED', completedBy: LEARNER });
  });
});

describe('booking controllers', () => {
  const user = { id: LEARNER, role: 'STUDENT' as const, sessionId: 's' };

  it('pass the signed-in user id, never a client-supplied one', async () => {
    const requests = {
      create: vi.fn(),
      listReceived: vi.fn(),
      listSent: vi.fn(),
      get: vi.fn(),
      accept: vi.fn(),
      reject: vi.fn(),
      cancel: vi.fn(),
    };
    const rc = new LearningRequestsController(
      requests as unknown as LearningRequestsService,
    );
    const body = {
      recipientId: TEACHER,
      skillId: SKILL,
      startsAt: 'x',
      durationMinutes: 60,
      timezone: 'UTC',
    };
    await rc.create(user, body);
    await rc.accept(user, REQ);
    await rc.reject(user, REQ, {});
    await rc.cancel(user, REQ);
    expect(requests.create).toHaveBeenCalledWith(LEARNER, body);
    expect(requests.accept).toHaveBeenCalledWith(LEARNER, REQ);
    expect(requests.reject).toHaveBeenCalledWith(LEARNER, REQ, {});
    expect(requests.cancel).toHaveBeenCalledWith(LEARNER, REQ);

    const sessions = {
      list: vi.fn(),
      get: vi.fn(),
      proposeReschedule: vi.fn(),
      acceptReschedule: vi.fn(),
      declineReschedule: vi.fn(),
      withdrawReschedule: vi.fn(),
      cancel: vi.fn(),
      complete: vi.fn(),
    };
    const sc = new SessionsController(sessions as unknown as SessionsService);
    await sc.acceptProposal(user, SESS);
    await sc.complete(user, SESS);
    await sc.cancel(user, SESS, { reason: null });
    expect(sessions.acceptReschedule).toHaveBeenCalledWith(LEARNER, SESS);
    expect(sessions.complete).toHaveBeenCalledWith(LEARNER, SESS);
    expect(sessions.cancel).toHaveBeenCalledWith(LEARNER, SESS, {
      reason: null,
    });
  });
});
