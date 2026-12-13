import type { IncomingMessage } from 'node:http';
import {
  BadRequestException,
  Injectable,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  AVATAR_TYPES,
  MAX_AVATAR_BYTES,
  toAvatarJpeg,
} from './avatar-image.js';
import { AvatarStorage } from './avatar-storage.js';
import type { MyProfileDto } from './dto/profiles.dto.js';
import { ProfilesService } from './profiles.service.js';

/** Machine-readable error codes of the profile picture endpoints. */
export const AvatarErrorCode = {
  INVALID_IMAGE: 'INVALID_IMAGE',
  IMAGE_TOO_LARGE: 'IMAGE_TOO_LARGE',
} as const;

/** A student's own profile picture. The old picture stays until the new one is saved. */
@Injectable()
export class AvatarsService {
  private readonly logger = new Logger(AvatarsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: AvatarStorage,
    private readonly profiles: ProfilesService,
  ) {}

  /** Replaces the picture with the one in the request body (the raw file). */
  async upload(
    userId: string,
    request: IncomingMessage,
  ): Promise<MyProfileDto> {
    const upload = await readImage(request);
    const jpeg = await toAvatarJpeg(upload).catch(() => {
      throw invalidImage();
    });
    const avatarUrl = await this.storage.save(jpeg);
    try {
      await this.change(userId, avatarUrl);
    } catch (error) {
      await this.discard(userId, avatarUrl);
      throw error;
    }
    return this.profiles.getMyProfile(userId);
  }

  async remove(userId: string): Promise<MyProfileDto> {
    await this.change(userId, null);
    return this.profiles.getMyProfile(userId);
  }

  /** Saves the new address, then deletes the file it replaced. */
  private async change(
    userId: string,
    avatarUrl: string | null,
  ): Promise<void> {
    for (;;) {
      // Throws 404 if the profile is gone.
      const { avatarUrl: old } = await this.profiles.getMyProfile(userId);
      // Only if nobody changed it in between: with two uploads at the same
      // time, each one deletes exactly the picture it replaced.
      const { count } = await this.prisma.profile.updateMany({
        where: { userId, avatarUrl: old },
        data: { avatarUrl },
      });
      if (count === 0) continue;
      await this.deleteFile(old);
      return;
    }
  }

  /** After a failed change. The file stays if the database did save its address. */
  private async discard(userId: string, avatarUrl: string): Promise<void> {
    const used = await this.prisma.profile
      .count({ where: { userId, avatarUrl } })
      .catch(() => 1);
    if (used === 0) await this.deleteFile(avatarUrl);
  }

  /** A leftover file is harmless, so it never makes the request fail. */
  private async deleteFile(avatarUrl: string | null): Promise<void> {
    await this.storage.remove(avatarUrl).catch((error: unknown) => {
      this.logger.warn(`Old profile picture not deleted: ${String(error)}`);
    });
  }
}

/** Reads the request body, at most MAX_AVATAR_BYTES. */
async function readImage(request: IncomingMessage): Promise<Buffer> {
  const type = request.headers['content-type']?.split(';')[0].trim();
  if (!AVATAR_TYPES.includes(type?.toLowerCase() ?? '')) throw invalidImage();
  // Node never reads more than Content-Length, and it is missing only for
  // streams, which the app doesn't send.
  const size = Number(request.headers['content-length']);
  if (!size) throw invalidImage();
  const tooLarge = size > MAX_AVATAR_BYTES;
  const chunks: Buffer[] = [];
  // A file that is too large is still received (not kept), because answering
  // earlier breaks the connection and the app never sees why. Far too large
  // ones are cut off.
  if (size <= 10 * MAX_AVATAR_BYTES) {
    try {
      for await (const chunk of request) {
        if (!tooLarge) chunks.push(chunk as Buffer);
      }
    } catch {
      throw invalidImage(); // The upload was cancelled or the connection broke.
    }
  }
  if (tooLarge) {
    throw new PayloadTooLargeException({
      message: 'This picture is too big. The limit is 5 MB.',
      code: AvatarErrorCode.IMAGE_TOO_LARGE,
    });
  }
  return Buffer.concat(chunks);
}

function invalidImage(): BadRequestException {
  return new BadRequestException({
    message: "This file can't be used. Choose a JPEG, PNG or WebP picture.",
    code: AvatarErrorCode.INVALID_IMAGE,
  });
}
