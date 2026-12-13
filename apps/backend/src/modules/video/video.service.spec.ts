import { Logger, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { TokenVerifier } from 'livekit-server-sdk';
import type { Env } from '../../config/env.validation.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { SessionsService } from '../sessions/sessions.service.js';
import { VideoRooms } from './video-rooms.js';
import { VideoService } from './video.service.js';

const SERVER = 'wss://unit-test.livekit.example';
const KEY = 'unit-test-key';
const SECRET = 'unit-test-secret-that-is-long-enough-0123';
const SETTINGS = {
  LIVEKIT_URL: SERVER,
  LIVEKIT_API_KEY: KEY,
  LIVEKIT_API_SECRET: SECRET,
};

const TEACHER = '01900000-0000-7000-8000-00000000000a';
const LEARNER = '01900000-0000-7000-8000-00000000000b';
const SESSION = '01900000-0000-7000-8000-000000000001';
const OTHER_SESSION = '01900000-0000-7000-8000-000000000002';

const START = Date.parse('2030-01-01T10:00:00Z');
const END = Date.parse('2030-01-01T11:00:00Z');
const MINUTE = 60_000;

const liveKit = vi.fn<typeof fetch>();
const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue(undefined);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  vi.stubGlobal('fetch', liveKit);
  liveKit.mockReset().mockImplementation(async () => Response.json({}));
  warn.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(
  session: Record<string, unknown> = {},
  settings: Partial<typeof SETTINGS> = SETTINGS,
) {
  const get = async (userId: string) => {
    if (userId !== TEACHER && userId !== LEARNER) throw new NotFoundException();
    return {
      status: 'SCHEDULED',
      startsAt: new Date(START),
      endsAt: new Date(END),
      dispute: null,
      proposal: null,
      ...session,
    };
  };
  const rooms = new VideoRooms(
    {} as PrismaService,
    {
      get: (name: keyof typeof SETTINGS) => settings[name],
    } as unknown as ConfigService<Env, true>,
  );
  vi.spyOn(rooms, 'check').mockReturnValue(undefined); // See video-rooms.spec.ts.
  return new VideoService({ get } as unknown as SessionsService, rooms);
}

const read = (token: string) => new TokenVerifier(KEY, SECRET).verify(token);
const roomOf = async (service: VideoService, user: string, session = SESSION) =>
  (await read((await service.join(user, session)).token)).video?.room;
const refused = (code: string) => ({ response: { code } });

it.each([TEACHER, LEARNER])('lets a participant in (%s)', async (user) => {
  const { url, token, expiresAt, ...rest } = await setup().join(user, SESSION);

  expect(url).toBe(SERVER);
  expect(rest).toEqual({});
  expect(expiresAt).toEqual(new Date(START + 5 * MINUTE));
  const claims = await read(token);
  expect(claims.exp).toBe((START + 5 * MINUTE) / 1000);
  expect(claims.sub).toBe(user);
  // Exactly these permissions: no recording, administration, agents or data.
  expect(claims.video).toEqual({
    room: expect.any(String),
    roomJoin: true,
    canSubscribe: true,
    canPublish: true,
    canPublishSources: ['camera', 'microphone'],
    canPublishData: false,
  });
  // Nothing else that could carry a name, an email address or other rights.
  expect(Object.keys(claims).sort()).toEqual(
    ['exp', 'iss', 'nbf', 'sub', 'video'].sort(),
  );
});

it('creates a room for two people', async () => {
  const room = await roomOf(setup(), TEACHER);

  expect(liveKit).toHaveBeenCalledOnce();
  const [url, request] = liveKit.mock.calls[0];
  expect(url).toEqual(
    new URL(
      'https://unit-test.livekit.example/twirp/livekit.RoomService/CreateRoom',
    ),
  );
  const body = JSON.parse(request?.body as string);
  expect(body).toMatchObject({ name: room, maxParticipants: 2 });
  expect(body.egress).toBeUndefined();
  expect(body.agents ?? []).toEqual([]);
});

it('uses one room per session, with a name nobody can guess', async () => {
  const service = setup();
  const room = await roomOf(service, TEACHER);

  expect(room).toMatch(/^[\w-]{43}$/);
  expect(await roomOf(service, LEARNER)).toBe(room);
  expect(await roomOf(service, TEACHER)).toBe(room);
  expect(await roomOf(service, TEACHER, OTHER_SESSION)).not.toBe(room);
});

it('refuses everyone else', async () => {
  await expect(
    setup().join('01900000-0000-7000-8000-00000000000c', SESSION),
  ).rejects.toThrow(NotFoundException);
  expect(liveKit).not.toHaveBeenCalled();
});

it.each([
  ['CANCELLED', { status: 'CANCELLED' }, 'SESSION_NOT_SCHEDULED'],
  ['COMPLETED', { status: 'COMPLETED' }, 'SESSION_NOT_SCHEDULED'],
])('refuses a %s session', async (_, session, code) => {
  await expect(setup(session).join(TEACHER, SESSION)).rejects.toMatchObject(
    refused(code),
  );
  expect(liveKit).not.toHaveBeenCalled();
});

it.each([
  ['1 ms too early', START - 15 * MINUTE - 1, 'VIDEO_NOT_OPEN'],
  ['exactly 15 minutes before the start', START - 15 * MINUTE, null],
  ['the last moment', END + 15 * MINUTE - 1, null],
  ['exactly 15 minutes after the end', END + 15 * MINUTE, 'VIDEO_CLOSED'],
])('%s', async (_, now, code) => {
  vi.setSystemTime(now);
  const joining = setup().join(LEARNER, SESSION);
  if (code) await expect(joining).rejects.toMatchObject(refused(code));
  else await expect(joining).resolves.toMatchObject({ url: SERVER });
});

it('ignores a proposed time that is not accepted', async () => {
  const tomorrow = (time: number) => new Date(time + 24 * 60 * MINUTE);
  const service = setup({
    proposal: { startsAt: tomorrow(START), endsAt: tomorrow(END) },
  });

  await expect(service.join(TEACHER, SESSION)).resolves.toBeDefined();
  vi.setSystemTime(tomorrow(START));
  await expect(service.join(TEACHER, SESSION)).rejects.toMatchObject(
    refused('VIDEO_CLOSED'),
  );
});

it.each(Object.keys(SETTINGS))('is unavailable without %s', async (name) => {
  const service = setup({}, { ...SETTINGS, [name]: '' });
  await expect(service.join(TEACHER, SESSION)).rejects.toMatchObject({
    status: 503,
    ...refused('VIDEO_UNAVAILABLE'),
  });
  expect(liveKit).not.toHaveBeenCalled();
});

it.each([
  [
    'refuses the credentials',
    async () =>
      Response.json(
        { code: 'unauthenticated', msg: `invalid key ${KEY}` },
        { status: 401 },
      ),
    'HTTP 401',
  ],
  [
    'has a problem',
    async () => new Response(`${SERVER} is down`, { status: 500 }),
    'HTTP 500',
  ],
  [
    "can't be reached",
    async () => Promise.reject(new TypeError(`no connection to ${SERVER}`)),
    'no answer',
  ],
])('is unavailable when LiveKit %s', async (_, answer, logged) => {
  liveKit.mockImplementation(answer);
  const error = await setup()
    .join(TEACHER, SESSION)
    .catch((e: unknown) => e);

  expect(error).toMatchObject({ status: 503, ...refused('VIDEO_UNAVAILABLE') });
  // The log has the status and nothing else about our LiveKit project.
  expect(warn.mock.calls).toEqual([[`LiveKit is not available (${logged})`]]);
  expect(JSON.stringify(error) + String((error as Error).stack)).not.toMatch(
    /unit-test-|livekit\.example/,
  );
  expect((error as Error).cause).toBeUndefined();
});
