import { Injectable } from '@nestjs/common';
import type {
  OneTimeTokenPurpose,
  Prisma,
} from '../../generated/prisma/client.js';
import {
  generateSecureToken,
  hashToken,
} from '../../common/security/tokens.js';
import { PrismaService } from '../../prisma/prisma.service.js';

type Db = Prisma.TransactionClient;

/**
 * Single-use tokens sent by email (email verification, password reset).
 * The raw token only exists in the email; the database keeps its SHA-256 hash.
 */
@Injectable()
export class OneTimeTokenService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a new token and returns the raw value to put in the email.
   * Older unused tokens of the same purpose are invalidated, so only the
   * newest link works.
   */
  async issue(
    userId: string,
    purpose: OneTimeTokenPurpose,
    ttlMs: number,
    db: Db = this.prisma,
  ): Promise<{ token: string; expiresAt: Date }> {
    const now = new Date();
    await db.oneTimeToken.updateMany({
      where: { userId, purpose, usedAt: null },
      data: { usedAt: now },
    });
    const token = generateSecureToken();
    const expiresAt = new Date(now.getTime() + ttlMs);
    await db.oneTimeToken.create({
      data: { userId, purpose, tokenHash: hashToken(token), expiresAt },
    });
    return { token, expiresAt };
  }

  /** Looks up an unused, unexpired token. Returns null for unknown, used or expired tokens. */
  findValid(rawToken: string, purpose: OneTimeTokenPurpose) {
    return this.prisma.oneTimeToken.findFirst({
      where: {
        tokenHash: hashToken(rawToken),
        purpose,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        userId: true,
        user: {
          select: {
            email: true,
            status: true,
            profile: { select: { fullName: true } },
          },
        },
      },
    });
  }

  /**
   * Marks a token as used. Returns false if it was already used (for example
   * by a parallel request), so a token can never be used twice.
   */
  async consume(tokenId: string, db: Db = this.prisma): Promise<boolean> {
    const result = await db.oneTimeToken.updateMany({
      where: { id: tokenId, usedAt: null },
      data: { usedAt: new Date() },
    });
    return result.count === 1;
  }

  /** Invalidates every unused token of a purpose for a user. */
  async invalidateAll(
    userId: string,
    purpose: OneTimeTokenPurpose,
    db: Db = this.prisma,
  ): Promise<void> {
    await db.oneTimeToken.updateMany({
      where: { userId, purpose, usedAt: null },
      data: { usedAt: new Date() },
    });
  }

  /** True if a token of this purpose was created within the cooldown period. */
  async issuedWithin(
    userId: string,
    purpose: OneTimeTokenPurpose,
    cooldownMs: number,
  ): Promise<boolean> {
    if (cooldownMs <= 0) return false;
    const recent = await this.prisma.oneTimeToken.findFirst({
      where: {
        userId,
        purpose,
        createdAt: { gt: new Date(Date.now() - cooldownMs) },
      },
      select: { id: true },
    });
    return recent !== null;
  }
}
