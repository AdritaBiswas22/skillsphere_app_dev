import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Env } from '../../../config/env.validation.js';
import { AuthErrorCode } from '../auth.types.js';

/** The header the admin dashboard sends with its sign-in requests. */
export const WEB_HEADER = 'x-skillsphere-web';

/** Sec-Fetch-Site values a dashboard request can have (sent by modern browsers). */
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'same-site']);

/**
 * Admin web sign-in routes only (decision N1): the request must come from the
 * admin dashboard, so another website can't use an administrator's cookie or
 * sign a victim in (login CSRF).
 *
 * 1. `Origin` must exactly equal one of CORS_ORIGINS. A missing Origin, `null`
 *    or a lookalike such as `http://localhost:3001.evil.test` is refused.
 * 2. `Sec-Fetch-Site`, when the browser sends it, must be same-origin or
 *    same-site.
 * 3. `X-SkillSphere-Web: 1` must be present. A custom header makes the browser
 *    ask permission first (CORS preflight), which other sites don't get.
 *
 * Runs before the body is read, so a refused login never checks a password.
 */
@Injectable()
export class WebRequestGuard implements CanActivate {
  private readonly origins: ReadonlySet<string>;

  constructor(config: ConfigService<Env, true>) {
    this.origins = new Set(config.get('CORS_ORIGINS', { infer: true }));
  }

  canActivate(context: ExecutionContext): boolean {
    const { headers } = context.switchToHttp().getRequest<Request>();
    const { origin } = headers;
    const fetchSite = headers['sec-fetch-site'];
    if (
      typeof origin !== 'string' ||
      !this.origins.has(origin) ||
      (fetchSite !== undefined && !ALLOWED_FETCH_SITES.has(String(fetchSite)))
    ) {
      throw new ForbiddenException({
        message: 'This request must come from the SkillSphere admin dashboard.',
        code: AuthErrorCode.ORIGIN_NOT_ALLOWED,
      });
    }
    if (headers[WEB_HEADER] !== '1') {
      throw new ForbiddenException({
        message: 'This request must come from the SkillSphere admin dashboard.',
        code: AuthErrorCode.WEB_HEADER_REQUIRED,
      });
    }
    return true;
  }
}
