import type { UserRole } from '../../generated/prisma/client.js';

/** What the API knows about the caller after the JWT guard accepted the request. */
export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  /** The login session (refresh-token family) this access token belongs to. */
  sessionId: string;
}

/**
 * The contents of an access token. Deliberately minimal: no email, name or
 * password - a JWT is only signed, not encrypted, so anyone can read it.
 */
export interface AccessTokenPayload {
  /** User id. */
  sub: string;
  /** Session id (refresh-token family), used to reject tokens of logged-out sessions. */
  sid: string;
  /** Token type, so a different kind of JWT can never be used as an access token. */
  typ: 'access';
  iat?: number;
  exp?: number;
}

/** Device information stored with each session ("logged-in devices"). */
export interface ClientInfo {
  userAgent?: string;
  ipAddress?: string;
}

/** Machine-readable error codes returned in the `code` field of error responses. */
export const AuthErrorCode = {
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  ACCESS_TOKEN_EXPIRED: 'ACCESS_TOKEN_EXPIRED',
  INVALID_ACCESS_TOKEN: 'INVALID_ACCESS_TOKEN',
  SESSION_REVOKED: 'SESSION_REVOKED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  ACCOUNT_SUSPENDED: 'ACCOUNT_SUSPENDED',
  ACCOUNT_DEACTIVATED: 'ACCOUNT_DEACTIVATED',
  UNIVERSITY_DOMAIN_NOT_ALLOWED: 'UNIVERSITY_DOMAIN_NOT_ALLOWED',
  INVALID_OR_EXPIRED_TOKEN: 'INVALID_OR_EXPIRED_TOKEN',
  INVALID_REFRESH_TOKEN: 'INVALID_REFRESH_TOKEN',
  REFRESH_TOKEN_REUSED: 'REFRESH_TOKEN_REUSED',
  WEAK_PASSWORD: 'WEAK_PASSWORD',
  /** Signed in, but the endpoint needs another role (e.g. ADMIN). */
  ROLE_NOT_ALLOWED: 'ROLE_NOT_ALLOWED',
  /** Admin web sign-in: the request didn't come from an allowed dashboard address. */
  ORIGIN_NOT_ALLOWED: 'ORIGIN_NOT_ALLOWED',
  /** Admin web sign-in: the X-SkillSphere-Web: 1 header is missing. */
  WEB_HEADER_REQUIRED: 'WEB_HEADER_REQUIRED',
} as const;
