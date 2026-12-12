import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Env } from '../../config/env.validation.js';
import { type AccessTokenPayload, AuthErrorCode } from './auth.types.js';

/**
 * Signs and verifies short-lived JWT access tokens (HS256).
 * Issuer, audience and the allowed algorithm are pinned in AuthModule, so
 * tokens from elsewhere or "alg: none" tricks are rejected.
 */
@Injectable()
export class AccessTokenService {
  readonly ttlSeconds: number;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService<Env, true>,
  ) {
    this.ttlSeconds = config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
  }

  /**
   * @param ttlSeconds lifetime of this token; the configured one by default.
   *   Administrators get a shorter one (session-policy.ts).
   */
  sign(
    userId: string,
    sessionId: string,
    ttlSeconds = this.ttlSeconds,
  ): Promise<string> {
    const payload: AccessTokenPayload = {
      sub: userId,
      sid: sessionId,
      typ: 'access',
    };
    return this.jwt.signAsync(payload, { expiresIn: ttlSeconds });
  }

  /** Returns the payload, or throws 401 with ACCESS_TOKEN_EXPIRED / INVALID_ACCESS_TOKEN. */
  async verify(token: string): Promise<AccessTokenPayload> {
    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token);
    } catch (error) {
      if ((error as Error).name === 'TokenExpiredError') {
        throw new UnauthorizedException({
          message: 'Your session has expired. Refresh your access token.',
          code: AuthErrorCode.ACCESS_TOKEN_EXPIRED,
        });
      }
      throw this.invalid();
    }
    if (
      payload.typ !== 'access' ||
      typeof payload.sub !== 'string' ||
      typeof payload.sid !== 'string'
    ) {
      throw this.invalid();
    }
    return payload;
  }

  private invalid(): UnauthorizedException {
    return new UnauthorizedException({
      message: 'Invalid access token.',
      code: AuthErrorCode.INVALID_ACCESS_TOKEN,
    });
  }
}
