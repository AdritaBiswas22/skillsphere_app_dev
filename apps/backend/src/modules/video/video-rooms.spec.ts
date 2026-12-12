import { Logger, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { FakeLiveKit } from '../../../test/support/fake-livekit.js';
import type { Env } from '../../config/env.validation.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { SessionsService } from '../sessions/sessions.service.js';
import { VideoRooms } from './video-rooms.js';
import { VideoService } from './video.service.js';

const SETTINGS: Record<string, string> = {
  LIVEKIT_URL: 'wss://unit-test.livekit.example',
  LIVEKIT_API_KEY: 'unit-test-key',
  LIVEKIT_API_SECRET: 'unit-test-secret-that-is-long-enough-0123',
};
const TEACHER = '01900000-0000-7000-8000-00000000000a';
const LEARNER = '01900000-0000-7000-8000-00000000000b';
const SESSION = '01900000-0000-7000-8000-000000000001';
const MINUTE = 60_000;
const START = Date.parse('2030-01-01T10:00:00Z');
const END = START + 60 * MINUTE;

const liveKit = new FakeLiveKit();
const log = vi.spyOn(Logger.prototype, 'log').mockReturnValue(undefined);
const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue(undefined);

/** The database. Every change in these tests is a change by the other services. */
let session: Record<string, unknown>;
const findMany = vi.fn(async () => [session]);
const started: VideoRooms[] = [];

/** A backend that just started. */
function start(settings = SETTINGS) {
  const rooms = new VideoRooms(
    // Nothing else exists here: the rooms can't write to the database.
    { learningSession: { findMany } } as unknown as PrismaService,
    { get: (name: string) => settings[name] } as unknown as ConfigService<
      Env,
      true
    >,
  );
  const get = async (userId: string) => {
    if (userId !== TEACHER && userId !== LEARNER) throw new NotFoundException();
    return { ...session, dispute: session.disputedAt ? {} : null };
  };
  const video = new VideoService({ get } as unknown as SessionsService, rooms);
  started.push(rooms);
  rooms.onApplicationBootstrap();
  const settled = () =>
    (rooms as unknown as { running: Promise<void> }).running;
  return {
    rooms,
    join: async (who: string) => (await video.join(who, SESSION)).token,
    /** What the sessions service does after a change. */
    check: () => {
      rooms.check();
      return settled();
    },
    /** Time goes by. */
    wait: async (ms: number) => {
      await settled();
      await vi.advanceTimersByTimeAsync(ms);
      await settled();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout'],
    now: START,
  });
  vi.stubGlobal('fetch', liveKit.fetch);
  liveKit.reset();
  vi.clearAllMocks();
  session = {
    id: SESSION,
    status: 'SCHEDULED',
    startsAt: new Date(START),
    endsAt: new Date(END),
    teacherId: TEACHER,
    learnerId: LEARNER,
    disputedAt: null,
  };
});
afterEach(async () => {
  for (const rooms of started.splice(0)) await rooms.onModuleDestroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const dispute = () => (session.disputedAt = new Date());
const cancel = () => (session.status = 'CANCELLED');
const refuses = (backend: ReturnType<typeof start>, who: string) =>
  expect(backend.join(who)).rejects.toMatchObject({
    response: { code: 'SESSION_DISPUTED' },
  });

it('leaves a running class alone', async () => {
  const backend = start();
  const teacher = await backend.join(TEACHER);
  const learner = await backend.join(LEARNER);
  liveKit.enter(teacher);
  liveKit.enter(learner);
  await backend.wait(30 * MINUTE);

  expect(liveKit.inside(teacher)).toEqual([TEACHER, LEARNER]);
  expect(liveKit.calls).not.toContain('RemoveParticipant');
});

describe('cancelling', () => {
  it('disconnects everyone, closes the room and makes all tokens useless', async () => {
    const backend = start();
    const inside = await backend.join(TEACHER);
    const waiting = await backend.join(LEARNER);
    expect(liveKit.enter(inside)).toBe(true);
    cancel();
    await backend.check();

    expect(liveKit.rooms.size).toBe(0);
    // Also if the room existed again.
    await backend.rooms.open(SESSION);
    expect(liveKit.enter(inside)).toBe(false);
    expect(liveKit.enter(waiting)).toBe(false);
  });

  it('can be repeated', async () => {
    const backend = start();
    await backend.join(TEACHER);
    cancel();
    await backend.check();
    await backend.check();
    expect(liveKit.calls.filter((call) => call === 'DeleteRoom')).toHaveLength(
      1,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('while someone is joining gives them no token', async () => {
    const backend = start();
    const open = backend.rooms.open.bind(backend.rooms);
    vi.spyOn(backend.rooms, 'open').mockImplementation(async (id) => {
      const room = await open(id);
      cancel();
      return room;
    });
    await expect(backend.join(TEACHER)).rejects.toMatchObject({
      response: { code: 'SESSION_NOT_SCHEDULED' },
    });
    await backend.wait(0);
    expect(liveKit.rooms.size).toBe(0);
  });
});

describe('a reported problem', () => {
  it('keeps a student who is inside, and lets them reconnect', async () => {
    const backend = start();
    const inside = await backend.join(TEACHER);
    const absent = await backend.join(LEARNER);
    liveKit.enter(inside);
    await backend.wait(1000);
    dispute();
    await backend.check();

    expect(liveKit.inside(inside)).toEqual([TEACHER]);
    expect(liveKit.enter(absent)).toBe(false);
    liveKit.leave(inside); // The connection is lost, and checked meanwhile.
    await backend.wait(MINUTE);
    expect(liveKit.enter(inside)).toBe(true);
    expect(liveKit.enter(absent)).toBe(false);
  });

  it('keeps both when both are inside', async () => {
    const backend = start();
    const tokens = [await backend.join(TEACHER), await backend.join(LEARNER)];
    tokens.forEach((token) => liveKit.enter(token));
    dispute();
    await backend.check();
    await backend.wait(5 * MINUTE);
    expect(liveKit.inside(tokens[0])).toEqual([TEACHER, LEARNER]);
    expect(liveKit.calls).not.toContain('RemoveParticipant');
  });

  it('bars a student who had left before', async () => {
    const backend = start();
    const teacher = await backend.join(TEACHER);
    const learner = await backend.join(LEARNER);
    liveKit.enter(teacher);
    liveKit.enter(learner);
    liveKit.leave(learner);
    dispute();
    await backend.check();
    expect(liveKit.enter(learner)).toBe(false);
    expect(liveKit.inside(teacher)).toEqual([TEACHER]);
  });

  it('closes the room when nobody was inside', async () => {
    const backend = start();
    await backend.join(TEACHER);
    dispute();
    await backend.check();
    expect(liveKit.rooms.size).toBe(0);
  });

  it('is remembered after a restart', async () => {
    const backend = start();
    const inside = await backend.join(TEACHER);
    const absent = await backend.join(LEARNER);
    liveKit.enter(inside);
    dispute();
    await backend.check();
    liveKit.leave(inside);
    await backend.rooms.onModuleDestroy();

    await start().wait(0);
    expect(liveKit.enter(inside)).toBe(true);
    expect(liveKit.enter(absent)).toBe(false);
  });

  it.each(['ListRooms', 'ListParticipants', 'RemoveParticipant'])(
    'is handled 10 seconds later if %s fails',
    async (method) => {
      const backend = start();
      const inside = await backend.join(TEACHER);
      const absent = await backend.join(LEARNER);
      liveKit.enter(inside);
      await backend.wait(1000);
      dispute();
      liveKit.broken = new RegExp(method);
      await backend.check();

      // LiveKit works again, and the absent student is quicker than the backend.
      liveKit.broken = null;
      await vi.advanceTimersByTimeAsync(1000);
      expect(liveKit.enter(absent)).toBe(true);
      await backend.wait(9000);
      expect(liveKit.inside(inside)).toEqual([TEACHER]);
      expect(liveKit.enter(absent)).toBe(false);
    },
  );

  it('revokes also when the list of present students is not saved', async () => {
    const backend = start();
    const inside = await backend.join(TEACHER);
    const absent = await backend.join(LEARNER);
    liveKit.enter(inside);
    dispute();
    liveKit.broken = /UpdateRoomMetadata/;
    await backend.check();
    expect(liveKit.enter(absent)).toBe(false);
    expect(liveKit.inside(inside)).toEqual([TEACHER]);
    await refuses(backend, TEACHER); // Nothing is saved yet.

    // Who was present doesn't change while it is tried again.
    liveKit.leave(inside);
    liveKit.broken = null;
    await backend.wait(10_000);
    expect(liveKit.enter(await backend.join(TEACHER))).toBe(true);
    await refuses(backend, LEARNER);
  });
});

describe('returning after a reported problem', () => {
  /** The teacher was in the room, the learner had a token but wasn't. */
  async function disputed() {
    const backend = start();
    const inside = await backend.join(TEACHER);
    const absent = await backend.join(LEARNER);
    liveKit.enter(inside);
    await backend.wait(1000);
    dispute();
    await backend.check();
    return { backend, inside, absent };
  }

  it('works with a new 5-minute token for the same room, as often as needed', async () => {
    const { backend, inside } = await disputed();
    const before = [...liveKit.rooms.keys()];
    const note = liveKit.rooms.get(before[0])?.metadata;
    // The app was closed: its old token is gone, and expired by now.
    liveKit.leave(inside);
    await backend.wait(6 * MINUTE);
    expect(liveKit.enter(inside)).toBe(false);

    liveKit.calls.length = 0;
    const tokens = await Promise.all(
      [1, 2, 3].map(() => backend.join(TEACHER)),
    );
    for (const token of tokens) {
      const { exp, nbf, sub } = JSON.parse(
        Buffer.from(token.split('.')[1], 'base64url').toString(),
      );
      expect([sub, exp - nbf]).toEqual([TEACHER, 300]);
      expect(liveKit.enter(token)).toBe(true);
      expect(liveKit.inside(inside)).toEqual([TEACHER]); // Still one person.
    }
    expect(liveKit.calls.every((call) => call === 'ListRooms')).toBe(true);
    await backend.wait(MINUTE);
    expect(liveKit.inside(inside)).toEqual([TEACHER]);
    expect([...liveKit.rooms.keys()]).toEqual(before);
    expect(liveKit.rooms.get(before[0])?.metadata).toBe(note);
  });

  it('works after a restart of the backend', async () => {
    const { backend } = await disputed();
    await backend.rooms.onModuleDestroy();
    const restarted = start();
    expect(liveKit.enter(await restarted.join(TEACHER))).toBe(true);
    await refuses(restarted, LEARNER);
  });

  it('is refused for an absent student and for everyone else', async () => {
    const { backend } = await disputed();
    await refuses(backend, LEARNER);
    await backend.wait(5 * MINUTE);
    await refuses(backend, LEARNER);
    await expect(backend.join('someone else')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('is refused when the room is gone, and creates no new one', async () => {
    const { backend } = await disputed();
    liveKit.rooms.clear(); // LiveKit removes rooms that are empty for 10 minutes.
    await refuses(backend, TEACHER);
    expect(liveKit.rooms.size).toBe(0);
  });

  it.each([
    ['missing', undefined],
    ['empty', []],
    ['damaged', TEACHER],
  ])('is refused when the list is %s', async (_, present) => {
    const { backend } = await disputed();
    const [room] = liveKit.rooms.values();
    room.metadata = JSON.stringify({ sessionId: SESSION, present });
    await refuses(backend, TEACHER);
  });

  it('is refused until LiveKit could say who was there', async () => {
    const backend = start();
    const inside = await backend.join(TEACHER);
    liveKit.enter(inside);
    dispute();
    liveKit.broken = /ListParticipants/;
    await backend.check();
    await refuses(backend, TEACHER);
    liveKit.broken = /./;
    await expect(backend.join(TEACHER)).rejects.toMatchObject({ status: 503 });
    liveKit.broken = null;
    await backend.wait(10_000);
    await expect(backend.join(TEACHER)).resolves.toBeDefined();
  });

  it('ends when the room closes', async () => {
    const { backend } = await disputed();
    await backend.wait(END + 15 * MINUTE - Date.now());
    await expect(backend.join(TEACHER)).rejects.toMatchObject({
      response: { code: 'VIDEO_CLOSED' },
    });
    expect(liveKit.rooms.size).toBe(0);
  });

  it('is refused if the problem is reported while a student joins', async () => {
    const backend = start();
    await backend.wait(0);
    const open = backend.rooms.open.bind(backend.rooms);
    vi.spyOn(backend.rooms, 'open').mockImplementation(async (id) => {
      const room = await open(id);
      dispute();
      return room;
    });
    await refuses(backend, LEARNER);
  });
});

describe('closing', () => {
  it.each([
    ['a normal class', () => undefined],
    ['a disputed class', dispute],
    ['a class that both confirmed', () => (session.status = 'COMPLETED')],
  ])('%s closes exactly 15 minutes after the end', async (_, change) => {
    const backend = start();
    const token = await backend.join(TEACHER);
    liveKit.enter(token);
    // Checks don't fall on the minute.
    await backend.wait(12_345);
    change();
    const before = { ...session };
    await backend.wait(END + 15 * MINUTE - 1 - Date.now());
    expect(liveKit.inside(token)).toEqual([TEACHER]);
    await backend.wait(1);

    expect(Date.now()).toBe(END + 15 * MINUTE);
    expect(liveKit.rooms.size).toBe(0);
    expect(session).toEqual(before); // The dispute is still open.
  });

  it('also works for someone who joined in the last seconds', async () => {
    const backend = start();
    await backend.wait(END + 15 * MINUTE - 5000 - Date.now());
    const token = await backend.join(LEARNER);
    liveKit.enter(token);
    await backend.wait(5000);
    expect(liveKit.rooms.size).toBe(0);
  });

  it('happens at the next start if the backend was off', async () => {
    const backend = start();
    const token = await backend.join(TEACHER);
    liveKit.enter(token);
    await backend.rooms.onModuleDestroy();
    vi.setSystemTime(END + 60 * MINUTE);
    expect(liveKit.rooms.size).toBe(1);

    await start().wait(0);
    expect(liveKit.rooms.size).toBe(0);
  });

  it('is tried again until LiveKit works, with one line in the log', async () => {
    const backend = start();
    const token = await backend.join(TEACHER);
    liveKit.enter(token);
    cancel();
    liveKit.broken = /DeleteRoom/;
    await backend.check();
    for (let i = 0; i < 5; i++) await backend.wait(10_000);
    expect(liveKit.rooms.size).toBe(1);
    expect(liveKit.enter(token)).toBe(false); // Already out.
    liveKit.broken = null;
    await backend.wait(10_000);

    expect(liveKit.rooms.size).toBe(0);
    expect(warn.mock.calls).toEqual([
      ['Video rooms could not be checked (HTTP 503), trying again'],
    ]);
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('moving to another time', () => {
  it('closes the room and opens it again at the new time', async () => {
    const backend = start();
    const old = await backend.join(TEACHER);
    liveKit.enter(old);
    const later = (time: number) => new Date(time + 180 * MINUTE);
    Object.assign(session, { startsAt: later(START), endsAt: later(END) });
    await backend.check();
    expect(liveKit.rooms.size).toBe(0);

    vi.setSystemTime(later(START));
    const fresh = await backend.join(TEACHER);
    expect(liveKit.enter(fresh)).toBe(true);
    expect(liveKit.enter(old)).toBe(false);
  });

  it('keeps the room if the new time is open too', async () => {
    const backend = start();
    const token = await backend.join(TEACHER);
    liveKit.enter(token);
    session.startsAt = new Date(START + 15 * MINUTE);
    session.endsAt = new Date(END + 15 * MINUTE);
    await backend.check();
    await backend.wait(END + 15 * MINUTE - Date.now());
    expect(liveKit.inside(token)).toEqual([TEACHER]);
    await backend.wait(15 * MINUTE);
    expect(liveKit.rooms.size).toBe(0);
  });

  it('ignores a proposed time', async () => {
    const backend = start();
    await backend.join(TEACHER);
    session.proposedStartsAt = new Date(START + 600 * MINUTE);
    session.proposedEndsAt = new Date(END + 600 * MINUTE);
    await backend.check();
    expect(liveKit.rooms.size).toBe(1);
  });
});

it("doesn't touch rooms of other projects or databases", async () => {
  const backend = start();
  await backend.join(TEACHER);
  for (const metadata of ['', 'hello', JSON.stringify({ sessionId: SESSION })])
    liveKit.rooms.set(`not ours ${metadata}`, { metadata, people: new Map() });
  const { id } = session;
  cancel();

  session.id = 'this database has other sessions';
  await backend.check();
  expect(liveKit.rooms.size).toBe(4);
  session.id = id;
  await backend.check();
  expect(liveKit.rooms.size).toBe(3);
});

it('does nothing without LiveKit settings', async () => {
  const backend = start({});
  await backend.check();
  await backend.wait(5 * MINUTE);
  expect(liveKit.calls).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
});
