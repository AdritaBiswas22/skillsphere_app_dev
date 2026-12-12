import { existsSync, readdirSync, rmSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import type { Env } from '../../config/env.validation.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { MAX_AVATAR_BYTES, toAvatarJpeg } from './avatar-image.js';
import {
  AVATARS_PATH,
  avatarsDirectory,
  AvatarStorage,
} from './avatar-storage.js';
import { AvatarsService } from './avatars.service.js';
import type { ProfilesService } from './profiles.service.js';

const ME = '01900000-0000-7000-8000-000000000001';
const DATABASE_URL = `postgresql://localhost/unit-test-${process.pid}`;
const directory = avatarsDirectory(DATABASE_URL);
const files = () => (existsSync(directory) ? readdirSync(directory) : []);
const nameOf = (url: string | null) => url?.slice(AVATARS_PATH.length);

const picture = (background = 'red', width = 60, height = 40) =>
  sharp({ create: { width, height, channels: 3, background } });

const body = (data: Buffer, headers: Record<string, string> = {}) =>
  Object.assign(Readable.from([data]), {
    headers: {
      'content-type': 'image/png',
      'content-length': String(data.length),
      ...headers,
    },
  }) as unknown as IncomingMessage;

/** One profile row in memory, with the real file storage. */
function setup(avatarUrl: string | null = null) {
  const row = { avatarUrl };
  const updateMany = vi.fn(
    async ({ where, data }: { where: typeof row; data: typeof row }) => {
      if (where.avatarUrl !== row.avatarUrl) return { count: 0 };
      row.avatarUrl = data.avatarUrl;
      return { count: 1 };
    },
  );
  const count = vi.fn(async ({ where }: { where: typeof row }) =>
    where.avatarUrl === row.avatarUrl ? 1 : 0,
  );
  const service = new AvatarsService(
    { profile: { updateMany, count } } as unknown as PrismaService,
    new AvatarStorage({
      get: () => DATABASE_URL,
    } as unknown as ConfigService<Env, true>),
    { getMyProfile: async () => ({ ...row }) } as unknown as ProfilesService,
  );
  return { service, row, updateMany, count };
}

afterEach(() =>
  rmSync(path.dirname(directory), { recursive: true, force: true }),
);

describe('toAvatarJpeg', () => {
  it.each(['jpeg', 'png', 'webp'] as const)(
    'turns a %s into a square JPEG without hidden photo data',
    async (format) => {
      const upload = await picture()
        .withExif({ IFD3: { GPSLatitudeRef: 'N' } })
        .toFormat(format)
        .toBuffer();
      const result = await sharp(await toAvatarJpeg(upload)).metadata();
      expect(result).toMatchObject({ format: 'jpeg', width: 512, height: 512 });
      expect(result.exif).toBeUndefined();
    },
  );

  it('refuses other formats, damaged and enormous pictures', async () => {
    const png = await picture('blue', 300, 300).png().toBuffer();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
    for (const upload of [
      Buffer.from('not a picture'),
      Buffer.from(svg),
      await picture().gif().toBuffer(),
      await picture().tiff().toBuffer(),
      png.subarray(0, png.length / 2),
      await picture('red', 8000, 7000).png().toBuffer(), // 56 million pixels
    ]) {
      await expect(toAvatarJpeg(upload)).rejects.toThrow();
    }
  });
});

describe('AvatarsService', () => {
  it('saves, replaces and removes a picture without leaving files behind', async () => {
    const { service, row } = setup();
    const upload = await picture().png().toBuffer();

    await service.upload(ME, body(upload));
    const first = row.avatarUrl;
    expect(files()).toEqual([nameOf(first)]);

    await service.upload(ME, body(upload));
    expect(row.avatarUrl).not.toBe(first);
    expect(files()).toEqual([nameOf(row.avatarUrl)]);

    await service.remove(ME);
    expect(row.avatarUrl).toBeNull();
    expect(files()).toEqual([]);
  });

  it('keeps the previous picture when an upload is refused', async () => {
    const { service, row } = setup();
    const good = await picture().png().toBuffer();
    await service.upload(ME, body(good));
    const before = row.avatarUrl;

    const refused: [IncomingMessage, string][] = [
      [body(Buffer.from('fake')), 'INVALID_IMAGE'],
      [body(good, { 'content-type': 'application/pdf' }), 'INVALID_IMAGE'],
      [body(Buffer.alloc(0)), 'INVALID_IMAGE'],
      [
        body(good, { 'content-length': String(MAX_AVATAR_BYTES + 1) }),
        'IMAGE_TOO_LARGE',
      ],
    ];
    for (const [request, code] of refused) {
      await expect(service.upload(ME, request)).rejects.toMatchObject({
        response: { code },
      });
    }
    const broken = body(good);
    broken.destroy(new Error('aborted'));
    await expect(service.upload(ME, broken)).rejects.toMatchObject({
      response: { code: 'INVALID_IMAGE' },
    });

    expect(row.avatarUrl).toBe(before);
    expect(files()).toEqual([nameOf(before)]);
  });

  it('deletes only the new file when the database fails', async () => {
    const { service, row, updateMany } = setup();
    const upload = await picture().png().toBuffer();
    await service.upload(ME, body(upload));
    const before = row.avatarUrl;

    updateMany.mockRejectedValueOnce(new Error('database down'));
    await expect(service.upload(ME, body(upload))).rejects.toThrow('down');
    expect(row.avatarUrl).toBe(before);
    expect(files()).toEqual([nameOf(before)]);
  });

  it('keeps the new file when it is unknown whether the database saved it', async () => {
    const { service, updateMany, count } = setup();
    updateMany.mockRejectedValueOnce(new Error('connection lost'));
    count.mockRejectedValueOnce(new Error('connection lost'));
    const upload = await picture().png().toBuffer();
    await expect(service.upload(ME, body(upload))).rejects.toThrow('lost');
    expect(files()).toHaveLength(1);
  });

  it('leaves exactly one file after uploads at the same time', async () => {
    const { service, row } = setup();
    const upload = await picture().png().toBuffer();
    await Promise.all(
      Array.from({ length: 5 }, () => service.upload(ME, body(upload))),
    );
    expect(files()).toEqual([nameOf(row.avatarUrl)]);
  });

  it('never deletes a shared demo portrait', async () => {
    const { service, row } = setup('/media/portraits/maliha-rahman.jpg');
    await service.remove(ME);
    expect(row.avatarUrl).toBeNull();
    const storage = new AvatarStorage({
      get: () => DATABASE_URL,
    } as unknown as ConfigService<Env, true>);
    // Nor anything outside its own folder.
    await storage.remove(`${AVATARS_PATH}../../../package.json`);
    expect(existsSync('package.json')).toBe(true);
  });
});

it('keeps the pictures of every database apart', () => {
  const demo = avatarsDirectory('postgresql://u:p@localhost/skillsphere_demo');
  expect(demo).toContain(path.join('uploads', 'skillsphere_demo', 'avatars'));
  expect(avatarsDirectory('postgresql://localhost/skillsphere_dev')).not.toBe(
    demo,
  );
});
