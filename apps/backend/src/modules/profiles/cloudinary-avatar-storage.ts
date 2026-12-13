import { createHash, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Env } from '../../config/env.validation.js';
import { AvatarStorage, LocalAvatarStorage } from './avatar-storage.js';

/** Every uploaded picture is in this folder; nothing outside it is ever deleted. */
export const CLOUDINARY_FOLDER = 'skillsphere/avatars';

const UPLOAD_TIMEOUT_MS = 20_000;
const DELETE_TIMEOUT_MS = 5_000;

export interface CloudinaryAccount {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

/**
 * Profile pictures in a Cloudinary account, for hosting without a lasting
 * disk. Receives the same checked and resized JPEG as the local storage. The
 * server signs each call itself, so the app and the browser never see the
 * account's key or secret, and neither do error messages.
 */
export class CloudinaryAvatarStorage extends AvatarStorage {
  private readonly logger = new Logger(CloudinaryAvatarStorage.name);

  constructor(
    private readonly account: CloudinaryAccount,
    private readonly fetch: typeof globalThis.fetch = globalThis.fetch,
  ) {
    super();
  }

  async save(jpeg: Buffer): Promise<string> {
    // Chosen here, so the picture can be deleted even if the answer gets lost.
    const publicId = `${CLOUDINARY_FOLDER}/${randomUUID()}`;
    try {
      const answer = await this.call(
        'upload',
        { overwrite: 'false', public_id: publicId },
        UPLOAD_TIMEOUT_MS,
        jpeg,
      );
      const url = answer.secure_url;
      if (typeof url !== 'string' || this.publicIdOf(url) !== publicId) {
        throw new CloudinaryError('upload', 'unexpected answer');
      }
      return url;
    } catch (error) {
      // Refused: nothing was saved. Otherwise it may have been.
      if (!(error instanceof CloudinaryError && error.refused)) {
        await this.destroy(publicId).catch(() => {
          this.logger.warn(`A picture may be left over: ${publicId}`);
        });
      }
      throw error;
    }
  }

  async remove(avatarUrl: string | null): Promise<void> {
    const publicId = avatarUrl && this.publicIdOf(avatarUrl);
    if (publicId) await this.destroy(publicId);
  }

  /** Deletes a picture, also from Cloudinary's caches. Twice is harmless, so it tries twice. */
  private async destroy(publicId: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        const { result } = await this.call(
          'destroy',
          { invalidate: 'true', public_id: publicId },
          DELETE_TIMEOUT_MS,
        );
        if (result === 'ok' || result === 'not found') return;
        throw new CloudinaryError('destroy', 'unexpected answer', publicId);
      } catch (error) {
        if (attempt === 2) throw error;
      }
    }
  }

  private async call(
    action: 'upload' | 'destroy',
    params: Record<string, string>,
    timeoutMs: number,
    jpeg?: Buffer,
  ): Promise<Record<string, unknown>> {
    const signed = {
      ...params,
      timestamp: String(Math.floor(Date.now() / 1000)),
    };
    const form = new FormData();
    for (const [name, value] of Object.entries(signed)) form.set(name, value);
    form.set('api_key', this.account.apiKey);
    form.set('signature', sign(signed, this.account.apiSecret));
    if (jpeg) {
      form.set(
        'file',
        new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }),
        'avatar.jpg',
      );
    }

    let status: number;
    let answer: unknown;
    try {
      const response = await this.fetch(
        `https://api.cloudinary.com/v1_1/${this.account.cloudName}/image/${action}`,
        {
          method: 'POST',
          body: form,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      ({ status } = response);
      answer = await response.json().catch(() => null);
    } catch (error) {
      // Only the kind of problem: the original error could contain the request.
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new CloudinaryError(
        action,
        timedOut ? 'timeout' : 'not reachable',
        params.public_id,
      );
    }
    if (status !== 200 || !answer || typeof answer !== 'object') {
      throw new CloudinaryError(
        action,
        `HTTP ${status}`,
        params.public_id,
        status >= 400 && status < 500,
      );
    }
    return answer as Record<string, unknown>;
  }

  /** The picture's id, or null if this isn't an uploaded picture of this account. */
  private publicIdOf(url: string): string | null {
    const start = `https://res.cloudinary.com/${this.account.cloudName}/image/upload/`;
    if (!url.startsWith(start)) return null;
    const match =
      /^(?:v\d+\/)?(skillsphere\/avatars\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jpg$/.exec(
        url.slice(start.length),
      );
    return match?.[1] ?? null;
  }
}

/** Safe to log: never contains the key, the secret, the signature or Cloudinary's own message. */
class CloudinaryError extends Error {
  constructor(
    action: string,
    problem: string,
    publicId?: string,
    /** Cloudinary answered that it didn't do it. */
    readonly refused = false,
  ) {
    super(
      `Cloudinary ${action} failed (${problem})${publicId ? `: ${publicId}` : ''}`,
    );
    this.name = 'CloudinaryError';
  }
}

/** Cloudinary's signature: SHA-1 of the sorted parameters followed by the secret. */
function sign(params: Record<string, string>, apiSecret: string): string {
  const text = Object.keys(params)
    .sort()
    .map((name) => `${name}=${params[name]}`)
    .join('&');
  return createHash('sha1')
    .update(text + apiSecret)
    .digest('hex');
}

/** Cloudinary when its three settings are filled in, otherwise files on this computer. */
export function createAvatarStorage(
  get: <K extends keyof Env>(key: K) => Env[K],
): AvatarStorage {
  const cloudName = get('CLOUDINARY_CLOUD_NAME');
  const apiKey = get('CLOUDINARY_API_KEY');
  const apiSecret = get('CLOUDINARY_API_SECRET');
  return cloudName && apiKey && apiSecret
    ? new CloudinaryAvatarStorage({ cloudName, apiKey, apiSecret })
    : new LocalAvatarStorage(get('DATABASE_URL'));
}
