import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import { validateEnv } from '../../config/env.validation.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { avatarsDirectory, LocalAvatarStorage } from './avatar-storage.js';
import { AvatarsService } from './avatars.service.js';
import {
  CloudinaryAvatarStorage,
  createAvatarStorage,
} from './cloudinary-avatar-storage.js';
import type { ProfilesService } from './profiles.service.js';

const ACCOUNT = {
  cloudName: 'test-cloud',
  apiKey: '123456789012345',
  apiSecret: 'test-only-cloudinary-secret',
};
const JPEG = Buffer.from('a jpeg');
const ID = '0b54a1c2-3d4e-4f60-8a7b-9c0d1e2f3a4b';
const urlOf = (publicId: string, cloud = ACCOUNT.cloudName) =>
  `https://res.cloudinary.com/${cloud}/image/upload/v1765500000/${publicId}.jpg`;

type Reply = Response | Error | undefined;

/** Cloudinary's two endpoints in memory: nothing leaves this computer. */
function fakeCloudinary() {
  const pictures = new Map<string, Blob>();
  const calls: { action: string; url: string; form: FormData }[] = [];
  /** The next answers instead of the normal one. `saveAnyway`: the picture arrives, the answer doesn't. */
  const replies: { reply: Reply; saveAnyway?: boolean }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = input as string;
    const form = init?.body as FormData;
    const action = url.split('/').at(-1) ?? '';
    calls.push({ action, url, form });
    const publicId = form.get('public_id') as string;
    const next = replies.shift();
    if (action === 'upload' && (!next || next.saveAnyway)) {
      pictures.set(publicId, form.get('file') as Blob);
    }
    if (next?.reply instanceof Error) throw next.reply;
    if (next?.reply) return next.reply;
    if (action === 'upload') {
      return Response.json({
        public_id: publicId,
        secure_url: urlOf(publicId),
      });
    }
    return Response.json({
      result: pictures.delete(publicId) ? 'ok' : 'not found',
    });
  });
  const storage = new CloudinaryAvatarStorage(ACCOUNT, fetch);
  return { pictures, calls, replies, fetch, storage };
}

const warnings: string[] = [];
beforeEach(() => {
  warnings.length = 0;
  vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
    warnings.push(String(message));
  });
});
afterEach(() => {
  expect(warnings.join()).not.toContain(ACCOUNT.apiSecret);
  expect(warnings.join()).not.toContain(ACCOUNT.apiKey);
  vi.restoreAllMocks();
});

describe('createAvatarStorage', () => {
  const choose = (extra: Record<string, string> = {}) => {
    const env = validateEnv({
      DATABASE_URL: 'postgresql://localhost/unit-test',
      JWT_ACCESS_SECRET: 'test-only-secret-that-is-long-enough-123456',
      ...extra,
    });
    return createAvatarStorage((key) => env[key]);
  };

  it('uses files on this computer unless Cloudinary is configured', () => {
    expect(choose()).toBeInstanceOf(LocalAvatarStorage);
    expect(
      choose({
        CLOUDINARY_CLOUD_NAME: '',
        CLOUDINARY_API_KEY: '',
        CLOUDINARY_API_SECRET: '',
      }),
    ).toBeInstanceOf(LocalAvatarStorage);
    expect(
      choose({
        CLOUDINARY_CLOUD_NAME: ACCOUNT.cloudName,
        CLOUDINARY_API_KEY: ACCOUNT.apiKey,
        CLOUDINARY_API_SECRET: ACCOUNT.apiSecret,
      }),
    ).toBeInstanceOf(CloudinaryAvatarStorage);
  });
});

describe('CloudinaryAvatarStorage', () => {
  it('uploads with a signature and returns the https address', async () => {
    const { storage, calls, fetch, pictures } = fakeCloudinary();
    const url = await storage.save(JPEG);

    const [{ url: endpoint, form }] = calls;
    expect(endpoint).toBe(
      'https://api.cloudinary.com/v1_1/test-cloud/image/upload',
    );
    const publicId = form.get('public_id') as string;
    expect(publicId).toMatch(/^skillsphere\/avatars\/[0-9a-f-]{36}$/);
    expect(url).toBe(urlOf(publicId));
    expect(url.length).toBeLessThanOrEqual(500); // profiles.avatar_url
    const saved = pictures.get(publicId);
    expect(saved?.type).toBe('image/jpeg');
    expect(Buffer.from(await saved!.arrayBuffer())).toEqual(JPEG);

    const timestamp = form.get('timestamp') as string;
    expect(Math.abs(Number(timestamp) - Date.now() / 1000)).toBeLessThan(5);
    expect(form.get('signature')).toBe(
      createHash('sha1')
        .update(
          `overwrite=false&public_id=${publicId}&timestamp=${timestamp}${ACCOUNT.apiSecret}`,
        )
        .digest('hex'),
    );
    expect(form.get('api_key')).toBe(ACCOUNT.apiKey);
    // The secret signs the request and is never in it.
    expect(JSON.stringify([endpoint, ...form.entries()])).not.toContain(
      ACCOUNT.apiSecret,
    );
    expect(fetch.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
  });

  it('gives every picture a new name', async () => {
    const { storage } = fakeCloudinary();
    expect(await storage.save(JPEG)).not.toBe(await storage.save(JPEG));
  });

  it('deletes its own picture, also from the caches', async () => {
    const { storage, calls, pictures } = fakeCloudinary();
    await storage.remove(await storage.save(JPEG));
    expect(pictures.size).toBe(0);
    expect(calls[1].url).toBe(
      'https://api.cloudinary.com/v1_1/test-cloud/image/destroy',
    );
    expect(calls[1].form.get('invalidate')).toBe('true');
    expect(calls[1].form.get('signature')).toMatch(/^[0-9a-f]{40}$/);
  });

  it('is happy when the picture is already gone', async () => {
    const { storage } = fakeCloudinary();
    await expect(
      storage.remove(urlOf(`skillsphere/avatars/${ID}`)),
    ).resolves.toBeUndefined();
  });

  it.each([
    null,
    '',
    '/media/portraits/maliha-rahman.jpg',
    `/media/avatars/${ID}.jpg`,
    urlOf('someone/else'),
    urlOf('skillsphere/avatars/../portraits/x'),
    urlOf(`skillsphere/avatars/${ID}`, 'other-cloud'),
    `https://evil.example/test-cloud/image/upload/skillsphere/avatars/${ID}.jpg`,
    `${urlOf(`skillsphere/avatars/${ID}`)}?x=1`,
  ])('never deletes anything else: %s', async (url) => {
    const { storage, fetch } = fakeCloudinary();
    await storage.remove(url);
    expect(fetch).not.toHaveBeenCalled();
  });

  const failure = async (action: Promise<unknown>) => {
    const error = await action.then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).toBeInstanceOf(Error);
    const text = `${error?.message} ${error?.stack} ${JSON.stringify(error)}`;
    expect(text).not.toContain(ACCOUNT.apiSecret);
    expect(text).not.toContain(ACCOUNT.apiKey);
    expect(text).not.toContain('signature');
    expect(error?.cause).toBeUndefined();
    return error?.message ?? '';
  };
  const timeout = () =>
    new DOMException('The operation timed out', 'TimeoutError');
  const refusal = () =>
    Response.json(
      {
        error: {
          message: `Invalid signature. String to sign - ${ACCOUNT.apiKey}`,
        },
      },
      { status: 401 },
    );

  it('reports a refused upload without the details, and has nothing to clean up', async () => {
    const { storage, replies, calls } = fakeCloudinary();
    replies.push({ reply: refusal() });
    expect(await failure(storage.save(JPEG))).toContain('(HTTP 401)');
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['a timeout', timeout(), '(timeout)'],
    [
      'a broken connection',
      new TypeError('fetch failed: signature=abc', { cause: 'secret cause' }),
      '(not reachable)',
    ],
    ['a server error', new Response('oops', { status: 502 }), '(HTTP 502)'],
    [
      'an unexpected address',
      Response.json({ secure_url: 'http://evil.example/x.jpg' }),
      '(unexpected answer)',
    ],
    ['no JSON', new Response('<html>'), '(HTTP 200)'],
  ])('leaves no picture behind after %s', async (_, reply, expected) => {
    const { storage, replies, pictures, calls } = fakeCloudinary();
    replies.push({ reply, saveAnyway: true });
    expect(await failure(storage.save(JPEG))).toContain(expected);
    expect(calls.map((call) => call.action)).toEqual(['upload', 'destroy']);
    expect(pictures.size).toBe(0);
    expect(warnings).toEqual([]);
  });

  it('names a picture that may be left over', async () => {
    const { storage, replies } = fakeCloudinary();
    replies.push(
      { reply: timeout(), saveAnyway: true },
      { reply: timeout() },
      { reply: timeout() },
    );
    // The first problem is reported, not the failed clean-up.
    expect(await failure(storage.save(JPEG))).toContain('upload failed');
    expect(warnings).toEqual([
      expect.stringMatching(/left over: skillsphere\/avatars\//),
    ]);
  });

  it('tries a deletion twice, then reports it', async () => {
    const { storage, replies, pictures, calls } = fakeCloudinary();
    const url = await storage.save(JPEG);
    replies.push({ reply: timeout() });
    await storage.remove(url);
    expect(pictures.size).toBe(0);

    replies.push({ reply: timeout() }, { reply: refusal() });
    expect(await failure(storage.remove(url))).toContain('(HTTP 401)');
    expect(calls).toHaveLength(5);
  });
});

describe('AvatarsService with Cloudinary', () => {
  const body = (data: Buffer, type = 'image/png') =>
    Object.assign(Readable.from([data]), {
      headers: { 'content-type': type, 'content-length': String(data.length) },
    }) as unknown as IncomingMessage;
  const picture = () =>
    sharp({ create: { width: 60, height: 40, channels: 3, background: 'red' } })
      .png()
      .toBuffer();

  function setup(avatarUrl: string | null = null) {
    const row = { avatarUrl };
    const where: unknown[] = [];
    const cloud = fakeCloudinary();
    const updateMany = vi.fn(
      async (args: { where: typeof row; data: typeof row }) => {
        where.push(args.where);
        if (args.where.avatarUrl !== row.avatarUrl) return { count: 0 };
        row.avatarUrl = args.data.avatarUrl;
        return { count: 1 };
      },
    );
    const count = async (args: { where: typeof row }) =>
      args.where.avatarUrl === row.avatarUrl ? 1 : 0;
    const service = new AvatarsService(
      { profile: { updateMany, count } } as unknown as PrismaService,
      cloud.storage,
      { getMyProfile: async () => ({ ...row }) } as unknown as ProfilesService,
    );
    return { ...cloud, row, where, updateMany, service };
  }

  it('sends the checked 512x512 JPEG, then replaces and removes it', async () => {
    const { service, row, where, pictures } = setup();
    await service.upload('me', body(await picture()));
    const [saved] = pictures.values();
    const file = Buffer.from(await saved.arrayBuffer());
    expect(await sharp(file).metadata()).toMatchObject({
      format: 'jpeg',
      width: 512,
      height: 512,
    });
    expect(where[0]).toMatchObject({ userId: 'me' }); // Only one's own profile.

    const first = row.avatarUrl;
    await service.upload('me', body(await picture()));
    expect(row.avatarUrl).not.toBe(first);
    expect(pictures.size).toBe(1);

    await service.remove('me');
    expect(row.avatarUrl).toBeNull();
    expect(pictures.size).toBe(0);
    // Nothing was written to this computer.
    const directory = avatarsDirectory('postgresql://localhost/unit-test');
    expect(existsSync(directory) ? readdirSync(directory) : []).toEqual([]);
  });

  it('never sends a refused file', async () => {
    const { service, fetch } = setup();
    for (const upload of [
      body(Buffer.from('fake')),
      body(await picture(), 'application/pdf'),
    ]) {
      await expect(service.upload('me', upload)).rejects.toMatchObject({
        response: { code: 'INVALID_IMAGE' },
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the old picture when Cloudinary or the database fails', async () => {
    const { service, row, replies, pictures, updateMany } = setup();
    await service.upload('me', body(await picture()));
    const before = row.avatarUrl;

    replies.push({ reply: new TypeError('fetch failed') });
    await expect(service.upload('me', body(await picture()))).rejects.toThrow(
      'Cloudinary upload failed',
    );
    updateMany.mockRejectedValueOnce(new Error('database down'));
    await expect(service.upload('me', body(await picture()))).rejects.toThrow(
      'down',
    );

    expect(row.avatarUrl).toBe(before);
    expect(pictures.size).toBe(1);
  });

  it('still changes the picture when the old one can not be deleted', async () => {
    const { service, row, replies } = setup();
    await service.upload('me', body(await picture()));
    const down = () => ({ reply: new TypeError('fetch failed') as Reply });
    replies.push({ reply: undefined, saveAnyway: true }, down(), down());
    const before = row.avatarUrl;
    await service.upload('me', body(await picture()));
    expect(row.avatarUrl).not.toBe(before);
    expect(warnings).toEqual([
      expect.stringContaining('Old profile picture not deleted'),
    ]);
  });

  it('leaves demo portraits and local pictures alone', async () => {
    for (const old of [
      '/media/portraits/maliha-rahman.jpg',
      `/media/avatars/${ID}.jpg`,
    ]) {
      const { service, row, fetch } = setup(old);
      await service.remove('me');
      expect(row.avatarUrl).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    }
  });
});
