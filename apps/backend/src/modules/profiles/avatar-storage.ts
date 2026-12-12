import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';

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
 * Stores profile pictures as files. This is the only class that knows where
 * they are, so it can be replaced by online storage when SkillSphere is deployed.
 */
@Injectable()
export class AvatarStorage {
  private readonly directory: string;

  constructor(config: ConfigService<Env, true>) {
    this.directory = avatarsDirectory(
      config.get('DATABASE_URL', { infer: true }),
    );
  }

  /**
   * Saves a JPEG and returns its address for `avatarUrl`. Every picture gets a
   * new random name: it can't be guessed, and apps never show an old cached one.
   */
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

  /** Deletes an uploaded picture. Anything else, like a demo portrait, is left alone. */
  async remove(avatarUrl: string | null): Promise<void> {
    if (!avatarUrl?.startsWith(AVATARS_PATH)) return;
    const name = avatarUrl.slice(AVATARS_PATH.length);
    if (!/^[0-9a-f-]{36}\.jpg$/.test(name)) return;
    await rm(path.join(this.directory, name), { force: true });
  }
}
