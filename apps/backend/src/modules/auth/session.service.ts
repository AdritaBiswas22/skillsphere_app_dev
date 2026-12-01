import { randomUUID } from 'node:crypto';
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import type {
  Prisma,
  RefreshTokenRevokeReason,
  UserRole,
} from '../../generated/prisma/client.js';
import {
  generateSecureToken,
  hashToken,
} from '../../common/security/tokens.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthErrorCode, type ClientInfo } from './auth.types.js';

/** Either the main client or a transaction, so callers can include us in their transaction. */
type Db = Prisma.TransactionClient;

export interface IssuedTokens {
  tokenType: 'Bearer';
  accessToken: string;
  /** Seconds until the access token expires. */
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

type RotationOutcome =
  | { kind: 'ok'; tokens: IssuedTokens }
  | { kind: 'reuse'; userId: string; familyId: string }
  | { kind: 'invalid' };

/**
 * Login sessions and refresh tokens.
 *
 * One login = one session (a "family" of refresh tokens sharing familyId).
 * Every refresh rotates the token: the old one is marked ROTATED and a new one
 * is issued in the same family. Presenting a ROTATED token again means it was
 * copied, so the whole family is revoked (REUSE_DETECTED).
 * Only SHA-256 hashes of refresh tokens are stored.
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);
  private readonly refreshTtlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly accessTokens: AccessTokenService,
    config: ConfigService<Env, true>,
  ) {
    this.refreshTtlMs =
      config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * 86_400_000;
  }

  /** Starts a new session (login). */
  startSession(
    userId: string,
    client: ClientInfo,
    db: Db = this.prisma,
  ): Promise<IssuedTokens> {
    return this.issue(userId, randomUUID(), client, db);
  }

  /**
   * Exchanges a refresh token for a new access + refresh token.
   * Everything happens in one transaction; the session is revoked on reuse.
   */
  async rotate(
    rawRefreshToken: string,
    client: ClientInfo,
  ): Promise<IssuedTokens> {
    const now = new Date();
    // Errors are returned (not thrown) from the transaction so that the
    // revocation of a reused family is committed, not rolled back.
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<RotationOutcome> => {
        const current = await tx.refreshToken.findUnique({
          where: { tokenHash: hashToken(rawRefreshToken) },
          select: {
            id: true,
            userId: true,
            familyId: true,
            expiresAt: true,
            revokedAt: true,
            revokedReason: true,
            user: { select: { status: true, emailVerifiedAt: true } },
          },
        });
        if (!current) return { kind: 'invalid' };

        if (current.revokedAt) {
          if (current.revokedReason === 'ROTATED') {
            await this.revokeFamily(
              tx,
              current.familyId,
              'REUSE_DETECTED',
              now,
            );
            return {
              kind: 'reuse',
              userId: current.userId,
              familyId: current.familyId,
            };
          }
          return { kind: 'invalid' };
        }
        if (current.expiresAt <= now) return { kind: 'invalid' };
        if (current.user.status !== 'ACTIVE' || !current.user.emailVerifiedAt) {
          return { kind: 'invalid' };
        }

        // Claim the token. If a parallel request already rotated it, count is 0.
        const claimed = await tx.refreshToken.updateMany({
          where: { id: current.id, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'ROTATED' },
        });
        if (claimed.count !== 1) {
          await this.revokeFamily(tx, current.familyId, 'REUSE_DETECTED', now);
          return {
            kind: 'reuse',
            userId: current.userId,
            familyId: current.familyId,
          };
        }

        return {
          kind: 'ok',
          tokens: await this.issue(
            current.userId,
            current.familyId,
            client,
            tx,
          ),
        };
      },
    );

    if (outcome.kind === 'ok') return outcome.tokens;
    if (outcome.kind === 'reuse') {
      this.logger.warn(
        `Refresh token reuse detected (user ${outcome.userId}, session ${outcome.familyId}); session revoked`,
      );
      throw new UnauthorizedException({
        message:
          'This refresh token was already used. For your security this session has been ended; please log in again.',
        code: AuthErrorCode.REFRESH_TOKEN_REUSED,
      });
    }
    throw new UnauthorizedException({
      message: 'Invalid or expired refresh token. Please log in again.',
      code: AuthErrorCode.INVALID_REFRESH_TOKEN,
    });
  }

  /** Logout on this device: revokes the session the refresh token belongs to. Unknown tokens are ignored. */
  async logout(rawRefreshToken: string): Promise<void> {
    const token = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawRefreshToken) },
      select: { familyId: true },
    });
    if (token)
      await this.revokeFamily(
        this.prisma,
        token.familyId,
        'LOGOUT',
        new Date(),
      );
  }

  /** Revokes every active session of a user. Returns how many tokens were revoked. */
  async revokeAllForUser(
    userId: string,
    reason: RefreshTokenRevokeReason,
    db: Db = this.prisma,
  ): Promise<number> {
    const result = await db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return result.count;
  }

  /**
   * Used by the JWT guard on every protected request: the session must still be
   * active (not logged out, not expired) and the account active and verified.
   * This makes logout effective immediately, even for unexpired access tokens.
   */
  async findActiveSessionUser(
    userId: string,
    sessionId: string,
  ): Promise<{ id: string; role: UserRole } | null> {
    const token = await this.prisma.refreshToken.findFirst({
      where: {
        familyId: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
      },
      select: { user: { select: { id: true, role: true } } },
    });
    return token?.user ?? null;
  }

  private async issue(
    userId: string,
    familyId: string,
    client: ClientInfo,
    db: Db,
  ): Promise<IssuedTokens> {
    const refreshToken = generateSecureToken();
    const refreshTokenExpiresAt = new Date(Date.now() + this.refreshTtlMs);
    await db.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: hashToken(refreshToken),
        expiresAt: refreshTokenExpiresAt,
        userAgent: client.userAgent?.slice(0, 255) ?? null,
        ipAddress: client.ipAddress ?? null,
      },
    });
    return {
      tokenType: 'Bearer',
      accessToken: await this.accessTokens.sign(userId, familyId),
      accessTokenExpiresIn: this.accessTokens.ttlSeconds,
      refreshToken,
      refreshTokenExpiresAt,
    };
  }

  private async revokeFamily(
    db: Db,
    familyId: string,
    reason: RefreshTokenRevokeReason,
    now: Date,
  ): Promise<void> {
    await db.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now, revokedReason: reason },
    });
  }
}
