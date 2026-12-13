import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the API serves uploaded profile pictures. */
export const AVATARS_PATH = '/media/avatars/';

/** apps/backend/uploads, from both src/ and dist/. Never in Git. */
const UPLOADS_DIR = fileURLToPath(
  new URL('../../../uploads/', import.meta.url),
);

/** Each database has its own folder, so demo, development and tests never share files. */
export function avatarsDirectory(databaseUrl: string): string {
  const database = new URL(databaseUrl).pathname.slice(1);
  const folder = database.replace(/[^\w-]/g, '_') || 'default';
  return path.join(UPLOADS_DIR, folder, 'avatars');
}

/**
 * Where profile pictures are kept. Only these classes know that: the rest of
 * the API sees the address in `avatarUrl`. Which one is used depends on the
 * settings (see `createAvatarStorage`).
 */
export abstract class AvatarStorage {
  /**
   * Saves a JPEG and returns its address for `avatarUrl`. Every picture gets a
   * new random name: it can't be guessed, and apps never show an old cached one.
   */
  abstract save(jpeg: Buffer): Promise<string>;

  /** Deletes an uploaded picture. Anything else, like a demo portrait, is left alone. */
  abstract remove(avatarUrl: string | null): Promise<void>;
}

/** Files on this computer, served by the API itself: local development and the local demo. */
export class LocalAvatarStorage extends AvatarStorage {
  private readonly directory: string;

  constructor(databaseUrl: string) {
    super();
    this.directory = avatarsDirectory(databaseUrl);
  }

  async save(jpeg: Buffer): Promise<string> {
    const name = `${randomUUID()}.jpg`;
    await mkdir(this.directory, { recursive: true });
    try {
      await writeFile(path.join(this.directory, name), jpeg, { flag: 'wx' });
    } catch (error) {
      await this.remove(AVATARS_PATH + name).catch(() => {}); // Half-written file.
      throw error;
    }
    return AVATARS_PATH + name;
  }

  async remove(avatarUrl: string | null): Promise<void> {
    if (!avatarUrl?.startsWith(AVATARS_PATH)) return;
    const name = avatarUrl.slice(AVATARS_PATH.length);
    if (!/^[0-9a-f-]{36}\.jpg$/.test(name)) return;
    await rm(path.join(this.directory, name), { force: true });
  }
}
